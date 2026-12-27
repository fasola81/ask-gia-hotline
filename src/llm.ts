import { SYSTEM_PROMPT } from "./prompt.js";
import type { ChatTurn } from "./conversation.js";

export type LlmClient = {
  streamReply(history: ChatTurn[], signal: AbortSignal, systemPrompt?: string): AsyncIterable<string>;
};

const SAFETY_FALLBACK =
  "Let's keep our conversation friendly and safe! Ask for AI news, a quick Did You Know pointer, or help planning an AI project.";

const DEFAULT_LLM_TIMEOUT_MS = 10_000;

const BLOCK_FINISH_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]);

const MOCK_RULES: Array<{ test: RegExp; reply: string }> = [
  {
    test: /tell me more|more about that|what did it say/i,
    reply:
      "That update shows why grounding AI in trusted sources and keeping a human check in the loop makes a big difference. Want the next story, a Did You Know pointer, or to plan an AI project?",
  },
  {
    test: /email parsing|parse emails?/i,
    reply:
      "For automating email parsing, let regular code fetch the message and strip signatures, then ask AI to extract strict JSON fields like order number, sender intent, and due date. Where do those emails arrive right now?",
  },
  {
    test: /gmail|outlook|shared inbox|order confirmation/i,
    reply:
      "Awesome, poll the inbox with an API webhook, strip private contact info first, and send only the body text to the model with a fixed JSON schema and a quick human queue for low-confidence items. Where do you want the parsed data saved?",
  },
  {
    test: /meeting notes|action items|transcript/i,
    reply:
      "For meeting notes, let code pull the transcript and push tasks to your tracker while AI extracts only decisions, owners, and due dates. Do you record meetings in a specific tool already?",
  },
  {
    test: /support ticket|triage|receipt/i,
    reply:
      "Use AI only for the fuzzy reading step into strict JSON fields, then let ordinary code validate the result and route edge cases to a person. What input format are you starting with?",
  },
  {
    test: /give me an example|example/i,
    reply:
      "Imagine an order email arriving in a shared inbox: AI reads the messy text and outputs JSON with order ID and item count, while regular code validates the ID and updates your database. What project would you like to map out next?",
  },
];

export function createMockLlm(): LlmClient {
  return {
    async *streamReply(history, signal) {
      const lastUser = [...history].reverse().find((turn) => turn.role === "user")?.content ?? "";
      const matched = MOCK_RULES.find((rule) => rule.test.test(lastUser));
      const reply =
        matched?.reply ??
        "Great question! A helpful habit is letting regular code handle exact rules and APIs while AI handles messy language with a human check at the end. What would you like to explore next?";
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
