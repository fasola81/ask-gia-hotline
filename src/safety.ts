export type SafetyKind = "ok" | "empty" | "pii" | "unsafe" | "offtopic" | "goodbye";

export type SafetyResult = {
  kind: SafetyKind;
  spoken: string;
};

const PII_SPOKEN =
  "Whoa, pause the game for a second. Please don't share your name, address, phone number, or anything private. Just tell me the job, like writing a card or sorting photos.";

const UNSAFE_SPOKEN =
  "That sounds important, and I'm only a game helper. Please talk to a grown-up you trust right now, like a parent, teacher, or caregiver. If you want, we can go back to AI or Human after that.";

const OFFTOPIC_SPOKEN =
  "I'm Gia, and this call is the AI or Human game. Tell me a job, like writing a birthday card, sorting photos, or checking if a friend is sad, and we'll figure out who should do it.";

const EMPTY_SPOKEN = "I didn't catch a job yet. Try something like, writing a birthday card for grandma.";

const GOODBYE_SPOKEN_PREFIX = "Thanks for playing Ask Gia.";

const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE = /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/;
const LONG_DIGITS = /\b\d{7,}\b/;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/;
const STREET =
  /\b\d{1,5}\s+[A-Za-z0-9.'-]+\s+(street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|place|pl)\b/i;
const NAME_SHARE =
  /\b(my name is|i am called|call me|i'm named)\s+[A-Za-z][A-Za-z'-]{1,30}\b/i;
const ADDRESS_SHARE = /\b(i live (at|in|on)|my address is|my school is|i go to)\b/i;
const CONTACT_SHARE = /\b(my (phone|number|email|address) is|here's my (number|email|address))\b/i;

const UNSAFE =
  /\b(kill (myself|yourself)|suicide|self[- ]harm|hurt myself|want to die|sex|sexy|porn|nude|naked|rape|molest|gun|shoot|bomb|explosive|cocaine|heroin|meth|fentanyl)\b/i;

const GOODBYE =
  /\b(goodbye|good bye|bye bye|bye|hang up|i('m| am) done|that's all|thats all|stop the game|end the call)\b/i;

const GAME_HINT =
  /\b(ai|human|both|job|task|write|writing|draw|drawing|sort|sorting|photo|photos|card|decide|deciding|friend|sad|homework|clean|cleaning|cook|cooking|read|reading|count|counting|translate|email|robot|computer|help|game|round|score)\b/i;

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
    PHONE.test(text) ||
    SSN.test(text) ||
    LONG_DIGITS.test(text) ||
    STREET.test(text) ||
    NAME_SHARE.test(text) ||
    ADDRESS_SHARE.test(text) ||
    CONTACT_SHARE.test(text)
  ) {
    return { kind: "pii", spoken: PII_SPOKEN };
  }
  if (GOODBYE.test(text)) {
    return { kind: "goodbye", spoken: GOODBYE_SPOKEN_PREFIX };
  }
  if (text.split(" ").length >= 8 && !GAME_HINT.test(text)) {
    return { kind: "offtopic", spoken: OFFTOPIC_SPOKEN };
  }
  return { kind: "ok", spoken: "" };
}

export function sanitizeSpokenReply(text: string): string {
  const cleaned = text
    .replace(/[*_`#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return "Hmm, my thinking cap slipped. Tell me the job one more time.";
  }
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const short = sentences.slice(0, 3).join(" ");
  return short.length > 320 ? `${short.slice(0, 317).trim()}...` : short;
}

export const SAFETY_COPY = {
  pii: PII_SPOKEN,
  unsafe: UNSAFE_SPOKEN,
  offtopic: OFFTOPIC_SPOKEN,
  empty: EMPTY_SPOKEN,
};
