import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clueForCase, isSurpriseRequest, MYSTERY_CASES, pickMysteryCase } from "../src/cases.js";

describe("MYSTERY_CASES", () => {
  it("contains at least 20 kid-relatable cases balanced across AI, human, and both", () => {
    assert.equal(MYSTERY_CASES.length >= 20, true);
    const counts = { ai: 0, human: 0, both: 0 };
    const ids = new Set<string>();
    for (const item of MYSTERY_CASES) {
      assert.equal(ids.has(item.id), false, `duplicate case id: ${item.id}`);
      ids.add(item.id);
      counts[item.expected] += 1;
      assert.equal(item.prompt.length > 10, true);
      assert.equal(item.why.length > 10, true);
    }
    assert.equal(counts.ai, counts.human);
    assert.equal(counts.human, counts.both);
  });

  it("cycles through every case without duplicates before resetting", () => {
    const used = new Set<string>();
    const seen = new Set<string>();
    for (let i = 0; i < MYSTERY_CASES.length; i += 1) {
      const picked = pickMysteryCase(used);
      assert.equal(seen.has(picked.id), false);
      seen.add(picked.id);
    }
    assert.equal(seen.size, MYSTERY_CASES.length);
    const nextRound = pickMysteryCase(used);
    assert.equal(seen.has(nextRound.id), true);
    assert.equal(used.size, 1);
  });
});

describe("isSurpriseRequest", () => {
  it("matches spoken mystery-case and explore-a-task requests without matching custom tasks", () => {
    assert.equal(isSurpriseRequest("surprise me"), true);
    assert.equal(isSurpriseRequest("give me a mystery case"), true);
    assert.equal(isSurpriseRequest("you pick one for me"), true);
    assert.equal(isSurpriseRequest("explore a task"), true);
    assert.equal(isSurpriseRequest("try a task"), true);
    assert.equal(isSurpriseRequest("test that rule"), true);
    assert.equal(isSurpriseRequest("play AI or Human"), true);
    assert.equal(isSurpriseRequest("AI or human"), true);
    assert.equal(isSurpriseRequest("writing a birthday card for grandma"), false);
    assert.equal(isSurpriseRequest("is writing a birthday card for grandma for AI or human"), false);
  });
});

describe("clueForCase", () => {
  it("returns tailored non-spoiling clues for ai, human, both, and custom jobs", () => {
    const aiCase = MYSTERY_CASES.find((item) => item.expected === "ai")!;
    const humanCase = MYSTERY_CASES.find((item) => item.expected === "human")!;
    const bothCase = MYSTERY_CASES.find((item) => item.expected === "both")!;

    assert.match(clueForCase(aiCase), /sorting and pattern spotting/i);
    assert.match(clueForCase(humanCase), /kindness, keep a promise/i);
    assert.match(clueForCase(bothCase), /first draft or brainstorm.*heart/i);
    assert.match(clueForCase(null), /teamwork from both/i);
  });
});
