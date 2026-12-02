import type { GameState, TeamFocus } from '../types';
import { TEAM_FOCUS, ensureTeamManagement } from './coaching';

export const TRAINING_WEEKS: { label: string; days: TeamFocus[] }[] = [
  { label: 'Восстановительная неделя', days: ['recovery', 'recovery', 'recovery', 'balanced', 'balanced', 'recovery', 'recovery'] },
  { label: 'Сыграть сочетания', days: ['chemistry', 'chemistry', 'chemistry', 'recovery', 'chemistry', 'balanced', 'recovery'] },
  { label: 'Большинство к матчу', days: ['special', 'special', 'special', 'recovery', 'balanced', 'balanced', 'recovery'] },
  { label: 'Развитие молодёжи', days: ['skills', 'skills', 'skills', 'recovery', 'skills', 'balanced', 'recovery'] },
];
export function setTrainingWeek(s: GameState, days: TeamFocus[] | null): string | null {
  if (s.phase === 'offseason') return 'Недельный цикл доступен в сезоне и плей-офф.';
  const t = s.teams[s.userTeamId];
  if (days === null) { delete t.weeklyTraining; if (t.management) t.management.lastAction = 'Недельный цикл выключен. Текущий фокус сохранён.'; return null; }
  if (days.length !== 7 || days.some(f => !Object.prototype.hasOwnProperty.call(TEAM_FOCUS, f))) return 'Нужны семь корректных тренировочных дней.';
  const m = ensureTeamManagement(t);
  t.weeklyTraining = { days: [...days], cursor: 0 };
  m.lastAction = 'Сохранён повторяющийся цикл на 7 календарных дней.';
  if (m.focus !== days[0]) { m.focus = days[0]; m.focusDays = 0; }
  return null;
}
export function weeklyRecovery(days: TeamFocus[]) { return days.reduce((sum, day) => sum + TEAM_FOCUS[day].recovery, 0); }
