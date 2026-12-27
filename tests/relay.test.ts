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
  it("streams a Gia reply for a finished caller prompt and strips round tags", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const replies = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_1" },
      { type: "prompt", voicePrompt: "writing a birthday card for grandma", last: true },
    ]);

    const spoken = joinTokens(replies);
    assert.match(spoken, /both together/i);
    assert.match(spoken, /round 1/i);
    assert.equal(spoken.includes("[ROUND"), false);
    assert.equal(replies.at(-1)?.last, true);
    socket.close();
    await close();
  });

  it("supports DTMF 4 (AI News), 5 (SwiftLearn), 6 (Ask a Human First), and news follow-ups without counting rounds", async () => {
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

    const about = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_EDU" },
      { type: "dtmf", digit: "5" },
    ]);
    assert.match(joinTokens(about), /49 free online courses/);

    const humanFirst = await collectTurn(socket, [{ type: "dtmf", digit: "6" }]);
    assert.match(joinTokens(humanFirst), /Ask a Human First rule/);

    const news1 = await collectTurn(socket, [{ type: "dtmf", digit: "4" }]);
    assert.match(joinTokens(news1), /Parents Take a Closer Look at A-I Toys/);

    const more = await collectTurn(socket, [{ type: "prompt", voicePrompt: "tell me more", last: true }]);
    assert.match(joinTokens(more), /Common Sense Media/);
    assert.match(seenPrompts[0] ?? "", /USA TODAY/);

    const news2 = await collectTurn(socket, [{ type: "dtmf", digit: "4" }]);
    assert.match(joinTokens(news2), /South Carolina Lawmakers/);

    const news3 = await collectTurn(socket, [{ type: "prompt", voicePrompt: "what else", last: true }]);
    assert.match(joinTokens(news3), /Safe Medicines/);

    const exhausted = await collectTurn(socket, [{ type: "prompt", voicePrompt: "more news", last: true }]);
    assert.match(joinTokens(exhausted), /run out of recent news stories/i);
    assert.match(joinTokens(exhausted), /check back later/i);
    assert.match(joinTokens(exhausted), /SwiftLearn dot A-I/i);

    const bye = await collectMessagesUntilEnd(socket, [{ type: "dtmf", digit: "9" }]);
    assert.match(joinTokens(bye), /Thanks for calling Ask Gia from SwiftLearn dot A-I/);
    assert.equal(joinTokens(bye).includes("ranked"), false);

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
        yield "Sorting photos is fast work for AI! [ROUND:AI]";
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

    const gameReplies = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "sorting 1000 photos", last: true },
    ]);
    assert.equal(joinTokens(gameReplies).includes("[ROUND"), false);
    assert.equal(seenHistories.length, 1);

    const serializedHistory = JSON.stringify(seenHistories[0]);
    assert.equal(serializedHistory.includes("Jordan"), false);
    assert.equal(serializedHistory.includes("415-555-0100"), false);

    socket.close();
    await close();
  });

  it("ignores accidental round tags on Beat 1 guess questions and counts Beat 2 verdicts without tags", async () => {
    const repliesQueue = [
      "Do you think a human or an AI should write that? [ROUND:BOTH]",
      "Spot on, both together wins because AI suggests rhymes while you add heart!",
      "Do you think AI, a human, or both should sort all those photos?",
      "Nailed it, an AI can scan all those pictures super fast!",
    ];
    let turnIndex = 0;
    const scriptedLlm: LlmClient = {
      async *streamReply() {
        yield repliesQueue[turnIndex++] ?? "";
      },
    };

    const { port, close } = await startRelay(scriptedLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const turn1 = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_BEATS" },
      { type: "prompt", voicePrompt: "writing a birthday card for grandma", last: true },
    ]);
    assert.equal(/round 1/i.test(joinTokens(turn1)), false);

    const turn2 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "I think both together", last: true },
    ]);
    assert.match(joinTokens(turn2), /That's round 1!/);
    assert.equal(joinTokens(turn2).includes("  That's"), false);

    const turn3 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "sorting 1000 photos", last: true },
    ]);
    assert.equal(/round 2/i.test(joinTokens(turn3)), false);

    const turn4 = await collectTurn(socket, [{ type: "prompt", voicePrompt: "AI", last: true }]);
    assert.match(joinTokens(turn4), /That's round 2!/);

    const bye = await collectTurn(socket, [{ type: "prompt", voicePrompt: "goodbye", last: true }]);
    const byeSpoken = joinTokens(bye);
    assert.match(byeSpoken, /We explored 2 tasks together/);
    assert.match(byeSpoken, /1 for A-I and 1 for both/);
    assert.equal(/badge|detective|rank/i.test(byeSpoken), false);

    socket.close();
    await close();
  });

  it("supports full DTMF keypad gameplay and recaps 3 tasks cleanly without badges", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const tip = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_DTMF" },
      { type: "dtmf", digit: "1" },
    ]);
    assert.match(joinTokens(tip), /Press 0 for a task challenge first/i);

    const case1 = await collectTurn(socket, [{ type: "dtmf", digit: "0" }]);
    assert.match(joinTokens(case1), /Task Challenge number 1/);

    const vote1 = await collectTurn(socket, [{ type: "dtmf", digit: "1" }]);
    assert.match(joinTokens(vote1), /round 1/i);

    const case2 = await collectTurn(socket, [{ type: "dtmf", digit: "0" }]);
    assert.match(joinTokens(case2), /number 2/);

    const vote2 = await collectTurn(socket, [{ type: "dtmf", digit: "2" }]);
    assert.match(joinTokens(vote2), /round 2/i);

    const case3 = await collectTurn(socket, [{ type: "prompt", voicePrompt: "surprise me", last: true }]);
    assert.match(joinTokens(case3), /number 3/);

    const vote3 = await collectTurn(socket, [{ type: "dtmf", digit: "3" }]);
    assert.match(joinTokens(vote3), /round 3/i);
    assert.equal(/badge|detective/i.test(joinTokens(vote3)), false);

    const wrap = await collectMessagesUntilEnd(socket, [{ type: "dtmf", digit: "9" }]);
    const wrapText = joinTokens(wrap);
    assert.match(wrapText, /We explored 3 tasks together/);
    assert.match(wrapText, /1 for A-I, 1 for a human, and 1 for both/);
    assert.equal(/badge|detective|rank/i.test(wrapText), false);
    assert.equal(wrap.at(-1)?.type, "end");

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
          yield "Sorting photos is fast! Do you think AI, a human, or both?";
          return;
        }
        yield "Nice jump-in, AI handles sorting super fast! [ROUND:AI]";
      },
    };

    const { port, close } = await startRelay(spyLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_BARGE" },
      { type: "prompt", voicePrompt: "sorting 1000 photos", last: true },
    ]);

    socket.send(
      JSON.stringify({
        type: "interrupt",
        utteranceUntilInterrupt: "Sorting photos",
      }),
    );
    await wait(15);

    await collectTurn(socket, [{ type: "prompt", voicePrompt: "AI!", last: true }]);

    assert.equal(seenHistories.length, 2);
    assert.equal(seenHistories[1]?.find((t) => t.role === "assistant")?.content, "Sorting photos");
    assert.match(seenPrompts[1] ?? "", /jumped in right after you said "Sorting photos"/);

    socket.close();
    await close();
  });

  it("sends the welcome greeting over WebSocket after setup settles", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 20,
      silenceNudgeMs: 500,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const greeting = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for greeting")), 1500);
      socket.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as RelayMsg;
        if (msg.type === "text" && msg.last) {
          clearTimeout(timer);
          resolve(msg.token ?? "");
        }
      });
      socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_GREET" }));
    });

    assert.match(greeting, /^Hello there, I am Gia from SwiftLearn dot A-I/);
    assert.match(greeting, /latest A-I news/);
    assert.match(greeting, /which tasks belong to A-I/);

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

    const seen: string[] = [];
    const nudge = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for nudge")), 1500);
      socket.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as RelayMsg;
        if (msg.type === "text" && msg.last) {
          seen.push(msg.token ?? "");
          if (seen.length === 2) {
            clearTimeout(timer);
            resolve(seen[1] ?? "");
          }
        }
      });
      socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_NUDGE" }));
    });

    assert.match(seen[0] ?? "", /^Hello there, I am Gia from SwiftLearn dot A-I/);
    assert.match(nudge, /Take your time\. Whenever you are ready/i);

    await wait(120);
    assert.equal(seen.length, 2);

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

    const seen: string[] = [];
    socket.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as RelayMsg;
      if (msg.type === "text" && msg.last) {
        seen.push(msg.token ?? "");
      }
    });

    socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_PARTIAL" }));
    await wait(25);
    assert.equal(seen.length, 1);

    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "tell me", last: false }));
    await wait(120);
    assert.equal(seen.length, 1);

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

  it("handles voice helpers, thinking pauses, between-round yeah, and skip end-to-end", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const case1 = await collectTurn(socket, [
      { type: "setup", callSid: "CA_TEST_FLOW" },
      { type: "prompt", voicePrompt: "surprise me", last: true },
    ]);
    assert.match(joinTokens(case1), /Task Challenge number 1/);

    const pause = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "let me think", last: true },
    ]);
    assert.match(joinTokens(pause), /Take your time/i);

    const hint = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "give me a hint", last: true },
    ]);
    assert.match(joinTokens(hint), /quick clue/i);

    const replay = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "repeat that", last: true },
    ]);
    assert.match(joinTokens(replay), /Task Challenge number 1/);

    const round1 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "I pick both together", last: true },
    ]);
    assert.match(joinTokens(round1), /round 1/i);

    const score = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "what's my score", last: true },
    ]);
    assert.match(joinTokens(score), /explored 1 task so far/i);

    const autoCase2 = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "yeah", last: true },
    ]);
    assert.match(joinTokens(autoCase2), /number 2/);

    const swapped = await collectTurn(socket, [
      { type: "prompt", voicePrompt: "skip", last: true },
    ]);
    assert.match(joinTokens(swapped), /No problem, fresh case!.*number 3/);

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
    const slowNews = {
      getStories: () =>
        new Promise<typeof FALLBACK_NEWS_STORIES>((resolve) => {
          trigger.release = () => resolve(FALLBACK_NEWS_STORIES);
        }),
    };

    const { port, close } = await startRelay(createMockLlm(), { news: slowNews });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    const received: RelayMsg[] = [];
    socket.on("message", (raw) => {
      received.push(JSON.parse(raw.toString()) as RelayMsg);
    });

    socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_STALE" }));
    socket.send(JSON.stringify({ type: "dtmf", digit: "4" }));
    await wait(15);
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
