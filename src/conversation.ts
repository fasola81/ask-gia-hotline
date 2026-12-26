import { inspectCallerSpeech, sanitizeSpokenReply, type SafetyResult } from "./safety.js";
import { signOff } from "./prompt.js";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type SessionState = {
  callSid: string;
  history: ChatTurn[];
  rounds: number;
  speaking: boolean;
  lastAssistantFull: string;
};

export type TurnPlan =
  | { type: "speak"; text: string; endCall: boolean; countsAsRound: boolean }
  | { type: "llm"; userText: string };

export function createSession(callSid: string): SessionState {
  return {
    callSid,
    history: [],
    rounds: 0,
    speaking: false,
    lastAssistantFull: "",
  };
}

export function planTurn(session: SessionState, voicePrompt: string): TurnPlan {
  const safety: SafetyResult = inspectCallerSpeech(voicePrompt);
  if (safety.kind === "goodbye") {
    return {
      type: "speak",
      text: signOff(session.rounds),
      endCall: true,
      countsAsRound: false,
    };
  }
  if (safety.kind !== "ok") {
    return {
      type: "speak",
      text: safety.spoken,
      endCall: false,
      countsAsRound: false,
    };
  }
  return { type: "llm", userText: voicePrompt.replace(/\s+/g, " ").trim() };
}

export function rememberUser(session: SessionState, text: string): void {
  session.history.push({ role: "user", content: text });
  trimHistory(session);
}

export function rememberAssistant(session: SessionState, text: string, countsAsRound: boolean): string {
  const spoken = sanitizeSpokenReply(text);
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  if (countsAsRound) {
    session.rounds += 1;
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
  return `${spoken} That's round ${nextRound}.`;
}

function trimHistory(session: SessionState): void {
  if (session.history.length > 16) {
    session.history = session.history.slice(-16);
  }
}
