// Isolated CPU benchmark, NOT a whole-game FPS claim.
// node scripts/arm-motion-bench.mjs 353272a
import { createServer } from 'vite';
import { Quaternion, Vector3 } from 'three';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const ref = process.argv[2] ?? '353272a';
mkdirSync('.cache/arm-bench', { recursive: true });
writeFileSync('.cache/arm-bench/baseline.ts', execFileSync('git', ['show', `${ref}:src/components/armMotion.ts`]));
const server = await createServer({ optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
try {
  const { ArmMotion: Before } = await server.ssrLoadModule('/.cache/arm-bench/baseline.ts');
  const { ArmMotion: After } = await server.ssrLoadModule('/src/components/armMotion.ts');
  const a = new Before(), b = new After(), axis = new Vector3(.2, .8, .3).normalize(), q = new Quaternion(), p = new Vector3();
  let maxComponentDifference = 0;
  for (let i = 0; i < 10000; i++) {
    const time = i / 60, da = a.begin(time), db = b.begin(time);
    q.setFromAxisAngle(axis, Math.sin(time * 3)); p.set(Math.cos(time), Math.sin(time * 2), .5);
    for (let k = 0; k < 8; k++) {
      const x = a.rotation('b' + k, q, da).toArray(), y = b.rotation('b' + k, q, db).toArray();
      maxComponentDifference = Math.max(maxComponentDifference, ...x.map((v, j) => Math.abs(v - y[j])));
    }
    assert.ok(a.point('p', p, p, da, true).distanceTo(b.point('p', p, p, db, true)) < 1e-12);
  }
  assert.ok(maxComponentDifference < 1e-12, 'optimization must preserve equations');
  const run = C => {
    const motion = new C(), start = performance.now();
    for (let i = 0; i < 30000; i++) {
      const dt = motion.begin(i / 60); q.setFromAxisAngle(axis, Math.sin(i / 20));
      for (let k = 0; k < 8; k++) motion.rotation('b' + k, q, dt);
    }
    return performance.now() - start;
  };
  run(Before); run(After);
  const before = [], after = [];
  for (let i = 0; i < 7; i++) {
    if (i % 2) { after.push(run(After)); before.push(run(Before)); }
    else { before.push(run(Before)); after.push(run(After)); }
  }
  const median = values => values.sort((a, b) => a - b)[3];
  console.log(JSON.stringify({ baseline: ref, beforeMs: median(before), afterMs: median(after), maxComponentDifference, rotationCalls: 240000, samples: 7 }, null, 2));
} finally { await server.close(); }
