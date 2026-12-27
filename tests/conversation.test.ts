import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyInterrupt,
  createSession,
  planTurn,
  rememberAssistant,
  rememberUser,
  startMysteryCase,
  withRoundCheer,
} from "../src/conversation.js";
import { createMockLlm } from "../src/llm.js";
import { buildSystemPrompt, detectiveRank, signOff } from "../src/prompt.js";

describe("planTurn", () => {
  it("sends a normal job to the model", () => {
    const session = createSession("CA1");
    const plan = planTurn(session, "sorting 1000 photos");
    assert.equal(plan.type, "llm");
  });

  it("routes surprise me to mystery case mode", () => {
    const session = createSession("CA1");
    assert.equal(planTurn(session, "surprise me").type, "surprise");
    assert.equal(planTurn(session, "give me a mystery case").type, "surprise");
  });

  it("does not send private details to the model and prioritizes PII over surprise me", () => {
    const session = createSession("CA1");
    const plan = planTurn(session, "surprise me, my name is Sam");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.countsAsRound, false);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /secret-agent rule/i);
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

describe("session memory and game loop", () => {
  it("launches a mystery case and sets Beat 2 ready for keypad or voice vote", () => {
    const session = createSession("CA1");
    const { picked, spoken } = startMysteryCase(session);
    assert.equal(session.caseCount, 1);
    assert.equal(session.activeCase?.id, picked.id);
    assert.equal(session.turnsInCurrentRound, 1);
    assert.match(spoken, /Mystery Case number 1/);
    assert.match(spoken, /Press 1 for AI, 2 for Human, 3 for Both/);
  });

  it("only increments rounds on verdicts and tracks follow-up turns", () => {
    const session = createSession("CA1");
    rememberUser(session, "picking road trip music");
    rememberAssistant(session, "Is that AI, human, or both?", false);
    assert.equal(session.rounds, 0);
    assert.equal(session.turnsInCurrentRound, 1);

    const beat1Prompt = buildSystemPrompt(createSession("CA1"));
    assert.match(beat1Prompt, /This is Beat 1/i);

    const prompt = buildSystemPrompt(session);
    assert.match(prompt, /This is Beat 2/i);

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

  it("truncates an interrupted reply when assistant turn is already saved", () => {
    const session = createSession("CA1");
    rememberUser(session, "writing a birthday card");
    const cheered = withRoundCheer(session, "I'd say both together.", true);
    rememberAssistant(session, cheered, true, "both");
    applyInterrupt(session, "I'd say both");
    assert.equal(session.history.at(-1)?.content, "I'd say both");
    assert.equal(session.lastInterruptedUtterance, "I'd say both");
  });

  it("appends heard utterance and advances turn when interrupted mid-stream", () => {
    const session = createSession("CA1");
    rememberUser(session, "writing a birthday card");
    applyInterrupt(session, "Ooh, a birthday card has");
    assert.equal(session.history.length, 2);
    assert.equal(session.history.at(-1)?.role, "assistant");
    assert.equal(session.history.at(-1)?.content, "Ooh, a birthday card has");
    assert.equal(session.lastInterruptedUtterance, "Ooh, a birthday card has");
    assert.equal(session.turnsInCurrentRound, 1);
  });

  it("formats signOff cleanly across round counts", () => {
    assert.match(signOff(0), /Thanks for calling Ask Gia/);
    assert.match(signOff(1), /Junior AI Scout after 1 round/);
    assert.match(signOff(2, { ai: 1, human: 0, both: 1 }), /Super AI Sleuth after 2 rounds/);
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
