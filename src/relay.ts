import type { WebSocket } from "ws";
import {
  applyInterrupt,
  autoDebriefActiveScam,
  createSession,
  flagActiveScam,
  getRoleplayHint,
  planTurn,
  presentDefenseTip,
  presentNewsStory,
  rememberAssistant,
  rememberEducationalTurn,
  rememberUser,
  startCheckCallIntro,
  startScamDrill,
  type SessionState,
} from "./conversation.js";
import type { LlmClient } from "./llm.js";
import { createStaticNewsProvider, type NewsProvider } from "./news.js";
import {
  buildSystemPrompt,
  HELP_SPOKEN,
  MAX_CALL_WRAP_UP_PREFIX,
  NEXT_OPTIONS_PROMPT,
  ROLEPLAY_HELP_SPOKEN,
  SILENCE_NUDGE_1,
  signOff,
  WELCOME_GREETING,
} from "./prompt.js";
import {
  createSpeechChunker,
  createSpokenStreamFilter,
  formatForTts,
  splitIntoSpokenChunks,
} from "./safety.js";

type RelaySocket = WebSocket & { callSid?: string };

export type RelayOptions = {
  greetingDelayMs?: number;
  silenceNudgeMs?: number;
  roleplaySilenceMs?: number;
  maxCallDurationMs?: number;
  endDelayMs?: number;
  estimateSpeechMs?: (text: string) => number;
  news?: NewsProvider;
  coachVoice?: string;
  ttsProvider?: string;
};

const DEFAULT_COACH_VOICE = "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.80_0.80";
const DEFAULT_TTS_PROVIDER = "ElevenLabs";
const DEFAULT_GREETING_DELAY_MS = 4_000;
const DEFAULT_SILENCE_NUDGE_MS = 20_000;
const DEFAULT_ROLEPLAY_SILENCE_MS = 6_000;
const DEFAULT_MAX_CALL_DURATION_MS = 360_000;
const DTMF_INTERRUPT_GRACE_MS = 350;

const sessions = new Map<string, SessionState>();
const aborters = new Map<string, AbortController>();
const turnSeqs = new Map<string, number>();
const greetingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const silenceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const maxCallTimers = new Map<string, ReturnType<typeof setTimeout>>();
const endTimers = new Map<string, ReturnType<typeof setTimeout>>();
const endingSessions = new Set<string>();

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

function defaultEstimateRoleplaySpeechMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(30_000, Math.max(2_500, Math.round(words * 390) + 1_500));
}

function estimateEndDelayMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(12_000, Math.max(2_500, Math.round(words * 420) + 1_200));
}

export function getSessionCount(): number {
  return sessions.size;
}

export function attachRelay(socket: RelaySocket, llm: LlmClient, options: RelayOptions = {}): void {
  const hasCustomEstimator = Boolean(options.estimateSpeechMs);
  const resolved = {
    greetingDelayMs: options.greetingDelayMs ?? DEFAULT_GREETING_DELAY_MS,
    silenceNudgeMs: options.silenceNudgeMs ?? DEFAULT_SILENCE_NUDGE_MS,
    roleplaySilenceMs: options.roleplaySilenceMs ?? DEFAULT_ROLEPLAY_SILENCE_MS,
    maxCallDurationMs: options.maxCallDurationMs ?? DEFAULT_MAX_CALL_DURATION_MS,
    endDelayMs: options.endDelayMs,
    estimateSpeechMs: options.estimateSpeechMs ?? defaultEstimateSpeechMs,
    news: options.news ?? createStaticNewsProvider(),
    coachVoice: options.coachVoice ?? DEFAULT_COACH_VOICE,
    ttsProvider: options.ttsProvider ?? DEFAULT_TTS_PROVIDER,
  };

  socket.on("message", (raw) => {
    void handleMessage(socket, llm, resolved, hasCustomEstimator, raw.toString()).catch(
      (error: unknown) => {
        logSafe("relay message failed", error);
        const session = socket.callSid ? sessions.get(socket.callSid) : undefined;
        if (session) {
          ensureVoice(socket, session, resolved.coachVoice, resolved.ttsProvider);
        }
        speak(socket, "Oops, my wires tangled. Try asking that one more time.", true);
      },
    );
  });

  socket.on("close", () => {
    if (socket.callSid) {
      cleanupCall(socket.callSid);
    }
  });
}

type ResolvedRelayOptions = {
  greetingDelayMs: number;
  silenceNudgeMs: number;
  roleplaySilenceMs: number;
  maxCallDurationMs: number;
  endDelayMs?: number;
  estimateSpeechMs: (text: string) => number;
  news: NewsProvider;
  coachVoice: string;
  ttsProvider: string;
};

async function handleMessage(
  socket: RelaySocket,
  llm: LlmClient,
  opts: ResolvedRelayOptions,
  hasCustomEstimator: boolean,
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
    const session = createSession(callSid, opts.coachVoice);
    sessions.set(callSid, session);
    console.log("relay setup");
    // Proactively warm the news cache before the caller finishes hearing the greeting.
    void opts.news.getStories().catch(() => {});
    startMaxCallTimer(socket, session, opts, hasCustomEstimator);
    scheduleWelcomeGreeting(socket, session, opts, hasCustomEstimator);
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

  if (endingSessions.has(callSid) && (type === "interrupt" || type === "dtmf" || type === "prompt")) {
    return;
  }

  if (type === "interrupt") {
    if (
      !session.newsFetchInFlight &&
      session.lastDtmfAtMs > 0 &&
      Date.now() - session.lastDtmfAtMs < DTMF_INTERRUPT_GRACE_MS
    ) {
      session.lastDtmfAtMs = 0;
      console.log("relay interrupt ignored-after-dtmf");
      return;
    }
    session.lastDtmfAtMs = 0;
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
    session.lastDtmfAtMs = Date.now();
    clearGreetingTimer(callSid);
    clearSilenceTimer(callSid);
    session.silenceNudges = 0;
    const digit = String(message.digit ?? "");
    console.log(`relay dtmf digit=${/^[0-9#*]$/.test(digit) ? digit : "other"} mode=${session.mode}`);

    if (digit === "*" || digit === "#") {
      abortTurn(callSid);
      const closing = signOff(currentSummary(session));
      ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
      speak(socket, closing, true);
      endSession(socket, callSid, "caller-dtmf-goodbye", closing, opts.endDelayMs);
      return;
    }
    if (digit === "1") {
      abortTurn(callSid);
      if (session.mode === "roleplay") {
        const spoken = flagActiveScam(session);
        ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
        speak(socket, spoken, true);
        scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
      } else {
        const { scenario, spoken } = startScamDrill(session);
        ensureVoice(socket, session, scenario.voice, opts.ttsProvider);
        speak(socket, spoken, true);
        scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
      }
      return;
    }
    if (digit === "2") {
      abortTurn(callSid);
      if (session.mode === "roleplay") {
        const hint = getRoleplayHint(session);
        ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
        speak(socket, hint, true);
        scheduleSilenceNudge(socket, session, hint, opts, hasCustomEstimator);
      } else {
        const { spoken } = presentDefenseTip(session);
        ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
        speak(socket, spoken, true);
        scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
      }
      return;
    }
    if (digit === "3") {
      abortTurn(callSid);
      if (session.mode === "roleplay") {
        const { scenario, spoken } = startScamDrill(session);
        ensureVoice(socket, session, scenario.voice, opts.ttsProvider);
        speak(socket, spoken, true);
        scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
      } else {
        const spoken = startCheckCallIntro(session);
        ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
        speak(socket, spoken, true);
        scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
      }
      return;
    }
    abortTurn(callSid);
    const help = session.mode === "roleplay" ? ROLEPLAY_HELP_SPOKEN : HELP_SPOKEN;
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, help, true);
    scheduleSilenceNudge(socket, session, help, opts, hasCustomEstimator);
    return;
  }

  if (type === "prompt") {
    session.lastDtmfAtMs = 0;
    clearGreetingTimer(callSid);
    clearSilenceTimer(callSid);
    session.silenceNudges = 0;
    const last = message.last !== false;
    if (!last) {
      return;
    }
    const voicePrompt = String(message.voicePrompt ?? "");
    await handlePrompt(socket, llm, opts, hasCustomEstimator, session, voicePrompt);
    return;
  }

  if (type === "info") {
    console.log(`relay info name=${String(message.name ?? "unknown")}`);
    return;
  }

  if (type === "error") {
    logSafe("conversationrelay error", message.description);
  }
}

async function handlePrompt(
  socket: RelaySocket,
  llm: LlmClient,
  opts: ResolvedRelayOptions,
  hasCustomEstimator: boolean,
  session: SessionState,
  voicePrompt: string,
): Promise<void> {
  abortTurn(session.callSid);
  const mySeq = nextTurnSeq(session.callSid);
  const plan = planTurn(session, voicePrompt);
  const wordCount = voicePrompt.trim().split(/\s+/).filter(Boolean).length;
  console.log(`relay prompt plan=${plan.type} mode=${session.mode} words=${wordCount}`);

  if (plan.type === "start_drill") {
    const { scenario, spoken } = startScamDrill(session, plan.scenarioId);
    ensureVoice(socket, session, scenario.voice, opts.ttsProvider);
    speak(socket, spoken, true);
    scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
    return;
  }

  if (plan.type === "flag_scam") {
    const spoken = flagActiveScam(session);
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, spoken, true);
    scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
    return;
  }

  if (plan.type === "hint") {
    const hint = getRoleplayHint(session);
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, hint, true);
    scheduleSilenceNudge(socket, session, hint, opts, hasCustomEstimator);
    return;
  }

  if (plan.type === "check_call") {
    if (!plan.userText) {
      const spoken = startCheckCallIntro(session);
      ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
      speak(socket, spoken, true);
      scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
      return;
    }
    session.mode = "check";
    session.currentCheckCounted = false;
    session.activeScenario = null;
    session.activeNewsStory = null;
    session.activeTip = null;
    session.roleplayTurns = 0;
    await streamLlmTurn(socket, llm, opts, hasCustomEstimator, session, mySeq, plan.userText);
    return;
  }

  if (plan.type === "news") {
    const stories = await opts.news.getStories();
    if (!isCurrentTurn(session.callSid, mySeq) || sessions.get(session.callSid) !== session) {
      return;
    }
    const spoken = presentNewsStory(session, stories, { advance: plan.next, topic: plan.topic });
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, spoken, true);
    scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
    return;
  }

  if (plan.type === "tip") {
    const { spoken } = presentDefenseTip(session);
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, spoken, true);
    scheduleSilenceNudge(socket, session, spoken, opts, hasCustomEstimator);
    return;
  }

  if (plan.type === "speak") {
    if (plan.storeInHistory) {
      if (plan.nextMode === "explore") {
        rememberEducationalTurn(session, voicePrompt, plan.text);
      } else {
        rememberUser(session, voicePrompt);
        rememberAssistant(session, plan.text);
      }
    }
    // Never store PII, unsafe inputs, or canned redirects in session history.
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, plan.text, true);
    if (plan.endCall) {
      endSession(socket, session.callSid, "caller-goodbye", plan.text, opts.endDelayMs);
    } else {
      scheduleSilenceNudge(socket, session, plan.text, opts, hasCustomEstimator);
    }
    return;
  }

  await streamLlmTurn(socket, llm, opts, hasCustomEstimator, session, mySeq, plan.userText);
}

async function streamLlmTurn(
  socket: RelaySocket,
  llm: LlmClient,
  opts: ResolvedRelayOptions,
  hasCustomEstimator: boolean,
  session: SessionState,
  mySeq: number,
  userText: string,
): Promise<void> {
  if (session.mode === "check" && !session.currentCheckCounted) {
    session.checksCount += 1;
    session.currentCheckCounted = true;
  }
  const targetVoice =
    session.mode === "roleplay" && session.activeScenario && session.roleplayTurns < 3
      ? session.activeScenario.voice
      : opts.coachVoice;
  ensureVoice(socket, session, targetVoice, opts.ttsProvider);

  rememberUser(session, userText);
  const controller = new AbortController();
  aborters.set(session.callSid, controller);
  session.speaking = true;

  const filter = createSpokenStreamFilter();
  const chunker = createSpeechChunker();
  const systemPrompt = buildSystemPrompt({
    mode: session.mode,
    activeScenario: session.activeScenario,
    roleplayTurns: session.roleplayTurns,
    activeNewsStory: session.activeNewsStory,
    activeTip: session.activeTip,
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
        for (const phrase of chunker.push(cleaned)) {
          if (firstTokenMs === null) {
            firstTokenMs = Date.now() - llmStartMs;
          }
          assembled += phrase;
          sendText(socket, phrase, false);
        }
      }
    }
  } catch (error) {
    if (!isAbort(error) && isCurrentTurn(session.callSid, mySeq)) {
      failed = true;
      logSafe("llm stream failed", error);
      assembled = "Hmm, my wires tangled for a second. Say that one more time, or say scam or press 1 to flag it.";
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

  if (!failed) {
    const flushed = filter.flush();
    if (flushed.text) {
      for (const phrase of chunker.push(flushed.text)) {
        if (firstTokenMs === null) {
          firstTokenMs = Date.now() - llmStartMs;
        }
        assembled += phrase;
        sendText(socket, phrase, false);
      }
    }
    const tail = chunker.flush();
    if (tail) {
      if (firstTokenMs === null) {
        firstTokenMs = Date.now() - llmStartMs;
      }
      assembled += tail;
      sendText(socket, tail, false);
    }
  }

  const trimmed = assembled.trim();
  if (!trimmed) {
    const fallback = rememberAssistant(
      session,
      "Hmm, my wires tangled for a second. Try asking that one more time.",
    );
    speak(socket, fallback, true);
    session.speaking = false;
    scheduleSilenceNudge(socket, session, fallback, opts, hasCustomEstimator);
    return;
  }

  let finalSpoken = trimmed;
  if (!failed && session.mode === "check" && !/\bpress\s+[123]\b/i.test(trimmed)) {
    const sep = /\s$/.test(assembled) ? "" : " ";
    const promptChunks = splitIntoSpokenChunks(NEXT_OPTIONS_PROMPT);
    for (let i = 0; i < promptChunks.length; i += 1) {
      const piece = i === 0 ? `${sep}${promptChunks[i]!}` : promptChunks[i]!;
      sendText(socket, piece, false);
    }
    finalSpoken = `${trimmed} ${NEXT_OPTIONS_PROMPT}`;
  }

  rememberAssistant(session, finalSpoken);
  const totalMs = Date.now() - llmStartMs;
  console.log(`relay llm firstTokenMs=${firstTokenMs ?? totalMs} totalMs=${totalMs} mode=${session.mode}`);
  sendText(socket, "", true);
  session.speaking = false;
  scheduleSilenceNudge(socket, session, finalSpoken, opts, hasCustomEstimator);
}

function currentSummary(session: SessionState) {
  return {
    drillsCompleted: session.drillsCompleted,
    scamsFlagged: session.scamsFlagged,
    checksCount: session.checksCount,
    newsCount: session.newsReadCount,
    tipsCount: session.tipsSharedCount,
  };
}

function startMaxCallTimer(
  socket: RelaySocket,
  session: SessionState,
  opts: ResolvedRelayOptions,
  _hasCustomEstimator: boolean,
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
    const wrapUp = `${MAX_CALL_WRAP_UP_PREFIX} ${signOff(currentSummary(session))}`;
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, wrapUp, true);
    endSession(socket, session.callSid, "max-call-duration", wrapUp, opts.endDelayMs);
  }, opts.maxCallDurationMs);
  maxCallTimers.set(session.callSid, timer);
}

function scheduleWelcomeGreeting(
  socket: RelaySocket,
  session: SessionState,
  opts: ResolvedRelayOptions,
  hasCustomEstimator: boolean,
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
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
    speak(socket, WELCOME_GREETING, true);
    scheduleSilenceNudge(socket, session, WELCOME_GREETING, opts, hasCustomEstimator);
  }, opts.greetingDelayMs);
  greetingTimers.set(session.callSid, timer);
}

function scheduleSilenceNudge(
  socket: RelaySocket,
  session: SessionState,
  lastSpokenText: string,
  opts: ResolvedRelayOptions,
  hasCustomEstimator: boolean,
): void {
  clearSilenceTimer(session.callSid);
  if (socket.readyState !== socket.OPEN) {
    return;
  }

  if (session.mode === "roleplay" && session.activeScenario) {
    const speechMs = hasCustomEstimator
      ? opts.estimateSpeechMs(lastSpokenText)
      : defaultEstimateRoleplaySpeechMs(lastSpokenText);
    const delay = speechMs + opts.roleplaySilenceMs;
    const timer = setTimeout(() => {
      silenceTimers.delete(session.callSid);
      if (socket.readyState !== socket.OPEN || session.speaking) {
        return;
      }
      if (sessions.get(session.callSid) !== session) {
        return;
      }
      const breakdown = autoDebriefActiveScam(session);
      if (!breakdown) {
        return;
      }
      console.log("relay roleplay silence-auto-debrief");
      ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
      speak(socket, breakdown, true);
      session.silenceNudges = 0;
      scheduleSilenceNudge(socket, session, breakdown, opts, hasCustomEstimator);
    }, delay);
    silenceTimers.set(session.callSid, timer);
    return;
  }

  if (session.silenceNudges >= 1) {
    return;
  }
  const delay = opts.estimateSpeechMs(lastSpokenText) + opts.silenceNudgeMs;
  const timer = setTimeout(() => {
    silenceTimers.delete(session.callSid);
    if (socket.readyState !== socket.OPEN || session.speaking) {
      return;
    }
    if (sessions.get(session.callSid) !== session) {
      return;
    }
    session.silenceNudges += 1;
    ensureVoice(socket, session, opts.coachVoice, opts.ttsProvider);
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
  const endTimer = endTimers.get(callSid);
  if (endTimer) {
    clearTimeout(endTimer);
    endTimers.delete(callSid);
  }
}

function cleanupCall(callSid: string): void {
  nextTurnSeq(callSid);
  clearAllTimers(callSid);
  abortTurn(callSid);
  endingSessions.delete(callSid);
  sessions.delete(callSid);
  aborters.delete(callSid);
  turnSeqs.delete(callSid);
}

function ensureVoice(
  socket: RelaySocket,
  session: SessionState,
  targetVoice: string,
  ttsProvider: string,
): void {
  if (!targetVoice || session.activeVoice === targetVoice || socket.readyState !== socket.OPEN) {
    return;
  }
  session.activeVoice = targetVoice;
  console.log(`relay voice switch=${targetVoice.slice(0, 20)}`);
  socket.send(
    JSON.stringify({
      type: "config",
      language: {
        code: "en-US",
        ttsProvider,
        voice: targetVoice,
      },
    }),
  );
}

function speak(socket: RelaySocket, text: string, last: boolean): void {
  if (!last) {
    sendText(socket, text, false);
    return;
  }
  const chunks = splitIntoSpokenChunks(text);
  if (chunks.length <= 1) {
    sendText(socket, text, true);
    return;
  }
  for (let i = 0; i < chunks.length; i += 1) {
    sendText(socket, chunks[i]!, i === chunks.length - 1);
  }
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

function endSession(
  socket: RelaySocket,
  callSid: string,
  reason: string,
  spokenText: string,
  endDelayMs?: number,
): void {
  clearGreetingTimer(callSid);
  clearSilenceTimer(callSid);
  const maxTimer = maxCallTimers.get(callSid);
  if (maxTimer) {
    clearTimeout(maxTimer);
    maxCallTimers.delete(callSid);
  }
  endingSessions.add(callSid);
  if (socket.readyState !== socket.OPEN) {
    return;
  }
  const sendEnd = () => {
    endTimers.delete(callSid);
    if (socket.readyState !== socket.OPEN) {
      return;
    }
    socket.send(
      JSON.stringify({
        type: "end",
        handoffData: JSON.stringify({ reason }),
      }),
    );
  };
  const delay = endDelayMs !== undefined ? endDelayMs : estimateEndDelayMs(spokenText);
  if (delay <= 0) {
    sendEnd();
    return;
  }
  const existing = endTimers.get(callSid);
  if (existing) {
    clearTimeout(existing);
  }
  endTimers.set(callSid, setTimeout(sendEnd, delay));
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
