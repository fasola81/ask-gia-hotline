import { inspectCallerSpeech, sanitizeSpokenReply, type SafetyResult } from "./safety.js";
import { DTMF_HINTS, signOff, type RoundBreakdown, type RoundVerdict } from "./prompt.js";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type SessionState = {
  callSid: string;
  history: ChatTurn[];
  rounds: number;
  verdicts: RoundBreakdown;
  turnsInCurrentRound: number;
  dtmfHintIndex: number;
  speaking: boolean;
  lastAssistantFull: string;
};

export type TurnPlan =
  | {
      type: "speak";
      text: string;
      endCall: boolean;
      countsAsRound: boolean;
      storeInHistory: boolean;
    }
  | { type: "llm"; userText: string };

export function createSession(callSid: string): SessionState {
  return {
    callSid,
    history: [],
    rounds: 0,
    verdicts: { ai: 0, human: 0, both: 0 },
    turnsInCurrentRound: 0,
    dtmfHintIndex: 0,
    speaking: false,
    lastAssistantFull: "",
  };
}

export function planTurn(session: SessionState, voicePrompt: string): TurnPlan {
  const safety: SafetyResult = inspectCallerSpeech(voicePrompt);
  if (safety.kind === "goodbye") {
    return {
      type: "speak",
      text: signOff(session.rounds, session.verdicts),
      endCall: true,
      countsAsRound: false,
      storeInHistory: false,
    };
  }
  if (safety.kind !== "ok") {
    return {
      type: "speak",
      text: safety.spoken,
      endCall: false,
      countsAsRound: false,
      storeInHistory: false,
    };
  }
  return { type: "llm", userText: voicePrompt.replace(/\s+/g, " ").trim() };
}

export function rememberUser(session: SessionState, text: string): void {
  session.history.push({ role: "user", content: text });
  trimHistory(session);
}

export function rememberAssistant(
  session: SessionState,
  text: string,
  countsAsRound: boolean,
  verdict?: RoundVerdict,
): string {
  const spoken = sanitizeSpokenReply(text);
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  if (countsAsRound) {
    session.rounds += 1;
    if (verdict) {
      session.verdicts[verdict] += 1;
    }
    session.turnsInCurrentRound = 0;
  } else {
    session.turnsInCurrentRound += 1;
  }
  trimHistory(session);
  return spoken;
}

export function applyInterrupt(session: SessionState, utteranceUntilInterrupt: string): void {
  session.speaking = false;
  const heard = utteranceUntilInterrupt.replace(/\s+/g, " ").trim();
  if (!heard) {
    return;
  }
  const last = session.history.at(-1);
  if (last?.role === "assistant") {
    last.content = heard;
    session.lastAssistantFull = heard;
  } else if (last?.role === "user") {
    session.history.push({ role: "assistant", content: heard });
    session.lastAssistantFull = heard;
    trimHistory(session);
  }
}

export function withRoundCheer(session: SessionState, spoken: string, countsAsRound: boolean): string {
  if (!countsAsRound) {
    return spoken;
  }
  const nextRound = session.rounds + 1;
  if (/\bround\b/i.test(spoken)) {
    return spoken;
  }
  return `${spoken.trimEnd()} That's round ${nextRound}!`;
}

export function nextDtmfHint(session: SessionState): string {
  const hint =
    DTMF_HINTS[session.dtmfHintIndex % DTMF_HINTS.length] ??
    "Tell me a job, like writing a birthday card, sorting photos, or checking if a friend is sad.";
  session.dtmfHintIndex += 1;
  return hint;
}

function trimHistory(session: SessionState): void {
  if (session.history.length > 16) {
    session.history = session.history.slice(-16);
  }
}
