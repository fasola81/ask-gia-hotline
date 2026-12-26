import { WebSocket } from "ws";
import { loadLocalEnv } from "../src/load-env.js";

loadLocalEnv();

const base = process.env.PUBLIC_BASE_URL || "http://127.0.0.1:8080";
const wsUrl = base.replace(/^http/, "ws").replace(/\/$/, "") + "/ws";

const socket = new WebSocket(wsUrl);

socket.on("open", () => {
  console.log(`connected ${wsUrl}`);
  socket.send(JSON.stringify({ type: "setup", callSid: "CA_LOCAL_SIM", from: "+15555550100" }));
  socket.send(
    JSON.stringify({
      type: "prompt",
      voicePrompt: "writing a birthday card for grandma",
      last: true,
    }),
  );
});

socket.on("message", (raw) => {
  const message = JSON.parse(raw.toString()) as { type: string; token?: string; last?: boolean };
  if (message.type === "text") {
    process.stdout.write(message.token ?? "");
    if (message.last) {
      process.stdout.write("\n");
      socket.close();
    }
  }
});

socket.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
