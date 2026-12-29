import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import type { ChatTurn } from "../src/conversation.js";
import { createMockLlm, type LlmClient } from "../src/llm.js";
import { attachRelay, type RelayOptions } from "../src/relay.js";
import { ACTOR_VOICE_BRIAN, ACTOR_VOICE_MARK, ACTOR_VOICE_SARAH } from "../src/scams.js";

const COACH_VOICE = "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.80_0.80";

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
        yield "The hold queue takes forty-five minutes. ";
        yield "Read me that fictional six-digit code now.";
      },
    };
    const { port, close } = await startRelay(spyLlm);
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
      assert.match(joinTokens(debrief), /Freeze! Coach Gia here, nice catch on the Fake Bank Fraud Alert\./);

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
      assert.match(joinTokens(bye), /2 drills with 2 scams flagged/);
      assert.equal(bye.at(-1)?.type, "end");
    } finally {
      socket.close();
      await close();
    }
  });

  it("supports lobby DTMF 2 (Defense Tips), 3 (Check a Call with next-options prompt), and ignores removed 8/9", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      const tip = await collectTurn(socket, [
        { type: "setup", callSid: "CA_TEST_LOBBY" },
        { type: "dtmf", digit: "2" },
      ]);
      assert.match(joinTokens(tip), /^Quick tip:/);
      assert.match(joinTokens(tip), /What should we do next\? Say start a drill or press 1/);

      const checkIntro = await collectTurn(socket, [{ type: "dtmf", digit: "3" }]);
      assert.match(joinTokens(checkIntro), /skipping real names or numbers/i);

      const checkReply = await collectTurn(socket, [
        {
          type: "prompt",
          voicePrompt: "someone called me asking for gift cards",
          last: true,
        },
      ]);
      const checkSpoken = joinTokens(checkReply);
      assert.match(checkSpoken, /Strong scam warning/i);
      assert.match(
        checkSpoken,
        /What should we do next\? Say start a drill or press 1, defense tip or press 2, or check a call or press 3\.$/,
      );

      // Removed options 8 and 9 now fall back cleanly to the 3-option help prompt.
      const press8 = await collectTurn(socket, [{ type: "dtmf", digit: "8" }]);
      assert.match(joinTokens(press8), /^Say start a drill or press 1, defense tip or press 2, check a call or press 3/);
      assert.equal(/press 8|press 9/i.test(joinTokens(press8)), false);

      const press9 = await collectTurn(socket, [{ type: "dtmf", digit: "9" }]);
      assert.match(joinTokens(press9), /^Say start a drill or press 1, defense tip or press 2, check a call or press 3/);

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

  it("handles spoken option 3 from debrief by waiting for details before reading options again", async () => {
    const { port, close } = await startRelay(createMockLlm());
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      await collectTurn(socket, [
        { type: "setup", callSid: "CA_TEST_VOICE_OPT3" },
        { type: "dtmf", digit: "1" },
      ]);

      const debrief = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "that is a scam", last: true },
      ]);
      assert.match(joinTokens(debrief), /Freeze! Coach Gia here/);

      const checkIntro = await collectTurn(socket, [
        { type: "prompt", voicePrompt: "three", last: true },
      ]);
      const introSpoken = joinTokens(checkIntro);
      assert.match(introSpoken, /skipping real names or numbers/i);
      assert.equal(/what should we do next/i.test(introSpoken), false);

      const checkReply = await collectTurn(socket, [
        {
          type: "prompt",
          voicePrompt: "someone called me asking for gift cards",
          last: true,
        },
      ]);
      const checkSpoken = joinTokens(checkReply);
      assert.match(checkSpoken, /Strong scam warning/i);
      assert.match(
        checkSpoken,
        /What should we do next\? Say start a drill or press 1, defense tip or press 2, or check a call or press 3\.$/,
      );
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
      assert.match(joinTokens(autoDebrief), /^Coach Gia jumping in on the Fake Bank Fraud Alert\./);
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
        yield "Still waiting on that six-digit code!";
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
          yield "The hold queue takes forty-five minutes. Stay on the line.";
          return;
        }
        yield "If you hang up the transfer clears.";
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
          utteranceUntilInterrupt: "The hold queue takes",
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
      assert.match(seenPrompts[2] ?? "", /Caller jumped in right after "I am borrowing"/);
    } finally {
      socket.close();
      await close();
    }
  });

  it("sends the concise 3-option welcome greeting over WebSocket after setup settles", async () => {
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

      assert.match(greeting, /^Hi, I am Gia, your A-I scam-defense coach/);
      assert.match(greeting, /Say start a drill or press 1, defense tip or press 2, or check a call or press 3\.$/);
      assert.equal(/press 8|press 9/i.test(greeting), false);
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

      assert.match(nudge, /say start a drill or press 1, defense tip or press 2, or check a call or press 3/i);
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

  it("ends the call gracefully on 'let's wrap it up' and ignores trailing interrupts while finishing", async () => {
    const { port, close } = await startRelay(createMockLlm(), {
      greetingDelayMs: 500,
      silenceNudgeMs: 500,
      endDelayMs: 35,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await onceOpen(socket);

    try {
      socket.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_WRAPUP" }));
      const started = Date.now();
      const msgsPromise = collectMessagesUntilEnd(socket, [
        { type: "prompt", voicePrompt: "let's wrap it up", last: true },
      ]);
      // Trailing interrupt or prompt while Gia is saying goodbye must not abort hanging up.
      await wait(10);
      socket.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "Thanks for calling" }));
      socket.send(JSON.stringify({ type: "prompt", voicePrompt: "start a drill", last: true }));

      const msgs = await msgsPromise;
      const elapsed = Date.now() - started;
      const spoken = joinTokens(msgs);
      assert.match(spoken, /^Thanks for calling Ask Gia!/);
      assert.equal(/what should we do next/i.test(spoken), false);
      assert.equal(msgs.at(-1)?.type, "end");
      assert.match(msgs.at(-1)?.handoffData ?? "", /caller-goodbye/);
      assert.equal(elapsed >= 25, true, `expected delayed end frame, got ${elapsed}ms`);
    } finally {
      socket.close();
      await close();
    }
  });

  it("counts a multi-utterance scam check once, separates checks across modes, and omits checks when zero", async () => {
    const fastLlm: LlmClient = {
      async *streamReply() {
        yield "That sounds likely to be a scam. Hang up and verify independently.";
      },
    };

    // 1. Press 3, then story split into 3 utterances -> "1 scam check".
    {
      const { port, close } = await startRelay(fastLlm);
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await onceOpen(socket);
      try {
        await collectTurn(socket, [
          { type: "setup", callSid: "CA_CHECK_SPLIT" },
          { type: "dtmf", digit: "3" },
        ]);
        await collectTurn(socket, [{ type: "prompt", voicePrompt: "I got a call saying I won a lottery", last: true }]);
        await collectTurn(socket, [{ type: "prompt", voicePrompt: "they asked me to pay taxes upfront", last: true }]);
        await collectTurn(socket, [{ type: "prompt", voicePrompt: "using prepaid gift cards", last: true }]);
        const bye = await collectMessagesUntilEnd(socket, [
          { type: "prompt", voicePrompt: "goodbye", last: true },
        ]);
        assert.match(joinTokens(bye), /\b1 scam check\b/);
        assert.equal(/\b[23] scam checks\b/.test(joinTokens(bye)), false);
      } finally {
        socket.close();
        await close();
      }
    }

    // 2. Direct story from lobby followed by 2 follow-ups -> "1 scam check".
    {
      const { port, close } = await startRelay(fastLlm);
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await onceOpen(socket);
      try {
        await collectTurn(socket, [
          { type: "setup", callSid: "CA_CHECK_DIRECT" },
          { type: "prompt", voicePrompt: "I got a weird call saying I won a lottery", last: true },
        ]);
        await collectTurn(socket, [{ type: "prompt", voicePrompt: "they wanted my bank details to release the prize", last: true }]);
        await collectTurn(socket, [{ type: "prompt", voicePrompt: "and told me not to tell anyone", last: true }]);
        const bye = await collectMessagesUntilEnd(socket, [
          { type: "prompt", voicePrompt: "goodbye", last: true },
        ]);
        assert.match(joinTokens(bye), /\b1 scam check\b/);
        assert.equal(/\b[23] scam checks\b/.test(joinTokens(bye)), false);
      } finally {
        socket.close();
        await close();
      }
    }

    // 3. Two separate checks with a defense tip in between -> "2 scam checks".
    {
      const { port, close } = await startRelay(fastLlm);
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await onceOpen(socket);
      try {
        await collectTurn(socket, [
          { type: "setup", callSid: "CA_CHECK_TWO" },
          { type: "dtmf", digit: "3" },
        ]);
        await collectTurn(socket, [{ type: "prompt", voicePrompt: "someone asked me for a security code", last: true }]);
        await collectTurn(socket, [{ type: "dtmf", digit: "2" }]);
        await collectTurn(socket, [{ type: "dtmf", digit: "3" }]);
        await collectTurn(socket, [{ type: "prompt", voicePrompt: "another caller asked for gift cards", last: true }]);
        const bye = await collectMessagesUntilEnd(socket, [
          { type: "prompt", voicePrompt: "goodbye", last: true },
        ]);
        assert.match(joinTokens(bye), /\b2 scam checks\b/);
      } finally {
        socket.close();
        await close();
      }
    }

    // 4. Session with no checks -> recap does not mention checks.
    {
      const { port, close } = await startRelay(fastLlm);
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await onceOpen(socket);
      try {
        await collectTurn(socket, [
          { type: "setup", callSid: "CA_CHECK_NONE" },
          { type: "dtmf", digit: "2" },
        ]);
        const bye = await collectMessagesUntilEnd(socket, [
          { type: "prompt", voicePrompt: "goodbye", last: true },
        ]);
        assert.equal(/scam check/i.test(joinTokens(bye)), false);
        assert.match(joinTokens(bye), /\b1 tip\b/);
      } finally {
        socket.close();
        await close();
      }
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
    attachRelay(socket, llm, { endDelayMs: 0, ...options });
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
