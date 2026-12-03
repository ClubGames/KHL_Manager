// Run: node scripts/adaptive-resolution-test.mjs
// Time-domain tests for the adaptive-resolution governor (no browser needed).
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
try {
  const { createAdaptiveGovernor } = await server.ssrLoadModule('/src/components/adaptiveResolution.ts');
  let passed = 0;
  const test = (name, fn) => { fn(); passed++; console.log('✓', name); };

  const LIVE = { slow: 45, downCooldown: 2000, fast: 120 };
  const HEAVY = 1.05; // above this a level cannot hold the refresh on the modelled display
  // The reported pathology: a heavy level averages ~50 FPS by straddling the vsync
  // cadence (a quick frame alternating with a missed one) — its fast and slow counters
  // cancel out, so only a scene-heavy burst (>26 ms frames for a while) steps down;
  // the old governor then climbed straight back into the same level a couple of
  // seconds later. The model: heavy = alternating 13.3/26.7 ms, light = steady 14.3 ms
  // (~70 FPS), bursts = sustained 30 ms frames for 1.5 s.
  const simulate = (governor, seconds, { burstEvery = Infinity, burstFor = 1500, calmAfter = Infinity } = {}) => {
    let now = 0, i = 0, heavyMs = 0, lightMs = 0;
    const changes = [];
    while (now < seconds * 1000) {
      const phase = burstEvery === Infinity ? Infinity : (now + burstEvery - 2000) % burstEvery;
      const inBurst = now < calmAfter && phase < burstFor;
      // after calmAfter the load has dropped: every level holds the refresh now
      const calm = now >= calmAfter;
      const dt = inBurst ? 30 : !calm && governor.ratio() > HEAVY ? ((i++ % 2) ? 26.7 : 13.3) : 14.3;
      now += dt;
      const changed = governor.observe(dt, now);
      if (changed !== null) changes.push({ at: Math.round(now), ratio: changed });
      if (governor.ratio() > HEAVY) heavyMs += dt; else lightMs += dt;
    }
    return { changes, heavyMs, lightMs, final: governor.ratio(), duration: Math.round(now) };
  };

  test('a level that cannot hold the refresh is not climbed back into', () => {
    const gov = createAdaptiveGovernor(1.25, 1.0, LIVE);
    const r = simulate(gov, 100, { burstEvery: 25000, burstFor: 1500 });
    assert.equal(r.final, 1.0, `ended at ${r.final} after ${JSON.stringify(r.changes)}`);
    assert.ok(r.changes.length >= 3 && r.changes.length <= 6, `changes ${JSON.stringify(r.changes)}`);
    // After the first time the light level is reached, every climb is a short failed
    // probe: an up-change is followed by a down within the trial window.
    const afterLight = r.changes.slice(r.changes.findIndex(c => c.ratio <= HEAVY) + 1);
    assert.ok(afterLight.length >= 2, `no probe recorded ${JSON.stringify(r.changes)}`);
    for (let k = 0; k < afterLight.length; k += 2) {
      const up = afterLight[k], down = afterLight[k + 1];
      assert.ok(up && up.ratio > HEAVY, `expected a climb ${JSON.stringify(afterLight)}`);
      assert.ok(down && down.ratio <= HEAVY, `probe was kept ${JSON.stringify(afterLight)}`);
      assert.ok(down.at - up.at < 6000, `probe took ${down.at - up.at} ms`);
    }
    // The light level dominates: probes and the initial settling are a minority.
    assert.ok(r.heavyMs / (r.heavyMs + r.lightMs) < 0.4, `heavy share ${r.heavyMs / (r.heavyMs + r.lightMs)}`);
  });

  test('a level that holds the refresh is never touched', () => {
    const gov = createAdaptiveGovernor(1.25, 1.0, LIVE);
    let now = 0, changes = 0;
    while (now < 60000) {
      now += 16;
      if (gov.observe(16, now) !== null) changes++;
    }
    assert.equal(changes, 0);
    assert.equal(gov.ratio(), 1.25);
  });

  test('after the load drops, a long clean run earns the sharpness back', () => {
    const gov = createAdaptiveGovernor(1.25, 1.0, LIVE);
    const r = simulate(gov, 110, { burstEvery: 25000, burstFor: 1500, calmAfter: 30000 });
    assert.equal(r.final, 1.25, `ended at ${r.final} after ${JSON.stringify(r.changes)}`);
    // two step-downs from the initial bursts, then two accepted re-probes
    assert.equal(r.changes.length, 4, `changes ${JSON.stringify(r.changes)}`);
    assert.ok(r.changes[0].ratio < 1.25 && r.changes[1].ratio < r.changes[0].ratio, 'step-downs');
    assert.ok(r.changes[2].ratio > r.changes[1].ratio && r.changes[3].ratio > r.changes[2].ratio, 're-probes');
  });

  console.log(`\n${passed} passed`);
} finally {
  await server.close();
}
