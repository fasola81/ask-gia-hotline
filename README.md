# Ask Gia: Spot the Scam

[![test](https://github.com/fasola81/ask-gia-hotline/actions/workflows/test.yml/badge.svg)](https://github.com/fasola81/ask-gia-hotline/actions/workflows/test.yml)

A real-time **AI voice-scam and deepfake defense sparring NPC** over a real phone call. Callers dial **+1 908 317 3744** to test their instincts against 6 clearly labeled, fictional phone-scam scenarios — interrupting red flags live, pressing **`1`** (or saying *"scam"*) to snap Gia out of character into **Coach Gia** debrief mode — plus 14-day live AI news from [`swiftlearn.ai/ai-news`](https://swiftlearn.ai/ai-news) and 10 practical scam-defense tips.

- Owner: SwiftLearn LLC ([SwiftLearn.ai](https://swiftlearn.ai)), AI-literacy education for families, seniors, teams, and kids
- Hackathon: [Twilio Voice AI Hackathon](https://twilio.devpost.com/), Track 2 — **The Voice-First NPC**
- Phone: **+1 908 317 3744**
- Live Landing Page: [https://ask-gia-jrijyanunq-uc.a.run.app](https://ask-gia-jrijyanunq-uc.a.run.app)
- License: [MIT](LICENSE)
- New work started after December 1, 2026

## What happens on a call

1. A caller dials **+1 908 317 3744**.
2. Twilio requests TwiML from `POST /voice` and receives `<Pause length="1"/>` plus `<Connect><ConversationRelay>` with `backgroundnoisereduction="true"` pointing at `wss://YOUR_HOST/ws`.
3. On WebSocket `setup`, the server proactively warms the 14-day news cache and waits `4s` (5s total including the 1s TwiML pause) before streaming Gia’s sentence-chunked welcome greeting (disclosing upfront that she is an AI safety trainer, not a person, with a brief privacy reminder).
4. **Press `1` or say *"start a drill"*** to enter one of 6 fictional Spot the Scam scenarios. Twilio ConversationRelay switches **voices mid-call over the live WebSocket** (`type: "config"`) from Coach Gia (**Jessica**) to a distinct actor voice (**Mark**, **Sarah**, or **Brian**) playing the fictional caller — Fake Bank Fraud Alert, AI Voice-Clone Family Emergency, Fake IT Helpdesk, Parcel Customs Fee, AI-Cloned Boss Invoice, or Utility Shutoff. You can also ask by topic, e.g. *"try the voice clone scam"*.
5. **During a live drill:** push back by voice or interrupt mid-sentence (`utteranceUntilInterrupt` memory keeps the actor reacting naturally). Press **`1`** (or say *"that's a scam"* / *"flag it"*) to snap back instantly to **Coach Gia’s voice** for the debrief (2 red flags + defense habit). Press **`2`** for a Coach Gia hint, or **`3`** for the next scenario. **If you stay silent for ~8 seconds after a scenario finishes**, Coach Gia automatically jumps back in to explain what just happened — and also auto-debriefs after 3 sparring turns.
6. **From the lobby:** press **`2`** for 10 practical phone-scam defense tips, **`3`** to **Check a Call** (describe a real call you are unsure about — e.g. someone asking for gift cards — and Coach Gia evaluates whether it sounds like a scam), **`8`** for live AI news from the past 14 days of `https://swiftlearn.ai/api/ai-news` (with topic search and source-cited follow-ups), **`9`** for optional info about SwiftLearn.ai, **`0`** for help, and **`*`** (or *"goodbye"*) for a recap of drills flagged, scam checks, news stories, and tips.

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
Local safety & PII filter -> Spot the Scam state machine (roleplay <-> Coach Gia debrief)
                          -> 14-day stale-while-revalidate news cache / defense tips
                          -> Google Gemini (gemini-3.5-flash-lite streaming)
                                              ^
                                              |  HTTPS GET (15-min TTL, background refresh, 4s timeout)
                                              +---- https://swiftlearn.ai/api/ai-news
```

```mermaid
sequenceDiagram
    participant Caller
    participant Twilio
    participant Gia as Ask Gia server (Cloud Run)
    participant LLM as Gemini (or mock)
    Caller->>Twilio: Dials +1 908 317 3744
    Twilio->>Gia: POST /voice (signed)
    Gia-->>Twilio: Pause 1s + ConversationRelay TwiML
    Twilio->>Gia: WSS setup
    Note over Gia: Warm news cache + 4s settle (5s total)
    Gia-->>Twilio: Sentence-chunked welcome greeting
    Caller->>Twilio: DTMF 1 or "start a drill"
    Gia-->>Twilio: Fictional scammer opening line
    Caller->>Twilio: Pushes back / interrupts mid-sentence
    Twilio->>Gia: interrupt + prompt
    Gia->>LLM: In-character sparring prompt + barge-in prefix
    LLM-->>Gia: Phrase-buffered fictional pushback
    Gia-->>Twilio: formatForTts() phrase chunks ("A-I")
    Caller->>Twilio: DTMF 1 or "that's a scam!"
    Gia-->>Twilio: Instant Coach Gia debrief (2 red flags + habit)
```

## Voice Engineering & Architecture Notes

Real PSTN phone testing revealed several edge cases that shaped the production pipeline:

1. **Zero-clipping opening greeting:** Moving off TwiML `welcomeGreeting` to `<Pause length="1"/>`, `backgroundnoisereduction="true"`, and a post-`setup` `4s` WebSocket settle (5s total opening pause) eliminated opening audio clipping and static.
2. **Smooth first-call ElevenLabs audio:** `createSpeechChunker()` buffers raw LLM micro-tokens into natural sentence/clause chunks, `splitIntoSpokenChunks()` splits deterministic replies cleanly, and Jessica is tuned to `flash_v2_5-0.95_0.75_0.75` (speed `0.95`, stability `0.75`, similarity `0.75`).
3. **Multi-voice mid-call switching (zero reconnects):** Every drill sends Twilio ConversationRelay’s official `{ type: "config", language: { code: "en-US", ttsProvider: "ElevenLabs", voice } }` payload (with `events="config-updated"` enabled) to hand off cleanly at turn boundaries between **Coach Gia** (`Jessica`) and three distinct actor voices (**Mark**, **Sarah**, **Brian**) across the 6 scenarios.
4. **Defense-in-depth safety & PII blocking:** Local checks intercept phone numbers, emails, names, addresses, schools, ages, spaced 16-digit credit card numbers, distress phrases, and prompt injections **before** Gemini is called (`storeInHistory: false`).
5. **Stale-while-revalidate news & `"A-I"` pronunciation:** `src/news.ts` warms `https://swiftlearn.ai/api/ai-news` on boot and `setup`, returning cached stories immediately (0ms) while refreshing asynchronously. `formatForTts()` rewrites `AI` / `swiftlearn.ai` → `A-I` / `SwiftLearn dot A-I` right at the Twilio wire boundary.

## Ethical & Safety Approach

- Every drill is transparently introduced as fictional practice with invented companies (*First Horizon Demo Bank*, *BrightDesk Security*, *ParcelQuick Express*, *Metro Grid Billing*) and fictional personas.
- Roleplay prompts strictly forbid threats, abuse, real fraud instructions, or requests for real personal data.
- Local safety filters run before Gemini on every turn — including mid-roleplay — so accidental real phone numbers, emails, or credit card numbers never reach the LLM or session history.
- No caller profiles, phone numbers, or transcripts are stored by the server.
- Twilio signature validation protects `/voice`, `/voice/complete`, and `/ws` when `TWILIO_AUTH_TOKEN` is set.

## Local development

Needs Node.js 22 or newer:

```bash
git clone https://github.com/fasola81/ask-gia-hotline.git
cd ask-gia-hotline
npm install
cp .env.example .env
```

Leave `GEMINI_API_KEY` empty for mock mode. Never commit `.env`.

### Tests

```bash
npm test
npm run typecheck
```

Runs unit and integration tests across 7 test files covering the 6 scam scenarios, 10 defense tips, roleplay ↔ Coach Gia debrief transitions, PII blocking (including spaced 16-digit card numbers), phrase/sentence TTS chunking, stale-while-revalidate 14-day AI news caching, TwiML, Twilio signatures, and simulated ConversationRelay WebSocket calls.

### Mock mode & simulator

```bash
npm start
# In a second terminal:
npm run simulate
```

`npm run simulate` runs through a Spot the Scam drill, in-character bank pushback, flagging the scam, live AI news, a defense tip, SwiftLearn info, and wrap-up. Add `-i` for interactive testing (`/dtmf 0,1,2,3,4,9`, `/interrupt`).

## Environment

| Name | Required | Purpose |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | Yes in production | Public `https://` origin, no trailing slash |
| `TWILIO_ACCOUNT_SID` | Yes for live Twilio | Account owning `+1 908 317 3744` |
| `TWILIO_AUTH_TOKEN` | Yes for live Twilio | Validates `X-Twilio-Signature` on `/voice`, `/voice/complete`, and `/ws` |
| `GEMINI_API_KEY` | Yes for live Gia | Google Gemini API key (empty uses mock Gia) |
| `GEMINI_MODEL` | No | Defaults to `gemini-3.5-flash-lite` |
| `TTS_PROVIDER` | No | Defaults to `ElevenLabs` via Twilio ConversationRelay |
| `TTS_VOICE` | No | Defaults to `cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.75_0.75` |
| `REQUIRE_TWILIO_SIGNATURE` | No | `1` forces signature validation |
| `GCP_PROJECT_ID` | Deploy only | Google Cloud project for `npm run deploy` |

## Hosting on Google Cloud Run

```bash
export GCP_PROJECT_ID=YOUR_PROJECT_ID
npm run deploy
```

`scripts/deploy-cloud-run.sh` enables APIs, upserts Secret Manager secrets, deploys with `min-instances=1`, timeout `3600s`, session affinity, HTTP/2 disabled for WebSockets, and `--no-invoker-iam-check` (with app-level `X-Twilio-Signature` verification), then verifies `/health`, unsigned `POST /voice` → `403`, and signed `POST /voice` → valid `<ConversationRelay>` TwiML.

## Demo video

Use [DEMO.md](DEMO.md) (under 3 minutes, live call inside the first 10–15 seconds).

## Project layout

```text
src/server.ts         HTTP webhook, landing page, WebSocket upgrade
src/load-env.ts       Loads .env for local dev
src/twiml.ts          ConversationRelay TwiML (noise reduction + tuned voice + hints)
src/relay.ts          setup / prompt / interrupt / dtmf / chunked streaming
src/conversation.ts   roleplay <-> debrief state machine, news, tips, barge-in
src/scams.ts          6 fictional Spot the Scam scenarios & 10 defense tips
src/news.ts           Live 14-day SwiftLearn.ai /api/ai-news cache (stale-while-revalidate)
src/safety.ts         PII & card-number filter, speech chunker, formatForTts
src/llm.ts            Gemini streaming + local mock scam/coach responder
src/prompt.ts         Roleplay NPC + Coach Gia prompts, greetings, sign-off
public/index.html     Judge & family landing page
scripts/              Cloud Run deploy & WebSocket call simulator
tests/                7 unit & integration test suites
```
