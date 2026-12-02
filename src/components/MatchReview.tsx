import { FORECHECK_INFO, ATTACK_STYLE_INFO } from '../game/chemistry';
import { useMemo, useState } from 'react';
import type { GameEvent, GameResult, Player, Team } from '../types';
import { buildMatchReview, reviewEventKey } from '../game/matchReview';
import { ShotMap } from './ShotMap';

export function MatchReview({ result, home, away, players, onReplay }: {
  result: GameResult; home: Team; away: Team; players: Record<string, Player>;
  onReplay?: (event: GameEvent) => void;
}) {
  const review = useMemo(() => buildMatchReview(result, players, [home.short, away.short]), [result, players, home.short, away.short]);
  const [map, setMap] = useState<GameEvent | 'all' | null>(null);
  const points = map && map !== 'all' ? [{ t: (map.team === home.id ? 0 : 1) as 0 | 1, x: map.x ?? 50, y: map.y ?? 50, xg: map.xg ?? 0, zone: map.zone ?? 'perimeter' as const, outcome: map.type === 'goal' ? 'goal' as const : map.type === 'miss' ? 'miss' as const : 'save' as const, period: map.period, time: map.time, player: map.player }] : result.shotMap ?? [];
  return <section className="mt-4 w-full text-left text-xs border border-line rounded p-3 space-y-3" data-match-review aria-label="Разбор матча">
    <h3 className="font-display text-lg">Три вывода после матча</h3>
    <p className="text-muted">Разбор xG попыток, включая броски мимо; буллиты не учитываются.</p>
    {review.missingXg > 0 && <p className="text-amber">Без xG: {review.missingXg} бросков. Суммы рассчитаны только по доступным данным.</p>}
    <ol className="list-decimal pl-5 space-y-2">{review.conclusions.map((text, i) => <li key={i}>{text}</li>)}</ol>
    <details><summary className="cursor-pointer text-ice">Кто создавал моменты</summary>
      <ul className="mt-2 space-y-1">{review.creators.map(c => <li key={c.id}>{players[c.id]?.name ?? c.id}: {c.shots} попыток · {c.xg.toFixed(2)} xG · {c.goals} голов</li>)}</ul>
    </details>
    <details><summary className="cursor-pointer text-ice">Сочетания · равные составы</summary>
      <p className="text-muted my-2">xG за / против при точном сочетании на льду. Не на 60 минут; малая выборка не определяет виновного.</p>
      <ul className="space-y-2">{review.units.map(u => <li key={`${u.side}/${u.kind}/${u.ids.join()}`}><b>{u.side === 0 ? home.short : away.short} · {u.kind === 'D' ? 'Пара' : u.kind === 'F' ? 'Тройка' : 'Пятёрка'}</b>: {u.ids.map(id => players[id]?.name ?? id).join(' / ')}<br />{u.for.toFixed(2)} / {u.against.toFixed(2)} xG · событий: {u.samples}{u.samples < 3 ? ' · мало данных' : ''}</li>)}</ul>
      {!review.units.length && <p>В протоколе нет полных сочетаний на льду.</p>}
    </details>
    <details><summary className="cursor-pointer text-ice">Что происходило при разных установках</summary>
      <p className="text-muted my-2">Установки записаны в момент выпуска шайбы. Только равные составы; xG попыток за / против, включая мимо. Это наблюдение, не доказательство причинности.</p>
      {review.systems.length ? <ul className="space-y-2">{review.systems.map(row => <li key={`${row.side}/${row.forecheck}/${row.style}`}>
        <b>{row.side === 0 ? home.short : away.short}</b>: {FORECHECK_INFO[row.forecheck].short} · {ATTACK_STYLE_INFO[row.style].short}<br />
        {row.for.toFixed(2)} / {row.against.toFixed(2)} xG · событий: {row.samples}{row.samples < 5 ? ' · мало данных' : ''}
      </li>)}</ul> : <p>В этом протоколе установки не записаны. Старые матчи не пересчитываются задним числом.</p>}
    </details>
    <div><h4 className="font-semibold mb-1">Ключевые эпизоды</h4>
      {review.moments.map(e => <div key={reviewEventKey(e)} className="flex items-center gap-2 border-t border-line py-2">
        <span className="flex-1">{e.period} · {e.time} · {players[e.player ?? '']?.name ?? 'Бросок'} · {e.type === 'goal' ? 'Гол' : e.type === 'miss' ? 'Мимо' : 'Сейв'} · {Number.isFinite(e.xg) ? `${e.xg!.toFixed(2)} xG` : 'xG не записан'}</span>
        {e.type === 'goal' && onReplay && <button type="button" className="border border-accent px-2 py-1 rounded shrink-0" onClick={() => onReplay(e)}>▶ Повтор</button>}
        {Number.isFinite(e.x) && Number.isFinite(e.y) && <button type="button" className="border border-line px-2 py-1 rounded shrink-0" onClick={() => setMap(e)}>На карте</button>}
      </div>)}
    </div>
    <button type="button" className="text-ice underline" onClick={() => setMap(map ? null : 'all')}>{map ? 'Скрыть карту' : 'Карта всех бросков'}</button>
    {map && <ShotMap key={map === 'all' ? 'all' : reviewEventKey(map)} shots={points} home={home} away={away} players={players} compact />}
  </section>;
}
