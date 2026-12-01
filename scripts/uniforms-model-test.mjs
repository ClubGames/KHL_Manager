// node scripts/uniforms-model-test.mjs — selected kits reach the actual 3D skin/gear and bench palette.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Color } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { parseRosterText } = await fixture.load('/src/game/roster.ts');
  const { kitFor } = await fixture.load('/src/components/replayCache.ts');
  const { defaultBenchKit } = await fixture.load('/src/components/arenaBenches.ts');
  const { dressedTeam, resolveUniform, uniformCacheKey } = await fixture.load('/src/game/uniforms.ts');
  const raw = JSON.parse(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
  const colors = { jersey: '#aa1177', trim: '#00ff11', trim2: '#112233', helmet: '#123456', glove: '#456789', pants: '#101010', socks: '#aaaaaa', sockTrim: '#333333', numberFill: '#ffffff', numberStroke: '#000000', pads: '#777777' };
  raw.teams[0].uniforms = { alternates: [{ id: 'retro', name: 'Ретро', ...colors }] };
  const r = parseRosterText(JSON.stringify(raw)), team = r.teams[0], other = r.teams[1];
  const k0 = uniformCacheKey(team, other);
  const selected = dressedTeam(team, resolveUniform(team, 0, 'retro'));
  assert.notEqual(k0, uniformCacheKey(selected, other));
  const player = r.players[team.players[0]];
  for (const side of [0, 1]) for (const goalie of [false, true]) {
    const kit = kitFor(selected, side, goalie, player);
    for (const [key, value] of Object.entries(colors)) assert.equal(kit[key], value);
    for (const key of ['jersey', 'trim', 'pants', 'socks', 'helmet', 'glove']) assert.equal(defaultBenchKit(selected, side)[key], colors[key]);
    const f = fixture.make('L', kit);
    const found = new Set();
    f.root.traverse(o => { if (!o.isMesh) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m?.color) found.add(m.color.getHexString()); });
    for (const key of ['jersey', 'helmet', 'glove', 'pants', 'socks', ...(goalie ? ['pads'] : [])]) assert.ok(found.has(new Color(colors[key]).getHexString()), `${side} ${goalie}: ${key} missing from actual model`);
    f.dispose();
  }
  console.log('✓ selected uniform colours reach skater/goalie 3D materials, both sides, bench and cache identity');
} finally { await fixture.close(); }
