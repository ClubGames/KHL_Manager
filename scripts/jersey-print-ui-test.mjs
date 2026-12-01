// CHROMIUM_PATH=/tmp/chromium node scripts/jersey-print-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
  await page.goto((process.env.BASE_URL ?? 'http://localhost:5173') + '/scripts/fixtures/jersey-preview.html');
  await page.waitForFunction(() => window.jerseyPreview);
  for (const goalie of [false, true]) for (const view of ['front', 'back']) {
    const result = await page.evaluate(async ({ goalie, view }) => {
      const p = window.jerseyPreview;
      const T = p.T;
      const count = () => { const gl = p.renderer.getContext(), pixels = new Uint8Array(800 * 700 * 4); gl.readPixels(0, 0, 800, 700, gl.RGBA, gl.UNSIGNED_BYTE, pixels); let white = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 170 && pixels[i + 1] > 170 && pixels[i + 2] > 170) white++; return white; };
      p.render({ goalie, view, moving: false, lit: true }); const lit = count();
      const figure = p.figure(); let mesh;
      figure.rig.traverse(o => { if (o.isSkinnedMesh && /Body_1/.test(o.name)) mesh = o; });
      const rest = Array.from(mesh.geometry.attributes.jerseyRest.array);
      const vertex = i => figure.root.worldToLocal(mesh.localToWorld(mesh.applyBoneTransform(i, new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, i))));
      const candidates = [];
      for (let i = 0; i < rest.length / 3; i++) if (Math.abs(rest[i * 3]) < .15 && rest[i * 3 + 1] > 1.2 && rest[i * 3 + 1] < 1.5) candidates.push([i, vertex(i)]);
      p.render({ moving: true });
      const deform = Math.max(...candidates.map(([i, point]) => vertex(i).distanceTo(point)));
      const stableUV = rest.every((v, i) => v === mesh.geometry.attributes.jerseyRest.array[i]);
      p.render({ lit: false }); const dark = count();
      const noDecals = [];
      figure.root.traverse(o => { if (o.isMesh && o.geometry.type === 'PlaneGeometry' && o.material.map) noDecals.push(o.name); });
      return { lit, dark, deform, stableUV, material: mesh.material.type, noDecals };
    }, { goalie, view });
    assert.ok(result.lit > 1000 && result.dark < result.lit * .01, `${goalie} ${view}: unlit print remains visible: ${JSON.stringify(result)}`);
    assert.ok(result.stableUV && result.deform > .01, 'print coordinates must stay attached while the actual skin deforms');
    assert.equal(result.material, 'MeshStandardMaterial');
    assert.deepEqual(result.noDecals, [], 'floating canvas/logo planes remain');
    console.log(`✓ ${goalie ? 'goalie' : 'skater'} ${view}: artwork is on deforming cloth; light off removes lit ink (${result.lit} → ${result.dark} bright pixels)`);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
