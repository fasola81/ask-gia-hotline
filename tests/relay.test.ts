import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { createMockLlm } from "../src/llm.js";
import { attachRelay } from "../src/relay.js";

type TextMessage = { type: string; token?: string; last?: boolean };

describe("ConversationRelay websocket", () => {
  it("streams a Gia reply for a finished caller prompt", async () => {
    const { port, close } = await startRelay();
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const replies: TextMessage[] = [];
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for Gia")), 4000);
      socket.on("message", (raw) => {
        const message = JSON.parse(raw.toString()) as TextMessage;
        replies.push(message);
        if (message.type === "text" && message.last) {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_1" }));
    socket.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "writing a birthday card for grandma",
        last: true,
      }),
    );

    await done;
    const spoken = replies.map((item) => item.token ?? "").join("");
    assert.match(spoken, /both together/i);
    assert.equal(replies.at(-1)?.last, true);
    socket.close();
    await close();
  });

  it("redirects a caller who shares a phone number", async () => {
    const { port, close } = await startRelay();
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const spoken = await firstFinalReply(socket, "CA_TEST_2", "my number is 415-555-0100");
    assert.match(spoken, /don't share/i);
    socket.close();
    await close();
  });
});

async function startRelay(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer();
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (socket) => {
    attachRelay(socket, createMockLlm());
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

function firstFinalReply(socket: WebSocket, callSid: string, prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), 4000);
    let spoken = "";
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString()) as TextMessage;
      spoken += message.token ?? "";
      if (message.type === "text" && message.last) {
        clearTimeout(timer);
        resolve(spoken);
      }
    });
    socket.send(JSON.stringify({ type: "setup", callSid }));
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: prompt, last: true }));
  });
}
