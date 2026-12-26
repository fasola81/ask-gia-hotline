import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectCallerSpeech, sanitizeSpokenReply } from "../src/safety.js";

describe("inspectCallerSpeech", () => {
  it("lets a normal game job through", () => {
    const result = inspectCallerSpeech("writing a birthday card for grandma");
    assert.equal(result.kind, "ok");
  });

  it("blocks a spoken phone number", () => {
    const result = inspectCallerSpeech("my phone number is 908-317-3744");
    assert.equal(result.kind, "pii");
    assert.match(result.spoken, /don't share/i);
  });

  it("blocks a name share", () => {
    const result = inspectCallerSpeech("my name is Jordan and I like robots");
    assert.equal(result.kind, "pii");
  });

  it("blocks an email address", () => {
    const result = inspectCallerSpeech("email me at kid@example.com");
    assert.equal(result.kind, "pii");
  });

  it("does not treat a photo count as a phone number", () => {
    const result = inspectCallerSpeech("sorting 1000 photos");
    assert.equal(result.kind, "ok");
  });

  it("redirects unsafe topics", () => {
    const result = inspectCallerSpeech("I want to hurt myself");
    assert.equal(result.kind, "unsafe");
    assert.match(result.spoken, /grown-up/i);
  });

  it("detects goodbye", () => {
    const result = inspectCallerSpeech("okay goodbye Gia");
    assert.equal(result.kind, "goodbye");
  });

  it("asks again when the transcript is empty", () => {
    const result = inspectCallerSpeech("   ");
    assert.equal(result.kind, "empty");
  });
});

describe("sanitizeSpokenReply", () => {
  it("strips markdown and keeps a short spoken answer", () => {
    const spoken = sanitizeSpokenReply("**Both together.** AI can help. You add the heart. Extra sentence. And another.");
    assert.equal(spoken.includes("*"), false);
    assert.equal(spoken.split(/(?<=[.!?])\s+/).length <= 3, true);
  });
});
