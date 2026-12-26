# Ask Gia: AI or Human?

A real-time voice AI phone hotline for kids. Callers talk to **Gia**, SwiftLearn’s friendly character, and play a short game: is this job for AI, for a human, or for both together?

- Owner: SwiftLearn LLC ([SwiftLearn.ai](https://swiftlearn.ai)), AI-literacy education for kids and families
- Hackathon: [Twilio Voice AI Hackathon](https://twilio.devpost.com/), Track 2 Voice-First NPC
- Phone: **+1 908 317 3744**
- License: [MIT](LICENSE)
- New work started after December 1, 2026

## What happens on a call

1. A child dials the Twilio number.
2. Twilio requests TwiML from `POST /voice`.
3. The TwiML returns `<Connect><ConversationRelay>` pointing at `wss://YOUR_HOST/ws`.
4. Twilio ConversationRelay handles speech-to-text, text-to-speech, turn-taking, and interruptions.
5. This server runs the Gia conversation, streams reply tokens back to Twilio, and stops speaking when the child barges in.

Gia’s first line says she is an AI. Answers stay short and spoken. The game keeps a light round count and a fun sign-off.

## Architecture

```text
Child's phone
    |
    |  PSTN
    v
Twilio number +1 908 317 3744
    |
    |  HTTPS POST /voice
    v
Ask Gia server  ---- TwiML: <Connect><ConversationRelay url="wss://HOST/ws">
    ^
    |  WSS JSON: setup / prompt / interrupt / dtmf
    |  WSS JSON: text tokens (streamed, last=true)
    v
Twilio ConversationRelay
    |  STT + TTS + barge-in
    v
Google Gemini (streaming)  or  local mock Gia when no API key is set
```

```mermaid
sequenceDiagram
    participant Kid
    participant Twilio
    participant Gia as Ask Gia server
    participant LLM as Gemini or mock
    Kid->>Twilio: Phone call
    Twilio->>Gia: POST /voice
    Gia-->>Twilio: ConversationRelay TwiML
    Twilio->>Gia: WSS setup
    Twilio->>Kid: Welcome greeting (Gia is an AI)
    Kid->>Twilio: Describes a job
    Twilio->>Gia: prompt
    Gia->>LLM: Stream conversation
    LLM-->>Gia: Tokens
    Gia-->>Twilio: text tokens
    Twilio->>Kid: Spoken reply
    Kid->>Twilio: Barges in
    Twilio->>Gia: interrupt
    Gia->>Gia: Stop the current reply
```

## Safety approach

This hotline is for children, so the default is caution:

- The welcome greeting tells callers Gia is an AI, not a person.
- Gia asks kids not to share names, addresses, phone numbers, or other private details.
- Local safety checks catch common private-info patterns and unsafe topics **before** the model is called.
- Unsafe talk is redirected to a trusted grown-up. Off-topic talk is steered back to the game.
- The server does not keep a child profile, transcript archive, or caller phone number in application storage.
- Gemini safety filters are set to block low-and-above harassment, hate, sexual, and dangerous content.
- Twilio signature checks protect `/voice` and `/ws` when `TWILIO_AUTH_TOKEN` is set.

Carriers, Twilio, and the model provider still process the live call audio and text. Families should treat this as a supervised demo.

## Local development

Needs Node.js 22 or newer.

```bash
npm install
npm test
npm start
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080). With no `GEMINI_API_KEY`, the server uses mock Gia, so you can test the ConversationRelay path without paid APIs.

In a second terminal:

```bash
npm run simulate
```

That script pretends to be Twilio, sends a birthday-card prompt, and prints Gia’s streamed reply.

To try a real phone call from your machine:

1. Copy `.env.example` to `.env` and fill in the values from your secret store. Do not commit `.env`.
2. Start the server: `npm start`
3. Expose it with a tunnel that supports WebSockets, for example `ngrok http 8080`
4. Set `PUBLIC_BASE_URL` to the tunnel’s `https://` origin and restart
5. Point the Twilio number webhook at `https://YOUR_TUNNEL/voice` (HTTP POST)
6. Call `+1 908 317 3744`

## Environment

| Name | Required | Purpose |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | Yes in production | Public `https://` origin, no trailing slash. Used to build the TwiML webhook and `wss://` URL. |
| `TWILIO_ACCOUNT_SID` | Yes for live Twilio | Account that owns the phone number |
| `TWILIO_AUTH_TOKEN` | Yes for live Twilio | Validates `X-Twilio-Signature` on the webhook and WebSocket handshake |
| `GEMINI_API_KEY` | Yes for live Gia | Google Gemini API key. If empty, mock Gia is used. |
| `GEMINI_MODEL` | No | Defaults to `gemini-helium` |
| `TTS_PROVIDER` | No | Defaults to `ElevenLabs` through Twilio ConversationRelay |
| `TTS_VOICE` | No | Defaults to Twilio’s `en-US` ElevenLabs voice with the v4 model |
| `PORT` | No | Defaults to `8080` |
| `REQUIRE_TWILIO_SIGNATURE` | No | `1` forces signature checks. If unset, checks turn on when an auth token is present. |

ElevenLabs is used as ConversationRelay’s TTS provider. You do not need a separate ElevenLabs API key unless you later move TTS off Twilio.

## Hosting

ConversationRelay needs a **long-lived WebSocket** for the whole call, plus a public HTTPS webhook. Host this Node process on a platform that keeps a server open and supports WSS, such as [Fly.io](https://fly.io) or [Render](https://render.com).

Grok Build app publishing serves request/response web apps. It does not document long-lived WebSocket upgrades, so it is the wrong host for the live phone path. Use Fly.io or Render for the public HTTPS + WSS URL that judges will call.

Deploy steps for Fly.io:

```bash
fly launch --no-deploy
fly secrets set PUBLIC_BASE_URL=https://YOUR_APP.fly.dev
fly secrets set TWILIO_ACCOUNT_SID=...
fly secrets set TWILIO_AUTH_TOKEN=...
fly secrets set GEMINI_API_KEY=...
fly deploy
```

Then set the Twilio voice webhook to `https://YOUR_APP.fly.dev/voice`.

The included `Dockerfile` runs `npm start` on port 8080.

## Twilio console

Use the existing SwiftLearn LLC number. Do not buy another number.

1. Accept ConversationRelay / Predictive and Generative AI terms if the console asks.
2. Open Phone Numbers → Manage → Active numbers → `+1 908 317 3744`.
3. Under Voice, set **A call comes in** to **Webhook**.
4. URL: `https://YOUR_PUBLIC_HOST/voice`
5. Method: **HTTP POST**
6. Save, then call the number.

`PUBLIC_BASE_URL` on the server must match that public host, because TwiML tells Twilio to open `wss://YOUR_PUBLIC_HOST/ws`.

## Tests

```bash
npm test
npm run typecheck
```

Tests cover safety filters, round and interrupt logic, TwiML, Twilio signatures, and a fake ConversationRelay WebSocket session. They do not need live Twilio or Gemini credentials.

## Demo video

Use [DEMO.md](DEMO.md). Show a live call in the first 10 to 15 seconds, and keep the video under 3 minutes.

## Project layout

```text
src/server.ts         HTTP webhook, landing page, WebSocket upgrade
src/twiml.ts          ConversationRelay TwiML
src/relay.ts          setup / prompt / interrupt / streaming tokens
src/conversation.ts   rounds, history, barge-in
src/safety.ts         kid-safety checks
src/llm.ts            Gemini streaming, with a local mock
src/prompt.ts         Gia persona and welcome line
public/index.html     Parent and judge landing page
tests/                Conversation and safety tests
```
