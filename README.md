# Ask Gia: AI Voice Guide

[![test](https://github.com/fasola81/ask-gia-hotline/actions/workflows/test.yml/badge.svg)](https://github.com/fasola81/ask-gia-hotline/actions/workflows/test.yml)

A real-time educational voice AI hotline for builders, families, educators, and curious learners of all ages. Callers talk to **Gia**, SwiftLearn.ai’s AI guide, to hear live stories from [`swiftlearn.ai/ai-news`](https://swiftlearn.ai/ai-news), pick up quick **Did You Know?** pointers about what AI actually is, and map out real AI projects step by step — like automating email parsing. Learning about **SwiftLearn.ai** is available anytime as the last optional topic.

- Owner: SwiftLearn LLC ([SwiftLearn.ai](https://swiftlearn.ai)), AI-literacy education for kids, families, and adults
- Hackathon: [Twilio Voice AI Hackathon](https://twilio.devpost.com/), Track 2 Voice-First NPC
- Phone: **+1 908 317 3744**
- Live Landing Page: [https://ask-gia-jrijyanunq-uc.a.run.app](https://ask-gia-jrijyanunq-uc.a.run.app)
- License: [MIT](LICENSE)
- New work started after December 1, 2026

## What happens on a call

1. A caller dials **+1 908 317 3744**.
2. Twilio requests TwiML from `POST /voice`.
3. The server returns `<Pause length="1"/>` (so PSTN audio finishes cutting through without clipping) followed by `<Connect><ConversationRelay>` with `backgroundnoisereduction="true"` pointing at `wss://YOUR_HOST/ws`.
4. On WebSocket `setup`, the server proactively warms the live news cache and waits `700ms` before streaming Gia’s sentence-chunked welcome greeting (disclosing upfront that she is an AI, not a person, with a brief privacy reminder).
5. Twilio ConversationRelay handles Deepgram speech-to-text, tuned ElevenLabs `flash_v2_5` text-to-speech, DTMF keypad input, turn-taking, and barge-in.
6. This server runs local pre-LLM safety checks, routes live news / Did You Know pointers / project starters, or streams sentence-buffered Google Gemini replies back to Twilio, stopping immediately when the caller interrupts.

Callers can speak naturally or use the keypad: **`1`** live AI news from the past 14 days of `https://swiftlearn.ai/api/ai-news` (with topic search and source-cited follow-ups), **`2`** quick **Did You Know?** AI pointers (16 non-repeating concepts with follow-up examples), **`3`** AI project planning (e.g., automating email parsing, meeting notes, support triage, receipts), **`4`** optional info about SwiftLearn.ai (49 free courses & Springfield, NJ classes), **`0`** help, and **`9`** wrap-up with a recap of what you covered. Replies stay concise and educational (2–3 spoken sentences) with unhurried caller pacing (~20-second silence wait and at most one calm check-in), true barge-in memory (`utteranceUntilInterrupt`), `A-I` wire-boundary TTS pronunciation normalization, Gemini timeout/role normalization with a stale-turn sequence guard, and a gentle 6-minute call guard.

## Architecture

```text
Caller's phone
    |
    |  PSTN
    v
Twilio number +1 908 317 3744
    |
    |  HTTPS POST /voice  (X-Twilio-Signature validated)
    v
Cloud Run: Ask Gia server  ---- TwiML: <Pause length="1"/><Connect><ConversationRelay url="wss://HOST/ws">
    ^
    |  WSS JSON: setup / prompt / interrupt / dtmf
    |  WSS JSON: text tokens (sentence-buffered, formatForTts -> "A-I", last=true)
    v
Twilio ConversationRelay
    |  Deepgram STT (noise reduction) + ElevenLabs Jessica (flash_v2_5-0.95_0.75_0.75) + DTMF + barge-in
    v
Local safety filter -> 14-day stale-while-revalidate news cache / AI pointers / Google Gemini (gemini-3.5-flash-lite)
                                              ^
                                              |  HTTPS GET (15-min TTL, background refresh, 4s timeout)
                                              +---- https://swiftlearn.ai/api/ai-news
```

```mermaid
sequenceDiagram
    participant Caller
    participant Twilio
    participant Gia as Ask Gia server (Cloud Run)
    participant News as swiftlearn.ai/api/ai-news
    participant LLM as Gemini (or mock)
    Caller->>Twilio: Dials +1 908 317 3744
    Twilio->>Gia: POST /voice (signed)
    Gia-->>Twilio: Pause 1s + ConversationRelay TwiML
    Twilio->>Gia: WSS setup
    Note over Gia: Warm news cache + 700ms settle
    Gia-->>Twilio: Sentence-chunked welcome greeting (Gia is an AI)
    Caller->>Twilio: Speech or DTMF (1/2/3/4/0/9)
    Twilio->>Gia: prompt / dtmf
    Gia->>Gia: Local PII & safety check (never stored)
    alt Live AI news request
        Gia->>News: Read stale-while-revalidate 14-day cache
        News-->>Gia: Story metadata & source URL
    else Did You Know pointer / project intro
        Gia-->>Twilio: Sentence-chunked pointer or starter
    else Follow-up / project coaching
        Gia->>LLM: Stream normalized history + mode prompt
        LLM-->>Gia: Tokens buffered into natural phrases
    end
    Gia-->>Twilio: formatForTts() phrase chunks ("A-I")
    Twilio->>Caller: Smooth spoken reply
    Caller->>Twilio: Barges in
    Twilio->>Gia: interrupt (utteranceUntilInterrupt)
    Gia->>Gia: Abort stream & save spoken prefix
```

## Voice Engineering & Architecture Notes

Real PSTN phone testing revealed several edge cases that shaped the production pipeline:

1. **Zero-clipping opening greeting:** Sending the welcome line via TwiML `welcomeGreeting` clipped on cellular cut-through and raced ElevenLabs startup. Moving to `<Pause length="1"/>`, `backgroundnoisereduction="true"`, and a post-`setup` `700ms` WebSocket settle eliminated opening clipping and static.
2. **Smooth first-call ElevenLabs audio (no micro-chunk starvation):** Streaming tiny raw LLM fragments caused choppy prosody on cold first calls. Adding a `createSpeechChunker()` phrase/sentence buffer, splitting deterministic replies with `splitIntoSpokenChunks()`, and tuning ElevenLabs Jessica to `flash_v2_5-0.95_0.75_0.75` (calm speed `0.95`, stability `0.75`, similarity `0.75`) keeps audio steady from the very first sentence.
3. **Stale-while-revalidate live news cache:** `src/news.ts` warms `https://swiftlearn.ai/api/ai-news` on server boot and call `setup`, serving cached stories immediately (0ms) even after TTL expiry while refreshing asynchronously in the background.
4. **Reliable short caller answers & `"A-I"` pronunciation:** Disabling `echoPromptFiltering` with `interruptSensitivity="low"` stops short caller words from being dropped. A wire-boundary `formatForTts()` transform converts `AI`, `A I`, `A.I.`, and `swiftlearn.ai` to `A-I` / `SwiftLearn dot A-I` right before sending tokens to Twilio.
5. **Defense-in-depth safety & race guards:** Local PII, distress, and prompt-injection checks run before Gemini is ever called (`storeInHistory: false`). Outgoing LLM calls enforce normalized alternating roles, a 10-second watchdog timeout, and a per-session `turnSeq` guard so late chunks from superseded turns never talk over a newer reply.

## Safety approach

Ask Gia is designed for all ages and built to be safe for kids and families:

- The welcome greeting tells callers upfront that Gia is an AI, not a person.
- Gia asks callers not to share names, addresses, phone numbers, schools, or other private details.
- Local safety checks catch common private-info patterns, unsafe topics, and prompt-injection attempts **before** the model is called, and never save them in conversation history.
- Unsafe or distress talk is warmly redirected to a trusted grown-up or safe resource; off-topic talk is gently steered back to responsible AI and learning.
- The server does not keep caller profiles, transcript archives, or phone numbers in application storage.
- Gemini safety filters block low-and-above harassment, hate, sexual, and dangerous content.
- Twilio signature checks protect `/voice`, `/voice/complete`, and `/ws` when `TWILIO_AUTH_TOKEN` is set.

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

Runs unit and integration tests across 7 test files covering safety filters, phrase/sentence TTS chunking, conversation routing, AI pointers, project coaching, stale-while-revalidate 14-day AI news caching, TwiML, Twilio signatures, and a simulated ConversationRelay WebSocket session. They do not need live Twilio or Gemini credentials.

### Mock mode

With no `GEMINI_API_KEY` in `.env`, the server uses mock Gia and does not call Gemini.

```bash
npm start
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080). In a second terminal:

```bash
npm run simulate
```

That script pretends to be Twilio, runs through AI news, a Did You Know pointer, an email-parsing project plan, and SwiftLearn info, and prints Gia’s streamed replies. `npm run dev` restarts the server on file changes.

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
| `TTS_VOICE` | No | Defaults to ElevenLabs Jessica (`cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.75_0.75`) |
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
- `--no-invoker-iam-check` so Twilio webhooks can invoke Cloud Run cleanly even under Google Workspace org policies that block `allUsers`, while app-level `X-Twilio-Signature` validation protects `/voice`, `/voice/complete`, and `/ws`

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
6. *(Optional, recommended for judging resilience)* Set **Primary Handler Fails** to a Twilio TwiML Bin containing:
   `<Response><Say voice="Polly.Joanna">Sorry, Gia needs a short break. Please call back in a little while.</Say><Hangup/></Response>`
7. *(Optional, recommended)* Add an **Emergency Address** on `+1 908 317 3744` in the Twilio Console to avoid the $75 E911 fee.
8. Save, then call the number.

`PUBLIC_BASE_URL` on the server must match that public host, because TwiML tells Twilio to open `wss://YOUR_PUBLIC_HOST/ws`.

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
src/news.ts           Live SwiftLearn.ai /api/ai-news stale-while-revalidate cache
src/pointers.ts       16 "Did You Know?" AI pointers & project starters (email parsing first)
src/prompt.ts         Gia persona, topic modes, nudges, and welcome line
public/index.html     Parent and judge landing page
scripts/deploy-cloud-run.sh  One-command Cloud Run deploy
tests/                Conversation and safety tests
```
