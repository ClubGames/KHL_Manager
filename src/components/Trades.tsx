import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CASH_PER_VALUE, MAX_TRADE_CASH, formatTradeCash, getTradeWindowsSchedule, groupOf, hasWants, matchesWants, teamContext, tradeValue, tradeWindow } from '../game/ai';
import { asScouted, scoutSlots } from '../game/scouting';
import { ScoutOvr } from './Scout';
import type { Player, PosCode } from '../types';
import { countRosterLegionnaires, isLegionnaire, teamForeignLimit } from '../game/legionnaires';
import { isRfaEligibleAge, offerSheetCompensation } from '../game/khlRules';
import { regularSeasonLength, seasonDateOnly } from '../game/schedule';
import { formatMoney, payroll } from '../game/ratings';
import { acquireRfaRights, assignUserScout, cancelUserScout, proposeTrade, respondOffer, setTradeBlockWants, setTradeFlag, shopTradeBlockNow, tradeVerdict, useGame } from '../game/state';
import { Button, Empty, Icon, OverallChip, Panel, PlayerFace, PosBadge, Tag, TeamLogo, money, useUI } from './ui';
import { cn } from '../utils/cn';
import { LG } from '../brand';

type Group = 'F' | 'D' | 'G';
type SortKey = 'ovr' | 'age' | 'salary' | 'years';
const GROUPS: [Group, string, string][] = [['F', 'Нападающие', 'Нап'], ['D', 'Защитники', 'Защ'], ['G', 'Вратари', 'Вр']];
const SORTS: [SortKey, string][] = [['ovr', 'по рейтингу'], ['age', 'по возрасту'], ['salary', 'по зарплате'], ['years', 'по контракту']];
/** at most this many players a side */
const MAX_SIDE = 3;

/**
 * One club's players to pick from: a filter by line (all / forwards / defencemen / goalies), a search by name and a
 * sort; grouped by line. Other clubs' ratings are the scouts' estimates (also what the sort by rating uses).
 */
function PlayerList({ ids, selected, onToggle, title, empty, footer, own = false, side }: { ids: string[]; selected: string[]; onToggle: (id: string) => void; title: ReactNode; empty: string; footer?: ReactNode; own?: boolean; side: 'give' | 'get' }) {
  const s = useGame()!;
  const ui = useUI();
  const P = s.players;
  const [grp, setGrp] = useState<'all' | Group>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('ovr');
  const ovr = (p: Player) => (own ? p.overall : asScouted(s, p).overall);
  const key = (p: Player) => (sort === 'ovr' ? -ovr(p) : sort === 'age' ? p.age : sort === 'salary' ? -p.contract.salary : p.contract.years);
  const needle = q.trim().toLowerCase();
  const shown = ids.filter((id) => P[id] && (grp === 'all' || groupOf(P[id]) === grp) && (!needle || P[id].name.toLowerCase().includes(needle)));
  const full = selected.length >= MAX_SIDE;
  return (
    <Panel title={title} noPad data-trade-list={side}>
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-line/60 bg-panel2/30">
        <div className="flex rounded-sm border border-line overflow-hidden text-[11px]" role="radiogroup" aria-label="Линия">
          {([['all', 'Все'], ...GROUPS.map(([g, , short]) => [g, short])] as [string, string][]).map(([g, label]) => (
            <button key={g} type="button" role="radio" aria-checked={grp === g} onClick={() => setGrp(g as 'all' | Group)} data-trade-filter={g}
              className={cn('px-2 py-1 border-r border-line last:border-r-0', grp === g ? 'bg-ice text-bg font-semibold' : 'text-muted hover:text-text')}>{label}</button>
          ))}
        </div>
        <label className="flex-1 min-w-[110px] flex items-center gap-1 rounded-sm border border-line bg-bg/40 px-2 py-1 text-xs">
          <span className="text-muted" aria-hidden>⌕</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск игрока" className="w-full bg-transparent outline-none text-text placeholder:text-muted/70" data-trade-search />
          {q && <button type="button" className="text-muted hover:text-text" onClick={() => setQ('')} aria-label="Очистить">×</button>}
        </label>
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="bg-panel2 border border-line rounded-sm text-[11px] px-1.5 py-1 text-text" aria-label="Сортировка" data-trade-sort>
          {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {shown.length === 0 ? (
        <div className="p-4"><Empty text={ids.length ? 'Никого не найдено' : empty} /></div>
      ) : (
        GROUPS.map(([g, label]) => {
          const list = shown.filter((id) => groupOf(P[id]) === g).sort((a, b) => key(P[a]) - key(P[b]) || ovr(P[b]) - ovr(P[a]));
          if (!list.length) return null;
          return (
            <div key={g}>
              <div className="px-3 pt-2.5 pb-1 text-[11px] uppercase tracking-wider text-muted">{label} <span className="normal-case tracking-normal">· {list.length}</span></div>
              <ul>
                {list.map((id) => {
                  const p = P[id];
                  const sel = selected.includes(id);
                  const nmc = !!p.nmc;
                  const locked = !sel && full;
                  return (
                    <li key={id}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-pressed={sel}
                        className={cn(
                          'flex items-center gap-2 px-3 py-2 sm:py-1.5 text-sm cursor-pointer transition-colors border-l-2 outline-none focus-visible:bg-panel2',
                          sel ? (side === 'give' ? 'bg-accent/15 border-accent' : 'bg-ok/10 border-ok') : 'border-transparent hover:bg-panel2',
                          (p.injury || nmc || locked) && !sel && 'opacity-55'
                        )}
                        onClick={() => onToggle(id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(id); } }}
                        title={nmc ? 'Контракт содержит пункт ЗНО (запрет на обмен)' : locked ? `Не больше ${MAX_SIDE} игроков с одной стороны` : undefined}
                        data-trade-player={id}
                      >
                        <span className={cn('w-4 h-4 rounded-sm border text-[10px] inline-flex items-center justify-center shrink-0 font-bold', sel ? (side === 'give' ? 'bg-accent border-accent text-white' : 'bg-ok border-ok text-bg') : 'border-line text-muted')}>
                          {sel ? '✓' : '+'}
                        </span>
                        <PlayerFace face={p.face} name={p.name} number={p.number} team={p.teamId ? s.teams[p.teamId] : null} size={22} className="hidden sm:inline-flex" />
                        <PosBadge pos={p.position} />
                        <span className="flex-1 truncate text-left min-w-0 font-medium">{p.name}</span>
                        {nmc && <span className="text-[9px] font-bold px-1 rounded bg-gold/25 text-gold shrink-0" title="Запрет на обмен (NMC)">ЗНО</span>}
                        {p.injury && <span className="text-[9px] font-bold px-1 rounded bg-accent/20 text-accent shrink-0" title="Травмирован">ТРАВМА</span>}
                        {isLegionnaire(p) && <span className="text-[9px] font-bold px-1 rounded bg-gold/20 text-gold shrink-0" title={p.country}>ЛЕГ</span>}
                        <span className="hidden sm:inline text-xs text-muted w-6 tabular">{p.age}</span>
                        {own && p.tradeFlag === 'block' && <span className="text-[9px] font-bold px-1 rounded bg-amber/20 text-amber shrink-0" title="Выставлен на обмен">БЛОК</span>}
                        {own ? <OverallChip value={p.overall} size="sm" /> : <ScoutOvr p={p} />}
                        <span className="text-xs text-muted sm:w-20 text-right tabular shrink-0 whitespace-nowrap">{money(p.contract.salary).replace(' млн ₽', ' млн')}</span>
                        <span className="hidden sm:inline text-xs text-muted w-8 text-right tabular">{p.contract.years} г.</span>
                        <button type="button" onClick={(e) => { e.stopPropagation(); ui.openPlayer(id); }} className="px-1.5 py-0.5 text-xs text-muted hover:text-ice rounded border border-line/60 shrink-0" title="Карточка игрока">
                          <Icon name="info" className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })
      )}
      {footer && <div className="px-3 py-2 border-t border-line/60 text-xs text-muted">{footer}</div>}
    </Panel>
  );
}

const MODE_LABEL = { contend: 'за кубок', middle: '', rebuild: 'перестройка' } as const;
const NEED_SHORT: Record<Group, string> = { F: 'Н', D: 'З', G: 'В' };

/** The clubs to trade with, side by side: each with what it is after (a weak line) and where it stands. */
function PartnerStrip({ value, onPick }: { value: string; onPick: (id: string) => void }) {
  const s = useGame()!;
  const others = s.teamOrder.filter((id) => id !== s.userTeamId);
  return (
    <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-0.5 px-0.5" role="radiogroup" aria-label="Клуб-партнёр" data-trade-partners>
      {others.map((id) => {
        const t = s.teams[id];
        const ctx = teamContext(s, id);
        const need = (['F', 'D', 'G'] as Group[]).filter((g) => ctx.need[g] > 1.5);
        const on = id === value;
        return (
          <button key={id} type="button" role="radio" aria-checked={on} onClick={() => onPick(id)} data-trade-partner={id}
            title={`${t.name}${need.length ? ` — ищут: ${need.map((g) => GROUPS.find((x) => x[0] === g)![1].toLowerCase()).join(', ')}` : ''}`}
            className={cn('shrink-0 flex items-center gap-1.5 rounded-sm border px-2 py-1.5 text-left transition-colors', on ? 'border-ice bg-ice/10' : 'border-line bg-panel hover:border-muted')}>
            <TeamLogo team={t} size={22} />
            <span className="leading-tight">
              <span className={cn('block text-xs font-semibold', on ? 'text-ice' : 'text-text')}>{t.short}</span>
              <span className="block text-[10px] text-muted whitespace-nowrap">
                {need.length ? <span className="text-amber">ищут {need.map((g) => NEED_SHORT[g]).join('·')}</span> : <span>{t.record.points} оч.</span>}
                {MODE_LABEL[ctx.mode] && <> · {MODE_LABEL[ctx.mode]}</>}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

const VERDICT: Record<ReturnType<typeof tradeVerdict>['status'], { label: string; cls: string }> = {
  empty: { label: 'Соберите сделку', cls: 'border-line text-muted bg-panel2/60' },
  blocked: { label: 'Так нельзя', cls: 'border-accent/60 text-accent bg-accent/10' },
  no: { label: 'Откажут', cls: 'border-accent/60 text-accent bg-accent/10' },
  close: { label: 'Почти', cls: 'border-amber/60 text-amber bg-amber/10' },
  yes: { label: 'Согласятся', cls: 'border-ok/60 text-ok bg-ok/10' },
};

type Tab = 'deal' | 'block' | 'scouts' | 'rules';

export function Trades({ preselect }: { preselect: string | null }) {
  const s = useGame()!;
  const ui = useUI();
  const P = s.players;
  const U = s.teams[s.userTeamId];
  const [partnerId, setPartnerId] = useState(s.teamOrder.find((id) => id !== U.id) ?? '');
  const [give, setGive] = useState<string[]>([]);
  const [get, setGet] = useState<string[]>([]);
  const [mobileSide, setMobileSide] = useState<'give' | 'get'>('give');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tab, setTab] = useState<Tab>('deal');
  const [showWindows, setShowWindows] = useState(false);
  /** the deal bar's details on a phone (always shown on a wide screen) */
  const [barOpen, setBarOpen] = useState(false);
  /** money in the deal: > 0 we pay the partner, < 0 we ask the partner to pay */
  const [cash, setCash] = useState(0);
  useEffect(() => {
    if (!preselect) return;
    setTab('deal');
    if (preselect.startsWith('team:')) {
      const tid = preselect.slice(5);
      if (s.teams[tid] && tid !== s.userTeamId) {
        setPartnerId(tid);
        setGet([]);
        setMsg(null);
        setMobileSide('get');
      }
      return;
    }
    const pl = s.players[preselect];
    if (!pl || !pl.teamId) return;
    setMsg(null);
    if (pl.teamId === s.userTeamId) {
      setGive([preselect]);
      setMobileSide('give');
    } else {
      // a player of another club: open that club and put him on the "we get" side
      setPartnerId(pl.teamId);
      setGet([preselect]);
      setGive([]);
      setMobileSide('get');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselect]);
  const partner = s.teams[partnerId];
  const gv = give.reduce((a, id) => a + tradeValue(P[id]), 0) + Math.max(0, cash) / CASH_PER_VALUE;
  // Players of other clubs are valued from the scouts' reports, not from hidden true ratings.
  const rv = get.reduce((a, id) => a + tradeValue(asScouted(s, P[id])), 0) + Math.max(0, -cash) / CASH_PER_VALUE;
  const cashBlocked = cash > 0 && U.budget < cash;
  const cashMode: 'none' | 'pay' | 'ask' = cash > 0 ? 'pay' : cash < 0 ? 'ask' : 'none';
  const cashM = Math.round(Math.abs(cash) / 1_000_000);
  const setCashMode = (m: 'none' | 'pay' | 'ask') => setCash(m === 'none' ? 0 : (m === 'pay' ? 1 : -1) * (cashM || 20) * 1_000_000);
  const afterIds = U.players.filter((id) => !give.includes(id)).concat(get);
  const dead = s.phase === 'offseason' ? 0 : (U.deadCap ?? 0);
  const beforePayroll = payroll(U.players, P) + dead;
  const afterPayroll = payroll(afterIds, P) + dead;
  const salaryDumpOk = beforePayroll > s.league.salaryCap && afterPayroll <= beforePayroll - 5_000_000;
  const capBlocked = afterPayroll > s.league.salaryCap && !salaryDumpOk;
  const fl = teamForeignLimit(U, s.league.foreignLimit);
  const beforeLegs = countRosterLegionnaires(U.players, P);
  const afterLegs = countRosterLegionnaires(afterIds, P);
  const legBlocked = fl !== null && afterLegs > fl && (afterLegs > beforeLegs || get.some((id) => isLegionnaire(P[id])));
  const win = tradeWindow(s);
  const windows = useMemo(() => getTradeWindowsSchedule(s), [s]);
  const regLen = regularSeasonLength(s.schedule);
  // the club's answer as the deal stands (the same checks as the proposal itself)
  const verdict = useMemo(() => tradeVerdict(s, partnerId, give, get, cash), [s, partnerId, give, get, cash]);
  const canPropose = verdict.status === 'yes' || verdict.status === 'close' || verdict.status === 'no';
  const blockCount = U.players.filter((id) => P[id]?.tradeFlag === 'block').length;
  const sc = s.scouting ?? { knowledge: {}, assignments: [] };

  const toggle = (id: string, list: string[], set: (v: string[]) => void, other: string[]) => {
    if (other.includes(id)) return;
    setMsg(null);
    set(list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX_SIDE ? list : [...list, id]);
  };
  const pickPartner = (id: string) => { if (id === partnerId) return; setPartnerId(id); setGet([]); setMsg(null); if (cash < 0) setCash(0); };
  const reset = () => { setGive([]); setGet([]); setCash(0); setMsg(null); };
  const propose = () => {
    const r = proposeTrade(partnerId, give, get, cash);
    setMsg({ ok: r.ok, text: r.reason });
    if (r.ok) { setGive([]); setGet([]); setCash(0); }
  };
  const proposeLabel = give.length && get.length ? 'Предложить обмен' : get.length ? 'Купить за деньги' : give.length ? 'Продать за деньги' : 'Предложить обмен';
  const balance = gv + rv > 0 ? rv / (gv + rv) : 0.5;
  const v = VERDICT[verdict.status];

  const chip = (id: string, sideCls: string, drop: () => void) => (
    <button key={id} type="button" onClick={drop} className={cn('text-xs bg-panel2 border rounded-sm pl-1 pr-1.5 py-0.5 inline-flex items-center gap-1 max-w-[180px]', sideCls)} title="Убрать из сделки" data-deal-chip={id}>
      <PosBadge pos={P[id].position} />
      <span className="truncate">{P[id].name}</span>
      <span className="text-muted">×</span>
    </button>
  );
  const cashChip = (m: 'pay' | 'ask') => <span className="text-xs bg-panel2 border border-amber/60 text-amber rounded-sm px-2 py-0.5" data-trade-cash-chip={m}>{formatTradeCash(cash)}</span>;

  return (
    <div className="space-y-3 fade-in">
      <div data-trade-window className={cn('rounded-md border px-3 py-2 text-sm flex items-center gap-2 flex-wrap', win.open ? (win.daysLeft <= 8 ? 'border-amber/50 bg-amber/10 text-amber' : 'border-line bg-panel2/50 text-text/85') : 'border-accent/50 bg-accent/10 text-accent')}>
        <b>{win.open ? 'Окно обменов открыто.' : 'Окно обменов закрыто.'}</b>
        <span className="flex-1 min-w-[180px]">{win.text}</span>
        <button type="button" className="text-xs text-ice hover:underline" onClick={() => setShowWindows((x) => !x)} aria-expanded={showWindows} data-trade-windows-toggle>
          {showWindows ? 'Скрыть календарь окон' : 'Календарь окон'}
        </button>
      </div>

      {showWindows && (
        <div className="flex overflow-x-auto no-scrollbar sm:grid sm:grid-cols-2 lg:grid-cols-5 gap-2 pb-0.5" data-trades-windows>
          {windows.map((w) => {
            const active = w.status === 'active';
            const range = w.id === 'offseason' ? 'Межсезонье' : `${seasonDateOnly(w.startDay, regLen, s.league.season)} — ${seasonDateOnly(w.endDay, regLen, s.league.season)}`;
            return (
              <div key={w.id} className={cn('rounded-md border px-2.5 py-2 text-xs min-w-[205px] sm:min-w-0 shrink-0', active ? (w.open ? 'border-ok/60 bg-ok/10' : 'border-amber/60 bg-amber/10') : 'border-line/70 bg-panel/70 opacity-80')}>
                <div className="flex items-center justify-between gap-1">
                  <span className="font-display font-bold uppercase tracking-wide truncate">{w.title}</span>
                  <span className={cn('text-[10px] font-bold uppercase px-1 rounded', w.open ? 'bg-ok/20 text-ok' : 'bg-accent/20 text-accent')}>{w.open ? 'Открыто' : 'Стоп'}</span>
                </div>
                <div className="text-[11px] text-ice mt-0.5">{range}</div>
              </div>
            );
          })}
        </div>
      )}

      {s.offers.length > 0 && (
        <Panel title={`Входящие предложения (${s.offers.length})`} className="border-amber/40">
          <div className="space-y-2">
            {s.offers.map((o) => {
              const from = s.teams[o.from];
              return (
                <div key={o.id} className="flex items-center gap-3 flex-wrap rounded-sm border border-line bg-panel2/60 p-2.5">
                  <button type="button" onClick={() => ui.openTeam(from.id)} title={`О клубе «${from.name}»`}>
                    <TeamLogo team={from} size={30} />
                  </button>
                  <div className="flex-1 min-w-[240px] text-sm">
                    <div>
                      <b>{from.name}</b> хочет:{' '}
                      {o.get.map((id) => (
                        <button key={id} className="text-ice hover:underline mr-1.5" onClick={() => ui.openPlayer(id)}>{P[id].name}</button>
                      ))}
                    </div>
                    <div className="text-muted">
                      взамен предлагает:{' '}
                      {o.give.map((id) => (
                        <button key={id} className="text-amber hover:underline inline-flex items-center gap-1 mr-1.5" onClick={() => ui.openPlayer(id)}>
                          {P[id].name} <span className="text-muted">({P[id].position}, {P[id].age} л.)</span> <ScoutOvr p={P[id]} />
                        </button>
                      ))}
                    </div>
                    {o.reason && <div className="text-xs text-ice mt-1" data-offer-reason>{o.reason}</div>}
                    <div className="text-[11px] text-muted mt-0.5">предложение действует до дня {o.expires + 1}</div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="primary" size="sm" onClick={() => { const e = respondOffer(o.id, true); if (e) setMsg({ ok: false, text: e }); else setMsg({ ok: true, text: 'Обмен завершён' }); }}>Принять</Button>
                    <Button size="sm" variant="ghost" onClick={() => respondOffer(o.id, false)}>Отклонить</Button>
                    <Button size="sm" variant="ghost" className="border border-line" title="Открыть как свою сделку: поменять игроков или деньги и предложить" data-offer-edit={o.id}
                      onClick={() => { setTab('deal'); setPartnerId(o.from); setGive(o.get.slice(0, MAX_SIDE)); setGet(o.give.slice(0, MAX_SIDE)); setCash(0); setMsg(null); }}>
                      Изменить
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      <div className="flex gap-1 overflow-x-auto no-scrollbar border-b border-line" role="tablist" aria-label="Обмены" data-trade-tabs>
        {([['deal', 'Сделка', give.length + get.length ? `${give.length}⇄${get.length}` : ''], ['block', 'Блок обменов', blockCount ? String(blockCount) : ''], ['scouts', 'Скауты', `${sc.assignments.length}/${scoutSlots(s)}`], ['rules', 'Как оценивают', '']] as [Tab, string, string][]).map(([id, label, badge]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-trade-tab={id}
            className={cn('shrink-0 px-3 py-2 text-sm font-semibold border-b-2 -mb-px transition-colors', tab === id ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text')}>
            {label}{badge && <span className="ml-1.5 text-[10px] tabular px-1 rounded bg-panel2 text-muted">{badge}</span>}
          </button>
        ))}
      </div>

      {tab === 'block' && <TradeBlockPanel onPick={(id) => { const pl = P[id]; if (!pl?.teamId) return; setTab('deal'); setPartnerId(pl.teamId); setGet([id]); setGive([]); setMobileSide('get'); setMsg(null); }} />}
      {tab === 'scouts' && <ScoutingPanel partnerId={partnerId} selected={get} />}
      {tab === 'rules' && (
        <Panel title="Как оценивают клубы">
          <ul className="text-xs text-text/80 space-y-1.5">
            <li>• Ценность игрока зависит от рейтинга, возраста, потенциала и контракта.</li>
            <li>• Клубы неохотно отдают лидеров и не станут ослаблять позицию, где и так мало игроков.</li>
            <li>• Ответ клуба виден внизу ещё до предложения: «Согласятся», «Почти» (не хватает до десятой части ценности — добавьте игрока или доплату) или «Откажут» с причиной.</li>
            <li>• Клубы с пометкой «ищут Н / З / В» слабы на этой линии и охотнее берут таких игроков; «за кубок» не нужны проспекты, «перестройка» не ценит возрастных.</li>
            <li>• Предложения клубов приходят в ленту новостей и сюда, действуют до 5 игровых дней. «Изменить» открывает предложение как вашу сделку.</li>
            <li>• Клубы предлагают обмены не случайно: претенденты закрывают слабую позицию и платят молодёжью, перестраивающиеся команды продают ветеранов. Причина указана в каждом предложении.</li>
            <li>• В карточке игрока можно выставить его на обмен (по нему будут чаще приходить предложения) или объявить неприкосновенным.</li>
            <li>• Обмены закрываются дедлайном — примерно после двух третей регулярного чемпионата — и снова открываются в межсезонье.</li>
          </ul>
        </Panel>
      )}

      {tab === 'deal' && (
        <>
          <PartnerStrip value={partnerId} onPick={pickPartner} />

          {/* phones: one club's list at a time */}
          <div className="xl:hidden grid grid-cols-2 gap-1 rounded-md border border-line bg-panel p-1 sticky top-[49px] land:top-0 z-20">
            <button type="button" onClick={() => setMobileSide('give')} data-trade-side="give"
              className={cn('py-2 px-2 rounded-sm text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors', mobileSide === 'give' ? 'bg-accent text-white' : 'bg-panel2/50 text-muted')}>
              <TeamLogo team={U} size={18} />
              <span className="truncate">Отдаём ({give.length})</span>
            </button>
            <button type="button" onClick={() => setMobileSide('get')} data-trade-side="get"
              className={cn('py-2 px-2 rounded-sm text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors', mobileSide === 'get' ? 'bg-ok text-bg' : 'bg-panel2/50 text-muted')}>
              <TeamLogo team={partner} size={18} />
              <span className="truncate">Получаем: {partner.short} ({get.length})</span>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <div className={cn(mobileSide !== 'give' && 'hidden xl:block')}>
              <PlayerList own side="give" ids={U.players} selected={give} onToggle={(id) => toggle(id, give, setGive, get)}
                title={<span className="flex items-center gap-2"><TeamLogo team={U} size={20} /> Отдаём: {U.short}</span>}
                empty="Нет игроков" footer={`Нажмите игрока — добавить или убрать (до ${MAX_SIDE} с каждой стороны). ФОТ ${formatMoney(beforePayroll)}`} />
            </div>
            <div className={cn(mobileSide !== 'get' && 'hidden xl:block')}>
              <PlayerList side="get" ids={partner.players} selected={get} onToggle={(id) => toggle(id, get, setGet, give)}
                title={
                  <span className="flex items-center gap-2 min-w-0">
                    <TeamLogo team={partner} size={20} />
                    <span className="truncate">Получаем: {partner.short}</span>
                    <button type="button" onClick={() => ui.openTeam(partnerId)} className="text-xs normal-case tracking-normal font-sans text-ice hover:underline whitespace-nowrap" data-team-link={partnerId}>О клубе</button>
                    <button type="button" onClick={() => { const e = assignUserScout('team', partnerId); setMsg(e ? { ok: false, text: e } : { ok: true, text: `Скаут поехал изучать «${partner.short}»` }); }}
                      className="text-xs normal-case tracking-normal font-sans text-muted hover:text-ice whitespace-nowrap inline-flex items-center gap-1" title="Отправить скаута: оценки игроков станут точнее" data-trade-scout-team>
                      <Icon name="scout" className="w-3 h-3" /> Изучить
                    </button>
                  </span>
                }
                empty="Нет игроков"
                footer={`${partner.name}: ${partner.record.points} очков, ФОТ ${formatMoney(payroll(partner.players, P))}, бюджет ${formatMoney(partner.budget)}`} />
            </div>
          </div>

          {(() => {
            const rfaPool = s.freeAgents.map((id) => P[id]).filter((p) => p && p.rightsTeamId && p.rightsTeamId !== U.id && isRfaEligibleAge(p.age));
            if (!rfaPool.length) return null;
            return (
              <Panel title="Выкуп спортивных прав ОСА" right={<Tag tone="accent">{rfaPool.length}</Tag>}>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1 text-xs">
                  {rfaPool.slice(0, 8).map((rp) => {
                    const price = Math.round(offerSheetCompensation(rp.contract.salary || 25_000_000, rp.overall) * 0.75);
                    const holder = s.teams[rp.rightsTeamId!];
                    return (
                      <div key={rp.id} className="flex items-center justify-between gap-2 py-1 border-b border-line/50">
                        <div className="min-w-0">
                          <button onClick={() => ui.openPlayer(rp.id)} className="font-semibold hover:text-ice truncate block text-left">{rp.name} ({rp.age} л., OVR {rp.overall})</button>
                          <span className="text-[10px] text-muted">Права: {holder?.short} · {formatMoney(price)}</span>
                        </div>
                        <Button size="sm" variant="secondary" disabled={!win.open || U.budget < price} onClick={() => { const res = acquireRfaRights(rp.id, price); setMsg({ ok: res.ok, text: res.reason }); }}>Выкупить права</Button>
                      </div>
                    );
                  })}
                </div>
              </Panel>
            );
          })()}

          {/* The deal: always in sight at the bottom of the screen — who goes where, the money, the club's answer, the button */}
          <div className="sticky bottom-[calc(58px+env(safe-area-inset-bottom))] lg:bottom-2 land:bottom-1 z-20 rounded-md border border-ice/40 bg-panel/95 backdrop-blur shadow-2xl text-xs" data-deal-bar data-verdict={verdict.status}>
            {/* summary: always (on a phone the whole bar when folded) */}
            <div className="flex items-center gap-2 px-3 py-2">
              <button type="button" className="xl:hidden flex items-center gap-1.5 min-w-0 flex-1 text-left" onClick={() => setBarOpen((x) => !x)} aria-expanded={barOpen} data-deal-expand>
                <span className="tabular whitespace-nowrap"><b className="text-accent">{give.length}</b> ⇄ <b className="text-ok">{get.length}</b>{cash ? <span className="text-amber"> · {cash > 0 ? '+' : '−'}{cashM} млн</span> : null}</span>
                <span className={cn('rounded-sm border px-1.5 py-0.5 font-semibold whitespace-nowrap', v.cls)}>{v.label}</span>
                <span className="text-muted ml-auto">{barOpen ? '▾' : '▴'}</span>
              </button>
              <div className="hidden xl:flex items-center gap-3 flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                  <TeamLogo team={U} size={18} />
                  {give.length === 0 && cash <= 0 && <span className="text-muted">отдаём — выберите слева</span>}
                  {cash > 0 && cashChip('pay')}
                  {give.map((id) => chip(id, 'border-accent/50 hover:border-accent', () => setGive(give.filter((x) => x !== id))))}
                </div>
                <span className="text-muted text-base" aria-hidden>⇄</span>
                <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                  <TeamLogo team={partner} size={18} />
                  {get.length === 0 && cash >= 0 && <span className="text-muted">получаем — выберите справа</span>}
                  {cash < 0 && cashChip('ask')}
                  {get.map((id) => chip(id, 'border-ok/50 hover:border-ok', () => setGet(get.filter((x) => x !== id))))}
                </div>
              </div>
              <Button size="sm" variant="ghost" className="border border-line hidden xl:inline-flex" onClick={reset} disabled={!give.length && !get.length && !cash} data-deal-reset>Сброс</Button>
              <Button size="sm" variant="primary" disabled={!canPropose || cashBlocked || capBlocked || legBlocked || !win.open} onClick={propose} data-trade-propose>
                <span className="hidden sm:inline">{proposeLabel}</span><span className="sm:hidden">Предложить</span>
              </Button>
            </div>
            <div className={cn('border-t border-line/60 px-3 py-2 space-y-2', !barOpen && 'hidden xl:block')}>
              {/* the chips on a phone */}
              <div className="xl:hidden flex justify-end -mb-1">
                <button type="button" className="text-muted hover:text-text underline disabled:opacity-40" onClick={reset} disabled={!give.length && !get.length && !cash}>Сбросить сделку</button>
              </div>
              <div className="xl:hidden grid grid-cols-2 gap-2">
                <div className="flex flex-wrap gap-1 content-start">
                  {give.length === 0 && cash <= 0 && <span className="text-muted">отдаём: никого</span>}
                  {cash > 0 && cashChip('pay')}
                  {give.map((id) => chip(id, 'border-accent/50', () => setGive(give.filter((x) => x !== id))))}
                </div>
                <div className="flex flex-wrap gap-1 content-start">
                  {get.length === 0 && cash >= 0 && <span className="text-muted">получаем: никого</span>}
                  {cash < 0 && cashChip('ask')}
                  {get.map((id) => chip(id, 'border-ok/50', () => setGet(get.filter((x) => x !== id))))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {/* the balance: what goes out against what comes in (our valuation; theirs is the answer next to it) */}
                <div className="flex items-center gap-2 min-w-[200px] flex-1" title={`Ценность по оценке клубов: отдаёте ${gv.toFixed(1)}, получаете ${rv.toFixed(1)}`} data-deal-balance>
                  <span className="tabular text-accent w-8 text-right">{gv.toFixed(1)}</span>
                  <div className="relative flex-1 h-2 rounded-full bg-line overflow-hidden">
                    <div className="absolute inset-y-0 left-0 bg-accent/80 transition-all duration-300" style={{ width: `${(1 - balance) * 100}%` }} />
                    <div className="absolute inset-y-0 right-0 bg-ok/80 transition-all duration-300" style={{ width: `${balance * 100}%` }} />
                    <div className="absolute inset-y-0 left-1/2 w-px bg-text/60" />
                  </div>
                  <span className="tabular text-ok w-8">{rv.toFixed(1)}</span>
                </div>
                <div className="flex items-center gap-1" data-trade-cash={cash}>
                  {([['none', 'Без денег'], ['pay', 'Доплатить'], ['ask', 'Попросить']] as const).map(([m, label]) => (
                    <button key={m} type="button" onClick={() => setCashMode(m)} data-trade-cash-mode={m}
                      className={cn('rounded-sm border px-1.5 py-1 font-semibold', cashMode === m ? 'border-amber bg-amber/15 text-amber' : 'border-line bg-panel2/50 text-muted hover:text-text')}>{label}</button>
                  ))}
                  {cashMode !== 'none' && (
                    <>
                      <input type="range" min={5} max={MAX_TRADE_CASH / 1_000_000} step={5} value={cashM}
                        onChange={(e) => setCash((cashMode === 'pay' ? 1 : -1) * Number(e.target.value) * 1_000_000)}
                        className="w-28 accent-[#F2B544]" aria-label={cashMode === 'pay' ? 'Сумма доплаты' : 'Сколько просим'} data-trade-cash-amount />
                      <span className="w-16 text-right font-semibold tabular text-amber">{cashM} млн ₽</span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-3 tabular text-muted">
                  <span title={`Потолок ${LG()}: ${formatMoney(s.league.salaryCap)}`}>ФОТ <b className={cn(capBlocked ? 'text-accent' : salaryDumpOk ? 'text-amber' : 'text-text')}>{formatMoney(afterPayroll)}</b> / {formatMoney(s.league.salaryCap)}</span>
                  <span>Лег. <b className={cn(legBlocked ? 'text-accent' : 'text-ice')}>{fl !== null ? `${afterLegs}/${fl}` : afterLegs}</b></span>
                </div>
              </div>
              {cashMode !== 'none' && (
                <div className={cn('text-[11px]', cashBlocked ? 'text-accent' : 'text-muted')}>
                  {cashMode === 'pay' ? `Платим «${partner.name}» из бюджета клуба (сейчас ${formatMoney(U.budget)}).` : `«${partner.name}» доплачивает нам — если у клуба есть деньги (бюджет ${formatMoney(partner.budget)}).`}
                </div>
              )}
              {/* the club's answer as it stands, or the proposal's result */}
              <div className="flex items-start gap-2" data-deal-verdict>
                <span className={cn('shrink-0 rounded-sm border px-1.5 py-0.5 font-semibold', msg ? (msg.ok ? VERDICT.yes.cls : VERDICT.no.cls) : v.cls)}>{msg ? (msg.ok ? 'Готово' : 'Ответ') : v.label}</span>
                <span className={cn('leading-snug pt-0.5', msg ? (msg.ok ? 'text-ok' : 'text-accent') : 'text-text/85')}>{msg ? msg.text : verdict.reason}</span>
              </div>
              {capBlocked && <div className="text-[11px] text-accent">Обмен превышает потолок зарплат</div>}
              {salaryDumpOk && <div className="text-[11px] text-amber">Разгрузка ФОТ: сделка разрешена для снижения превышения потолка</div>}
              {legBlocked && <div className="text-[11px] text-accent">Обмен превышает лимит легионеров {LG()} ({fl})</div>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const POSITIONS: [PosCode, string][] = [['C', 'Ц'], ['LW', 'ЛН'], ['RW', 'ПН'], ['D', 'З'], ['G', 'В']];
const SALARY_STEPS = [0, 20_000_000, 40_000_000, 60_000_000, 90_000_000, 130_000_000];

/** "Блок обменов": what we look for and whom we are ready to move; AI clubs build offers around it. */
function TradeBlockPanel({ onPick }: { onPick: (id: string) => void }) {
  const s = useGame()!;
  const ui = useUI();
  const P = s.players;
  const U = s.teams[s.userTeamId];
  const w = s.tradeBlock?.wants ?? { positions: [], minOvr: 0, maxAge: 40, maxSalary: 0 };
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [showOwn, setShowOwn] = useState(false);
  const block = U.players.filter((id) => P[id]?.tradeFlag === 'block');
  const win = tradeWindow(s);
  const active = hasWants(w);
  // League players matching the wish list, judged by our scouts' reports.
  const matches = active
    ? s.teamOrder
        .filter((id) => id !== U.id)
        .flatMap((id) => s.teams[id].players)
        .map((id) => P[id])
        .filter((p) => p && matchesWants(w, asScouted(s, p)))
        .sort((a, b) => asScouted(s, b).overall - asScouted(s, a).overall)
        .slice(0, 8)
    : [];
  const togglePos = (pos: PosCode) => setTradeBlockWants({ positions: w.positions.includes(pos) ? w.positions.filter((x) => x !== pos) : [...w.positions, pos] });
  const cooldown = s.tradeBlock?.lastShopDay != null && s.phase !== 'offseason' ? Math.max(0, 7 - (s.day - s.tradeBlock.lastShopDay)) : 0;
  return (
    <Panel title="Блок обменов" right={<span className="text-xs text-muted">{block.length} на обмен · {active ? 'запрос задан' : 'запрос не задан'}</span>} data-trade-block>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="space-y-2.5" data-trade-wants>
          <div className="text-[11px] uppercase tracking-wider text-muted">Кого мы ищем</div>
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-muted w-20">Позиции</span>
            {POSITIONS.map(([pos, lbl]) => (
              <button key={pos} type="button" data-want-pos={pos} onClick={() => togglePos(pos)} className={cn('px-2 py-1 rounded-sm border font-semibold', w.positions.includes(pos) ? 'bg-ice text-bg border-ice' : 'bg-panel2 border-line text-muted')}>
                {lbl}
              </button>
            ))}
            {w.positions.length === 0 && <span className="text-muted">любые</span>}
          </div>
          <label className="flex items-center gap-2">
            <span className="text-muted w-20">Рейтинг от</span>
            <input type="range" min={0} max={85} step={1} value={w.minOvr} onChange={(e) => setTradeBlockWants({ minOvr: Number(e.target.value) })} className="flex-1 accent-[#8FD8F0]" data-want-ovr />
            <span className="tabular w-10 text-right">{w.minOvr || 'любой'}</span>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted w-20">Возраст до</span>
            <input type="range" min={20} max={40} step={1} value={w.maxAge} onChange={(e) => setTradeBlockWants({ maxAge: Number(e.target.value) })} className="flex-1 accent-[#8FD8F0]" data-want-age />
            <span className="tabular w-10 text-right">{w.maxAge >= 40 ? 'любой' : w.maxAge}</span>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted w-20">Зарплата до</span>
            <select value={w.maxSalary} onChange={(e) => setTradeBlockWants({ maxSalary: Number(e.target.value) })} className="flex-1 bg-panel2 border border-line rounded-sm px-2 py-1 text-text">
              {SALARY_STEPS.map((v) => (
                <option key={v} value={v}>{v ? formatMoney(v) : 'любая'}</option>
              ))}
            </select>
          </label>
          {active && (
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted mb-1">Подходят по отчётам скаутов</div>
              <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                {matches.length === 0 && <div className="text-muted">Никто в лиге не подходит — ослабьте требования.</div>}
                {matches.map((p) => (
                  <div key={p.id} className="flex items-center gap-2">
                    <PosBadge pos={p.position} />
                    <button type="button" className="flex-1 truncate text-left hover:text-ice" onClick={() => ui.openPlayer(p.id)}>{p.name}</button>
                    <span className="text-muted">{s.teams[p.teamId!]?.short} · {p.age} л.</span>
                    <ScoutOvr p={p} />
                    <button type="button" className="px-1.5 py-0.5 rounded border border-line text-muted hover:text-ice" onClick={() => onPick(p.id)} title="Открыть обмен с этим клубом">⇄</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="space-y-2" data-trade-offered>
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-muted">Кого мы готовы отдать</span>
            <button type="button" className="text-ice hover:underline" onClick={() => setShowOwn((v) => !v)}>{showOwn ? 'Готово' : '+ Добавить игроков'}</button>
          </div>
          {!showOwn && block.length === 0 && <div className="text-muted">Пока никого. Добавьте игроков — клубы будут строить предложения вокруг них.</div>}
          <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
            {(showOwn ? [...U.players].sort((a, b) => P[b].overall - P[a].overall) : block).map((id) => {
              const p = P[id];
              const on = p.tradeFlag === 'block';
              return (
                <div key={id} className={cn('flex items-center gap-2 rounded-sm px-1.5 py-1', on && 'bg-amber/10')}>
                  <PosBadge pos={p.position} />
                  <button type="button" className="flex-1 truncate text-left hover:text-ice" onClick={() => ui.openPlayer(id)}>{p.name}</button>
                  <span className="text-muted">{p.age} л. · {money(p.contract.salary)}</span>
                  <OverallChip value={p.overall} size="sm" />
                  <button
                    type="button"
                    data-block-toggle={id}
                    disabled={p.tradeFlag === 'keep' || !!p.nmc}
                    onClick={() => setTradeFlag(id, on ? null : 'block')}
                    className={cn('px-1.5 py-0.5 rounded border font-semibold disabled:opacity-40', on ? 'border-amber text-amber' : 'border-line text-muted hover:text-text')}
                    title={p.nmc ? 'Запрет на обмен (ЗНО)' : p.tradeFlag === 'keep' ? 'Неприкосновенный' : undefined}
                  >
                    {on ? 'убрать' : 'в блок'}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="pt-2 border-t border-line/60 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!win.open || cooldown > 0 || (!block.length && !active)}
              onClick={() => setNote(shopTradeBlockNow())}
              data-shop-block
            >
              Опросить клубы лиги
            </Button>
            <span className="text-muted">{!win.open ? 'окно обменов закрыто' : cooldown > 0 ? `повторно через ${cooldown} дн.` : 'до 3 предложений, раз в неделю'}</span>
          </div>
          {note && <div className={cn('rounded-sm border px-2 py-1.5', note.ok ? 'border-ok/50 text-ok bg-ok/10' : 'border-accent/50 text-accent bg-accent/10')}>{note.text}</div>}
          <div className="text-[11px] text-muted">Клубы, которым нужны игроки из вашего блока, чаще присылают предложения и платят игроками из вашего запроса.</div>
        </div>
      </div>
    </Panel>
  );
}

/** Scouting assignments: who is being watched, and quick buttons for the current trade partner. */
function ScoutingPanel({ partnerId, selected }: { partnerId: string; selected: string[] }) {
  const s = useGame()!;
  const ui = useUI();
  const [err, setErr] = useState<string | null>(null);
  const sc = s.scouting ?? { knowledge: {}, assignments: [] };
  const slots = scoutSlots(s);
  const partner = s.teams[partnerId];
  const run = (kind: 'player' | 'team', target: string) => setErr(assignUserScout(kind, target));
  return (
    <Panel title="Скауты" right={<span className="text-xs text-muted">{sc.assignments.length} / {slots} заданий</span>} data-scouting>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {sc.assignments.length === 0 && <span className="text-muted">Скауты свободны.</span>}
        {sc.assignments.map((a) => {
          const label = a.kind === 'team' ? `Клуб «${s.teams[a.target]?.short ?? a.target}»` : s.players[a.target]?.name ?? a.target;
          return (
            <span key={a.kind + a.target} className="inline-flex items-center gap-1 rounded-sm border border-ice/40 bg-ice/10 px-2 py-0.5">
              <Icon name="scout" className="w-3 h-3" />
              <button type="button" className="hover:underline" onClick={() => (a.kind === 'player' ? ui.openPlayer(a.target) : undefined)}>{label}</button>
              <span className="text-muted">с дня {a.since + 1}</span>
              <button type="button" className="text-muted hover:text-text" onClick={() => cancelUserScout(a.kind, a.target)} title="Отозвать">×</button>
            </span>
          );
        })}
        <span className="flex-1" />
        <Button size="sm" variant="secondary" onClick={() => run('team', partnerId)}>Изучить «{partner.short}»</Button>
        {selected.length > 0 && (
          <Button size="sm" variant="secondary" onClick={() => selected.forEach((id) => run('player', id))}>
            Скаута на выбранных ({selected.length})
          </Button>
        )}
      </div>
      {err && <div className="text-[11px] text-accent mt-1.5">{err}</div>}
      <div className="text-[11px] text-muted mt-1.5">Рейтинги чужих игроков — оценка скаутов («78 ±6»). Точность растёт от заданий, матчей против клуба и уровня скаутского бюро (Инфраструктура).</div>
    </Panel>
  );
}
