// Run: npx tsx scripts/faceoff-stance-test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { faceoffReadiness } from '../src/components/liveMotion';
import { PlayRink } from '../src/game/playRink';
import { RinkAI } from '../src/game/rinkAI';
import { GameSim } from '../src/game/engine';
import { parseRosterText } from '../src/game/roster';
import type { LiveFrame } from '../src/game/rinkPlayback';
const roster = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
const [home, away] = roster.teams;
let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('✓', name); };
const frame = (): LiveFrame => ({ faceoff: true, dot: { x: 50, y: 50 }, puck: { x: 50, y: 50, h: 1.3 }, skaters: [
  { id: 'c0', side: 0, pos: { x: 50 - .95 / .6, y: 50 } },
  { id: 'c1', side: 1, pos: { x: 50 + .95 / .6, y: 50 } },
  { id: 'wing', side: 0, pos: { x: 48, y: 65 } },
  { id: 'box', side: 0, box: true, pos: { x: 50, y: 50 } },
  { id: 'goalie', side: 1, goalie: true, pos: { x: 50, y: 50 } },
] });
const takers = (f: LiveFrame) => f.skaters.filter(p => faceoffReadiness(f, p.id, 0) > .9);
test('centres get ready while the puck is still in the official hand; wingers and boxed players do not', () => {
  const f = frame();
  assert.deepEqual(takers(f).map(p => p.id), ['c0', 'c1']);
  f.puck = { x: 70, y: 10, h: 0 }; // readiness follows the dot, not an obsolete puck
  assert.deepEqual(takers(f).map(p => p.id), ['c0', 'c1']);
});
test('no draw stance in play, at a distant dot, or while skating fast into position', () => {
  const f = frame();
  assert.equal(faceoffReadiness({ ...f, faceoff: false }, 'c0', 0), 0);
  assert.equal(faceoffReadiness({ ...f, dot: { x: 10, y: 10 } }, 'c0', 0), 0);
  assert.equal(faceoffReadiness(f, 'c0', 2), 0);
  const half = faceoffReadiness(f, 'c0', .925);
  assert.ok(Math.abs(half - .5) < 1e-9, 'speed gate eases, rather than a binary snap');
});
test('mirroring, puck height and frame order do not change who takes the draw', () => {
  const f = frame(), mirror = (p: { x: number; y: number }) => ({ x: 100 - p.x, y: p.y });
  const flipped = { ...f, dot: mirror(f.dot!), puck: { ...mirror(f.puck), h: 3 }, skaters: [...f.skaters].reverse().map(p => ({ ...p, pos: mirror(p.pos) })) };
  assert.deepEqual(takers(flipped).map(p => p.id).sort(), ['c0', 'c1']);
  f.skaters[0].hop = .3;
  assert.equal(faceoffReadiness(f, 'c0', 0), 0, 'a man still entering the rink cannot take the draw');
});
test('played faceoffs select two centres at centre/neutral/end-zone dots and at 3-on-3 strength', () => {
  for (const kind of ['reg', 'ot3'] as const) for (const dot of [{ x: 30, y: 15 }, { x: 10.2, y: 7.8 }, { x: 49.8, y: 22.2 }, { x: 21.86, y: 7.8 }]) {
    const game = new PlayRink({ home, away, players: roster.players, lineups: [home.lineup, away.lineup], userSide: null, kind, seed: 1029 });
    const k = game as any;
    k.setupFaceoff(dot, null, false); k.record();
    const f = game.frameAt(k.tau), chosen = takers(f);
    assert.equal(chosen.length, 2, `${kind} ${JSON.stringify(dot)}`);
    assert.notEqual(chosen[0].side, chosen[1].side);
  }
});
test('the watched match uses the same draw readiness before the first drop', () => {
  const sim = new GameSim(home, away, roster.players), events = sim.simPeriod();
  const ai = new RinkAI(events, home, away, roster.players, 0, sim.sec);
  const f = ai.frameAt(0);
  assert.ok(f.faceoff);
  assert.equal(takers(f).length, 2);
});
console.log(`\n${passed} faceoff stance selection tests passed`);
