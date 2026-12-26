import assert from "node:assert/strict";
import { describe, it } from "node:test";
import twilio from "twilio";
import { validateTwilioSignature } from "../src/signature.js";

describe("Twilio signature validation", () => {
  it("accepts a matching websocket signature and rejects a bad one", () => {
    const authToken = "test-auth-token";
    const url = "wss://gia.example.com/ws";
    const signature = twilio.getExpectedTwilioSignature(authToken, url, {});
    assert.equal(
      validateTwilioSignature({ authToken, signature, url, params: {} }),
      true,
    );
    assert.equal(
      validateTwilioSignature({ authToken, signature: "nope", url, params: {} }),
      false,
    );
  });
});
