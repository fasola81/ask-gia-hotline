# Ask Gia: AI or Human?

A real-time educational voice AI hotline for kids, families, educators, and adults. Callers talk to **Gia**, SwiftLearn.ai’s AI guide, to learn about **SwiftLearn.ai**, explore the **Ask a Human First** rule, hear live stories from [`swiftlearn.ai/ai-news`](https://swiftlearn.ai/ai-news), and play the interactive **AI or Human?** task challenge.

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

Gia’s first line says she is an AI and asks callers to skip private info. Callers can ask or use the keypad: **`4`** live AI news (grounded in `https://swiftlearn.ai/api/ai-news`, with source-cited follow-ups), **`5`** about SwiftLearn.ai (49 free courses & Springfield NJ classes), **`6`** the **Ask a Human First** responsible AI rule, **`0`** AI or Human task challenge (**`1`** AI, **`2`** Human, **`3`** Both), and **`9`** wrap-up with rank & breakdown. Replies stay concise and educational (2–3 spoken sentences), with ~8-second silence nudges, true barge-in memory, and a gentle 6-minute call guard.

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

Needs Node.js 22 or newer. Clone this repo, then:

```bash
git clone https://github.com/fasola81/ask-gia-hotline.git
cd ask-gia-hotline
npm install
cp .env.example .env
```

`.env.example` lists every environment variable. Leave `GEMINI_API_KEY` empty for mock mode. Do not commit `.env`.

### Tests

```bash
npm test
npm run typecheck
```

Tests cover safety filters, conversation flow, TwiML, Twilio signatures, and a fake ConversationRelay WebSocket session. They do not need live Twilio or Gemini credentials.

### Mock mode

With no `GEMINI_API_KEY` in `.env`, the server uses mock Gia and does not call Gemini.

```bash
npm start
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080). In a second terminal:

```bash
npm run simulate
```

That script pretends to be Twilio, sends a birthday-card prompt, and prints Gia’s streamed reply. `npm run dev` restarts the server on file changes.

To use live Gemini locally, put your key in `.env` as `GEMINI_API_KEY` and restart.

### Tunnel a local server to Twilio

Twilio needs a public HTTPS webhook and a `wss://` WebSocket. A tunnel such as ngrok can expose the local server:

1. Keep `.env` filled in. For a real call, set `TWILIO_AUTH_TOKEN` so signature checks run, and set `GEMINI_API_KEY` if you want live Gia.
2. Start the server: `npm start`
3. In another terminal, start a tunnel that supports WebSockets:

```bash
ngrok http 8080
```

4. Copy the tunnel’s `https://` origin into `.env` as `PUBLIC_BASE_URL`, with no trailing slash, and restart `npm start`.
5. In the Twilio Console, set the `+1 908 317 3744` voice webhook to `https://YOUR_TUNNEL/voice` with HTTP POST. This README does not change the live number for you.
6. Call `+1 908 317 3744`.

`PUBLIC_BASE_URL` must match the tunnel host. The TwiML response tells Twilio to open `wss://YOUR_TUNNEL/ws`.

## Environment

| Name | Required | Purpose |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | Yes in production | Public `https://` origin, no trailing slash. Used to build the TwiML webhook and `wss://` URL. |
| `TWILIO_ACCOUNT_SID` | Yes for live Twilio | Account that owns the phone number |
| `TWILIO_AUTH_TOKEN` | Yes for live Twilio | Validates `X-Twilio-Signature` on the webhook and WebSocket handshake |
| `GEMINI_API_KEY` | Yes for live Gia | Google Gemini API key. If empty, mock Gia is used. |
| `GOOGLE_API_KEY` | No | Alias used only when `GEMINI_API_KEY` is empty. |
| `GEMINI_MODEL` | No | Defaults to `gemini-3.5-flash-lite` |
| `TTS_PROVIDER` | No | Defaults to `ElevenLabs` through Twilio ConversationRelay |
| `TTS_VOICE` | No | Defaults to ElevenLabs Jessica (`cgSgspJ2msm6clMCkdW9-v4`) on the v4 model |
| `PORT` | No | Defaults to `8080`. Cloud Run sets this automatically. |
| `REQUIRE_TWILIO_SIGNATURE` | No | `1` forces signature checks. If unset, checks turn on when an auth token is present. |
| `GCP_PROJECT_ID` | Deploy only | Google Cloud project for `npm run deploy` |
| `GCP_REGION` | Deploy only | Cloud Run region. Defaults to `us-central1`. |
| `CLOUD_RUN_SERVICE` | Deploy only | Cloud Run service name. Defaults to `ask-gia`. |
| `GCP_SERVICE_ACCOUNT_KEY` | Deploy only | Optional service-account JSON for `npm run deploy`. |

ElevenLabs is used as ConversationRelay’s TTS provider. You do not need a separate ElevenLabs API key unless you later move TTS off Twilio.

## Hosting on Google Cloud Run

ConversationRelay needs a public HTTPS webhook and a WebSocket that stays open for the whole call. Cloud Run supports WebSockets when HTTP/2 end-to-end is off. A Cloud Run request, including a WebSocket, can last up to 60 minutes.

This deploy uses:

- request timeout `3600` seconds, so a full call is not cut off at the 5-minute default
- session affinity, so a reconnect is more likely to reach the same instance
- `min-instances=1`, so judges do not hit a cold start
- `1` vCPU and `512Mi` memory, the smallest Cloud Run size that can serve more than one call at a time
- CPU always allocated, so the warm instance can answer immediately
- HTTP/2 end-to-end disabled, which WebSockets require
- Twilio and Gemini secrets from Secret Manager, mounted as environment variables

Call state lives in memory on the instance that holds the WebSocket. `max-instances=2` is enough for a hackathon demo. A reconnect that lands on a different instance starts a fresh Gia session.

The included `Dockerfile` builds the TypeScript server and runs `node dist/server.js` on port `8080`. Cloud Run sets `PORT`.

### One-command deploy

Install the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install), then:

```bash
export GCP_PROJECT_ID=YOUR_PROJECT_ID
export TWILIO_ACCOUNT_SID=...
export TWILIO_AUTH_TOKEN=...
export GEMINI_API_KEY=...
# Optional if gcloud is already logged in:
# export GCP_SERVICE_ACCOUNT_KEY='{"type":"service_account",...}'
npm run deploy
```

`scripts/deploy-cloud-run.sh` enables the needed APIs, stores the runtime secrets in Secret Manager, deploys the service, sets `PUBLIC_BASE_URL` to the Cloud Run URL, and checks that `POST /voice` returns ConversationRelay TwiML with the matching `wss://` URL.

Optional overrides: `GCP_REGION` (default `us-central1`) and `CLOUD_RUN_SERVICE` (default `ask-gia`).

### Owner setup if you deploy by hand

1. Create a Google Cloud project and turn on billing. Cloud Run, Cloud Build, Artifact Registry, and Secret Manager all require a billing account. `min-instances=1` with CPU always allocated bills for one warm instance even when nobody is calling.
2. Enable APIs:

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  iam.googleapis.com
```

3. Create a service account for deploys and grant:
   - `roles/run.admin`
   - `roles/iam.serviceAccountUser`
   - `roles/cloudbuild.builds.editor`
   - `roles/artifactregistry.writer`
   - `roles/secretmanager.admin`
   - `roles/storage.admin`
   - `roles/serviceusage.serviceUsageConsumer`
4. Put `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `GEMINI_API_KEY` in Secret Manager, or export them before `npm run deploy`.
5. Run `npm run deploy`.
6. Point the Twilio number at the printed `https://HOST/voice` webhook. Do not buy another number.

After deploy, the webhook URL is `https://HOST/voice` and ConversationRelay connects to `wss://HOST/ws`.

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
src/load-env.ts       Loads .env for local npm start and simulate
src/twiml.ts          ConversationRelay TwiML
src/relay.ts          setup / prompt / interrupt / streaming tokens
src/conversation.ts   rounds, history, barge-in
src/safety.ts         kid-safety checks
src/llm.ts            Gemini streaming, with a local mock
src/news.ts           Live SwiftLearn.ai /api/ai-news feed cache & fallback
src/cases.ts          24-case all-ages task bank and surprise-me matcher
src/prompt.ts         Gia persona, SwiftLearn knowledge, ranks, nudges, and welcome line
public/index.html     Parent and judge landing page
scripts/deploy-cloud-run.sh  One-command Cloud Run deploy
tests/                Conversation and safety tests
```
