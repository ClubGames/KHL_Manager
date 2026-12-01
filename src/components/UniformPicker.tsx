import type { MatchUniforms, Team } from '../types';
import { resolveUniform, uniformOptions } from '../game/uniforms';

/** Local selection only: cancelling preparation must not write to the career. */
export function UniformPicker({ home, away, value, onChange }: { home: Team; away: Team; value?: MatchUniforms; onChange: (kits: MatchUniforms) => void }) {
  const ids = [value?.homeId ?? 'home', value?.awayId ?? 'away'];
  return <fieldset className="w-full rounded-md border border-line p-3 mb-3" data-uniform-picker>
    <legend className="text-xs text-muted px-1">Форма на матч</legend>
    <div className="grid grid-cols-2 gap-3">
      {[home, away].map((team, i) => {
        const side = i as 0 | 1, kit = resolveUniform(team, side, ids[i]);
        return <label key={`${side}-${team.id}`} className="min-w-0 text-xs">
          <span className="block mb-1 truncate">{team.short} · {side === 0 ? 'хозяева' : 'гости'}</span>
          <select aria-label={`Форма ${side === 0 ? 'хозяев' : 'гостей'}`} data-uniform-side={side} value={ids[i]} className="w-full bg-panel2 border border-line rounded p-2" onChange={e => {
            const next = [...ids]; next[i] = e.target.value;
            onChange({ homeId: next[0], awayId: next[1], home: resolveUniform(home, 0, next[0]), away: resolveUniform(away, 1, next[1]) });
          }}>
            {uniformOptions(team).map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
          <svg viewBox="0 0 100 85" className="h-24 mx-auto mt-2" role="img" aria-label={`Предпросмотр формы: ${team.short}`}>
            <path d="M28 8 40 3 Q50 14 60 3 L72 8 94 28 80 42 72 34 72 79 28 79 28 34 20 42 6 28Z" fill={kit.jersey} stroke={kit.trim2} strokeWidth="2" />
            <path d="M29 64H71M12 27 25 38M75 38 88 27" stroke={kit.trim} strokeWidth="7" />
            <text x="50" y="48" textAnchor="middle" fontSize="23" fontWeight="bold" fill={kit.numberFill} stroke={kit.numberStroke} strokeWidth=".7">17</text>
          </svg>
        </label>;
      })}
    </div>
  </fieldset>;
}
