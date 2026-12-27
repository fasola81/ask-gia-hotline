import { clueForCase, isSurpriseRequest, pickMysteryCase, type MysteryCase } from "./cases.js";
import {
  findMatchingNewsStory,
  formatNewsStorySpoken,
  NEWS_EXHAUSTED_SPOKEN,
  storyKey,
  type NewsStory,
} from "./news.js";
import { inspectCallerSpeech, sanitizeSpokenReply, type SafetyResult } from "./safety.js";
import {
  ABOUT_SWIFTLEARN_SPOKEN,
  ASK_HUMAN_FIRST_SPOKEN,
  HELP_SPOKEN,
  progressSummary,
  signOff,
  THINKING_PAUSE_SPOKEN,
  WELCOME_GREETING,
  type CallMode,
  type RoundBreakdown,
  type RoundVerdict,
} from "./prompt.js";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type SessionState = {
  callSid: string;
  mode: CallMode;
  history: ChatTurn[];
  rounds: number;
  verdicts: RoundBreakdown;
  turnsInCurrentRound: number;
  usedCaseIds: Set<string>;
  caseCount: number;
  activeCase: MysteryCase | null;
  newsIndex: number;
  seenNewsKeys: Set<string>;
  activeNewsStory: NewsStory | null;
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
      nextMode?: CallMode;
    }
  | { type: "surprise" }
  | { type: "skip" }
  | { type: "news"; next: boolean; topic?: string }
  | { type: "llm"; userText: string };

const REPEAT_REQUEST =
  /\b(?:repeat that|say that again|what did you say|come again|pardon|repeat please|say it again)\b/i;
const HINT_REQUEST =
  /\b(?:give me a hint|need a hint|want a hint|i don'?t know|i'?m not sure|not sure|help me decide|no idea)\b|^\s*(?:a\s+)?hint\s*[?.!]*$/i;
const SCORE_REQUEST =
  /\b(?:what'?s my score|my score|how many rounds|how many tasks|score check|check my score|recap)\b/i;
const SKIP_REQUEST =
  /\b(?:skip this(?: one)?|different (?:one|case)|swap (?:this|cases)|next (?:one|case))\b|^\s*(?:skip|pass)\s*[?.!]*$/i;
const HELP_REQUEST =
  /\b(?:how do i play|what are the rules|what are the buttons|keypad guide|explain the game|what can i ask)\b|^\s*help(?:\s+me)?\s*[?.!]*$/i;
const NEWS_REQUEST =
  /\b(?:ai news|latest news|today'?s news|headlines|in the news|read the news|news update|news feed|tell me the news)\b|^\s*news\s*[?.!]*$/i;
const NEXT_STORY_REQUEST =
  /\b(?:next story|another story|more news|any more news|other news|next news|another news|more ai news|next headline|next update|next article|keep going with the news)\b/i;
const NEWS_MODE_NEXT_REQUEST =
  /^\s*(?:next|next one|the next one|hear the next one|another|another one|keep going|go on|continue|more|any more|what else|skip|pass|yes|yeah|sure)(?:\s+please)?\s*[.?!]*$/i;
const NEWS_TOPIC_REQUEST =
  /\b(?:news|stories|story|headlines|articles?)\s+(?:about|on|for|regarding)\s+(.+?)\s*[.?!]*$/i;
const NEWS_CATEGORY_REQUEST = /\b(safety|education|innovation)\s+news\b/i;
const NEWS_TO_TASK_BRIDGE =
  /\b(?:is that for ai or (?:a )?human|ai or (?:a )?human for that|turn that into a task|would you use ai for that|should ai or (?:a )?human do that)\b/i;
const NEWS_FOLLOWUP_REQUEST =
  /\b(?:hear more about this|more about this|tell me more|more about that|more details|explain that|what did (?:it|the study|the article|they) say|read more|full story)\b/i;
const ABOUT_SWIFTLEARN_REQUEST =
  /\b(?:about swift ?learn|what is swift ?learn|tell me about swift ?learn|who is swift ?learn|swift ?learn dot a ?i|free courses|online courses|live classes|your classes)\b/i;
const ASK_HUMAN_FIRST_REQUEST =
  /\b(?:ask (?:a )?human first|human first rule|responsible ai|core principles)\b/i;
const THINKING_PAUSE =
  /^\s*(?:um+|uh+|hmm+|er+|hold on|wait(?: a sec(?:ond)?| a minute)?|one sec(?:ond)?|give me a sec(?:ond)?|just a sec(?:ond)?|let me think|still thinking|thinking)\s*[.?!,]*$/i;
const BETWEEN_ROUND_AFFIRMATIVE =
  /^\s*(?:yes|yeah|yep|yup|sure|okay|ok|yes please|sure thing|let'?s go|let'?s play|play again|one more|another one|bonus round|bonus case|bring it on|hit me|ready)\s*[.?!,]*$/i;

export function createSession(callSid: string): SessionState {
  return {
    callSid,
    mode: "explore",
    history: [],
    rounds: 0,
    verdicts: { ai: 0, human: 0, both: 0 },
    turnsInCurrentRound: 0,
    usedCaseIds: new Set<string>(),
    caseCount: 0,
    activeCase: null,
    newsIndex: 0,
    seenNewsKeys: new Set<string>(),
    activeNewsStory: null,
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

  if (session.activeNewsStory && NEWS_TO_TASK_BRIDGE.test(normalized)) {
    session.mode = "game";
    session.turnsInCurrentRound = 1;
    return { type: "llm", userText: normalized };
  }

  if (session.activeNewsStory && NEWS_FOLLOWUP_REQUEST.test(normalized)) {
    return { type: "llm", userText: normalized };
  }

  const topicMatch = NEWS_TOPIC_REQUEST.exec(normalized);
  if (topicMatch?.[1]) {
    const topic = topicMatch[1].replace(/[.,!?]+$/, "").trim();
    if (topic) {
      return { type: "news", next: false, topic };
    }
  }

  const categoryMatch = NEWS_CATEGORY_REQUEST.exec(normalized);
  if (categoryMatch?.[1]) {
    return { type: "news", next: false, topic: categoryMatch[1].toLowerCase() };
  }

  if (NEXT_STORY_REQUEST.test(normalized)) {
    return { type: "news", next: true };
  }

  if (session.mode === "news" && NEWS_MODE_NEXT_REQUEST.test(normalized)) {
    return { type: "news", next: true };
  }

  if (NEWS_REQUEST.test(normalized)) {
    return { type: "news", next: false };
  }

  if (wordCount <= 10 && ASK_HUMAN_FIRST_REQUEST.test(normalized)) {
    return {
      type: "speak",
      text: ASK_HUMAN_FIRST_SPOKEN,
      endCall: false,
      countsAsRound: false,
      storeInHistory: true,
      nextMode: "explore",
    };
  }

  if (wordCount <= 9 && ABOUT_SWIFTLEARN_REQUEST.test(normalized)) {
    return {
      type: "speak",
      text: ABOUT_SWIFTLEARN_SPOKEN,
      endCall: false,
      countsAsRound: false,
      storeInHistory: true,
      nextMode: "explore",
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

  if (session.mode === "game" && !hasActivePrompt && wordCount <= 4 && BETWEEN_ROUND_AFFIRMATIVE.test(normalized)) {
    return { type: "surprise" };
  }

  return { type: "llm", userText: normalized };
}

export function startMysteryCase(
  session: SessionState,
  options?: { swapped?: boolean },
): { picked: MysteryCase; spoken: string } {
  const picked = pickMysteryCase(session.usedCaseIds);
  session.mode = "game";
  session.activeNewsStory = null;
  session.caseCount += 1;
  session.activeCase = picked;
  session.turnsInCurrentRound = 1;
  session.lastInterruptedUtterance = "";

  const n = session.caseCount;
  let body: string;
  if (n === 1) {
    body = `Task Challenge number 1: ${picked.prompt}! Press 1 for AI, 2 for Human, 3 for Both, or just tell me.`;
  } else {
    const variant = (n - 2) % 3;
    if (variant === 0) {
      body = `Here is Task Challenge number ${n}: ${picked.prompt}! AI, human, or both?`;
    } else if (variant === 1) {
      body = `Next up, Case number ${n}: ${picked.prompt}! What is your call, AI, human, or both?`;
    } else {
      body = `Try this one, Case number ${n}: ${picked.prompt}! Who should take it?`;
    }
  }
  const spoken = options?.swapped ? `No problem, fresh case! ${body}` : body;

  session.history.push({
    role: "user",
    content: options?.swapped ? "Skip to a different case." : "Give me a task challenge.",
  });
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  trimHistory(session);
  return { picked, spoken };
}

export function presentNewsStory(
  session: SessionState,
  stories: NewsStory[],
  optionsOrAdvance: boolean | { advance: boolean; topic?: string },
): string {
  const options =
    typeof optionsOrAdvance === "boolean" ? { advance: optionsOrAdvance } : optionsOrAdvance;
  const safeStories = stories.length > 0 ? stories : [];

  if (options.topic) {
    const cleanTopic = options.topic.trim();
    const matched = findMatchingNewsStory(safeStories, cleanTopic, session.seenNewsKeys);
    if (!matched) {
      const spoken = `I did not find a SwiftLearn news story about ${cleanTopic} from the last two weeks. Would you like our latest headline instead, or explore it as an AI or Human task?`;
      session.activeNewsStory = null;
      session.mode = "explore";
      session.turnsInCurrentRound = 0;
      session.lastInterruptedUtterance = "";
      session.history.push({ role: "user", content: `News about ${cleanTopic}.` });
      session.history.push({ role: "assistant", content: spoken });
      session.lastAssistantFull = spoken;
      trimHistory(session);
      return spoken;
    }
    const isFirst = session.seenNewsKeys.size === 0;
    session.seenNewsKeys.add(storyKey(matched));
    session.newsIndex = session.seenNewsKeys.size;
    session.mode = "news";
    session.activeNewsStory = matched;
    session.activeCase = null;
    session.turnsInCurrentRound = 0;
    session.lastInterruptedUtterance = "";

    const spoken = formatNewsStorySpoken(matched, isFirst);
    session.history.push({ role: "user", content: `News about ${cleanTopic}.` });
    session.history.push({ role: "assistant", content: spoken });
    session.lastAssistantFull = spoken;
    trimHistory(session);
    return spoken;
  }

  const nextStory = safeStories.find((item) => !session.seenNewsKeys.has(storyKey(item)));
  if (!nextStory) {
    session.activeNewsStory = null;
    session.mode = "explore";
    session.turnsInCurrentRound = 0;
    session.lastInterruptedUtterance = "";
    session.history.push({ role: "user", content: options.advance ? "Next AI news story." : "Share the latest AI news." });
    session.history.push({ role: "assistant", content: NEWS_EXHAUSTED_SPOKEN });
    session.lastAssistantFull = NEWS_EXHAUSTED_SPOKEN;
    trimHistory(session);
    return NEWS_EXHAUSTED_SPOKEN;
  }

  const isFirst = !options.advance && session.seenNewsKeys.size === 0;
  session.seenNewsKeys.add(storyKey(nextStory));
  session.newsIndex = session.seenNewsKeys.size;
  session.mode = "news";
  session.activeNewsStory = nextStory;
  session.activeCase = null;
  session.turnsInCurrentRound = 0;
  session.lastInterruptedUtterance = "";

  const spoken = formatNewsStorySpoken(nextStory, isFirst);
  session.history.push({ role: "user", content: options.advance ? "Next AI news story." : "Share the latest AI news." });
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  trimHistory(session);
  return spoken;
}

export function rememberEducationalTurn(
  session: SessionState,
  userText: string,
  spokenText: string,
): void {
  session.mode = "explore";
  session.activeCase = null;
  session.activeNewsStory = null;
  session.turnsInCurrentRound = 0;
  session.lastInterruptedUtterance = "";
  session.history.push({ role: "user", content: userText });
  session.history.push({ role: "assistant", content: spokenText });
  session.lastAssistantFull = spokenText;
  trimHistory(session);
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
    session.mode = "game";
    session.activeNewsStory = null;
    session.rounds += 1;
    if (verdict) {
      session.verdicts[verdict] += 1;
    }
    session.turnsInCurrentRound = 0;
    session.activeCase = null;
  } else if (session.mode === "game") {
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
    if (session.mode === "game") {
      session.turnsInCurrentRound += 1;
    }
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
