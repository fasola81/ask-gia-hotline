import twilio from "twilio";
import type { AppConfig } from "./config.js";
import { httpsUrl, websocketUrl } from "./config.js";

const VoiceResponse = twilio.twiml.VoiceResponse;

export function buildVoiceTwiml(config: AppConfig): string {
  const response = new VoiceResponse();
  // Give the PSTN carrier ~1s to finish audio cut-through so the opening isn't clipped.
  response.pause({ length: 1 });
  const connect = response.connect({
    action: httpsUrl(config.publicBaseUrl, "/voice/complete"),
    method: "POST",
  });
  // Welcome greeting is sent over the WebSocket after setup settles to avoid
  // racing ElevenLabs TTS startup against Twilio's initial media handshake.
  connect.conversationRelay({
    url: websocketUrl(config.publicBaseUrl),
    language: "en-US",
    ttsProvider: config.ttsProvider as "ElevenLabs" | "Google" | "Amazon",
    voice: config.ttsVoice,
    ttsTextNormalization: "auto",
    transcriptionProvider: "Deepgram",
    interruptible: "any",
    interruptSensitivity: "medium",
    ignorebackchannel: "true",
    echoPromptFiltering: true,
    applicationReconnect: true,
    dtmfDetection: true,
    profanityFilter: true,
    hints: "Gia, SwiftLearn, Ask a Human First, responsible AI, AI news, latest news, next story, tell me more, courses, classes, verify, AI, human, both, both together, AI or human, surprise me, mystery case, detective, badge, hint, repeat, score, skip, birthday card, photos, friend, sad, homework, goodbye",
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
