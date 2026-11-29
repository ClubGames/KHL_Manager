// The real 3D figures in a fight (playerModel.ts skate({ fight }) + fightMotion.ts, as LiveScene3D drives them: each
// one's target the other man's face of the frame before): the stick and the gloves gone and bare fists, a punch that
// lands getting to the other man's face (with the throwing hand: the right of a righty, the left of a lefty), the
// holding hand on his jersey, the helmet off and the hair under it, the copies left on the ice where the real gear was;
// the skates on the ice throughout, nothing undefined in the pose.
// Start Vite first. Optional deps: npm install --no-save --package-lock=false @playwright/test
// BASE_URL=http://localhost:5173 CHROMIUM_PATH=/path/to/chromium node scripts/fight-pose-ui-test.mjs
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
  /** Two fighters face to face (as the rink sets them), frame by frame through the whole fight. */
  const run = pair => page.evaluate(async ([idA, idB, handA, handB]) => {
    const { fightPlan, fightPose, FIGHT_DUR } = await import('/src/components/fightMotion.ts');
    const mod = await import('/src/components/playerModel.ts');
    const tpl = await mod.loadPlayerTemplate();
    const base = { trim: '#fff', trim2: '#000', pants: '#1a1f27', sockTrim: '#fff', glove: '#1a1f27', numberFill: '#fff', numberStroke: '#000' };
    const kits = [{ ...base, jersey: '#c22', helmet: '#c22', socks: '#c22', number: '17', hair: '#2b1d12', hand: handA }, { ...base, jersey: '#1d3f8a', helmet: '#fff', socks: '#1d3f8a', number: '44', hair: '#c9a36a', hand: handB }];
    const plans = [fightPlan(idA, idB, true), fightPlan(idB, idA, false)];
    const figs = [], groups = [];
    let T;
    for (let i = 0; i < 2; i++) {
      const f = new mod.PlayerFigure(tpl, kits[i]);
      T = { Group: f.root.constructor, Vector3: f.root.position.constructor };
      f.root.rotation.y = Math.PI / 2;
      const g = new T.Group(); g.add(f.root);
      g.position.set(i ? .39 : -.39, 0, 0); g.rotation.y = i ? Math.PI : 0; g.updateMatrixWorld(true);
      figs.push(f); groups.push(g);
    }
    const bone = (f, n) => { let o; f.root.traverse(b => { if (!o && b.isBone && b.name === n) o = b; }); return o.getWorldPosition(new T.Vector3()); };
    const faces = [null, null], frames = [];
    let bad = 0;
    const DT = 1 / 30;
    for (let s = 0; s <= FIGHT_DUR; s += DT) {
      const fr = { s, f: [] };
      for (let i = 0; i < 2; i++) {
        const f = figs[i], me = plans[i], foe = plans[1 - i], fp = fightPose(me, foe, s, i === 0);
        f.setBare({ gloves: fp.gloveOff, helmet: fp.helmetOff });
        const og = groups[1 - i].position, target = f.root.worldToLocal(faces[1 - i] ? faces[1 - i].clone() : new T.Vector3(og.x, 1.5, og.z));
        f.skate(0, 0, undefined, 0, { move: 'fight', moveT: s / FIGHT_DUR, noStick: fp.stickOff, fight: { ...fp, foe: target, righty: me.righty }, now: s });
        f.root.updateMatrixWorld(true);
      }
      for (let i = 0; i < 2; i++) {
        const f = figs[i], fp = fightPose(plans[i], plans[1 - i], s, i === 0);
        const face = f.faceWorld(new T.Vector3());
        f.root.traverse(b => { if (b.isBone && ![b.position.x, b.quaternion.x, b.quaternion.w].every(Number.isFinite)) bad++; });
        fr.f.push({ fp, face: face.toArray(), L: bone(f, 'HandL').toArray(), R: bone(f, 'HandR').toArray(), neck: bone(f, 'Neck').toArray(), gap: f.iceGap(),
          glove: [f.gloveGrp.L.visible, f.gloveGrp.R.visible], helmet: f.helmet.visible, hair: f.hair?.visible ?? null, stick: f.shaft.visible });
        faces[i] = face;
      }
      frames.push(fr);
    }
    // the copies of the gear (the last frame: everything off) where the real pieces are
    const f0 = figs[0];
    f0.setBare(null); f0.skate(0, 0, undefined, 0, { move: 'fight', moveT: .05, fight: { ...fightPose(plans[0], plans[1], .1, true), foe: null, righty: plans[0].righty }, now: .1 });
    const where = o => { o.updateMatrixWorld(true); return o.getWorldPosition(new T.Vector3()); };
    const clones = ['gloveL', 'gloveR', 'stick', 'helmet'].map(k => {
      const c = f0.gearClone(k), src = k === 'stick' ? f0.shaft : k === 'helmet' ? f0.helmet : f0.gloveGrp[k === 'gloveL' ? 'L' : 'R'];
      return { k, d: where(c).distanceTo(where(src)), meshes: c.children.length };
    });
    return { plans, frames, bad, clones };
  }, pair);

  const pairs = [['p17', 'p44', 'R', 'L'], ['0~avangard-c01', '1~ak-bars-c01', 'L', 'L'], ['0~ska-d04', '1~cska-f11', 'R', 'R']];
  const runs = [];
  for (const p of pairs) runs.push(await run(p));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const at = (r, t) => r.frames.reduce((b, f) => (Math.abs(f.s - t) < Math.abs(b.s - t) ? f : b));

  await test('the stick and the gloves off at their moment, bare hands after; helmet off and the hair under it', () => {
    for (const r of runs) for (let i = 0; i < 2; i++) {
      const me = r.plans[i], foe = r.plans[1 - i];
      assert.ok(at(r, me.stick - .05).f[i].stick && !at(r, me.stick + .05).f[i].stick, 'the stick');
      const last = r.frames[r.frames.length - 1].f[i];
      assert.deepEqual(last.glove, [false, false], 'gloves still on at the end');
      assert.ok(at(r, .05).f[i].glove.every(Boolean), 'gloves off from the start');
      if (foe.pull !== null) { assert.ok(!last.helmet && last.hair, 'helmet pulled off: no hair'); assert.ok(at(r, foe.pull - .2).f[i].helmet); }
      else assert.ok(last.helmet && !last.hair, 'the helmet off without a pull');
    }
  });
  await test('a punch that lands gets to the other man\'s face — with the throwing hand', () => {
    let n = 0;
    for (const r of runs) for (let i = 0; i < 2; i++) {
      const me = r.plans[i], fist = me.righty ? 'R' : 'L';
      for (const p of me.punches.filter(p => p.land)) {
        const fr = at(r, p.t), d = dist(fr.f[i][fist], fr.f[1 - i].face);
        assert.ok(d < .2, `${pairs[runs.indexOf(r)][i]} ${p.kind} at ${p.t.toFixed(2)}: the fist ${d.toFixed(2)} m from the face`);
        n++;
      }
      // and a jab while they size each other up is short of it
      for (const p of me.punches.filter(p => p.kind === 'jab')) { const d = dist(at(r, p.t).f[i][fist], at(r, p.t).f[1 - i].face); assert.ok(d > .12, `a jab landing (${d.toFixed(2)})`); }
    }
    assert.ok(n >= 6, `${n} landed punches checked`);
  });
  await test('the holding hand on the other man\'s jersey once he grabs it', () => {
    for (const r of runs) for (let i = 0; i < 2; i++) {
      const me = r.plans[i], hold = me.righty ? 'L' : 'R';
      for (const t of [me.grab + .35, me.grab + .9]) {
        if (me.pull !== null && t > me.pull - .5 && t < me.pull + .7) continue;
        const fr = at(r, t), d = dist(fr.f[i][hold], fr.f[1 - i].neck);
        assert.ok(d < .32, `${pairs[runs.indexOf(r)][i]} at ${t.toFixed(2)}: the holding hand ${d.toFixed(2)} m from his collar`);
      }
      if (me.pull !== null) { const fr = at(r, me.pull), d = dist(fr.f[i][hold], fr.f[1 - i].face); assert.ok(d < .3, `pulling the helmet from ${d.toFixed(2)} m`); }
    }
  });
  await test('on his skates throughout (nothing under the ice, not floating), the pose all numbers', () => {
    for (const r of runs) {
      assert.equal(r.bad, 0);
      for (const fr of r.frames) for (const f of fr.f) assert.ok(f.gap > -.02 && f.gap < .06, `gap ${f.gap.toFixed(3)} at ${fr.s.toFixed(2)}`);
    }
  });
  await test('the copies left on the ice start where the real gear is', () => {
    for (const c of runs[0].clones) { assert.ok(c.d < .02, `${c.k} ${c.d.toFixed(3)} m off`); assert.ok(c.meshes > 0, `${c.k}: empty`); }
  });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log(`\n${pass} fight pose tests passed`);
