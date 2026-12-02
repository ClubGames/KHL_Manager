import { SkateTracks } from './skateTracks';
import { countRenderedFrame } from './frameStats';
import { replayCelebration } from './replayCelebration';
import { replayReception } from './stickReception';
import { advanceReplay, goalImpact, replayPoseSteps } from './replayPlayback';
import { resolveUniform } from '../game/uniforms';
import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { newGait, stepGait, styleOf, type Gait, type SkateStyle } from './skateGait';
import * as T from 'three';
import type { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { Player, Team } from '../types';
import { attackDir, clamp, samplePath, sampleSmooth, type Key, type ReplayClip } from '../game/rinkPlayback';
import { clipFrame, RinkSvg } from './RinkView';
import type { PlayerFigure } from './playerModel';
import { acquireRenderer, addStageLights, compileScene, loadModel, modelLoaded, onCacheRedraw, releaseRenderer, sharedProps, sharedReflector, takeArena, takeFigures } from './replayCache';
import { cameraPose, toWorld, viewFor, ZOOM, type ReplayCamera, type ReplayView } from './replayCameras';
import type { ReplayFrameSource } from './replayExport';
import { carrierAt, dekeAt, planMotion, releaseAt, releaseHeading, type ReleaseKind } from './replayMotion';

export { broadcastFocus, CAMERAS, autoCamera, viewFor, VIEW_LABEL, ZOOM, type ReplayCamera, type ReplayView } from './replayCameras';
export { kitFor } from './replayCache';

/**
 * `time` is the replay position (0…1). While `playing`, the scene runs its own requestAnimationFrame loop
 * (rendering every display frame, independent of React) and reports the position back through `onTime`
 * about ten times a second; a new `seek` (slider, restart) adopts `time` at once.
 */
type Props = {
  /** `time` is adopted whenever `seek` changes (and on mount); progress reports carry the seek they belong to. */
  clip: ReplayClip; time: number; seek?: number; camera: ReplayCamera; home: Team; away: Team; players: Record<string, Player>;
  playing?: boolean; speed?: number; zoom?: number; onTime?: (time: number, seek: number) => void; onZoom?: (zoom: number) => void;
  /** Controls that only make sense for the 3D picture (camera label, zoom); hidden in the SVG fallback. */
  overlay?: ReactNode;
  quality?: ReplayQuality;
  /** Filled with an offline frame renderer (for the MP4 export) while the WebGL scene is alive. */
  exporter?: MutableRefObject<ReplayFrameSource | null>;
  /** 3D turned off in the settings: the episode on the 2D rink, no WebGL at all */
  flat?: boolean;
  /** the 3D picture is ready (shaders compiled, first frame drawn) */
  onReady?: (ready: boolean) => void;
};

/**
 * Picture quality presets. standard: the light setup for phones; high: sharper (supersampled on 1× screens),
 * soft 2048 shadows, ice reflections, double-resolution arena textures; ultra: 2–2.5× supersampling, 4096
 * shadows, full-resolution reflections, no adaptive downscaling.
 */
export type ReplayQuality = 'standard' | 'high' | 'ultra';
export const QUALITY_LABEL: Record<ReplayQuality, string> = { standard: 'Стандарт', high: 'Высокое', ultra: 'Ультра' };
const QUALITY: Record<ReplayQuality, { dpr: (d: number) => number; minDpr: number; shadow: number; radius: number; reflect: number; detail: 'normal' | 'hi'; adaptive: boolean }> = {
  standard: { dpr: d => Math.min(d, 1.5), minDpr: .6, shadow: 1024, radius: 1, reflect: 0, detail: 'normal', adaptive: true },
  high: { dpr: d => Math.min(2, Math.max(1.25, d)), minDpr: 1, shadow: 2048, radius: 2.5, reflect: .5, detail: 'hi', adaptive: true },
  ultra: { dpr: d => Math.min(2.5, Math.max(2, d)), minDpr: 2, shadow: 4096, radius: 3, reflect: 1, detail: 'hi', adaptive: false },
};
/** The quality from the settings; «auto»: high on desktops, standard on touch devices. */
export function resolveReplayQuality(q: ReplayQuality | 'auto' = 'auto'): ReplayQuality {
  if (q !== 'auto') return q;
  return typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches ? 'standard' : 'high';
}
/** Resolution and shadow settings of a preset (the live 3D match uses the same ones). */
export const replayPreset = (q: ReplayQuality) => QUALITY[q];
/** Arena texture detail of a preset (also used by the background preparation of replays). */
export const arenaDetail = (q: ReplayQuality) => QUALITY[q].detail;

/** Real puck: 7.62 cm × 2.54 cm, drawn 1.5× in radius so it still reads on a phone-sized broadcast shot. */
const PUCK_R = .0381 * 1.5, PUCK_H = .0254 * 1.25;
const STRIDE = 3.3; // metres per full stride cycle (left + right push)

/** Cumulative skating distance along a track (metres), sampled finely so the stride follows real speed. */
function distanceTable(keys: Key[], samples = 240) {
  const out = new Float32Array(samples + 1);
  let prev = toWorld(sampleSmooth(keys, 0));
  for (let i = 1; i <= samples; i++) {
    const p = toWorld(sampleSmooth(keys, i / samples));
    out[i] = out[i - 1] + Math.hypot(p.x - prev.x, p.z - prev.z); prev = p;
  }
  return (t: number) => { const f = clamp(t, 0, 1) * samples, i = Math.min(samples - 1, Math.floor(f)); return out[i] + (out[i + 1] - out[i]) * (f - i); };
}
const angleLerp = (a: number, b: number, u: number) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * u; };
const angleDiff = (a: number, b: number) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };
const smooth01 = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };

/** Real perspective geometry, lighting and depth testing, not CSS-transformed sprites. */
export function ReplayScene(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<((time: number) => void) | null>(null);
  const [failed, setFailed] = useState(false);
  const [rigged, setRigged] = useState(false);
  // Position of the 2D picture (no WebGL / 2D mode). The 3D scene reads the clock from `live` every frame; the
  // SVG rink is React, so playback has to push the time into state (it used to show only the seek position).
  const [flatTime, setFlatTime] = useState(props.time);
  const { clip, home, away, players } = props;
  const quality = props.quality ?? 'standard';
  // Live values read by the render loop (no React re-render per frame).
  const live = useRef({ time: props.time, seek: props.seek ?? 0, camera: props.camera, zoom: props.zoom ?? 1, failed: false, ready: false });
  live.current.camera = props.camera;
  const callbacks = useRef({ onTime: props.onTime, onZoom: props.onZoom, onReady: props.onReady });
  callbacks.current = { onTime: props.onTime, onZoom: props.onZoom, onReady: props.onReady };
  const draw = useRef(0);
  const requestDraw = () => {
    if (draw.current || typeof requestAnimationFrame === 'undefined') return;
    draw.current = requestAnimationFrame(() => { draw.current = 0; controller.current?.(live.current.time); });
  };

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let renderer: T.WebGLRenderer | undefined;
    const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>(), textures: T.Texture[] = [];
    let observer: ResizeObserver | undefined;
    let stopped = false, disposed = false;
    live.current.ready = false;
    callbacks.current.onReady?.(false);
    let releaseFigures = () => {};
    let releaseArena = () => {};
    const unbind: (() => void)[] = [];
    // The renderer, the arena and the players' figures belong to the replay cache: they are handed back, not
    // destroyed, so the next replay of this match opens without rebuilding anything or recompiling shaders.
    const dispose = () => {
      if (disposed) return; disposed = true;
      observer?.disconnect(); controller.current = null; releaseFigures(); releaseArena(); unbind.forEach(f => f());
      geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose());
      if (renderer) { renderer.domElement.remove(); releaseRenderer(renderer); }
    };
    if (props.flat) { live.current.failed = true; live.current.ready = true; setFailed(true); callbacks.current.onReady?.(true); return () => { stopped = true; }; }
    live.current.failed = false; setFailed(false);
    const fallback = () => {
      if (stopped) return;
      stopped = true; live.current.failed = true; live.current.ready = true;
      setFailed(true); callbacks.current.onReady?.(true); dispose();
    };
    try {
      const preset = QUALITY[quality];
      renderer = acquireRenderer();
      // Adaptive resolution: start sharp, step down while frames are slow, step back up when there is headroom.
      const maxRatio = preset.dpr(window.devicePixelRatio || 1);
      let ratio = maxRatio;
      renderer.setPixelRatio(ratio);
      renderer.setClearColor('#081421', 1);
      element.appendChild(renderer.domElement);
      const lost = (e: Event) => { e.preventDefault(); fallback(); };
      const canvasNode = renderer.domElement;
      canvasNode.addEventListener('webglcontextlost', lost);
      unbind.push(() => canvasNode.removeEventListener('webglcontextlost', lost));
      unbind.push(onCacheRedraw(() => requestDraw()));
      const scene = new T.Scene();
      const tracks = new SkateTracks(); scene.add(tracks.object); unbind.push(() => tracks.dispose());
      const skateContact = new T.Vector3();
      const camera = new T.PerspectiveCamera(40, 2, .05, 200);
      const { sun, lamp } = addStageLights(scene, preset.shadow, preset.radius);
      const taken = takeArena(home, away, preset.detail, Math.min(preset.detail === 'hi' ? 16 : 8, renderer.capabilities.getMaxAnisotropy()));
      const arena = taken.arena;
      scene.add(arena.group); arena.benchCrowd.visible = true;
      releaseArena = () => { arena.iceReflection.texture.value = null; arena.iceReflection.strength.value = 0; taken.release(); };
      arena.iceReflection.texture.value = null; arena.iceReflection.strength.value = 0;
      // Planar ice reflection (high/ultra): the players, goals and boards mirrored in the ice, rendered at a
      // fraction of the screen resolution and blended into the ice shader with a fresnel term.
      let reflector: Reflector | null = null;
      const reflectorInverse = new T.Matrix4();
      if (preset.reflect > 0) {
        reflector = sharedReflector();
        reflectorInverse.copy(reflector.matrixWorld).invert();
        arena.iceReflection.texture.value = reflector.getRenderTarget().texture;
        arena.iceReflection.strength.value = 1;
      }
      let skipReflection = false;
      const renderReflection = () => {
        if (!reflector || !renderer) return;
        if (skipReflection) { arena.iceReflection.strength.value = 0; return; }
        arena.iceReflection.strength.value = 1;
        arena.reflectionHidden.forEach(o => { o.visible = false; });
        const clear = renderer.getClearColor(new T.Color()), alpha = renderer.getClearAlpha();
        renderer.setClearColor(clear, 0);
        reflector.onBeforeRender(renderer, scene, camera, reflector.geometry, reflector.material as T.Material, null as unknown as T.Group);
        renderer.setClearColor(clear, alpha);
        arena.reflectionHidden.forEach(o => { o.visible = true; });
        arena.iceReflection.matrix.value.multiplyMatrices((reflector.material as T.ShaderMaterial).uniforms.textureMatrix.value, reflectorInverse);
      };
      const sizeReflection = (w: number, h: number) => { reflector?.getRenderTarget().setSize(Math.max(64, Math.round(w * preset.reflect)), Math.max(64, Math.round(h * preset.reflect))); };

      const mat = (color: string, extra: T.MeshStandardMaterialParameters = {}) => { const m = new T.MeshStandardMaterial({ color, roughness: .65, ...extra }); materials.add(m); return m; };
      const white = mat('#e9f3f8'), dark = mat('#15283d'), steel = mat('#93aab8', { metalness: .5 });
      const addMesh = (parent: T.Object3D, geometry: T.BufferGeometry, material: T.Material, x = 0, y = 0, z = 0, shadow = true) => {
        geometries.add(geometry); const m = new T.Mesh(geometry, material); m.position.set(x, y, z); m.castShadow = shadow; parent.add(m); return m;
      };
      const box = (parent: T.Object3D, sx: number, sy: number, sz: number, material: T.Material, x = 0, y = 0, z = 0) => addMesh(parent, new T.BoxGeometry(sx, sy, sz), material, x, y, z);
      const rod = (parent: T.Object3D, a: T.Vector3, b: T.Vector3, radius: number, material: T.Material) => {
        const mesh = addMesh(parent, new T.CylinderGeometry(radius, radius, a.distanceTo(b), 6), material);
        mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize()); return mesh;
      };

      // Simple stand-in figures until the rigged models are decoded (and the fallback if that fails).
      // With the rigged model already decoded the figures come from the cache right away: no stand-ins (they
      // would only cost geometry and shader compiles for a picture nobody sees).
      const standIns = !modelLoaded();
      const actors = clip.tracks.map(track => {
        if (!standIns) {
          const group = new T.Group(); scene.add(group);
          const none = new T.Group();
          return { track, group, legs: [] as T.Mesh[], stick: none, torso: none as unknown as T.Mesh, glove: undefined as T.Mesh | undefined, distance: distanceTable(track.keys) };
        }
        const team = track.side === 0 ? home : away;
        const colors = resolveUniform(team, track.side);
        const jersey = mat(colors.jersey), trim = mat(colors.trim);
        const group = new T.Group(); scene.add(group);
        const torso = addMesh(group, new T.CylinderGeometry(.28, .35, .65, 8), jersey, 0, 1.18); torso.rotation.z = -.13;
        box(group, .56, .12, .53, trim, 0, .98);
        addMesh(group, new T.SphereGeometry(.24, 10, 8), mat(colors.helmet), .08, 1.76);
        box(group, .1, .20, .32, steel, .28, 1.70);
        const legs: T.Mesh[] = [];
        for (const sign of [-1, 1]) {
          const leg = box(group, track.goalie ? .29 : .19, .60, .20, mat(track.goalie ? colors.pads : colors.pants), 0, .47, sign * .21); legs.push(leg);
          box(group, .43, .09, .09, steel, .07, .09, sign * .23);
          rod(group, new T.Vector3(0, 1.38, sign * .28), new T.Vector3(.4, .95, sign * .38), .12, jersey);
          addMesh(group, new T.SphereGeometry(.13, 6, 5), mat(colors.glove), .4, .95, sign * .38);
        }
        const stick = new T.Group(); stick.position.set(.4, 1, .35); group.add(stick);
        rod(stick, new T.Vector3(0, 0, 0), new T.Vector3(.5, -.87, .21), .035, dark);
        box(stick, .42, .10, .10, dark, .62, -.9, .21);
        let glove: T.Mesh | undefined;
        if (track.goalie) {
          glove = addMesh(group, new T.SphereGeometry(.25, 8, 6), white, .3, 1.12, -.58);
          box(group, .2, .38, .28, white, .4, .97, .45);
          box(group, .12, .32, .36, white, .26, 1.74);
        }
        const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = colors.numberFill; ctx.font = 'bold 46px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.strokeStyle = colors.numberStroke; ctx.lineWidth = 6;
          const num = String(players[track.id]?.number ?? ''); ctx.strokeText(num, 32, 34); ctx.fillText(num, 32, 34);
          const tex = new T.CanvasTexture(canvas); tex.colorSpace = T.SRGBColorSpace; textures.push(tex);
          const m = new T.MeshBasicMaterial({ map: tex, transparent: true, side: T.DoubleSide }); materials.add(m);
          const number = addMesh(group, new T.PlaneGeometry(.42, .44), m, -.31, 1.25, 0); number.rotation.y = -Math.PI / 2;
        }
        return { track, group, legs, stick, torso, glove, distance: distanceTable(track.keys) };
      });
      let figures: PlayerFigure[] | null = null;
      // Rigged figures from the replay cache. Figures built just now get their shaders compiled off the main
      // thread (KHR_parallel_shader_compile) before they replace the stand-ins, so the picture never stalls.
      let ready = false, sceneCompiled = false;
      let figuresPending = true; // Cold model loading is part of readiness too.
      const show = () => {
        if (stopped || ready || !sceneCompiled || figuresPending) return;
        ready = true; resize(); live.current.ready = true; callbacks.current.onReady?.(true);
      };
      loadModel().then(({ mod, template }) => {
        if (stopped || !renderer) return;
        let t: ReturnType<typeof takeFigures>;
        try {
          t = takeFigures(mod, template, home, away, players, clip.tracks.map(track => ({ id: track.id, side: track.side, goalie: !!track.goalie })));
        } catch { fallback(); return; }
        releaseFigures = t.release;
        const attach = () => {
          if (stopped) return;
          t.figures.forEach((figure, i) => actors[i].group.add(figure.root));
          figures = t.figures; posedAt = null; figures.forEach(f => f.resetMotion()); setRigged(true);
          actors.forEach((a, i) => a.group.children.forEach(c => { if (c !== t.figures[i].root) c.visible = false; }));
          figuresPending = false; show(); requestDraw();
        };
        if (!t.fresh.length) { attach(); return; }
        const staging = new T.Scene(); t.fresh.forEach(f => staging.add(f.root));
        compileScene(renderer, staging, camera, scene, !!reflector).then(attach).catch(fallback);
      }).catch(fallback);

      const propMats = sharedProps();
      const puck = addMesh(scene, new T.CylinderGeometry(PUCK_R, PUCK_R, PUCK_H, 20), propMats.puck);
      const puckShadow = addMesh(scene, new T.CircleGeometry(PUCK_R * 1.5, 16), propMats.puckShadow, 0, 0, 0, false); puckShadow.rotation.x = -Math.PI / 2;
      const trailGeometry = new T.BufferGeometry().setFromPoints(Array.from({ length: 18 }, () => new T.Vector3())); geometries.add(trailGeometry);
      const trailMaterial = propMats.trail.clone(); trailMaterial.depthTest = false; trailMaterial.depthWrite = false; materials.add(trailMaterial);
      const trail = new T.Line(trailGeometry, trailMaterial); trail.frustumCulled = false; trail.renderOrder = 15; scene.add(trail);
      const impact = goalImpact(clip);
      const impactPosition = impact ? toWorld(impact) : null;
      const markerMat = new T.MeshBasicMaterial({ color: '#ffbe42', transparent: true, opacity: .9, depthTest: false, depthWrite: false, side: T.DoubleSide }); materials.add(markerMat);
      const marker = addMesh(scene, new T.RingGeometry(.09, .14, 28), markerMat);
      marker.renderOrder = 20; marker.visible = false;
      const dir = attackDir(clip);
      lamp.position.set(dir * 27.5, 3, 0);

      // Passes, shots, dekes and saves of this clip (who releases the puck when and where to, what reaches the goalies).
      const plan = planMotion(clip), dur = Math.max(.5, clip.duration);
      const sideOf = new Map(clip.tracks.map(t => [t.id, t.side]));
      // +1 the rig's own side (a right shot; a goalie catching left), −1 mirrored
      const handOf = (track: { id: string; goalie?: boolean }): 1 | -1 => track.goalie ? (players[track.id]?.hand === 'R' ? -1 : 1) : (players[track.id]?.hand === 'L' ? -1 : 1);
      const puckWorld = new T.Vector3(), local = new T.Vector3(), vecUp = new T.Vector3(0, 1, 0), legacy = new T.Vector3();
      const ahead = .2 / Math.max(.5, clip.duration); // ±0.2 s window for headings and speeds
      let exporting = false, posedAt: number | null = null, poseSeek = live.current.seek;
      const update = (time: number, viewOverride?: ReplayView, drawFrame = true) => {
        if (stopped || !renderer) return;
        const view = viewOverride ?? viewFor(live.current.camera, clip, time);
        const p = samplePath(clip.puck, time), pw = toWorld(p);
        // Stickhandling: closing on a defender or the goalie, the carrier moves the puck forehand ↔ backhand.
        const deke = dekeAt(clip, plan, time);
        if (deke) { pw.x += deke.lx * deke.offset; pw.z += deke.lz * deke.offset; }
        puck.position.set(pw.x, Math.max(0, pw.y) + PUCK_H / 2, pw.z); puckShadow.position.set(pw.x, .012, pw.z);
        puckShadow.visible = pw.y > .03; puckWorld.copy(puck.position);
        // Who has the puck on his stick: the skater whose blade zone is closest to it cups it with the blade;
        // others close by only reach toward it (a poke), so two blades never sit on one puck.
        let carrierW = 0;
        const poses: { figure: PlayerFigure; args: [number, number, number | undefined, number, number, T.Vector3 | null, number]; kind?: ReleaseKind; threat: T.Vector3 | null; receive: number; deke: number; gait?: Gait; style?: SkateStyle; celebration: ReturnType<typeof replayCelebration> }[] = [];
        actors.forEach(({ track, group, legs, stick, torso, glove, distance }, index) => {
          const pos = sampleSmooth(track.keys, time), w = toWorld(pos);
          group.position.set(w.x, 0, w.z); group.rotation.set(0, 0, 0); group.scale.set(1, 1, 1);
          const figure = figures?.[index];
          if (track.goalie) {
            // Faces out of his net, turned a little toward the puck.
            const out = w.x > 0 ? Math.PI : 0, toPuck = Math.atan2(-(pw.z - w.z), pw.x - w.x);
            const body = out + clamp(angleDiff(out, toPuck), -.6, .6);
            group.rotation.y = body;
            if (figure) {
              group.updateMatrixWorld(true);
              // Sideways speed along the crease (+ = his left): shuffle, T-push.
              const ga = toWorld(sampleSmooth(track.keys, clamp(time - ahead, 0, 1))), gb = toWorld(sampleSmooth(track.keys, clamp(time + ahead, 0, 1)));
              const gspan = Math.max(.001, (Math.min(1, time + ahead) - Math.max(0, time - ahead)) * dur);
              const lateral = ((gb.x - ga.x) * -Math.sin(body) + (gb.z - ga.z) * -Math.cos(body)) / gspan / 2.2;
              // The save: reaches for the point where the puck gets to him (a hair late on a goal, of course).
              let save: T.Vector3 | null = null, saveWeight = 0;
              for (const sv of plan.saves.get(track.id) ?? []) {
                const sec = (time - sv.t) * dur;
                if (sec < -.3 || sec > .8) continue;
                const wgt = sec < 0 ? smooth01((sec + .24) / .2) : sec < .32 ? 1 : 1 - smooth01((sec - .32) / .45);
                if (wgt > saveWeight) { saveWeight = wgt; save = figure.root.worldToLocal(new T.Vector3(sv.x, sv.y, sv.z)); }
              }
              // Puck in front of him: a poke check at an attacker's puck, the butterfly on a loose one in the crease.
              const pl = figure.root.worldToLocal(local.copy(puckWorld)).clone(), pd = Math.hypot(pl.x, pl.z);
              const c = carrierAt(plan, time), attacker = !!c && sideOf.get(c.id) !== track.side;
              const pokeWeight = attacker && pw.y < .2 && pl.z > .4 && pd < 2.8 ? smooth01((2.8 - pd) / 1.0) * .85 : 0;
              const drop = !attacker && pw.y < .3 && pl.z > -.3 && pd < 2.2 ? .6 * smooth01((2.2 - pd) / .8) : 0;
              figure.goalie({ drop, lateral, save, saveWeight, poke: pl, pokeWeight, look: clamp(angleDiff(body, toPuck), -1.2, 1.2) });
              return;
            }
            const drop = clamp((time - clip.release + .05) / .10, 0, 1);
            group.scale.y = 1 - .3 * drop;
            torso.rotation.z = -.13 - drop * .2;
            if (glove) { glove.position.y = 1.12 + drop * .25; glove.position.z = -.58 - drop * .2; }
            legs.forEach((leg, i) => { leg.rotation.x = (i ? -1 : 1) * drop * .9; });
            return;
          }
          // Heading from the motion over ±0.2 s (no jitter on every 0.1 s key); idle players face the puck.
          const a = toWorld(sampleSmooth(track.keys, clamp(time - ahead, 0, 1))), b = toWorld(sampleSmooth(track.keys, clamp(time + ahead, 0, 1)));
          const a2 = toWorld(sampleSmooth(track.keys, clamp(time - ahead * 2, 0, 1))), b2 = toWorld(sampleSmooth(track.keys, clamp(time + ahead * 2, 0, 1)));
          const moved = Math.hypot(b.x - a.x, b.z - a.z), span = Math.max(.001, (Math.min(1, time + ahead) - Math.max(0, time - ahead)) * clip.duration);
          const speed = moved / span;
          const motion = Math.atan2(-(b.z - a.z), b.x - a.x), facePuck = Math.atan2(-(pw.z - w.z), pw.x - w.x);
          let heading = angleLerp(facePuck, motion, smooth01(moved / .35));
          // Passing or shooting: the body turns side-on to where the puck goes (never a shot with his back to the net).
          const hand = handOf(track), rel = releaseAt(plan, track.id, time, dur);
          let turnAway = 0;
          if (rel) {
            const target = releaseHeading(rel.rel, w.x, w.z, hand, rel.s > 0 ? clamp(rel.s / .5, 0, 1) : 0);
            turnAway = rel.aim * smooth01(Math.abs(angleDiff(heading, target)) / 1.5);
            heading = angleLerp(heading, target, rel.aim);
          }
          group.rotation.y = heading;
          if (!clip.bodies) group.position.sub(legacy.set(1.0, 0, .52).applyAxisAngle(vecUp, heading));
          group.updateMatrixWorld(true);
          if (figure) {
            // Lean into turns: angular velocity of the heading × speed.
            const h1 = Math.atan2(-(a.z - a2.z), a.x - a2.x), h2 = Math.atan2(-(b2.z - b.z), b2.x - b.x);
            const turn = moved > .3 ? angleDiff(h1, h2) / Math.max(.05, span * 1.5) : 0;
            const bank = clamp(turn * speed * .045, -.4, .4);
            // a skater turned away from his line of travel glides through the release instead of striding
            const amp = clamp(speed / 7, 0, 1) * (time > clip.goal + .08 ? .45 : 1) * (1 - .4 * (rel?.aim ?? 0) - .45 * turnAway);
            const phase = (distance(time) / STRIDE) * Math.PI * 2 + index * 1.7;
            const shot = rel && rel.s >= -1 && rel.s <= 1.9 ? rel.s : undefined;
            const celebration = replayCelebration(clip, track.id, track.side, time), cheer = celebration.cheer;
            // Puck in character space: candidate for the blade if it is on the ice in front of him.
            local.copy(puckWorld); figure.root.worldToLocal(local);
            let reach: T.Vector3 | null = null, reachWeight = 0;
            const near = Math.hypot(local.x + .3 * hand, local.z - .85);
            if (pw.y < .25 && local.z > .1 && local.z < 1.8 && Math.abs(local.x) < 1.3 && near < 1.4 && !(shot !== undefined && shot > 0)) {
              reachWeight = 1 - smooth01((near - .55) / .85);
              carrierW = Math.max(carrierW, reachWeight);
              reach = local.clone();
            }
            // Recorded/watched carriers use the same pressure cue as the live
            // scene. Only the real carrier gets it, never a nearby receiver.
            let threat: T.Vector3 | null = null;
            if (carrierAt(plan, time)?.id === track.id && shot === undefined && !cheer) {
              let nearest = 2.5;
              for (const other of clip.tracks) {
                if (other.side === track.side || other.goalie) continue;
                const ow = toWorld(sampleSmooth(other.keys, time)), d = Math.hypot(ow.x - w.x, ow.z - w.z);
                if (d < nearest) { nearest = d; threat = figure.root.worldToLocal(new T.Vector3(ow.x, 0, ow.z)); }
              }
            }
            // how he skates (a start, a stop, crossovers, backwards…): replayed from the last 0.7 s of his track (a replay
            // can be scrubbed, so nothing is carried from frame to frame)
            const style = styleOf(track.id, players[track.id]), gait = newGait(style), dtn = 1 / 30 / clip.duration, ch = Math.cos(heading), sh = Math.sin(heading);
            let q0 = toWorld(sampleSmooth(track.keys, clamp(time - 24 * dtn, 0, 1))), q1 = toWorld(sampleSmooth(track.keys, clamp(time - 23 * dtn, 0, 1))), v0 = Math.hypot(q1.x - q0.x, q1.z - q0.z) * 30;
            for (let k = 22; k >= 0; k--) {
              const q2 = toWorld(sampleSmooth(track.keys, clamp(time - k * dtn, 0, 1)));
              const vx = (q2.x - q1.x) * 30, vz = (q2.z - q1.z) * 30, v = Math.hypot(vx, vz);
              const h0 = Math.atan2(-(q1.z - q0.z), q1.x - q0.x), h1 = Math.atan2(-vz, vx);
              stepGait(gait, { speed: v, prevSpeed: v0, fwd: vx * ch - vz * sh, lat: -vx * sh - vz * ch, turn: v > 1 && v0 > 1 ? angleDiff(h0, h1) * 30 : 0, carrier: carrierAt(plan, time)?.id === track.id, busy: shot !== undefined || cheer > 0 }, 1 / 30);
              q0 = q1; q1 = q2; v0 = v;
            }
            poses.push({ figure, args: [phase, amp, shot, cheer, bank, reach, reachWeight], kind: rel?.rel.kind, threat, receive: replayReception(clip, plan, track.id, time), deke: deke && deke.id === track.id ? deke.offset : 0, gait, style, celebration });
            return;
          }
          group.position.y = Math.abs(Math.sin(time * 65 + index)) * .045 * (time < clip.goal ? 1 : .3);
          legs.forEach((leg, i) => { leg.rotation.z = Math.sin(time * 65 + i * Math.PI + index) * .16; });
          const windup = time < clip.release ? clamp((time - clip.release + .10) / .10, 0, 1) : clamp(1 - (time - clip.release) / .10, 0, 1);
          if (track.id === clip.scorer) {
            stick.rotation.y = time <= clip.release ? -.8 * Math.sin(windup * Math.PI) : .6 * Math.sin(windup * Math.PI);
            torso.rotation.z = -.13 - .2 * Math.sin(windup * Math.PI);
            group.rotation.z = time > clip.goal ? Math.sin((time - clip.goal) * 10) * .08 : 0;
          }
        });
        for (const { figure, args: [phase, amp, shot, cheer, bank, reach, w], kind, threat, receive, deke: dk, gait, style, celebration } of poses) {
          figure.skate(phase, amp, shot, cheer, { ...celebration, bank, reach, reachWeight: w >= carrierW - 1e-6 ? w : w * .35, threat, receive, kind, deke: dk, gait, style, now: time * clip.duration });
          for (const side of ['L', 'R'] as const) tracks.sample(figure.root.uuid + side, figure.skateContactWorld(side, skateContact), time * clip.duration);
        }
        if (!drawFrame) return;
        const attr = trailGeometry.getAttribute('position');
        for (let i = 0; i < 18; i++) { const v = toWorld(samplePath(clip.puck, Math.max(0, time - i * .008 / dur))); attr.setXYZ(i, v.x, v.y + PUCK_H, v.z); } attr.needsUpdate = true;
        // The trail only shows a flying puck (shots and hard passes), not a carried one.
        const prev = toWorld(samplePath(clip.puck, Math.max(0, time - .01)));
        trail.visible = Math.hypot(pw.x - prev.x, pw.z - prev.z) / Math.max(.001, .01 * clip.duration) > 14;
        lamp.intensity = time >= clip.goal ? 14 : 0;
        const pose = cameraPose(clip, time, view, live.current.zoom, camera.aspect);
        camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
        camera.lookAt(pose.look.x, pose.look.y, pose.look.z);
        if (Math.abs(camera.fov - pose.fov) > .01) { camera.fov = pose.fov; camera.updateProjectionMatrix(); }
        // Key light and its shadow map follow what the camera looks at.
        sun.position.set(pose.look.x + 8, 25, pose.look.z + 12); sun.target.position.set(pose.look.x, 0, pose.look.z); sun.target.updateMatrixWorld();
        camera.updateMatrixWorld();
        marker.visible = !!impact && time >= impact.t && (time - impact.t) * dur <= 1.4;
        if (impactPosition) {
          marker.position.set(impactPosition.x, impactPosition.y + PUCK_H / 2, impactPosition.z);
          marker.quaternion.copy(camera.quaternion);
          marker.scale.setScalar(1 + .15 * Math.sin((time - (impact?.t ?? 0)) * dur * 12));
        }
        renderReflection();
        arena.view(camera); arena.lights(1); arena.tick(performance.now());
        tracks.flush();
        renderer.render(scene, camera);
        if (!exporting) countRenderedFrame(renderer.domElement);
      };
      const renderAt = (time: number, view?: ReplayView) => {
        const steps = replayPoseSteps(posedAt, time, dur, poseSeek !== live.current.seek);
        if (steps.reset) { tracks.clear(); figures?.forEach(f => f.resetMotion()); }
        poseSeek = live.current.seek;
        steps.times.forEach((t, i) => update(t, view, i === steps.times.length - 1));
        posedAt = time;
      };
      const resize = () => {
        if (!renderer || exporting) return;
        const w = Math.max(1, element.clientWidth), h = Math.max(1, element.clientHeight);
        renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
        sizeReflection(w * ratio, h * ratio);
        if (ready) renderAt(live.current.time);
      };
      observer = new ResizeObserver(resize); observer.observe(element); resize();
      // Shaders of the arena and the stand-ins compile in the background; the first frame waits for them.
      compileScene(renderer, scene, camera, null, !!reflector).then(() => { sceneCompiled = true; show(); }).catch(fallback);
      // Never start a blank/mid-animation 3D clip: a failed/slow driver falls back to a playable 2D replay.
      const giveUp = setTimeout(() => { if (!ready) fallback(); }, 30000);
      unbind.push(() => clearTimeout(giveUp));
      // Frame-time governor for the adaptive resolution (as in the live 3D match): measured against the display's
      // refresh — a 60 Hz screen never gets under 15 ms and used to stay blurred after one slow moment — and never
      // below the native pixels on a desktop.
      const desktop = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches && !window.matchMedia('(pointer: coarse)').matches;
      const floor = desktop ? Math.max(preset.minDpr, Math.min(maxRatio, 1)) : preset.minDpr;
      let slow = 0, fast = 0, lastFrame = 0, base = 16.7, lowered = 0;
      controller.current = (time: number) => {
        const now = performance.now(), dt = now - lastFrame; lastFrame = now;
        if (exporting || !ready) return;
        try { renderAt(time); } catch { fallback(); return; }
        if (preset.adaptive && dt > 0 && dt < 250) {
          base = Math.min(base * 1.0005, Math.max(4, dt));
          if (dt > Math.max(base * 1.7, 26)) { slow++; fast = Math.max(0, fast - 2); } else if (dt < base * 1.2) { fast++; slow = Math.max(0, slow - 1); } else { slow = Math.max(0, slow - 1); }
          if (renderer && slow > 30 && ratio > floor && now - lowered > 1500) { ratio = Math.max(floor, ratio - .15); renderer.setPixelRatio(ratio); resize(); slow = 0; fast = 0; lowered = now; }
          else if (renderer && fast > 90 && ratio < maxRatio) { ratio = Math.min(maxRatio, ratio + .15); renderer.setPixelRatio(ratio); resize(); fast = 0; }
        }
      };
      // Offline frames for the MP4 export: fixed size, exact time and camera, no adaptive resolution.
      // «fast» export: no ice reflection pass and a 1024 shadow map (the costliest parts of a frame).
      const setShadow = (size: number) => {
        if (sun.shadow.mapSize.x === size) return;
        sun.shadow.map?.dispose(); sun.shadow.map = null; sun.shadow.mapSize.set(size, size);
      };
      if (props.exporter) props.exporter.current = {
        begin: (w, h, options) => {
          if (!renderer) return;
          exporting = true; tracks.clear(); posedAt = null; renderer.setPixelRatio(1); renderer.setSize(w, h, false);
          camera.aspect = w / h; camera.updateProjectionMatrix();
          skipReflection = !!options?.fast;
          if (options?.fast) setShadow(Math.min(1024, preset.shadow)); else sizeReflection(w, h);
        },
        frame: (time, view) => { renderAt(time, view); return renderer!.domElement; },
        end: () => { if (!renderer) return; exporting = false; tracks.clear(); posedAt = null; skipReflection = false; setShadow(preset.shadow); renderer.setPixelRatio(ratio); resize(); },
      };
      const exporterRef = props.exporter;
      unbind.push(() => { if (exporterRef) exporterRef.current = null; });
      // Zoom: mouse wheel and two-finger pinch on the picture.
      const setZoom = (z: number) => { live.current.zoom = clamp(z, ZOOM.min, ZOOM.max); callbacks.current.onZoom?.(live.current.zoom); requestDraw(); };
      const wheel = (e: WheelEvent) => { e.preventDefault(); setZoom(live.current.zoom * Math.exp(clamp(e.deltaY, -200, 200) * .0015)); };
      let pinch = 0;
      const span2 = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      const touchStart = (e: TouchEvent) => { if (e.touches.length === 2) pinch = span2(e); };
      const touchMove = (e: TouchEvent) => { if (e.touches.length === 2 && pinch > 0) { e.preventDefault(); const d = span2(e); setZoom(live.current.zoom * pinch / d); pinch = d; } };
      const touchEnd = () => { pinch = 0; };
      const canvasEl = renderer.domElement;
      canvasEl.addEventListener('wheel', wheel, { passive: false });
      canvasEl.addEventListener('touchstart', touchStart, { passive: true });
      canvasEl.addEventListener('touchmove', touchMove, { passive: false });
      canvasEl.addEventListener('touchend', touchEnd);
      unbind.push(() => { canvasEl.removeEventListener('wheel', wheel); canvasEl.removeEventListener('touchstart', touchStart); canvasEl.removeEventListener('touchmove', touchMove); canvasEl.removeEventListener('touchend', touchEnd); });
    } catch { fallback(); }
    return () => { stopped = true; if (draw.current) cancelAnimationFrame(draw.current); draw.current = 0; dispose(); setRigged(false); callbacks.current.onReady?.(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip, home, away, players, quality, props.flat]);

  // Seek / restart from the parent.
  useEffect(() => {
    if ((props.seek ?? 0) !== live.current.seek) { live.current.seek = props.seek ?? 0; live.current.time = props.time; }
    if (!props.playing) { requestDraw(); setFlatTime(live.current.time); } else if (live.current.failed) setFlatTime(live.current.time);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.seek, props.time, props.playing]);
  useEffect(() => { requestDraw(); /* camera switch */ }, [props.camera]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (props.zoom !== undefined && Math.abs(props.zoom - live.current.zoom) > 1e-6) { live.current.zoom = props.zoom; requestDraw(); } }, [props.zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Playback loop: renders every display frame; React only hears about it ~10× a second.
  useEffect(() => {
    if (!props.playing) return;
    let raf = 0, last = performance.now(), lastReport = 0;
    const speed = props.speed ?? 1;
    const report = (t: number, now: number, force = false) => {
      if (!force && now - lastReport < (live.current.failed ? 33 : 100)) return;
      lastReport = now; callbacks.current.onTime?.(t, live.current.seek);
      if (live.current.failed) setFlatTime(t);
    };
    const tick = (now: number) => {
      const dt = Math.min(.1, (now - last) / 1000); last = now;
      if (!live.current.ready) { raf = requestAnimationFrame(tick); return; }
      const before = live.current.time;
      const t = advanceReplay(clip, before, dt, speed, live.current.camera);
      live.current.time = t;
      controller.current?.(t);
      report(t, now, t >= 1 || (before < clip.goal && t >= clip.goal));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // On pause, hand the exact position back so the slider matches the picture.
    return () => { cancelAnimationFrame(raf); callbacks.current.onTime?.(live.current.time, live.current.seek); };
  }, [props.playing, props.speed, clip]);

  return <div className="absolute inset-0" data-replay-renderer={failed ? 'svg' : 'webgl'} data-replay-models={rigged && !failed ? 'rigged' : 'simple'}>
    <div ref={host} className={failed ? 'hidden' : 'w-full h-full'} />
    {!failed && props.overlay}
    {failed && <div className="w-full h-full p-3 bg-[#102335]" data-replay-flat={props.flat || undefined}><RinkSvg frame={clipFrame(clip, flatTime)} home={home} away={away} players={players} /><span className="absolute bottom-2 left-3 text-[10px] text-white/70">{props.flat ? '2D-повтор · 3D можно включить в настройках' : '3D-повтор недоступен на этом устройстве — показан тот же эпизод сверху.'}</span></div>}
  </div>;
}
