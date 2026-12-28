import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFENSE_TIPS,
  findScenarioByTopic,
  formatDefenseTipSpoken,
  formatScenarioDebriefSpoken,
  formatScenarioOpeningSpoken,
  pickDefenseTip,
  pickScamScenario,
  SCAM_SCENARIOS,
} from "../src/scams.js";

describe("SCAM_SCENARIOS", () => {
  it("contains 6 unique fictional pure-ASCII scenarios with distinct actor voices", () => {
    assert.equal(SCAM_SCENARIOS.length, 6);
    const ids = new Set<string>();
    for (const sc of SCAM_SCENARIOS) {
      assert.equal(ids.has(sc.id), false, `duplicate scenario id: ${sc.id}`);
      ids.add(sc.id);
      assert.equal(sc.redFlags.length, 2);
      assert.equal(sc.voice.length > 10, true);
      assert.equal(sc.voice.startsWith("cgSgspJ2msm6clMCkdW9"), false, `scenario must differ from Coach Gia: ${sc.id}`);
      assert.equal(sc.voiceLabel.length > 2, true);
      assert.equal(sc.defenseHabit.length > 20, true);
      assert.equal(sc.hint.length > 20, true);
      assert.equal(/^[\x20-\x7E]+$/.test(sc.openingLine), true, `non-ASCII in opening: ${sc.id}`);
      assert.equal(/^[\x20-\x7E]+$/.test(sc.defenseHabit), true, `non-ASCII in habit: ${sc.id}`);
    }
  });

  it("picks bank-otp first, cycles without duplicates, and matches caller topics", () => {
    const used = new Set<string>();
    const first = pickScamScenario(used);
    assert.equal(first.id, "bank-otp");

    const seen = new Set<string>([first.id]);
    for (let i = 1; i < SCAM_SCENARIOS.length; i += 1) {
      const next = pickScamScenario(used);
      assert.equal(seen.has(next.id), false);
      seen.add(next.id);
    }
    assert.equal(seen.size, SCAM_SCENARIOS.length);

    const wrapped = pickScamScenario(used);
    assert.equal(wrapped.id, "bank-otp");
    assert.equal(used.size, 1);

    assert.equal(findScenarioByTopic("try the voice clone scam")?.id, "cloned-voice-family");
    assert.equal(findScenarioByTopic("grandparent scam")?.id, "cloned-voice-family");
    assert.equal(findScenarioByTopic("tech support drill")?.id, "tech-support");
    assert.equal(findScenarioByTopic("boss invoice")?.id, "boss-urgent");
    assert.equal(findScenarioByTopic("delivery fee")?.id, "delivery-fee");
    assert.equal(findScenarioByTopic("utility shutoff")?.id, "utility-shutoff");
    assert.equal(findScenarioByTopic("completely unrelated topic"), null);
  });

  it("formats opening and caught/timeout debrief cleanly", () => {
    const bank = SCAM_SCENARIOS[0]!;
    const opening = formatScenarioOpeningSpoken(bank, 1);
    assert.equal(opening, bank.openingLine);
    assert.match(opening, /^Hi, this is Jordan from First Horizon Demo Bank Fraud Desk\./);
    assert.match(opening, /Someone just tried to wire two thousand dollars/);
    assert.match(opening, /six-digit security code/);

    const caught = formatScenarioDebriefSpoken(bank, true);
    assert.match(caught, /^Freeze! Coach Gia here, nice catch on the Fake Bank Fraud Alert\./);
    assert.match(
      caught,
      /What should we do next\? Say next drill or press 1, defense tip or press 2, or check a call or press 3\.$/,
    );

    const missed = formatScenarioDebriefSpoken(bank, false);
    assert.match(missed, /^Coach Gia jumping in on the Fake Bank Fraud Alert\./);
  });
});

describe("DEFENSE_TIPS", () => {
  it("contains 10 unique ASCII tips and cycles without duplicates", () => {
    assert.equal(DEFENSE_TIPS.length, 10);
    const used = new Set<string>();
    const seen = new Set<string>();
    for (let i = 0; i < DEFENSE_TIPS.length; i += 1) {
      const tip = pickDefenseTip(used);
      assert.equal(seen.has(tip.id), false);
      assert.equal(/^[\x20-\x7E]+$/.test(tip.tip), true);
      assert.equal(/^[\x20-\x7E]+$/.test(tip.habit), true);
      seen.add(tip.id);
    }
    assert.equal(seen.size, DEFENSE_TIPS.length);
    const wrapped = pickDefenseTip(used);
    assert.equal(seen.has(wrapped.id), true);
    assert.equal(used.size, 1);

    assert.match(formatDefenseTipSpoken(DEFENSE_TIPS[0]!, true), /^Quick tip:/);
    assert.match(formatDefenseTipSpoken(DEFENSE_TIPS[1]!, false), /^Another tip:/);
  });
});
