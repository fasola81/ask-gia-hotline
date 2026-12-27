import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanSpokenAscii,
  createNewsProvider,
  FALLBACK_NEWS_STORIES,
  findMatchingNewsStory,
  formatNewsDate,
  formatNewsStorySpoken,
  parseNewsPayload,
  storyKey,
} from "../src/news.js";

describe("news formatting & parsing", () => {
  it("normalizes dashes and smart quotes to clean spoken ASCII", () => {
    assert.equal(cleanSpokenAscii("AI toys—not “real” friends…"), 'AI toys, not "real" friends...');
    assert.equal(formatNewsDate("2026-12-24"), "December 24");
    assert.equal(formatNewsDate("bad"), "recently");
  });

  it("flattens the /api/ai-news payload into clean stories", () => {
    const parsed = parseNewsPayload([
      {
        date: "2026-12-24",
        stories: [
          {
            title: "Test Story — Headline",
            summary: "Summary text.",
            whyItMatters: "Why it matters.",
            sourceName: "Example News",
            tag: "Safety",
          },
          { title: "" },
        ],
      },
    ]);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.title, "Test Story, Headline");
    assert.equal(parsed[0]?.sourceName, "Example News");

    const spoken = formatNewsStorySpoken(parsed[0]!, true);
    assert.match(spoken, /SwiftLearn dot A I news on December 24/);
    assert.match(spoken, /Safety update via Example News/);
    assert.match(spoken, /Take your time\. Would you like to hear more about this story, or hear the next one\?/);
  });

  it("keeps all stories from the last 14 days (even >15) and excludes older dates", () => {
    const nowMs = Date.parse("2026-12-27T12:00:00Z");
    const days = Array.from({ length: 18 }, (_, i) => {
      const date = new Date(nowMs - i * 86_400_000).toISOString().slice(0, 10);
      return {
        date,
        stories: [
          { title: `Day ${i} A`, summary: "", whyItMatters: "", sourceName: "Src", tag: "AI" },
          { title: `Day ${i} B`, summary: "", whyItMatters: "", sourceName: "Src", tag: "AI" },
        ],
      };
    });
    const parsed = parseNewsPayload(days, { maxAgeDays: 14, nowMs });
    // Days 0..14 inclusive = 15 calendar days * 2 stories = 30 stories; days 15..17 excluded.
    assert.equal(parsed.length, 30);
    assert.equal(parsed.some((s) => s.title.startsWith("Day 15")), false);
  });
});

describe("createNewsProvider", () => {
  it("caches fetched stories until TTL expires", async () => {
    let calls = 0;
    const provider = createNewsProvider({
      url: "https://example.test/api/ai-news",
      ttlMs: 60_000,
      fetcher: async () => {
        calls += 1;
        return new Response(
          JSON.stringify([
            {
              date: "2026-12-26",
              stories: [
                {
                  title: "Fresh Headline",
                  summary: "Details.",
                  whyItMatters: "Big takeaway.",
                  sourceName: "Tech Source",
                  tag: "Education",
                },
              ],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const first = await provider.getStories();
    const second = await provider.getStories();
    assert.equal(calls, 1);
    assert.equal(first[0]?.title, "Fresh Headline");
    assert.equal(second[0]?.title, "Fresh Headline");
  });

  it("serves stale cache immediately while refreshing in the background", async () => {
    let calls = 0;
    let releaseRefresh: () => void = () => {};
    const provider = createNewsProvider({
      url: "https://example.test/api/ai-news",
      ttlMs: 10,
      fetcher: async () => {
        calls += 1;
        const current = calls;
        if (current === 2) {
          await new Promise<void>((resolve) => {
            releaseRefresh = resolve;
          });
        }
        return new Response(
          JSON.stringify([
            {
              date: "2026-12-26",
              stories: [
                {
                  title: current === 1 ? "Initial Headline" : "Refreshed Headline",
                  summary: "Details.",
                  whyItMatters: "Big takeaway.",
                  sourceName: "Tech Source",
                  tag: "Education",
                },
              ],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const initial = await provider.getStories();
    assert.equal(initial[0]?.title, "Initial Headline");

    await new Promise((resolve) => setTimeout(resolve, 25));

    const start = Date.now();
    const stale = await provider.getStories();
    const elapsedMs = Date.now() - start;
    assert.equal(stale[0]?.title, "Initial Headline");
    assert.equal(elapsedMs < 50, true, `expected immediate stale return, took ${elapsedMs}ms`);
    assert.equal(calls, 2);

    releaseRefresh();
    await new Promise((resolve) => setTimeout(resolve, 15));
    const refreshed = await provider.getStories();
    assert.equal(refreshed[0]?.title, "Refreshed Headline");
  });

  it("falls back to curated SwiftLearn stories when fetch fails", async () => {
    const provider = createNewsProvider({
      url: "https://example.test/down",
      fetcher: async () => {
        throw new Error("network down");
      },
    });
    const stories = await provider.getStories();
    assert.equal(stories.length, FALLBACK_NEWS_STORIES.length);
    assert.equal(stories[0]?.sourceName, FALLBACK_NEWS_STORIES[0]?.sourceName);
  });
});

describe("findMatchingNewsStory", () => {
  it("matches topics using keywords and synonyms, skips seen stories, and returns null on miss", () => {
    const seen = new Set<string>();
    const school = findMatchingNewsStory(FALLBACK_NEWS_STORIES, "schools", seen);
    assert.match(school?.title ?? "", /South Carolina Lawmakers/);

    const medicine = findMatchingNewsStory(FALLBACK_NEWS_STORIES, "medicine", seen);
    assert.match(medicine?.title ?? "", /Safe Medicines/);

    const safety = findMatchingNewsStory(FALLBACK_NEWS_STORIES, "safety", seen);
    assert.match(safety?.title ?? "", /AI Toys/);

    seen.add(storyKey(safety!));
    assert.equal(findMatchingNewsStory(FALLBACK_NEWS_STORIES, "AI toys", seen), null);
    assert.equal(findMatchingNewsStory(FALLBACK_NEWS_STORIES, "dinosaurs", seen), null);
  });
});
