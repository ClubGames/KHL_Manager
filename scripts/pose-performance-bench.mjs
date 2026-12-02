// CPU-only real GLB benchmark. Not a renderer/device FPS measurement.
// node scripts/pose-performance-bench.mjs > .cache/pose-bench.json
import { Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const result = {};
  for (const mode of ['waiting-wing', 'centre', 'carrier', 'skating', 'scene-held']) {
    const runs = [];
    for (let run = 0; run < 3; run++) {
      const f = fixture.make('R'), samples = [], reach = new Vector3(-.4, 0, 1);
      for (let i = 0; i < 180; i++) {
        const time = i / 60, start = performance.now();
        if (mode === 'scene-held' && i > 60) f.holdMotion(time);
        else f.skate(time * 6, mode === 'skating' || mode === 'carrier' ? .4 : 0, undefined, 0,
          { now: time, ...(mode === 'centre' ? { faceoff: 1 } : {}), ...(mode === 'carrier' ? { reach, reachWeight: 1 } : {}) });
        if (i > 60) samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      runs.push({ medianMs: samples[Math.floor(samples.length * .5)], p95Ms: samples[Math.floor(samples.length * .95)] });
      f.dispose();
    }
    const medians = runs.map(r => r.medianMs).sort((a, b) => a - b);
    result[mode] = { medianMs: medians[1], runs };
  }
  console.log(JSON.stringify({ note: 'CPU pose updates only; excludes rendering, AI, GPU and device/browser overhead', framesPerRun: 180, measuredAfterFrame: 60, result }, null, 2));
} finally { await fixture.close(); }
