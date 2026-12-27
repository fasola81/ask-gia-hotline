import {
  formatPointerSpoken,
  formatProjectStarterSpoken,
  pickAiPointer,
  pickProjectStarter,
  type AiPointer,
  type ProjectStarter,
} from "./pointers.js";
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
  PROJECT_INTRO_SPOKEN,
  signOff,
  THINKING_PAUSE_SPOKEN,
  WELCOME_GREETING,
  type CallMode,
} from "./prompt.js";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type SessionState = {
  callSid: string;
  mode: CallMode;
  history: ChatTurn[];
  newsIndex: number;
  seenNewsKeys: Set<string>;
  activeNewsStory: NewsStory | null;
  newsReadCount: number;
  usedPointerIds: Set<string>;
  activePointer: AiPointer | null;
  pointersSharedCount: number;
  usedStarterIds: Set<string>;
  discussedProject: boolean;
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
      storeInHistory: boolean;
      nextMode?: CallMode;
    }
  | { type: "news"; next: boolean; topic?: string }
  | { type: "pointer" }
  | { type: "project"; starter: boolean }
  | { type: "llm"; userText: string; nextMode?: CallMode };

const REPEAT_REQUEST =
  /\b(?:repeat that|say that again|what did you say|come again|pardon|repeat please|say it again)\b/i;
const HELP_REQUEST =
  /\b(?:what can i ask|what can we talk about|what are the options|what are the buttons|keypad guide|how does this work|menu)\b|^\s*help(?:\s+me)?\s*[?.!]*$/i;
const NEWS_REQUEST =
  /\b(?:ai news|latest news|today'?s news|headlines|in the news|read the news|news update|news feed|tell me the news)\b|^\s*news\s*[?.!]*$/i;
const NEXT_STORY_REQUEST =
  /\b(?:next story|another story|more news|any more news|other news|next news|another news|more ai news|next headline|next update|next article|keep going with the news)\b/i;
const MODE_NEXT_REQUEST =
  /^\s*(?:next|next one|the next one|hear the next one|another|another one|keep going|go on|continue|more|any more|what else|skip|pass|yes|yeah|sure)(?:\s+please)?\s*[.?!]*$/i;
const NEWS_TOPIC_REQUEST =
  /\b(?:news|stories|story|headlines|articles?)\s+(?:about|on|for|regarding)\s+(.+?)\s*[.?!]*$/i;
const NEWS_CATEGORY_REQUEST = /\b(safety|education|innovation)\s+news\b/i;
const FOLLOWUP_REQUEST =
  /\b(?:hear more about this|more about this|tell me more|more about that|more details|explain that|give me an example|what did (?:it|the study|the article|they) say|read more|full story)\b/i;
const POINTER_REQUEST =
  /\b(?:did you know|ai pointer|quick pointer|pointer about ai|ai fact|fun fact|what is ai|how does ai work|teach me about ai|another pointer|next pointer|more pointers)\b|^\s*(?:pointer|fact)\s*[?.!]*$/i;
const PROJECT_STARTER_REQUEST =
  /\b(?:give me a project example|project example|example project|project idea|surprise me|walk through an example|pick a project)\b/i;
const PROJECT_INTRO_SHORT_AFFIRMATIVE =
  /^\s*(?:example|an example|give me an example|show me|yes|yeah|sure|okay|ok|go ahead|pick one)(?:\s+please)?\s*[.?!]*$/i;
const PROJECT_GENERAL_REQUEST =
  /\b(?:plan a project|build a project|start a project|discuss a project|talk about a project|work on a project|project planning|ai project|achieve a project)\b|^\s*project\s*[?.!]*$/i;
const PROJECT_SPECIFIC_PITCH =
  /\b(?:automate|automating|automation|email parsing|parse emails?|invoice|invoices|workflow|pipeline|extract(?:ing)? (?:data|fields|receipts?)|triage|triaging|summariz(?:e|ing) meetings?|how (?:can|do|would) i (?:build|use ai|achieve|automate)|achieve .+ with ai)\b/i;
const ABOUT_SWIFTLEARN_REQUEST =
  /\b(?:about swift ?learn|what is swift ?learn|tell me about swift ?learn|who is swift ?learn|swift ?learn dot a ?i|free courses|online courses|live classes|your classes)\b/i;
const ASK_HUMAN_FIRST_REQUEST =
  /\b(?:ask (?:a )?human first|human first rule|responsible ai|core principles)\b/i;
const THINKING_PAUSE =
  /^\s*(?:um+|uh+|hmm+|er+|hold on|wait(?: a sec(?:ond)?| a minute)?|one sec(?:ond)?|give me a sec(?:ond)?|just a sec(?:ond)?|let me think|still thinking|thinking)\s*[.?!,]*$/i;

export function createSession(callSid: string): SessionState {
  return {
    callSid,
    mode: "explore",
    history: [],
    newsIndex: 0,
    seenNewsKeys: new Set<string>(),
    activeNewsStory: null,
    newsReadCount: 0,
    usedPointerIds: new Set<string>(),
    activePointer: null,
    pointersSharedCount: 0,
    usedStarterIds: new Set<string>(),
    discussedProject: false,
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
      text: signOff({
        newsCount: session.newsReadCount,
        pointerCount: session.pointersSharedCount,
        discussedProject: session.discussedProject,
      }),
      endCall: true,
      storeInHistory: false,
    };
  }
  if (safety.kind !== "ok") {
    return {
      type: "speak",
      text: safety.spoken,
      endCall: false,
      storeInHistory: false,
    };
  }

  const normalized = voicePrompt.replace(/\s+/g, " ").trim();
  const wordCount = normalized.split(" ").filter(Boolean).length;

  if (REPEAT_REQUEST.test(normalized)) {
    const replay = session.lastAssistantFull || WELCOME_GREETING;
    return {
      type: "speak",
      text: `Sure thing, here it is again: ${replay}`,
      endCall: false,
      storeInHistory: false,
    };
  }

  if (HELP_REQUEST.test(normalized)) {
    return {
      type: "speak",
      text: HELP_SPOKEN,
      endCall: false,
      storeInHistory: false,
    };
  }

  if (wordCount <= 6 && THINKING_PAUSE.test(normalized)) {
    return {
      type: "speak",
      text: THINKING_PAUSE_SPOKEN,
      endCall: false,
      storeInHistory: false,
    };
  }

  // Follow-ups on the currently active news story or Did You Know pointer.
  if (session.mode === "news" && session.activeNewsStory && FOLLOWUP_REQUEST.test(normalized)) {
    return { type: "llm", userText: normalized };
  }

  if (
    session.mode === "pointer" &&
    session.activePointer &&
    FOLLOWUP_REQUEST.test(normalized) &&
    !PROJECT_STARTER_REQUEST.test(normalized)
  ) {
    return { type: "llm", userText: normalized };
  }

  // Live AI news intents (topic search, next story, general news).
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

  if (session.mode === "news" && MODE_NEXT_REQUEST.test(normalized)) {
    return { type: "news", next: true };
  }

  if (NEWS_REQUEST.test(normalized)) {
    return { type: "news", next: false };
  }

  // Quick "Did You Know?" AI pointers.
  if (POINTER_REQUEST.test(normalized)) {
    return { type: "pointer" };
  }

  if (session.mode === "pointer" && MODE_NEXT_REQUEST.test(normalized)) {
    return { type: "pointer" };
  }

  // AI project planning & coaching.
  if (PROJECT_STARTER_REQUEST.test(normalized)) {
    return { type: "project", starter: true };
  }

  if (
    session.mode === "project" &&
    session.lastAssistantFull === PROJECT_INTRO_SPOKEN &&
    PROJECT_INTRO_SHORT_AFFIRMATIVE.test(normalized)
  ) {
    return { type: "project", starter: true };
  }

  if (wordCount <= 8 && PROJECT_GENERAL_REQUEST.test(normalized) && !PROJECT_SPECIFIC_PITCH.test(normalized)) {
    return { type: "project", starter: false };
  }

  if (PROJECT_SPECIFIC_PITCH.test(normalized)) {
    return { type: "llm", userText: normalized, nextMode: "project" };
  }

  // Ask a Human First rule (explicit request).
  if (wordCount <= 10 && ASK_HUMAN_FIRST_REQUEST.test(normalized)) {
    return {
      type: "speak",
      text: ASK_HUMAN_FIRST_SPOKEN,
      endCall: false,
      storeInHistory: true,
      nextMode: "explore",
    };
  }

  // Optional last topic: learn about SwiftLearn.ai.
  if (wordCount <= 9 && ABOUT_SWIFTLEARN_REQUEST.test(normalized)) {
    return {
      type: "speak",
      text: ABOUT_SWIFTLEARN_SPOKEN,
      endCall: false,
      storeInHistory: true,
      nextMode: "explore",
    };
  }

  return { type: "llm", userText: normalized };
}

export function presentPointer(session: SessionState): { picked: AiPointer; spoken: string } {
  const isFirst = session.pointersSharedCount === 0;
  const picked = pickAiPointer(session.usedPointerIds);
  session.mode = "pointer";
  session.activePointer = picked;
  session.activeNewsStory = null;
  session.pointersSharedCount += 1;
  session.lastInterruptedUtterance = "";

  const spoken = formatPointerSpoken(picked, isFirst);
  session.history.push({ role: "user", content: "Share a quick Did You Know AI pointer." });
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  trimHistory(session);
  return { picked, spoken };
}

export function startProjectIntro(session: SessionState): string {
  session.mode = "project";
  session.discussedProject = true;
  session.activeNewsStory = null;
  session.activePointer = null;
  session.lastInterruptedUtterance = "";

  session.history.push({ role: "user", content: "I want to plan an AI project." });
  session.history.push({ role: "assistant", content: PROJECT_INTRO_SPOKEN });
  session.lastAssistantFull = PROJECT_INTRO_SPOKEN;
  trimHistory(session);
  return PROJECT_INTRO_SPOKEN;
}

export function startProjectStarter(session: SessionState): { picked: ProjectStarter; spoken: string } {
  const picked = pickProjectStarter(session.usedStarterIds);
  session.mode = "project";
  session.discussedProject = true;
  session.activeNewsStory = null;
  session.activePointer = null;
  session.lastInterruptedUtterance = "";

  const spoken = formatProjectStarterSpoken(picked);
  session.history.push({ role: "user", content: `Walk me through an example AI project: ${picked.title}.` });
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
      const spoken = `I did not find a SwiftLearn news story about ${cleanTopic} from the last two weeks. Would you like our latest headline instead, a quick Did You Know pointer, or to plan an AI project?`;
      session.activeNewsStory = null;
      session.activePointer = null;
      session.mode = "explore";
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
    session.newsReadCount += 1;
    session.mode = "news";
    session.activeNewsStory = matched;
    session.activePointer = null;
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
    session.activePointer = null;
    session.mode = "explore";
    session.lastInterruptedUtterance = "";
    session.history.push({
      role: "user",
      content: options.advance ? "Next AI news story." : "Share the latest AI news.",
    });
    session.history.push({ role: "assistant", content: NEWS_EXHAUSTED_SPOKEN });
    session.lastAssistantFull = NEWS_EXHAUSTED_SPOKEN;
    trimHistory(session);
    return NEWS_EXHAUSTED_SPOKEN;
  }

  const isFirst = !options.advance && session.seenNewsKeys.size === 0;
  session.seenNewsKeys.add(storyKey(nextStory));
  session.newsIndex = session.seenNewsKeys.size;
  session.newsReadCount += 1;
  session.mode = "news";
  session.activeNewsStory = nextStory;
  session.activePointer = null;
  session.lastInterruptedUtterance = "";

  const spoken = formatNewsStorySpoken(nextStory, isFirst);
  session.history.push({
    role: "user",
    content: options.advance ? "Next AI news story." : "Share the latest AI news.",
  });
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
  session.activeNewsStory = null;
  session.activePointer = null;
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

export function rememberAssistant(session: SessionState, text: string): string {
  const spoken = sanitizeSpokenReply(text);
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  session.lastInterruptedUtterance = "";
  recordOpener(session, spoken);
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
    trimHistory(session);
  }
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
