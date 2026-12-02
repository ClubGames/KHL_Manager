import type { AttackStyle, ForecheckStyle, GameEvent, GameResult, Player } from '../types';

export interface UnitReview { ids: string[]; side: 0 | 1; kind: 'F' | 'D' | 'five'; for: number; against: number; samples: number }
export interface SystemReview { side: 0 | 1; forecheck: ForecheckStyle; style: AttackStyle; for: number; against: number; samples: number }
/** Read only the played record. No random scouting advice or inferred tactical causality. */
export function buildMatchReview(result: GameResult, players: Record<string, Player>, names: [string, string] = [result.home, result.away]) {
  const shots = result.events.filter(e => ['goal', 'shot', 'miss'].includes(e.type) && e.strength !== 'SO' && (e.team === result.home || e.team === result.away));
  const missingXg = shots.filter(e => !Number.isFinite(e.xg)).length;
  const totals: [number, number] = [0, 0], danger: [number, number] = [0, 0];
  const creators = new Map<string, { id: string; xg: number; goals: number; shots: number }>();
  const units = new Map<string, UnitReview>();
  const systems = new Map<string, SystemReview>();
  for (const e of shots) {
    const side = e.team === result.home ? 0 : 1;
    const xg = Number.isFinite(e.xg) ? Math.max(0, Math.min(1, e.xg!)) : 0;
    totals[side] += xg; if (xg >= .12) danger[side]++;
    if (e.player) {
      const c = creators.get(e.player) ?? { id: e.player, xg: 0, goals: 0, shots: 0 };
      c.xg += xg; c.shots++; if (e.type === 'goal') c.goals++; creators.set(e.player, c);
    }
    // Compare exact on-ice combinations at EV only; no fictional TOI/per-60 rates.
    if (e.strength !== 'EV' || !Number.isFinite(e.xg)) continue;
    for (const team of [0, 1] as const) {
      const t = e.systems?.[team];
      if (!t || !['aggressive', 'balanced', 'trap'].includes(t.forecheck) || !['shoot', 'balanced', 'cycle'].includes(t.style)) continue;
      const key = `${team}/${t.forecheck}/${t.style}`;
      const row = systems.get(key) ?? { side: team, ...t, for: 0, against: 0, samples: 0 };
      if (side === team) row.for += xg; else row.against += xg;
      row.samples++; systems.set(key, row);
    }
    for (const team of [0, 1] as const) for (const kind of ['F', 'D', 'five'] as const) {
      const ids = [...new Set((e.ice?.[team] ?? []).filter((id): id is string => !!id && !!players[id] && players[id].position !== 'G' && (kind === 'five' || (kind === 'D' ? players[id].position === 'D' : players[id].position !== 'D'))))].sort();
      if (ids.length !== (kind === 'D' ? 2 : kind === 'F' ? 3 : 5)) continue;
      const key = `${team}/${kind}/${ids.join('|')}`;
      const u = units.get(key) ?? { ids, side: team, kind, for: 0, against: 0, samples: 0 };
      if (side === team) u.for += xg; else u.against += xg;
      u.samples++; units.set(key, u);
    }
  }
  const conclusions: string[] = [];
  if (!shots.length) conclusions.push('Нет записанных бросковых событий: выводы о качестве моментов недоступны.');
  else {
    const lead = totals[0] >= totals[1] ? 0 : 1, name = names[lead];
    conclusions.push(Math.abs(totals[0] - totals[1]) < .25 ? `Качество моментов близкое: xG ${totals[0].toFixed(2)}:${totals[1].toFixed(2)}.` : `Перевес по качеству моментов у ${name}: xG ${totals[0].toFixed(2)}:${totals[1].toFixed(2)}.`);
  }
  const unrewarded = [...creators.values()].filter(c => c.goals === 0 && c.xg >= .25).sort((a, b) => b.xg - a.xg || a.id.localeCompare(b.id))[0];
  conclusions.push(unrewarded ? `${players[unrewarded.id]?.name ?? unrewarded.id} создал ${unrewarded.xg.toFixed(2)} xG без гола. Не оценивайте его матч только по очкам.` : `Опасные броски (xG ≥ 0,12): ${danger[0]}:${danger[1]}.`);
  const pairs = [...units.values()].filter(u => u.kind === 'D' && u.samples >= 3).sort((a, b) => (b.against - b.for) - (a.against - a.for) || a.ids.join().localeCompare(b.ids.join()));
  const weak = pairs.find(u => u.against - u.for >= .3);
  conclusions.push(weak ? `Проверьте пару ${weak.ids.map(id => players[id]?.name ?? id).join(' / ')}: xG при ней ${weak.for.toFixed(2)}–${weak.against.toFixed(2)} (${weak.samples} бросковых событий). Это сигнал для разбора, не доказательство вины.` : 'Для выводов о тактике сравните несколько матчей: один результат не доказывает эффективность установки.');
  const ranked = [...shots].sort((a, b) => (b.xg ?? 0) - (a.xg ?? 0) || a.sec - b.sec);
  const chosen = new Set([...ranked.filter(e => e.type === 'goal').slice(0, 3), ...ranked.filter(e => e.type !== 'goal').slice(0, 3)]);
  for (const e of ranked) { if (chosen.size >= 6) break; chosen.add(e); }
  const moments = [...chosen].sort((a, b) => Number(b.type === 'goal') - Number(a.type === 'goal') || (b.xg ?? 0) - (a.xg ?? 0) || a.sec - b.sec);
  return { systems: [...systems.values()], missingXg, conclusions: conclusions.slice(0, 3), totals, danger, creators: [...creators.values()].sort((a, b) => b.xg - a.xg).slice(0, 5), units: [...units.values()].sort((a, b) => b.samples - a.samples).slice(0, 16), moments };
}
export function reviewEventKey(e: GameEvent) { return `${e.period}/${e.sec}/${e.type}/${e.player ?? ''}`; }
