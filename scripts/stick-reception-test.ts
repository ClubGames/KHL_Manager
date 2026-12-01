// npx tsx scripts/stick-reception-test.ts
import assert from 'node:assert/strict';
import { receptionEnvelope, replayReception, liveReception } from '../src/components/stickReception';
import type { ReplayClip, LiveFrame } from '../src/game/rinkPlayback';
import type { LiveSource } from '../src/components/liveMotion';
import type { MotionPlan } from '../src/components/replayMotion';
import { STICK_GRIPS, sampleStickGrip, pressureProtection, drawTechnique } from '../src/components/stickGrip';
const plan: MotionPlan = { touches: [{ id: 'b', t0: .5, t1: .8 }], releases: [{ id: 'a', t: .3, kind: 'pass', tx: 0, tz: 0, windup: .24, follow: .32 }], saves: new Map() };
const clip = { duration: 4, tracks: [{ id: 'a', side: 0 }, { id: 'b', side: 0 }], puck: [{ t: 0, x: 40, y: 50, h: 0 }, { t: .5, x: 50, y: 50, h: 0 }, { t: 1, x: 50, y: 50, h: 0 }] } as ReplayClip;
assert.equal(receptionEnvelope(-.14), 0); assert.equal(receptionEnvelope(.42), 0); assert.equal(receptionEnvelope(.06), 1);
assert.equal(replayReception(clip, plan, 'b', .515), 1);
assert.equal(replayReception(clip, plan, 'a', .515), 0);
assert.equal(replayReception(clip, { ...plan, releases: [] }, 'b', .515), 0, 'a carry is not an incoming pass');
assert.equal(replayReception({ ...clip, tracks: clip.tracks.map(t => ({ ...t, side: t.id === 'b' ? 1 : 0 })) }, plan, 'b', .515), 0);
assert.equal(replayReception(clip, { ...plan, touches: [{ id: 'b', t0: 0, t1: .8 }] }, 'b', 0), 0, 'no acquisition before the start of the recording');
const source = {
  frames: Array.from({ length: 100 }, (_, i) => ({ tau: i * .04, ids: ['a', 'b'], carrier: i < 20 ? 0 : i < 50 ? -1 : 1 })),
  frameAt: (tau: number) => ({ skaters: [{ id: 'a', side: 0 }, { id: 'b', side: 0 }], faceoff: false, puck: { x: 50 + Math.min(0, tau - 2) * 20, y: 50, h: 0 } }) as LiveFrame,
} as LiveSource;
assert.equal(liveReception(source, 'b', 2.06), 1);
assert.equal(liveReception(source, 'a', 2.06), 0);
assert.equal(liveReception({ ...source, frameAt: t => ({ ...source.frameAt(t), skaters: source.frameAt(t).skaters.map(p => ({ ...p, side: p.id === 'a' ? 1 : 0 })) }) }, 'b', 2.06), 0, 'interception is not a teammate pass');
assert.equal(liveReception({ ...source, frames: source.frames.map(f => ({ ...f, carrier: f.carrier === 0 ? -1 : f.carrier })) }, 'b', 2.06), 0, 'loose puck pickup has no passer');
assert.equal(pressureProtection(null), 0);
assert.equal(pressureProtection({ x: 1, z: 0 }), 1);
assert.equal(pressureProtection({ x: 3, z: 0 }), 0);
for (const hand of ['L', 'R'] as const) for (const side of [0, 1] as const) {
  assert.notEqual(drawTechnique(hand, 20, side), drawTechnique(hand, 80, side));
  assert.notEqual(drawTechnique(hand, 20, side), drawTechnique(hand === 'L' ? 'R' : 'L', 20, side));
}

assert.equal(liveReception(source, 'b', 2.6), 0);
const paused = liveReception(source, 'b', 2.06);
for (const t of [3, 0, 2.2, 1]) liveReception(source, 'b', t);
assert.equal(liveReception(source, 'b', 2.06), paused, 'seek must not change reception');
assert.equal(liveReception({ ...source, frames: [] }, 'b', 2.06), 0);
assert.equal(liveReception({ ...source, frameAt: t => ({ ...source.frameAt(t), faceoff: true }) }, 'b', 2.06), 0);
assert.equal(liveReception({ ...source, frameAt: t => ({ ...source.frameAt(t), puck: { x: 50, y: 50, h: 0 } }) }, 'b', 2.06), 0, 'resting puck is not a fast pass');
assert.equal(liveReception({ ...source, frameAt: t => ({ ...source.frameAt(t), puck: { ...source.frameAt(t).puck, h: 1 } }) }, 'b', 2.06), 0, 'high puck needs another receiving technique');
for (const input of [{ protection: 1 }, { receiving: 1 }]) {
  const p = sampleStickGrip(input);
  assert.ok(p.gap > STICK_GRIPS.carry.gap && p.lowerWrap > .9);
}
assert.ok(STICK_GRIPS.pass.gap > STICK_GRIPS.carry.gap);
for (const kind of ['wrist', 'snap', 'slap', 'pass'] as const) for (const load of [true, false]) {
  let previous = sampleStickGrip({ kind });
  for (let i = 1; i <= 1000; i++) {
    const p = sampleStickGrip({ kind, ...(load ? { load: i / 1000 } : { follow: i / 1000 }) });
    assert.ok(Math.abs(p.guidance - previous.guidance) < .002, 'carry/release boundary jumps in guidance');
    previous = p;
  }
}
assert.ok(sampleStickGrip({ receiving: 1, oneHanded: 1 }).lowerWrap === 0, 'intentional release overrides receiving');
assert.deepEqual(sampleStickGrip({ protection: 1, receiving: 1, faceoff: 1 }), STICK_GRIPS.faceoff);
console.log('✓ reception detection for recorded and both live sources: timing, no phantom carry/faceoff/high-puck catch, deterministic seek, continuous grip guidance and priorities');
