// A skater's stick, modelled: a composite shaft of a rounded-rectangle section (not a round pole), its maker's graphic
// band down it, the knob taped (a bulge of tape at the butt end, a few turns below it), tapered into the hosel; a curved
// blade — its heel low and square, the toe rounded and a little higher, the face cupped toward the forehand — with a
// band of tape round its middle. Each player's own: the tape white or black, the graphic in one of a few colours.
//
// The shaft runs along its own y from −.5 to .5 (the figure scales it to the stick's length and bows its vertices for
// the flex: PlayerFigure.bend); the blade along its own x (the toe at +x), its height along y, the face normal z.
import * as T from 'three';

/** The shaft's section (m, before the length scale): wide across the blade's face, narrower front to back. */
const SHAFT = { w: .03, d: .021, r: .006 };
/** The blade: length heel to toe, height at the heel and at the toe, thickness; the cup at the toe (m). */
export const BLADE = { len: .31, hHeel: .06, hToe: .072, t: .011, cup: .022 };

export type StickLook = { tape: string; knob: string; graphic: string; shaft: string };

/** A player's stick colours, his own (from a seed: the number and name). */
export function stickLook(seed: string): StickLook {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const r = (k: number) => ((h >>> (k * 3)) & 1023) / 1024;
  const GRAPHIC = ['#d8dde2', '#c8102e', '#f2b705', '#1f6fd1', '#2bb673', '#ff6a13', '#9aa3ab'];
  const tape = r(1) < .62 ? '#f4f4f0' : '#15171a';
  return { tape, knob: r(2) < .5 ? tape : r(3) < .5 ? '#f4f4f0' : '#15171a', graphic: GRAPHIC[Math.floor(r(4) * GRAPHIC.length)], shaft: r(5) < .8 ? '#121418' : '#e9ecef' };
}

/** The rounded-rectangle section, `n` points per corner, scaled by k (the hosel's taper). */
function section(k: number, n = 2): [number, number][] {
  const hw = SHAFT.w / 2 * k, hd = SHAFT.d / 2 * k, r = SHAFT.r * k, out: [number, number][] = [];
  const corners: [number, number, number][] = [[hw - r, hd - r, 0], [-hw + r, hd - r, Math.PI / 2], [-hw + r, -hd + r, Math.PI], [hw - r, -hd + r, Math.PI * 1.5]];
  for (const [cx, cz, a0] of corners) for (let i = 0; i <= n; i++) { const a = a0 + (Math.PI / 2) * i / n; out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); }
  return out;
}

/**
 * The shaft (material groups: 0 the shaft, 1 the graphic band, 2 the tape), `L` the stick's length (m) to size the
 * tape and the band in metres, though the geometry runs −.5….5 (the figure scales it by L).
 */
export function shaftGeometry(L: number): T.BufferGeometry {
  const m = (v: number) => v / L; // metres → the unit shaft
  // rings: [y, scale, group of the segment above it] — the hosel tapered in at the bottom, the band, the tape and the knob
  const rings: [number, number, number][] = [
    [-.5, .72, 0], [-.5 + m(.06), .86, 0], [-.5 + m(.16), 1, 0], [-.5 + m(.34), 1, 0], [-.5 + m(.5), 1, 0],
    [m(-.12), 1, 1], [m(.1), 1, 0], [m(.3), 1, 0], [.5 - m(.3), 1, 2], [.5 - m(.24), 1.06, 2], [.5 - m(.2), 1, 2],
    [.5 - m(.05), 1.03, 2], [.5 - m(.03), 1.22, 2], [.5 - m(.008), 1.2, 2], [.5, .8, 2],
  ];
  const sec0 = section(1), N = sec0.length;
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  rings.forEach(([y, k]) => {
    const sec = section(k);
    for (let i = 0; i < N; i++) {
      const [x, z] = sec[i];
      pos.push(x, y, z);
      const [x0, z0] = sec0[i], l = Math.hypot(x0 / (SHAFT.w / 2), z0 / (SHAFT.d / 2)) || 1;
      nor.push(x0 / (SHAFT.w / 2) / l, 0, z0 / (SHAFT.d / 2) / l);
    }
  });
  const g = new T.BufferGeometry();
  // the sides, grouped by material (each group's quads contiguous)
  const byGroup: number[][] = [[], [], []];
  for (let r = 0; r < rings.length - 1; r++) {
    const list = byGroup[rings[r][2]];
    for (let i = 0; i < N; i++) {
      const a = r * N + i, b = r * N + (i + 1) % N, c = (r + 1) * N + i, d = (r + 1) * N + (i + 1) % N;
      list.push(a, c, b, b, c, d);
    }
  }
  // the end caps (the butt end taped, the hosel's end inside the blade: the shaft's colour)
  const capStart = pos.length / 3;
  pos.push(0, -.5, 0, 0, .5, 0); nor.push(0, -1, 0, 0, 1, 0);
  for (let i = 0; i < N; i++) { byGroup[0].push(capStart, i, (i + 1) % N); byGroup[2].push(capStart + 1, (rings.length - 1) * N + (i + 1) % N, (rings.length - 1) * N + i); }
  let start = 0;
  byGroup.forEach((list, gi) => { idx.push(...list); g.addGroup(start, list.length, gi); start += list.length; });
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * The blade (material groups: 0 the blade, 1 the tape), centred on its middle: the bottom edge on y = −hHeel/2 (flat on
 * the ice), the toe rounded off and a little higher, the face cupped toward +z × `cup` (the forehand's side: −1 for a
 * right shot, the figure's own frame) — more toward the toe.
 */
export function bladeGeometry(cup: 1 | -1): T.BufferGeometry {
  const { len, hHeel, hToe, t } = BLADE, NX = 12, y0 = -hHeel / 2;
  const pos: number[] = [], idx0: number[] = [], idx1: number[] = [];
  // columns heel → toe: the top edge rising toward the toe, rounded down at the very end; each column a bottom and a top
  // point, front (+z) and back faces
  const cols: { x: number; top: number; bot: number; z: number }[] = [];
  for (let i = 0; i <= NX; i++) {
    const u = i / NX, x = -len / 2 + len * u;
    const round = u > .82 ? Math.sqrt(Math.max(0, 1 - ((u - .82) / .18) ** 2)) : 1; // the toe's round end
    const h = (hHeel + (hToe - hHeel) * u) * (.35 + .65 * round);
    const bot = y0 + (u > .82 ? (1 - round) * .012 : 0);
    cols.push({ x, top: y0 + h, bot, z: cup * BLADE.cup * u * u });
  }
  // vertices: per column [front bottom, front top, back bottom, back top]
  for (const c of cols) pos.push(c.x, c.bot, c.z + t / 2, c.x, c.top, c.z + t / 2, c.x, c.bot, c.z - t / 2, c.x, c.top, c.z - t / 2);
  const taped = (i: number) => { const u = (i + .5) / NX; return u > .2 && u < .78; };
  for (let i = 0; i < NX; i++) {
    const a = i * 4, b = (i + 1) * 4, list = taped(i) ? idx1 : idx0;
    list.push(a, b, a + 1, a + 1, b, b + 1); // front face
    list.push(a + 2, a + 3, b + 2, b + 2, a + 3, b + 3); // back face
    list.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3); // top edge
    list.push(a, a + 2, b, b, a + 2, b + 2); // bottom edge
  }
  // the heel's and the toe's ends
  const e = NX * 4;
  idx0.push(0, 1, 2, 2, 1, 3, e, e + 2, e + 1, e + 1, e + 2, e + 3);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex([...idx0, ...idx1]);
  g.addGroup(0, idx0.length, 0); g.addGroup(idx0.length, idx1.length, 1);
  const flat = g.toNonIndexed(); g.dispose();
  flat.computeVertexNormals();
  return flat;
}

/**
 * Flattened to one draw call: the material groups baked into vertex colours (`colors[i]` for group i), the groups
 * dropped — drawn with a single `vertexColors` material (twelve skaters' sticks on a phone).
 */
export function bakeColors(g: T.BufferGeometry, colors: string[]): T.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  if (flat !== g) g.dispose();
  if (!flat.getAttribute('normal') || g.index) flat.computeVertexNormals();
  const n = flat.getAttribute('position').count, col = new Float32Array(n * 3), c = new T.Color();
  const groups = flat.groups.length ? flat.groups : [{ start: 0, count: n, materialIndex: 0 }];
  for (const gr of groups) {
    c.set(colors[gr.materialIndex ?? 0] ?? colors[0]);
    for (let i = gr.start; i < Math.min(n, gr.start + gr.count); i++) col.set([c.r, c.g, c.b], i * 3);
  }
  flat.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  flat.clearGroups();
  return flat;
}
