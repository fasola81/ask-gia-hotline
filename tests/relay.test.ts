import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import type { ChatTurn } from "../src/conversation.js";
import { createMockLlm, type LlmClient } from "../src/llm.js";
import { createStaticNewsProvider, FALLBACK_NEWS_STORIES } from "../src/news.js";
import { attachRelay, type RelayOptions } from "../src/relay.js";
import { ACTOR_VOICE_BRIAN, ACTOR_VOICE_MARK, ACTOR_VOICE_SARAH } from "../src/scams.js";

const COACH_VOICE = "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.75_0.75";

type RelayMsg = {
  type: string;
  token?: string;
  last?: boolean;
  handoffData?: string;
  language?: { code?: string; ttsProvider?: string; voice?: string };
};

describe("ConversationRelay websocket", () => {
  it("runs a full multi-voice Spot the Scam drill with DTMF 1/2/3, voice switching, and * wrap-up", async () => {
    const seenPrompts: string[] = [];
    const spyLlm: LlmClient = {
      async *streamReply(_history, _signal, systemPrompt) {
        seenPrompts.push(systemPrompt ?? "");
        yield "Our hold queue takes forty-five minutes. ";
        yield "Can you read me that fictional six-digit code?";
      },
    };
    const { port, close } = await startRelay(spyLlm, {
      news: createStaticNewsProvider(FALLBACK_NEWS_STORIES),
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      const drill1 = await collectTurn(socket, [
        { type: "setup", callSid: "CA_TEST_DRILL" },
        { type: "dtmf", digit: "1" },
      ]);
      assert.deepEqual(
        drill1.find((m) => m.type === "config")?.language,
        { code: "en-US", ttsProvider: "ElevenLabs", voice: ACTOR_VOICE_MARK },
      );
      assert.match(joinTokens(drill1), /First Horizon Demo Bank/);

      const spar = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "why would my bank ask for a code", last: true },
      ]);
      assert.equal(spar.some((m) => m.type === "config"), false, "no redundant voice switch during sparring");
      assert.equal(spar.filter((r) => (r.token ?? "").length > 0).length >= 2, true);
      assert.match(joinTokens(spar), /forty-five minutes/);
      assert.match(seenPrompts[0] ?? "", /ACTIVE BENIGN EDUCATIONAL DRILL/);

      const hint = await collectTurn(socket, [{ type: "dtmf", digit: "2" }]);
      assert.equal(hint.find((m) => m.type === "config")?.language?.voice, COACH_VOICE);
      assert.match(joinTokens(hint), /Coach Gia hint:/);

      const sparAgain = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "still sounds sketchy", last: true },
      ]);
      assert.equal(sparAgain.find((m) => m.type === "config")?.language?.voice, ACTOR_VOICE_MARK);

      const debrief = await collectTurn(socket, [{ type: "dtmf", digit: "1" }]);
      assert.equal(debrief.find((m) => m.type === "config")?.language?.voice, COACH_VOICE);
      assert.match(joinTokens(debrief), /Freeze! Coach Gia here, nice catch on the Fake Bank Fraud Alert!/);

      const drill2 = await collectTurn(socket, [{ type: "dtmf", digit: "1" }]);
      assert.equal(drill2.find((m) => m.type === "config")?.language?.voice, ACTOR_VOICE_SARAH);
      assert.match(joinTokens(drill2), /it is Alex/);

      const skip = await collectTurn(socket, [{ type: "dtmf", digit: "3" }]);
      assert.equal(skip.find((m) => m.type === "config")?.language?.voice, ACTOR_VOICE_BRIAN);
      assert.match(joinTokens(skip), /BrightDesk Security/);

      const voiceFlag = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "that is a scam", last: true },
      ]);
      assert.equal(voiceFlag.find((m) => m.type === "config")?.language?.voice, COACH_VOICE);
      assert.match(joinTokens(voiceFlag), /Freeze! Coach Gia here, nice catch on the Fake IT Helpdesk/);

      const bye = await collectMessagesUntilEnd(socket, [{ type: "dtmf", digit: "*" }]);
      assert.equal(bye.some((m) => m.type === "config"), false);
      assert.match(joinTokens(bye), /2 practice drills \(2 flagged\)/);
      assert.equal(bye.at(-1)?.type, "end");
    } finally {
      socket.close();
      await close();
    }
  });

  it("supports lobby DTMF 2 (Defense Tips), 3 (Check a Call), 8 (AI News), 9 (SwiftLearn), 0 (Help), and direct voice scam check", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      news: createStaticNewsProvider(FALLBACK_NEWS_STORIES),
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      const tip = await collectTurn(socket, [
        { type: "setup", callSid: "CA_TEST_LOBBY" },
        { type: "dtmf", digit: "2" },
      ]);
      assert.match(joinTokens(tip), /^Quick defense tip:/);

      const checkIntro = await collectTurn(socket, [{ type: "dtmf", digit: "3" }]);
      assert.match(joinTokens(checkIntro), /gift cards or a texted security code/i);

      const checkReply = await collectTurn(socket, [
        {
          type: "prompt",
          voicePrompt: "someone called me asking for gift cards",
          last: true,
        },
      ]);
      assert.match(joinTokens(checkReply), /strongly like a scam/i);

      const news1 = await collectTurn(socket, [{ type: "dtmf", digit: "8" }]);
      assert.match(joinTokens(news1), /Parents Take a Closer Look at A-I Toys/);

      const news2 = await collectTurn(socket, [{ type: "dtmf", digit: "8" }]);
      assert.match(joinTokens(news2), /South Carolina Lawmakers/);

      const about = await collectTurn(socket, [{ type: "dtmf", digit: "9" }]);
      assert.match(joinTokens(about), /49 free online courses/);

      const help = await collectTurn(socket, [{ type: "dtmf", digit: "0" }]);
      assert.match(
        joinTokens(help),
        /Say start a drill or press 1, say defense tip or press 2, say check a call or press 3/,
      );

      const voiceClone = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "try the voice clone scam", last: true },
      ]);
      assert.equal(voiceClone.find((m) => m.type === "config")?.language?.voice, ACTOR_VOICE_SARAH);
      assert.match(joinTokens(voiceClone), /it is Alex/);
    } finally {
      socket.close();
      await close();
    }
  });

  it("auto-explains with Coach Gia if caller stays silent after a scenario, even after trailing DTMF interrupt", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 500,
      roleplaySilenceMs: 40,
      silenceNudgeMs: 500,
      estimateSpeechMs: () => 0,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      const opening = await collectTurn(socket, [
        { type: "setup", callSid: "CA_TEST_AUTO" },
        { type: "dtmf", digit: "1" },
      ]);
      assert.equal(opening.find((m) => m.type === "config")?.language?.voice, ACTOR_VOICE_MARK);

      // Simulate Twilio's trailing interrupt right after DTMF 1 — must NOT cancel the silence timer!
      socket.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "" }));

      const autoDebrief = await new Promise<RelayMsg[]>((resolve, reject) => {
        const msgs: RelayMsg[] = [];
        const timer = setTimeout(() => reject(new Error("timed out waiting for auto-debrief")), 1500);
        const onMessage = (raw: WebSocket.RawData) => {
          const msg = JSON.parse(raw.toString()) as RelayMsg;
          msgs.push(msg);
          if (msg.type === "text" && msg.last) {
            clearTimeout(timer);
            socket.off("message", onMessage);
            resolve(msgs);
          }
        };
        socket.on("message", onMessage);
      });

      assert.equal(autoDebrief.find((m) => m.type === "config")?.language?.voice, COACH_VOICE);
      assert.match(
        joinTokens(autoDebrief),
        /^Coach Gia jumping in! Since you stayed quiet, here is what just happened in the Fake Bank Fraud Alert\./,
      );
    } finally {
      socket.close();
      await close();
    }
  });

  it("never stores or forwards PII from mid-roleplay turns to the LLM", async () => {
    const seenHistories: ChatTurn[][] = [];
    const spyLlm: LlmClient = {
      async *streamReply(history) {
        seenHistories.push(history.map((turn) => ({ ...turn })));
        yield "Still waiting on that fictional six-digit code before the wire clears!";
      },
    };

    const { port, close } = await startRelay(spyLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      await collectTurn(socket, [
        { type: "setup", callSid: "CA_TEST_PII" },
        { type: "dtmf", digit: "1" },
      ]);

      const piiReplies = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "my card is 4111 1111 1111 1111", last: true },
      ]);
      assert.equal(piiReplies.find((m) => m.type === "config")?.language?.voice, COACH_VOICE);
      assert.match(joinTokens(piiReplies), /safety timeout/i);
      assert.equal(seenHistories.length, 0);

      await collectTurn(socket, [
        { type: "prompt", voicePrompt: "why are you rushing me", last: true },
      ]);
      assert.equal(seenHistories.length, 1);
      assert.equal(JSON.stringify(seenHistories[0]).includes("4111"), false);
    } finally {
      socket.close();
      await close();
    }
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
          yield "Our hold queue takes forty-five minutes. Please stay on the line.";
          return;
        }
        yield "If you hang up now the fictional transfer clears before anyone answers.";
      },
    };

    const { port, close } = await startRelay(spyLlm);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      await collectTurn(socket, [
        { type: "setup", callSid: "CA_TEST_BARGE" },
        { type: "dtmf", digit: "1" },
      ]);

      await collectTurn(socket, [{ type: "prompt", voicePrompt: "I will call back", last: true }]);

      socket.send(
        JSON.stringify({
          type: "interrupt",
          utteranceUntilInterrupt: "Our hold queue takes",
        }),
      );
      await wait(15);

      const flagged = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "no thanks I am hanging up", last: true },
      ]);
      assert.match(joinTokens(flagged), /Freeze! Coach Gia here/);
      assert.equal(seenHistories.length, 1);

      await collectTurn(socket, [{ type: "dtmf", digit: "1" }]);
      await collectTurn(socket, [{ type: "prompt", voicePrompt: "what happened to your phone", last: true }]);
      socket.send(
        JSON.stringify({
          type: "interrupt",
          utteranceUntilInterrupt: "I am borrowing",
        }),
      );
      await wait(15);
      await collectTurn(socket, [{ type: "prompt", voicePrompt: "who is with you right now", last: true }]);

      assert.equal(seenHistories.length, 3);
      assert.match(seenPrompts[2] ?? "", /jumped in right after you said "I am borrowing"/);
    } finally {
      socket.close();
      await close();
    }
  });

  it("sends the sentence-chunked welcome greeting over WebSocket after setup settles", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 20,
      silenceNudgeMs: 500,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      const replies = await collectTurn(socket, [{ type: "setup", callSid: "CA_TEST_GREET" }]);
      assert.equal(replies.length >= 2, true, "expected greeting split into sentence chunks");
      const greeting = joinTokens(replies);

      assert.match(greeting, /^Hello there, I am Gia, an A-I safety trainer/);
      assert.match(greeting, /Say start a drill or press 1 to spar with another A-I voice/);
      assert.match(greeting, /say defense tip or press 2, or say check a call or press 3/);
      assert.match(greeting, /say A-I news or press 8, or say SwiftLearn or press 9 anytime\.$/);
    } finally {
      socket.close();
      await close();
    }
  });

  it("sends at most one calm silence nudge in lobby and cancels on partial caller speech", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 5,
      silenceNudgeMs: 40,
      estimateSpeechMs: () => 0,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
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

      assert.match(
        nudge,
        /say start a drill or press 1, say defense tip or press 2, say check a call or press 3, say A-I news or press 8, or say SwiftLearn or press 9/i,
      );
      await wait(100);
      assert.equal(turns.length, 2);

      socket.send(JSON.stringify({ type: "prompt", voicePrompt: "start", last: false }));
      await wait(80);
      assert.equal(turns.length, 2);
    } finally {
      socket.close();
      await close();
    }
  });

  it("wraps up gracefully when maxCallDurationMs fires", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 500,
      silenceNudgeMs: 500,
      maxCallDurationMs: 60,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      const msgs = await collectMessagesUntilEnd(socket, [
        { type: "setup", callSid: "CA_TEST_MAX" },
      ]);
      assert.match(joinTokens(msgs), /six-minute hotline timer/i);
      assert.match(msgs.at(-1)?.handoffData ?? "", /max-call-duration/);
    } finally {
      socket.close();
      await close();
    }
  });

  it("drops stale in-flight news responses after an interrupt", async () => {
    const trigger: { release: () => void } = { release: () => {} };
    let calls = 0;
    const slowNews = {
      getStories: () => {
        calls += 1;
        return new Promise<typeof FALLBACK_NEWS_STORIES>((resolve) => {
          trigger.release = () => resolve(FALLBACK_NEWS_STORIES);
        });
      },
    };

    const { port, close } = await startRelay(createMockLlm(), { news: slowNews });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      const received: RelayMsg[] = [];
      socket.on("message", (raw) => {
        received.push(JSON.parse(raw.toString()) as RelayMsg);
      });

      socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_STALE" }));
      socket.send(JSON.stringify({ type: "dtmf", digit: "8" }));
      await wait(15);
      assert.equal(calls >= 1, true);
      socket.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "" }));
      await wait(15);
      trigger.release();
      await wait(30);

      assert.equal(received.length, 0);
    } finally {
      socket.close();
      await close();
    }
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
