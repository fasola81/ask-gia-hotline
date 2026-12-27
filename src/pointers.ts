export type AiPointer = {
  id: string;
  topic: string;
  fact: string;
  takeaway: string;
};

export type ProjectStarter = {
  id: string;
  title: string;
  pitch: string;
  firstQuestion: string;
};

export const AI_POINTERS: AiPointer[] = [
  {
    id: "pattern-prediction",
    topic: "pattern prediction",
    fact: "AI does not truly understand words the way people do; it predicts the next most likely piece of text from patterns it learned during training.",
    takeaway: "That is why AI can write smoothly in seconds yet still miss common sense if you do not check its work.",
  },
  {
    id: "hallucinations",
    topic: "why AI invents facts",
    fact: "Because AI predicts plausible-sounding language instead of looking up truth, it can state a totally wrong fact with total confidence.",
    takeaway: "Treat AI output like a first draft from a fast intern and always verify important claims against a primary source.",
  },
  {
    id: "context-window",
    topic: "context window",
    fact: "An AI model only sees what fits inside its current context window, which acts like short-term working memory for that one conversation.",
    takeaway: "Keep instructions focused and pass only the relevant text instead of dumping an entire inbox or codebase into one prompt.",
  },
  {
    id: "few-shot-examples",
    topic: "few-shot examples",
    fact: "Showing an AI two or three real examples of input and desired output usually improves accuracy more than writing a long page of rules.",
    takeaway: "Include one tricky edge-case example so the model learns how to handle messy real-world input.",
  },
  {
    id: "grounding-rag",
    topic: "grounding and search",
    fact: "Connecting AI to your own trusted documents or live database before it answers is called retrieval-augmented generation, or grounding.",
    takeaway: "When AI reads the exact source right in front of it, hallucinations drop sharply and you can cite where each answer came from.",
  },
  {
    id: "deterministic-vs-ai",
    topic: "code versus AI",
    fact: "Ordinary code gives the exact same result every time, while AI is probabilistic and shines on messy, unstructured language.",
    takeaway: "Use regular code for rules, math, and API calls, and save AI only for the fuzzy reading or sorting step.",
  },
  {
    id: "structured-json",
    topic: "structured JSON output",
    fact: "Instead of asking AI for a chatty paragraph, you can ask it to return strict JSON fields like sender, category, and due date.",
    takeaway: "Structured outputs let automated workflows validate every field before writing a single row to your spreadsheet or database.",
  },
  {
    id: "tool-calling",
    topic: "tool calling",
    fact: "AI models cannot send an email or query a database on their own; they ask your software to run approved tools and read the result back.",
    takeaway: "That separation lets you decide exactly which actions AI can trigger and which ones need human approval first.",
  },
  {
    id: "stateless-memory",
    topic: "stateless memory",
    fact: "Behind the scenes, most AI APIs forget everything after each reply, so your app has to send back the conversation history every turn.",
    takeaway: "That means you stay in control of what gets remembered, summarized, or left out completely for privacy.",
  },
  {
    id: "privacy-redaction",
    topic: "privacy and redaction",
    fact: "Sensitive details like phone numbers, account IDs, or private emails do not need to be sent to an AI model to classify or route a message.",
    takeaway: "Strip or mask personal info before the prompt leaves your server, especially in shared or regulated workflows.",
  },
  {
    id: "ask-human-first",
    topic: "ask a human first",
    fact: "AI is fastest when you already know what good looks like, which starts by thinking through the problem or asking someone experienced first.",
    takeaway: "Form your own rough answer before asking AI, and you will spot subtle mistakes right away.",
  },
  {
    id: "human-in-the-loop",
    topic: "human in the loop",
    fact: "Production AI systems rarely automate everything blindly; they let AI draft or tag items while routing low-confidence or high-stakes cases to a person.",
    takeaway: "A simple confidence check plus a human review queue turns a risky demo into a tool teams actually trust.",
  },
  {
    id: "semantic-embeddings",
    topic: "semantic search",
    fact: "Embeddings turn sentences into lists of numbers based on meaning, so searching for bike repair can still find articles about fixing a bicycle.",
    takeaway: "Combine keyword search with semantic search when users phrase questions differently from your exact labels.",
  },
  {
    id: "evals-testing",
    topic: "testing and evals",
    fact: "One great prompt test proves very little because AI replies shift on unusual phrasing, typos, or blank fields.",
    takeaway: "Save twenty or thirty messy real examples as a mini test set and re-run them every time you change your prompt or model.",
  },
  {
    id: "temperature",
    topic: "temperature and consistency",
    fact: "Temperature controls how adventurous an AI model is: low values stay steady and repeatable, while higher values pick more surprising words.",
    takeaway: "Use a low temperature for extraction and classification tasks, and raise it slightly only when you want creative brainstorms.",
  },
  {
    id: "voice-ai-pipeline",
    topic: "how voice AI streams",
    fact: "A real-time phone agent chains three live steps: speech-to-text, an AI language model, and text-to-speech, all streaming over a persistent connection.",
    takeaway: "Grouping streamed words into crisp phrases and handling interruptions cleanly makes the call feel natural instead of robotic.",
  },
];

export const PROJECT_STARTERS: ProjectStarter[] = [
  {
    id: "email-parsing",
    title: "automating email parsing",
    pitch:
      "A great pattern for automating email parsing is to let ordinary code fetch each message and strip signatures, then ask AI to extract strict JSON fields like order number, sender intent, and due date.",
    firstQuestion: "Where do those emails arrive right now, and what exact details do you want pulled out?",
  },
  {
    id: "meeting-notes",
    title: "summarizing meeting notes into action items",
    pitch:
      "For turning meeting notes into action items, use regular code to pull the transcript and push tasks to your tracker, and let AI extract only decisions, owners, and deadlines with a quick human check before sending.",
    firstQuestion: "What format are your meeting notes in today, and where should the final action items go?",
  },
  {
    id: "support-triage",
    title: "triaging customer support requests",
    pitch:
      "For support triage, have AI classify urgency and topic into a tiny fixed list of labels, while plain rules route urgent or billing issues straight to a real person instead of auto-replying.",
    firstQuestion: "What kind of requests come in most often, and how are you routing them today?",
  },
  {
    id: "receipt-extraction",
    title: "extracting receipt details into a spreadsheet",
    pitch:
      "To turn messy receipts into spreadsheet rows, let AI read vendor, date, tax, and total into strict JSON, then use ordinary code to verify the math and flag any mismatch for a quick human glance.",
    firstQuestion: "Are your receipts mostly emailed PDFs or phone photos, and what columns do you need in the sheet?",
  },
];

export function pickAiPointer(usedIds: Set<string>): AiPointer {
  if (usedIds.size >= AI_POINTERS.length) {
    usedIds.clear();
  }
  const available = AI_POINTERS.filter((item) => !usedIds.has(item.id));
  const pool = available.length > 0 ? available : AI_POINTERS;
  const index = Math.floor(Math.random() * pool.length);
  const picked = pool[index] ?? AI_POINTERS[0]!;
  usedIds.add(picked.id);
  return picked;
}

export function formatPointerSpoken(pointer: AiPointer, isFirst: boolean): string {
  const intro = isFirst ? "Did you know?" : "Here is another quick AI pointer:";
  return `${intro} ${pointer.fact} ${pointer.takeaway} Take your time, would you like another pointer, the latest AI news, or to map out an AI project?`;
}

export function pickProjectStarter(usedIds: Set<string>): ProjectStarter {
  if (usedIds.size >= PROJECT_STARTERS.length) {
    usedIds.clear();
  }
  if (!usedIds.has("email-parsing")) {
    const first = PROJECT_STARTERS[0]!;
    usedIds.add(first.id);
    return first;
  }
  const next = PROJECT_STARTERS.find((item) => !usedIds.has(item.id)) ?? PROJECT_STARTERS[0]!;
  usedIds.add(next.id);
  return next;
}

export function formatProjectStarterSpoken(starter: ProjectStarter): string {
  return `Let's take ${starter.title} as an example. ${starter.pitch} ${starter.firstQuestion}`;
}
