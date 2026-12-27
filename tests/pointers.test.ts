import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AI_POINTERS,
  formatPointerSpoken,
  formatProjectStarterSpoken,
  pickAiPointer,
  pickProjectStarter,
  PROJECT_STARTERS,
} from "../src/pointers.js";

describe("AI_POINTERS", () => {
  it("contains at least 15 unique ASCII pointers with topic, fact, and takeaway", () => {
    assert.equal(AI_POINTERS.length >= 15, true);
    const ids = new Set<string>();
    for (const item of AI_POINTERS) {
      assert.equal(ids.has(item.id), false, `duplicate pointer id: ${item.id}`);
      ids.add(item.id);
      assert.equal(item.topic.length > 3, true);
      assert.equal(item.fact.length > 20, true);
      assert.equal(item.takeaway.length > 20, true);
      assert.equal(/^[\x20-\x7E]+$/.test(item.fact), true, `non-ASCII in fact: ${item.id}`);
      assert.equal(/^[\x20-\x7E]+$/.test(item.takeaway), true, `non-ASCII in takeaway: ${item.id}`);
    }
  });

  it("cycles through every pointer without duplicates before resetting", () => {
    const used = new Set<string>();
    const seen = new Set<string>();
    for (let i = 0; i < AI_POINTERS.length; i += 1) {
      const picked = pickAiPointer(used);
      assert.equal(seen.has(picked.id), false);
      seen.add(picked.id);
    }
    assert.equal(seen.size, AI_POINTERS.length);
    const wrapped = pickAiPointer(used);
    assert.equal(seen.has(wrapped.id), true);
    assert.equal(used.size, 1);
  });

  it("formats first and follow-up pointers cleanly for speech", () => {
    const first = formatPointerSpoken(AI_POINTERS[0]!, true);
    assert.match(first, /^Did you know\?/);
    assert.match(first, /another pointer, the latest AI news, or to map out an AI project\?$/);

    const next = formatPointerSpoken(AI_POINTERS[1]!, false);
    assert.match(next, /^Here is another quick AI pointer:/);
  });
});

describe("PROJECT_STARTERS", () => {
  it("picks email-parsing first and cycles through every starter without repeats", () => {
    const used = new Set<string>();
    const first = pickProjectStarter(used);
    assert.equal(first.id, "email-parsing");

    const seen = new Set<string>([first.id]);
    for (let i = 1; i < PROJECT_STARTERS.length; i += 1) {
      const next = pickProjectStarter(used);
      assert.equal(seen.has(next.id), false);
      seen.add(next.id);
    }
    assert.equal(seen.size, PROJECT_STARTERS.length);

    const wrapped = pickProjectStarter(used);
    assert.equal(wrapped.id, "email-parsing");
    assert.equal(used.size, 1);

    const spoken = formatProjectStarterSpoken(first);
    assert.match(spoken, /automating email parsing/);
    assert.match(spoken, /strict JSON fields/);
    assert.match(spoken, /\?$/);
  });
});
