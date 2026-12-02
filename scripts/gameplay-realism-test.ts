// Run: npx tsx scripts/gameplay-realism-test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coast, steer } from '../src/game/skating';
import { CARRY_REACH, FOREHAND_OFFSET, carryOffset, bladePoint, bladeOffset, handledOffset, dekeOffset, windupOffset } from '../src/game/stickHandling';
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
test('deke paths join the held blade and normal carry without endpoint position or velocity jumps', () => {
  for (const hand of [-1, 1] as const) for (const kind of ['side', 'toe', 'between', 'spin', 'fake'] as const) {
    const carry = carryOffset(hand, 2, 5), from = { forward: .9, lateral: -hand * .65 };
    const a = dekeOffset(carry, kind, 0, hand, from), b = dekeOffset(carry, kind, 1, hand, from);
    assert.ok(Math.hypot(a.forward - from.forward, a.lateral - from.lateral) < 1e-9);
    assert.ok(Math.hypot(b.forward - carry.forward, b.lateral - carry.lateral) < 1e-9);
    const epsilon = 1e-5;
    for (const [u, endpoint] of [[epsilon, a], [1 - epsilon, b]] as const) {
      const q = dekeOffset(carry, kind, u, hand, from);
      const v = bladePoint(0, 0, q.turn, q.forward, q.lateral), e = bladePoint(0, 0, endpoint.turn, endpoint.forward, endpoint.lateral);
      assert.ok(Math.hypot(v.x - e.x, v.y - e.y) / epsilon < .01, `${kind}: nonzero endpoint velocity`);
    }
    let previous = bladePoint(0, 0, a.turn, a.forward, a.lateral);
    for (let i = 1; i <= 120; i++) {
      const q = dekeOffset(carry, kind, i / 120, hand, from);
      const next = bladePoint(0, 0, q.turn, q.forward, q.lateral);
      assert.ok(Math.hypot(next.x - previous.x, next.y - previous.y) * 120 < 9, `${kind}: unbounded path speed`);
      previous = next;
    }
  }
});
test('windup loads from either side smoothly and settles to a stable release pocket', () => {
  for (const hand of [-1, 1] as const) for (const what of ['shot', 'pass'] as const) {
    const from = { forward: 1.2, lateral: -hand * .65 };
    assert.deepEqual(windupOffset(from, 0, what, hand), from);
    const loaded = windupOffset(from, 1, what, hand);
    assert.ok(Math.abs(loaded.forward - (what === 'shot' ? .5 : .6)) < 1e-9);
    assert.ok(Math.abs(loaded.lateral - hand * FOREHAND_OFFSET) < 1e-9);
    assert.deepEqual(windupOffset(from, 10, what, hand), loaded);
    let last = from;
    for (let i = 1; i <= 30; i++) {
      const q = windupOffset(from, i / 120, what, hand);
      assert.ok(Math.hypot(q.forward - last.forward, q.lateral - last.lateral) < .14);
      last = q;
    }
  }
});
test('actual played dekes begin on the backhand and return without the old 33 cm reach jump', () => {
  const a = sim.skaters(0, false)[0];
  for (const hand of [-1, 1] as const) for (const [kind, duration] of [['side', .45], ['toe', .55], ['between', .6], ['spin', .65], ['fake', .5]] as const) {
    sim.tau = 20;
    Object.assign(a, { x: 25, y: 15, fa: .4, hand, vx: 0, vy: 0, manual: false, boardPlay: false, protect: false, act: null });
    const from = bladePoint(a.x, a.y, a.fa, 1.05, -hand * .65);
    Object.assign(sim.puck, { carrier: a, dead: false, ...from });
    sim.deke(a, 0, 0, hand, kind);
    sim.puckStep();
    assert.ok(Math.hypot(sim.puck.x - from.x, sim.puck.y - from.y) < 1e-9, `${kind}: entry jumped`);
    sim.tau += duration;
    sim.puckStep();
    const end = { x: sim.puck.x, y: sim.puck.y };
    a.act = null; sim.puckStep();
    assert.ok(Math.hypot(sim.puck.x - end.x, sim.puck.y - end.y) < 1e-9, `${kind}: recovery jumped`);
  }
});
test('actual played windups preserve the blade on entry, including long-held fast-handling passes', () => {
  const a = sim.skaters(0, false)[0];
  for (const hand of [-1, 1] as const) for (const what of ['shot', 'pass'] as const) {
    sim.tau = 30;
    Object.assign(a, { x: 25, y: 15, fa: -.6, hand, vx: 0, vy: 0, manual: false, boardPlay: false, protect: false, act: { k: 'windup', t0: 20, what } });
    const from = bladePoint(a.x, a.y, a.fa, 1.2, -hand * .65);
    Object.assign(sim.puck, { carrier: a, dead: false, ...from });
    sim.puckStep();
    assert.ok(Math.hypot(sim.puck.x - from.x, sim.puck.y - from.y) < 1e-9, 'first load frame teleported');
    for (let i = 1; i <= 30; i++) { sim.tau = 30 + i / 120; sim.puckStep(); }
    const expected = bladePoint(a.x, a.y, a.fa, what === 'shot' ? .5 : .6, hand * FOREHAND_OFFSET);
    assert.ok(Math.hypot(sim.puck.x - expected.x, sim.puck.y - expected.y) < 1e-9);
    const local = bladeOffset(a.x, a.y, a.fa, from);
    assert.ok(Math.abs(local.forward - 1.2) < 1e-9 && Math.abs(local.lateral + hand * .65) < 1e-9);
  }
});
test('a just-assigned carrier cannot start a load or deke from an obsolete distant puck', () => {
  const a = sim.skaters(0, false)[0];
  Object.assign(a, { x: 25, y: 15, fa: 0, hand: 1, vx: 0, vy: 0 });
  Object.assign(sim.puck, { carrier: a, dead: false, x: 3, y: 3 });
  const expected = carryOffset(1, sim.tau, 0, a.id.length);
  assert.deepEqual(sim.heldBlade(a), expected);
});
test('shot scoring judges the goalie angle against the actual blade, not the shooter body', () => {
  const a = sim.skaters(0, false)[0], g = sim.goalieOf(1);
  Object.assign(a, { x: 49, y: 17, fa: 0, manual: false, act: null });
  Object.assign(g, { x: 55.4, y: 15.2 });
  Object.assign(sim.puck, { carrier: a, dead: false, x: 50, y: 16.5, h: 0 });
  const original = sim.goalieOff, aim = sim.aimSpot, random = sim.rand;
  let called = false;
  sim.goalieOff = (goalie: unknown, from: unknown) => { called = true; assert.equal(from, sim.puck); return original.call(sim, goalie, from); };
  sim.aimSpot = () => ({ ty: 15.2, th: .4 }); sim.rand = () => .5;
  try { sim.shoot(a, .6, .3, null, 'wrist'); assert.ok(called, 'must evaluate a goalie in the net'); }
  finally { sim.goalieOff = original; sim.aimSpot = aim; sim.rand = random; }
});
test('only human opponents change difficulty, and a star recognizes an open shooting window sooner', () => {
  for (const difficulty of ['rookie', 'star'] as const) {
    const k = new PlayRink({ home, away, players: roster.players, lineups: [home.lineup, away.lineup], userSide: 0, kind: 'reg', difficulty, seed: 1029 });
    const p = k as any, a = p.skaters(1, false)[0];
    assert.equal(p.diffOf(p.skaters(0, false)[0]), 1, 'own AI teammates must not be buffed/nerfed');
    assert.equal(p.diffOf(a), difficulty === 'rookie' ? .75 : 1.3);
    // Side 1 attacks toward x=0; x=12 is its slot. Keep a clear shooting
    // window, identical skill and random draw; only the decision level differs.
    Object.assign(a, { x: 12, y: 15, fa: Math.PI, shoot: 72, cool: 1e9, decideAt: -1, lastPuck: -10, act: null });
    for (const o of p.skaters(0, false)) Object.assign(o, { x: 45, y: 3, vx: 0, vy: 0, stun: 0 });
    Object.assign(p.puck, { carrier: a, x: 11, y: 15.4, dead: false });
    p.laneOpen = () => true; p.bestPass = () => null; p.rand = () => .55;
    let shots = 0; p.shoot = () => { shots++; };
    p.carrierAct(a, true);
    assert.equal(shots, difficulty === 'star' ? 1 : 0, 'decision window must differ without changing player ratings');
  }
  assert.equal(sim.diffOf(sim.skaters(1, false)[0]), 1, 'AI-v-AI remains unchanged');
});
test('a scoring trajectory intercepted by a moving goalie resolves at his body, not through it', () => {
  for (const side of [0, 1]) for (const across of [0, .7]) for (const height of [.25, 1.05]) {
    const g = new PlayRink({ home, away, players: roster.players, lineups: [home.lineup, away.lineup], userSide: null, kind: 'reg', seed: 1029 });
    const p = g as any, goalie = p.goalieOf(1 - side), shooter = p.skaters(side, false)[0];
    for (const a of p.onIce()) if (!a.goalie) Object.assign(a, { x: 30, y: 2 });
    Object.assign(goalie, { x: side ? 5 : 55, y: 15, stun: 0 });
    const direction = side ? -1 : 1;
    const shot = { by: shooter, side, outcome: 'goal', t0: p.tau, from: { x: 30, y: 15 } };
    Object.assign(p.puck, { carrier: null, shot, x: goalie.x - direction * .1, y: goalie.y + across, h: height, vx: direction * 30, vy: 0, vh: 0, dead: false });
    let saves = 0;
    p.save = (keeper: unknown, target: unknown) => {
      saves++; assert.equal(keeper, goalie); assert.equal(target, shot);
      assert.equal(p.puck.x, goalie.x); assert.ok(Math.abs(p.puck.y - goalie.y) < .38);
    };
    p.puckSub(1 / 120);
    assert.equal(saves, across === 0 && height < .85 ? 1 : 0);
    assert.equal(shot.outcome, saves ? 'save' : 'goal');
  }
});
console.log(`\n${passed} gameplay realism tests passed`);
