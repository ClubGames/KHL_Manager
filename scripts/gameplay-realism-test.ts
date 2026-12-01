// Run: npx tsx scripts/gameplay-realism-test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coast, steer } from '../src/game/skating';
import { CARRY_REACH, FOREHAND_OFFSET, carryOffset, bladePoint, handledOffset } from '../src/game/stickHandling';
import { PlayRink } from '../src/game/playRink';
import { parseRosterText } from '../src/game/roster';
let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('✓', name); };
test('edge turns do not create speed at 10, 30, 60 or 120 Hz', () => {
  for (const fps of [10, 30, 60, 120]) for (const scrub of [0, .5, .9]) {
    let vx = 8, vy = 0;
    for (let i = 0; i < fps * 6; i++) {
      const angle = Math.atan2(vy, vx) + .6;
      const s = steer(vx, vy, 8 * Math.cos(angle), 8 * Math.sin(angle), 1 / fps, { acc: 5.5, scrub });
      vx += s.dvx; vy += s.dvy;
      assert.ok(Math.hypot(vx, vy) <= 8 + 1e-9, `${fps} Hz: ${Math.hypot(vx, vy)}`);
    }
  }
});
test('neutral control coasts instead of braking; an opposing input still makes a hard stop', () => {
  const endSpeeds = [];
  for (const fps of [10, 30, 60, 120]) {
    let vx = 8, vy = 0;
    for (let i = 0; i < fps; i++) { const d = coast(vx, vy, 1 / fps); vx += d.dvx; vy += d.dvy; }
    assert.ok(vx > 7 && vx < 8, 'gliding must lose a little speed, not most of it');
    endSpeeds.push(vx);
  }
  assert.ok(Math.max(...endSpeeds) - Math.min(...endSpeeds) < 1e-9);
  let speed = 8;
  for (let i = 0; i < 120; i++) speed += steer(speed, 0, -8, 0, 1 / 60, { acc: 5.5 }).dvx;
  assert.ok(speed < -3, 'held opposite input must brake AND reverse, not oscillate forward around 3 m/s');
  const stopped = coast(.05, 0, 1);
  assert.equal(.05 + stopped.dvx, 0, 'drag must not reverse a slow skater');
});
test('pause/zero acceleration cannot generate NaNs or an impulse', () => {
  for (const dt of [0, -.01]) assert.deepEqual(steer(8, 0, 0, 8, dt, { acc: 5 }), { dvx: 0, dvy: 0, stop: false });
  assert.deepEqual(steer(8, 0, 0, 8, .1, { acc: 0 }), { dvx: 0, dvy: 0, stop: false });
});
test('the default puck is forward and on the forehand, for either shooting hand', () => {
  for (const hand of [-1, 1] as const) for (let time = 0; time < 10; time += .03) {
    const o = carryOffset(hand, time, 8);
    assert.equal(o.forward, CARRY_REACH);
    assert.ok(o.lateral * hand > .3 && o.lateral * hand < .52);
    for (const facing of [0, Math.PI / 2, Math.PI, -.7]) {
      const b = bladePoint(20, 15, facing, o.forward, o.lateral);
      const dx = b.x - 20, dy = b.y - 15;
      assert.ok(Math.abs(dx * Math.cos(facing) + dy * Math.sin(facing) - o.forward) < 1e-9);
      assert.ok(Math.abs(-dx * Math.sin(facing) + dy * Math.cos(facing) - o.lateral) < 1e-9);
    }
  }
});
test('neutral skill-stick input holds the forehand, but both sides remain reachable continuously', () => {
  for (const hand of [-1, 1] as const) {
    assert.equal(handledOffset(hand, 0), hand * FOREHAND_OFFSET);
    assert.equal(handledOffset(hand, -1), -.65);
    assert.equal(handledOffset(hand, 1), .65);
    for (let u = -1; u < 1; u += .001) assert.ok(Math.abs(handledOffset(hand, u + .001) - handledOffset(hand, u)) < .002);
  }
});
const roster = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
const home = roster.teams[0], away = roster.teams[1];
const game = new PlayRink({ home, away, players: roster.players, lineups: [home.lineup, away.lineup], userSide: null, kind: 'reg', periodMinutes: 20, seed: 1029 });
// Private simulation geometry is deliberately exercised, as in play-control-test.ts.
const sim = game as any;
test('playable possession uses the shared forehand blade geometry, not a puck glued between the skates', () => {
  const a = sim.skaters(0, false)[0];
  for (const hand of [-1, 1]) {
    Object.assign(a, { x: 25, y: 15, fa: .3, hand, vx: 3, vy: 1, act: null, manual: false, boardPlay: false, protect: false });
    Object.assign(sim.puck, { carrier: a, dead: false });
    sim.puckStep();
    const o = carryOffset(hand as 1 | -1, sim.tau, Math.hypot(a.vx, a.vy), a.id.length);
    const expected = bladePoint(a.x, a.y, a.fa, o.forward, o.lateral);
    assert.ok(Math.hypot(sim.puck.x - expected.x, sim.puck.y - expected.y) < 1e-9);
  }
});
test('an accurate pass launches from the actual blade toward its receiver, not along a line through the passer body', () => {
  const [a, receiver] = sim.skaters(0, false);
  Object.assign(a, { x: 20, y: 15, fa: 0, vx: 0, vy: 0, manual: false });
  Object.assign(receiver, { x: 30, y: 15, vx: 0, vy: 0 });
  Object.assign(sim.puck, { carrier: a, x: 21, y: 15.6, icing: null });
  sim.gauss = () => 0;
  const start = { x: sim.puck.x, y: sim.puck.y };
  sim.passTo(a, receiver, false, .5);
  const p = sim.puck, t = (receiver.x - start.x) / p.vx;
  assert.equal(p.carrier, null);
  assert.ok(t > 0);
  assert.ok(Math.abs(start.y + p.vy * t - receiver.y) < 1e-9);
  assert.deepEqual({ x: p.x, y: p.y }, start, 'release must not teleport the puck to the passer body');
});
console.log(`\n${passed} gameplay realism tests passed`);
