import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyInterrupt,
  createSession,
  planTurn,
  presentNewsStory,
  rememberAssistant,
  rememberUser,
  startMysteryCase,
  withRoundCheer,
} from "../src/conversation.js";
import { createMockLlm, normalizeGeminiContents } from "../src/llm.js";
import { FALLBACK_NEWS_STORIES, NEWS_EXHAUSTED_SPOKEN } from "../src/news.js";
import { buildSystemPrompt, progressSummary, signOff } from "../src/prompt.js";

describe("planTurn", () => {
  it("sends a normal task to the model", () => {
    const session = createSession("CA1");
    const plan = planTurn(session, "sorting 1000 photos");
    assert.equal(plan.type, "llm");
  });

  it("routes SwiftLearn, Ask a Human First, and AI news intents", () => {
    const session = createSession("CA1");
    const about = planTurn(session, "tell me about SwiftLearn");
    assert.equal(about.type, "speak");
    if (about.type === "speak") {
      assert.match(about.text, /49 free online courses/);
      assert.equal(about.storeInHistory, true);
    }

    const humanFirst = planTurn(session, "what is the ask a human first rule");
    assert.equal(humanFirst.type, "speak");
    if (humanFirst.type === "speak") {
      assert.match(humanFirst.text, /calculator/);
      assert.equal(humanFirst.storeInHistory, true);
    }

    assert.deepEqual(planTurn(session, "AI news"), { type: "news", next: false });
    assert.deepEqual(planTurn(session, "next story"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "any news about schools"), {
      type: "news",
      next: false,
      topic: "schools",
    });
    assert.deepEqual(planTurn(session, "safety news"), {
      type: "news",
      next: false,
      topic: "safety",
    });
  });

  it("routes surprise me to mystery case mode and prioritizes PII over everything", () => {
    const session = createSession("CA1");
    assert.equal(planTurn(session, "surprise me").type, "surprise");
    assert.equal(planTurn(session, "give me a mystery case").type, "surprise");

    const pii = planTurn(session, "surprise me, my name is Sam");
    assert.equal(pii.type, "speak");
    if (pii.type === "speak") {
      assert.equal(pii.countsAsRound, false);
      assert.equal(pii.storeInHistory, false);
      assert.match(pii.text, /privacy rule/i);
    }
  });

  it("ends the call on goodbye with task count and verdict breakdown (no badge or rank)", () => {
    const session = createSession("CA1");
    session.rounds = 3;
    session.verdicts = { ai: 1, human: 1, both: 1 };
    const plan = planTurn(session, "bye");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.endCall, true);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /We explored 3 tasks together/);
      assert.match(plan.text, /1 for AI, 1 for a human, and 1 for both/);
      assert.equal(/badge|detective|rank/i.test(plan.text), false);
    }
  });
});

describe("session memory, news, and game loop", () => {
  it("presents news stories in order, supports natural next phrases, and stops after the 2-week list", () => {
    const session = createSession("CA1");
    const spoken = presentNewsStory(session, FALLBACK_NEWS_STORIES, false);
    assert.equal(session.mode, "news");
    assert.equal(session.activeNewsStory?.sourceName, "USA TODAY");
    assert.match(spoken, /Parents Take a Closer Look at AI Toys/);

    assert.equal(planTurn(session, "tell me more").type, "llm");
    assert.equal(planTurn(session, "hear more about this story").type, "llm");
    assert.deepEqual(planTurn(session, "hear the next one"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "the next one"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "more news"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "any more news"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "what else"), { type: "news", next: true });

    const sysPrompt = buildSystemPrompt({
      mode: session.mode,
      rounds: session.rounds,
      turnsInCurrentRound: session.turnsInCurrentRound,
      activeNewsStory: session.activeNewsStory,
    });
    assert.match(sysPrompt, /USA TODAY/);
    assert.match(sysPrompt, /Ask a Human First lens/);

    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /South Carolina Lawmakers/);
    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /Safe Medicines/);
    assert.equal(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), NEWS_EXHAUSTED_SPOKEN);
    assert.equal(session.mode, "explore");
    assert.equal(session.activeNewsStory, null);

    const fresh = createSession("CA2");
    assert.match(
      presentNewsStory(fresh, FALLBACK_NEWS_STORIES, { advance: false, topic: "dinosaurs" }),
      /did not find a SwiftLearn news story about dinosaurs/i,
    );
    assert.equal(fresh.mode, "explore");
  });

  it("normalizes Gemini contents by dropping leading assistant turns and merging consecutive roles", () => {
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
  });

  it("launches a task challenge and sets Beat 2 ready for keypad or voice vote", () => {
    const session = createSession("CA1");
    const { picked, spoken } = startMysteryCase(session);
    assert.equal(session.mode, "game");
    assert.equal(session.caseCount, 1);
    assert.equal(session.activeCase?.id, picked.id);
    assert.equal(session.turnsInCurrentRound, 1);
    assert.match(spoken, /Task Challenge number 1/);
    assert.match(spoken, /Press 1 for AI, 2 for Human, 3 for Both/);
  });

  it("only increments rounds on verdicts and tracks Beat 1 vs Beat 2", () => {
    const session = createSession("CA1");
    session.mode = "game";
    rememberUser(session, "picking road trip music");
    rememberAssistant(session, "Is that AI, human, or both?", false);
    assert.equal(session.rounds, 0);
    assert.equal(session.turnsInCurrentRound, 1);

    const beat1Prompt = buildSystemPrompt({
      mode: "game",
      rounds: 0,
      turnsInCurrentRound: 0,
    });
    assert.match(beat1Prompt, /Beat 1/i);

    const prompt = buildSystemPrompt({
      mode: session.mode,
      rounds: session.rounds,
      turnsInCurrentRound: session.turnsInCurrentRound,
    });
    assert.match(prompt, /Beat 2/i);

    rememberUser(session, "both");
    const cheered = withRoundCheer(session, "I'd say both together.", true);
    rememberAssistant(session, cheered, true, "both");
    assert.equal(session.rounds, 1);
    assert.equal(session.verdicts.both, 1);
    assert.equal(session.turnsInCurrentRound, 0);
    assert.equal(session.activeCase, null);
  });

  it("appends simple round number on round 3 without badge or rank wording", () => {
    const session = createSession("CA1");
    session.rounds = 2;
    const cheered = withRoundCheer(session, "Nice thinking, AI wins!", true);
    assert.match(cheered, /That's round 3!/);
    assert.equal(/badge|detective|rank/i.test(cheered), false);
  });

  it("truncates an interrupted reply and advances game turn when interrupted mid-stream", () => {
    const session = createSession("CA1");
    session.mode = "game";
    rememberUser(session, "writing a birthday card");
    applyInterrupt(session, "Ooh, a birthday card has");
    assert.equal(session.history.length, 2);
    assert.equal(session.history.at(-1)?.content, "Ooh, a birthday card has");
    assert.equal(session.lastInterruptedUtterance, "Ooh, a birthday card has");
    assert.equal(session.turnsInCurrentRound, 1);
  });

  it("handles voice helpers without mutating round state and only auto-deals on yeah in game mode", () => {
    const session = createSession("CA1");
    assert.equal(planTurn(session, "what's my score").type, "speak");
    assert.equal(planTurn(session, "how do I play").type, "speak");
    assert.equal(planTurn(session, "I don't know").type, "surprise");
    // In explore mode, "yeah" should stay conversational (llm), not abruptly launch a case.
    assert.equal(planTurn(session, "yeah").type, "llm");

    const { spoken } = startMysteryCase(session);
    const repeatPlan = planTurn(session, "repeat that");
    assert.equal(repeatPlan.type, "speak");
    if (repeatPlan.type === "speak") {
      assert.equal(repeatPlan.storeInHistory, false);
      assert.equal(repeatPlan.text.includes(spoken), true);
    }

    const hintPlan = planTurn(session, "give me a hint");
    assert.equal(hintPlan.type, "speak");
    if (hintPlan.type === "speak") {
      assert.equal(hintPlan.storeInHistory, false);
      assert.match(hintPlan.text, /quick clue/i);
    }

    const pausePlan = planTurn(session, "let me think");
    assert.equal(pausePlan.type, "speak");
    if (pausePlan.type === "speak") {
      assert.equal(pausePlan.storeInHistory, false);
      assert.match(pausePlan.text, /take your time/i);
    }
    assert.equal(session.turnsInCurrentRound, 1);
    assert.equal(planTurn(session, "skip").type, "skip");
    assert.equal(planTurn(session, "yes").type, "llm");

    // Finish the round so we're between rounds in game mode -> "yeah" deals next case.
    rememberAssistant(session, "Both wins!", true, "both");
    assert.equal(planTurn(session, "yeah").type, "surprise");
  });

  it("varies Task Challenge intros and tracks recentOpeners in buildSystemPrompt", () => {
    const session = createSession("CA1");
    const first = startMysteryCase(session);
    assert.match(first.spoken, /Task Challenge number 1/);
    assert.match(first.spoken, /Press 1 for AI, 2 for Human, 3 for Both/);

    const second = startMysteryCase(session, { swapped: true });
    assert.match(second.spoken, /No problem, fresh case!/);
    assert.match(second.spoken, /number 2/);

    rememberAssistant(session, "Spot on, AI shines at sorting!", true, "ai");
    rememberAssistant(session, "Brilliant thinking, humans bring kindness!", true, "human");
    assert.deepEqual(session.recentOpeners, ["Spot on", "Brilliant thinking"]);

    const prompt = buildSystemPrompt({
      mode: "game",
      rounds: session.rounds,
      turnsInCurrentRound: 0,
      recentOpeners: session.recentOpeners,
    });
    assert.match(prompt, /avoid starting with "Spot on" or "Brilliant thinking"/);
  });

  it("formats progressSummary and signOff cleanly across task counts", () => {
    assert.match(progressSummary(0), /have not explored any AI or Human tasks yet/i);
    assert.match(progressSummary(1, { ai: 1, human: 0, both: 0 }), /explored 1 task so far/i);
    assert.match(progressSummary(3, { ai: 1, human: 1, both: 1 }), /explored 3 tasks so far/i);
    assert.equal(/badge|detective|rank/i.test(progressSummary(3, { ai: 1, human: 1, both: 1 })), false);
    assert.match(signOff(0), /Thanks for calling Ask Gia from SwiftLearn dot A I/);
    assert.match(signOff(1), /We explored 1 task together/);
    assert.match(
      signOff(3, { ai: 1, human: 1, both: 1 }),
      /We explored 3 tasks together.*1 for AI, 1 for a human, and 1 for both/,
    );
  });
});

describe("mock Gia", () => {
  it("answers the birthday-card job with both together and round tag", async () => {
    const llm = createMockLlm();
    const history = [{ role: "user" as const, content: "writing a birthday card for grandma" }];
    let text = "";
    for await (const chunk of llm.streamReply(history, new AbortController().signal)) {
      text += chunk;
    }
    assert.match(text, /both together/i);
    assert.match(text, /\[ROUND:BOTH\]/);
  });

  it("stops streaming when the caller interrupts", async () => {
    const llm = createMockLlm();
    const controller = new AbortController();
    const history = [{ role: "user" as const, content: "sorting 1000 photos" }];
    let chunks = 0;
    try {
      for await (const chunk of llm.streamReply(history, controller.signal)) {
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
