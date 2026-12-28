export const ACTOR_VOICE_MARK = "UgBBYS2sOqTuMpoF3BR0-flash_v2_5-1.05_0.55_0.75";
export const ACTOR_VOICE_SARAH = "EXAVITQu4vr4xnSDxMaL-flash_v2_5-1.05_0.55_0.75";
export const ACTOR_VOICE_BRIAN = "nPczCjzI2devNBz1zQrb-flash_v2_5-1.05_0.55_0.75";

export type ScamScenario = {
  id: string;
  title: string;
  keywords: string[];
  persona: string;
  voice: string;
  voiceLabel: string;
  openingLine: string;
  redFlags: [string, string];
  defenseHabit: string;
  hint: string;
  roleplayBrief: string;
};

export type DefenseTip = {
  id: string;
  topic: string;
  tip: string;
  habit: string;
};

export const SCAM_SCENARIOS: ScamScenario[] = [
  {
    id: "bank-otp",
    title: "Fake Bank Fraud Alert",
    keywords: ["bank", "fraud", "wire", "otp", "one-time", "code", "security code", "verification code"],
    persona: "Jordan from First Horizon Demo Bank Fraud Desk",
    voice: ACTOR_VOICE_MARK,
    voiceLabel: "Mark",
    openingLine:
      "Hi, this is Jordan from First Horizon Demo Bank Fraud Desk. Someone just tried to wire two thousand dollars from your account, and I have sixty seconds to block it. Please read me the six-digit security code we just texted you.",
    redFlags: [
      "a sixty-second panic timer",
      "asking for a texted security code",
    ],
    defenseHabit:
      "Hang up and call the number on the back of your card.",
    hint: "Why would your bank rush you and ask for a secret texted code?",
    roleplayBrief:
      "Fictional drill: pretend to be Jordan from First Horizon Demo Bank Fraud Desk. Keep up the sixty-second urgency and ask for the fictional six-digit code. If challenged or told they will call back, dodge by saying the hold queue takes forty-five minutes.",
  },
  {
    id: "cloned-voice-family",
    title: "AI Voice-Clone Family Emergency",
    keywords: ["voice clone", "clone", "deepfake", "family", "cousin", "grandparent", "emergency", "gift card", "alex"],
    persona: "Cousin Alex calling from a borrowed phone",
    voice: ACTOR_VOICE_SARAH,
    voiceLabel: "Sarah",
    openingLine:
      "Hey, it is Alex, I am calling from someone else's phone after a fender bender and my car is being towed. Please do not tell anyone else in the family yet, I just need you to grab a digital gift card to cover the release fee right away.",
    redFlags: [
      "demanding secrecy from your family",
      "asking for gift cards from a strange number",
    ],
    defenseHabit:
      "Check a family safe word, hang up, and call their saved number.",
    hint: "Spot the secrecy demand and the gift card request.",
    roleplayBrief:
      "Fictional drill: pretend to be fictional Cousin Alex, slightly flustered after a minor fender bender, using a borrowed phone. Stay mild and realistic. Deflect secrecy or gift card questions briefly. If asked for a safe word, stumble and redirect to the tow fee.",
  },
  {
    id: "tech-support",
    title: "Fake IT Helpdesk Remote-Access Trap",
    keywords: ["tech", "support", "helpdesk", "it", "computer", "virus", "remote", "remote access", "pairing"],
    persona: "Taylor from BrightDesk Security",
    voice: ACTOR_VOICE_BRIAN,
    voiceLabel: "Brian",
    openingLine:
      "Hello, this is Taylor from BrightDesk Security Support. Our monitoring spotted suspicious traffic leaving your computer right now, so I need you to open your browser and read me a remote-access pairing code so I can stop it immediately.",
    redFlags: [
      "an unexpected virus warning call",
      "asking for a remote-access pairing code",
    ],
    defenseHabit:
      "Hang up and open a ticket through your official IT portal.",
    hint: "Ask how a stranger could see your laptop and why they need remote control.",
    roleplayBrief:
      "Fictional drill: pretend to be Taylor from fictional BrightDesk Security Support. Stay calm and vaguely technical, pushing for a fictional pairing code. If challenged, claim your desk line closes in two minutes.",
  },
  {
    id: "delivery-fee",
    title: "Fake Parcel Customs Fee Scam",
    keywords: ["delivery", "parcel", "package", "customs", "shipping", "post", "mail", "fee", "three dollar"],
    persona: "Sam from ParcelQuick Express",
    voice: ACTOR_VOICE_MARK,
    voiceLabel: "Mark",
    openingLine:
      "Good afternoon, this is Sam calling from ParcelQuick Express about a priority package on hold at our warehouse. It is scheduled to be destroyed tonight unless you verify your home address and cover a three-dollar release fee right now.",
    redFlags: [
      "threatening to destroy a mystery package tonight",
      "demanding your address and a tiny surprise fee",
    ],
    defenseHabit:
      "Check tracking directly inside the retailer's app or official courier site.",
    hint: "Notice the tiny three-dollar fee and tonight's threat with no package details.",
    roleplayBrief:
      "Fictional drill: pretend to be Sam from fictional ParcelQuick Express. Stay brisk and businesslike. If asked what is inside or for a tracking number, say privacy rules hide contents until the address is confirmed.",
  },
  {
    id: "boss-urgent",
    title: "AI-Cloned Boss Urgent Invoice Trap",
    keywords: ["boss", "ceo", "vp", "executive", "manager", "invoice", "vendor", "accounting", "flight", "morgan"],
    persona: "VP Morgan rushing to board a flight",
    voice: ACTOR_VOICE_BRIAN,
    voiceLabel: "Brian",
    openingLine:
      "Hey, it is Morgan, I am about to board a flight and losing signal. We have a confidential vendor invoice that has to go out before takeoff, so skip the normal accounting queue and confirm you can push it through right now.",
    redFlags: [
      "demanding you bypass accounting approvals",
      "using a rushed flight so you cannot verify",
    ],
    defenseHabit:
      "Verify urgent payment requests on company chat or their saved extension.",
    hint: "Notice they want you to skip normal approval while rushing onto a plane.",
    roleplayBrief:
      "Fictional drill: pretend to be fictional VP Morgan at an airport gate. Push briefly to skip accounting approval for a ten-minute vendor deadline. If asked to email, claim the Wi-Fi is dropping.",
  },
  {
    id: "utility-shutoff",
    title: "Fake Utility Shutoff Threat",
    keywords: ["utility", "power", "electric", "water", "shutoff", "shut off", "bill", "metro grid"],
    persona: "Casey from Metro Grid Billing",
    voice: ACTOR_VOICE_SARAH,
    voiceLabel: "Sarah",
    openingLine:
      "Hello, this is Casey from Metro Grid Billing. Your account shows a past-due balance and a crew is scheduled to shut off your power in thirty minutes unless you send an instant payment-app transfer right now.",
    redFlags: [
      "threatening a thirty-minute shutoff with no notice",
      "demanding an instant payment-app transfer",
    ],
    defenseHabit:
      "Hang up and check your balance on your official bill or website.",
    hint: "Ask why a real utility skips written notice and wants an instant app transfer.",
    roleplayBrief:
      "Fictional drill: pretend to be Casey from fictional Metro Grid Billing. Stay firm and polite, claiming the dispatch truck is nearby. If asked about the website portal, say it takes twenty-four hours to post.",
  },
];

export const DEFENSE_TIPS: DefenseTip[] = [
  {
    id: "family-safe-word",
    topic: "family safe word",
    tip: "Set a simple offline family safe word so callers claiming an emergency must prove who they are.",
    habit: "No safe word? Hang up right away.",
  },
  {
    id: "hang-up-call-back",
    topic: "hang up and call back",
    tip: "Caller ID can be spoofed in seconds to show your real bank's name.",
    habit: "Hang up and dial the number on the back of your card.",
  },
  {
    id: "never-share-otp",
    topic: "one-time security codes",
    tip: "A texted six-digit code is the key scammers need to hijack your account.",
    habit: "Never read back a one-time code on an inbound call.",
  },
  {
    id: "spot-artificial-panic",
    topic: "artificial panic",
    tip: "Sixty-second countdowns and threats trigger stress so you stop thinking clearly.",
    habit: "When someone rushes you, pause and slow down.",
  },
  {
    id: "secrecy-red-flag",
    topic: "secrecy demands",
    tip: "Lines like 'do not tell anyone' are meant to isolate you from help.",
    habit: "Treat secrecy around money as an instant red flag.",
  },
  {
    id: "voice-clone-reality",
    topic: "AI voice clones",
    tip: "AI can clone a familiar voice from just a few seconds of online audio.",
    habit: "Verify with a callback or safe word, not the voice.",
  },
  {
    id: "untraceable-payments",
    topic: "untraceable payments",
    tip: "Gift cards, crypto, and instant transfers act like cash and are almost impossible to reverse.",
    habit: "Legitimate companies never demand urgent gift cards.",
  },
  {
    id: "spoofed-caller-id",
    topic: "spoofed caller ID",
    tip: "Scammers easily fake local area codes and real company names on your screen.",
    habit: "Judge calls by what they ask for, not caller ID.",
  },
  {
    id: "remote-access-rule",
    topic: "remote access traps",
    tip: "A remote-access pairing code hands a stranger your screen and saved passwords.",
    habit: "Never grant remote access on an unsolicited call.",
  },
  {
    id: "ask-human-first",
    topic: "ask a human first",
    tip: "Scams thrive when you decide alone while panicked.",
    habit: "Pause, hang up, and check with a trusted person first.",
  },
];

export function pickScamScenario(usedIds: Set<string>): ScamScenario {
  if (usedIds.size >= SCAM_SCENARIOS.length) {
    usedIds.clear();
  }
  if (!usedIds.has("bank-otp")) {
    const first = SCAM_SCENARIOS[0]!;
    usedIds.add(first.id);
    return first;
  }
  const available = SCAM_SCENARIOS.filter((item) => !usedIds.has(item.id));
  const picked = available[0] ?? SCAM_SCENARIOS[0]!;
  usedIds.add(picked.id);
  return picked;
}

export function findScenarioByTopic(query: string): ScamScenario | null {
  const lower = query.toLowerCase();
  for (const scenario of SCAM_SCENARIOS) {
    if (scenario.keywords.some((kw) => new RegExp(`\\b${kw}\\b`, "i").test(lower))) {
      return scenario;
    }
  }
  return null;
}

export function formatScenarioOpeningSpoken(scenario: ScamScenario, _drillNumber?: number): string {
  return scenario.openingLine;
}

export function formatScenarioDebriefSpoken(scenario: ScamScenario, caughtByCaller: boolean): string {
  const intro = caughtByCaller
    ? `Freeze! Coach Gia here, nice catch on the ${scenario.title}.`
    : `Coach Gia jumping in on the ${scenario.title}.`;
  return `${intro} Two classic red flags: ${scenario.redFlags[0]}, and ${scenario.redFlags[1]}. Your best move: ${scenario.defenseHabit} What should we do next? Say next drill or press 1, defense tip or press 2, or check a call or press 3.`;
}

export function pickDefenseTip(usedIds: Set<string>): DefenseTip {
  if (usedIds.size >= DEFENSE_TIPS.length) {
    usedIds.clear();
  }
  const available = DEFENSE_TIPS.filter((item) => !usedIds.has(item.id));
  const pool = available.length > 0 ? available : DEFENSE_TIPS;
  const index = Math.floor(Math.random() * pool.length);
  const picked = pool[index] ?? DEFENSE_TIPS[0]!;
  usedIds.add(picked.id);
  return picked;
}

export function formatDefenseTipSpoken(tip: DefenseTip, isFirst: boolean): string {
  const intro = isFirst ? "Quick tip:" : "Another tip:";
  return `${intro} ${tip.tip} ${tip.habit} What should we do next? Say start a drill or press 1, another tip or press 2, or check a call or press 3.`;
}
