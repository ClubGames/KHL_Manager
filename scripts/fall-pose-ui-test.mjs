// The real 3D figure going down (playerModel.ts skate({ fall }) + fallMotion.ts, as LiveScene3D drives them): every
// kind of fall and the dive, from the first tip to lying there and getting up — no part of him (helmet, hands,
// elbows, knees, skates) and no part of the stick under the ice, and once down he lies on it rather than hovering;
// face first he goes down ahead of himself, on his back behind, on a side to that side, a dive straight ahead.
// Start Vite first. Optional deps: npm install --no-save --package-lock=false @playwright/test
// BASE_URL=http://localhost:5173 CHROMIUM_PATH=/path/to/chromium node scripts/fall-pose-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--no-sandbox', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
let pass = 0;
const test = async (name, fn) => { await fn(); pass++; console.log('✓', name); };
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(process.env.BASE_URL ?? 'http://localhost:5173');
  /** Poses the figure for each case the way the live scene does, frame after frame (the lift carried over), and
   *  measures it in world space: the lowest point of the body over the ice, the stick's ends, the head. */
  const measure = cases => page.evaluate(async cases => {
    const { fallTilt, tiltGroup, restOnIce } = await import('/src/components/fallMotion.ts');
    const mod = await import('/src/components/playerModel.ts');
    const tpl = await mod.loadPlayerTemplate();
    const kit = { jersey: '#c22', trim: '#fff', trim2: '#000', pants: '#1a1f27', socks: '#c22', sockTrim: '#fff', helmet: '#c22', glove: '#1a1f27', number: '17', numberFill: '#fff', numberStroke: '#000' };
    const out = [];
    for (const c of cases) {
      const f = new mod.PlayerFigure(tpl, { ...kit, hand: c.hand ?? 'L' });
      // three's classes from the app's own copy of it (a bare 'three' import does not resolve in here)
      const T = { Group: f.root.constructor, Vector3: f.root.position.constructor };
      f.root.rotation.y = Math.PI / 2;
      const g = new T.Group(); g.add(f.root);
      let y = 0, worst = Infinity;
      // the fall builds up over a few frames: the scene keeps the lift from the frame before
      for (let fr = 0; fr <= 6; fr++) {
        const k = fr / 6, fall = c.fall * k + (c.from ?? c.fall) * (1 - k);
        const st = { tip: fall, up: c.up ?? 0, impact: c.impact ?? 0, settle: c.settle ?? 1, seed: c.seed ?? .3 };
        const tilt = fallTilt(c.kind, c.side ?? 1, fall, st, !!c.dive);
        g.position.set(0, y, 0); tiltGroup(g, c.yaw ?? 0, tilt); g.updateMatrixWorld(true);
        f.skate(0, 0, undefined, 0, { down: fall, move: c.dive ? 'dive' : undefined, moveT: c.dive ? (c.mt ?? .5) : undefined, pitch: c.dive ? tilt.pitch : undefined, pitchLift: c.dive ? g.position.y : undefined, fall: c.dive ? undefined : { ...st, kind: c.kind, side: c.side ?? 1 } });
        y = restOnIce(g, f.iceGap(), fall, st, !!c.dive); g.updateMatrixWorld(true);
        f.keepStickOnIce();
        worst = Math.min(worst, f.iceGap());
      }
      const P = n => { let o; f.root.traverse(b => { if (!o && b.isBone && b.name === n) o = b; }); return o ? o.getWorldPosition(new T.Vector3()) : null; };
      const head = P('Head'), hips = P('Hips') ?? P('Hip'), feet = g.getWorldPosition(new T.Vector3());
      const blade = f.bladeWorld(new T.Vector3());
      // the whole stick: its lowest vertex in world space
      let stickLow = Infinity;
      for (const o of [f.shaft, f.blade]) { // the stick's two meshes (private in TS only)
        o.updateMatrixWorld(true);
        const pos = o.geometry.attributes.position, v = new T.Vector3();
        for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); stickLow = Math.min(stickLow, v.y); }
      }
      out.push({ name: c.name, gap: f.iceGap(), worst, blade: blade.y, stickLow, head: head && [head.x - feet.x, head.y, head.z - feet.z], hips: hips && hips.y, lift: y });
    }
    return out;
  }, cases);

  const kinds = [['front', 1], ['back', 1], ['side', 1], ['side', -1]];
  const phases = [
    { tag: 'tipping', from: 0, fall: .35, settle: 0 }, { tag: 'going over', from: .3, fall: .7, settle: 0 },
    { tag: 'hitting the ice', from: .9, fall: 1, settle: 0, impact: .7 }, { tag: 'bouncing', from: 1, fall: 1, settle: .3, impact: -.4 },
    { tag: 'lying there', from: 1, fall: 1, settle: 1 }, { tag: 'getting up', from: .8, fall: .5, up: .6, settle: 1 },
  ];
  const cases = [];
  for (const [kind, side] of kinds) for (const hand of ['L', 'R']) for (const p of phases) cases.push({ name: `${kind}${side < 0 ? ' (left)' : ''} ${hand} ${p.tag}`, kind, side, hand, ...p });
  for (const hand of ['L', 'R']) for (const [mt, fall] of [[.15, .4], [.4, .8], [.6, 1], [.9, 1]]) cases.push({ name: `dive ${hand} t${mt}`, kind: 'front', side: 1, hand, dive: true, mt, fall, from: fall * .8 });
  const res = await measure(cases);
  const by = n => res.find(r => r.name === n);

  await test('no part of him under the ice, in any fall, at any moment (both hands)', () => {
    for (const r of res) assert.ok(r.worst > -.012, `${r.name}: ${(-r.worst * 100).toFixed(1)} cm into the ice`);
  });
  await test('nor the stick: blade and shaft stay on or over the ice', () => {
    for (const r of res) {
      assert.ok(r.blade > -.005, `${r.name}: blade ${r.blade.toFixed(3)}`);
      if (Number.isFinite(r.stickLow)) assert.ok(r.stickLow > -.03, `${r.name}: stick ${r.stickLow.toFixed(3)} m`);
    }
  });
  await test('once down he lies on the ice — not hovering over it', () => {
    for (const r of res.filter(r => /lying there|dive . t0\.[69]/.test(r.name))) assert.ok(r.gap < .03, `${r.name}: ${(r.gap * 100).toFixed(1)} cm over the ice`);
    for (const r of res.filter(r => /lying there/.test(r.name))) assert.ok(r.head[1] < (/side/.test(r.name) ? .55 : .45), `${r.name}: head ${r.head[1].toFixed(2)} m up`);
  });
  await test('which way: face first ahead, on the back behind, on a side to that side, the dive straight ahead', () => {
    // facing +x (heading 0); his right is +z
    for (const h of ['L', 'R']) {
      const f = by(`front ${h} lying there`).head, b = by(`back ${h} lying there`).head;
      const sr = by(`side ${h} lying there`).head, sl = by(`side (left) ${h} lying there`).head, d = by(`dive ${h} t0.9`).head;
      assert.ok(f[0] > .9 && Math.abs(f[2]) < .6, `front ${h}: head at ${f.map(v => v.toFixed(2))}`);
      assert.ok(b[0] < -.9 && Math.abs(b[2]) < .6, `back ${h}: ${b.map(v => v.toFixed(2))}`);
      assert.ok(sr[2] > .7, `side right ${h}: ${sr.map(v => v.toFixed(2))}`);
      assert.ok(sl[2] < -.7, `side left ${h}: ${sl.map(v => v.toFixed(2))}`);
      assert.ok(d[0] > .5 && Math.abs(d[2]) < .35 && d[1] < .4, `dive ${h}: laid out ahead, ${d.map(v => v.toFixed(2))}`);
    }
  });
  await test('the figure is not lifted off the ice while he is only starting to go', () => {
    for (const r of res.filter(r => /tipping/.test(r.name))) assert.ok(r.lift < .08, `${r.name}: lifted ${r.lift.toFixed(2)}`);
  });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log(`\n${pass} fall pose tests passed`);
