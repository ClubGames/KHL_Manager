import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { CoachPlan } from '../../src/components/CoachPlan';
import { MatchReview } from '../../src/components/MatchReview';
import { COACH_PLANS, type CoachPlanId } from '../../src/game/hockeyIQ';
import { parseRosterText } from '../../src/game/roster';
import { PlayRink } from '../../src/game/playRink';
import { GameSim } from '../../src/game/engine';
import type { GameEvent, GameResult } from '../../src/types';
const r = parseRosterText(await (await fetch('/scripts/fixtures/test-roster.json')).text());
const [home, away] = r.teams;
const rink = new PlayRink({ home, away, players: r.players, lineups: [home.lineup, away.lineup], userSide: 0, kind: 'reg', seed: 14, periodMinutes: 3 });
const sim = new GameSim(home, away, r.players); sim.beginPlayed('reg');
const ice: NonNullable<GameEvent['ice']> = [[...home.lineup.F[0], ...home.lineup.D[0]], [...away.lineup.F[0], ...away.lineup.D[0]]];
for (const [i, outcome] of (['save', 'save', 'goal', 'miss'] as const).entries()) sim.recordPlayed(20 + i * 10, { type: 'shot', side: 0, shooter: home.lineup.F[0][i === 2 ? 1 : 0]!, goalie: away.lineup.starterG, outcome, assists: [], strength: 'EV', shotType: 'wrist', x: 84, y: 45 + i * 2, xg: i === 2 ? .1 : .2, zone: 'slot', ice });
sim.endPlayed(180);
const result = { ...sim.result() } as GameResult;
function Fixture() {
  const [plan, setPlan] = useState<CoachPlanId>('balance'), [replay, setReplay] = useState('');
  return <main className="max-w-3xl mx-auto p-3">
    <h1 className="font-display text-2xl">Живой хоккей · решения тренера · разбор</h1>
    <CoachPlan value={plan} energy={.24} onChange={id => { setPlan(id); rink.setCoachPlan(0, id); }} onChangeLine={() => rink.requestChange(0)} />
    <output data-plan-output>{COACH_PLANS[plan].label}</output>
    <MatchReview result={result} home={home} away={away} players={r.players} onReplay={e => setReplay(`${e.period} · ${e.time} · ${e.player}`)} />
    <output data-review-replay>{replay}</output>
  </main>;
}
(window as unknown as { hockeyUpgrade: unknown }).hockeyUpgrade = { rink, result };
createRoot(document.getElementById('root')!).render(<Fixture />);
