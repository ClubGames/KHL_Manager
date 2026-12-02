import type { AttackStyle, ForecheckStyle } from '../types';
import type { Archetype } from './playStyle';

const unit = (x: number) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 1));
/** Energy changes execution, not puck physics or the chosen controller input. */
export function fatigueExecution(energy: number) {
  const tired = (1 - unit(energy)) ** 2;
  return { reaction: 1 + .65 * tired, passError: 1 + .8 * tired, shotError: 1 + .6 * tired };
}
export function roleDecisions(role: Archetype) {
  return {
    shot: role === 'sniper' ? 1.22 : role === 'dangler' ? .9 : role === 'stayHome' ? .78 : 1,
    pass: role === 'dangler' || role === 'twoWay' ? .85 : role === 'sniper' ? 1.12 : 1,
    netFront: role === 'power' ? -3 : role === 'sniper' ? -.8 : 0,
    slot: role === 'sniper' ? -2.5 : role === 'dangler' ? -.8 : 0,
  };
}
/** Metres added to assignment cost; distances still dominate over long detours. */
export function supportRoleCost(role: Archetype, x: number, y: number): number {
  const r = roleDecisions(role);
  return x > 52 && Math.abs(y - 15) < 3 ? r.netFront
    : x > 45 && x < 52 && Math.abs(y - 15) < 6 ? r.slot : 0;
}
export type CoachPlanId = 'balance' | 'pressure' | 'control' | 'safe';
export const COACH_PLANS: Record<CoachPlanId, { label: string; benefit: string; risk: string; forecheck: ForecheckStyle; style: AttackStyle; breakout: number }> = {
  balance: { label: 'Баланс', benefit: 'Поддержка атаки без постоянного риска.', risk: 'Меньше давления на первый пас соперника.', forecheck: 'balanced', style: 'balanced', breakout: 0 },
  pressure: { label: 'Высокий прессинг', benefit: 'Больше давления и быстрых бросков после отбора.', risk: 'Провал первой линии открывает пространство за спиной.', forecheck: 'aggressive', style: 'shoot', breakout: 1 },
  control: { label: 'Контроль шайбы', benefit: 'Поддержка короткого паса и поиск позиции в зоне.', risk: 'Передержка позволяет обороне закрыть бросок.', forecheck: 'balanced', style: 'cycle', breakout: 2 },
  safe: { label: 'Закрыть центр', benefit: 'Компактная средняя зона и надёжный выход.', risk: 'Меньше игроков в глубине атаки.', forecheck: 'trap', style: 'balanced', breakout: 2 },
};
export function coachPlanOf(forecheck: ForecheckStyle, style: AttackStyle): CoachPlanId | undefined {
  return (Object.keys(COACH_PLANS) as CoachPlanId[]).find(k => COACH_PLANS[k].forecheck === forecheck && COACH_PLANS[k].style === style);
}
export const shiftWarning = (energy: number) => energy < .3 ? 'Смена затянулась: точность и реакция заметно хуже. Смените пятёрку при безопасном выходе.'
  : energy < .5 ? 'Пятёрка устала: готовьте смену, не оставляйте шайбу сопернику перед воротами.' : null;

/** Calendar overload limits how fresh a skater can be during a match. Neutral for old/quick-play teams. */
export function trainingReadiness(load = 0): number {
  const safe = Number.isFinite(load) ? load : 0;
  return 1 - .12 * Math.max(0, Math.min(1, (safe - 50) / 50));
}
