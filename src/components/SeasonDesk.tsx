import { useState } from 'react';
import type { Game, GameState, TeamFocus } from '../types';
import { COACH_PLANS, trainingReadiness, type CoachPlanId } from '../game/hockeyIQ';
import { decisionReview, opponentBrief } from '../game/seasonAssistant';
import { TEAM_FOCUS } from '../game/coaching';
import { TRAINING_WEEKS, weeklyRecovery } from '../game/weeklyTraining';
import { ATTACK_STYLE_INFO, FORECHECK_INFO, calcDefenseChemistry, calcForwardChemistry } from '../game/chemistry';
import { Button, Panel } from './ui';

type ActionResult = string | null;
export function OpponentPreparation({ state: s, game, onPlan }: { state: GameState; game: Game; onPlan: (game: number, plan: CoachPlanId) => ActionResult }) {
  const [notice, setNotice] = useState('');
  const opponent = game.home === s.userTeamId ? game.away : game.home;
  const report = opponentBrief(s, opponent), t = s.teams[s.userTeamId];
  return <Panel title={`Подготовка к сопернику · ${s.teams[opponent].short}`}>
    <div className="space-y-3 text-xs" data-opponent-preparation>
      <p>Последние протоколы: {report.games}/8 матчей · попыток {report.attempts}. {report.located ? `Из слота и с пятака: ${report.slot}/${report.located} попыток с известной зоной.` : 'Зоны бросков пока не записаны.'}</p>
      <p>{report.systems ? `Высокий прессинг: ${report.aggressive}/${report.systems} записанных установок на собственных попытках.` : 'Нет записанных установок соперника.'}</p>
      <ul>{report.threats.map(([id, xg]) => <li key={id}>{s.players[id]?.name ?? id} · {xg.toFixed(2)} xG собственных попыток</li>)}</ul>
      {report.missingXg > 0 && <p className="text-amber">Без записанного xG: {report.missingXg} попыток; в лидерах учтены только доступные значения.</p>}
      <p className="text-ice">{report.reason}</p><p className="text-muted">{report.caveat}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{(Object.keys(COACH_PLANS) as CoachPlanId[]).map(id => {
        const p = COACH_PLANS[id], selected = t.tactics?.forecheck === p.forecheck && t.tactics?.style === p.style;
        return <button type="button" key={id} aria-pressed={selected} disabled={game.played} onClick={() => setNotice(onPlan(game.id, id) ?? `Применён план «${p.label}».`)} className={`border rounded p-2 text-left ${selected ? 'border-ice bg-ice/10' : 'border-line'}`}>
          <b>{p.label}{report.plan === id ? ' · рекомендация' : ''}</b><span className="block">{p.benefit}</span><span className="block text-amber">Риск: {p.risk}</span>
        </button>;
      })}</div>
      <p className="text-muted">Меняет действующий форчекинг и стиль атаки, не даёт скрытого бонуса против клуба. План сохраняется и после матча, пока вы его не измените.</p>
      {notice && <p role="status">{notice}</p>}
    </div>
  </Panel>;
}

export function TrainingWeekPanel({ state: s, onSave }: { state: GameState; onSave: (days: TeamFocus[] | null) => ActionResult }) {
  const t = s.teams[s.userTeamId];
  const [draft, setDraft] = useState<TeamFocus[]>(() => [...(t.weeklyTraining?.days ?? TRAINING_WEEKS[0].days)]);
  const [notice, setNotice] = useState('');
  const report = t.trainingReport;
  return <Panel title="Тренировочная неделя · 7 календарных дней">
    <div className="text-xs space-y-3" data-training-week>
      <p>Повторяющийся цикл начиная с ближайшего календарного шага. Это расписание существующей подготовки, а не второй набор бонусов.</p>
      <div className="flex flex-wrap gap-2">{TRAINING_WEEKS.map(w => <Button key={w.label} size="sm" onClick={() => setDraft([...w.days])}>{w.label}</Button>)}</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{draft.map((f, i) => <label key={i} className="min-w-0">День {i + 1}
        <select aria-label={`Тренировка, день ${i + 1}`} value={f} onChange={e => setDraft(days => days.map((x, k) => k === i ? e.target.value as TeamFocus : x))} className="block w-full bg-panel2 border border-line rounded p-2 mt-1">
          {(Object.keys(TEAM_FOCUS) as TeamFocus[]).map(key => <option key={key} value={key}>{TEAM_FOCUS[key].label}</option>)}
        </select><span className="block text-muted mt-1">{TEAM_FOCUS[f].description}</span>
      </label>)}</div>
      <p>Свежесть полевых на игровом льду: до {Math.round(trainingReadiness(t.management?.load) * 100)}%. При нагрузке выше 50 снижается потолок восстановления сил; максимум −12% при нагрузке 100.</p>
      <p>Плановое снижение нагрузки за цикл: до {weeklyRecovery(draft)} ед., без учёта матчей (+8 за матч) и нижней границы 0. Чем больше занятий, тем меньше отдыха.</p>
      <p className="text-muted">Атака, оборона и спецбригады набирают полный эффект за 3 дня подряд. Смена направления сбрасывает подготовку. XP навыков U23 реализуется существующим недельным шагом индивидуального развития (профиль выбирается в составе); взрослые не получают бесплатных очков навыков.</p>
      <div className="flex flex-wrap gap-2"><Button disabled={s.phase === 'offseason'} onClick={() => setNotice(onSave(draft) ?? 'Недельный цикл сохранён. Награда при выборе не начисляется.')}>Сохранить неделю</Button>
        <Button disabled={!t.weeklyTraining} onClick={() => setNotice(onSave(null) ?? 'Автоцикл выключен; сохранён текущий ручной фокус.')}>Ручной режим</Button></div>
      <p data-training-active>{t.weeklyTraining ? `Цикл включён · следующий день ${t.weeklyTraining.cursor + 1}` : 'Ручная подготовка · недельный цикл выключен'}</p>
      {report && <p data-training-outcome>Последний календарный шаг: {report.sessions} дн. · нагрузка {report.loadBefore.toFixed(0)} → {report.loadAfter.toFixed(0)} · занятий сыгранности {report.chemistrySessions} · суммарно U23 +{report.youthXp.toFixed(1)} XP.</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  </Panel>;
}

export function ChemistryWorkshop({ state: s }: { state: GameState }) {
  const t = s.teams[s.userTeamId];
  return <Panel title="Химия сочетаний · привычки и сыгранность"><div className="space-y-3 text-xs" data-chemistry-workshop>
    <p>Диспетчер чаще ищет снайпера; силовик занимает пятак. Сыгранность немного улучшает выбор партнёра и точность паса на игровом льду, но не отменяет перекрытые линии и решения контроллера.</p>
    {[...t.lineup.F.map(ids => ({ ids, kind: 'F' })), ...t.lineup.D.map(ids => ({ ids, kind: 'D' }))].map(({ ids, kind }, i) => {
      const c = kind === 'F' ? calcForwardChemistry(ids, s.players, t.chemGP, t.chemPractice) : calcDefenseChemistry(ids, s.players, t.chemGP, t.chemPractice);
      return <div key={i} className="border-t border-line pt-2"><b>{kind === 'F' ? 'Тройка' : 'Пара'}: {ids.map(id => s.players[id ?? '']?.name ?? '—').join(' / ')}</b>
        <p>{c.roles.map(r => r.label).join(' · ')}</p><p>Химия {c.score > 0 ? '+' : ''}{c.score} · игр вместе {c.gamesTogether} · {c.summary}</p></div>;
    })}
    <p className="text-muted">Новые сочетания осваиваются отдельно: сыгранность прежней тройки не переносится на нового партнёра. Тренировки не записываются как сыгранные матчи. Бонус ограничен; точный состав важнее суммы рейтингов.</p>
  </div></Panel>;
}

export function DecisionReviewPanel({ state: s, onMark }: { state: GameState; onMark: () => ActionResult }) {
  const [index, setIndex] = useState(0);
  const review = decisionReview(s, index);
  const history = [...(s.teams[s.userTeamId].decisionLog ?? [])].reverse().filter(d => d.season === s.league.season);
  const [notice, setNotice] = useState('');
  const fmt = (m: { xf: number; xa: number; games: number; samples: number; missing: number; coveredGames: number }) => `${m.games} матч. (с xG: ${m.coveredGames}) · xG ${m.xf.toFixed(2)} / ${m.xa.toFixed(2)} · событий ${m.samples} · без xG ${m.missing}`;
  return <Panel title="Помощник · проверка решений"><div className="text-xs space-y-3" data-decision-review>
    <p>После перестановки состава отметьте точку сравнения. Новая подготовка и применение предматчевого плана отмечаются автоматически. Сравниваем до пяти матчей до и после выбранной точки.</p>
    <Button onClick={() => { setIndex(0); setNotice(onMark() ?? 'Состав и установки отмечены. Ждём новых матчей.'); }}>Отметить решение сейчас</Button>
    {history.length > 0 && <label className="block">Контрольная точка<select aria-label="Контрольная точка" className="block bg-panel2 border border-line rounded p-2 w-full mt-1" value={index} onChange={e => setIndex(Number(e.target.value))}>{history.map((d, i) => <option value={i} key={i}>День {d.day + 1}: {d.label}</option>)}</select></label>}
    {review ? <><p><b>{review.decision.label}</b> · день {review.decision.day + 1}</p>
      <p>Снимок: {FORECHECK_INFO[review.decision.tactics.forecheck].short} · {ATTACK_STYLE_INFO[review.decision.tactics.style].short} · подготовка «{TEAM_FOCUS[review.decision.focus].label}».</p>
      {review.decision.trainingWeek && <p>Неделя в точке: {review.decision.trainingWeek.map(f => TEAM_FOCUS[f].label).join(' → ')}.</p>}
      <p>До: {fmt(review.before)}</p><p>После: {fmt(review.after)}</p>
      <p data-decision-verdict>{review.ready ? `Изменение баланса xG за матч: ${review.delta! >= 0 ? '+' : ''}${review.delta!.toFixed(2)}. ${Math.abs(review.delta!) < .15 ? 'Выраженного сдвига нет.' : 'Это повод просмотреть эпизоды, а не окончательный вердикт.'}` : 'Недостаточно данных: нужно минимум 3 матча и 20 событий с xG с каждой стороны сравнения, без пробелов в xG и пустых протоколов.'}</p>
      <details><summary className="cursor-pointer">Сочетания из контрольной точки</summary><ul className="space-y-2 mt-2">{review.units.map((u, i) => <li key={i}>{u.ids.map(id => s.players[id]?.name ?? id).join(' / ')}<br />До: {fmt(u.before)}<br />После: {fmt(u.after)}{Math.min(u.before.samples, u.after.samples) < 10 ? ' · малая выборка' : ''}</li>)}</ul></details>
      <p className="text-muted">{review.caution} Для сочетаний показаны только события при всех отмеченных партнёрах на льду; число матчей — окно наблюдения, не матчи участия.</p>
    </> : <p>Контрольных точек пока нет. Старые решения не восстанавливаются задним числом.</p>}
    {notice && <p role="status">{notice}</p>}
  </div></Panel>;
}
