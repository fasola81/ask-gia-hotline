export type AppConfig = {
  port: number;
  publicBaseUrl: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  geminiApiKey: string;
  geminiModel: string;
  ttsProvider: string;
  ttsVoice: string;
  requireTwilioSignature: boolean;
  phoneNumber: string;
};

function trimSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const publicBaseUrl = trimSlash(env.PUBLIC_BASE_URL?.trim() || "http://127.0.0.1:8080");
  const twilioAuthToken = env.TWILIO_AUTH_TOKEN?.trim() ?? "";
  const explicit = env.REQUIRE_TWILIO_SIGNATURE?.trim();
  const requireTwilioSignature =
    explicit === "1" || explicit === "true"
      ? true
      : explicit === "0" || explicit === "false"
        ? false
        : twilioAuthToken.length > 0;

  return {
    port: Number(env.PORT || 8080),
    publicBaseUrl,
    twilioAccountSid: env.TWILIO_ACCOUNT_SID?.trim() ?? "",
    twilioAuthToken,
    geminiApiKey: env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim() || "",
    geminiModel: env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    ttsProvider: env.TTS_PROVIDER?.trim() || "ElevenLabs",
    ttsVoice: env.TTS_VOICE?.trim() || "cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.80_0.80",
    requireTwilioSignature,
    phoneNumber: "+1 908 317 3744",
  };
}

export function websocketUrl(publicBaseUrl: string): string {
  const url = new URL(publicBaseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export function httpsUrl(publicBaseUrl: string, path: string): string {
  const url = new URL(path, publicBaseUrl.endsWith("/") ? publicBaseUrl : `${publicBaseUrl}/`);
  return url.toString();
}
