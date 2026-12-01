// npx tsx scripts/uniforms-file-test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMod, loadModRoster } from '../src/game/mods';
import { builtInUniforms } from './default-uniforms';
import { resolveUniform } from '../src/game/uniforms';
import { createGameState, adoptRosterUpdates } from '../src/game/state';
const raw = JSON.parse(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
const id = raw.teams[0].id, second = raw.teams[1].id;
raw.teams[0].uniforms = { home: { jersey: '#111111', helmet: '#222222' }, alternates: [{ id: 'old', jersey: '#000000' }] };
raw.teams[1].uniforms = { home: { jersey: '#333333' } };
const file = { teams: { [id]: { home: { jersey: '#abcdef' }, away: { jersey: '#fefefe' }, alternates: [{ id: 'retro', name: 'Ретро', jersey: '#aabbcc' }] } } };
let body = JSON.stringify(file), status = 200;
const requests: string[] = [], original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input); requests.push(url);
  if (url.endsWith('/roster.json')) return new Response(JSON.stringify(raw));
  assert.equal(url, './mods/Test/uniforms.json');
  assert.equal(init?.cache, 'no-store');
  return new Response(body, { status });
};
try {
  const ref = { base: './mods/Test', roster: './mods/Test/roster.json' };
  const loaded = await loadMod({ id: 'Test', name: 'Тест', ...ref, roster: 'roster.json', schedule: null });
  assert.equal(resolveUniform(loaded.teams[0], 0).jersey, '#abcdef');
  assert.notEqual(resolveUniform(loaded.teams[0], 0).helmet, '#222222', 'file must replace, not merge inline kits');
  assert.equal(resolveUniform(loaded.teams[0], 1, 'retro').jersey, '#aabbcc');
  assert.equal(resolveUniform(loaded.teams[1], 0).jersey, '#333333');
  assert.ok(!loaded.teams[0].uniforms?.alternates?.some(k => k.id === 'old'));
  const career = createGameState(loaded, id);
  body = JSON.stringify({ teams: { [id]: { home: { jersey: '#123456' } } } });
  const refreshed = await loadModRoster(ref); adoptRosterUpdates(career, refreshed);
  assert.equal(resolveUniform(career.teams[id], 0).jersey, '#123456');
  for (const absent of [404, 200]) {
    status = absent; body = absent === 200 ? '<!doctype html><html>SPA fallback</html>' : '';
    const r = await loadModRoster(ref);
    assert.equal(resolveUniform(r.teams[0], 0).jersey, '#111111');
    assert.ok(!r.warnings.some(w => w.includes('uniforms.json')));
  }
  status = 200;
  for (const invalid of ['{ broken', '[]', '{"teams": []}']) {
    body = invalid;
    const r = await loadModRoster(ref);
    assert.equal(resolveUniform(r.teams[0], 0).jersey, '#111111');
    assert.ok(r.warnings.some(w => w.includes('uniforms.json')));
  }
  body = JSON.stringify({ teams: { unknown: {}, [id]: { home: { jersey: 'bad', trim: '#00ff00' } }, [second]: null } });
  const r = await loadModRoster(ref);
  assert.equal(resolveUniform(r.teams[1], 0).jersey, '#333333');
  assert.equal(resolveUniform(r.teams[0], 0).trim, '#00ff00');
  assert.ok(r.warnings.some(w => w.includes('Неизвестная команда')));
  assert.ok(r.warnings.some(w => w.includes('#RRGGBB')));
  assert.ok(r.warnings.some(w => w.includes('комплекты должны')));
  status = 500;
  assert.ok((await loadModRoster(ref)).warnings.some(w => w.includes('HTTP 500')));
  assert.ok(requests.filter(url => url.endsWith('uniforms.json')).length === 9);
  // Shipped example is real JSON and points to a real club, not a placeholder.
  const example = JSON.parse(readFileSync('public/mods/HL_2627/uniforms.json', 'utf8'));
  const shipped = JSON.parse(readFileSync('public/mods/HL_2627/roster.json', 'utf8'));
  assert.deepEqual(example, builtInUniforms(shipped.teams), 'generator and shipped kits diverged');
  assert.equal(Object.keys(example.teams).length, shipped.teams.length);
  for (const kit of Object.values(example.teams) as any[]) {
    assert.deepEqual(kit.alternates.map((k: any) => k.id), ['home-alt', 'away-alt']);
    assert.notEqual(kit.home.jersey, kit.alternates[0].jersey);
    assert.notEqual(kit.away.jersey, kit.alternates[1].jersey);
    for (const colors of [kit.home, kit.away, ...kit.alternates]) for (const field of ['jersey', 'trim', 'trim2', 'pants', 'socks', 'sockTrim', 'helmet', 'glove', 'numberFill', 'numberStroke', 'pads']) assert.match(colors[field], /^#[0-9a-f]{6}$/i);
  }
  for (const key of Object.keys(example.teams)) assert.ok(shipped.teams.some((t: { id: string }) => t.id === key));
  console.log('✓ separate uniforms file: mod loading, refresh, exact IDs, replacement priority, missing/invalid files, warnings and shipped example');
} finally { globalThis.fetch = original; }
