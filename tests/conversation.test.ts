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
import { createMockLlm } from "../src/llm.js";
import { FALLBACK_NEWS_STORIES } from "../src/news.js";
import { buildSystemPrompt, detectiveRank, progressSummary, signOff } from "../src/prompt.js";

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

  it("ends the call on goodbye with detective rank, round count, and verdict breakdown", () => {
    const session = createSession("CA1");
    session.rounds = 3;
    session.verdicts = { ai: 1, human: 1, both: 1 };
    const plan = planTurn(session, "bye");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.endCall, true);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /Official AI Detective/);
      assert.match(plan.text, /3 rounds/);
      assert.match(plan.text, /1 for AI, 1 for a human, and 1 for both/);
    }
  });
});

describe("session memory, news, and game loop", () => {
  it("presents news stories cleanly and routes follow-ups to the LLM with story context", () => {
    const session = createSession("CA1");
    const spoken = presentNewsStory(session, FALLBACK_NEWS_STORIES, false);
    assert.equal(session.mode, "news");
    assert.equal(session.activeNewsStory?.sourceName, "USA TODAY");
    assert.match(spoken, /Parents Take a Closer Look at AI Toys/);

    const followUp = planTurn(session, "tell me more");
    assert.equal(followUp.type, "llm");

    const sysPrompt = buildSystemPrompt({
      mode: session.mode,
      rounds: session.rounds,
      turnsInCurrentRound: session.turnsInCurrentRound,
      activeNewsStory: session.activeNewsStory,
    });
    assert.match(sysPrompt, /USA TODAY/);
    assert.match(sysPrompt, /Do NOT emit any \[ROUND:/);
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

  it("awards Official AI Detective on round 3 cheer and ranks across tiers", () => {
    const session = createSession("CA1");
    session.rounds = 2;
    assert.match(withRoundCheer(session, "Nice thinking, AI wins!", true), /Official AI Detective/);
    assert.equal(detectiveRank(0), "");
    assert.equal(detectiveRank(1), "Junior AI Scout");
    assert.equal(detectiveRank(2), "Super AI Sleuth");
    assert.equal(detectiveRank(3), "Official AI Detective");
    assert.equal(detectiveRank(5), "Chief AI Detective");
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

  it("formats progressSummary and signOff cleanly across round counts", () => {
    assert.match(progressSummary(0), /No task rounds finished yet/i);
    assert.match(progressSummary(1, { ai: 1, human: 0, both: 0 }), /Only 2 more rounds/i);
    assert.match(progressSummary(3, { ai: 1, human: 1, both: 1 }), /already earned your Official AI Detective badge/i);
    assert.match(signOff(0), /Thanks for calling Ask Gia from SwiftLearn dot A I/);
    assert.match(signOff(1), /Junior AI Scout after 1 round/);
    assert.match(
      signOff(3, { ai: 1, human: 1, both: 1 }),
      /Official AI Detective after 3 rounds.*1 for AI, 1 for a human, and 1 for both/,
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
