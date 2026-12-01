import * as T from 'three';

/** Rest-space coordinates are vertex attributes, so the print uses the SAME
 * triangles, skin weights, depth and normals as the cloth, not a floating plane. */
export function bakeJerseyCoordinates(mesh: T.Mesh, worldToRest = new T.Matrix4()) {
  mesh.updateWorldMatrix(true, false);
  const skin = mesh as T.SkinnedMesh;
  if (skin.isSkinnedMesh) skin.skeleton.update();
  const position = mesh.geometry.getAttribute('position'), points = new Float32Array(position.count * 3);
  const p = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    if (skin.isSkinnedMesh) skin.applyBoneTransform(i, p);
    p.applyMatrix4(mesh.matrixWorld).applyMatrix4(worldToRest).toArray(points, i * 3);
  }
  mesh.geometry.setAttribute('jerseyRest', new T.BufferAttribute(points, 3));
}

/** Blend artwork into the standard material's diffuse colour BEFORE lighting.
 * A cached crest may load asynchronously; the live uniform follows its map.
 * Neither the shared source material nor the shared logo texture is owned here. */
export function attachJerseyPrint(material: T.MeshStandardMaterial, back: T.Texture | null, crest?: T.Material) {
  const source = crest as (T.Material & { map?: T.Texture | null }) | undefined;
  const uniforms = {
    uBackPrint: { value: back }, uHasBackPrint: { value: back ? 1 : 0 },
    uCrestPrint: { value: source?.map ?? null }, uHasCrestPrint: { value: 0 },
  };
  const sync = () => {
    uniforms.uCrestPrint.value = source?.map ?? null;
    uniforms.uHasCrestPrint.value = source?.visible && source.map ? 1 : 0;
  };
  sync();
  material.onBeforeRender = sync;
  const compile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 jerseyRest; varying vec3 vJerseyRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvJerseyRest = jerseyRest;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vJerseyRest;
        uniform sampler2D uBackPrint; uniform float uHasBackPrint;
        uniform sampler2D uCrestPrint; uniform float uHasCrestPrint;
        float printInside(vec2 uv) { return step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.); }`)
      // Existing kit stripes have already been mixed at color_fragment.
      .replace('#include <roughnessmap_fragment>', `
        // Canonical rest-space metres of this rig (Chest.y = 1.3773).
        // Back art stays below the collar; front art stays on the chest.
        vec2 backUV = vec2(-vJerseyRest.x / .34 + .5, (vJerseyRest.y - 1.3173) / .34 + .5);
        vec2 crestUV = vec2(vJerseyRest.x / .19 + .5, (vJerseyRest.y - 1.2973) / .19 + .5);
        if (uHasBackPrint > .5 && vJerseyRest.z < -.035 && printInside(backUV) > .5) {
          vec4 ink = texture2D(uBackPrint, backUV);
          diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, ink.a);
        }
        if (uHasCrestPrint > .5 && vJerseyRest.z > .08 && printInside(crestUV) > .5) {
          vec4 ink = texture2D(uCrestPrint, crestUV);
          diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, ink.a);
        }
        #include <roughnessmap_fragment>`);
  };
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|jersey-print-1';
}
