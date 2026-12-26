import type { WebSocket } from "ws";
import {
  applyInterrupt,
  createSession,
  planTurn,
  rememberAssistant,
  rememberUser,
  withRoundCheer,
  type SessionState,
} from "./conversation.js";
import type { LlmClient } from "./llm.js";
import { signOff } from "./prompt.js";

type RelaySocket = WebSocket & { callSid?: string };

const sessions = new Map<string, SessionState>();
const aborters = new Map<string, AbortController>();

export function getSessionCount(): number {
  return sessions.size;
}

export function attachRelay(socket: RelaySocket, llm: LlmClient): void {
  socket.on("message", (raw) => {
    void handleMessage(socket, llm, raw.toString()).catch((error: unknown) => {
      logSafe("relay message failed", error);
      speak(socket, "Oops, my wires tangled. Try that job one more time.", true);
    });
  });

  socket.on("close", () => {
    if (socket.callSid) {
      abortTurn(socket.callSid);
      sessions.delete(socket.callSid);
      aborters.delete(socket.callSid);
    }
  });
}

async function handleMessage(socket: RelaySocket, llm: LlmClient, raw: string): Promise<void> {
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }

  const type = String(message.type ?? "");
  if (type === "setup") {
    const callSid = String(message.callSid ?? "");
    if (!callSid) {
      return;
    }
    socket.callSid = callSid;
    if (message.connectionType === "reconnect" && sessions.has(callSid)) {
      return;
    }
    sessions.set(callSid, createSession(callSid));
    return;
  }

  const callSid = socket.callSid;
  if (!callSid) {
    return;
  }
  const session = sessions.get(callSid);
  if (!session) {
    return;
  }

  if (type === "interrupt") {
    abortTurn(callSid);
    applyInterrupt(session, String(message.utteranceUntilInterrupt ?? ""));
    return;
  }

  if (type === "dtmf") {
    const digit = String(message.digit ?? "");
    if (digit === "9") {
      abortTurn(callSid);
      speak(socket, signOff(session.rounds), true);
      endSession(socket, "caller-dtmf-goodbye");
    } else if (digit === "1") {
      abortTurn(callSid);
      speak(
        socket,
        "Tell me a job, like writing a birthday card, sorting photos, or checking if a friend is sad.",
        true,
      );
    }
    return;
  }

  if (type === "prompt") {
    const last = message.last !== false;
    if (!last) {
      return;
    }
    const voicePrompt = String(message.voicePrompt ?? "");
    await handlePrompt(socket, llm, session, voicePrompt);
    return;
  }

  if (type === "error") {
    logSafe("conversationrelay error", message.description);
  }
}

async function handlePrompt(
  socket: RelaySocket,
  llm: LlmClient,
  session: SessionState,
  voicePrompt: string,
): Promise<void> {
  abortTurn(session.callSid);
  const plan = planTurn(session, voicePrompt);

  if (plan.type === "speak") {
    rememberUser(session, voicePrompt);
    const spoken = rememberAssistant(session, plan.text, plan.countsAsRound);
    speak(socket, spoken, true);
    if (plan.endCall) {
      endSession(socket, "caller-goodbye");
    }
    return;
  }

  rememberUser(session, plan.userText);
  const controller = new AbortController();
  aborters.set(session.callSid, controller);
  session.speaking = true;

  let assembled = "";
  try {
    for await (const chunk of llm.streamReply(session.history, controller.signal)) {
      if (controller.signal.aborted) {
        break;
      }
      assembled += chunk;
      sendText(socket, chunk, false);
    }
  } catch (error) {
    if (!isAbort(error)) {
      logSafe("llm stream failed", error);
      assembled = "Hmm, my thinking cap slipped. Tell me the job one more time.";
      sendText(socket, assembled, false);
    }
  }

  if (controller.signal.aborted) {
    session.speaking = false;
    return;
  }

  const cheered = withRoundCheer(session, assembled, true);
  if (cheered !== assembled && cheered.startsWith(assembled)) {
    sendText(socket, cheered.slice(assembled.length), false);
  }
  const spoken = rememberAssistant(session, cheered, true);
  if (!assembled) {
    speak(socket, spoken, true);
  } else {
    sendText(socket, "", true);
  }
  session.speaking = false;
}

function speak(socket: RelaySocket, text: string, last: boolean): void {
  sendText(socket, text, last);
}

function sendText(socket: RelaySocket, token: string, last: boolean): void {
  if (socket.readyState !== socket.OPEN) {
    return;
  }
  socket.send(
    JSON.stringify({
      type: "text",
      token,
      last,
      interruptible: true,
    }),
  );
}

function endSession(socket: RelaySocket, reason: string): void {
  if (socket.readyState !== socket.OPEN) {
    return;
  }
  socket.send(
    JSON.stringify({
      type: "end",
      handoffData: JSON.stringify({ reason }),
    }),
  );
}

function abortTurn(callSid: string): void {
  const controller = aborters.get(callSid);
  if (controller) {
    controller.abort();
    aborters.delete(callSid);
  }
}

function isAbort(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "name" in error && error.name === "AbortError");
}

function logSafe(label: string, detail: unknown): void {
  const message = detail instanceof Error ? detail.message : String(detail ?? "");
  console.error(`${label}: ${message}`);
}
