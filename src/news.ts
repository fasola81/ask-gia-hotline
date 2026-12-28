export type NewsStory = {
  date: string;
  title: string;
  summary: string;
  whyItMatters: string;
  sourceName: string;
  tag: string;
};

export type NewsProvider = {
  getStories(): Promise<NewsStory[]>;
};

type NewsApiDay = {
  date?: string;
  stories?: Array<{
    title?: string;
    summary?: string;
    whyItMatters?: string;
    sourceName?: string;
    tag?: string;
  }>;
};

const DEFAULT_NEWS_URL = "https://swiftlearn.ai/api/ai-news";
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4_000;
export const NEWS_LOOKBACK_DAYS = 14;

export const NEWS_EXHAUSTED_SPOKEN =
  "We have run out of recent news stories from the last two weeks! Check back later to hear the latest news stories from SwiftLearn.ai, or press 1 for a Spot the Scam drill, 2 for a defense tip, or 3 to check a call you received.";

export const FALLBACK_NEWS_STORIES: NewsStory[] = [
  {
    date: "2026-12-24",
    title: "Parents Take a Closer Look at AI Toys This Holiday Season",
    summary:
      "Common Sense Media found 69% of U.S. parents did not plan to buy AI toys this year, up from 49% in 2025, and five tested AI toys failed safety checks across more than 600 prompts, giving age-inappropriate replies 27% of the time.",
    whyItMatters:
      "Talking together about how AI toys work helps families remember chatbots are software, not real friends, and keeps family rules in charge.",
    sourceName: "USA TODAY",
    tag: "Safety",
  },
  {
    date: "2026-12-24",
    title: "South Carolina Lawmakers Explore Age-Based AI Guidelines for Classrooms",
    summary:
      "Lawmakers are gathering feedback from parents, teachers, and districts on notifying families when AI is used in class, teaching students to verify AI-generated sources, and keeping age-based guardrails with human oversight.",
    whyItMatters:
      "Age-appropriate school rules help learners build strong reading and thinking skills first while preparing to use AI responsibly as they grow.",
    sourceName: "Live 5 News",
    tag: "Education",
  },
  {
    date: "2026-12-24",
    title: "Expert-Written Rules Make AI Much More Accurate at Matching Safe Medicines",
    summary:
      "An international study published in Cell Genomics tested eight AI models across 13,200 evaluations. Following step-by-step rules written by medical specialists lifted accuracy to 97%, compared with 63% on their own.",
    whyItMatters:
      "This research shows that AI works best as a careful teammate guided by trained human experts, especially when safety and health are on the line.",
    sourceName: "Sidra Medicine",
    tag: "Innovation",
  },
];

export function cleanSpokenAscii(text: string): string {
  return text
    .replace(/[\u2014\u2013]/g, ", ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+,\s*/g, ", ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatNewsDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return "recently";
  }
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = months[monthIdx];
  if (!monthName || Number.isNaN(day) || day < 1 || day > 31) {
    return "recently";
  }
  return `${monthName} ${day}`;
}

export function formatNewsStorySpoken(story: NewsStory, isFirst: boolean): string {
  const dateLabel = formatNewsDate(story.date);
  const intro = isFirst
    ? `From SwiftLearn dot A I news on ${dateLabel}, here is a ${story.tag} update via ${story.sourceName}:`
    : `Next from ${dateLabel}, a ${story.tag} story via ${story.sourceName}:`;
  const title = cleanSpokenAscii(story.title).replace(/[.!?]+$/, "");
  const why = cleanSpokenAscii(story.whyItMatters);
  return `${intro} ${title}. ${why} Take your time. Would you like to hear more about this story, or hear the next one?`;
}

export function parseNewsPayload(
  payload: unknown,
  options?: { maxAgeDays?: number; nowMs?: number },
): NewsStory[] {
  if (!Array.isArray(payload)) {
    return [];
  }
  const nowMs = options?.nowMs ?? Date.now();
  const cutoffIso =
    options?.maxAgeDays !== undefined
      ? new Date(nowMs - options.maxAgeDays * 86_400_000).toISOString().slice(0, 10)
      : null;

  const flat: NewsStory[] = [];
  for (const dayEntry of payload as NewsApiDay[]) {
    const date = typeof dayEntry?.date === "string" ? dayEntry.date.trim() : "";
    if (cutoffIso && /^\d{4}-\d{2}-\d{2}$/.test(date) && date < cutoffIso) {
      continue;
    }
    const stories = Array.isArray(dayEntry?.stories) ? dayEntry.stories : [];
    for (const raw of stories) {
      if (!raw || typeof raw.title !== "string" || !raw.title.trim()) {
        continue;
      }
      flat.push({
        date,
        title: cleanSpokenAscii(raw.title),
        summary: cleanSpokenAscii(raw.summary ?? ""),
        whyItMatters: cleanSpokenAscii(raw.whyItMatters ?? ""),
        sourceName: cleanSpokenAscii(raw.sourceName ?? "SwiftLearn.ai"),
        tag: cleanSpokenAscii(raw.tag ?? "AI"),
      });
    }
  }
  return flat;
}

export function storyKey(story: NewsStory): string {
  return `${story.date}|${story.title.trim().toLowerCase()}`;
}

const TOPIC_STOP_WORDS = new Set([
  "any",
  "news",
  "about",
  "the",
  "for",
  "with",
  "from",
  "latest",
  "stories",
  "story",
  "ai",
  "today",
  "recent",
  "some",
  "tell",
  "me",
  "on",
  "in",
  "of",
  "and",
  "or",
  "a",
  "an",
]);

const TOPIC_SYNONYMS: Record<string, string[]> = {
  school: ["education", "classroom", "classrooms", "teacher", "teachers", "student", "students"],
  schools: ["education", "classroom", "classrooms", "teacher", "teachers", "student", "students"],
  classroom: ["education", "school", "schools", "teacher", "teachers", "student", "students"],
  classrooms: ["education", "school", "schools", "teacher", "teachers", "student", "students"],
  teacher: ["education", "school", "schools", "classroom", "universities"],
  teachers: ["education", "school", "schools", "classroom", "universities"],
  student: ["education", "school", "schools", "classroom"],
  students: ["education", "school", "schools", "classroom"],
  education: ["school", "schools", "classroom", "teacher", "teachers"],
  health: ["medicine", "medicines", "medical", "healthcare", "clinical", "patient", "doctor"],
  doctor: ["medicine", "medicines", "medical", "healthcare", "clinical"],
  drug: ["medicine", "medicines", "medical", "healthcare"],
  drugs: ["medicine", "medicines", "medical", "healthcare"],
  hospital: ["medicine", "medicines", "medical", "healthcare", "clinical"],
  medicine: ["medical", "healthcare", "clinical", "health", "medicines"],
  kid: ["safety", "kids", "child", "children", "parent", "parents", "family", "families", "toy", "toys"],
  kids: ["safety", "kid", "child", "children", "parent", "parents", "family", "families", "toy", "toys"],
  child: ["safety", "kids", "children", "parent", "parents", "family", "families", "toy", "toys"],
  children: ["safety", "kids", "child", "parent", "parents", "family", "families", "toy", "toys"],
  parent: ["safety", "parents", "family", "families", "kids", "toy", "toys"],
  parents: ["safety", "parent", "family", "families", "kids", "toy", "toys"],
  family: ["safety", "families", "parent", "parents", "kids", "toy", "toys"],
  toy: ["safety", "toys", "parent", "parents", "chatbot"],
  toys: ["safety", "toy", "parent", "parents", "chatbot"],
  safety: ["safe", "guardrails", "parent", "parents", "toy", "toys"],
};

export function findMatchingNewsStory(
  stories: NewsStory[],
  query: string,
  seenKeys: Set<string>,
): NewsStory | null {
  const rawTerms = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !TOPIC_STOP_WORDS.has(word));
  if (rawTerms.length === 0) {
    return null;
  }

  const expandedTerms = new Set<string>();
  for (const term of rawTerms) {
    expandedTerms.add(term);
    for (const syn of TOPIC_SYNONYMS[term] ?? []) {
      expandedTerms.add(syn);
    }
  }

  let best: NewsStory | null = null;
  let bestScore = 0;

  for (const story of stories) {
    if (seenKeys.has(storyKey(story))) {
      continue;
    }
    const tag = story.tag.toLowerCase();
    const title = story.title.toLowerCase();
    const why = story.whyItMatters.toLowerCase();
    const summary = story.summary.toLowerCase();

    let score = 0;
    let relevant = false;
    for (const term of expandedTerms) {
      const isDirect = rawTerms.includes(term);
      const weight = isDirect ? 1 : 0.75;
      const re = new RegExp(`\\b${term}\\b`, "i");
      if (re.test(tag)) {
        score += 4 * weight;
        relevant = true;
      }
      if (re.test(title)) {
        score += 3 * weight;
        relevant = true;
      }
      if (isDirect && re.test(why)) {
        score += 2;
        relevant = true;
      }
      if (isDirect && re.test(summary)) {
        score += 1;
        relevant = true;
      }
    }

    if (relevant && score > bestScore) {
      bestScore = score;
      best = story;
    }
  }

  return best;
}

export function createStaticNewsProvider(stories: NewsStory[] = FALLBACK_NEWS_STORIES): NewsProvider {
  const snapshot = stories.length > 0 ? stories : FALLBACK_NEWS_STORIES;
  return {
    async getStories() {
      return snapshot;
    },
  };
}

export function createNewsProvider(options?: {
  url?: string;
  ttlMs?: number;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}): NewsProvider {
  const url = options?.url ?? (process.env.SWIFTLEARN_NEWS_URL?.trim() || DEFAULT_NEWS_URL);
  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetcher = options?.fetcher ?? fetch;

  let cachedStories: NewsStory[] | null = null;
  let expiresAt = 0;
  let inflight: Promise<NewsStory[]> | null = null;

  const refresh = async (): Promise<NewsStory[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetcher(url, {
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`news fetch failed with status ${response.status}`);
      }
      const data: unknown = await response.json();
      if (!Array.isArray(data)) {
        throw new Error("news feed payload was not an array");
      }
      const parsed = parseNewsPayload(data, { maxAgeDays: NEWS_LOOKBACK_DAYS });
      cachedStories = parsed;
      expiresAt = Date.now() + ttlMs;
      return parsed;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error ?? "");
      console.error(`news fetch fallback: ${detail}`);
      return cachedStories ?? FALLBACK_NEWS_STORIES;
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
  };

  return {
    async getStories() {
      if (cachedStories) {
        if (Date.now() >= expiresAt && !inflight) {
          // Stale-while-revalidate: serve immediately and refresh in the background
          // so callers never stall on an external news fetch.
          inflight = refresh();
          void inflight.catch(() => {});
        }
        return cachedStories;
      }
      if (!inflight) {
        inflight = refresh();
      }
      return inflight;
    },
  };
}
