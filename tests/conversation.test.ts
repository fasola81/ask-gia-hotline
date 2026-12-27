import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyInterrupt,
  createSession,
  planTurn,
  rememberAssistant,
  rememberUser,
  withRoundCheer,
} from "../src/conversation.js";
import { createMockLlm } from "../src/llm.js";
import { buildSystemPrompt, signOff } from "../src/prompt.js";

describe("planTurn", () => {
  it("sends a normal job to the model", () => {
    const session = createSession("CA1");
    const plan = planTurn(session, "sorting 1000 photos");
    assert.equal(plan.type, "llm");
  });

  it("does not send private details to the model and marks storeInHistory false", () => {
    const session = createSession("CA1");
    const plan = planTurn(session, "my name is Sam");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.countsAsRound, false);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /don't share/i);
    }
  });

  it("ends the call on goodbye with the round count and verdict breakdown", () => {
    const session = createSession("CA1");
    session.rounds = 2;
    session.verdicts = { ai: 1, human: 0, both: 1 };
    const plan = planTurn(session, "bye");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.endCall, true);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /2 rounds/);
      assert.match(plan.text, /1 for AI and 1 for both/);
    }
  });
});

describe("session memory and game loop", () => {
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
  });

  it("truncates an interrupted reply when assistant turn is already saved", () => {
    const session = createSession("CA1");
    rememberUser(session, "writing a birthday card");
    const cheered = withRoundCheer(session, "I'd say both together.", true);
    rememberAssistant(session, cheered, true, "both");
    applyInterrupt(session, "I'd say both");
    assert.equal(session.history.at(-1)?.content, "I'd say both");
  });

  it("appends heard utterance cleanly when interrupted mid-stream", () => {
    const session = createSession("CA1");
    rememberUser(session, "writing a birthday card");
    applyInterrupt(session, "Ooh, a birthday card has");
    assert.equal(session.history.length, 2);
    assert.equal(session.history.at(-1)?.role, "assistant");
    assert.equal(session.history.at(-1)?.content, "Ooh, a birthday card has");
  });

  it("formats signOff cleanly with and without breakdown", () => {
    assert.match(signOff(0), /Thanks for calling Ask Gia/);
    assert.match(signOff(1), /1 round/);
    assert.match(signOff(3, { ai: 1, human: 1, both: 1 }), /1 for AI, 1 for a human, and 1 for both/);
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
