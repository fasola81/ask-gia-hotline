import { SYSTEM_PROMPT } from "./prompt.js";
import type { ChatTurn } from "./conversation.js";

export type LlmClient = {
  streamReply(history: ChatTurn[], signal: AbortSignal): AsyncIterable<string>;
};

const MOCK_RULES: Array<{ test: RegExp; reply: string }> = [
  {
    test: /birthday card|card for grandma|write a card/i,
    reply:
      "A birthday card has feelings in it. AI could suggest a rhyme, and you add the love. I'd say both together. What would you write in your own words?",
  },
  {
    test: /1,?000 photos|thousand photos|sort(ing)? .*photos/i,
    reply:
      "Sorting a thousand photos is fast repeating work. AI can group them in a flash, and a person can check the favorites. I'd say AI, with a human peek. Want another job?",
  },
  {
    test: /friend is sad|friend.*sad|check if a friend/i,
    reply:
      "Knowing if a friend is sad takes care and a real look at their face and voice. A person should do that. AI should not decide someone's feelings. Want to try another job?",
  },
  {
    test: /homework|math problem/i,
    reply:
      "AI can give a hint, but you still need to think so the learning sticks. I'd say both together. What part feels stuck?",
  },
];

export function createMockLlm(): LlmClient {
  return {
    async *streamReply(history, signal) {
      const lastUser = [...history].reverse().find((turn) => turn.role === "user")?.content ?? "";
      const matched = MOCK_RULES.find((rule) => rule.test.test(lastUser));
      const reply =
        matched?.reply ??
        "Let's think it through. Could a helper do the fast part, and should a person do the caring or deciding part? Is this job for AI, a human, or both?";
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

export function createGeminiLlm(apiKey: string, model: string): LlmClient {
  return {
    async *streamReply(history, signal) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: history.map((turn) => ({
            role: turn.role === "assistant" ? "model" : "user",
            parts: [{ text: turn.content }],
          })),
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 160,
          },
          safetySettings: [
            { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_LOW_AND_ABOVE" },
            { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_LOW_AND_ABOVE" },
            { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_LOW_AND_ABOVE" },
            { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_LOW_AND_ABOVE" },
          ],
        }),
        signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`Gemini request failed with status ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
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
          const text = extractGeminiText(payload);
          if (text) {
            yield text;
          }
        }
      }
    },
  };
}

export function createLlm(apiKey: string, model: string): LlmClient {
  return apiKey ? createGeminiLlm(apiKey, model) : createMockLlm();
}

function extractGeminiText(payload: string): string {
  try {
    const json = JSON.parse(payload) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return json.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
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
