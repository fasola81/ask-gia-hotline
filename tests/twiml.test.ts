import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig, websocketUrl } from "../src/config.js";
import { buildVoiceTwiml } from "../src/twiml.js";

describe("ConversationRelay TwiML", () => {
  it("connects the call with tuned Jessica voice, noise reduction, flash model default, and Spot the Scam hints", () => {
    const config = loadConfig({
      PUBLIC_BASE_URL: "https://gia.example.com",
    });
    assert.equal(config.ttsVoice, "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.75_0.75");
    assert.equal(config.geminiModel, "gemini-3.5-flash-lite");

    const xml = buildVoiceTwiml(config);
    assert.match(xml, /<Pause length="1"\/>.*<Connect /);
    assert.match(xml, /<ConversationRelay /);
    assert.match(xml, /url="wss:\/\/gia\.example\.com\/ws"/);
    assert.match(xml, /voice="cgSgspJ2msm6clMCkdW9-flash_v2_5-0\.95_0\.75_0\.75"/);
    assert.match(xml, /ttsTextNormalization="auto"/);
    assert.match(xml, /backgroundnoisereduction="true"/);
    assert.match(xml, /events="config-updated"/);
    assert.equal(xml.includes("welcomeGreeting="), false);
    assert.match(xml, /interruptible="any"/);
    assert.match(xml, /interruptSensitivity="low"/);
    assert.match(xml, /echoPromptFiltering="false"/);
    assert.equal(xml.includes("ignoreBackchannel"), false);
    assert.match(
      xml,
      /hints="[^"]*Spot the Scam[^"]*voice clone[^"]*safe word[^"]*check a call[^"]*gift cards[^"]*AI news[^"]*defense tip[^"]*goodbye"/,
    );
    assert.match(xml, /action="https:\/\/gia\.example\.com\/voice\/complete"/);
    assert.equal(websocketUrl(config.publicBaseUrl), "wss://gia.example.com/ws");
  });
});
