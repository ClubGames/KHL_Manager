import { COACH_PLANS, shiftWarning, type CoachPlanId } from '../game/hockeyIQ';

export function CoachPlan({ value, onChange, energy, onChangeLine, disabled = false }: {
  value?: CoachPlanId; onChange: (id: CoachPlanId) => void; energy?: number; onChangeLine?: () => void; disabled?: boolean;
}) {
  const warning = energy === undefined ? null : shiftWarning(energy);
  return <div className="w-full text-left text-xs space-y-2 my-2" data-coach-plan>
    <div className="font-semibold">План тренера</div>
    <div className="grid grid-cols-2 gap-2">{(Object.entries(COACH_PLANS) as [CoachPlanId, typeof COACH_PLANS[CoachPlanId]][]).map(([id, p]) => <button key={id} type="button" disabled={disabled} aria-pressed={value === id} onClick={() => onChange(id)} className={`border rounded p-2 text-left disabled:opacity-50 ${value === id ? 'border-ice bg-ice/10' : 'border-line'}`}>
      <b>{p.label}</b><span className="block text-muted mt-1">{p.benefit}</span><span className="block text-amber mt-1">Риск: {p.risk}</span>
    </button>)}</div>
    {energy !== undefined && <p aria-live="polite">Силы пятёрки: {Math.round(energy * 100)}%{warning && <span className="block text-amber">{warning}</span>}</p>}
    {onChangeLine && <button type="button" disabled={disabled} onClick={onChangeLine} className="border border-line rounded px-3 py-2">Заказать безопасную смену</button>}
  </div>;
}
