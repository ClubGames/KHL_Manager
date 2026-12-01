import type { Team } from '../src/types';
import { defaultUniform } from '../src/game/uniforms';

type Club = Pick<Team, 'id' | 'name' | 'short' | 'primaryColor' | 'secondaryColor'>;
const blend = (a: string, b: string, t: number) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');

/** Four complete, side-independent palettes per built-in club. No RNG/player data changes. */
export function builtInUniforms(teams: Club[]) {
  return { teams: Object.fromEntries(teams.map(team => {
    const home = defaultUniform(team, 0), away = defaultUniform(team, 1);
    const dark = blend(team.primaryColor, '#080e18', .6), light = blend(team.primaryColor, '#ffffff', .82);
    return [team.id, {
      home: { name: 'Домашняя', ...home },
      away: { name: 'Гостевая', ...away },
      alternates: [
        { id: 'home-alt', name: 'Домашняя · альтернативная', ...home, jersey: dark, socks: dark, helmet: dark,
          glove: dark, pants: dark, trim: team.secondaryColor, trim2: team.primaryColor, sockTrim: team.secondaryColor, numberFill: '#ffffff', numberStroke: '#080e18' },
        { id: 'away-alt', name: 'Гостевая · альтернативная', ...away, jersey: light, socks: light, helmet: light,
          trim: team.primaryColor, sockTrim: team.primaryColor, numberFill: home.pants, numberStroke: '#ffffff' },
      ],
    }];
  })) };
}
