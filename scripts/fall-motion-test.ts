// A skater going down in the 3D match (fallMotion.ts): which way the body tips over (face first along the way he
// faces, on his back behind him, onto the side he was knocked to — not rolled onto his right whatever the fall), a
// deliberate dive laid out forward along the way he goes, the fall's phases (going over faster and faster, the rebound
// off the ice, getting up), and resting on the ice (never into it, down on it — not floating over it).
// The poses themselves on the real figure: scripts/fall-pose-ui-test.mjs.
// Run: npx tsx scripts/fall-motion-test.ts
import assert from 'node:assert/strict';
import * as T from 'three';
import { fallTilt, restOnIce, tiltGroup, trackFall, type FallKind, type FallState } from '../src/components/fallMotion';

let pass = 0;
const test = (name: string, fn: () => void) => { fn(); pass++; console.log('✓', name); };
const DOWN: FallState = { tip: 1, up: 0, impact: 0, settle: 1, seed: .5 };

/** The live scene's set-up: the figure's root turned a quarter round in its group (it faces +z in its own space). */
function figureAt(heading: number, kind: FallKind, side: 1 | -1, fall: number, st = DOWN, dive = false) {
  const g = new T.Group(), root = new T.Group(); root.rotation.y = Math.PI / 2; g.add(root);
  const head = new T.Object3D(); head.position.set(0, 1.7, 0); root.add(head);
  tiltGroup(g, heading, fallTilt(kind, side, fall, st, dive)); g.updateMatrixWorld(true);
  return { g, head: head.getWorldPosition(new T.Vector3()), feet: root.getWorldPosition(new T.Vector3()) };
}
/** His facing on the ice for a heading (the scene's convention), and his right. */
const facing = (h: number) => new T.Vector3(Math.cos(h), 0, -Math.sin(h)), rightOf = (h: number) => new T.Vector3(Math.sin(h), 0, Math.cos(h));

test('face first: the head goes down ahead of him, the way he faces (any heading)', () => {
  for (const h of [0, .7, Math.PI / 2, 2.5, Math.PI, -1.2]) {
    const { head, feet } = figureAt(h, 'front', 1, 1), d = head.clone().sub(feet);
    assert.ok(d.y < .35, `down on the ice (head ${d.y.toFixed(2)} m up)`);
    const along = d.dot(facing(h)), across = Math.abs(d.dot(rightOf(h)));
    assert.ok(along > 1.3 && across < .5, `ahead of him, not to a side (h ${h}: ahead ${along.toFixed(2)}, across ${across.toFixed(2)})`);
  }
});

test('on his back: the head goes down behind him', () => {
  for (const h of [0, 1.9, -2.4]) {
    const { head, feet } = figureAt(h, 'back', 1, 1), d = head.clone().sub(feet);
    assert.ok(d.y < .35 && d.dot(facing(h)) < -1.3 && Math.abs(d.dot(rightOf(h))) < .5, `behind (h ${h})`);
  }
});

test('over the hip: onto the side he was knocked to (+1 his right, −1 his left)', () => {
  for (const h of [0, 2.2]) for (const s of [1, -1] as const) {
    const { head, feet } = figureAt(h, 'side', s, 1), d = head.clone().sub(feet), r = d.dot(rightOf(h));
    assert.ok(d.y < .55 && r * s > 1.2, `to his ${s > 0 ? 'right' : 'left'} (h ${h}: right ${r.toFixed(2)})`);
  }
});

test('a dive: laid out flat forward along the way he goes — not onto his right, the body centred on his spot', () => {
  for (const h of [0, 1, -2.8]) {
    const { head, feet, g } = figureAt(h, 'front', 1, 1, DOWN, true), d = head.clone().sub(feet);
    assert.ok(d.y < .25 && d.dot(facing(h)) > 1.5 && Math.abs(d.dot(rightOf(h))) < .2, `forward, flat (h ${h})`);
    // the group moved back by about half his length: the middle of the body is where the 2D man is
    const mid = feet.clone().add(head).multiplyScalar(.5).sub(new T.Vector3(0, feet.y, 0));
    assert.ok(Math.hypot(mid.x, mid.z) < .2, `centred (${mid.x.toFixed(2)}, ${mid.z.toFixed(2)})`);
    void g;
  }
});

test('the fall: slow at first, faster and faster, still moving when he hits; a rebound off the ice; getting up', () => {
  const pitch = (f: number) => fallTilt('front', 1, f, { ...DOWN, settle: 0 }).pitch;
  // gravity: the second half of the way covers more of the angle than the first, and the end is still steep
  assert.ok(pitch(.5) < pitch(1) * .45, `slow start (${pitch(.5).toFixed(2)} of ${pitch(1).toFixed(2)})`);
  assert.ok(pitch(1) - pitch(.9) > pitch(.1) - pitch(0) + .1, 'fast at the end');
  // follow one fall through the engine's 0…1…0 (tipping in 0.28 s, down, up in the last 0.35 s)
  const s01 = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
  let tr: ReturnType<typeof trackFall>['track'];
  const seen = { land: -1, maxImpact: 0, up: 0, minImpact: 0 };
  for (let tau = 0; tau <= 1.4; tau += 1 / 60) {
    const fall = tau > 1.35 ? 0 : s01(tau / .28) * s01((1.35 - tau) / .35);
    const r = trackFall(tr, fall, tau, 'p1'); tr = r.track;
    if (tr && tr.land >= 0 && seen.land < 0) seen.land = tau;
    seen.maxImpact = Math.max(seen.maxImpact, r.st.impact); seen.minImpact = Math.min(seen.minImpact, r.st.impact); seen.up = Math.max(seen.up, r.st.up);
    if (fall === 0 && tau > 1) assert.equal(r.track, undefined, 'over: the track is dropped');
  }
  assert.ok(seen.land > .25 && seen.land < .35, `down at the end of the tipping (${seen.land.toFixed(2)} s)`);
  assert.ok(seen.maxImpact > .3 && seen.minImpact < -.1, 'a rebound that swings and dies away');
  assert.ok(seen.up > .9, 'getting up is followed');
  // the same fall looks the same on both screens (the seed from the player and the moment)
  const a = trackFall(undefined, .1, 3.2, 'x7').st.seed, b = trackFall(undefined, .1, 3.2, 'x7').st.seed, c = trackFall(undefined, .1, 8.9, 'x7').st.seed;
  assert.equal(a, b); assert.notEqual(a, c);
});

test('on the ice: lifted out of it, lowered onto it when down, the skates left on it while he only starts to tip', () => {
  const g = new T.Group();
  g.position.y = 0; assert.equal(restOnIce(g, -.2, 1, DOWN), .2, 'a part of him 20 cm into the ice: up 20 cm');
  g.position.y = .3; assert.ok(Math.abs(restOnIce(g, .25, 1, DOWN) - .05) < 1e-9, 'down: 25 cm over the ice — lowered onto it');
  g.position.y = 0; assert.ok(Math.abs(restOnIce(g, .04, .05, DOWN)) < .002, 'just starting to go: left standing where he is');
  g.position.y = 0; assert.ok(restOnIce(g, -.03, .05, DOWN) >= .03, 'but never into the ice');
  g.position.y = 0; restOnIce(g, 0, 1, { ...DOWN, impact: .8 }); assert.ok(g.position.y > .02, 'bouncing off it');
});

console.log(`\n${pass} fall motion tests passed`);
