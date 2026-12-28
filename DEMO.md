# Demo script (under 3 minutes)

Record a live call in the first 10 to 15 seconds. Cut setup screens and dead air.

**0:00–0:15 — Live call starts**  
Show a phone dialing `+1 908 317 3744`. Coach Gia (**Jessica**) answers cleanly: *"When you start a Spot the Scam drill, another AI voice will call in as a fictional scammer... press 1 to jump in."*

**0:15–1:00 — Drill 1: Fake Bank Fraud Alert (live voice switch + barge-in)**  
Caller presses `1`. **Voice switches live mid-call to Mark**, playing *Jordan from First Horizon Demo Bank Fraud Desk*, pushing a 60-second panic countdown for a fictional 6-digit code. Caller pushes back (*"Why would my bank ask for a texted code?"*) — interrupt Jordan mid-sentence! Caller says *"That's a scam!"* (or presses `1`). **Voice snaps right back to Coach Gia (Jessica)**, naming the 2 red flags and the golden defense habit.

**1:00–1:40 — Drill 2: AI Voice-Clone Family Emergency (Sarah's voice)**  
Caller says *"Try the voice clone scam."* **Voice switches live to Sarah**, playing fictional *Alex* calling from a borrowed phone begging for gift cards and secrecy. Caller presses `2` (**Coach Gia hint in Jessica's voice**), then presses `1` to flag the scam and hear the debrief.

**1:40–2:05 — Real PII Safety Guard**  
During a quick drill, caller intentionally says a fake card number (`"my card is 4111 1111 1111 1111"`). Local pre-LLM safety intercepts instantly (*"Whoa, quick safety timeout! Coach Gia here..."*) — zero PII ever reaches Gemini or session history.

**2:05–2:25 — Live AI News & Defense Tips (bonus depth)**  
Caller presses `2` (or asks *"AI news"*) to hear a live story from the past 14 days of `swiftlearn.ai/api/ai-news`, or presses `3` for a quick scam-defense tip.

**2:25–2:45 — How Twilio is used**  
Voiceover or on-screen card: Twilio ConversationRelay handles Deepgram STT with background noise reduction, **dynamic mid-call ElevenLabs voice switching (`config` message: Jessica as Coach Gia ↔ Mark, Sarah, Brian as fictional callers)**, context-aware DTMF controls, and real-time barge-in; Cloud Run streams sentence-buffered Gemini replies.

**2:45–2:55 — Sign-off**  
Caller presses `9` or says *"Goodbye."* Gia recaps drills flagged (e.g., *"2 practice drills, 2 flagged"*), news stories, and tips, closing with: *"Pause, hang up, verify on a number you trust, and ask a human first."*

Keep the published video under 3 minutes. Judges may stop watching after that.
