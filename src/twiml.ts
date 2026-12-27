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
    backgroundnoisereduction: "true",
    interruptible: "any",
    interruptSensitivity: "low",
    echoPromptFiltering: false,
    applicationReconnect: true,
    dtmfDetection: true,
    profanityFilter: true,
    hints: "Gia, SwiftLearn, AI news, latest news, next story, tell me more, did you know, pointer, what is AI, AI fact, project, build a project, plan a project, automate, email parsing, workflow, Gmail, webhook, JSON, Ask a Human First, repeat, help, goodbye",
  });
  return response.toString();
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
