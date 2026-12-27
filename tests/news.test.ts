import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanSpokenAscii,
  createNewsProvider,
  FALLBACK_NEWS_STORIES,
  formatNewsDate,
  formatNewsStorySpoken,
  parseNewsPayload,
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
