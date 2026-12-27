# Demo script (under 3 minutes)

Record a live call in the first 10 to 15 seconds. Cut setup screens and dead air.

**0:00–0:15 — Live call starts**  
Show a phone dialing `+1 908 317 3744`. Gia answers cleanly after a 1s cut-through pause: she is SwiftLearn’s AI guide (not a person), gives the privacy reminder, and invites questions about SwiftLearn, **Ask a Human First**, live AI news, or an AI or Human task.

**0:15–0:45 — SwiftLearn.ai & Ask a Human First**  
Caller presses `6` or asks *"What is the Ask a Human First rule?"* Gia explains trying an idea or asking a trusted person first, treating AI like a calculator that can invent confident wrong answers, and checking primary sources.

**0:45–1:25 — Live AI News from swiftlearn.ai/ai-news**  
Caller presses `4` or asks *"What's the latest AI news?"* Gia reads a real story from the past 14 days of `https://swiftlearn.ai/api/ai-news`, citing the date, tag, and source. Optionally ask for a specific topic (like *"any news about education?"*) or say *"next story"* to show non-repeating stepping and topic search, then say *"tell me more"* for a grounded, source-cited educational takeaway with zero hallucination.

**1:25–2:00 — AI or Human? Task Challenge (voice + keypad)**  
Caller presses `0` (or says *"surprise me"*). Gia launches a task challenge from the 24-case bank. Caller presses `1`, `2`, or `3` (or speaks their verdict). Gia explains *why* (speed/pattern matching vs human accountability/empathy) and celebrates Round 1.

**2:00–2:20 — Barge-in & privacy guard**  
Interrupt Gia mid-sentence to show live barge-in memory. Say a fake phone number — Gia pauses locally with a warm privacy reminder and never sends PII to the LLM.

**2:20–2:40 — How Twilio is used**  
Voiceover or on-screen line: Twilio ConversationRelay handles Deepgram STT, ElevenLabs TTS, DTMF keypad navigation (`0/1/2/3/4/5/6/9`), and real-time barge-in; the Cloud Run WebSocket server streams Gemini replies grounded in live 2-week `swiftlearn.ai/api/ai-news` data.

**2:40–2:55 — Sign-off**  
Caller presses `9` or says *"Goodbye."* Gia recaps the call, task breakdown (if tasks were explored), and closes with: *"Think first, ask a human first, and use AI with care."*

Keep the published video under 3 minutes. Judges may stop watching after that.
