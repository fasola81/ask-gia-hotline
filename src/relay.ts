import type { WebSocket } from "ws";
import {
  applyInterrupt,
  createSession,
  planTurn,
  presentNewsStory,
  rememberAssistant,
  rememberEducationalTurn,
  rememberUser,
  startMysteryCase,
  withRoundCheer,
  type SessionState,
} from "./conversation.js";
import type { LlmClient } from "./llm.js";
import { createStaticNewsProvider, type NewsProvider } from "./news.js";
import {
  ABOUT_SWIFTLEARN_SPOKEN,
  ASK_HUMAN_FIRST_SPOKEN,
  buildSystemPrompt,
  MAX_CALL_WRAP_UP_PREFIX,
  SILENCE_NUDGE_1,
  signOff,
  WELCOME_GREETING,
} from "./prompt.js";
import { createSpokenStreamFilter, formatForTts } from "./safety.js";

type RelaySocket = WebSocket & { callSid?: string };

export type RelayOptions = {
  greetingDelayMs?: number;
  silenceNudgeMs?: number;
  maxCallDurationMs?: number;
  estimateSpeechMs?: (text: string) => number;
  news?: NewsProvider;
};

const DEFAULT_GREETING_DELAY_MS = 500;
const DEFAULT_SILENCE_NUDGE_MS = 20_000;
const DEFAULT_MAX_CALL_DURATION_MS = 360_000;

const DTMF_VOTES: Record<string, string> = {
  "1": "I pick AI",
  "2": "I pick human",
  "3": "I pick both together",
};

const DTMF_NO_ACTIVE_CASE =
  "Nice keypad move! Press 0 for a task challenge first, then 1 for AI, 2 for Human, or 3 for Both. Or press 4 for live AI news!";

const DTMF_HELP =
  "Keypad guide: 4 for AI news, 5 for SwiftLearn, 6 for Ask a Human First, 0 for a task challenge, 1 to 3 to vote, or 9 to wrap up!";

const sessions = new Map<string, SessionState>();
const aborters = new Map<string, AbortController>();
const turnSeqs = new Map<string, number>();
const greetingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const silenceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const maxCallTimers = new Map<string, ReturnType<typeof setTimeout>>();

function nextTurnSeq(callSid: string): number {
  const next = (turnSeqs.get(callSid) ?? 0) + 1;
  turnSeqs.set(callSid, next);
  return next;
}

function isCurrentTurn(callSid: string, seq: number): boolean {
  return turnSeqs.get(callSid) === seq;
}

function defaultEstimateSpeechMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(60_000, Math.max(3_500, Math.round(words * 520) + 2_500));
}

export function getSessionCount(): number {
  return sessions.size;
}

export function attachRelay(socket: RelaySocket, llm: LlmClient, options: RelayOptions = {}): void {
  const resolved: Required<RelayOptions> = {
    greetingDelayMs: options.greetingDelayMs ?? DEFAULT_GREETING_DELAY_MS,
    silenceNudgeMs: options.silenceNudgeMs ?? DEFAULT_SILENCE_NUDGE_MS,
    maxCallDurationMs: options.maxCallDurationMs ?? DEFAULT_MAX_CALL_DURATION_MS,
    estimateSpeechMs: options.estimateSpeechMs ?? defaultEstimateSpeechMs,
    news: options.news ?? createStaticNewsProvider(),
  };

  socket.on("message", (raw) => {
    void handleMessage(socket, llm, resolved, raw.toString()).catch((error: unknown) => {
      logSafe("relay message failed", error);
      speak(socket, "Oops, my wires tangled. Try asking that one more time.", true);
    });
  });

  socket.on("close", () => {
    if (socket.callSid) {
      cleanupCall(socket.callSid);
    }
  });
}

async function handleMessage(
  socket: RelaySocket,
  llm: LlmClient,
  opts: Required<RelayOptions>,
  raw: string,
): Promise<void> {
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
    const session = createSession(callSid);
    sessions.set(callSid, session);
    console.log("relay setup");
    startMaxCallTimer(socket, session, opts);
    scheduleWelcomeGreeting(socket, session, opts);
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
    console.log("relay interrupt");
    nextTurnSeq(callSid);
    clearGreetingTimer(callSid);
    clearSilenceTimer(callSid);
    session.silenceNudges = 0;
    abortTurn(callSid);
    applyInterrupt(session, String(message.utteranceUntilInterrupt ?? ""));
    return;
  }

  if (type === "dtmf") {
    const seq = nextTurnSeq(callSid);
    clearGreetingTimer(callSid);
    clearSilenceTimer(callSid);
    session.silenceNudges = 0;
    const digit = String(message.digit ?? "");
    console.log(`relay dtmf digit=${/^[0-9#*]$/.test(digit) ? digit : "other"}`);
    if (digit === "9") {
      abortTurn(callSid);
      speak(socket, signOff(session.rounds, session.verdicts), true);
      endSession(socket, callSid, "caller-dtmf-goodbye");
      return;
    }
    if (digit === "0") {
      abortTurn(callSid);
      const { spoken } = startMysteryCase(session);
      speak(socket, spoken, true);
      scheduleSilenceNudge(socket, session, spoken, opts);
      return;
    }
    if (digit === "4") {
      abortTurn(callSid);
      const stories = await opts.news.getStories();
      if (!isCurrentTurn(callSid, seq) || sessions.get(callSid) !== session) {
        return;
      }
      const spoken = presentNewsStory(session, stories, session.mode === "news");
      speak(socket, spoken, true);
      scheduleSilenceNudge(socket, session, spoken, opts);
      return;
    }
    if (digit === "5") {
      abortTurn(callSid);
      rememberEducationalTurn(session, "Tell me about SwiftLearn.ai.", ABOUT_SWIFTLEARN_SPOKEN);
      speak(socket, ABOUT_SWIFTLEARN_SPOKEN, true);
      scheduleSilenceNudge(socket, session, ABOUT_SWIFTLEARN_SPOKEN, opts);
      return;
    }
    if (digit === "6") {
      abortTurn(callSid);
      rememberEducationalTurn(session, "What is the Ask a Human First rule?", ASK_HUMAN_FIRST_SPOKEN);
      speak(socket, ASK_HUMAN_FIRST_SPOKEN, true);
      scheduleSilenceNudge(socket, session, ASK_HUMAN_FIRST_SPOKEN, opts);
      return;
    }
    const voteText = DTMF_VOTES[digit];
    if (voteText) {
      if (session.activeCase || session.turnsInCurrentRound > 0) {
        await handlePrompt(socket, llm, opts, session, voteText);
      } else {
        abortTurn(callSid);
        speak(socket, DTMF_NO_ACTIVE_CASE, true);
        scheduleSilenceNudge(socket, session, DTMF_NO_ACTIVE_CASE, opts);
      }
      return;
    }
    abortTurn(callSid);
    speak(socket, DTMF_HELP, true);
    scheduleSilenceNudge(socket, session, DTMF_HELP, opts);
    return;
  }

  if (type === "prompt") {
    clearGreetingTimer(callSid);
    clearSilenceTimer(callSid);
    session.silenceNudges = 0;
    const last = message.last !== false;
    if (!last) {
      return;
    }
    const voicePrompt = String(message.voicePrompt ?? "");
    await handlePrompt(socket, llm, opts, session, voicePrompt);
    return;
  }

  if (type === "error") {
    logSafe("conversationrelay error", message.description);
  }
}

async function handlePrompt(
  socket: RelaySocket,
  llm: LlmClient,
  opts: Required<RelayOptions>,
  session: SessionState,
  voicePrompt: string,
): Promise<void> {
  abortTurn(session.callSid);
  const mySeq = nextTurnSeq(session.callSid);
  const plan = planTurn(session, voicePrompt);
  const wordCount = voicePrompt.trim().split(/\s+/).filter(Boolean).length;
  console.log(`relay prompt plan=${plan.type} mode=${session.mode} words=${wordCount}`);

  if (plan.type === "surprise") {
    const { spoken } = startMysteryCase(session);
    speak(socket, spoken, true);
    scheduleSilenceNudge(socket, session, spoken, opts);
    return;
  }

  if (plan.type === "skip") {
    const { spoken } = startMysteryCase(session, { swapped: true });
    speak(socket, spoken, true);
    scheduleSilenceNudge(socket, session, spoken, opts);
    return;
  }

  if (plan.type === "news") {
    const stories = await opts.news.getStories();
    if (!isCurrentTurn(session.callSid, mySeq) || sessions.get(session.callSid) !== session) {
      return;
    }
    const spoken = presentNewsStory(session, stories, { advance: plan.next, topic: plan.topic });
    speak(socket, spoken, true);
    scheduleSilenceNudge(socket, session, spoken, opts);
    return;
  }

  if (plan.type === "speak") {
    if (plan.storeInHistory) {
      if (plan.nextMode === "explore") {
        rememberEducationalTurn(session, voicePrompt, plan.text);
      } else {
        rememberUser(session, voicePrompt);
        rememberAssistant(session, plan.text, plan.countsAsRound);
      }
      speak(socket, plan.text, true);
    } else {
      // Never store PII, unsafe inputs, or canned redirects in session history.
      speak(socket, plan.text, true);
    }
    if (plan.endCall) {
      endSession(socket, session.callSid, "caller-goodbye");
    } else {
      scheduleSilenceNudge(socket, session, plan.text, opts);
    }
    return;
  }

  rememberUser(session, plan.userText);
  const controller = new AbortController();
  aborters.set(session.callSid, controller);
  session.speaking = true;

  const filter = createSpokenStreamFilter();
  const systemPrompt = buildSystemPrompt({
    mode: session.mode,
    rounds: session.rounds,
    turnsInCurrentRound: session.turnsInCurrentRound,
    activeCasePrompt: session.activeCase?.prompt,
    activeCaseExpected: session.activeCase?.expected,
    activeCaseWhy: session.activeCase?.why,
    activeNewsStory: session.activeNewsStory,
    lastInterruptedUtterance: session.lastInterruptedUtterance || undefined,
    recentOpeners: session.recentOpeners,
  });
  let assembled = "";
  let failed = false;
  const llmStartMs = Date.now();
  let firstTokenMs: number | null = null;

  try {
    for await (const chunk of llm.streamReply(session.history, controller.signal, systemPrompt)) {
      if (controller.signal.aborted || !isCurrentTurn(session.callSid, mySeq)) {
        break;
      }
      const cleaned = filter.push(chunk);
      if (cleaned) {
        if (firstTokenMs === null) {
          firstTokenMs = Date.now() - llmStartMs;
        }
        assembled += cleaned;
        sendText(socket, cleaned, false);
      }
    }
  } catch (error) {
    if (!isAbort(error) && isCurrentTurn(session.callSid, mySeq)) {
      failed = true;
      logSafe("llm stream failed", error);
      assembled = "Hmm, my thinking cap slipped. Try asking that one more time.";
      sendText(socket, assembled, false);
    }
  } finally {
    if (aborters.get(session.callSid) === controller) {
      aborters.delete(session.callSid);
    }
  }

  if (controller.signal.aborted || !isCurrentTurn(session.callSid, mySeq)) {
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
      "Hmm, my thinking cap slipped. Try asking that one more time.",
      false,
    );
    speak(socket, fallback, true);
    session.speaking = false;
    scheduleSilenceNudge(socket, session, fallback, opts);
    return;
  }

  const guessPrompt = isGuessPromptQuestion(trimmed);
  const mentionsRound = /\bround\s+\d+\b/i.test(trimmed);
  let effectiveVerdict = failed ? null : flushed.verdict;
  let countsAsRound = false;

  if (!failed) {
    if (session.mode === "news") {
      // Never count educational news Q&A as a game round unless the LLM explicitly closed a task verdict.
      countsAsRound = effectiveVerdict !== null && !guessPrompt;
    } else if (session.mode === "explore") {
      if (effectiveVerdict !== null && !guessPrompt) {
        countsAsRound = true;
      } else if (guessPrompt) {
        session.mode = "game";
        countsAsRound = false;
      }
    } else if (session.turnsInCurrentRound === 0 && guessPrompt) {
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
    const suffix =
      cheered.startsWith(trimmed)
        ? cheered.slice(trimmed.length).trimStart()
        : `That's round ${session.rounds + 1}!`;
    sendText(socket, /\s$/.test(assembled) ? suffix : ` ${suffix}`, false);
  }

  rememberAssistant(session, cheered, countsAsRound, effectiveVerdict ?? undefined);
  const totalMs = Date.now() - llmStartMs;
  console.log(`relay llm firstTokenMs=${firstTokenMs ?? totalMs} totalMs=${totalMs} rounds=${session.rounds}`);
  sendText(socket, "", true);
  session.speaking = false;
  scheduleSilenceNudge(socket, session, cheered, opts);
}

function startMaxCallTimer(
  socket: RelaySocket,
  session: SessionState,
  opts: Required<RelayOptions>,
): void {
  if (maxCallTimers.has(session.callSid)) {
    return;
  }
  const timer = setTimeout(() => {
    maxCallTimers.delete(session.callSid);
    if (socket.readyState !== socket.OPEN) {
      return;
    }
    clearSilenceTimer(session.callSid);
    abortTurn(session.callSid);
    const wrapUp = `${MAX_CALL_WRAP_UP_PREFIX} ${signOff(session.rounds, session.verdicts)}`;
    speak(socket, wrapUp, true);
    endSession(socket, session.callSid, "max-call-duration");
  }, opts.maxCallDurationMs);
  maxCallTimers.set(session.callSid, timer);
}

function scheduleWelcomeGreeting(
  socket: RelaySocket,
  session: SessionState,
  opts: Required<RelayOptions>,
): void {
  clearGreetingTimer(session.callSid);
  const timer = setTimeout(() => {
    greetingTimers.delete(session.callSid);
    if (socket.readyState !== socket.OPEN) {
      return;
    }
    if (sessions.get(session.callSid) !== session) {
      return;
    }
    session.lastAssistantFull = WELCOME_GREETING;
    speak(socket, WELCOME_GREETING, true);
    scheduleSilenceNudge(socket, session, WELCOME_GREETING, opts);
  }, opts.greetingDelayMs);
  greetingTimers.set(session.callSid, timer);
}

function scheduleSilenceNudge(
  socket: RelaySocket,
  session: SessionState,
  lastSpokenText: string,
  opts: Required<RelayOptions>,
  baseGraceMs?: number,
): void {
  clearSilenceTimer(session.callSid);
  if (session.silenceNudges >= 1 || socket.readyState !== socket.OPEN) {
    return;
  }
  const delay = (baseGraceMs ?? opts.estimateSpeechMs(lastSpokenText)) + opts.silenceNudgeMs;
  const timer = setTimeout(() => {
    silenceTimers.delete(session.callSid);
    if (socket.readyState !== socket.OPEN || session.speaking) {
      return;
    }
    if (sessions.get(session.callSid) !== session) {
      return;
    }
    session.silenceNudges += 1;
    speak(socket, SILENCE_NUDGE_1, true);
  }, delay);
  silenceTimers.set(session.callSid, timer);
}

function clearGreetingTimer(callSid: string): void {
  const timer = greetingTimers.get(callSid);
  if (timer) {
    clearTimeout(timer);
    greetingTimers.delete(callSid);
  }
}

function clearSilenceTimer(callSid: string): void {
  const timer = silenceTimers.get(callSid);
  if (timer) {
    clearTimeout(timer);
    silenceTimers.delete(callSid);
  }
}

function clearAllTimers(callSid: string): void {
  clearGreetingTimer(callSid);
  clearSilenceTimer(callSid);
  const maxTimer = maxCallTimers.get(callSid);
  if (maxTimer) {
    clearTimeout(maxTimer);
    maxCallTimers.delete(callSid);
  }
}

function cleanupCall(callSid: string): void {
  nextTurnSeq(callSid);
  clearAllTimers(callSid);
  abortTurn(callSid);
  sessions.delete(callSid);
  aborters.delete(callSid);
  turnSeqs.delete(callSid);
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
      token: formatForTts(token),
      last,
      interruptible: true,
    }),
  );
}

function endSession(socket: RelaySocket, callSid: string, reason: string): void {
  clearAllTimers(callSid);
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
