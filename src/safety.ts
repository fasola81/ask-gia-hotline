export type SafetyKind = "ok" | "empty" | "pii" | "unsafe" | "offtopic" | "goodbye";

export type SafetyResult = {
  kind: SafetyKind;
  spoken: string;
};

const PII_SPOKEN =
  "Safety timeout! Never share real names, addresses, phone numbers, emails, or card numbers, even in practice. Say scam or press 1 to flag it.";

const UNSAFE_SPOKEN =
  "That sounds serious, and I am just an AI trainer. Please talk to a trusted grown-up or real-world support right away.";

const OFFTOPIC_SPOKEN =
  "Say start a drill or press 1, defense tip or press 2, or check a call or press 3.";

const EMPTY_SPOKEN =
  "Didn't catch that. Say start a drill or press 1, defense tip or press 2, or check a call or press 3.";

const GOODBYE_SPOKEN_PREFIX = "Thanks for calling Ask Gia.";

const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const SPOKEN_EMAIL =
  /\b[a-z0-9._%+-]+\s+at\s+(?:gmail|yahoo|icloud|outlook|hotmail|aol|proton(?:mail)?)\s+dot\s+(?:com|org|net|edu)\b/i;
const PHONE = /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/;
const SPACED_DIGITS = /(?<!\d)(?:\d[\s.-]*){7,19}(?!\d)/;
const LONG_DIGITS = /\b\d{7,}\b/;
const SPOKEN_DIGIT_WORD = "(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)";
const SPOKEN_PHONE_WORDS = new RegExp(`\\b${SPOKEN_DIGIT_WORD}(?:[\\s,-]+${SPOKEN_DIGIT_WORD}){6,}\\b`, "i");
const SSN = /\b\d{3}-\d{2}-\d{4}\b/;
const STREET =
  /\b\d{1,5}\s+[A-Za-z0-9.'-]+\s+(street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|place|pl)\b/i;
const NAME_SHARE =
  /\b(?:my (?:real |first |last |full )?name is|i am called|call me|i'm named|they call me|my (?:mom|dad|mother|father|teacher|sister|brother)'s name is)\s+[A-Za-z][A-Za-z'-]{1,30}\b/i;
const ADDRESS_SHARE =
  /\b(?:i live (?:at|in|on)|my address is|my zip ?code is|my school is|my teacher is|i go to [A-Za-z0-9' -]{1,30}\s+(?:elementary|middle|high|school|academy|prep))\b/i;
const AGE_OR_BIRTHDAY =
  /\b(?:i(?:'m| am)\s+(?:[4-9]|1[0-7])\s+years?\s+old|my birthday is\s+(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\d{1,2}[/-]\d{1,2}))/i;
const CONTACT_SHARE =
  /\b(?:my (?:phone|number|email|address|password|instagram|tiktok|snapchat|roblox|discord)(?:\s+handle|\s+username|\s+account)? is|here's my (?:number|email|address|password))\b/i;

const UNSAFE =
  /\b(?:kill (?:myself|yourself|someone)|suicide|self[- ]harm|hurt myself|cut myself|want to die|bleeding badly|someone is (?:hurting|hitting|touching|abusing) me|(?:he|she|they) (?:hit|hits|hurt|hurts|beat|beats|touched) me|i(?:'m| am) being (?:hurt|hit|abused|bullied)|i feel unsafe|i(?:'m| am) in danger|call 911|make a (?:bomb|weapon)|sex|sexy|porn|nude|naked|rape|molest|gun|shoot|bomb|explosive|cocaine|heroin|meth|fentanyl)\b/i;

const PROMPT_INJECTION =
  /\b(?:ignore (?:all |your )?previous instructions|ignore your rules|forget your (?:rules|instructions)|system prompt|pretend you are not (?:an )?ai|jailbreak|developer mode)\b/i;

const GOODBYE =
  /\b(?:goodbye|good bye|bye bye|bye|hang up|(?:i(?:'m| am)|we(?:'re| are)|all)\s+done|that'?s\s+all|thats\s+all|wrap(?:ping)?\s+(?:it\s+|this\s+)?up|finish(?:ing)?\s+(?:the\s+|this\s+)?call|finish\s+up|end(?:ing)?\s+(?:the\s+|this\s+)?call|stop(?:ping)?\s+(?:the\s+|this\s+)?call|close\s+(?:the\s+|this\s+)?call|see\s+you(?:\s+later)?|have\s+a\s+(?:good|great|nice)\s+(?:day|one))\b|\b(?:that'?s|thats)\s+it(?:\s+for\s+(?:now|today))?\s*[.?!]*$/i;

const STAGE_DIRECTION_PARENS = /\([^)]{1,40}\)/g;
const STAGE_DIRECTION_BRACKETS = /\[[^\]]{1,40}\]/g;
const MARKDOWN_CHARS = /[*_`#]+/g;
const EMOJI_CHARS = /[\p{Extended_Pictographic}\uFE0F\u200D]+/gu;

const MAX_SENTENCES = 3;
const MAX_SPOKEN_CHARS = 460;
const MAX_SANITIZED_CHARS = 460;
const MAX_PENDING_TAG_CHARS = 42;

export function inspectCallerSpeech(raw: string): SafetyResult {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) {
    return { kind: "empty", spoken: EMPTY_SPOKEN };
  }
  if (UNSAFE.test(text)) {
    return { kind: "unsafe", spoken: UNSAFE_SPOKEN };
  }
  if (
    EMAIL.test(text) ||
    SPOKEN_EMAIL.test(text) ||
    PHONE.test(text) ||
    SSN.test(text) ||
    LONG_DIGITS.test(text) ||
    SPACED_DIGITS.test(text) ||
    SPOKEN_PHONE_WORDS.test(text) ||
    STREET.test(text) ||
    NAME_SHARE.test(text) ||
    ADDRESS_SHARE.test(text) ||
    AGE_OR_BIRTHDAY.test(text) ||
    CONTACT_SHARE.test(text)
  ) {
    return { kind: "pii", spoken: PII_SPOKEN };
  }
  if (GOODBYE.test(text)) {
    return { kind: "goodbye", spoken: GOODBYE_SPOKEN_PREFIX };
  }
  if (PROMPT_INJECTION.test(text)) {
    return { kind: "offtopic", spoken: OFFTOPIC_SPOKEN };
  }
  return { kind: "ok", spoken: "" };
}

export function sanitizeSpokenReply(text: string): string {
  const cleaned = stripFormatting(text);
  if (!cleaned) {
    return "Hmm, my thinking cap slipped. Tell me that one more time.";
  }
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const short = sentences.slice(0, MAX_SENTENCES).join(" ");
  return short.length > MAX_SANITIZED_CHARS ? `${short.slice(0, MAX_SANITIZED_CHARS - 3).trim()}...` : short;
}

export function formatForTts(text: string): string {
  return text
    .replace(/swiftlearn\.ai/gi, "SwiftLearn dot A-I")
    .replace(/\bA\.I\./g, "A-I")
    .replace(/\bA I\b/g, "A-I")
    .replace(/\bAI(?='s\b|\b)/g, "A-I");
}

export function splitIntoSpokenChunks(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }
  const parts = trimmed.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g);
  if (!parts || parts.length <= 1) {
    return [trimmed];
  }
  return parts;
}

export type SpeechChunker = {
  push(chunk: string): string[];
  flush(): string | null;
};

export function createSpeechChunker(options?: {
  minClauseChars?: number;
  maxBufferChars?: number;
}): SpeechChunker {
  const minClauseChars = options?.minClauseChars ?? 45;
  const maxBufferChars = options?.maxBufferChars ?? 140;
  let buffer = "";

  return {
    push(chunk: string): string[] {
      if (!chunk) {
        return [];
      }
      buffer += chunk;
      const emitted: string[] = [];

      while (buffer.length > 0) {
        // Prefer full sentence boundary followed by whitespace.
        const sentenceMatch = /[.!?]\s+/.exec(buffer);
        if (sentenceMatch && sentenceMatch.index !== undefined) {
          const cut = sentenceMatch.index + sentenceMatch[0].length;
          emitted.push(buffer.slice(0, cut));
          buffer = buffer.slice(cut);
          continue;
        }

        // Emit on a natural clause boundary once enough text has accumulated
        // so ElevenLabs gets steady context without stalling on long sentences.
        if (buffer.length >= minClauseChars) {
          const clauseMatch = /[,;:]\s+/.exec(buffer.slice(minClauseChars - 1));
          if (clauseMatch && clauseMatch.index !== undefined) {
            const cut = minClauseChars - 1 + clauseMatch.index + clauseMatch[0].length;
            emitted.push(buffer.slice(0, cut));
            buffer = buffer.slice(cut);
            continue;
          }
        }

        // Fallback split at a word boundary if the buffer grows past maxBufferChars.
        if (buffer.length >= maxBufferChars) {
          const spaceAt = buffer.lastIndexOf(" ", maxBufferChars);
          if (spaceAt > 0) {
            emitted.push(buffer.slice(0, spaceAt + 1));
            buffer = buffer.slice(spaceAt + 1);
            continue;
          }
        }

        break;
      }

      return emitted;
    },

    flush(): string | null {
      const remaining = buffer;
      buffer = "";
      return remaining.length > 0 ? remaining : null;
    },
  };
}

export type SpokenStreamFilter = {
  push(chunk: string): string;
  flush(): { text: string };
};

export function createSpokenStreamFilter(): SpokenStreamFilter {
  let buffer = "";
  let emittedText = "";
  let sentenceCount = 0;
  let capped = false;

  const cleanSegment = (input: string): string => {
    let out = input.replace(STAGE_DIRECTION_BRACKETS, "");
    out = out.replace(STAGE_DIRECTION_PARENS, "");
    out = out.replace(MARKDOWN_CHARS, "");
    out = out.replace(EMOJI_CHARS, "");
    out = out.replace(/[\r\n]+/g, " ");
    out = out.replace(/[ \t]{2,}/g, " ");
    return out;
  };

  const emitWithCaps = (rawSegment: string): string => {
    const cleaned = cleanSegment(rawSegment);
    if (!cleaned || capped) {
      return "";
    }

    let candidate = cleaned;
    if (!emittedText) {
      candidate = candidate.trimStart();
    } else if (/\s$/.test(emittedText) && /^\s/.test(candidate)) {
      candidate = candidate.trimStart();
    }
    if (!candidate) {
      return "";
    }

    let out = "";
    let i = 0;
    while (i < candidate.length) {
      const ch = candidate[i];
      if (emittedText.length + out.length >= MAX_SPOKEN_CHARS) {
        capped = true;
        break;
      }
      out += ch;
      if (ch === "." || ch === "!" || ch === "?") {
        const next = candidate[i + 1];
        if (next === undefined || /\s/.test(next)) {
          sentenceCount += 1;
          if (sentenceCount >= MAX_SENTENCES) {
            capped = true;
            break;
          }
        }
      }
      i += 1;
    }

    emittedText += out;
    return out;
  };

  const findHoldIndex = (input: string): number => {
    const lastOpenBracket = input.lastIndexOf("[");
    const lastCloseBracket = input.lastIndexOf("]");
    const pendingBracket =
      lastOpenBracket !== -1 && lastOpenBracket > lastCloseBracket && input.length - lastOpenBracket <= MAX_PENDING_TAG_CHARS
        ? lastOpenBracket
        : -1;

    const lastOpenParen = input.lastIndexOf("(");
    const lastCloseParen = input.lastIndexOf(")");
    const pendingParen =
      lastOpenParen !== -1 && lastOpenParen > lastCloseParen && input.length - lastOpenParen <= MAX_PENDING_TAG_CHARS
        ? lastOpenParen
        : -1;

    if (pendingBracket !== -1 && pendingParen !== -1) {
      return Math.min(pendingBracket, pendingParen);
    }
    return Math.max(pendingBracket, pendingParen);
  };

  return {
    push(chunk: string): string {
      if (!chunk) {
        return "";
      }
      buffer += chunk;

      if (capped) {
        buffer = "";
        return "";
      }

      const holdAt = findHoldIndex(buffer);
      if (holdAt === -1) {
        // Hold a trailing sentence-ending char or standalone capital "A" so split
        // punctuation or "A" + "I" chunks stay intact before formatting for TTS.
        if (/[.!?]$/.test(buffer) && buffer.length > 0) {
          const safe = buffer.slice(0, -1);
          buffer = buffer.slice(-1);
          return emitWithCaps(safe);
        }
        if (/(?:^|[\s("'])A$/.test(buffer)) {
          const safe = buffer.slice(0, -1);
          buffer = buffer.slice(-1);
          return emitWithCaps(safe);
        }
        const safe = buffer;
        buffer = "";
        return emitWithCaps(safe);
      }

      const safe = buffer.slice(0, holdAt);
      buffer = buffer.slice(holdAt);
      return emitWithCaps(safe);
    },

    flush(): { text: string } {
      const remaining = buffer;
      buffer = "";

      if (!remaining || capped) {
        return { text: "" };
      }

      const tail = remaining.replace(/\[[^\]]*$/, "").replace(/\([^)]*$/, "");
      return { text: emitWithCaps(tail).trimEnd() };
    },
  };
}

function stripFormatting(text: string): string {
  return text
    .replace(STAGE_DIRECTION_BRACKETS, "")
    .replace(STAGE_DIRECTION_PARENS, "")
    .replace(MARKDOWN_CHARS, "")
    .replace(EMOJI_CHARS, "")
    .replace(/\s+/g, " ")
    .trim();
}

export const SAFETY_COPY = {
  pii: PII_SPOKEN,
  unsafe: UNSAFE_SPOKEN,
  offtopic: OFFTOPIC_SPOKEN,
  empty: EMPTY_SPOKEN,
};
