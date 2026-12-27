# Demo script (under 3 minutes)

Record a live call in the first 10 to 15 seconds. Cut setup screens and dead air.

**0:00–0:15 — Live call starts**  
Show a phone dialing `+1 908 317 3744`. Gia answers cleanly after a 1s cut-through pause and 700ms settle: she is an AI guide (not a person), gives the privacy reminder, and introduces live AI news, a quick Did You Know pointer, and planning an AI project like automating email parsing (with SwiftLearn.ai available anytime).

**0:15–0:55 — Live AI News from swiftlearn.ai/ai-news**  
Caller presses `1` or asks *"What's the latest AI news?"* Gia reads a real story from the past 14 days of `https://swiftlearn.ai/api/ai-news`, citing the date, tag, and source. Optionally ask for a specific topic (like *"any news about education?"*) or say *"next story"*, then *"tell me more"* for a grounded, source-cited takeaway.

**0:55–1:20 — Quick "Did You Know?" AI Pointer**  
Caller presses `2` or asks *"Give me a Did You Know pointer."* Gia delivers a concise, plain-language AI insight (for example, why AI predicts patterns instead of looking up facts, or code vs. AI). Ask *"give me an example"* to hear a live Gemini follow-up.

**1:20–2:05 — Plan a Real AI Project (Email Parsing)**  
Caller presses `3` or says *"How can I automate email parsing with AI?"* Gia separates deterministic code (fetching emails, API calls, validation) from the AI step (extracting strict JSON fields), asks a crisp clarifying question (*"Where do those emails arrive right now?"*), and iterates when the caller answers (*"They come into a shared Gmail inbox"*).

**2:05–2:25 — Barge-in, privacy guard & optional SwiftLearn**  
Interrupt Gia mid-sentence to show live barge-in memory. Say a fake phone number — Gia pauses locally with a warm privacy reminder and never sends PII to the LLM. Optionally press `4` to show SwiftLearn.ai at the end.

**2:25–2:45 — How Twilio is used**  
Voiceover or on-screen line: Twilio ConversationRelay handles Deepgram STT with background noise reduction, tuned ElevenLabs `flash_v2_5` TTS, DTMF keypad navigation (`1/2/3/4/0/9`), and real-time barge-in; the Cloud Run WebSocket server streams sentence-buffered Gemini replies grounded in stale-while-revalidate 2-week `swiftlearn.ai/api/ai-news` data.

**2:45–2:55 — Sign-off**  
Caller presses `9` or says *"Goodbye."* Gia recaps what was covered (news stories, pointers, and project plan) and closes with: *"Think first, use AI with care, and keep a human in the loop."*

Keep the published video under 3 minutes. Judges may stop watching after that.
