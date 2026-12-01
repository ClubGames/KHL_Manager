// node scripts/jersey-print-test.mjs — rest coordinates and asynchronous shared print lifecycle.
import assert from 'node:assert/strict';
import * as T from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { attachJerseyPrint } = await fixture.load('/src/components/jerseyPrint.ts');
  const source = new T.MeshStandardMaterial(); source.visible = false;
  const texture = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const back = texture.clone(), cloth = new T.MeshStandardMaterial();
  attachJerseyPrint(cloth, back, source);
  const shader = { uniforms: {}, vertexShader: T.ShaderLib.standard.vertexShader, fragmentShader: T.ShaderLib.standard.fragmentShader };
  cloth.onBeforeCompile(shader, {});
  assert.equal(shader.uniforms.uHasCrestPrint.value, 0);
  assert.equal(shader.uniforms.uBackPrint.value, back);
  source.map = texture; source.visible = true;
  cloth.onBeforeRender();
  assert.equal(shader.uniforms.uHasCrestPrint.value, 1);
  assert.equal(shader.uniforms.uCrestPrint.value, texture);
  assert.ok(shader.fragmentShader.indexOf('vec2 backUV') < shader.fragmentShader.indexOf('#include <lights_physical_fragment>'), 'ink must enter diffuse albedo before lighting');
  assert.ok(shader.vertexShader.includes('vJerseyRest = jerseyRest;'));
  assert.ok(cloth.customProgramCacheKey().includes('jersey-print-1'));
  let disposed = false; texture.addEventListener('dispose', () => { disposed = true; });
  cloth.dispose(); assert.equal(disposed, false, 'cloth disposed a cached club texture');
  const first = fixture.make('L'), second = fixture.make('R');
  let mesh;
  first.rig.traverse(o => { if (o.isSkinnedMesh && /Body_1/.test(o.name)) mesh = o; });
  const coords = mesh.geometry.attributes.jerseyRest;
  assert.ok(coords && coords.count === mesh.geometry.attributes.position.count);
  const snapshot = coords.array.slice();
  for (const kind of ['wrist', 'slap', 'backhand']) for (let i = 0; i <= 60; i++) first.skate(i / 10, .5, -1 + i / 20, 0, { kind, now: i / 60 });
  first.resetMotion();
  assert.deepEqual(coords.array, snapshot, 'animation rewrote the print coordinates');
  first.dispose();
  second.skate(1, .5, undefined, 0, { now: 0 });
  second.dispose();
  back.dispose(); texture.dispose(); source.dispose();
  console.log('✓ cloth albedo shader, late crest loading, shared texture ownership, immutable rest coordinates, mirrored clones and reset/disposal');
} finally { await fixture.close(); }
