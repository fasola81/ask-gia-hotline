import { isSurpriseRequest, pickMysteryCase, type MysteryCase } from "./cases.js";
import { inspectCallerSpeech, sanitizeSpokenReply, type SafetyResult } from "./safety.js";
import { signOff, type RoundBreakdown, type RoundVerdict } from "./prompt.js";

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
  usedCaseIds: Set<string>;
  caseCount: number;
  activeCase: MysteryCase | null;
  lastInterruptedUtterance: string;
  silenceNudges: number;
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
  | { type: "surprise" }
  | { type: "llm"; userText: string };

export function createSession(callSid: string): SessionState {
  return {
    callSid,
    history: [],
    rounds: 0,
    verdicts: { ai: 0, human: 0, both: 0 },
    turnsInCurrentRound: 0,
    usedCaseIds: new Set<string>(),
    caseCount: 0,
    activeCase: null,
    lastInterruptedUtterance: "",
    silenceNudges: 0,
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
  const normalized = voicePrompt.replace(/\s+/g, " ").trim();
  if (isSurpriseRequest(normalized)) {
    return { type: "surprise" };
  }
  return { type: "llm", userText: normalized };
}

export function startMysteryCase(session: SessionState): { picked: MysteryCase; spoken: string } {
  const picked = pickMysteryCase(session.usedCaseIds);
  session.caseCount += 1;
  session.activeCase = picked;
  session.turnsInCurrentRound = 1;
  session.lastInterruptedUtterance = "";
  const spoken = `Mystery Case number ${session.caseCount}: ${picked.prompt}! Press 1 for AI, 2 for Human, 3 for Both, or just tell me.`;
  session.history.push({ role: "user", content: "Surprise me with a mystery case." });
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  trimHistory(session);
  return { picked, spoken };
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
  session.lastInterruptedUtterance = "";
  if (countsAsRound) {
    session.rounds += 1;
    if (verdict) {
      session.verdicts[verdict] += 1;
    }
    session.turnsInCurrentRound = 0;
    session.activeCase = null;
  } else {
    session.turnsInCurrentRound += 1;
  }
  trimHistory(session);
  return spoken;
}

export function applyInterrupt(session: SessionState, utteranceUntilInterrupt: string): void {
  session.speaking = false;
  const heard = utteranceUntilInterrupt.replace(/\s+/g, " ").trim();
  session.lastInterruptedUtterance = heard;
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
    session.turnsInCurrentRound += 1;
    trimHistory(session);
  }
}

export function withRoundCheer(session: SessionState, spoken: string, countsAsRound: boolean): string {
  if (!countsAsRound) {
    return spoken;
  }
  const nextRound = session.rounds + 1;
  if (/\bround\b/i.test(spoken)) {
    if (nextRound === 3 && !/\bdetective\b/i.test(spoken)) {
      return `${spoken.trimEnd()} You're an Official AI Detective!`;
    }
    return spoken;
  }
  if (nextRound === 3) {
    return `${spoken.trimEnd()} That's round 3 — you're an Official AI Detective!`;
  }
  return `${spoken.trimEnd()} That's round ${nextRound}!`;
}

function trimHistory(session: SessionState): void {
  if (session.history.length > 16) {
    session.history = session.history.slice(-16);
  }
}
