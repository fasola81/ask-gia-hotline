import { clueForCase, isSurpriseRequest, pickMysteryCase, type MysteryCase } from "./cases.js";
import { inspectCallerSpeech, sanitizeSpokenReply, type SafetyResult } from "./safety.js";
import {
  HELP_SPOKEN,
  progressSummary,
  signOff,
  THINKING_PAUSE_SPOKEN,
  WELCOME_GREETING,
  type RoundBreakdown,
  type RoundVerdict,
} from "./prompt.js";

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
  recentOpeners: string[];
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
  | { type: "skip" }
  | { type: "llm"; userText: string };

const REPEAT_REQUEST =
  /\b(?:repeat that|say that again|what did you say|come again|pardon|repeat please|say it again)\b/i;
const HINT_REQUEST =
  /\b(?:give me a hint|need a hint|want a hint|i don'?t know|i'?m not sure|not sure|help me decide|no idea)\b|^\s*(?:a\s+)?hint\s*[?.!]*$/i;
const SCORE_REQUEST =
  /\b(?:what'?s my score|my score|how many rounds|what'?s my rank|my rank|my badge|score check|check my score|am i a detective)\b/i;
const SKIP_REQUEST =
  /\b(?:skip this(?: one)?|different (?:one|case)|swap (?:this|cases)|next (?:one|case))\b|^\s*(?:skip|pass)\s*[?.!]*$/i;
const HELP_REQUEST =
  /\b(?:how do i play|what are the rules|what are the buttons|keypad guide|explain the game)\b|^\s*help(?:\s+me)?\s*[?.!]*$/i;
const THINKING_PAUSE =
  /^\s*(?:um+|uh+|hmm+|er+|hold on|wait(?: a sec(?:ond)?| a minute)?|one sec(?:ond)?|give me a sec(?:ond)?|just a sec(?:ond)?|let me think|still thinking|thinking)\s*[.?!,]*$/i;
const BETWEEN_ROUND_AFFIRMATIVE =
  /^\s*(?:yes|yeah|yep|yup|sure|okay|ok|yes please|sure thing|let'?s go|let'?s play|play again|one more|another one|bonus round|bonus case|bring it on|hit me|ready)\s*[.?!,]*$/i;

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
    recentOpeners: [],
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
  const hasActivePrompt = Boolean(session.activeCase || session.turnsInCurrentRound > 0);
  const wordCount = normalized.split(" ").filter(Boolean).length;

  if (REPEAT_REQUEST.test(normalized)) {
    const replay = session.lastAssistantFull || WELCOME_GREETING;
    return {
      type: "speak",
      text: `Sure thing, here it is again: ${replay}`,
      endCall: false,
      countsAsRound: false,
      storeInHistory: false,
    };
  }

  if (SCORE_REQUEST.test(normalized)) {
    return {
      type: "speak",
      text: progressSummary(session.rounds, session.verdicts),
      endCall: false,
      countsAsRound: false,
      storeInHistory: false,
    };
  }

  if (HELP_REQUEST.test(normalized)) {
    return {
      type: "speak",
      text: HELP_SPOKEN,
      endCall: false,
      countsAsRound: false,
      storeInHistory: false,
    };
  }

  if (wordCount <= 6 && THINKING_PAUSE.test(normalized)) {
    return {
      type: "speak",
      text: THINKING_PAUSE_SPOKEN,
      endCall: false,
      countsAsRound: false,
      storeInHistory: false,
    };
  }

  if (hasActivePrompt && SKIP_REQUEST.test(normalized)) {
    return { type: "skip" };
  }

  if (HINT_REQUEST.test(normalized)) {
    if (hasActivePrompt) {
      return {
        type: "speak",
        text: clueForCase(session.activeCase),
        endCall: false,
        countsAsRound: false,
        storeInHistory: false,
      };
    }
    return { type: "surprise" };
  }

  if (isSurpriseRequest(normalized)) {
    return { type: "surprise" };
  }

  if (!hasActivePrompt && wordCount <= 4 && BETWEEN_ROUND_AFFIRMATIVE.test(normalized)) {
    return { type: "surprise" };
  }

  return { type: "llm", userText: normalized };
}

export function startMysteryCase(
  session: SessionState,
  options?: { swapped?: boolean },
): { picked: MysteryCase; spoken: string } {
  const picked = pickMysteryCase(session.usedCaseIds);
  session.caseCount += 1;
  session.activeCase = picked;
  session.turnsInCurrentRound = 1;
  session.lastInterruptedUtterance = "";

  const n = session.caseCount;
  let body: string;
  if (n === 1) {
    body = `Mystery Case number 1: ${picked.prompt}! Press 1 for AI, 2 for Human, 3 for Both, or just tell me.`;
  } else {
    const variant = (n - 2) % 3;
    if (variant === 0) {
      body = `Alright detective, Case number ${n}: ${picked.prompt}! AI, human, or both?`;
    } else if (variant === 1) {
      body = `Incoming Mystery Case number ${n}: ${picked.prompt}! What's your call — AI, human, or both?`;
    } else {
      body = `Ooh, here's a fun one — Case number ${n}: ${picked.prompt}! Who should take it?`;
    }
  }
  const spoken = options?.swapped ? `No problem, fresh case! ${body}` : body;

  session.history.push({ role: "user", content: options?.swapped ? "Skip to a different case." : "Surprise me with a mystery case." });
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
  recordOpener(session, spoken);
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

function recordOpener(session: SessionState, spoken: string): void {
  const words = spoken
    .replace(/[^A-Za-z0-9'\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  if (words.length === 0) {
    return;
  }
  const opener = words.join(" ");
  if (session.recentOpeners.at(-1)?.toLowerCase() !== opener.toLowerCase()) {
    session.recentOpeners.push(opener);
  }
  if (session.recentOpeners.length > 2) {
    session.recentOpeners = session.recentOpeners.slice(-2);
  }
}

function trimHistory(session: SessionState): void {
  if (session.history.length > 16) {
    session.history = session.history.slice(-16);
  }
}
