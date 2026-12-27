import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import type { ChatTurn } from "../src/conversation.js";
import { createMockLlm, type LlmClient } from "../src/llm.js";
import { createStaticNewsProvider, FALLBACK_NEWS_STORIES } from "../src/news.js";
import { attachRelay, type RelayOptions } from "../src/relay.js";

type RelayMsg = { type: string; token?: string; last?: boolean; handoffData?: string };

describe("ConversationRelay websocket", () => {
  it("streams sentence-chunked Gia replies for email parsing project coaching", async () => {
    const seenPrompts: string[] = [];
    const spyLlm: LlmClient = {
      async *streamReply(_history, _signal, systemPrompt) {
        seenPrompts.push(systemPrompt ?? "");
        yield "For email parsing, ";
        yield "let code fetch messages first. ";
        yield "Then ask AI for strict JSON fields. ";
        yield "Where do those emails arrive?";
      },
    };
    const { port, close } = await startRelay(spyLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const replies = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_PROJECT" },
      { type: "prompt", voicePrompt: "how can I automate email parsing with AI", last: true },
    ]);

    const nonEmpty = replies.filter((r) => (r.token ?? "").length > 0);
    assert.equal(nonEmpty.length >= 2, true, "expected sentence-buffered chunks");
    const spoken = joinTokens(replies);
    assert.match(spoken, /For email parsing, let code fetch messages first\./);
    assert.match(spoken, /ask A-I for strict JSON fields\./);
    assert.match(seenPrompts[0] ?? "", /Project coaching mode/);
    assert.equal(replies.at(-1)?.last, true);

    socket.close();
    await close();
  });

  it("supports DTMF 1 (AI News), 2 (Did You Know), 3 (AI Project), 4 (SwiftLearn last), 0 (Help), and 9 (Wrap-up)", async () => {
    const seenPrompts: string[] = [];
    const spyLlm: LlmClient = {
      async *streamReply(_history, _signal, systemPrompt) {
        seenPrompts.push(systemPrompt ?? "");
        yield "Common Sense Media tested five AI toys and found 27 percent gave age-inappropriate answers, so talking together matters.";
      },
    };
    const { port, close } = await startRelay(spyLlm, {
      news: createStaticNewsProvider(FALLBACK_NEWS_STORIES),
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const news1 = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_DTMF" },
      { type: "dtmf", digit: "1" },
    ]);
    assert.match(joinTokens(news1), /Parents Take a Closer Look at A-I Toys/);

    const more = await collectTurn(socket, [{ type: "prompt", voicePrompt: "tell me more", last: true }]);
    assert.match(joinTokens(more), /Common Sense Media/);
    assert.match(seenPrompts[0] ?? "", /USA TODAY/);

    const news2 = await collectTurn(socket, [{ type: "dtmf", digit: "1" }]);
    assert.match(joinTokens(news2), /South Carolina Lawmakers/);

    const news3 = await collectTurn(socket, [{ type: "prompt", voicePrompt: "what else", last: true }]);
    assert.match(joinTokens(news3), /Safe Medicines/);

    const exhausted = await collectTurn(socket, [{ type: "prompt", voicePrompt: "more news", last: true }]);
    assert.match(joinTokens(exhausted), /run out of recent news stories/i);

    const pointer1 = await collectTurn(socket, [{ type: "dtmf", digit: "2" }]);
    assert.match(joinTokens(pointer1), /^Did you know\?/);

    const pointer2 = await collectTurn(socket, [{ type: "dtmf", digit: "2" }]);
    assert.match(joinTokens(pointer2), /^Here is another quick A-I pointer:/);

    const projIntro = await collectTurn(socket, [{ type: "dtmf", digit: "3" }]);
    assert.match(joinTokens(projIntro), /automating email parsing/);

    const projStarter = await collectTurn(socket, [{ type: "dtmf", digit: "3" }]);
    assert.match(joinTokens(projStarter), /strict JSON fields/);

    const about = await collectTurn(socket, [{ type: "dtmf", digit: "4" }]);
    assert.match(joinTokens(about), /49 free online courses/);

    const help = await collectTurn(socket, [{ type: "dtmf", digit: "0" }]);
    assert.match(joinTokens(help), /Press 1 for live A-I news, 2 for a quick Did You Know/);

    const bye = await collectMessagesUntilEnd(socket, [{ type: "dtmf", digit: "9" }]);
    const byeSpoken = joinTokens(bye);
    assert.match(byeSpoken, /3 A-I news stories, 2 Did You Know pointers, and an A-I project plan/);
    assert.equal(bye.at(-1)?.type, "end");

    socket.close();
    await close();
  });

  it("redirects a caller who shares a phone number with the privacy rule", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const replies = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_2" },
      { type: "prompt", voicePrompt: "my number is 415-555-0100", last: true },
    ]);
    assert.match(joinTokens(replies), /privacy rule/i);
    socket.close();
    await close();
  });

  it("never stores or forwards PII from an earlier turn to the LLM", async () => {
    const seenHistories: ChatTurn[][] = [];
    const spyLlm: LlmClient = {
      async *streamReply(history) {
        seenHistories.push(history.map((turn) => ({ ...turn })));
        yield "Start by fetching emails with regular code and extracting JSON with AI.";
      },
    };

    const { port, close } = await startRelay(spyLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const piiReplies = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_PII" },
      { type: "prompt", voicePrompt: "my name is Jordan and my number is 415-555-0100", last: true },
    ]);
    assert.match(joinTokens(piiReplies), /privacy rule/i);
    assert.equal(seenHistories.length, 0);

    await collectTurn(socket, [
      { type: "prompt", voicePrompt: "how do I automate email parsing", last: true },
    ]);
    assert.equal(seenHistories.length, 1);

    const serializedHistory = JSON.stringify(seenHistories[0]);
    assert.equal(serializedHistory.includes("Jordan"), false);
    assert.equal(serializedHistory.includes("415-555-0100"), false);

    socket.close();
    await close();
  });

  it("saves only utteranceUntilInterrupt into history and passes barge-in context to the LLM", async () => {
    const seenHistories: ChatTurn[][] = [];
    const seenPrompts: string[] = [];
    let callCount = 0;

    const spyLlm: LlmClient = {
      async *streamReply(history, _signal, systemPrompt) {
        callCount += 1;
        seenHistories.push(history.map((turn) => ({ ...turn })));
        seenPrompts.push(systemPrompt ?? "");
        if (callCount === 1) {
          yield "Start with regular code to fetch emails. Then ask AI for strict JSON fields.";
          return;
        }
        yield "Great, for Gmail use a push webhook and extract only the body text.";
      },
    };

    const { port, close } = await startRelay(spyLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_BARGE" },
      { type: "prompt", voicePrompt: "automating email parsing", last: true },
    ]);

    socket.send(
      JSON.stringify({
        type: "interrupt",
        utteranceUntilInterrupt: "Start with regular code",
      }),
    );
    await wait(15);

    await collectTurn(socket, [{ type: "prompt", voicePrompt: "they are in Gmail", last: true }]);

    assert.equal(seenHistories.length, 2);
    assert.equal(seenHistories[1]?.find((t) => t.role === "assistant")?.content, "Start with regular code");
    assert.match(seenPrompts[1] ?? "", /jumped in right after you said "Start with regular code"/);

    socket.close();
    await close();
  });

  it("sends the sentence-chunked welcome greeting over WebSocket after setup settles", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 20,
      silenceNudgeMs: 500,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const replies = await collectTurn(socket, [{ type: "setup", callSid: "CA_TEST_GREET" }]);
    assert.equal(replies.length >= 2, true, "expected greeting split into sentence chunks");
    const greeting = joinTokens(replies);

    assert.match(greeting, /^Hello there, I am Gia, an A-I guide/);
    assert.match(greeting, /latest A-I news/);
    assert.match(greeting, /Did You Know pointer/);
    assert.match(greeting, /automating email parsing/);
    assert.match(greeting, /SwiftLearn dot A-I anytime\.$/);

    socket.close();
    await close();
  });

  it("sends at most one calm silence nudge after inactivity following the greeting", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 5,
      silenceNudgeMs: 40,
      estimateSpeechMs: () => 0,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const turns: string[] = [];
    let current = "";
    const nudge = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for nudge")), 1500);
      socket.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as RelayMsg;
        if (msg.type === "text") {
          current += msg.token ?? "";
          if (msg.last) {
            turns.push(current);
            current = "";
            if (turns.length === 2) {
              clearTimeout(timer);
              resolve(turns[1] ?? "");
            }
          }
        }
      });
      socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_NUDGE" }));
    });

    assert.match(turns[0] ?? "", /^Hello there, I am Gia/);
    assert.match(nudge, /Take your time\. Whenever you are ready/i);

    await wait(120);
    assert.equal(turns.length, 2);

    socket.close();
    await close();
  });

  it("cancels a pending silence nudge as soon as partial caller speech arrives", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 5,
      silenceNudgeMs: 60,
      estimateSpeechMs: () => 0,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    let finishedTurns = 0;
    socket.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as RelayMsg;
      if (msg.type === "text" && msg.last) {
        finishedTurns += 1;
      }
    });

    socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_PARTIAL" }));
    await wait(25);
    assert.equal(finishedTurns, 1);

    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "tell me", last: false }));
    await wait(120);
    assert.equal(finishedTurns, 1);

    socket.close();
    await close();
  });

  it("wraps up gracefully when maxCallDurationMs fires", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 500,
      silenceNudgeMs: 500,
      maxCallDurationMs: 60,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const msgs = await collectMessagesUntilEnd(socket, [
      { type: "setup", callSid: "CA_TEST_MAX" },
    ]);
    assert.match(joinTokens(msgs), /six-minute hotline timer/i);
    assert.match(msgs.at(-1)?.handoffData ?? "", /max-call-duration/);

    socket.close();
    await close();
  });

  it("searches 2-week AI news by topic without repeating already-heard stories", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      news: createStaticNewsProvider(FALLBACK_NEWS_STORIES),
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const med = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_TOPIC" },
      { type: "prompt", voicePrompt: "any news about medicine", last: true },
    ]);
    assert.match(joinTokens(med), /Safe Medicines/);

    const next1 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "next story", last: true },
    ]);
    assert.match(joinTokens(next1), /A-I Toys/);

    const next2 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "next story", last: true },
    ]);
    assert.match(joinTokens(next2), /South Carolina Lawmakers/);

    const done = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "next story", last: true },
    ]);
    assert.match(joinTokens(done), /run out of recent news stories/i);

    socket.close();
    await close();
  });

  it("drops stale in-flight news responses after an interrupt", async () => {
    const trigger: { release: () => void } = { release: () => {} };
    let calls = 0;
    const slowNews = {
      getStories: () => {
        calls += 1;
        // Let the setup background warm call stay pending too so the DTMF wait is deterministic.
        return new Promise<typeof FALLBACK_NEWS_STORIES>((resolve) => {
          trigger.release = () => resolve(FALLBACK_NEWS_STORIES);
        });
      },
    };

    const { port, close } = await startRelay(createMockLlm(), { news: slowNews });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const received: RelayMsg[] = [];
    socket.on("message", (raw) => {
      received.push(JSON.parse(raw.toString()) as RelayMsg);
    });

    socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_STALE" }));
    socket.send(JSON.stringify({ type: "dtmf", digit: "1" }));
    await wait(15);
    assert.equal(calls >= 1, true);
    socket.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "" }));
    await wait(15);
    trigger.release();
    await wait(30);

    assert.equal(received.length, 0);

    socket.close();
    await close();
  });
});

function joinTokens(messages: RelayMsg[]): string {
  return messages.map((item) => item.token ?? "").join("");
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startRelay(
  llm: LlmClient,
  options?: RelayOptions,
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer();
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (socket) => {
    attachRelay(socket, llm, options);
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

function collectTurn(socket: WebSocket, outgoing: Record<string, unknown>[]): Promise<RelayMsg[]> {
  return new Promise((resolve, reject) => {
    const replies: RelayMsg[] = [];
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error("timed out waiting for Gia"));
    }, 4000);
    const onMessage = (raw: WebSocket.RawData) => {
      const message = JSON.parse(raw.toString()) as RelayMsg;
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

function collectMessagesUntilEnd(
  socket: WebSocket,
  outgoing: Record<string, unknown>[],
): Promise<RelayMsg[]> {
  return new Promise((resolve, reject) => {
    const replies: RelayMsg[] = [];
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error("timed out waiting for end"));
    }, 4000);
    const onMessage = (raw: WebSocket.RawData) => {
      const message = JSON.parse(raw.toString()) as RelayMsg;
      replies.push(message);
      if (message.type === "end") {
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
