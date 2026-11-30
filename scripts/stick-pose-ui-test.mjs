// The real 3D figure with his stick (playerModel.ts skate(), as LiveScene3D drives it): skating, carrying the puck, the
// wrist shot, the slap shot, the backhand, the dekes, the checks, the fouls, the stances, the celebrations, reaching
// for the puck all round him — for a left and a right shot. The stick never goes through his body or between his legs;
// both gloves are on the shaft whenever he holds it in two hands (the top one always, unless the move takes it off);
// the arms are not bent the wrong way round; a stick on the ice lies at a stick's angle — not stood up with the knob by
// his face; the modelled stick (the taped knob, the graphic, the curved blade) stands upright on the ice.
// Start Vite first. Optional deps: npm install --no-save --package-lock=false @playwright/test
// BASE_URL=http://localhost:5173 CHROMIUM_PATH=/path/to/chromium node scripts/stick-pose-ui-test.mjs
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
  /** Poses the figure for each case and measures it in his own frame: the shaft against the body's capsules, each
   *  glove's fist off the shaft line, the elbows, the stick's lie, the blade's up. */
  const measure = cases => page.evaluate(async cases => {
    const mod = await import('/src/components/playerModel.ts');
    const tpl = await mod.loadPlayerTemplate();
    const kit = { jersey: '#c22', trim: '#fff', trim2: '#000', pants: '#1a1f27', socks: '#c22', sockTrim: '#fff', helmet: '#c22', glove: '#1a1f27', number: '17', numberFill: '#fff', numberStroke: '#000' };
    const out = [];
    for (const c of cases) {
      const f = new mod.PlayerFigure(tpl, { ...kit, hand: c.hand });
      const V = f.root.position.constructor, Q = f.root.quaternion.constructor, G = f.root.constructor;
      f.root.rotation.y = Math.PI / 2;
      const g = new G(); g.add(f.root); g.updateMatrixWorld(true);
      const [phase, amp, shot, cheer, o] = c.args;
      const opts = { ...o };
      if (Array.isArray(opts.reach)) opts.reach = new V(...opts.reach);
      for (let it = 0; it < 2; it++) f.skate(phase, amp, shot ?? undefined, cheer, opts);
      f.root.updateMatrixWorld(true);
      const bone = n => { let b; f.root.traverse(x => { if (!b && x.isBone && x.name === n) b = x; }); return b; };
      const P = n => f.root.worldToLocal(bone(n).getWorldPosition(new V()));
      const W = v => f.root.worldToLocal(v.clone());
      f.shaft.updateMatrixWorld(true); f.blade.updateMatrixWorld(true);
      const a = W(new V(0, -.5, 0).applyMatrix4(f.shaft.matrixWorld)), b = W(new V(0, .5, 0).applyMatrix4(f.shaft.matrixWorld));
      const dir = b.clone().sub(a).normalize();
      const segDist = (p0, p1, q0, q1) => { let best = 1e9; for (let i = 0; i <= 32; i++) { const p = p0.clone().lerp(p1, i / 32), d = q1.clone().sub(q0), t = Math.max(0, Math.min(1, p.clone().sub(q0).dot(d) / d.lengthSq())); best = Math.min(best, p.distanceTo(q0.clone().addScaledVector(d, t))); } return best; };
      const clash = {};
      for (const [u, v, r] of [['Hips', 'Chest', .15], ['Chest', 'Neck', .15], ['UpperLegL', 'LowerLegL', .085], ['UpperLegR', 'LowerLegR', .085], ['LowerLegL', 'FootL', .06], ['LowerLegR', 'FootR', .06]]) {
        const d = segDist(a, b, P(u), P(v)) - r - .016; if (d < 0) clash[u + '-' + v] = -d;
      }
      const grip = {};
      for (const sd of ['L', 'R']) {
        const fist = W(f.gloveGrp[sd].children[0].getWorldPosition(new V())), t = fist.clone().sub(a).dot(dir);
        const s = P('UpperArm' + sd), e = P('LowerArm' + sd), h = P('Hand' + sd);
        grip[sd] = { off: fist.distanceTo(a.clone().addScaledVector(dir, t)), elbow: s.clone().sub(e).angleTo(h.clone().sub(e)) * 57.3, height: h.y, shoulderY: s.y };
      }
      // the blade's own up (its y) against the ice's
      const bq = f.root.getWorldQuaternion(new Q()).invert().multiply(f.blade.getWorldQuaternion(new Q()));
      const bladeUp = new V(0, 1, 0).applyQuaternion(bq).y;
      const nums = [a.x, a.y, a.z, b.x, b.y, b.z, grip.L.off, grip.R.off, grip.L.elbow, grip.R.elbow, bladeUp];
      out.push({ name: c.name, hand: c.hand, clash, grip, heelY: a.y, topY: b.y, rise: dir.y, neck: P('Neck').y, bladeUp, finite: nums.every(Number.isFinite), colors: !!f.shaft.geometry.getAttribute('color') });
    }
    return out;
  }, cases);

  const core = [], all = [];
  const add = (list, name, args) => { for (const hand of ['L', 'R']) list.push({ name: `${name} ${hand}`, hand, args }); };
  const reach = [-.4, 0, 1];
  for (const ph of [0, 1.57, 3.14, 4.71]) add(core, `stride ${ph}`, [ph, 1, null, 0, {}]);
  add(core, 'carry', [0, .6, null, 0, { reach, reachWeight: 1 }]);
  for (const s of [-.8, -.4, -.1, .2, .8]) add(core, `wrist ${s}`, [0, .4, s, 0, { kind: 'wrist', reach, reachWeight: 1 }]);
  for (const s of [-.8, -.4, -.1, .2, .8]) add(core, `slap ${s}`, [0, .4, s, 0, { kind: 'slap', reach, reachWeight: 1 }]);
  for (const s of [-.1, .4]) add(core, `backhand ${s}`, [0, .4, s, 0, { kind: 'backhand', reach, reachWeight: 1 }]);
  const moves = ['side', 'toe', 'between', 'spin', 'fake', 'shoulder', 'hip', 'pin', 'lift', 'reach', 'push', 'kick', 'fHead', 'fElbow', 'fKnee', 'fSlash', 'fHigh', 'fTrip', 'fHook', 'fHold', 'fCross', 'fBoard', 'fRough', 'cel1', 'cel2', 'cel3', 'cel4', 'celStick', 'celKnee', 'celPump'];
  for (const mv of moves) for (const mt of [.3, .6]) add(all, `${mv} ${mt}`, [0, .6, null, 0, { move: mv, moveT: mt, now: 1.3, reach: [-.3, 0, 1.2] }]);
  for (const st of ['block', 'oneTimer', 'call', 'vision', 'hustle', 'protect', 'board', 'sweep']) add(all, `stance ${st}`, [0, .5, null, 0, { stance: st, stanceT: 1, now: 1.1 }]);
  for (const k of ['check', 'poke']) add(all, k, [0, .6, null, 0, { [k]: 1 }]);
  for (const d of [-1, 1]) add(all, `deke ${d}`, [0, .6, null, 0, { deke: d }]);
  for (const kind of ['pass', 'saucer', 'snap', 'tip']) for (const s of [-.5, .1, .6]) add(all, `${kind} ${s}`, [0, .4, s, 0, { kind, reach: [-.4, 0, 1], reachWeight: 1 }]);
  const gait = { burst: 0, stop: 0, stopSide: 1, back: 0, shuffle: 0, cross: 0, oneHand: 0 };
  for (const k of ['burst', 'stop', 'back', 'cross', 'oneHand']) add(all, `gait ${k}`, [0, 1, null, 0, { gait: { ...gait, [k]: 1 } }]);
  add(all, 'idle', [0, 0, null, 0, { idle: 1, t: 2, seed: .3 }]);
  for (const rx of [-1, -.5, 0, .5]) for (const rz of [.4, .8, 1.4]) add(all, `reach ${rx},${rz}`, [0, .5, null, 0, { reach: [rx, 0, rz], reachWeight: 1 }]);
  const res = await measure([...core, ...all]);
  const coreRes = res.slice(0, core.length);
  const top = r => r.hand === 'L' ? 'R' : 'L', low = r => r.hand === 'L' ? 'L' : 'R';

  await test('nothing NaN, and the skater\'s stick is the modelled one', () => {
    for (const r of res) assert.ok(r.finite, `${r.name}: NaN`);
    assert.ok(res.every(r => r.colors), 'the shaft carries its graphic and tape (vertex colours)');
  });
  await test('the stick never through his body: not the stomach or the chest, in any pose (both hands)', () => {
    for (const r of res) for (const k of ['Hips-Chest', 'Chest-Neck']) assert.ok(!(r.clash[k] > .02), `${r.name}: ${k} ${r.clash[k]?.toFixed(3)} m into him`);
  });
  await test('nor through (or between) his legs', () => {
    for (const r of res) for (const [k, d] of Object.entries(r.clash)) assert.ok(d < .03, `${r.name}: ${k} ${d.toFixed(3)} m`);
    for (const r of coreRes) assert.ok(Object.values(r.clash).every(d => d < .005), `${r.name}: ${JSON.stringify(r.clash)}`);
  });
  await test('skating and carrying: the gloves within grip distance; an extreme shot may release the lower hand', () => {
    for (const r of coreRes) assert.ok(r.grip[top(r)].off < .12, `${r.name}: top glove ${r.grip[top(r)].off.toFixed(2)} m off the shaft`);
    for (const r of coreRes.filter(r => !/^stride|^carry/.test(r.name))) assert.ok(r.grip[low(r)].off < .45, `${r.name}: bottom glove ${r.grip[low(r)].off.toFixed(2)} m off`);
    for (const r of coreRes.filter(r => /^stride|^carry/.test(r.name))) assert.ok(r.grip[low(r)].off < .17, `${r.name}: bottom glove ${r.grip[low(r)].off.toFixed(2)} m off`);
    const off = coreRes.filter(r => r.grip[low(r)].off >= .17).map(r => r.name);
    assert.ok(off.length <= coreRes.length / 5, `the bottom glove off in ${off.join(', ')}`);
  });
  await test('the top hand on the stick whatever he does with it (but a celebration or a foul that takes it off)', () => {
    for (const r of res.filter(r => !/^(cel|f[A-Z])/.test(r.name))) assert.ok(r.grip[top(r)].off < .17, `${r.name}: top glove ${r.grip[top(r)].off.toFixed(2)} m off`);
  });
  await test('the arms not folded up or bent the wrong way while he holds it', () => {
    for (const r of coreRes) for (const sd of ['L', 'R']) assert.ok(r.grip[sd].elbow > 45, `${r.name}: ${sd} elbow ${r.grip[sd].elbow.toFixed(0)}°`);
  });
  await test('a steeper choked grip is allowed, but the hand stays below the shoulder and the knob below the face', () => {
    for (const r of coreRes.filter(r => r.heelY < .1)) {
      assert.ok(r.rise < .965, `${r.name}: shaft rising at ${(Math.asin(Math.min(1, r.rise)) * 57.3).toFixed(0)}°`);
      assert.ok(r.grip[top(r)].height < r.grip[top(r)].shoulderY + .03, `${r.name}: top hand by the head`);
      assert.ok(r.topY < r.neck + .105, `${r.name}: knob at ${r.topY.toFixed(2)} m (neck ${r.neck.toFixed(2)})`);
    }
  });
  await test('the blade stands upright on the ice, not rolled onto its face', () => {
    for (const r of coreRes.filter(r => r.heelY < .1)) assert.ok(r.bladeUp > .95, `${r.name}: blade up ${r.bladeUp.toFixed(2)}`);
  });
  await test('the bottom hand lets go only when it must (fewer than a third of all the poses)', () => {
    const off = res.filter(r => r.grip[low(r)].off > .17).length;
    assert.ok(off < res.length / 3, `${off} of ${res.length}`);
  });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log(`\n${pass} stick pose tests passed`);
