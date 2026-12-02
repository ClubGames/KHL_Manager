// npx tsx scripts/hockey-upgrade-test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fatigueExecution, roleDecisions, supportRoleCost, COACH_PLANS, coachPlanOf, shiftWarning } from '../src/game/hockeyIQ';
import { buildMatchReview } from '../src/game/matchReview';
import { GameSim } from '../src/game/engine';
import { PlayRink } from '../src/game/playRink';
import { parseRosterText } from '../src/game/roster';
import type { GameEvent, GameResult } from '../src/types';
const r = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
const [home, away] = r.teams, P = r.players;
const game = new PlayRink({ home, away, players: P, lineups: [home.lineup, away.lineup], userSide: null, kind: 'reg', seed: 71, periodMinutes: 3 });
const sim = game as any;
for (const id of Object.keys(COACH_PLANS) as (keyof typeof COACH_PLANS)[]) {
  const before = JSON.stringify(sim.puck), time = game.tau;
  game.setCoachPlan(0, id);
  assert.equal(coachPlanOf(COACH_PLANS[id].forecheck, game.attackStyle[0]), id);
  assert.equal(game.forecheck[0], COACH_PLANS[id].forecheck === 'aggressive' ? 1 : COACH_PLANS[id].forecheck === 'trap' ? -1 : 0);
  assert.equal(JSON.stringify(sim.puck), before); assert.equal(game.tau, time, 'bench action cannot advance the clock');
}
assert.deepEqual(fatigueExecution(1), { reaction: 1, passError: 1, shotError: 1 });
for (let e = 0; e < 1; e += .01) {
  const a = fatigueExecution(e), b = fatigueExecution(e + .01);
  assert.ok(a.reaction >= b.reaction && a.passError >= b.passError && a.shotError >= b.shotError);
}
for (const e of [-10, 10, NaN, Infinity]) assert.ok(Object.values(fatigueExecution(e)).every(Number.isFinite));
assert.ok(shiftWarning(.2)); assert.equal(shiftWarning(.8), null);
assert.ok(roleDecisions('sniper').shot > roleDecisions('twoWay').shot);
assert.ok(supportRoleCost('power', 53, 15) < supportRoleCost('sniper', 53, 15));
assert.ok(supportRoleCost('sniper', 48, 15) < supportRoleCost('power', 48, 15));
// Actual pass launch: the same random error spreads farther with tired hands;
// velocity still starts from the puck and no teleport is introduced.
const [passer, receiver] = sim.skaters(0, false);
Object.assign(passer, { x: 20, y: 15, fa: 0, manual: false });
Object.assign(receiver, { x: 30, y: 15, vx: 0, vy: 0 });
sim.gauss = () => 1;
const launch = (energy: number) => {
  passer.energy = energy;
  Object.assign(sim.puck, { carrier: passer, x: 20.8, y: 15.4, dead: false });
  sim.passTo(passer, receiver, false);
  assert.equal(sim.puck.x, 20.8); assert.equal(sim.puck.y, 15.4);
  return Math.atan2(sim.puck.vy, sim.puck.vx);
};
const base = Math.atan2(15 - 15.4, 30 - 20.8);
assert.ok(Math.abs(launch(.1) - base) > Math.abs(launch(1) - base));
// Role-aware real position assignment, with equal travel distances.
const forwards = sim.skaters(0, false).filter((a: any) => !a.kindD).slice(0, 2);
assert.equal(forwards.length, 2);
for (const a of forwards) Object.assign(a, { x: 49, y: 15, spot: -1 });
forwards[0].arch = 'sniper'; forwards[1].arch = 'power'; sim.zoneIn[0] = true;
sim.assign(forwards, [{ x: 53, y: 15 }, { x: 48, y: 15 }], 0, .9, true);
assert.equal(forwards[1].spot, 0); assert.equal(forwards[0].spot, 1);
console.log('✓ real rink: atomic coach plans, no clock/puck mutation, tired-pass execution and role-aware net/slot assignments');
const ice = [home.lineup.F[0].concat(home.lineup.D[0]), away.lineup.F[0].concat(away.lineup.D[0])] as GameEvent['ice'];
const shooter = home.lineup.F[0][0]!;
const events: GameEvent[] = [0, 1, 2].map(i => ({ sec: i * 10, period: 1, time: `00:${i}0`, type: 'shot', team: home.id, player: shooter, x: 85, y: 50, zone: 'slot', xg: .2, strength: 'EV', ice, text: 'Сейв' }));
events.push({ ...events[0], sec: 50, type: 'goal', player: home.lineup.F[0][1]!, xg: .1 });
events.push({ ...events[0], sec: 60, strength: 'SO', xg: 1 });
const result = { home: home.id, away: away.id, events } as GameResult;
const before = JSON.stringify(result);
const report = buildMatchReview(result, P);
assert.equal(report.conclusions.length, 3);
assert.ok(Math.abs(report.totals[0] - .7) < 1e-9);
assert.equal(report.creators.find(c => c.id === shooter)?.goals, 0);
assert.equal(report.units.length, 6);
assert.ok(report.units.every(u => u.samples === 4));
assert.ok(report.units.some(u => u.kind === 'five' && u.ids.length === 5));
assert.ok(report.moments.every(e => e.strength !== 'SO'));
assert.equal(report.moments[0].type, 'goal');
assert.equal(JSON.stringify(result), before);
const old = buildMatchReview({ ...result, events: events.map(e => ({ ...e, ice: undefined, strength: undefined })) }, P);
assert.equal(old.units.length, 0, 'old records cannot invent line combinations');
assert.equal(buildMatchReview({ ...result, events: [] }, P).conclusions.length, 3);
assert.equal(buildMatchReview({ ...result, events: [] }, P).totals[0], 0);
assert.equal(buildMatchReview({ ...result, events: [{ ...events[0], strength: 'PP' }] }, P).units.length, 0);
console.log('✓ report: three evidence-based conclusions, exact EV trios/pairs/fives, no shootout xG, old/empty records and no input mutation');

// Metadata is a value snapshot, not a reference to later bench decisions.
const books = new GameSim(home, away, P); books.beginPlayed('reg');
const systems: NonNullable<GameEvent['systems']> = [{ forecheck: 'aggressive', style: 'shoot' }, { forecheck: 'trap', style: 'cycle' }];
const missed = books.recordPlayed(10, { type: 'shot', side: 0, shooter, goalie: away.lineup.starterG, outcome: 'miss', assists: [], strength: 'EV', shotType: 'wrist', x: 83, y: 50, xg: .15, zone: 'slot', ice: ice!, systems });
assert.equal(missed?.type, 'miss'); assert.equal(missed?.xg, .15);
assert.equal(books.shots[0], 0, 'a missed attempt must not become a shot on goal');
assert.equal(books.shotMap.length, 1);
assert.deepEqual(missed?.systems, systems);
systems[0].forecheck = 'trap';
assert.equal(missed?.systems?.[0].forecheck, 'aggressive', 'caller mutation must not rewrite the recorded snapshot');
books.setForecheck(0, 'trap');
assert.equal(missed?.systems?.[0].forecheck, 'aggressive');
const tactical = buildMatchReview({ ...result, events: [missed!] }, P);
assert.equal(tactical.systems.length, 2);
assert.equal(tactical.systems[0].for, .15); assert.equal(tactical.systems[1].against, .15);
assert.equal(buildMatchReview({ ...result, events: events.map(e => ({ ...e, systems: undefined })) }, P).systems.length, 0);
console.log('✓ tactics provenance, old-save fallback, missed shots retained without inflating shots-on-goal');
