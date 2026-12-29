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
  it("routes Spot the Scam drills, topic selection, defense tips, and Check a Call (options 8/9 removed)", () => {
    const session = createSession("CA1");

    assert.deepEqual(planTurn(session, "start a drill"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "try the voice clone scam"), {
      type: "start_drill",
      scenarioId: "cloned-voice-family",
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
      assert.match(humanFirst.text, /hang up/);
      assert.equal(humanFirst.storeInHistory, true);
    }

    // Options 8 (AI news) and 9 (SwiftLearn) are intentionally removed from live routing.
    assert.equal(planTurn(session, "AI news").type, "llm");
    assert.equal(planTurn(session, "tell me about SwiftLearn").type, "llm");
  });

  it("routes spoken option numbers accurately inside and outside roleplay, and guards check-mode acks", () => {
    const session = createSession("CA_SPOKEN");

    // Outside roleplay (explore mode).
    for (const phrase of ["one", "1", "option 1", "number one please", "let's do 1"]) {
      assert.deepEqual(planTurn(session, phrase), { type: "start_drill" }, `explore: ${phrase}`);
    }
    for (const phrase of ["two", "2", "option 2", "number two please", "let's try 2"]) {
      assert.deepEqual(planTurn(session, phrase), { type: "tip" }, `explore: ${phrase}`);
    }
    for (const phrase of ["three", "3", "option 3", "number three please", "let's do 3"]) {
      assert.deepEqual(planTurn(session, phrase), { type: "check_call" }, `explore: ${phrase}`);
    }

    // In debrief mode, "three" must switch to check_call instead of falling through to LLM.
    startScamDrill(session, "bank-otp");
    flagActiveScam(session);
    assert.equal(session.mode, "debrief");
    for (const phrase of ["three", "3", "option 3", "number three please", "let's do 3"]) {
      assert.deepEqual(planTurn(session, phrase), { type: "check_call" }, `debrief: ${phrase}`);
    }

    // In roleplay mode, spoken 1/2/3 map to flag_scam, hint, and next drill.
    startScamDrill(session, "bank-otp");
    assert.equal(session.mode, "roleplay");
    assert.deepEqual(planTurn(session, "one"), { type: "flag_scam" });
    assert.deepEqual(planTurn(session, "option 1"), { type: "flag_scam" });
    assert.deepEqual(planTurn(session, "two"), { type: "hint" });
    assert.deepEqual(planTurn(session, "option 2"), { type: "hint" });
    assert.deepEqual(planTurn(session, "three"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "option 3"), { type: "start_drill" });

    // In check mode, bare acknowledgment waits for caller details without NEXT_OPTIONS_PROMPT.
    startCheckCallIntro(session);
    assert.equal(session.mode, "check");
    const ack = planTurn(session, "okay");
    assert.equal(ack.type, "speak");
    if (ack.type === "speak") {
      assert.equal(ack.endCall, false);
      assert.equal(ack.storeInHistory, false);
      assert.match(ack.text, /listening|what happened/i);
      assert.equal(/what should we do next/i.test(ack.text), false);
    }

    // Stories containing digits must NOT be swallowed as spoken option numbers.
    assert.deepEqual(planTurn(session, "someone called asking for 3 gift cards"), {
      type: "llm",
      userText: "someone called asking for 3 gift cards",
    });
    assert.deepEqual(planTurn(createSession("CA_STORY_EXPLORE"), "someone called asking for 3 gift cards"), {
      type: "check_call",
      userText: "someone called asking for 3 gift cards",
    });

    // Thinking pause ("one second") must still be handled before SPOKEN_OPTION_1.
    const pause = planTurn(session, "one second");
    assert.equal(pause.type, "speak");
    if (pause.type === "speak") {
      assert.match(pause.text, /take your time/i);
    }
  });

  it("keeps multi-word scam stories in check mode and matches clipped barge-in commands", () => {
    const session = createSession("CA_CHECK_GUARD");
    startCheckCallIntro(session);
    assert.equal(session.mode, "check");

    const hijackStories = [
      "someone called me asking for a Google Play gift card to avoid losing my account",
      "they tried to get my bank security code over the phone and kept rushing me",
      "they wanted me to do a wire transfer from my bank before the timer ran out",
      "how do I protect myself from this utility shutoff scam that just called my house",
    ];
    for (const story of hijackStories) {
      assert.deepEqual(
        planTurn(session, story),
        { type: "llm", userText: story },
        `should stay in check mode: ${story}`,
      );
    }

    // Short explicit commands still exit check mode cleanly.
    assert.deepEqual(planTurn(session, "start a drill"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "drill"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "defense tip"), { type: "tip" });
    assert.deepEqual(planTurn(session, "1"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "2"), { type: "tip" });
    assert.deepEqual(planTurn(session, "3"), { type: "check_call" });
    assert.deepEqual(planTurn(session, "try the voice clone scam"), {
      type: "start_drill",
      scenarioId: "cloned-voice-family",
    });

    // Explore mode clipped commands and bare "Google Play" safety.
    const explore = createSession("CA_EXPLORE_CLIPPED");
    assert.deepEqual(planTurn(explore, "drill"), { type: "start_drill" });
    assert.deepEqual(planTurn(explore, "a drill"), { type: "start_drill" });
    assert.deepEqual(planTurn(explore, "check"), { type: "check_call" });
    assert.notEqual(
      planTurn(explore, "someone asked for a Google Play gift card").type,
      "start_drill",
    );
  });

  it("handles in-roleplay callouts, hints, pushback, and clean exits", () => {
    const session = createSession("CA1");
    startScamDrill(session, "bank-otp");
    assert.equal(session.mode, "roleplay");

    assert.deepEqual(planTurn(session, "why would my bank ask for a texted code"), {
      type: "llm",
      userText: "why would my bank ask for a texted code",
    });
    assert.deepEqual(planTurn(session, "are you really from the fraud desk?"), {
      type: "llm",
      userText: "are you really from the fraud desk?",
    });
    assert.deepEqual(planTurn(session, "still sounds sketchy"), {
      type: "llm",
      userText: "still sounds sketchy",
    });
    for (const callout of [
      "scam",
      "scams",
      "spam",
      "scan",
      "scan scan",
      "that's a scan",
      "that's spam",
      "that's fraud",
      "you're fake",
      "busted",
      "that's a scam",
    ]) {
      assert.deepEqual(planTurn(session, callout), { type: "flag_scam" }, `callout: ${callout}`);
    }
    assert.deepEqual(planTurn(session, "give me a hint"), { type: "hint" });
    assert.deepEqual(planTurn(session, "next scenario"), { type: "start_drill" });
    assert.deepEqual(planTurn(session, "defense tip"), { type: "tip" });
    assert.deepEqual(planTurn(session, "check a real call"), { type: "check_call" });
  });

  it("prioritizes PII over roleplay and every topic request without storing it", () => {
    const session = createSession("CA1");
    startScamDrill(session, "bank-otp");
    const roleplayPii = planTurn(session, "my card is 4111 1111 1111 1111");
    assert.equal(roleplayPii.type, "speak");
    if (roleplayPii.type === "speak") {
      assert.equal(roleplayPii.storeInHistory, false);
      assert.match(roleplayPii.text, /safety timeout/i);
      assert.match(roleplayPii.text, /Say scam or press 1 to flag it\.$/);
    }

    startCheckCallIntro(session);
    const checkPii = planTurn(session, "my phone number is 908-555-0100");
    assert.equal(checkPii.type, "speak");
    if (checkPii.type === "speak") {
      assert.equal(checkPii.storeInHistory, false);
      assert.match(checkPii.text, /safety timeout/i);
      assert.match(checkPii.text, /try again without real private info\.$/);
      assert.equal(/flag it/i.test(checkPii.text), false);
    }
  });

  it("ends the call on goodbye with a concise recap of drills, checks, and tips", () => {
    const session = createSession("CA1");
    session.drillsCompleted = 2;
    session.scamsFlagged = 2;
    session.checksCount = 1;
    session.tipsSharedCount = 1;
    const plan = planTurn(session, "bye");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.endCall, true);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /2 drills with 2 scams flagged, 1 scam check, and 1 tip/);
    }
  });
});

describe("roleplay, debrief, check-a-call, and defense tips", () => {
  it("runs a drill, gives hints, flags the scam into Coach Gia debrief, and transitions cleanly on timeout", () => {
    const session = createSession("CA1", "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.80_0.80");
    assert.equal(session.activeVoice, "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.80_0.80");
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
    assert.match(debrief, /Freeze! Coach Gia here, nice catch on the Fake Bank Fraud Alert\./);

    assert.equal(planTurn(session, "tell me more").type, "llm");
    assert.deepEqual(planTurn(session, "yes"), { type: "start_drill" });

    startScamDrill(session, "cloned-voice-family");
    session.roleplayTurns = 3;
    const finalTurnPrompt = buildSystemPrompt({
      mode: session.mode,
      activeScenario: session.activeScenario,
      roleplayTurns: session.roleplayTurns,
    });
    assert.match(finalTurnPrompt, /FINAL TURN/);

    rememberAssistant(session, "Coach Gia jumping in on the AI Voice-Clone Family Emergency!");
    assert.equal(session.mode, "debrief");
    assert.equal(session.drillsCompleted, 2);
    assert.equal(session.scamsFlagged, 1);

    startScamDrill(session, "tech-support");
    const auto = autoDebriefActiveScam(session);
    assert.match(auto ?? "", /^Coach Gia jumping in on the Fake IT Helpdesk/);
    assert.equal(session.mode, "debrief");
    assert.equal(session.drillsCompleted, 3);
    assert.equal(session.scamsFlagged, 1);

    const intro = startCheckCallIntro(session);
    assert.equal(session.mode, "check");
    assert.equal(session.currentCheckCounted, false);
    assert.match(intro, /skipping real names or numbers/);

    // Leaving check mode via drill, tip, or news must reset currentCheckCounted.
    session.currentCheckCounted = true;
    startScamDrill(session, "bank-otp");
    assert.equal(session.currentCheckCounted, false);

    session.currentCheckCounted = true;
    flagActiveScam(session);
    assert.equal(session.currentCheckCounted, false);

    session.currentCheckCounted = true;
    startScamDrill(session, "tech-support");
    autoDebriefActiveScam(session);
    assert.equal(session.currentCheckCounted, false);

    session.currentCheckCounted = true;
    presentDefenseTip(session);
    assert.equal(session.currentCheckCounted, false);

    session.currentCheckCounted = true;
    presentNewsStory(session, FALLBACK_NEWS_STORIES, false);
    assert.equal(session.currentCheckCounted, false);

    const checkPrompt = buildSystemPrompt({ mode: "check" });
    assert.match(checkPrompt, /Real-call scam check mode/);
    assert.match(checkPrompt, /likely a scam/);
    assert.match(checkPrompt, /sounds routine/);
    assert.match(checkPrompt, /ReportFraud/);
  });

  it("keeps news helper intact and stops cleanly after the 2-week list", () => {
    const session = createSession("CA1");
    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, false), /AI Toys/);
    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /South Carolina Lawmakers/);
    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /Safe Medicines/);
    assert.equal(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), NEWS_EXHAUSTED_SPOKEN);
  });

  it("shares non-repeating defense tips and supports follow-ups", () => {
    const session = createSession("CA1");
    const first = presentDefenseTip(session);
    assert.equal(session.mode, "tip");
    assert.equal(session.tipsSharedCount, 1);
    assert.match(first.spoken, /^Quick tip:/);

    assert.equal(planTurn(session, "give me an example").type, "llm");
    assert.deepEqual(planTurn(session, "yes"), { type: "tip" });

    const second = presentDefenseTip(session);
    assert.notEqual(second.picked.id, first.picked.id);
    assert.match(second.spoken, /^Another tip:/);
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
    assert.match(signOff(), /Thanks for calling Ask Gia!/);
    assert.match(
      signOff({ drillsCompleted: 1, scamsFlagged: 1, checksCount: 0, newsCount: 0, tipsCount: 0 }),
      /1 drill with 1 scam flagged/,
    );
  });
});

describe("mock Gia", () => {
  it("stays in character with crisp pushback on bank code challenges", async () => {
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
