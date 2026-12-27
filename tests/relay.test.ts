import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import type { ChatTurn } from "../src/conversation.js";
import { createMockLlm, type LlmClient } from "../src/llm.js";
import { attachRelay } from "../src/relay.js";

type TextMessage = { type: string; token?: string; last?: boolean };

describe("ConversationRelay websocket", () => {
  it("streams a Gia reply for a finished caller prompt and strips round tags", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const replies = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_1" },
      { type: "prompt", voicePrompt: "writing a birthday card for grandma", last: true },
    ]);

    const spoken = replies.map((item) => item.token ?? "").join("");
    assert.match(spoken, /both together/i);
    assert.match(spoken, /round 1/i);
    assert.equal(spoken.includes("[ROUND"), false);
    assert.equal(replies.at(-1)?.last, true);
    socket.close();
    await close();
  });

  it("redirects a caller who shares a phone number", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const replies = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_2" },
      { type: "prompt", voicePrompt: "my number is 415-555-0100", last: true },
    ]);
    const spoken = replies.map((item) => item.token ?? "").join("");
    assert.match(spoken, /don't share/i);
    socket.close();
    await close();
  });

  it("never stores or forwards PII from an earlier turn to the LLM", async () => {
    const seenHistories: ChatTurn[][] = [];
    const spyLlm: LlmClient = {
      async *streamReply(history) {
        seenHistories.push(history.map((turn) => ({ ...turn })));
        yield "Ooh, good one! Sorting photos is fast work for AI! [ROUND:AI]";
      },
    };

    const { port, close } = await startRelay(spyLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const piiReplies = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_PII" },
      { type: "prompt", voicePrompt: "my name is Jordan and my number is 415-555-0100", last: true },
    ]);
    assert.match(piiReplies.map((item) => item.token ?? "").join(""), /don't share/i);
    assert.equal(seenHistories.length, 0);

    const gameReplies = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "sorting 1000 photos", last: true },
    ]);
    const gameSpoken = gameReplies.map((item) => item.token ?? "").join("");
    assert.equal(gameSpoken.includes("[ROUND"), false);
    assert.equal(seenHistories.length, 1);

    const serializedHistory = JSON.stringify(seenHistories[0]);
    assert.equal(serializedHistory.includes("Jordan"), false);
    assert.equal(serializedHistory.includes("415-555-0100"), false);

    socket.close();
    await close();
  });

  it("ignores accidental round tags on Beat 1 guess questions and counts Beat 2 verdicts without tags", async () => {
    const repliesQueue = [
      "Ooh, sweet! Do you think a human should write that, or could an AI help? [ROUND:BOTH]",
      "Spot on! Both together is awesome because AI can suggest rhymes while you add the heart.",
      "Whoa, lots of photos! Do you think AI, a human, or both should do that?",
      "Nailed it! An AI can scan all those pictures super fast.",
    ];
    let turnIndex = 0;
    const scriptedLlm: LlmClient = {
      async *streamReply() {
        const next = repliesQueue[turnIndex++] ?? "";
        yield next;
      },
    };

    const { port, close } = await startRelay(scriptedLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const turn1 = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_BEATS" },
      { type: "prompt", voicePrompt: "writing a birthday card for grandma", last: true },
    ]);
    const spoken1 = turn1.map((item) => item.token ?? "").join("");
    assert.equal(/round 1/i.test(spoken1), false);
    assert.equal(spoken1.includes("[ROUND"), false);

    const turn2 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "I think both together", last: true },
    ]);
    const spoken2 = turn2.map((item) => item.token ?? "").join("");
    assert.match(spoken2, /That's round 1!/);
    assert.equal(spoken2.includes("  That's"), false);

    const turn3 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "sorting 1000 photos", last: true },
    ]);
    const spoken3 = turn3.map((item) => item.token ?? "").join("");
    assert.equal(/round 2/i.test(spoken3), false);

    const turn4 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "AI", last: true },
    ]);
    const spoken4 = turn4.map((item) => item.token ?? "").join("");
    assert.match(spoken4, /That's round 2!/);

    const bye = await collectTurn(socket, [{ type: "prompt", voicePrompt: "goodbye", last: true }]);
    const byeSpoken = bye.map((item) => item.token ?? "").join("");
    assert.match(byeSpoken, /You finished 2 rounds/);
    assert.match(byeSpoken, /1 for AI and 1 for both/);

    socket.close();
    await close();
  });
});

async function startRelay(llm: LlmClient): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer();
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (socket) => {
    attachRelay(socket, llm);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("no port");
  }
  return {
    port: address.port,
    close: () =>
      new Promise((resolve, reject) => {
        wss.close();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function onceOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
}

function collectTurn(socket: WebSocket, outgoing: Record<string, unknown>[]): Promise<TextMessage[]> {
  return new Promise((resolve, reject) => {
    const replies: TextMessage[] = [];
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error("timed out waiting for Gia"));
    }, 4000);
    const onMessage = (raw: WebSocket.RawData) => {
      const message = JSON.parse(raw.toString()) as TextMessage;
      replies.push(message);
      if (message.type === "text" && message.last) {
        clearTimeout(timer);
        socket.off("message", onMessage);
        resolve(replies);
      }
    };
    socket.on("message", onMessage);
    for (const payload of outgoing) {
      socket.send(JSON.stringify(payload));
    }
  });
}
