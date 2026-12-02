// npx tsx scripts/startup-update-test.ts
import assert from 'node:assert/strict';
import { checkUpdateStatus, checkForUpdate, parseReleaseStamp } from '../src/update';
const g = globalThis as any;
const original = { fetch: g.fetch, window: g.window, build: g.__KHL_BUILD__ };
try {
  g.__KHL_BUILD__ = { build: 2000, sha: 'abc', version: '1.0.2' };
  const serve = (body: unknown, status = 200) => { g.fetch = async () => new Response(JSON.stringify(body), { status }); };
  serve({ build: 2000, version: '1.0.2' }); assert.equal((await checkUpdateStatus()).status, 'current');
  serve({ build: 1999 }); assert.equal((await checkUpdateStatus()).status, 'current');
  serve({ build: 2001, sha: 'def', version: '1.0.3' });
  const update = await checkUpdateStatus(); assert.equal(update.status, 'update'); assert.equal(update.info?.action, 'reload');
  assert.equal((await checkForUpdate())?.latest.build, 2001);
  for (const body of [null, {}, { build: -1 }, { build: '2001' }, { build: 0 }]) {
    serve(body); assert.equal((await checkUpdateStatus()).status, 'unavailable');
  }
  serve({}, 404); assert.equal((await checkUpdateStatus()).status, 'unavailable');
  g.fetch = async () => { throw new Error('offline'); }; assert.equal((await checkUpdateStatus()).status, 'unavailable');
  g.fetch = async () => new Response('not JSON'); assert.equal(await checkForUpdate(), null);
  assert.equal(parseReleaseStamp('no stamp'), null);
  assert.equal(parseReleaseStamp('<!-- khl-build: 2001 abcdef0 1.0.3 -->')?.version, '1.0.3');
  g.window = { khlDesktop: { info: async () => ({ portable: false }) } };
  serve({ body: '<!-- khl-build: 2001 abcdef0 1.0.3 -->', assets: [{ name: 'Game-Setup.exe', browser_download_url: 'https://github.com/ClubGames/KHL_Manager/releases/download/app/Game-Setup.exe' }] });
  const desktop = await checkUpdateStatus(); assert.equal(desktop.info?.action, 'download'); assert.match(desktop.info?.url ?? '', /Setup.exe$/);
  serve({ body: '', assets: [] }); assert.equal((await checkUpdateStatus()).status, 'unavailable', 'release without build stamp is not a known current version');
  console.log('✓ exact/older/newer builds, malformed/offline data, compatibility API and native release checks');
} finally {
  g.fetch = original.fetch;
  if (original.window === undefined) delete g.window; else g.window = original.window;
  if (original.build === undefined) delete g.__KHL_BUILD__; else g.__KHL_BUILD__ = original.build;
}
