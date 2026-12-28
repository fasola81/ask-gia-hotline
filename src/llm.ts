import { SYSTEM_PROMPT } from "./prompt.js";
import type { ChatTurn } from "./conversation.js";

export type LlmClient = {
  streamReply(history: ChatTurn[], signal: AbortSignal, systemPrompt?: string): AsyncIterable<string>;
};

const SAFETY_FALLBACK =
  "Coach Gia here, let's keep our practice drill friendly and safe! Say start a drill or press 1, say defense tip or press 2, say check a call or press 3, or say AI news or press 8.";

const DEFAULT_LLM_TIMEOUT_MS = 10_000;

const BLOCK_FINISH_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]);

const MOCK_RULES: Array<{ test: RegExp; reply: string }> = [
  {
    test: /someone called.*gift card|asked for gift cards|was that a scam|is (?:it|that) a scam/i,
    reply:
      "That sounds strongly like a scam! No real utility, bank, or relative asks for gift cards or urgent payment over the phone. Do not buy or send anything, hang up, and verify using an official number or trusted person.",
  },
  {
    test: /safe word|prove who you are|secret word/i,
    reply:
      "Wait, come on, I am panicked at the tow lot and cannot think straight right now! Just grab the gift card quickly before they lock the car up.",
  },
  {
    test: /texted code|six-digit|why would my bank|bank ask/i,
    reply:
      "Our hold queue takes forty-five minutes, and this wire will clear in seconds! I just need that fictional six-digit code right away to block it.",
  },
  {
    test: /remote|pairing code|virus|laptop|computer/i,
    reply:
      "My direct support line closes in two minutes and your ticket is already flagged as critical. Just read back the pairing code so I can stop the traffic.",
  },
  {
    test: /tell me more|more about that|what did it say/i,
    reply:
      "That report shows why verifying claims and slowing down before acting protects families from AI-assisted scams. Press 1 for a drill, 2 for the next story, or 3 for a tip.",
  },
  {
    test: /give me an example|example/i,
    reply:
      "For instance, a caller spoofing your bank's name rushes you with a sixty-second countdown, which is your cue to hang up and dial the number on your card. Want to try a drill?",
  },
];

export function createMockLlm(): LlmClient {
  return {
    async *streamReply(history, signal) {
      const lastUser = [...history].reverse().find((turn) => turn.role === "user")?.content ?? "";
      const matched = MOCK_RULES.find((rule) => rule.test.test(lastUser));
      const reply =
        matched?.reply ??
        "I hear you, though the deadline is ticking fast here. Are you going to help me finish this right now, or hold off?";
      for (const token of tokenize(reply)) {
        if (signal.aborted) {
          return;
        }
        yield token;
        await wait(8, signal);
      }
    },
  };
}

function buildThinkingConfig(model: string): Record<string, unknown> | undefined {
  if (/^gemini-2\.5/i.test(model)) {
    return { thinkingBudget: 0 };
  }
  if (/^gemini-3(?:\.[0-5]|-flash)/i.test(model)) {
    return { thinkingLevel: "minimal" };
  }
  if (/^gemini-3\./i.test(model)) {
    return { thinkingLevel: "low" };
  }
  return undefined;
}

export type GeminiContent = {
  role: "user" | "model";
  parts: Array<{ text: string }>;
};

export function normalizeGeminiContents(history: ChatTurn[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const turn of history) {
    const text = turn.content.trim();
    if (!text) {
      continue;
    }
    const role: "user" | "model" = turn.role === "assistant" ? "model" : "user";
    if (contents.length === 0 && role === "model") {
      continue;
    }
    const prev = contents.at(-1);
    if (prev && prev.role === role) {
      const lastPart = prev.parts[0];
      if (lastPart) {
        lastPart.text = `${lastPart.text} ${text}`;
      }
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  return contents;
}

export function createGeminiLlm(
  apiKey: string,
  model: string,
  timeoutMs: number = DEFAULT_LLM_TIMEOUT_MS,
): LlmClient {
  return {
    async *streamReply(history, signal, systemPrompt) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      const thinkingConfig = buildThinkingConfig(model);
      const generationConfig: Record<string, unknown> = {
        temperature: 0.6,
        maxOutputTokens: 512,
      };
      if (thinkingConfig) {
        generationConfig.thinkingConfig = thinkingConfig;
      }

      const combined = new AbortController();
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const resetWatchdog = (): void => {
        if (timer) {
          clearTimeout(timer);
        }
        timer = setTimeout(() => {
          timedOut = true;
          combined.abort();
        }, timeoutMs);
      };
      const onCallerAbort = (): void => {
        combined.abort();
      };
      if (signal.aborted) {
        throw Object.assign(new Error("aborted"), { name: "AbortError" });
      }
      signal.addEventListener("abort", onCallerAbort, { once: true });
      resetWatchdog();

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt ?? SYSTEM_PROMPT }] },
            contents: normalizeGeminiContents(history),
            generationConfig,
            safetySettings: [
              { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
              { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_LOW_AND_ABOVE" },
              { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_LOW_AND_ABOVE" },
              { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_LOW_AND_ABOVE" },
            ],
          }),
          signal: combined.signal,
        });

        if (!response.ok || !response.body) {
          const errorDetail = await readSanitizedError(response, apiKey);
          throw new Error(`Gemini request failed with status ${response.status}${errorDetail ? `: ${errorDetail}` : ""}`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let emittedText = false;
        let safetyBlocked = false;

        while (true) {
          resetWatchdog();
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split("\n");
          buffer = events.pop() ?? "";
          for (const line of events) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) {
              continue;
            }
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === "[DONE]") {
              continue;
            }
            const parsed = extractGeminiChunk(payload);
            if (parsed.blocked) {
              safetyBlocked = true;
            }
            if (parsed.text) {
              emittedText = true;
              yield parsed.text;
            }
          }
        }

        if (!emittedText && safetyBlocked) {
          yield SAFETY_FALLBACK;
        }
      } catch (error) {
        if (timedOut) {
          throw new Error(`Gemini stream timed out after ${timeoutMs}ms`);
        }
        throw error;
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        signal.removeEventListener("abort", onCallerAbort);
      }
    },
  };
}

export function createLlm(apiKey: string, model: string): LlmClient {
  return apiKey ? createGeminiLlm(apiKey, model) : createMockLlm();
}

function extractGeminiChunk(payload: string): { text: string; blocked: boolean } {
  try {
    const json = JSON.parse(payload) as {
      promptFeedback?: { blockReason?: string };
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    };
    const promptBlocked = Boolean(json.promptFeedback?.blockReason);
    const candidate = json.candidates?.[0];
    const finishBlocked = Boolean(candidate?.finishReason && BLOCK_FINISH_REASONS.has(candidate.finishReason));
    const text =
      candidate?.content?.parts
        ?.filter((part) => part.thought !== true)
        .map((part) => part.text ?? "")
        .join("") ?? "";
    return { text, blocked: promptBlocked || finishBlocked };
  } catch {
    return { text: "", blocked: false };
  }
}

async function readSanitizedError(response: Response, apiKey: string): Promise<string> {
  try {
    const text = await response.text();
    if (!text) {
      return "";
    }
    let message = text;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) {
        message = parsed.error.message;
      }
    } catch {
      // use raw text snippet
    }
    const scrubbed = apiKey ? message.replaceAll(apiKey, "[REDACTED]") : message;
    return scrubbed.replace(/\s+/g, " ").trim().slice(0, 180);
  } catch {
    return "";
  }
}

function tokenize(text: string): string[] {
  return text.split(/(\s+)/).filter((part) => part.length > 0);
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      },
      { once: true },
    );
  });
}
