import { SYSTEM_PROMPT } from "./prompt.js";
import type { ChatTurn } from "./conversation.js";

export type LlmClient = {
  streamReply(history: ChatTurn[], signal: AbortSignal, systemPrompt?: string): AsyncIterable<string>;
};

const SAFETY_FALLBACK =
  "Let's keep our conversation friendly and safe! Ask about SwiftLearn, AI news, or a task for AI or Human.";

const DEFAULT_LLM_TIMEOUT_MS = 10_000;

const BLOCK_FINISH_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]);

const MOCK_RULES: Array<{ test: RegExp; reply: string }> = [
  {
    test: /tell me more|more about that|what did it say/i,
    reply:
      "That report highlights why verifying sources and keeping people in the loop matters when using AI. Want to hear the next story or try a task challenge?",
  },
  {
    test: /birthday card|card for grandma|write a card/i,
    reply:
      "Ooh, a birthday card needs real heart, so AI can spark rhymes while you add the love! I'd say both together! [ROUND:BOTH]",
  },
  {
    test: /1,?000 photos|thousand photos|sort(ing)? .*photos/i,
    reply:
      "Sorting a thousand photos is fast repeating work, so AI can group them in a flash! I'd say AI for that one! [ROUND:AI]",
  },
  {
    test: /friend is sad|friend.*sad|check if a friend/i,
    reply:
      "Knowing if a friend is sad takes real care and kindness, so a human should handle that! [ROUND:HUMAN]",
  },
  {
    test: /homework|math problem/i,
    reply:
      "AI can give a helpful hint while you still do the thinking, so I'd say both together! [ROUND:BOTH]",
  },
  {
    test: /^\s*(?:i pick\s+)?(both|both together)\b/i,
    reply:
      "Nice thinking, both together lets AI handle the speedy part while you add the heart! [ROUND:BOTH]",
  },
  {
    test: /^\s*(?:i pick\s+)?(ai|the ai|robot|computer)\b/i,
    reply:
      "Ooh, great guess, AI shines at fast repeating jobs like sorting and spotting patterns! [ROUND:AI]",
  },
  {
    test: /^\s*(?:i pick\s+)?(human|a human|person|people|me)\b/i,
    reply:
      "Great thinking, humans shine whenever feelings, kindness, or real promises matter most! [ROUND:HUMAN]",
  },
];

export function createMockLlm(): LlmClient {
  return {
    async *streamReply(history, signal) {
      const lastUser = [...history].reverse().find((turn) => turn.role === "user")?.content ?? "";
      const matched = MOCK_RULES.find((rule) => rule.test.test(lastUser));
      const reply =
        matched?.reply ??
        "Ooh, good one! Could AI help with the fast part, and should a person handle the caring part? What's your guess: AI, human, or both?";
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
              { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_LOW_AND_ABOVE" },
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
