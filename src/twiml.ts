import twilio from "twilio";
import type { AppConfig } from "./config.js";
import { httpsUrl, websocketUrl } from "./config.js";
import { WELCOME_GREETING } from "./prompt.js";

const VoiceResponse = twilio.twiml.VoiceResponse;

export function buildVoiceTwiml(config: AppConfig): string {
  const response = new VoiceResponse();
  // Give the PSTN carrier ~1s to finish audio cut-through so the start of the greeting isn't clipped.
  response.pause({ length: 1 });
  const connect = response.connect({
    action: httpsUrl(config.publicBaseUrl, "/voice/complete"),
    method: "POST",
  });
  connect.conversationRelay({
    url: websocketUrl(config.publicBaseUrl),
    welcomeGreeting: WELCOME_GREETING,
    welcomeGreetingInterruptible: "any",
    language: "en-US",
    ttsProvider: config.ttsProvider as "ElevenLabs" | "Google" | "Amazon",
    voice: config.ttsVoice,
    transcriptionProvider: "Deepgram",
    interruptible: "any",
    interruptSensitivity: "medium",
    ignorebackchannel: "true",
    echoPromptFiltering: true,
    applicationReconnect: true,
    dtmfDetection: true,
    profanityFilter: true,
    hints: "Gia, SwiftLearn, AI, human, both, both together, AI or human, surprise me, mystery case, detective, badge, hint, repeat, score, skip, birthday card, grandma, photos, friend, sad, homework, teacher, feelings, round, give me one, goodbye",
  });
  // Twilio documents this attribute as ignoreBackchannel. The SDK emits the lowercase form.
  return response.toString().replaceAll("ignorebackchannel=", "ignoreBackchannel=");
}

export function buildHangupTwiml(message?: string): string {
  const response = new VoiceResponse();
  if (message) {
    response.say({ voice: "Polly.Joanna" }, message);
  }
  response.hangup();
  return response.toString();
}

export function buildErrorTwiml(): string {
  return buildHangupTwiml("Sorry, Gia needs a short break. Please call back in a little while.");
}
