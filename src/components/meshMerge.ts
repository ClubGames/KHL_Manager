import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Merges geometries into one indexed geometry with one material group per input (the groups
 * carry the per-source material index). Attribute sets and array types are normalized first:
 * every attribute present on any input is filled with a constant (white for a normalized
 * `color`, zero otherwise) on the inputs that lack it, and all attribute arrays are retyped
 * to one canonical array type per attribute (the type of the first source that has it,
 * Float32 for attributes that appear only on non-normalized sources). mergeGeometries then
 * sees consistent attribute sets and array types. Non-color attributes a material does not
 * use are ignored by its shader. The index is widened to Uint32 when the merged vertex space
 * exceeds 16 bits.
 */
export function mergeGeometriesNormalized(geos: T.BufferGeometry[]): T.BufferGeometry {
  const sources = geos.filter(g => g && g.getAttribute('position'));
  if (!sources.length) throw new Error('mergeGeometriesNormalized: no geometries');
  const names = new Set<string>();
  for (const g of sources) for (const k of Object.keys(g.attributes)) names.add(k);
  // canonical array type per attribute: if any source uses Float32, Float32 is widest and
  // holds every value exactly; otherwise keep the common typed array (normalized attributes
  // keep their exact normalized type, e.g. Uint16 color)
  const canonical = new Map<string, { normalized: boolean; array: T.TypedArray }>();
  for (const name of names) {
    const withAttr = sources.filter(g => g.getAttribute(name));
    if (!withAttr.length) continue;
    const float32 = withAttr.find(g => g.getAttribute(name)!.array instanceof Float32Array && g.getAttribute(name)!.normalized !== true);
    const first = withAttr[0].getAttribute(name)!;
    canonical.set(name, { normalized: first.normalized === true, array: float32 ? new Float32Array(0) : first.array });
  }
  const allIndexed = sources.every(g => g.index !== null);
  // divisor of a normalized typed array (maps the float value back to its integer representation)
  const divisorOf = (a: { constructor: Function }) =>
    a.constructor === Int8Array ? 127 : a.constructor === Uint8Array ? 255
      : a.constructor === Int16Array ? 32767 : a.constructor === Uint16Array ? 65535 : 1;
  const prepared: T.BufferGeometry[] = [], disposable: T.BufferGeometry[] = [];
  for (const g of sources) {
    let g2 = g;
    if (!allIndexed && g2.index) { g2 = g2.toNonIndexed(); disposable.push(g2); }
    const pos = g2.getAttribute('position')!;
    for (const name of names) {
      const attr = g2.getAttribute(name);
      const itemSize = attr?.itemSize ?? sources[0].getAttribute(name)?.itemSize ?? 3;
      const canon = canonical.get(name);
      const normalized = canon?.normalized ?? attr?.normalized ?? false;
      const ArrayType = (canon?.array.constructor ?? Float32Array) as { new (n: number): T.TypedArray };
      let arr: T.TypedArray;
      if (attr) {
        // GLB attributes may share interleaved backing buffers, so array.length can exceed
        // count*itemSize — read via getComponent (interleaved attributes store their values
        // at strided offsets inside a shared buffer, and getComponent already returns the
        // float value, normalized attributes included) and copy only the used prefix
        arr = new ArrayType(attr.count * itemSize);
        // getComponent returns float values: for a normalized canonical typed array (e.g. a
        // Uint16 color) they must be scaled back to the integer representation
        const divisor = divisorOf(attr.array);
        for (let i = 0; i < attr.count; i++) {
          for (let c = 0; c < itemSize; c++) {
            const v = attr.getComponent(i, c);
            arr[i * itemSize + c] = normalized ? Math.max(-divisor, Math.min(divisor, Math.round(v * divisor))) : v;
          }
        }
      } else {
        arr = new ArrayType(pos.count * itemSize);
        if (!normalized) for (let i = 0; i < arr.length; i++) arr[i] = 0;
        else for (let i = 0; i < arr.length; i++) arr[i] = 65535;
      }
      g2.setAttribute(name, new T.BufferAttribute(arr, itemSize, normalized));
    }
    prepared.push(g2);
  }
  const merged = mergeGeometries(prepared, false);
  disposable.forEach(g => g.dispose());
  if (!merged) throw new Error('mergeGeometriesNormalized: merge failed');
  let offset = 0;
  for (let i = 0; i < prepared.length; i++) {
    const idx0 = prepared[i].index;
    const count = idx0 ? idx0.count : prepared[i].getAttribute('position')!.count;
    merged!.addGroup(offset, count, i);
    offset += count;
  }
  // the merged vertex space can outgrow the sources' 16-bit index
  const idx = merged.index;
  if (idx && idx.array.BYTES_PER_ELEMENT === 2) {
    let max = 0;
    for (let i = 0; i < idx.array.length; i++) if (idx.array[i] > max) max = idx.array[i];
    if (max > 65535) {
      const wide = new Uint32Array(idx.array);
      merged.setIndex(new T.BufferAttribute(wide, 1));
    }
  }
  return merged;
}

/**
 * Merges a list of meshes into one mesh with one material group per source mesh, baking each
 * source's local transform into its geometry. The result draws once instead of once per source
 * — the figure's skinned rig, its helmet, the static glove parts and the skates are merged this
 * way. Sources with a single mesh are returned as-is (with the shadow flags applied).
 */
export function mergeMeshes(meshes: T.Mesh[], cast?: boolean, receive?: boolean): T.Mesh {
  const sources = meshes.filter(m => m && m.geometry);
  if (sources.length === 0) throw new Error('mergeMeshes: no meshes');
  if (sources.length === 1) {
    const m = sources[0];
    if (cast !== undefined) m.castShadow = cast;
    if (receive !== undefined) m.receiveShadow = receive;
    return m;
  }
  const geos = sources.map(m => {
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrix); // bake the source's local transform (position/rotation/scale)
    return g;
  });
  const merged = mergeGeometriesNormalized(geos);
  geos.forEach(g => g.dispose()); // the clones are ours; the sources' own geometries are untouched
  const mats = sources.map(m => m.material as T.Material);
  const mesh = new T.Mesh(merged, mats.length === 1 ? mats[0] : mats);
  if (cast !== undefined) mesh.castShadow = cast;
  if (receive !== undefined) mesh.receiveShadow = receive;
  return mesh;
}
