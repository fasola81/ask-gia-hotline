import type { RoundVerdict } from "./prompt.js";

export type MysteryCase = {
  id: string;
  prompt: string;
  expected: RoundVerdict;
  why: string;
};

export const MYSTERY_CASES: MysteryCase[] = [
  // 8 AI-leaning cases (fast, repeating, sorting, pattern-spotting, translating)
  {
    id: "sort-vacation-photos",
    prompt: "sorting one thousand vacation photos into beach, dog, and food folders",
    expected: "ai",
    why: "AI loves fast repeating work and can sort huge piles of pictures in a flash",
  },
  {
    id: "spot-spelling-mistakes",
    prompt: "checking a giant stack of twenty essays for spelling mistakes",
    expected: "ai",
    why: "AI spots tiny spelling patterns super fast across lots of pages",
  },
  {
    id: "translate-menu",
    prompt: "translating a restaurant menu in another language on a trip",
    expected: "ai",
    why: "AI can match words across languages right away when you need a quick answer",
  },
  {
    id: "count-marbles",
    prompt: "counting every blue marble in a huge jar of marbles from a picture",
    expected: "ai",
    why: "AI can scan hundreds of tiny objects super quickly without losing track",
  },
  {
    id: "weather-patterns",
    prompt: "spotting weather patterns across a hundred years of rain charts",
    expected: "ai",
    why: "AI is great at reading giant piles of numbers to spot patterns fast",
  },
  {
    id: "caption-videos",
    prompt: "turning a one-hour science video into written captions",
    expected: "ai",
    why: "AI can listen to fast repeating speech and type captions in seconds",
  },
  {
    id: "group-library-books",
    prompt: "listing five hundred library books in alphabetical order",
    expected: "ai",
    why: "AI zooms through boring sorting lists without getting tired",
  },
  {
    id: "find-duplicate-songs",
    prompt: "summarizing a two-hour community meeting transcript into bullet notes",
    expected: "ai",
    why: "AI excels at scanning long repeating text quickly, though a person should double-check key decisions",
  },

  // 8 Human-leaning cases (caring, feelings, fairness, promises, real relationships)
  {
    id: "cheer-up-friend",
    prompt: "cheering up a sad friend after they lost a big game",
    expected: "human",
    why: "Humans bring real care, warmth, and knowing what a friend truly needs",
  },
  {
    id: "keep-dog-promise",
    prompt: "keeping a promise to check on a neighbor's dog during a storm",
    expected: "human",
    why: "Only a real person can show up, keep a promise, and be a true neighbor",
  },
  {
    id: "fair-soccer-ref",
    prompt: "settling a heated disagreement fairly on a team or sports field",
    expected: "human",
    why: "Fairness and reading the real moment take human judgment and empathy",
  },
  {
    id: "left-out-classmate",
    prompt: "noticing someone sitting alone at lunch or a meetup and inviting them over",
    expected: "human",
    why: "Kindness and real connection come from a human heart, not software",
  },
  {
    id: "apologize-sibling",
    prompt: "writing and delivering a heartfelt apology after letting someone down",
    expected: "human",
    why: "A real apology only counts when it comes from a person who takes responsibility",
  },
  {
    id: "pick-family-tradition",
    prompt: "choosing a meaningful tradition or milestone celebration for your family",
    expected: "human",
    why: "Shared memories and values belong to real people, not predictions",
  },
  {
    id: "comfort-scared-pet",
    prompt: "comforting a scared puppy during a loud thunderstorm",
    expected: "human",
    why: "A puppy needs a gentle real hug and a calm person nearby",
  },
  {
    id: "choose-class-pet-name",
    prompt: "verifying a medical or legal claim before acting on it",
    expected: "human",
    why: "High-stakes decisions need a qualified human expert and real primary sources",
  },

  // 8 Both-together cases (AI drafts or speeds up; human checks, decides, adds heart)
  {
    id: "bedtime-story",
    prompt: "writing a silly bedtime story for your little cousin together",
    expected: "both",
    why: "AI can spark wacky plot ideas while you add the heart and family jokes",
  },
  {
    id: "birthday-card-grandma",
    prompt: "making a special birthday card for grandma",
    expected: "both",
    why: "AI can suggest fun rhymes while you add the real memories and love",
  },
  {
    id: "science-fair-poster",
    prompt: "planning a science fair project about volcano slime",
    expected: "both",
    why: "AI can brainstorm test ideas while you run the experiment and think it through",
  },
  {
    id: "road-trip-music",
    prompt: "building the ultimate music playlist for a family road trip",
    expected: "both",
    why: "AI can suggest matching songs while your family picks the true favorites",
  },
  {
    id: "school-comic-strip",
    prompt: "creating a comic strip about a sleepy dragon who loves pancakes",
    expected: "both",
    why: "AI can toss out joke ideas while you draw the best twists and endings",
  },
  {
    id: "dinner-from-fridge",
    prompt: "inventing a dinner recipe using five random foods in the fridge",
    expected: "both",
    why: "AI suggests quick combos while a grown-up checks safety and does the tasting",
  },
  {
    id: "study-quiz-practice",
    prompt: "practicing for a tricky math or spelling quiz",
    expected: "both",
    why: "AI can give hints and practice questions while your brain does the real learning",
  },
  {
    id: "party-invitation",
    prompt: "planning a family trip itinerary and checking what everyone actually enjoys",
    expected: "both",
    why: "AI can draft options quickly while real people choose the pace and make the memories",
  },
];

const SURPRISE_REQUEST =
  /\b(?:surprise me|mystery case|explore a task|try a task|task challenge|do a task|start a task|test a task|test that rule|play ai or human|try ai or human|give me (?:one|a job|a task|a case|another one)|you pick|pick (?:one|a job|a case|a task|for me)|another (?:case|mystery)|next (?:case|mystery)|dealer'?s choice)\b/i;

const SHORT_AI_OR_HUMAN = /^\s*(?:let'?s\s+)?(?:play\s+)?ai\s+or\s+human(?:\s+please|\s+game)?\s*[.?!]*$/i;

export function pickMysteryCase(usedIds: Set<string>): MysteryCase {
  if (usedIds.size >= MYSTERY_CASES.length) {
    usedIds.clear();
  }
  const available = MYSTERY_CASES.filter((item) => !usedIds.has(item.id));
  const pool = available.length > 0 ? available : MYSTERY_CASES;
  const index = Math.floor(Math.random() * pool.length);
  const picked = pool[index] ?? MYSTERY_CASES[0]!;
  usedIds.add(picked.id);
  return picked;
}

export function isSurpriseRequest(text: string): boolean {
  return SURPRISE_REQUEST.test(text) || SHORT_AI_OR_HUMAN.test(text);
}

export function clueForCase(item: MysteryCase | null): string {
  if (item?.expected === "ai") {
    return "Here is a quick clue: does this task depend on real feelings and responsibility, or is it mostly fast sorting and pattern spotting? Press 1 for AI, 2 for Human, or 3 for Both!";
  }
  if (item?.expected === "human") {
    return "Here is a quick clue: ask yourself if software can truly feel kindness, keep a promise, or carry real-world accountability here. Press 1 for AI, 2 for Human, or 3 for Both!";
  }
  if (item?.expected === "both") {
    return "Here is a quick clue: could AI speed up the first draft or brainstorm while a real person checks accuracy and adds the heart? What is your call?";
  }
  return "Here is a quick clue: ask if this task needs fast repeating work like AI, real judgment and care like a human, or teamwork from both! What is your call?";
}
