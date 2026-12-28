import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { loadLocalEnv } from "./load-env.js";
import { httpsUrl, loadConfig, websocketUrl } from "./config.js";

loadLocalEnv();
import { createLlm } from "./llm.js";
import { createNewsProvider } from "./news.js";
import { attachRelay, getSessionCount } from "./relay.js";
import { headerValue, validateTwilioSignature } from "./signature.js";
import { buildErrorTwiml, buildHangupTwiml, buildVoiceTwiml } from "./twiml.js";

const config = loadConfig();
const llm = createLlm(config.geminiApiKey, config.geminiModel);
const news = createNewsProvider();
void news.getStories().catch(() => {});
const publicDir = fileURLToPath(new URL("../public", import.meta.url));

const server = createServer((req, res) => {
  void handleHttp(req, res).catch((error: unknown) => {
    console.error("http handler failed", error instanceof Error ? error.message : "unknown");
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    }
    res.end("server error");
  });
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname !== "/ws") {
    socket.destroy();
    return;
  }
  if (!authorizeWebsocket(req)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    attachRelay(ws, llm, {
      news,
      coachVoice: config.ttsVoice,
      ttsProvider: config.ttsProvider,
    });
  });
});

server.listen(config.port, "0.0.0.0", () => {
  const mode = config.geminiApiKey ? `gemini:${config.geminiModel}` : "mock-gia";
  console.log(`Ask Gia listening on ${config.port} (${mode})`);
  console.log(`Voice webhook: ${httpsUrl(config.publicBaseUrl, "/voice")}`);
  console.log(`ConversationRelay: ${websocketUrl(config.publicBaseUrl)}`);
});

async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method === "GET" && url.pathname === "/health") {
    json(res, 200, {
      ok: true,
      llm: config.geminiApiKey ? "gemini" : "mock",
      sessions: getSessionCount(),
    });
    return;
  }

  if ((req.method === "GET" || req.method === "POST") && url.pathname === "/voice") {
    const params = req.method === "POST" ? await readForm(req) : {};
    if (!authorizeHttp(req, httpsUrl(config.publicBaseUrl, "/voice"), params)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("forbidden");
      return;
    }
    xml(res, 200, config.publicBaseUrl ? buildVoiceTwiml(config) : buildErrorTwiml());
    return;
  }

  if (req.method === "POST" && url.pathname === "/voice/complete") {
    const params = await readForm(req);
    if (!authorizeHttp(req, httpsUrl(config.publicBaseUrl, "/voice/complete"), params)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("forbidden");
      return;
    }
    xml(res, 200, buildHangupTwiml());
    return;
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    await servePublic(res, "index.html");
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/") && !url.pathname.includes("..")) {
    await servePublic(res, url.pathname.slice(1));
    return;
  }

  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found");
}

function authorizeHttp(req: IncomingMessage, signedUrl: string, params: Record<string, string>): boolean {
  if (!config.requireTwilioSignature) {
    return true;
  }
  return validateTwilioSignature({
    authToken: config.twilioAuthToken,
    signature: headerValue(req.headers["x-twilio-signature"]),
    url: signedUrl,
    params,
  });
}

function authorizeWebsocket(req: IncomingMessage): boolean {
  if (!config.requireTwilioSignature) {
    return true;
  }
  return validateTwilioSignature({
    authToken: config.twilioAuthToken,
    signature: headerValue(req.headers["x-twilio-signature"]),
    url: websocketUrl(config.publicBaseUrl),
    params: {},
  });
}

async function readForm(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const body = Buffer.concat(chunks).toString("utf8");
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(body)) {
    params[key] = value;
  }
  return params;
}

async function servePublic(res: ServerResponse, relativePath: string): Promise<void> {
  try {
    const file = await readFile(join(publicDir, relativePath));
    res.writeHead(200, { "content-type": contentType(relativePath) });
    res.end(file);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  }
}

function xml(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/xml; charset=utf-8" });
  res.end(body);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function contentType(path: string): string {
  switch (extname(path)) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    default:
      return "application/octet-stream";
  }
}
