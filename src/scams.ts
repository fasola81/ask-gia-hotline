export const ACTOR_VOICE_MARK = "UgBBYS2sOqTuMpoF3BR0-flash_v2_5-1.0_0.75_0.75";
export const ACTOR_VOICE_SARAH = "EXAVITQu4vr4xnSDxMaL-flash_v2_5-1.0_0.75_0.75";
export const ACTOR_VOICE_BRIAN = "nPczCjzI2devNBz1zQrb-flash_v2_5-1.0_0.75_0.75";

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
      "creating a sixty-second panic countdown so you stop thinking",
      "asking you to read back a one-time security code on an inbound call",
    ],
    defenseHabit:
      "Real banks never ask you to read back a one-time security code over the phone; hang up and call the number on the back of your card.",
    hint: "Ask yourself why someone claiming to be your bank would rush you with a sixty-second timer and ask for a secret texted code.",
    roleplayBrief:
      "Fictional drill: pretend to be Jordan from First Horizon Demo Bank Fraud Desk. Politely keep up the sixty-second urgency and explain you supposedly need the fictional six-digit code to cancel the wire. If challenged to prove your identity or told they will hang up and call the bank back, politely dodge by saying the hold queue takes forty-five minutes and the transfer will clear first.",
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
      "begging for secrecy so you cannot verify with another relative",
      "asking for digital gift cards from an unfamiliar phone number",
    ],
    defenseHabit:
      "Set up a family safe word ahead of time, hang up, and call your relative back directly on their saved phone number.",
    hint: "Notice two big traps here: keeping it secret from the rest of the family and paying a tow truck with a gift card.",
    roleplayBrief:
      "Fictional drill: pretend to be fictional Cousin Alex, slightly flustered after a minor fender bender, using a borrowed phone. Do not sound threatening or traumatic; keep it mild and realistic. Gently push back if asked why you need secrecy (say you are embarrassed) or why gift cards (say the fictional tow lot's card reader is down). If asked for a family safe word, stumble and deflect to the urgent tow fee.",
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
      "an unexpected call claiming they spotted a virus on your computer",
      "asking you to install software or read back a remote-access pairing code",
    ],
    defenseHabit:
      "Never grant remote access on an unsolicited phone call; hang up and open a ticket through your company or official support portal.",
    hint: "Ask how an outside caller could suddenly see traffic on your laptop and why they need full remote control right now.",
    roleplayBrief:
      "Fictional drill: pretend to be Taylor from fictional BrightDesk Security Support. Stay calm, polite, and vaguely technical, urging the caller to share a fictional pairing code before their account is supposedly locked. If questioned on identity or told they will call IT directly, claim your direct desk line closes in two minutes and that you already generated a priority ticket.",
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
      "threatening to destroy a mystery package tonight to force a snap decision",
      "asking for personal details and a tiny surprise fee over the phone",
    ],
    defenseHabit:
      "Check tracking directly inside the retailer's app or official courier website instead of giving info to an unexpected caller.",
    hint: "Watch the tiny three-dollar fee trick paired with the threat to destroy the package tonight without even naming what is inside.",
    roleplayBrief:
      "Fictional drill: pretend to be Sam from fictional ParcelQuick Express. Be brisk and businesslike, insisting the small three-dollar fee keeps the package from being returned or destroyed tonight. If asked what is in the box or for a tracking number, deflect by saying privacy rules hide contents until the address is confirmed.",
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
      "demanding you bypass normal approval steps because of a confidential rush",
      "using a rushed boarding excuse so you cannot call back to double-check",
    ],
    defenseHabit:
      "Always verify payment changes or urgent wire requests through a second trusted channel like your company chat or saved phone extension.",
    hint: "Look at how the caller asks you to skip normal accounting checks while conveniently claiming they cannot talk long.",
    roleplayBrief:
      "Fictional drill: pretend to be fictional VP Morgan sounding brisk and hurried at a fictional airport gate. Gently push the caller to skip normal approval because a vendor deadline is allegedly ten minutes away. If asked to send an official email or approve inside the finance system, say the Wi-Fi is dropping and ask them to trust you just this once.",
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
      "threatening an immediate thirty-minute utility shutoff without prior notice",
      "insisting on an instant payment-app transfer instead of the normal billing portal",
    ],
    defenseHabit:
      "Real utilities send written shutoff notices in advance; hang up and check your account on the official website or paper bill.",
    hint: "Ask why a real utility company would skip written notices and ask for an instant payment-app transfer with a thirty-minute threat.",
    roleplayBrief:
      "Fictional drill: pretend to be Casey from fictional Metro Grid Billing. Stay firm and polite, repeating that the fictional dispatch truck is already nearby and only an instant transfer can stop the shutoff. If asked for an account number or official portal payment, deflect by saying the online portal takes twenty-four hours to post.",
  },
];

export const DEFENSE_TIPS: DefenseTip[] = [
  {
    id: "family-safe-word",
    topic: "family safe word",
    tip: "Agree on a simple offline safe word with your family so anyone claiming to be a relative in trouble has to prove who they really are.",
    habit: "If a panicked caller cannot give the safe word, hang up right away.",
  },
  {
    id: "hang-up-call-back",
    topic: "hang up and call back",
    tip: "Caller ID can be faked in seconds, so even a call showing your real bank's name can belong to a scammer.",
    habit: "Always hang up and dial the trusted number on the back of your card or official statement.",
  },
  {
    id: "never-share-otp",
    topic: "one-time security codes",
    tip: "A texted six-digit code is actually the key scammers need to log into your bank or email account from somewhere else.",
    habit: "Never read back a one-time code to anyone who called you first.",
  },
  {
    id: "spot-artificial-panic",
    topic: "artificial panic",
    tip: "Scammers rely on sixty-second countdowns, threats, and sudden emergencies because stress shuts down careful thinking.",
    habit: "Whenever someone pushes you to act right this second, slow down and pause.",
  },
  {
    id: "secrecy-red-flag",
    topic: "secrecy demands",
    tip: "Lines like 'please do not tell anyone yet' or 'keep this confidential from accounting' are designed to isolate you from help.",
    habit: "Treat secrecy about money or account access as an automatic red flag.",
  },
  {
    id: "voice-clone-reality",
    topic: "AI voice clones",
    tip: "Modern AI tools can imitate a familiar voice using just a few seconds of audio from a social media clip or voicemail greeting.",
    habit: "Verify identity by what someone knows and a callback, not by how familiar their voice sounds.",
  },
  {
    id: "untraceable-payments",
    topic: "untraceable payments",
    tip: "Gift cards, crypto, and instant peer-to-peer transfers act like cash in an envelope, and once sent, they are almost impossible to reverse.",
    habit: "No real bank, tow lot, or utility demands urgent payment by gift card or instant app transfer.",
  },
  {
    id: "spoofed-caller-id",
    topic: "spoofed caller ID",
    tip: "Phone networks make it easy to mask an outgoing number with any local area code or company name.",
    habit: "Judge a call by what the caller asks you to do, never by the name on the screen.",
  },
  {
    id: "remote-access-rule",
    topic: "remote access traps",
    tip: "Sharing a remote-access pairing code hands a stranger your keyboard, saved passwords, and browser sessions.",
    habit: "Never install remote software or share pairing codes on an unsolicited phone call.",
  },
  {
    id: "ask-human-first",
    topic: "ask a human first",
    tip: "Scams thrive when you decide alone while rattled. One thirty-second check with a coworker, spouse, or friend breaks the spell.",
    habit: "Pause, hang up, and ask a trusted human first before sending money, codes, or info.",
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
    ? `Freeze! Coach Gia here, nice catch on the ${scenario.title}!`
    : `Coach Gia jumping in! Since you stayed quiet, here is what just happened in the ${scenario.title}.`;
  return `${intro} Two big red flags were ${scenario.redFlags[0]}, and ${scenario.redFlags[1]}. ${scenario.defenseHabit} Say next drill or press 1, say defense tip or press 2, say check a call or press 3, or say AI news or press 8.`;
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
  const intro = isFirst ? "Quick defense tip:" : "Here is another defense tip:";
  return `${intro} ${tip.tip} ${tip.habit} Say start a drill or press 1, say another tip or press 2, say check a call or press 3, or say AI news or press 8.`;
}
