// Run: npx tsx scripts/stick-grip-test.ts
import assert from 'node:assert/strict';
import { GRIP_LIMITS, STICK_GRIPS, WRAP_LOW, WRAP_TOP, sampleStickGrip } from '../src/components/stickGrip';
const snapshot = JSON.stringify(STICK_GRIPS);
assert.deepEqual(sampleStickGrip(), STICK_GRIPS.carry);
for (const [name, p] of Object.entries(STICK_GRIPS)) {
  assert.ok(p.gap >= GRIP_LIMITS.near && p.gap <= GRIP_LIMITS.far, name);
  // The base wrap puts each hand on its side of the hold; per-action deltas stay small.
  assert.ok(Math.abs(p.topRoll - WRAP_TOP) <= .05 && Math.abs(p.lowRoll - WRAP_LOW) <= .05, name);
  assert.ok(p.lowerWrap >= 0 && p.lowerWrap <= 1, name);
  for (const v of [p.topPole, p.lowPole]) assert.ok(Math.hypot(...v) > .5 && v.every(Number.isFinite), name);
}
for (const [kind, profile] of [['wrist', 'wristShot'], ['snap', 'snapShot'], ['slap', 'slapShot'], ['backhand', 'backhand'], ['pass', 'pass'], ['saucer', 'saucer'], ['tip', 'tip']] as const) {
  assert.deepEqual(sampleStickGrip({ kind, load: 1 }), STICK_GRIPS[profile]);
  assert.deepEqual(sampleStickGrip({ kind, load: 0, follow: 0 }), STICK_GRIPS.carry, `${kind}: anticipation/recovery boundary`);
  let previous = sampleStickGrip({ kind });
  for (let i = 1; i <= 100; i++) {
    const p = sampleStickGrip({ kind, load: i / 100 });
    assert.ok(Math.abs(p.topRoll - previous.topRoll) < .001 && Math.abs(p.lowRoll - previous.lowRoll) < .001, `${kind}: palm bias snapped`);
    assert.ok(Math.abs(p.gap - previous.gap) < .002, `${kind}: gap snapped`);
    assert.ok(Math.hypot(...p.lowPole.map((v, j) => v - previous.lowPole[j])) < .01, `${kind}: elbow snapped`);
    previous = p;
  }
}
assert.ok(sampleStickGrip({ kind: 'slap', load: 1 }).gap > sampleStickGrip({ kind: 'wrist', load: 1 }).gap);
assert.ok(sampleStickGrip({ handling: 1 }).gap < STICK_GRIPS.carry.gap);
assert.ok(sampleStickGrip({ handling: 1 }).lowerWrap < STICK_GRIPS.carry.lowerWrap);
assert.equal(sampleStickGrip({ handling: 1, kind: 'slap', load: 1 }).gap, STICK_GRIPS.slapShot.gap, 'the load owns the hands, not a lingering deke');
assert.deepEqual(sampleStickGrip({ faceoff: 1, handling: 1 }), STICK_GRIPS.faceoff);
assert.equal(sampleStickGrip({ oneHanded: 1, kind: 'wrist', load: 1 }).lowerWrap, 0);
assert.deepEqual(sampleStickGrip({ poke: 1 }), STICK_GRIPS.pokeCheck);
assert.equal(JSON.stringify(STICK_GRIPS), snapshot, 'sampling mutated shared authoring data');
console.log('✓ grip profiles: phase-continuous spacing/poles, loose lower hand, draw/poke/release priorities, immutable authoring data');
