// Optimisation must not change contacts, including parallel/degenerate segments.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { segmentGap, segmentDistance } = await fixture.load('/src/components/limbClearance.ts');
  const reference = (a, b, c, d) => {
    const u = b.clone().sub(a), v = d.clone().sub(c), w = a.clone().sub(c);
    const uu = u.lengthSq(), vv = v.lengthSq(), uv = u.dot(v), uw = u.dot(w), vw = v.dot(w);
    const clamp = x => Math.max(0, Math.min(1, x));
    let s = 0, t = 0;
    if (uu < 1e-12) t = vv < 1e-12 ? 0 : clamp(vw / vv);
    else if (vv < 1e-12) s = clamp(-uw / uu);
    else {
      const den = uu * vv - uv * uv;
      s = den > 1e-12 ? clamp((uv * vw - uw * vv) / den) : 0;
      t = (uv * s + vw) / vv;
      if (t < 0) { t = 0; s = clamp(-uw / uu); }
      else if (t > 1) { t = 1; s = clamp((uv - uw) / uu); }
    }
    const p = a.clone().addScaledVector(u, s), q = c.clone().addScaledVector(v, t);
    return { s, t, distance: p.distanceTo(q), push: p.sub(q) };
  };
  let seed = 94723, maxError = 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000 * 4 - 2; };
  const vector = () => new Vector3(random(), random(), random());
  for (let i = 0; i < 100000; i++) {
    const a = vector(), b = i % 9 === 0 ? a.clone() : vector();
    const c = vector(), d = i % 11 === 0 ? c.clone() : i % 7 === 0 ? c.clone().add(b.clone().sub(a)) : vector();
    const expected = reference(a, b, c, d), actual = segmentGap(a, b, c, d);
    const error = Math.max(Math.abs(actual.s - expected.s), Math.abs(actual.t - expected.t),
      Math.abs(actual.distance - expected.distance), actual.push.distanceTo(expected.push),
      Math.abs(segmentDistance(a, b, c, d) - expected.distance));
    maxError = Math.max(maxError, error);
    assert.ok(error < 1e-12, `segment ${i}: changed collision result ${error}`);
  }
  console.log('PASS 100000 deterministic segment pairs vs former vector kernel', { maxError });
} finally { await fixture.close(); }
