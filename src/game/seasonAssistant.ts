import type { Game, GameState } from '../types';
import { COACH_PLANS, type CoachPlanId } from './hockeyIQ';
import { getTeamTactics } from './chemistry';

/** Only played, retained protocols. Never infer a club's tendencies from its rating. */
export function recordedGames(s: GameState, team: string): Game[] {
  return s.schedule.flat().filter(g => g.played && g.result && (g.home === team || g.away === team)).sort((a, b) => a.day - b.day || a.id - b.id);
}
const attempts = (g: Game) => (g.result?.events ?? []).filter(e => ['shot', 'goal', 'miss'].includes(e.type) && e.strength !== 'SO');
export function opponentBrief(s: GameState, opponent: string) {
  const games = recordedGames(s, opponent).slice(-8);
  const shots = games.flatMap(attempts).filter(e => e.team === opponent);
  const located = shots.filter(e => e.zone);
  const slot = located.filter(e => e.zone === 'slot' || e.zone === 'crease').length;
  const missingXg = shots.filter(e => !Number.isFinite(e.xg)).length;
  const creators = new Map<string, number>();
  for (const e of shots) if (e.player && Number.isFinite(e.xg)) creators.set(e.player, (creators.get(e.player) ?? 0) + e.xg!);
  const systems = games.flatMap(g => attempts(g).filter(e => e.team === opponent).map(e => e.systems?.[g.home === opponent ? 0 : 1]).filter(t => !!t));
  const aggressive = systems.filter(t => t.forecheck === 'aggressive').length;
  const plan: CoachPlanId = located.length >= 12 && slot / located.length >= .4 ? 'safe' : systems.length >= 12 && aggressive / systems.length >= .5 ? 'control' : 'balance';
  return { games: games.length, missingXg, attempts: shots.length, located: located.length, slot, systems: systems.length, aggressive, plan,
    reason: plan === 'safe' ? 'Часто бросают из слота и с пятака: попробуйте закрыть центр.' : plan === 'control' ? 'В записанных атаках часто включали высокий прессинг: попробуйте короткую поддержку паса.' : 'Убедительного сигнала для специального плана нет. Начните с баланса.',
    threats: [...creators].sort((a, b) => b[1] - a[1]).slice(0, 3),
    caveat: 'Выходы из зоны и потери протокол не фиксирует: по ним советов нет. Установки показаны на бросковых событиях, а не по времени владения.' };
}

export function checkpointDecision(s: GameState, label: string) {
  const t = s.teams[s.userTeamId];
  t.decisionLog = [...(t.decisionLog ?? []), { season: s.league.season, day: s.day, label: label.slice(0, 150), playedIds: recordedGames(s, t.id).map(g => g.id), tactics: { ...getTeamTactics(t) }, focus: t.management?.focus ?? 'balanced', trainingWeek: t.weeklyTraining ? [...t.weeklyTraining.days] : undefined, units: [...t.lineup.F, ...t.lineup.D].map(ids => ids.filter((id): id is string => !!id).sort()) }].slice(-12);
}
export function prepareForOpponent(s: GameState, gameId: number, plan: CoachPlanId): string | null {
  const g = s.schedule.flat().find(g => g.id === gameId);
  if (!g || g.played || g.day < s.day || (g.home !== s.userTeamId && g.away !== s.userTeamId)) return 'Этот матч уже недоступен для подготовки.';
  if (!Object.prototype.hasOwnProperty.call(COACH_PLANS, plan)) return 'Неизвестный план.';
  const t = s.teams[s.userTeamId], p = COACH_PLANS[plan];
  const current = getTeamTactics(t);
  if (current.forecheck === p.forecheck && current.style === p.style) return null;
  t.tactics = { ...current, forecheck: p.forecheck, style: p.style };
  if (t.management) t.management.lastAction = `План против ${s.teams[g.home === t.id ? g.away : g.home].short}: ${p.label}. ${p.risk}`;
  checkpointDecision(s, `Против ${s.teams[g.home === t.id ? g.away : g.home].short}: ${p.label}`);
  return null;
}

function metrics(games: Game[], team: string, unit?: string[]) {
  let xf = 0, xa = 0, samples = 0, missing = 0;
  const covered = new Set<number>();
  for (const g of games) for (const e of attempts(g)) {
    if (e.strength !== 'EV') continue;
    if (unit) {
      const ice = e.ice?.[g.home === team ? 0 : 1] ?? [];
      if (!unit.every(id => ice.includes(id))) continue;
    }
    if (!Number.isFinite(e.xg)) { missing++; continue; }
    if (e.team !== g.home && e.team !== g.away) continue;
    if (e.team === team) xf += e.xg!; else xa += e.xg!;
    samples++; covered.add(g.id);
  }
  return { xf, xa, samples, missing, games: games.length, coveredGames: covered.size };
}
export function decisionReview(s: GameState, index = 0) {
  const t = s.teams[s.userTeamId], decision = [...(t.decisionLog ?? [])].reverse().filter(d => d.season === s.league.season)[index];
  if (!decision) return null;
  const games = recordedGames(s, t.id);
  const before = games.filter(g => decision.playedIds.includes(g.id)).slice(-5);
  const after = games.filter(g => !decision.playedIds.includes(g.id)).slice(0, 5);
  const a = metrics(before, t.id), b = metrics(after, t.id);
  const ready = a.coveredGames >= 3 && b.coveredGames >= 3 && a.coveredGames === a.games && b.coveredGames === b.games && a.missing === 0 && b.missing === 0 && a.samples >= 20 && b.samples >= 20;
  const unitRows = decision.units.filter(u => u.length === 2 || u.length === 3).map(ids => ({ ids, before: metrics(before, t.id, ids), after: metrics(after, t.id, ids) }));
  return { decision, before: a, after: b, ready, units: unitRows,
    delta: ready ? (b.xf - b.xa) / b.games - (a.xf - a.xa) / a.games : null,
    caution: 'Наблюдение, не причинный эффект. Разные соперники, составы и другие решения влияют на результат. Только EV и записанный xG; не на 60 минут. Потери не сравниваются: их нет в протоколе.' };
}
