import type { WebSocket } from "ws";
import {
  applyInterrupt,
  createSession,
  nextDtmfHint,
  planTurn,
  rememberAssistant,
  rememberUser,
  withRoundCheer,
  type SessionState,
} from "./conversation.js";
import type { LlmClient } from "./llm.js";
import { buildSystemPrompt, signOff } from "./prompt.js";
import { createSpokenStreamFilter } from "./safety.js";

type RelaySocket = WebSocket & { callSid?: string };

const sessions = new Map<string, SessionState>();
const aborters = new Map<string, AbortController>();

export function getSessionCount(): number {
  return sessions.size;
}

export function attachRelay(socket: RelaySocket, llm: LlmClient): void {
  socket.on("message", (raw) => {
    void handleMessage(socket, llm, raw.toString()).catch((error: unknown) => {
      logSafe("relay message failed", error);
      speak(socket, "Oops, my wires tangled. Try that job one more time.", true);
    });
  });

  socket.on("close", () => {
    if (socket.callSid) {
      abortTurn(socket.callSid);
      sessions.delete(socket.callSid);
      aborters.delete(socket.callSid);
    }
  });
}

async function handleMessage(socket: RelaySocket, llm: LlmClient, raw: string): Promise<void> {
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }

  const type = String(message.type ?? "");
  if (type === "setup") {
    const callSid = String(message.callSid ?? "");
    if (!callSid) {
      return;
    }
    socket.callSid = callSid;
    if (message.connectionType === "reconnect" && sessions.has(callSid)) {
      return;
    }
    sessions.set(callSid, createSession(callSid));
    return;
  }

  const callSid = socket.callSid;
  if (!callSid) {
    return;
  }
  const session = sessions.get(callSid);
  if (!session) {
    return;
  }

  if (type === "interrupt") {
    abortTurn(callSid);
    applyInterrupt(session, String(message.utteranceUntilInterrupt ?? ""));
    return;
  }

  if (type === "dtmf") {
    const digit = String(message.digit ?? "");
    if (digit === "9") {
      abortTurn(callSid);
      speak(socket, signOff(session.rounds, session.verdicts), true);
      endSession(socket, "caller-dtmf-goodbye");
    } else if (digit === "1") {
      abortTurn(callSid);
      speak(socket, nextDtmfHint(session), true);
    }
    return;
  }

  if (type === "prompt") {
    const last = message.last !== false;
    if (!last) {
      return;
    }
    const voicePrompt = String(message.voicePrompt ?? "");
    await handlePrompt(socket, llm, session, voicePrompt);
    return;
  }

  if (type === "error") {
    logSafe("conversationrelay error", message.description);
  }
}

async function handlePrompt(
  socket: RelaySocket,
  llm: LlmClient,
  session: SessionState,
  voicePrompt: string,
): Promise<void> {
  abortTurn(session.callSid);
  const plan = planTurn(session, voicePrompt);

  if (plan.type === "speak") {
    if (plan.storeInHistory) {
      rememberUser(session, voicePrompt);
      const spoken = rememberAssistant(session, plan.text, plan.countsAsRound);
      speak(socket, spoken, true);
    } else {
      // Never store PII, unsafe inputs, or canned redirects in session history.
      speak(socket, plan.text, true);
    }
    if (plan.endCall) {
      endSession(socket, "caller-goodbye");
    }
    return;
  }

  rememberUser(session, plan.userText);
  const controller = new AbortController();
  aborters.set(session.callSid, controller);
  session.speaking = true;

  const filter = createSpokenStreamFilter();
  const systemPrompt = buildSystemPrompt(session);
  let assembled = "";
  let failed = false;

  try {
    for await (const chunk of llm.streamReply(session.history, controller.signal, systemPrompt)) {
      if (controller.signal.aborted) {
        break;
      }
      const cleaned = filter.push(chunk);
      if (cleaned) {
        assembled += cleaned;
        sendText(socket, cleaned, false);
      }
    }
  } catch (error) {
    if (!isAbort(error)) {
      failed = true;
      logSafe("llm stream failed", error);
      assembled = "Hmm, my thinking cap slipped. Tell me the job one more time.";
      sendText(socket, assembled, false);
    }
  } finally {
    if (aborters.get(session.callSid) === controller) {
      aborters.delete(session.callSid);
    }
  }

  if (controller.signal.aborted) {
    session.speaking = false;
    return;
  }

  const flushed = filter.flush();
  if (!failed && flushed.text) {
    assembled += flushed.text;
    sendText(socket, flushed.text, false);
  }

  const trimmed = assembled.trim();
  if (!trimmed) {
    const fallback = rememberAssistant(
      session,
      "Hmm, my thinking cap slipped. Tell me the job one more time.",
      false,
    );
    speak(socket, fallback, true);
    session.speaking = false;
    return;
  }

  const guessPrompt = isGuessPromptQuestion(trimmed);
  const mentionsRound = /\bround\s+\d+\b/i.test(trimmed);
  let effectiveVerdict = failed ? null : flushed.verdict;
  let countsAsRound = false;

  if (!failed) {
    if (session.turnsInCurrentRound === 0 && guessPrompt) {
      effectiveVerdict = null;
      countsAsRound = false;
    } else {
      if (effectiveVerdict === null && (session.turnsInCurrentRound >= 1 || mentionsRound) && !guessPrompt) {
        effectiveVerdict = inferVerdict(trimmed, plan.userText);
      }
      countsAsRound =
        effectiveVerdict !== null ||
        ((session.turnsInCurrentRound >= 1 || mentionsRound) && !guessPrompt);
    }
  }

  const cheered = withRoundCheer(session, trimmed, countsAsRound);
  if (cheered !== trimmed) {
    const cheer = `That's round ${session.rounds + 1}!`;
    sendText(socket, /\s$/.test(assembled) ? cheer : ` ${cheer}`, false);
  }

  rememberAssistant(session, cheered, countsAsRound, effectiveVerdict ?? undefined);
  sendText(socket, "", true);
  session.speaking = false;
}

function isGuessPromptQuestion(text: string): boolean {
  if (!text.trim().endsWith("?")) {
    return false;
  }
  if (/\bround\s+\d+\b/i.test(text)) {
    return false;
  }
  return /\b(?:ai|human|both|could an ai|do you think|your guess)\b/i.test(text);
}

function inferVerdict(spoken: string, userText: string): "ai" | "human" | "both" | null {
  if (
    /\bboth together\b|\bjob for both\b|\bsay both\b|\bboth is\b|\bboth are\b|\bteamwork\b|\b(?:ai|an ai) can .{0,60}\b(?:and|but)\b.{0,40}\b(?:you|human|person)\b/i.test(
      spoken,
    )
  ) {
    return "both";
  }
  if (/\bjob for ai\b|\bsay ai\b|\b(?:an )?ai (?:can|is (?:great|awesome|fantastic|perfect|best))\b/i.test(spoken)) {
    return "ai";
  }
  if (
    /\bjob for a human\b|\bfor humans\b|\bsay human\b|\ba (?:human|person) should\b|\bhumans? (?:are|is) (?:best|better|great)\b/i.test(
      spoken,
    )
  ) {
    return "human";
  }
  if (/\b(?:spot on|nailed it|nice thinking|great thinking|exactly|you got it|totally right|yes)\b/i.test(spoken)) {
    if (/\bboth\b/i.test(userText)) {
      return "both";
    }
    if (/\bai\b/i.test(userText)) {
      return "ai";
    }
    if (/\b(?:human|person)\b/i.test(userText)) {
      return "human";
    }
  }
  return null;
}

function speak(socket: RelaySocket, text: string, last: boolean): void {
  sendText(socket, text, last);
}

function sendText(socket: RelaySocket, token: string, last: boolean): void {
  if (socket.readyState !== socket.OPEN) {
    return;
  }
  socket.send(
    JSON.stringify({
      type: "text",
      token,
      last,
      interruptible: true,
    }),
  );
}

function endSession(socket: RelaySocket, reason: string): void {
  if (socket.readyState !== socket.OPEN) {
    return;
  }
  socket.send(
    JSON.stringify({
      type: "end",
      handoffData: JSON.stringify({ reason }),
    }),
  );
}

function abortTurn(callSid: string): void {
  const controller = aborters.get(callSid);
  if (controller) {
    controller.abort();
    aborters.delete(callSid);
  }
}

function isAbort(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "name" in error && error.name === "AbortError");
}

function logSafe(label: string, detail: unknown): void {
  const message = detail instanceof Error ? detail.message : String(detail ?? "");
  console.error(`${label}: ${message}`);
}
