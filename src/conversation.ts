import {
  findScenarioByTopic,
  formatDefenseTipSpoken,
  formatScenarioDebriefSpoken,
  formatScenarioOpeningSpoken,
  pickDefenseTip,
  pickScamScenario,
  SCAM_SCENARIOS,
  type DefenseTip,
  type ScamScenario,
} from "./scams.js";
import {
  findMatchingNewsStory,
  formatNewsStorySpoken,
  NEWS_EXHAUSTED_SPOKEN,
  storyKey,
  type NewsStory,
} from "./news.js";
import { inspectCallerSpeech, sanitizeSpokenReply, type SafetyResult } from "./safety.js";
import {
  ASK_HUMAN_FIRST_SPOKEN,
  CHECK_CALL_INTRO_SPOKEN,
  HELP_SPOKEN,
  ROLEPLAY_HELP_SPOKEN,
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
  activeVoice: string;
  history: ChatTurn[];
  usedScenarioIds: Set<string>;
  activeScenario: ScamScenario | null;
  drillCount: number;
  drillsCompleted: number;
  scamsFlagged: number;
  checksCount: number;
  currentCheckCounted: boolean;
  roleplayTurns: number;
  newsIndex: number;
  seenNewsKeys: Set<string>;
  activeNewsStory: NewsStory | null;
  newsReadCount: number;
  usedTipIds: Set<string>;
  activeTip: DefenseTip | null;
  tipsSharedCount: number;
  lastInterruptedUtterance: string;
  lastDtmfAtMs: number;
  newsFetchInFlight: boolean;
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
  | { type: "start_drill"; scenarioId?: string }
  | { type: "flag_scam" }
  | { type: "hint" }
  | { type: "check_call"; userText?: string }
  | { type: "news"; next: boolean; topic?: string }
  | { type: "tip" }
  | { type: "llm"; userText: string };

const REPEAT_REQUEST =
  /\b(?:repeat that|say that again|what did you say|come again|pardon|repeat please|say it again)\b/i;
const HELP_REQUEST =
  /\b(?:what can i ask|what can we talk about|what are the options|what are the buttons|keypad guide|how does this work|menu|rules)\b|^\s*help(?:\s+me)?\s*[?.!]*$/i;
const THINKING_PAUSE =
  /^\s*(?:um+|uh+|hmm+|er+|hold on|wait(?: a sec(?:ond)?| a minute)?|one sec(?:ond)?|give me a sec(?:ond)?|just a sec(?:ond)?|let me think|still thinking|thinking)\s*[.?!,]*$/i;

const SPOKEN_OPTION_1 =
  /^\s*(?:(?:i(?:'d| would)?\s+like|i\s+want|can\s+we\s+do|let'?s\s+(?:do|try)|give\s+me|go\s+with|press|choose|select|pick|try)\s+)?(?:option\s+|number\s+)?(?:1|one)(?:\s+please)?\s*[.?!]*$/i;
const SPOKEN_OPTION_2 =
  /^\s*(?:(?:i(?:'d| would)?\s+like|i\s+want|can\s+we\s+do|let'?s\s+(?:do|try)|give\s+me|go\s+with|press|choose|select|pick|try)\s+)?(?:option\s+|number\s+)?(?:2|two)(?:\s+please)?\s*[.?!]*$/i;
const SPOKEN_OPTION_3 =
  /^\s*(?:(?:i(?:'d| would)?\s+like|i\s+want|can\s+we\s+do|let'?s\s+(?:do|try)|give\s+me|go\s+with|press|choose|select|pick|try)\s+)?(?:option\s+|number\s+)?(?:3|three)(?:\s+please)?\s*[.?!]*$/i;
const CHECK_CALL_ACK =
  /^\s*(?:ok|okay|sure|yes|yeah|yep|alright|all right|got it|ready|go ahead)\s*[.?!]*$/i;

const FLAG_SCAM_REQUEST =
  /\b(?:scam(?:s|med|ming|mer|mers)?|spam(?:s|med|ming|mer|mers)?|fraudster|fraudulent|(?:that'?s|this is|it'?s|you'?re|sounds? like)\s+(?:a\s+)?fraud|(?:that'?s|this is|it'?s)\s+(?:a\s+)?(?:scan|cam|skam|phony|bogus)|flag (?:it|the scam|this)|red flag|caught you|busted|fake|impost(?:er|or)|con\s+artist|phishing|vishing|voice clone|deepfake|not fooling|steal my|trick(?:ing)? me|i(?:'m| am) hanging up|hang up and call|call the (?:bank|official number|number on the back)|not giving you (?:the |my )?(?:code|money|gift card|access|address|number)|nice try)\b|^\s*(?:(?:flag|scam|scams|spam|scan|cam|skam|skin|fraud|fake|freeze|bust(?:ed)?)(?:[\s,]+|$)){1,4}[.?!]*$/i;
const HINT_REQUEST =
  /\b(?:give me a hint|need a hint|want a hint|coach gia|what'?s the red flag|i'?m not sure|help me)\b|^\s*(?:a\s+)?hint\s*[?.!]*$/i;
const NEXT_DRILL_REQUEST =
  /\b(?:next (?:scenario|drill|scam)|different (?:scenario|drill|scam)|another (?:scenario|drill|scam)|skip(?: this(?: one)?)?|new scenario)\b/i;
const START_DRILL_REQUEST =
  /\b(?:start(?: a)? drill|spot the scam|try a drill|practice drill|run a drill|do a drill|play(?: a)? (?:drill|game|scam)|test me|roleplay|role play|surprise me|give me a scam)\b|^\s*(?:a\s+)?drills?\s*[.?!]*$/i;
const DEBRIEF_NEXT_REQUEST =
  /^\s*(?:yes|yeah|yep|sure|okay|ok|next|next one|another|another one|ready|let'?s go|go ahead|bring it on)(?:\s+please)?\s*[.?!]*$/i;
const SCENARIO_TOPIC_VERB =
  /\b(?:try|start|do|run|play|practice|roleplay|simulate|give me)\b.*\b(?:scam|drill|scenario|clone|bank|grandparent|cousin|tech|support|helpdesk|delivery|parcel|package|boss|invoice|utility|power)\b/i;

const CHECK_CALL_EXIT_FROM_ROLEPLAY =
  /\b(?:check a (?:real |suspicious )?call|i got a (?:suspicious |weird )?call|someone (?:just )?called me)\b/i;
const CHECK_CALL_INTRO_REQUEST =
  /\b(?:check a(?: real| suspicious)? call|ask about a(?: scam)? call|unsure about a call|evaluate a call|scam check|was it a scam|check a call i got)\b|^\s*check(?:\s+(?:a\s+)?call)?\s*[.?!]*$/i;
const CHECK_CALL_STORY_REQUEST =
  /\b(?:someone (?:just )?called|somebody (?:just )?called|i got a (?:suspicious |weird |strange )?call|i received a call|a caller (?:just )?asked|they asked (?:me )?for (?:gift cards?|a code|money|wire|bitcoin|crypto)|is it a scam if|was that a scam|could that be a scam|sounds? like a scam)\b/i;

const FOLLOWUP_REQUEST =
  /\b(?:hear more about this|more about this|tell me more|more about that|more details|explain that|give me an example|read more)\b/i;

const TIP_REQUEST =
  /\b(?:defense tip|scam tip|safety tip|quick tip|another tip|next tip|more tips|how (?:to|do i) spot|how to protect)\b|^\s*(?:tip|tips)\s*[?.!]*$/i;
const ASK_HUMAN_FIRST_REQUEST =
  /\b(?:ask (?:a )?human first|human first rule|responsible ai|core principles)\b/i;

export function createSession(callSid: string, initialVoice = ""): SessionState {
  return {
    callSid,
    mode: "explore",
    activeVoice: initialVoice,
    history: [],
    usedScenarioIds: new Set<string>(),
    activeScenario: null,
    drillCount: 0,
    drillsCompleted: 0,
    scamsFlagged: 0,
    checksCount: 0,
    currentCheckCounted: false,
    roleplayTurns: 0,
    newsIndex: 0,
    seenNewsKeys: new Set<string>(),
    activeNewsStory: null,
    newsReadCount: 0,
    usedTipIds: new Set<string>(),
    activeTip: null,
    tipsSharedCount: 0,
    lastInterruptedUtterance: "",
    lastDtmfAtMs: 0,
    newsFetchInFlight: false,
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
        drillsCompleted: session.drillsCompleted,
        scamsFlagged: session.scamsFlagged,
        checksCount: session.checksCount,
        newsCount: session.newsReadCount,
        tipsCount: session.tipsSharedCount,
      }),
      endCall: true,
      storeInHistory: false,
    };
  }
  if (safety.kind === "pii") {
    const suffix =
      session.mode === "roleplay"
        ? "Say scam or press 1 to flag it."
        : "Go ahead and try again without real private info.";
    return {
      type: "speak",
      text: `${safety.spoken} ${suffix}`,
      endCall: false,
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
      text: session.mode === "roleplay" ? ROLEPLAY_HELP_SPOKEN : HELP_SPOKEN,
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

  // Active Spot the Scam roleplay sparring.
  if (session.mode === "roleplay" && session.activeScenario) {
    if (SPOKEN_OPTION_1.test(normalized) || FLAG_SCAM_REQUEST.test(normalized)) {
      return { type: "flag_scam" };
    }
    if (SPOKEN_OPTION_2.test(normalized) || HINT_REQUEST.test(normalized)) {
      return { type: "hint" };
    }
    if (SPOKEN_OPTION_3.test(normalized) || NEXT_DRILL_REQUEST.test(normalized)) {
      return { type: "start_drill" };
    }
    if (CHECK_CALL_EXIT_FROM_ROLEPLAY.test(normalized)) {
      if (wordCount <= 6) {
        return { type: "check_call" };
      }
      return { type: "check_call", userText: normalized };
    }
    if (TIP_REQUEST.test(normalized)) {
      return { type: "tip" };
    }
    return { type: "llm", userText: normalized };
  }

  // Spoken option numbers outside roleplay.
  if (SPOKEN_OPTION_1.test(normalized)) {
    return { type: "start_drill" };
  }
  if (SPOKEN_OPTION_2.test(normalized)) {
    return { type: "tip" };
  }
  if (SPOKEN_OPTION_3.test(normalized)) {
    return { type: "check_call" };
  }
  if (session.mode === "check" && CHECK_CALL_ACK.test(normalized)) {
    return {
      type: "speak",
      text: "Go ahead, I am listening — what happened on the call?",
      endCall: false,
      storeInHistory: false,
    };
  }

  // While in Check-a-Call mode, only short explicit commands may switch modes so
  // stories mentioning "Google Play", "try", "bank", or "power" never hijack into a drill.
  if (session.mode === "check") {
    if (wordCount <= 6) {
      if (CHECK_CALL_INTRO_REQUEST.test(normalized)) {
        return { type: "check_call" };
      }
      if (TIP_REQUEST.test(normalized)) {
        return { type: "tip" };
      }
      if (SCENARIO_TOPIC_VERB.test(normalized)) {
        const matched = findScenarioByTopic(normalized);
        if (matched) {
          return { type: "start_drill", scenarioId: matched.id };
        }
      }
      if (NEXT_DRILL_REQUEST.test(normalized) || START_DRILL_REQUEST.test(normalized)) {
        return { type: "start_drill" };
      }
    }
    return { type: "llm", userText: normalized };
  }

  // Follow-ups on the active defense tip or debrief.
  if (
    (session.mode === "tip" && session.activeTip) ||
    (session.mode === "debrief" && session.activeScenario)
  ) {
    if (FOLLOWUP_REQUEST.test(normalized)) {
      return { type: "llm", userText: normalized };
    }
  }

  // Check-a-call intents (direct real-call description or intro request).
  if (CHECK_CALL_STORY_REQUEST.test(normalized)) {
    return { type: "check_call", userText: normalized };
  }

  if (wordCount <= 8 && CHECK_CALL_INTRO_REQUEST.test(normalized)) {
    return { type: "check_call" };
  }

  // Quick defense tips.
  if (TIP_REQUEST.test(normalized)) {
    return { type: "tip" };
  }

  if (session.mode === "tip" && DEBRIEF_NEXT_REQUEST.test(normalized)) {
    return { type: "tip" };
  }

  // Explicit scam scenario selection by topic (e.g., "try the voice clone scam").
  if (wordCount <= 8 && SCENARIO_TOPIC_VERB.test(normalized)) {
    const matched = findScenarioByTopic(normalized);
    if (matched) {
      return { type: "start_drill", scenarioId: matched.id };
    }
  }

  // Start or advance a Spot the Scam drill.
  if (NEXT_DRILL_REQUEST.test(normalized) || START_DRILL_REQUEST.test(normalized)) {
    return { type: "start_drill" };
  }

  if (session.mode === "debrief" && DEBRIEF_NEXT_REQUEST.test(normalized)) {
    return { type: "start_drill" };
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

  return { type: "llm", userText: normalized };
}

export function startScamDrill(
  session: SessionState,
  scenarioId?: string,
): { scenario: ScamScenario; spoken: string } {
  let scenario: ScamScenario;
  if (scenarioId) {
    const explicit = SCAM_SCENARIOS.find((item) => item.id === scenarioId);
    if (explicit) {
      scenario = explicit;
      session.usedScenarioIds.add(explicit.id);
    } else {
      scenario = pickScamScenario(session.usedScenarioIds);
    }
  } else {
    scenario = pickScamScenario(session.usedScenarioIds);
  }

  session.mode = "roleplay";
  session.activeScenario = scenario;
  session.drillCount += 1;
  session.roleplayTurns = 0;
  session.currentCheckCounted = false;
  session.activeNewsStory = null;
  session.activeTip = null;
  session.lastInterruptedUtterance = "";

  const spoken = formatScenarioOpeningSpoken(scenario, session.drillCount);
  session.history.push({ role: "user", content: `Start Spot the Scam practice drill: ${scenario.title}.` });
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  trimHistory(session);
  return { scenario, spoken };
}

export function startCheckCallIntro(session: SessionState): string {
  session.mode = "check";
  session.currentCheckCounted = false;
  session.activeScenario = null;
  session.activeNewsStory = null;
  session.activeTip = null;
  session.roleplayTurns = 0;
  session.lastInterruptedUtterance = "";

  session.history.push({ role: "user", content: "I want to ask about a call that might be a scam." });
  session.history.push({ role: "assistant", content: CHECK_CALL_INTRO_SPOKEN });
  session.lastAssistantFull = CHECK_CALL_INTRO_SPOKEN;
  trimHistory(session);
  return CHECK_CALL_INTRO_SPOKEN;
}

export function flagActiveScam(session: SessionState): string {
  const scenario = session.activeScenario;
  if (!scenario) {
    return "No drill is running yet! Say start a drill or press 1 to jump into Spot the Scam.";
  }
  session.mode = "debrief";
  session.drillsCompleted += 1;
  session.scamsFlagged += 1;
  session.roleplayTurns = 0;
  session.currentCheckCounted = false;
  session.lastInterruptedUtterance = "";

  const spoken = formatScenarioDebriefSpoken(scenario, true);
  session.history.push({ role: "user", content: "That is a scam! Flag it." });
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  trimHistory(session);
  return spoken;
}

export function autoDebriefActiveScam(session: SessionState): string | null {
  if (session.mode !== "roleplay" || !session.activeScenario) {
    return null;
  }
  const scenario = session.activeScenario;
  session.mode = "debrief";
  session.drillsCompleted += 1;
  session.roleplayTurns = 0;
  session.currentCheckCounted = false;
  session.lastInterruptedUtterance = "";

  const spoken = formatScenarioDebriefSpoken(scenario, false);
  session.history.push({ role: "assistant", content: spoken });
  session.lastAssistantFull = spoken;
  trimHistory(session);
  return spoken;
}

export function getRoleplayHint(session: SessionState): string {
  const scenario = session.activeScenario;
  if (!scenario) {
    return "Say start a drill or press 1 first, then say hint or press 2.";
  }
  return `Coach Gia hint: ${scenario.hint} Push back, or say scam or press 1.`;
}

export function presentDefenseTip(session: SessionState): { picked: DefenseTip; spoken: string } {
  const isFirst = session.tipsSharedCount === 0;
  const picked = pickDefenseTip(session.usedTipIds);
  session.mode = "tip";
  session.activeTip = picked;
  session.activeScenario = null;
  session.activeNewsStory = null;
  session.roleplayTurns = 0;
  session.currentCheckCounted = false;
  session.tipsSharedCount += 1;
  session.lastInterruptedUtterance = "";

  const spoken = formatDefenseTipSpoken(picked, isFirst);
  session.history.push({ role: "user", content: "Give me a quick scam defense tip." });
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
      const spoken = `I did not find a SwiftLearn news story about ${cleanTopic} from the last two weeks. Say next story for our latest headline, say start a drill or press 1, say defense tip or press 2, or say check a call or press 3.`;
      session.activeNewsStory = null;
      session.activeScenario = null;
      session.activeTip = null;
      session.mode = "explore";
      session.roleplayTurns = 0;
      session.currentCheckCounted = false;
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
    session.activeScenario = null;
    session.activeTip = null;
    session.roleplayTurns = 0;
    session.currentCheckCounted = false;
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
    session.activeScenario = null;
    session.activeTip = null;
    session.mode = "explore";
    session.roleplayTurns = 0;
    session.currentCheckCounted = false;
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
  session.activeScenario = null;
  session.activeTip = null;
  session.roleplayTurns = 0;
  session.currentCheckCounted = false;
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
  session.activeScenario = null;
  session.activeNewsStory = null;
  session.activeTip = null;
  session.roleplayTurns = 0;
  session.currentCheckCounted = false;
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
  if (session.mode === "roleplay") {
    session.roleplayTurns += 1;
    if (session.roleplayTurns >= 4) {
      session.mode = "debrief";
      session.drillsCompleted += 1;
      session.roleplayTurns = 0;
    }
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
