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

describe("planTurn", () => {
  it("sends a normal job to the model", () => {
    const session = createSession("CA1");
    const plan = planTurn(session, "sorting 1000 photos");
    assert.equal(plan.type, "llm");
  });

  it("does not send private details to the model", () => {
    const session = createSession("CA1");
    const plan = planTurn(session, "my name is Sam");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.countsAsRound, false);
      assert.match(plan.text, /don't share/i);
    }
  });

  it("ends the call on goodbye with the round count", () => {
    const session = createSession("CA1");
    session.rounds = 2;
    const plan = planTurn(session, "bye");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.endCall, true);
      assert.match(plan.text, /2 rounds/);
    }
  });
});

describe("session memory", () => {
  it("counts finished rounds and truncates an interrupted reply", () => {
    const session = createSession("CA1");
    rememberUser(session, "writing a birthday card");
    const cheered = withRoundCheer(session, "I'd say both together.", true);
    rememberAssistant(session, cheered, true);
    assert.equal(session.rounds, 1);
    applyInterrupt(session, "I'd say both");
    assert.equal(session.history.at(-1)?.content, "I'd say both");
  });
});

describe("mock Gia", () => {
  it("answers the birthday-card job with both together", async () => {
    const llm = createMockLlm();
    const history = [{ role: "user" as const, content: "writing a birthday card for grandma" }];
    let text = "";
    for await (const chunk of llm.streamReply(history, new AbortController().signal)) {
      text += chunk;
    }
    assert.match(text, /both together/i);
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
