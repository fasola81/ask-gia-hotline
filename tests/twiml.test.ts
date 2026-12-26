import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig, websocketUrl } from "../src/config.js";
import { buildVoiceTwiml } from "../src/twiml.js";

describe("ConversationRelay TwiML", () => {
  it("connects the call to the websocket and discloses that Gia is an AI", () => {
    const config = loadConfig({
      PUBLIC_BASE_URL: "https://gia.example.com",
      TTS_PROVIDER: "ElevenLabs",
      TTS_VOICE: "UgBBYS2sOqTuMpoF3BR0-v4",
    });
    const xml = buildVoiceTwiml(config);
    assert.match(xml, /<ConversationRelay /);
    assert.match(xml, /url="wss:\/\/gia.example.com\/ws"/);
    assert.match(xml, /welcomeGreeting="[^"]*I'm a computer helper, not a person/);
    assert.match(xml, /interruptible="any"/);
    assert.match(xml, /action="https:\/\/gia.example.com\/voice\/complete"/);
    assert.equal(websocketUrl(config.publicBaseUrl), "wss://gia.example.com/ws");
  });
});
