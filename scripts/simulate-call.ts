import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { WebSocket } from "ws";
import { loadLocalEnv } from "../src/load-env.js";

loadLocalEnv();

const base = process.env.PUBLIC_BASE_URL || "http://127.0.0.1:8080";
const wsUrl = base.replace(/^http/, "ws").replace(/\/$/, "") + "/ws";
const args = process.argv.slice(2);
const interactive = args.includes("--interactive") || args.includes("-i");
const customPrompts = args.filter((arg) => arg !== "--interactive" && arg !== "-i");

type RelayMessage = {
  type: string;
  token?: string;
  last?: boolean;
  handoffData?: string;
  language?: { voice?: string };
};

type TurnWaiter = {
  startMs: number;
  firstTokenMs: number | null;
  resolve: (ended: boolean) => void;
  reject: (err: Error) => void;
};

async function main(): Promise<void> {
  const socket = new WebSocket(wsUrl);
  let activeTurn: TurnWaiter | null = null;
  let endedByServer = false;

  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });

  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString()) as RelayMessage;
    if (message.type === "config") {
      output.write(`[voice -> ${message.language?.voice ?? "default"}]\n`);
    } else if (message.type === "text") {
      if (activeTurn && activeTurn.firstTokenMs === null && (message.token ?? "").length > 0) {
        activeTurn.firstTokenMs = Date.now() - activeTurn.startMs;
      }
      output.write(message.token ?? "");
      if (message.last) {
        const totalMs = activeTurn ? Date.now() - activeTurn.startMs : 0;
        const firstMs = activeTurn?.firstTokenMs ?? totalMs;
        output.write(`\n  [first-token: ${firstMs}ms | total: ${totalMs}ms]\n`);
        const waiter = activeTurn;
        activeTurn = null;
        waiter?.resolve(endedByServer);
      }
    } else if (message.type === "end") {
      endedByServer = true;
      output.write(`  [call ended: ${message.handoffData ?? "{}"}]\n`);
      if (activeTurn) {
        const waiter = activeTurn;
        activeTurn = null;
        waiter.resolve(true);
      }
    }
  });

  socket.on("close", () => {
    if (activeTurn) {
      const waiter = activeTurn;
      activeTurn = null;
      waiter.resolve(true);
    }
  });

  socket.on("error", (error) => {
    console.error(`socket error: ${error.message}`);
    process.exitCode = 1;
    if (activeTurn) {
      const waiter = activeTurn;
      activeTurn = null;
      waiter.reject(error);
    }
  });

  console.log(`Connected to ${wsUrl}`);
  socket.send(JSON.stringify({ type: "setup", callSid: "CA_LOCAL_SIM", from: "+15555550100" }));

  const waitForReply = (): Promise<boolean> =>
    new Promise<boolean>((resolve, reject) => {
      activeTurn = { startMs: Date.now(), firstTokenMs: null, resolve, reject };
    });

  const sendPrompt = async (text: string): Promise<boolean> => {
    output.write(`\nYou: ${text}\nGia: `);
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: text, last: true }));
    return waitForReply();
  };

  const sendDtmf = async (digit: string): Promise<boolean> => {
    output.write(`\n[DTMF ${digit}]\nGia: `);
    socket.send(JSON.stringify({ type: "dtmf", digit }));
    return waitForReply();
  };

  if (interactive) {
    console.log("Interactive mode. Type a message, or use /dtmf 0,1,2,3,*,#, /interrupt, /quit.\n");
    const rl = createInterface({ input, output });
    try {
      while (!endedByServer && socket.readyState === socket.OPEN) {
        const line = (await rl.question("> ")).trim();
        if (!line) {
          continue;
        }
        if (line === "/quit" || line === "/exit") {
          break;
        }
        if (line === "/interrupt") {
          socket.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "" }));
          console.log("  [sent interrupt]");
          continue;
        }
        if (/^\/dtmf [0123*#]$/.test(line)) {
          const digit = line.slice(-1);
          const done = await sendDtmf(digit);
          if (done) {
            break;
          }
          continue;
        }
        const done = await sendPrompt(line);
        if (done) {
          break;
        }
      }
    } finally {
      rl.close();
    }
  } else {
    const script =
      customPrompts.length > 0
        ? customPrompts
        : [
            "start a drill",
            "why would my bank ask for a texted code",
            "that is a scam",
            "defense tip",
            "someone just called me asking for gift cards to pay a utility bill, was that a scam",
            "goodbye",
          ];
    for (const prompt of script) {
      if (endedByServer || socket.readyState !== socket.OPEN) {
        break;
      }
      await sendPrompt(prompt);
    }
  }

  if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
    socket.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
