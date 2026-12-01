import type { Team, TeamUniform, UniformColors } from '../types';
import { getOfficialClubPalette, hexLuminance } from './clubColors';

export const UNIFORM_FIELDS = ['jersey', 'trim', 'trim2', 'pants', 'socks', 'sockTrim', 'helmet', 'glove', 'numberFill', 'numberStroke', 'pads'] as const;
const contrast = (a: string, b: string) => Math.abs(hexLuminance(a) - hexLuminance(b)) > 70;

/** Legacy mods/saves retain exactly the original dark-home / light-away kits. */
export function defaultUniform(team: Pick<Team, 'id' | 'name' | 'short' | 'primaryColor' | 'secondaryColor'>, side: 0 | 1): UniformColors {
  const primary = team.primaryColor, secondary = team.secondaryColor, accent = getOfficialClubPalette(team)?.accentColor ?? '#141414';
  const dark = hexLuminance(primary) < 90 ? primary : hexLuminance(accent) < 90 ? accent : hexLuminance(secondary) < 90 ? secondary : '#161c26';
  if (side === 0) {
    const trim2 = contrast(accent, primary) && accent.toLowerCase() !== secondary.toLowerCase() ? accent : contrast(primary, '#ffffff') ? '#ffffff' : '#141414';
    const fill = hexLuminance(primary) > 170 ? dark : '#ffffff';
    return { jersey: primary, trim: secondary, trim2, pants: dark, socks: primary, sockTrim: secondary, helmet: primary,
      glove: dark === primary ? secondary : primary, numberFill: fill, numberStroke: contrast(secondary, fill) ? secondary : dark, pads: '#f4f6f8' };
  }
  const ink = hexLuminance(primary) < 200 ? primary : dark;
  const trim2 = hexLuminance(secondary) < 200 && secondary.toLowerCase() !== ink.toLowerCase() ? secondary : accent;
  return { jersey: '#f4f7fa', trim: ink, trim2, pants: dark, socks: '#f4f7fa', sockTrim: ink, helmet: '#f4f7fa', glove: ink,
    numberFill: ink, numberStroke: '#ffffff', pads: '#f4f6f8' };
}

/** Only finite, well-formed colours enter materials; reject duplicate/reserved alternate IDs. */
export function parseUniforms(raw: unknown, warn: (message: string) => void = () => {}): Team['uniforms'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const parse = (v: unknown, id: string, name: string): TeamUniform | undefined => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const o = v as Record<string, unknown>, colors: Partial<UniformColors> = {};
    for (const key of UNIFORM_FIELDS) if (o[key] !== undefined) {
      if (typeof o[key] === 'string' && /^#[\da-f]{6}$/i.test(o[key])) colors[key] = o[key];
      else warn(`Форма «${name}»: ${key} должен быть цветом #RRGGBB`);
    }
    return { id, name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : name, ...colors };
  };
  const ids = new Set(['home', 'away']);
  const alternates: TeamUniform[] = [];
  if (Array.isArray(r.alternates)) for (const v of r.alternates.slice(0, 20)) {
    const id = v && typeof v.id === 'string' ? v.id.trim() : '';
    if (!/^[\w-]{1,64}$/.test(id) || ids.has(id)) { warn('Альтернативная форма: нужен уникальный id (не home/away)'); continue; }
    ids.add(id);
    const kit = parse(v, id, `Альтернативная ${alternates.length + 1}`);
    if (kit) alternates.push(kit);
  }
  return { home: parse(r.home, 'home', 'Домашняя'), away: parse(r.away, 'away', 'Гостевая'), alternates };
}

export function uniformOptions(team: Team): TeamUniform[] {
  return [team.uniforms?.home ?? { id: 'home', name: 'Домашняя' }, team.uniforms?.away ?? { id: 'away', name: 'Гостевая' }, ...(team.uniforms?.alternates ?? [])];
}
export function resolveUniform(team: Team, side: 0 | 1, id = side === 0 ? 'home' : 'away'): UniformColors {
  if (team.matchUniform) return team.matchUniform;
  const kit = uniformOptions(team).find(k => k.id === id);
  const base = defaultUniform(team, id === 'away' ? 1 : id === 'home' ? 0 : side);
  const colors = { ...base };
  for (const key of UNIFORM_FIELDS) if (kit?.[key]) colors[key] = kit[key]!;
  return colors;
}
/** Transient presentation copy. Never repaint club identity or mutate career teams. */
export const dressedTeam = (team: Team, colors?: UniformColors): Team => colors ? { ...team, matchUniform: colors } : team;
export const uniformCacheKey = (home: Team, away: Team) => JSON.stringify([home.id, away.id, home.primaryColor, away.primaryColor, home.secondaryColor, away.secondaryColor, resolveUniform(home, 0), resolveUniform(away, 1), home.logo, away.logo]);

/** Separate mod file: exact roster IDs, with a complete per-team override of legacy inline kits. */
export function applyUniformsFile(teams: Team[], raw: unknown, warn: (message: string) => void): void {
  const entries = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>).teams : null;
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('ожидается объект { "teams": { "id-команды": { "home": {}, "away": {}, "alternates": [] } } }');
  const byId = new Map(teams.map(team => [team.id, team]));
  for (const [id, value] of Object.entries(entries)) {
    const team = byId.get(id);
    if (!team) { warn(`Неизвестная команда «${id}» — проверьте id в roster.json`); continue; }
    const uniforms = parseUniforms(value, message => warn(`«${id}»: ${message}`));
    if (!uniforms) { warn(`«${id}»: комплекты должны быть объектом`); continue; }
    team.uniforms = uniforms;
  }
}
