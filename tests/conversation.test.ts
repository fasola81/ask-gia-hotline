import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyInterrupt,
  autoDebriefActiveScam,
  createSession,
  flagActiveScam,
  getRoleplayHint,
  planTurn,
  presentDefenseTip,
  presentNewsStory,
  rememberAssistant,
  rememberUser,
  startCheckCallIntro,
  startScamDrill,
} from "../src/conversation.js";
import { createMockLlm, normalizeGeminiContents } from "../src/llm.js";
import { FALLBACK_NEWS_STORIES, NEWS_EXHAUSTED_SPOKEN } from "../src/news.js";
import { buildSystemPrompt, signOff } from "../src/prompt.js";

describe("planTurn", () => {
  it("routes Spot the Scam drills, topic selection, AI news, defense tips, and SwiftLearn last", () => {
    const session = createSession("CA1");

    assert.deepEqual(planTurn(session, "start a drill"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "try the voice clone scam"), {
      type: "start_drill",
      scenarioId: "cloned-voice-family",
    });
    assert.deepEqual(planTurn(session, "AI news"), { type: "news", next: false });
    assert.deepEqual(planTurn(session, "next story"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "any news about schools"), {
      type: "news",
      next: false,
      topic: "schools",
    });
    assert.deepEqual(planTurn(session, "defense tip"), { type: "tip" });
    assert.deepEqual(planTurn(session, "check a call"), { type: "check_call" });
    assert.deepEqual(planTurn(session, "someone just called me asking for gift cards"), {
      type: "check_call",
      userText: "someone just called me asking for gift cards",
    });

    const humanFirst = planTurn(session, "what is the ask a human first rule");
    assert.equal(humanFirst.type, "speak");
    if (humanFirst.type === "speak") {
      assert.match(humanFirst.text, /verify offline first/);
      assert.equal(humanFirst.storeInHistory, true);
    }

    const about = planTurn(session, "tell me about SwiftLearn");
    assert.equal(about.type, "speak");
    if (about.type === "speak") {
      assert.match(about.text, /49 free online courses/);
      assert.equal(about.storeInHistory, true);
    }

    const shortSwiftLearn = planTurn(session, "SwiftLearn");
    assert.equal(shortSwiftLearn.type, "speak");
    if (shortSwiftLearn.type === "speak") {
      assert.match(shortSwiftLearn.text, /49 free online courses/);
      assert.equal(shortSwiftLearn.storeInHistory, true);
    }
  });

  it("handles in-roleplay callouts, hints, pushback, and clean exits", () => {
    const session = createSession("CA1");
    startScamDrill(session, "bank-otp");
    assert.equal(session.mode, "roleplay");

    assert.deepEqual(planTurn(session, "why would my bank ask for a texted code"), {
      type: "llm",
      userText: "why would my bank ask for a texted code",
    });
    assert.deepEqual(planTurn(session, "give me a hint"), { type: "hint" });
    assert.deepEqual(planTurn(session, "that's a scam"), { type: "flag_scam" });
    assert.deepEqual(planTurn(session, "next scenario"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "AI news"), { type: "news", next: false });
    assert.deepEqual(planTurn(session, "defense tip"), { type: "tip" });
    assert.deepEqual(planTurn(session, "check a call"), { type: "check_call" });
    assert.deepEqual(planTurn(session, "someone just called me asking for gift cards"), {
      type: "check_call",
      userText: "someone just called me asking for gift cards",
    });
  });

  it("prioritizes PII over roleplay and every topic request without storing it", () => {
    const session = createSession("CA1");
    startScamDrill(session, "bank-otp");
    const pii = planTurn(session, "my card is 4111 1111 1111 1111");
    assert.equal(pii.type, "speak");
    if (pii.type === "speak") {
      assert.equal(pii.storeInHistory, false);
      assert.match(pii.text, /safety timeout/i);
    }
  });

  it("ends the call on goodbye with a concise recap of drills, checks, news, and tips", () => {
    const session = createSession("CA1");
    session.drillsCompleted = 2;
    session.scamsFlagged = 2;
    session.checksCount = 1;
    session.newsReadCount = 1;
    session.tipsSharedCount = 1;
    const plan = planTurn(session, "bye");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.endCall, true);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /2 practice drills \(2 flagged\), 1 scam check, 1 AI news story, and 1 defense tip/);
    }
  });
});

describe("roleplay, debrief, news, and defense tips", () => {
  it("runs a drill, gives hints, flags the scam into Coach Gia debrief, and transitions cleanly on timeout", () => {
    const session = createSession("CA1", "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.75_0.75");
    assert.equal(session.activeVoice, "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.75_0.75");
    const { scenario, spoken } = startScamDrill(session, "bank-otp");
    assert.equal(session.mode, "roleplay");
    assert.equal(scenario.id, "bank-otp");
    assert.equal(spoken, scenario.openingLine);

    const roleplayPrompt = buildSystemPrompt({
      mode: session.mode,
      activeScenario: session.activeScenario,
      roleplayTurns: 0,
    });
    assert.match(roleplayPrompt, /ACTIVE BENIGN EDUCATIONAL DRILL/);
    assert.match(roleplayPrompt, /First Horizon Demo Bank/);

    assert.match(getRoleplayHint(session), /Coach Gia hint:/);

    const debrief = flagActiveScam(session);
    assert.equal(session.mode, "debrief");
    assert.equal(session.drillsCompleted, 1);
    assert.equal(session.scamsFlagged, 1);
    assert.match(debrief, /Freeze! Coach Gia here, nice catch on the Fake Bank Fraud Alert!/);

    assert.equal(planTurn(session, "tell me more").type, "llm");
    assert.deepEqual(planTurn(session, "yes"), { type: "start_drill" });

    // Start a second drill and verify turn 3+ triggers auto-debrief transition.
    startScamDrill(session, "cloned-voice-family");
    session.roleplayTurns = 3;
    const finalTurnPrompt = buildSystemPrompt({
      mode: session.mode,
      activeScenario: session.activeScenario,
      roleplayTurns: session.roleplayTurns,
    });
    assert.match(finalTurnPrompt, /FINAL TURN OF THIS PRACTICE DRILL/);

    rememberAssistant(session, "Time! Coach Gia stepping in to break down the AI Voice-Clone Family Emergency.");
    assert.equal(session.mode, "debrief");
    assert.equal(session.drillsCompleted, 2);
    assert.equal(session.scamsFlagged, 1);

    // Silence auto-debrief transitions roleplay -> debrief and does not count as flagged.
    startScamDrill(session, "tech-support");
    const auto = autoDebriefActiveScam(session);
    assert.match(auto ?? "", /^Coach Gia jumping in! Since you stayed quiet/);
    assert.equal(session.mode, "debrief");
    assert.equal(session.drillsCompleted, 3);
    assert.equal(session.scamsFlagged, 1);

    // Check-a-call intro sets mode to "check".
    const intro = startCheckCallIntro(session);
    assert.equal(session.mode, "check");
    assert.match(intro, /gift cards/);
    assert.match(buildSystemPrompt({ mode: "check" }), /real-call scam check mode/);
  });

  it("presents news stories in order and stops cleanly after the 2-week list", () => {
    const session = createSession("CA1");
    const spoken = presentNewsStory(session, FALLBACK_NEWS_STORIES, false);
    assert.equal(session.mode, "news");
    assert.equal(session.newsReadCount, 1);
    assert.match(spoken, /Parents Take a Closer Look at AI Toys/);

    assert.equal(planTurn(session, "tell me more").type, "llm");
    assert.deepEqual(planTurn(session, "hear the next one"), { type: "news", next: true });
    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /South Carolina Lawmakers/);
    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /Safe Medicines/);
    assert.equal(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), NEWS_EXHAUSTED_SPOKEN);
    assert.equal(session.mode, "explore");
  });

  it("shares non-repeating defense tips and supports follow-ups", () => {
    const session = createSession("CA1");
    const first = presentDefenseTip(session);
    assert.equal(session.mode, "tip");
    assert.equal(session.tipsSharedCount, 1);
    assert.match(first.spoken, /^Quick defense tip:/);

    assert.equal(planTurn(session, "give me an example").type, "llm");
    assert.deepEqual(planTurn(session, "another one"), { type: "tip" });

    const second = presentDefenseTip(session);
    assert.notEqual(second.picked.id, first.picked.id);
    assert.match(second.spoken, /^Here is another defense tip:/);
  });

  it("normalizes Gemini contents and tracks barge-in interruptions", () => {
    const normalized = normalizeGeminiContents([
      { role: "assistant", content: "orphan greeting" },
      { role: "user", content: "first" },
      { role: "user", content: "second" },
      { role: "assistant", content: "part one" },
      { role: "assistant", content: "part two" },
      { role: "user", content: "third" },
    ]);
    assert.deepEqual(normalized, [
      { role: "user", parts: [{ text: "first second" }] },
      { role: "model", parts: [{ text: "part one part two" }] },
      { role: "user", parts: [{ text: "third" }] },
    ]);

    const session = createSession("CA1");
    startScamDrill(session, "bank-otp");
    rememberUser(session, "why the rush");
    applyInterrupt(session, "Our hold queue takes");
    assert.equal(session.lastInterruptedUtterance, "Our hold queue takes");
  });

  it("formats signOff cleanly", () => {
    assert.match(signOff(), /Ask Gia: Spot the Scam!/);
    assert.match(
      signOff({ drillsCompleted: 1, scamsFlagged: 1, checksCount: 0, newsCount: 0, tipsCount: 0 }),
      /1 practice drill \(1 flagged\)/,
    );
  });
});

describe("mock Gia", () => {
  it("stays in character with pushback on bank code and safe word challenges", async () => {
    const llm = createMockLlm();
    let text = "";
    for await (const chunk of llm.streamReply(
      [{ role: "user", content: "why would my bank ask for a texted code" }],
      new AbortController().signal,
    )) {
      text += chunk;
    }
    assert.match(text, /forty-five minutes|six-digit/i);
  });

  it("stops streaming when the caller interrupts", async () => {
    const llm = createMockLlm();
    const controller = new AbortController();
    let chunks = 0;
    try {
      for await (const chunk of llm.streamReply(
        [{ role: "user", content: "what is our family safe word" }],
        controller.signal,
      )) {
        chunks += 1;
        if (chunks === 2) {
          controller.abort();
        }
        void chunk;
      }
    } catch (error) {
      assert.equal((error as Error).name, "AbortError");
    }
    assert.equal(chunks >= 2, true);
  });
});
