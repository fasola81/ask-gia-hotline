import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyInterrupt,
  createSession,
  planTurn,
  presentNewsStory,
  presentPointer,
  rememberAssistant,
  rememberUser,
  startProjectIntro,
  startProjectStarter,
} from "../src/conversation.js";
import { createMockLlm, normalizeGeminiContents } from "../src/llm.js";
import { FALLBACK_NEWS_STORIES, NEWS_EXHAUSTED_SPOKEN } from "../src/news.js";
import { buildSystemPrompt, signOff } from "../src/prompt.js";

describe("planTurn", () => {
  it("routes AI news, Did You Know pointers, project planning, and SwiftLearn last", () => {
    const session = createSession("CA1");

    assert.deepEqual(planTurn(session, "AI news"), { type: "news", next: false });
    assert.deepEqual(planTurn(session, "next story"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "any news about schools"), {
      type: "news",
      next: false,
      topic: "schools",
    });
    assert.deepEqual(planTurn(session, "safety news"), {
      type: "news",
      next: false,
      topic: "safety",
    });

    assert.deepEqual(planTurn(session, "did you know"), { type: "pointer" });
    assert.deepEqual(planTurn(session, "give me a quick pointer about AI"), { type: "pointer" });
    assert.deepEqual(planTurn(session, "what is AI"), { type: "pointer" });

    assert.deepEqual(planTurn(session, "I want to plan a project"), { type: "project", starter: false });
    assert.deepEqual(planTurn(session, "give me a project example"), { type: "project", starter: true });

    const pitch = planTurn(session, "how can I automate email parsing with AI");
    assert.deepEqual(pitch, {
      type: "llm",
      userText: "how can I automate email parsing with AI",
      nextMode: "project",
    });

    const humanFirst = planTurn(session, "what is the ask a human first rule");
    assert.equal(humanFirst.type, "speak");
    if (humanFirst.type === "speak") {
      assert.match(humanFirst.text, /calculator/);
      assert.equal(humanFirst.storeInHistory, true);
    }

    const about = planTurn(session, "tell me about SwiftLearn");
    assert.equal(about.type, "speak");
    if (about.type === "speak") {
      assert.match(about.text, /49 free online courses/);
      assert.equal(about.storeInHistory, true);
    }
  });

  it("prioritizes PII over every topic request and never stores it", () => {
    const session = createSession("CA1");
    const pii = planTurn(session, "plan a project, my name is Sam");
    assert.equal(pii.type, "speak");
    if (pii.type === "speak") {
      assert.equal(pii.storeInHistory, false);
      assert.match(pii.text, /privacy rule/i);
    }
  });

  it("ends the call on goodbye with a concise recap of topics covered", () => {
    const session = createSession("CA1");
    session.newsReadCount = 2;
    session.pointersSharedCount = 1;
    session.discussedProject = true;
    const plan = planTurn(session, "bye");
    assert.equal(plan.type, "speak");
    if (plan.type === "speak") {
      assert.equal(plan.endCall, true);
      assert.equal(plan.storeInHistory, false);
      assert.match(plan.text, /2 AI news stories, 1 Did You Know pointer, and an AI project plan/);
      assert.equal(/badge|detective|rank/i.test(plan.text), false);
    }
  });
});

describe("session memory, news, pointers, and project coaching", () => {
  it("presents news stories in order, supports natural next phrases, and stops after the 2-week list", () => {
    const session = createSession("CA1");
    const spoken = presentNewsStory(session, FALLBACK_NEWS_STORIES, false);
    assert.equal(session.mode, "news");
    assert.equal(session.newsReadCount, 1);
    assert.equal(session.activeNewsStory?.sourceName, "USA TODAY");
    assert.match(spoken, /Parents Take a Closer Look at AI Toys/);

    assert.equal(planTurn(session, "tell me more").type, "llm");
    assert.deepEqual(planTurn(session, "hear the next one"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "more news"), { type: "news", next: true });
    assert.deepEqual(planTurn(session, "what else"), { type: "news", next: true });

    const sysPrompt = buildSystemPrompt({
      mode: session.mode,
      activeNewsStory: session.activeNewsStory,
    });
    assert.match(sysPrompt, /USA TODAY/);

    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /South Carolina Lawmakers/);
    assert.match(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), /Safe Medicines/);
    assert.equal(presentNewsStory(session, FALLBACK_NEWS_STORIES, true), NEWS_EXHAUSTED_SPOKEN);
    assert.equal(session.mode, "explore");
    assert.equal(session.activeNewsStory, null);

    const fresh = createSession("CA2");
    assert.match(
      presentNewsStory(fresh, FALLBACK_NEWS_STORIES, { advance: false, topic: "dinosaurs" }),
      /did not find a SwiftLearn news story about dinosaurs/i,
    );
    assert.equal(fresh.mode, "explore");
  });

  it("handles Did You Know pointers, follow-ups, and next pointer requests", () => {
    const session = createSession("CA1");
    const first = presentPointer(session);
    assert.equal(session.mode, "pointer");
    assert.equal(session.pointersSharedCount, 1);
    assert.equal(session.activePointer?.id, first.picked.id);
    assert.match(first.spoken, /^Did you know\?/);

    assert.equal(planTurn(session, "give me an example").type, "llm");
    assert.equal(planTurn(session, "tell me more").type, "llm");
    assert.deepEqual(planTurn(session, "another one"), { type: "pointer" });
    assert.deepEqual(planTurn(session, "next"), { type: "pointer" });

    const sysPrompt = buildSystemPrompt({
      mode: session.mode,
      activePointer: session.activePointer,
    });
    assert.match(sysPrompt, /Active "Did You Know\?" AI Pointer/);
    assert.match(sysPrompt, new RegExp(first.picked.topic));

    const second = presentPointer(session);
    assert.notEqual(second.picked.id, first.picked.id);
    assert.equal(session.pointersSharedCount, 2);
    assert.match(second.spoken, /^Here is another quick AI pointer:/);
  });

  it("supports project intro, starter email-parsing example, and project coaching prompt", () => {
    const session = createSession("CA1");
    const intro = startProjectIntro(session);
    assert.equal(session.mode, "project");
    assert.equal(session.discussedProject, true);
    assert.match(intro, /automating email parsing/);

    // Short affirmative right after intro deals the starter example.
    assert.deepEqual(planTurn(session, "yes"), { type: "project", starter: true });

    const starter = startProjectStarter(session);
    assert.equal(starter.picked.id, "email-parsing");
    assert.match(starter.spoken, /strict JSON fields/);

    const sysPrompt = buildSystemPrompt({ mode: "project" });
    assert.match(sysPrompt, /deterministic code/);
    assert.match(sysPrompt, /human-in-the-loop/);
  });

  it("normalizes Gemini contents by dropping leading assistant turns and merging consecutive roles", () => {
    const normalized = normalizeGeminiContents([
      { role: "assistant", content: "orphan greeting" },
      { role: "user", content: "first" },
      { role: "user", content: "second" },
      { role: "assistant", content: "part one" },
      { role: "assistant", content: "part two" },
      { role: "user", content: "third" },
    ]);
    assert.deepEqual(normalized, [
      { role: "user", parts: [{ text: "first second" }] },
      { role: "model", parts: [{ text: "part one part two" }] },
      { role: "user", parts: [{ text: "third" }] },
    ]);
  });

  it("truncates an interrupted reply and remembers opener freshness", () => {
    const session = createSession("CA1");
    session.mode = "project";
    rememberUser(session, "automating email parsing");
    applyInterrupt(session, "For automating email parsing");
    assert.equal(session.history.length, 2);
    assert.equal(session.history.at(-1)?.content, "For automating email parsing");
    assert.equal(session.lastInterruptedUtterance, "For automating email parsing");

    rememberAssistant(session, "Great point, start with a fixed JSON schema.");
    rememberAssistant(session, "Smart move, strip private fields first.");
    assert.deepEqual(session.recentOpeners, ["Great point", "Smart move"]);

    const prompt = buildSystemPrompt({
      mode: "project",
      recentOpeners: session.recentOpeners,
    });
    assert.match(prompt, /avoid starting with "Great point" or "Smart move"/);
  });

  it("formats signOff cleanly across combinations", () => {
    assert.match(signOff(), /Thanks for calling Ask Gia!/);
    assert.match(
      signOff({ newsCount: 1, pointerCount: 0, discussedProject: false }),
      /Today we covered 1 AI news story\./,
    );
    assert.match(
      signOff({ newsCount: 0, pointerCount: 2, discussedProject: true }),
      /Today we covered 2 Did You Know pointers and an AI project plan\./,
    );
  });
});

describe("mock Gia", () => {
  it("answers email parsing prompts practically with zero round tags", async () => {
    const llm = createMockLlm();
    const history = [{ role: "user" as const, content: "how can I automate email parsing with AI" }];
    let text = "";
    for await (const chunk of llm.streamReply(history, new AbortController().signal)) {
      text += chunk;
    }
    assert.match(text, /JSON fields/i);
    assert.equal(text.includes("[ROUND"), false);
  });

  it("stops streaming when the caller interrupts", async () => {
    const llm = createMockLlm();
    const controller = new AbortController();
    const history = [{ role: "user" as const, content: "how can I automate email parsing" }];
    let chunks = 0;
    try {
      for await (const chunk of llm.streamReply(history, controller.signal)) {
        chunks += 1;
        if (chunks === 2) {
          controller.abort();
        }
        void chunk;
      }
    } catch (error) {
      assert.equal((error as Error).name, "AbortError");
    }
    assert.equal(chunks >= 2, true);
  });
});
