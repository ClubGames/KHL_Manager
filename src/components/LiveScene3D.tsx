import { FaceoffWait } from './faceoffWait';
import { SkateTracks } from './skateTracks';
import { countRenderedFrame, readFrameStats } from './frameStats';
import { buildLoadSample, recordLoadSample } from './loadMetrics';
import { createAdaptiveGovernor } from './adaptiveResolution';
import { drawTechnique } from './stickGrip';
import { liveReception } from './stickReception';
import { uniformCacheKey } from '../game/uniforms';
import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import type { Player, Team } from '../types';
import { clamp } from '../game/rinkPlayback';
import type { PlayerFigure } from './playerModel';
import { acquireRenderer, addStageLights, compileScene, kitFor, loadModel, onCacheRedraw, releaseRenderer, sharedProps, takeArena, takeFigures, takeOfficials, takeShow, prewarmLiveMatch, type FigureRequest } from './replayCache';
import { crewFor, penaltyGesture, type Official } from './officialCrew';
import { INTRO_STRIDE, WALK_CYCLE, introCamera, introChapter, introCoaches, introOfficials, introPoses, introShotAt, introShow, planIntro, type IntroPlan, type IntroSkater } from './matchIntro';
import { goalLines, seasonLine } from './statLines';
import { outroCamera, outroChapter, outroCup, outroOfficials, outroPoses, outroShotAt, outroShow, planOutro, type OutroPlan, type OutroSkater, type OutroSpec } from './matchOutro';
import { buildOutroProps, CUP_GRIP, type OutroProps } from './outroProps';
import { announceCamera, announceGesture, ANNOUNCE, boxCamera, bumpCamera, bumpPlan, bumpPose, bumpReach, celebrateCamera, FACEOFF_CAM, faceoffCamera, GOAL_SHOW, goalReplay, mixCam, MOMENT_GAP, momentReplay, penaltyCaption, penaltyReplay, penaltyShotCaption, pickMoment, replayAngle, replayCamera, replayLength, replayTau, type BumpPlan, type ReplaySpec } from './liveShow';
import { NET_X } from './replayMotion';
import { liveCameraPose, toWorld, ZOOM, type LiveCamera } from './replayCameras';
import { fallTilt, restOnIce, tiltGroup, trackFall, type FallState, type FallTrack } from './fallMotion';
import { FIGHT_DUR, fightPlan, fightPose, type FightPlan, type FightPose } from './fightMotion';
import { FightGear } from './fightGear';
import { RINK } from '../game/rinkGeometry';
import { benchSeat, boxSeat, BENCH, BOX, DOORS, TUNNEL } from './arenaBenches';

export { LIVE_CAMERAS, type LiveCamera } from './replayCameras';
import { releaseHeading } from './replayMotion';
import { replayPreset, type ReplayQuality } from './ReplayScene';
import { createIceSpray } from './iceSpray';
import { newGait, stepGait, strideRate, styleOf, type GaitState, type SkateStyle } from './skateGait';
import { LiveMotion, LOOKAHEAD, puckVelocity, shownSkaters, faceoffReadiness, type LiveMotionLike, type LiveSource } from './liveMotion';

/**
 * The whole match in 3D, frame for frame the same hockey as the 2D rink: every render reads `ai.frameAt(tau)`
 * — the frame the 2D rink draws at that moment — so positions, the puck, line changes, faceoffs and whistles
 * can never drift apart. The players are the rigged figures of the goal replays (same cache: arena, kits and
 * compiled shaders are shared), posed from their motion: strides from the distance skated, lean in turns, the
 * blade on a carried puck, windups and follow-throughs of passes and shots, goalie saves, goal celebrations.
 */
const PUCK_R = .0381 * 1.25, PUCK_H = .0254 * 1.25;
const STRIDE = 3.3;
const angleLerp = (a: number, b: number, u: number) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * u; };
const angleDiff = (a: number, b: number) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };
const smooth01 = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };

type Actor = {
  id: string; side: 0 | 1; goalie: boolean; group: T.Group; figure: PlayerFigure | null; standIn: T.Object3D;
  heading: number; phase: number; lx: number; lz: number; known: boolean;
  save: { x: number; y: number; z: number; tau: number } | null;
  /** the goalie covering a puck: where it lay (his own space) when he went for it — the glove reaches out there */
  reach?: T.Vector3 | null;
  /** off the ice: the seat he is on ('b3' bench, 'p1' penalty box) and when his seated pose was last refreshed */
  seat?: string; sitAt?: number;
  /** skating off to the bench / the penalty box (from where he left the ice) and stepping in — or back out onto the ice */
  off?: Trip; enter?: Trip;
  /** the rink's word on his way through the boards (the gate, or over them) in the last picture he was on the ice in; his trips counted */
  gate?: boolean; trips?: number;
  /** on the ice in the last picture (undefined: not known — the first picture, a new period) */
  on?: boolean;
  /** how he skates right now (skateGait.ts) and his own way of skating */
  gait?: GaitState; style?: SkateStyle;
  /** the ceremonies (the entrance, the post-match): his speed in the last picture, his own rhythm standing about */
  cSpeed?: number; seed?: number;
  /** the jolt of a hit he is staggering from (character space, eased in) */
  jolt?: { x: number; z: number; k: number };
  /** a fall being followed (fallMotion.ts) */
  fallTrack?: FallTrack;
  /** distance LOD: the figure is hidden and the capsule stand-in shown (far from the camera) */
  lod?: boolean;
  /** a fight (fightMotion.ts): the other man, who wins, both men's choreography; where his face is (last picture) */
  fight?: { foe: string; win: boolean; me: FightPlan; them: FightPlan };
  face?: T.Vector3;
  faceoffWait?: FaceoffWait;
};
/** A walk between the ice and a seat: from (fx, fz), through the door in the boards (or over the boards, `hop`). */
type Trip = { fx: number; fz: number; t0: number; hop: boolean; dur: number; /** through this door in the boards (at a whistle the bench uses its doors) */ door?: { x: number; z: number }; /** entering: the share of the trip spent getting out of the bench */ out?: number;
  /** over the boards for real (PlayerFigure.vault) at x: `walk` ms getting there (up from the seat / skating in), `jump` ms the vault itself, swinging the legs to `lead` */
  vault?: { x: number; lead: 1 | -1; walk: number; jump: number } };
/** How long the vault over the boards takes (ms). */
const VAULT_MS = 1000;
const HW3 = RINK.width / 2;
/** Distance LOD: a rigged figure beyond this many metres from the camera falls back to the
 * capsule stand-in (one or two meshes instead of a skinned rig's dozen) — the costliest part
 * of the heavy scene is the figures, and the distant ones read as capsules at that range. */
const FIGURE_LOD_DIST = 28;
/** Over the boards at x in front of a bench: within its front, near where he comes from. */
const vaultX = (side: 0 | 1, x: number, near: number, span: number) => clamp(clamp(x, near - span, near + span), BENCH.x[side] - 3, BENCH.x[side] + 3);
/** A man's pick of the door or the boards at a whistle (most use the door) — a hash, the same on every replay of it. */
const whistleGate = (id: string, n: number) => { let h = 2166136261 ^ Math.imul(n, 2654435761); for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return (h >>> 0) % 10 < 7; };
/** The bench door of a side nearest to x (on the boards' line, a step onto the ice). */
const benchDoor = (side: 0 | 1, x: number) => { const d = DOORS.filter(o => o.kind === 'bench' && o.side === side).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0]; return { x: d.x, z: d.z + .45 }; };
/** The door (or the top of the boards) a seat is reached through: on the ice edge in front of it. */
const doorOf = (seat: { x: number; z: number }) => {
  // the penalty box: its own door (in the middle of the box); the bench: over the boards in front of the seat
  const box = seat.z > 0 ? BOX.x.reduce((b, x) => (Math.abs(x - seat.x) < Math.abs(b - seat.x) ? x : b), BOX.x[0]) : seat.x;
  return { x: box, z: Math.sign(seat.z) * (RINK.width / 2 - .45) };
};

/** What the 3D view tells the match loop: wait for the first picture, hold the clock (the entrance, a replay), play
 *  in real time (a goal celebration), and that it shows the goals' replays itself (no replay window then). */
export type LiveTicker = { tau?: number; wait?: boolean; hold?: boolean; slow?: boolean; shows?: boolean; /** the broadcast's own picture is up (the entrance, a replay, a caption with its «skip» button): the touch controls step aside */ ui?: boolean };
/** The broadcast captions over the picture. */
type Ui = { mode: 'intro' | 'celebrate' | 'replay' | 'call'; title: string; name?: string; sub?: string; color?: string; /** the close-up's numbers (season, match) */ lines?: string[] };
const SHOT_LABEL = { goalie: 'Вратарь', captain: 'Капитан', leader: 'Лидер команды' } as const;
const RE_LABEL = { goal: 'Повтор гола', save: 'Опасный момент', post: 'Штанга!', hit: 'Силовой приём', miss: 'Опасный момент', penalty: 'Нарушение', shootout: 'Повтор буллита', pshot: 'Штрафной бросок' } as const;
type Props = {
  ai: LiveSource; ticker: LiveTicker; home: Team; away: Team; players: Record<string, Player>;
  /** everyone who may come on the ice (dressed players, both goalies): their figures are prepared up front */
  roster: FigureRequest[];
  camera: LiveCamera; quality: ReplayQuality;
  /** the camera's zoom from the settings (below 1 closer, above 1 farther); the wheel / a pinch adjust it from there */
  zoom?: number;
  /** WebGL unavailable / context lost: the parent shows the 2D rink instead */
  onFail: () => void;
  /** the start of the match: the teams' entrance with the laser show plays first (once per rink) */
  intro?: boolean;
  /** goal celebrations with their replays, replays of big moments at stoppages */
  replays?: boolean;
  /** the match is over: the scene after the final siren (see matchOutro) plays, then `onOutroEnd` (also when skipped) */
  outro?: OutroSpec | null;
  onOutroEnd?: () => void;
};
/** Rinks whose entrance has been shown (switching the camera or the quality must not replay it). */
const introPlayed = new WeakSet<object>();

export function LiveScene3D(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef({ ai: props.ai, camera: props.camera, zoom: props.zoom ?? 1 });
  live.current.ai = props.ai; live.current.camera = props.camera;
  // a new zoom picked in the settings replaces the one the wheel / a pinch left
  const zoomProp = useRef(props.zoom ?? 1);
  if ((props.zoom ?? 1) !== zoomProp.current) { zoomProp.current = props.zoom ?? 1; live.current.zoom = clamp(zoomProp.current, ZOOM.min, ZOOM.max); }
  const [ready, setReady] = useState(false);
  const [introOn, setIntroOn] = useState(false);
  const [outroOn, setOutroOn] = useState(false);
  const skipOutro = useRef(false);
  const outroRef = useRef(props.outro ?? null); outroRef.current = props.outro ?? null;
  const outroEndRef = useRef(props.onOutroEnd); outroEndRef.current = props.onOutroEnd;
  const [ui, setUi] = useState<Ui | null>(null);
  const skipIntro = useRef(false), skipShow = useRef(false);
  const introRef = useRef(props.intro); introRef.current = props.intro;
  const replaysRef = useRef(!!props.replays); replaysRef.current = !!props.replays;
  const failRef = useRef(props.onFail); failRef.current = props.onFail;
  const { quality } = props;
  // Clubs and players are read when the scene is built: a store update during the match must not rebuild it.
  const clubs = useRef({ home: props.home, away: props.away, players: props.players });
  clubs.current = { home: props.home, away: props.away, players: props.players };
  const matchKey = uniformCacheKey(props.home, props.away);
  const tickerRef = useRef(props.ticker); tickerRef.current = props.ticker;
  const rosterRef = useRef(props.roster); rosterRef.current = props.roster;

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const { home, away, players } = clubs.current;
    let renderer: T.WebGLRenderer | undefined;
    let stopped = false, raf = 0;
    const geometries: T.BufferGeometry[] = [], materials: T.Material[] = [];
    const unbind: (() => void)[] = [];
    const releases: (() => void)[] = [];
    let releaseArena = () => {};
    let observer: ResizeObserver | undefined;
    tickerRef.current.wait = true;
    // the teams' entrance: the match clock waits for it (from the first picture with the real figures)
    const introSource = live.current.ai;
    const introWanted = !!introRef.current && !introPlayed.has(introSource) && (tickerRef.current.tau ?? 0) < .01;
    if (introWanted) tickerRef.current.hold = true;
    tickerRef.current.shows = replaysRef.current;
    skipIntro.current = false; skipShow.current = false;
    const dispose = () => {
      tickerRef.current.wait = false; tickerRef.current.hold = false; tickerRef.current.slow = false; tickerRef.current.shows = false; tickerRef.current.ui = false;
      stopped = true; cancelAnimationFrame(raf); observer?.disconnect(); unbind.forEach(f => f()); releases.forEach(f => f()); releaseArena();
      geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
      if (renderer) { renderer.domElement.remove(); releaseRenderer(renderer); }
    };
    const preset = replayPreset(quality);
    // Prepare the scene's pieces (arena, show, officials, figures) in the background; build the
    // scene on top of the cache once they are ready (fall back to a direct build if it drags on).
    const prewarm = prewarmLiveMatch({ home, away, players, figures: rosterRef.current, detail: preset.detail });
    const build = () => {
      if (stopped) return;
      try {
        renderer = acquireRenderer();
      const maxRatio = preset.dpr(window.devicePixelRatio || 1);
      const desktop = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches && !window.matchMedia('(pointer: coarse)').matches;
      const floor = desktop ? Math.max(preset.minDpr, Math.min(maxRatio, 1)) : preset.minDpr;
      const governor = createAdaptiveGovernor(maxRatio, floor, { slow: 45, downCooldown: 2000, fast: 120 });
      renderer.setPixelRatio(governor.ratio());
      renderer.domElement.setAttribute('aria-label', 'Матч в 3D');
      element.appendChild(renderer.domElement);
      const canvas = renderer.domElement;
      const lost = (e: Event) => { e.preventDefault(); if (!stopped) failRef.current(); };
      canvas.addEventListener('webglcontextlost', lost);
      unbind.push(() => canvas.removeEventListener('webglcontextlost', lost));
      const scene = new T.Scene();
      const camera = new T.PerspectiveCamera(40, 2, .05, 220);
      const { sun, lamp, hemi, fill } = addStageLights(scene, preset.shadow, preset.radius);
      const lit = { hemi: hemi.intensity, sun: sun.intensity, fill: fill.intensity, env: scene.environmentIntensity };
      // the arena show: lasers, the ice projection, follow spots, the crowd's flashes
      // (taken from the match cache: prewarmed in the background, so the transition does not rebuild it)
      const { show, release: releaseShow } = takeShow(home, away, preset.detail);
      scene.add(show.group); unbind.push(releaseShow);
      const taken = takeArena(home, away, preset.detail, Math.min(preset.detail === 'hi' ? 16 : 8, renderer.capabilities.getMaxAnisotropy()));
      const arena = taken.arena;
      arena.iceReflection.texture.value = null; arena.iceReflection.strength.value = 0;
      scene.add(arena.group);
      // The bench: on the light preset the arena's low-poly players; above it the real figures of the dressed
      // players who are not on the ice sit there (and come and go with the line changes).
      const realBench = quality !== 'standard';
      arena.benchCrowd.visible = !realBench;
      releaseArena = () => { arena.benchCrowd.visible = true; arena.lights(1); arena.resetProps(); taken.release(); };
      const benchUsed = [new Set<number>(), new Set<number>()];
      const frustum = new T.Frustum(), projView = new T.Matrix4(), seatBall = new T.Sphere(new T.Vector3(), 1.1);
      const leaveSeat = (a: Actor) => { if (a.seat?.startsWith('b')) benchUsed[a.side].delete(Number(a.seat.slice(1))); a.seat = undefined; a.figure?.castShadows(true); };
      const benchSlot = (a: Actor) => {
        if (a.seat?.startsWith('b')) return Number(a.seat.slice(1));
        leaveSeat(a);
        // fill from the middle of the bench out; the backup goalie at the far end
        // (the slot in front of the tunnel, where the seat has its passage, is the last one used)
        const gapSlot = Math.round(((TUNNEL.gapX(a.side) - BENCH.x[a.side]) / (BENCH.length - .9) + .5) * BENCH.slots - .5);
        const order = Array.from({ length: BENCH.slots }, (_, i) => i).sort((x, y) => +(x === gapSlot) - +(y === gapSlot) || Math.abs(x - 7.5) - Math.abs(y - 7.5));
        const slot = a.goalie ? (benchUsed[a.side].has(BENCH.slots - 1) ? order.find(i => !benchUsed[a.side].has(i)) : BENCH.slots - 1) : order.find(i => !benchUsed[a.side].has(i));
        const s = slot ?? 0; benchUsed[a.side].add(s); a.seat = `b${s}`; a.sitAt = undefined; return s;
      };
      let dirty = true;
      unbind.push(onCacheRedraw(() => { dirty = true; }));

      const propMats = sharedProps();
      const puckGeo = new T.CylinderGeometry(PUCK_R, PUCK_R, PUCK_H, 20), shadowGeo = new T.CircleGeometry(PUCK_R * 1.5, 16);
      geometries.push(puckGeo, shadowGeo);
      const puck = new T.Mesh(puckGeo, propMats.puck); puck.castShadow = true; scene.add(puck);
      const puckShadow = new T.Mesh(shadowGeo, propMats.puckShadow); puckShadow.rotation.x = -Math.PI / 2; scene.add(puckShadow);
      const trailGeo = new T.BufferGeometry().setFromPoints(Array.from({ length: 14 }, () => new T.Vector3())); geometries.push(trailGeo);
      const trail = new T.Line(trailGeo, propMats.trail); trail.frustumCulled = false; scene.add(trail);
      const tracks = new SkateTracks(); scene.add(tracks.object); releases.push(() => tracks.dispose());
      const skateContact = new T.Vector3();
      const spray = createIceSpray(scene); releases.push(() => spray.dispose());
      // what fights leave on the ice (sticks, gloves, a helmet) until the play goes on
      const gear = new FightGear(); scene.add(gear.group); releases.push(() => gear.clear());
      // The four officials (two referees, two linesmen): simple striped stand-ins until the rigged figures are in.
      const refMat = new T.MeshStandardMaterial({ color: '#16191f', roughness: .7 }), refShirt = new T.MeshStandardMaterial({ color: '#f1f3f5', roughness: .7 }), armMat = new T.MeshStandardMaterial({ color: '#ff6a1a', roughness: .6 });
      materials.push(refMat, refShirt, armMat);
      const offGeo = { legs: new T.CylinderGeometry(.15, .13, .85, 8), body: new T.CylinderGeometry(.24, .2, .62, 10), head: new T.SphereGeometry(.15, 10, 8), band: new T.CylinderGeometry(.25, .25, .08, 10) };
      geometries.push(...Object.values(offGeo));
      const officials = (['ref', 'ref', 'line', 'line'] as const).map(role => {
        const group = new T.Group(), standIn = new T.Group();
        const l = new T.Mesh(offGeo.legs, refMat); l.position.y = .45; const b = new T.Mesh(offGeo.body, refShirt); b.position.y = 1.18; const h = new T.Mesh(offGeo.head, refMat); h.position.y = 1.65;
        [l, b, h].forEach(m => { m.castShadow = true; standIn.add(m); });
        if (role === 'ref') { const band = new T.Mesh(offGeo.band, armMat); band.position.y = 1.36; standIn.add(band); }
        group.add(standIn); scene.add(group);
        return { role, group, standIn, figure: null as PlayerFigure | null, ph: 0, lx: NaN, lz: NaN };
      });
      // The played match: a ring on the ice under the skater the manager controls (and an arrow above him).
      const ringGeo = new T.RingGeometry(.52, .66, 40), arrowGeo = new T.ConeGeometry(.16, .3, 4);
      const ringMat = new T.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: .9, depthWrite: false, side: T.DoubleSide });
      geometries.push(ringGeo, arrowGeo); materials.push(ringMat);
      const ctrlRing = new T.Mesh(ringGeo, ringMat); ctrlRing.rotation.x = -Math.PI / 2; ctrlRing.renderOrder = 2;
      const ctrlArrow = new T.Mesh(arrowGeo, ringMat); ctrlArrow.rotation.x = Math.PI;
      ctrlRing.visible = ctrlArrow.visible = false; scene.add(ctrlRing, ctrlArrow);
      // The aim marker on the net (NHL style): where the manager's puck carrier would put a shot right now; it
      // grows and warms from yellow to red as the shot is loaded. Drawn over the net and the goalie.
      const aimGeo = new T.RingGeometry(.16, .25, 32), aimDot = new T.CircleGeometry(.06, 16);
      const aimMat = new T.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: .95, depthTest: false, depthWrite: false, side: T.DoubleSide });
      geometries.push(aimGeo, aimDot); materials.push(aimMat);
      const aimMark = new T.Group(); aimMark.add(new T.Mesh(aimGeo, aimMat), new T.Mesh(aimDot, aimMat));
      aimMark.children.forEach(m => { m.renderOrder = 10; }); aimMark.visible = false; scene.add(aimMark);
      const aimCold = new T.Color('#ffd23f'), aimHot = new T.Color('#ff3b30');
      // Whoever has the puck (either team): a cyan ring under him, wider than the manager's yellow one.
      const carrierGeo = new T.RingGeometry(.74, .9, 48);
      const carrierMat = new T.MeshBasicMaterial({ color: '#2ee6ff', transparent: true, opacity: .85, depthWrite: false, side: T.DoubleSide });
      geometries.push(carrierGeo); materials.push(carrierMat);
      const carrierRing = new T.Mesh(carrierGeo, carrierMat); carrierRing.rotation.x = -Math.PI / 2; carrierRing.renderOrder = 2; carrierRing.visible = false;
      scene.add(carrierRing);

      // Stand-ins (until the rigged model is decoded, or if it fails): a capsule in club colours.
      const standGeo = new T.CapsuleGeometry(.27, 1.05, 4, 10), helmetGeo = new T.SphereGeometry(.2, 10, 8);
      geometries.push(standGeo, helmetGeo);
      const kitMat = new Map<string, T.MeshStandardMaterial>();
      const kitMaterial = (color: string) => { let m = kitMat.get(color); if (!m) { m = new T.MeshStandardMaterial({ color, roughness: .6 }); materials.push(m); kitMat.set(color, m); } return m; };
      const actors = new Map<string, Actor>();
      let mod: Awaited<ReturnType<typeof loadModel>> | null = null;
      /**
       * A fighter's gear leaves him as the fight has it (fightMotion.ts): the stick let go of (falling at his feet), the
       * gloves shaken off (thrown down and out to each side), his helmet pulled off by the other man (yanked his way,
       * tumbling, a hop off the ice) — copies of his own, left on the ice where they fall.
       */
      const shedGear = (a: Actor, figure: PlayerFigure, fp: FightPose, tau: number) => {
        const me = a.fight!.me;
        const q = figure.root.getWorldQuaternion(new T.Quaternion());
        const left = new T.Vector3(1, 0, 0).applyQuaternion(q), ahead = new T.Vector3(0, 0, 1).applyQuaternion(q);
        left.y = 0; left.normalize(); ahead.y = 0; ahead.normalize();
        const toss = (kind: 'gloveL' | 'gloveR' | 'stick' | 'helmet', v: T.Vector3, spin: number, lie: 'any' | 'flat', bounce = 0) => {
          const key = `${a.id}:${kind}`;
          if (gear.has(key)) return;
          const obj = figure.gearClone(kind);
          if (obj) gear.drop(key, obj, tau, v, spin, lie, bounce);
        };
        const spin = (k: number) => (([...a.id].reduce((h, c) => h + c.charCodeAt(0), 0) + k) % 2 ? 1 : -1);
        if (fp.stickOff) toss('stick', ahead.clone().multiplyScalar(.45).add(left.clone().multiplyScalar(-.15 * spin(0))).setY(-.3), .8 * spin(1), 'flat');
        const offL = me.righty ? fp.gloveOff[0] : fp.gloveOff[1], offR = me.righty ? fp.gloveOff[1] : fp.gloveOff[0];
        if (offL) toss('gloveL', left.clone().multiplyScalar(1.15).addScaledVector(ahead, .35).setY(-1.4), 3 * spin(2), 'any');
        if (offR) toss('gloveR', left.clone().multiplyScalar(-1.15).addScaledVector(ahead, .35).setY(-1.4), -3 * spin(3), 'any');
        if (fp.helmetOff) {
          const foe = actors.get(a.fight!.foe), toward = foe ? foe.group.position.clone().sub(a.group.position).setY(0).normalize() : ahead.clone();
          toss('helmet', toward.multiplyScalar(1.7).addScaledVector(left, .4 * spin(4)).setY(1.3), 4 * spin(5), 'any', .06);
        }
        a.face = figure.faceWorld(a.face ?? new T.Vector3());
      };
      const actorFor = (id: string, side: 0 | 1, goalie: boolean): Actor => {
        let a = actors.get(id);
        if (a) return a;
        const team = side ? away : home, kit = kitFor(team, side, goalie, players[id]);
        const group = new T.Group(); scene.add(group);
        const standIn = new T.Group();
        const body = new T.Mesh(standGeo, kitMaterial(kit.jersey)); body.position.y = .82; body.castShadow = true;
        const helmet = new T.Mesh(helmetGeo, kitMaterial(kit.helmet)); helmet.position.y = 1.62; helmet.castShadow = true;
        standIn.add(body, helmet); group.add(standIn);
        a = { id, side, goalie, group, figure: null, standIn, heading: side ? Math.PI : 0, phase: Math.random() * 6, lx: NaN, lz: NaN, known: false, save: null };
        actors.set(id, a);
        if (mod) attach([a]);
        return a;
      };
      const attach = (list: Actor[]) => {
        if (!mod || !list.length) return;
        let t: ReturnType<typeof takeFigures>;
        try { t = takeFigures(mod.mod, mod.template, home, away, players, list.map(a => ({ id: a.id, side: a.side, goalie: a.goalie }))); } catch { return; }
        releases.push(t.release);
        t.figures.forEach((f, i) => { const a = list[i]; a.figure = f; a.group.add(f.root); a.standIn.visible = false; });
        dirty = true;
      };
      // Everyone dressed gets an actor (hidden until he steps on the ice), so the figures are built in one go.
      for (const r of rosterRef.current) actorFor(r.id, r.side, r.goalie);
      // The match clock waits for the first picture with the real figures (the match screen caps the wait).
      let figuresDone = false, readyRef = false;
      const figuresIn = () => { figuresDone = true; if (readyRef) tickerRef.current.wait = false; };
      loadModel().then(m => {
        if (stopped || !renderer) return;
        mod = m;
        const list = [...actors.values()].filter(a => !a.figure);
        // Build them into a staging scene and compile their shaders off the main thread before they appear.
        let t: ReturnType<typeof takeFigures>;
        try { t = takeFigures(m.mod, m.template, home, away, players, list.map(a => ({ id: a.id, side: a.side, goalie: a.goalie }))); } catch { figuresIn(); return; }
        releases.push(t.release);
        // the officials: their own figures (striped shirts, no stick), taken from the match cache
        const off = takeOfficials(m.mod, m.template, home, away, ['ref', 'ref', 'line', 'line']);
        releases.push(off.release);
        const offFigures = off.figures;
        const go = () => {
          if (stopped) return;
          t.figures.forEach((f, i) => { const a = list[i]; a.figure = f; a.group.add(f.root); a.standIn.visible = false; });
          offFigures.forEach((f, i) => { if (!f) return; const o = officials[i]; o.figure = f; o.group.add(f.root); o.standIn.visible = false; });
          dirty = true; figuresIn();
        };
        const fresh = [...t.fresh, ...offFigures.filter((f): f is PlayerFigure => !!f)];
        if (!fresh.length) { go(); return; }
        const staging = new T.Scene(); fresh.forEach(f => staging.add(f.root));
        compileScene(renderer, staging, camera, scene, false).then(go);
      }).catch(() => { figuresIn(); /* stand-ins stay */ });

      let motion: LiveMotionLike | null = null, motionOf: LiveSource | null = null;
      const focus = { x: 0, z: 0, init: false };
      let lastTau = NaN, lastNow = performance.now(), lastCam = '', firstFrame = true;
      const puckWorld = new T.Vector3(), local = new T.Vector3(), tmpQ = new T.Quaternion(), puckOff = { x: 0, z: 0 };
      const aspect = () => camera.aspect;
      let settled = false, camSpeed = 0;
      // the captions over the picture: React state, set only when they change
      let uiKey = '';
      const showUi = (u: Ui | null) => { tickerRef.current.ui = !!u || !!intro; const k = u ? `${u.mode}|${u.title}|${u.name ?? ''}|${u.sub ?? ''}|${u.lines?.join('/') ?? ''}` : ''; if (k !== uiKey) { uiKey = k; setUi(u); } };
      const forget = () => { actors.forEach(a => { a.lx = NaN; a.save = null; a.on = undefined; a.off = a.enter = undefined; }); focus.init = false; lastTau = NaN; dirty = true; };
      // the teams' entrance (see matchIntro): everybody dressed skates out, the reserves end on their seats
      let intro: { t0: number; plan: IntroPlan; ids: Set<string> } | null = null, introStarted = false;
      const introSeats = new Map<string, number>();
      const mountAt = performance.now();
      const endIntro = () => {
        if (!intro) return;
        // the reserves keep the seats they skated to
        introSeats.forEach((slot, id) => { const a = actors.get(id); if (a && !a.seat) { a.seat = `b${slot}`; a.sitAt = undefined; } });
        introSeats.clear();
        intro = null; tickerRef.current.hold = false; tickerRef.current.ui = false; setIntroOn(false); showUi(null);
        arena.resetProps();
        // the camera is already down at the centre circle: it waits there for the drop
        foWanted = 1;
        hemi.intensity = lit.hemi; sun.intensity = lit.sun; fill.intensity = lit.fill; scene.environmentIntensity = lit.env;
        officials.forEach(o => { o.lx = NaN; });
        forget();
      };
      unbind.push(() => { if (intro) endIntro(); });
      const beginIntro = (now: number, ai: LiveSource) => {
        introStarted = true; introPlayed.add(introSource);
        const f0 = ai.frameAt(tickerRef.current.tau ?? 0);
        const captains = [home.captainId ?? null, away.captainId ?? null];
        const list: IntroSkater[] = [], ids = new Set<string>();
        for (const p of shownSkaters(f0)) {
          if (ids.has(p.id)) continue;
          const w = toWorld(p.pos); ids.add(p.id);
          list.push({ id: p.id, side: p.side, goalie: !!p.goalie, start: true, x: w.x, z: w.z, captain: captains[p.side] === p.id, rating: players[p.id]?.overall });
          const a = actorFor(p.id, p.side, !!p.goalie); if (a.seat) leaveSeat(a);
        }
        for (const r of rosterRef.current) {
          if (ids.has(r.id)) continue;
          ids.add(r.id);
          const a = actorFor(r.id, r.side, r.goalie);
          let seat: IntroSkater['seat'] = null;
          // the higher presets seat the real figures: each reserve skates to the seat he keeps afterwards
          if (realBench) { const slot = benchSlot(a); introSeats.set(a.id, slot); a.seat = undefined; seat = benchSeat(r.side, slot); }
          else if (a.seat) leaveSeat(a);
          list.push({ id: r.id, side: r.side, goalie: r.goalie, start: false, x: 0, z: 0, seat, captain: captains[r.side] === r.id, rating: players[r.id]?.overall });
        }
        intro = { t0: now, plan: planIntro(list), ids };
        tickerRef.current.ui = true;
        actors.forEach(a => { a.off = a.enter = undefined; a.on = undefined; a.lx = NaN; });
        setIntroOn(true);
      };

      // After the final siren (see matchOutro): the winners' mob, the losers off, the handshakes, the salute, the Cup.
      // It runs once per spec; when it is over (or skipped) the picture stays on its last moment.
      let outro: { t0: number; plan: OutroPlan; ids: Set<string>; props: OutroProps; crew0: { x: number; z: number }[]; over: boolean } | null = null;
      let outroSeen: OutroSpec | null = null;
      const finishOutro = () => {
        if (!outro || outro.over) return;
        outro.over = true; tickerRef.current.hold = false; tickerRef.current.ui = false; setOutroOn(false); showUi(null);
        outroEndRef.current?.();
      };
      unbind.push(() => { if (outro) { outro.props.dispose(); outro = null; } });
      const beginOutro = (now: number, ai: LiveSource, spec: OutroSpec) => {
        outroSeen = spec;
        if (tv) endTv();
        foCam = null; foWanted = -1;
        // nobody watching (the rink hidden behind another tab): straight to the end
        if (!element.clientWidth || !element.clientHeight) { outroEndRef.current?.(); return; }
        const f0 = ai.frameAt(tickerRef.current.tau ?? 0);
        const captains = [home.captainId ?? null, away.captainId ?? null];
        const list: OutroSkater[] = [], ids = new Set<string>();
        for (const p of shownSkaters(f0)) {
          if (ids.has(p.id)) continue;
          const w = toWorld(p.pos), a = actorFor(p.id, p.side, !!p.goalie);
          ids.add(p.id);
          list.push({ id: p.id, side: p.side, goalie: !!p.goalie, x: w.x, z: w.z, heading: a.heading, onIce: true, starter: !!p.goalie, captain: captains[p.side] === p.id, rating: players[p.id]?.overall });
        }
        // the dressed men off the ice: from their seats (the light preset seats nobody: its bench of the arena's own
        // low-poly men gives way to the real figures for the scene, seated from the middle of the bench out)
        const spare = [0, 0];
        const sitting = (a: Actor) => {
          if (a.seat?.startsWith('b')) { const s = benchSeat(a.side, Number(a.seat.slice(1))); return { x: s.x, z: s.z, onIce: false }; }
          if (a.seat?.startsWith('p')) { const s = boxSeat(a.side, Number(a.seat.slice(1))); return { x: s.x, z: RINK.width / 2 - .8, onIce: true }; }
          if (realBench) return null;
          const n = spare[a.side]++, slot = Math.round(7.5 + (n % 2 ? 1 : -1) * Math.ceil(n / 2)) % BENCH.slots;
          const s = benchSeat(a.side, (slot + BENCH.slots) % BENCH.slots);
          return { x: s.x + (n >= BENCH.slots ? .2 : 0), z: s.z, onIce: false };
        };
        if (!realBench) arena.benchCrowd.visible = false;
        for (const r of rosterRef.current) {
          if (ids.has(r.id)) continue;
          const a = actors.get(r.id); if (!a) continue;
          const at = sitting(a); if (!at) continue;
          ids.add(r.id);
          list.push({ id: r.id, side: r.side, goalie: r.goalie, x: at.x, z: at.z, heading: at.onIce ? -Math.PI / 2 : Math.PI / 2 * (at.z < 0 ? -1 : 1), onIce: at.onIce, captain: captains[r.side] === r.id, rating: players[r.id]?.overall });
        }
        // the net each team defended at the end (the teams switch ends every period)
        // (or as the goalies stand: after a shootout both of them have played at the same end)
        let nets: [number, number] = ai.flipped ? [NET_X, -NET_X] : [-NET_X, NET_X];
        const inNet = [spec.winner, 1 - spec.winner].map(sd => list.find(x => x.goalie && x.onIce && x.side === sd && Math.abs(x.x) > NET_X - 6)).find(Boolean);
        if (inNet) { const own = Math.sign(inNet.x) * NET_X; nets = inNet.side === 0 ? [own, -own] : [-own, own]; }
        const plan = planOutro(spec, list, nets);
        ids.forEach(id => { const a = actors.get(id); if (!a) return; if (a.seat) leaveSeat(a); a.off = a.enter = undefined; a.on = undefined; a.lx = NaN; a.sitAt = undefined; a.figure?.castShadows(true); });
        // the sticks and gloves thrown up at the siren (the Cup)
        const at0 = outroPoses(plan, 0);
        const throws = plan.throws.flatMap(th => {
          const p = at0.get(th.id); if (!p) return [];
          const sd = plan.skaters.find(x => x.id === th.id)?.side ?? 0, team = sd ? away : home;
          const ang = th.seed * Math.PI * 2, d = 2 + th.seed * 3;
          const to = { x: clamp(p.x + Math.cos(ang) * d, -RINK.length / 2 + 2, RINK.length / 2 - 2), z: clamp(p.z + Math.sin(ang) * d, -RINK.width / 2 + 1.5, RINK.width / 2 - 1.5) };
          const g = { x: clamp(p.x - Math.cos(ang) * d * .7, -RINK.length / 2 + 2, RINK.length / 2 - 2), z: clamp(p.z - Math.sin(ang) * d * .7, -RINK.width / 2 + 1.5, RINK.width / 2 - 1.5) };
          return [{ t: th.t, from: p, to, seed: th.seed, glove: false, color: team.primaryColor }, { t: th.t + .35, from: p, to: g, seed: 1 - th.seed, glove: true, color: team.primaryColor }];
        });
        const props = buildOutroProps({ colors: [home.primaryColor, away.primaryColor], detail: preset.detail, throws, cup: spec.kind === 'cup' });
        scene.add(props.group);
        outro = { t0: now, plan, ids, props, crew0: crewFor(ai).officials.map(c => ({ x: c.x, z: c.z })), over: false };
        tickerRef.current.hold = true; tickerRef.current.ui = true; skipOutro.current = false;
        setOutroOn(true);
      };

      // The broadcast between the plays (see liveShow): a goal — the celebration in close-up, then its replay; a
      // stoppage after a big moment — its replay. The replays read the rink's own frames again; the clock holds.
      // a penalty: the referee's call (the clock held), the replay of the infraction, the man's skate to the box;
      // a goal: the celebration, the line of scorers along the bench for the fist bumps, the replay. After all of
      // them the faceoff camera comes down from high over the circle while the players take their places.
      type Tv = {
        kind: 'goal' | 'moment' | 'penalty'; phase: 'celebrate' | 'bump' | 'call' | 'replay' | 'box'; t0: number; spec: ReplaySpec; goalTau: number;
        side?: 0 | 1; bump?: BumpPlan; ref?: number; player?: string; caption?: { name: string; reason: string }; gesture?: Official['gesture']; box?: { x: number; z: number }; seated?: number;
        /** a penalty shot awarded (the referee points to centre ice, no walk to the box) */
        ps?: boolean;
      };
      let tv: Tv | null = null, lastAngle = '';
      // the faceoff camera: from `t0` (real ms) coming down over `dot`; `playAt` when the puck is in play (the hand-over)
      let foCam: { t0: number; dot: { x: number; z: number }; playAt: number } | null = null, foWanted = -1;
      /** when the play last stopped (real seconds), for the coaches' word with the bench */
      let coachStop = NaN, coachT = NaN;
      /** a timeout on screen: since when (real ms), for the camera's move to the bench */
      let toCamAt = NaN;
      const seenPen = new Set<number>(), seenTry = new Set<number>();
      const seenGoals = new Set<number>();
      let lastMomentClock = -Infinity, stopSeen = NaN, stopChecked = false;
      // the faceoff camera at every stoppage: when this stoppage began (match s) and the last one it was shown for
      let foStop = NaN, foShown = NaN;
      // the match time the faceoff camera last saw: while it is held (the pause menu) the camera's own clock waits too —
      // it used to run on, drop the camera after 20 s and leave the play camera over a faceoff still to come
      let foTau = NaN, foNow = NaN, foSince = NaN;
      const tvFocus = { x: 0, z: 0, init: false };
      const startReplay = () => { tickerRef.current.hold = true; tickerRef.current.slow = false; lastAngle = ''; tvFocus.init = false; forget(); };
      const endTv = () => { tv = null; tickerRef.current.hold = false; tickerRef.current.slow = false; showUi(null); forget(); foWanted = 0; };
      unbind.push(() => { if (tv) endTv(); });
      // the officials as they were (a replay shows them where they stood then)
      const crewHist: { tau: number; crew: Official[] }[] = [];
      const recordCrew = (tau: number, crew: readonly Official[]) => {
        const last = crewHist.at(-1);
        if (last && tau < last.tau) crewHist.length = 0;
        if (last && tau - last.tau < .04) return;
        crewHist.push({ tau, crew: crew.map(o => ({ role: o.role, x: o.x, z: o.z, vx: o.vx, vz: o.vz, heading: o.heading, phase: o.phase, gesture: o.gesture, gt: o.gt, aim: o.aim ? { ...o.aim } : null })) });
        while (crewHist.length > 2 && tau - crewHist[0].tau > 24) crewHist.shift();
      };
      const crewAt = (tau: number): readonly Official[] => {
        if (!crewHist.length) return crewFor(live.current.ai).officials;
        let lo = 0, hi = crewHist.length - 1;
        if (tau <= crewHist[0].tau) return crewHist[0].crew;
        if (tau >= crewHist[hi].tau) return crewHist[hi].crew;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (crewHist[m].tau <= tau) lo = m; else hi = m; }
        const a = crewHist[lo], b = crewHist[hi], u = (tau - a.tau) / (b.tau - a.tau || 1);
        return a.crew.map((o, i) => { const q = b.crew[i]; return { ...o, x: o.x + (q.x - o.x) * u, z: o.z + (q.z - o.z) * u, heading: angleLerp(o.heading, q.heading, u), phase: o.phase + (q.phase - o.phase) * u, gt: o.gt + (tau - a.tau) }; });
      };
      const goalPlay = (ai: LiveSource, tau: number) => { for (let i = ai.plays.length - 1; i >= 0; i--) { const p = ai.plays[i]; if (p.kind === 'goal' && Math.abs(p.tau - tau) < 1e-6) return p; if (p.tau < tau - 1) break; } return undefined; };

      // the scene after the siren, posed at `ot` seconds: the figures, the officials, the Cup and its table, the captions
      let outroPosesNow: ReturnType<typeof outroPoses> | null = null;
      const cupAt = new T.Vector3();
      /**
       * The ceremonies' skating (the entrance, the post-match) the way the match's: his own style, a start, crossovers
       * round the loops, a hard stop (snow off the blades) at the end of a brisk skate — from his scripted motion. Steps
       * the stride phase and returns what the figure needs.
       */
      const ceremonyGait = (a: Actor, p: { x: number; z: number; speed: number; heading: number; stop?: number; walk?: number; shake?: number; wave?: number }, moved: number, turn: number, realDt: number) => {
        a.style ??= styleOf(a.id, players[a.id]);
        a.seed ??= (([...a.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7) * 7919) % 9973) / 9973;
        const g = a.gait ??= newGait(a.style), prev = a.cSpeed ?? p.speed;
        a.cSpeed = p.speed;
        const wk = p.walk ?? 0;
        if (moved > 2.5) Object.assign(g, newGait(a.style)); // (a jump: a new start)
        else if (realDt > 0 && realDt < .3) {
          if ((p.stop ?? 0) > .3 && p.speed > .5) g.hold = Math.max(g.hold, .12);
          // (stepGait reads the change in speed over a tenth of a second)
          stepGait(g, { speed: p.speed, prevSpeed: p.speed - (p.speed - prev) * .1 / realDt, fwd: p.speed, lat: 0, turn, carrier: false, busy: wk > .2 || (p.shake ?? 0) > .05 || (p.wave ?? 0) > .05 }, realDt);
          if (g.stop > .45 && p.speed > 1.8) spray.emit(p.x, p.z, Math.cos(p.heading), -Math.sin(p.heading), p.speed, realDt);
        }
        a.phase += moved * (1 / INTRO_STRIDE * strideRate(g) + (1 / WALK_CYCLE - 1 / INTRO_STRIDE) * wk) * Math.PI * 2;
        return { gait: g, style: a.style, seed: a.seed, amp: clamp(p.speed / 7.5, 0, 1) };
      };
      const poseOutro = (o: NonNullable<typeof outro>, ot: number, realDt: number, now: number) => {
        const plan = o.plan, P = outroPoses(plan, ot);
        outroPosesNow = P;
        const cupNow = outroCup(plan, ot);
        for (const s of plan.skaters) {
          const a = actors.get(s.id), p = P.get(s.id);
          if (!a || !p) continue;
          a.group.visible = p.visible;
          if (!p.visible) { a.lx = NaN; continue; }
          const fresh = Number.isNaN(a.lx), moved = fresh ? 0 : Math.hypot(p.x - a.lx, p.z - a.lz);
          const wk = p.walk;
          const turn = fresh || realDt <= 0 ? 0 : angleDiff(a.heading, p.heading) / realDt;
          const cg = ceremonyGait(a, p, moved, turn, realDt); a.lx = p.x; a.lz = p.z;
          a.group.position.set(p.x, p.y, p.z); a.group.rotation.set(0, p.heading, 0); a.heading = p.heading;
          if (!a.figure) continue;
          a.group.updateMatrixWorld(true);
          if (p.sit) { a.figure.sit({ seat: BENCH.seatTop, look: 0 }); continue; }
          a.figure.skate(a.phase, cg.amp, undefined, p.cheer, { bank: clamp(turn * p.speed * .03, -.3, .3) * (1 - wk), shake: p.shake, pump: p.pump, kneel: p.kneel, slump: p.slump, trophy: p.trophy, noStick: p.noStick, t: ot, now: ot, walk: wk, gait: cg.gait, style: cg.style, seed: cg.seed, idle: p.speed < .3 && !p.cheer && !p.trophy ? 1 : 0 });
        }
        // the Cup: in the hands of whoever holds it (tilted back a little over his head), else on the table
        const cup = o.props.cup, holder = cupNow.holder ? actors.get(cupNow.holder) : undefined, hp = cupNow.holder ? P.get(cupNow.holder) : undefined;
        o.props.set(cupNow.carpet, cupNow.table);
        if (holder?.figure && hp?.visible) {
          holder.figure.cupPoint(cupAt);
          cup.visible = true; cup.position.copy(cupAt); cup.rotation.set(0, hp.heading, 0);
          cup.rotateZ(hp.trophy > .75 ? -.12 * (hp.trophy - .75) * 4 : 0);
        } else if (cupNow.onTable) { cup.visible = true; cup.position.copy(o.props.tableGrip); cup.rotation.set(0, 0, 0); }
        else if (holder && hp?.visible) { cup.visible = true; cup.position.set(hp.x, hp.y + 1.2 + hp.trophy * .8, hp.z); cup.rotation.set(0, hp.heading, 0); }
        else cup.visible = false;
        cup.position.y = Math.max(cup.position.y, CUP_GRIP);
        o.props.throws(ot);
        outroOfficials(plan, ot, o.crew0).forEach((p, i) => {
          const of = officials[i];
          of.group.visible = p.visible; of.group.position.set(p.x, 0, p.z); of.group.rotation.set(0, p.heading, 0);
          const moved = Number.isNaN(of.lx) ? 0 : Math.hypot(p.x - of.lx, p.z - of.lz); of.lx = p.x; of.lz = p.z; of.ph += moved * (1 / 3.4 + (1 / WALK_CYCLE - 1 / 3.4) * p.walk) * Math.PI * 2;
          if (!of.figure) return;
          of.group.updateMatrixWorld(true);
          of.figure.officiate({ phase: of.ph, amp: clamp(p.speed / 6, 0, 1), gesture: 'none', t: ot, look: 0, walk: p.walk });
        });
        puck.visible = puckShadow.visible = trail.visible = false; carrierRing.visible = ctrlRing.visible = ctrlArrow.visible = aimMark.visible = false;
        if (o.over) return;
        // the captions: the chapter, whose moment it is
        const ch = outroChapter(plan, ot), shot = outroShotAt(plan, ot);
        const whoId = ch.who ?? (shot.kind === 'star' || shot.kind === 'lift' || shot.kind === 'lap' ? shot.id : undefined), who = whoId ? players[whoId] : undefined;
        const W = plan.spec.winner, team = W ? away : home;
        showUi({ mode: 'intro', title: ch.title, name: who ? `${who.number ? `#${who.number} ` : ''}${who.name}` : team.name, sub: ch.sub ?? (who ? team.name : undefined), color: team.primaryColor });
        void now;
      };

      const update = (now: number) => {
        if (!renderer) return;
        const ai = live.current.ai;
        if (introWanted && !introStarted && (figuresDone || now - mountAt > 8000)) beginIntro(now, ai);
        if (intro && (skipIntro.current || (now - intro.t0) / 1000 >= intro.plan.t.length)) endIntro();
        if (intro) dirty = true;
        if (!outro && !intro && outroRef.current && outroRef.current !== outroSeen && (introStarted || !introWanted)) beginOutro(now, ai, outroRef.current);
        if (outro && !outro.over && (skipOutro.current || (now - outro.t0) / 1000 >= outro.plan.t.length)) { if (skipOutro.current) outro.t0 = now - outro.plan.t.length * 1000; finishOutro(); }
        if (outro) dirty = true;
        if (!motion || motionOf !== ai) { motion = ai.motion ?? new LiveMotion(ai); motionOf = ai; focus.init = false; actors.forEach(a => { a.lx = NaN; a.save = null; a.on = undefined; a.off = a.enter = undefined; }); if (tv) endTv(); foCam = null; foWanted = -1; foStop = foShown = NaN; crewHist.length = 0; }
        const liveTau = tickerRef.current.tau ?? 0;
        if (tv && (skipShow.current || !replaysRef.current)) endTv();
        skipShow.current = false;
        if (replaysRef.current && !intro && !outro && (introStarted || !introWanted)) {
          // a goal just scored: the celebration (the match plays on in real time), then its replay
          const g = tv ? null : motion.goalAt(liveTau);
          if (g && !seenGoals.has(g.tau)) {
            seenGoals.add(g.tau);
            if (liveTau - g.tau < 1.5) {
              const p = goalPlay(ai, g.tau);
              tv = { kind: 'goal', phase: 'celebrate', t0: now, spec: goalReplay(g.tau, g.netX, p?.text ?? 'ГОЛ!', p?.player), goalTau: g.tau };
              tickerRef.current.slow = true; tvFocus.init = false;
            }
          }
          if (tv?.phase === 'celebrate' && (liveTau >= tv.goalTau + GOAL_SHOW.celebrate || now - tv.t0 > 7000)) {
            // the scorers skate along their bench for the fist bumps (the clock held), the scorer first
            const fl = ai.frameAt(liveTau), side = motion.goalAt(tv.goalTau + .01)?.side ?? tv.side ?? 0, bx = BENCH.x[side];
            const ids = shownSkaters(fl).filter(p => p.side === side && !p.goalie).sort((p, q) => +(q.id === tv!.spec.player) - +(p.id === tv!.spec.player) || Math.abs(toWorld(p.pos).x - bx) - Math.abs(toWorld(q.pos).x - bx)).map(p => p.id);
            tv.side = side;
            const so = !!(ai as { shootout?: unknown }).shootout;
            if (ids.length && !so) { tv.phase = 'bump'; tv.t0 = now; tv.bump = bumpPlan(ids, bx); tickerRef.current.hold = true; tickerRef.current.slow = false; forget(); }
            else { tv.phase = 'replay'; tv.t0 = now; startReplay(); }
          }
          if (tv?.phase === 'bump' && tv.bump && now - tv.t0 >= tv.bump.length * 1000) { tv.phase = 'replay'; tv.t0 = now; startReplay(); }
          // a penalty called at the whistle: the referee's call on camera first
          if (!tv) {
            for (let i = ai.plays.length - 1; i >= 0; i--) {
              const p = ai.plays[i];
              if (p.tau < liveTau - 1.5) break;
              if (p.kind !== 'penalty' || p.text.startsWith('Отложенный') || p.tau > liveTau || seenPen.has(p.tau)) continue;
              const ps = p.text.startsWith('Штрафной бросок');
              seenPen.add(p.tau);
              const fp = ai.frameAt(p.tau), who = fp.skaters.find(x => x.id === p.player), at = toWorld(who?.pos ?? fp.puck);
              const crewNow = crewFor(ai).officials;
              const ref = [0, 1].sort((x, y) => Math.hypot(crewNow[x].x - at.x, crewNow[x].z - at.z) - Math.hypot(crewNow[y].x - at.x, crewNow[y].z - at.z))[0];
              let inf: number | null = null;
              for (let j = i - 1; j >= 0 && ai.plays[j].tau > p.tau - 40; j--) { const q = ai.plays[j]; if (q.kind === 'penalty' && q.text.startsWith('Отложенный') && q.player === p.player) { inf = q.tau; break; } }
              const side = (p.side ?? 0) as 0 | 1;
              tv = { kind: 'penalty', phase: 'call', t0: now, spec: penaltyReplay(p.tau, inf, p.text, p.player), goalTau: NaN, side, ref, player: p.player, caption: ps ? penaltyShotCaption(p.text) : penaltyCaption(p.text), gesture: penaltyGesture(p.text),
                // a penalty shot: he points to centre ice, where the shooter starts
                box: ps ? { x: 0, z: 0 } : { x: BOX.x[side], z: RINK.width / 2 + .6 }, ps };
              tickerRef.current.hold = true; tickerRef.current.slow = false; tvFocus.init = false; foCam = null;
              break;
            }
          }
          if (tv?.phase === 'call' && now - tv.t0 >= ANNOUNCE.length * 1000) { tv.phase = 'replay'; tv.t0 = now; startReplay(); }
          if (tv?.phase === 'box') {
            // he skates to the box (the clock runs in real time) until he sits down
            const a = tv.player ? actors.get(tv.player) : undefined;
            if (a?.seat?.startsWith('p') && !a.off) tv.seated ??= now;
            if ((tv.seated !== undefined && now - tv.seated > 700) || now - tv.t0 > 8000) endTv();
          }
          // a penalty shot / a shootout attempt over: its replay while the shooter skates off (and the next one is got
          // ready) — a goal has its own show
          if (!tv) {
            for (let i = ai.plays.length - 1; i >= 0; i--) {
              const p = ai.plays[i];
              if (p.tau < liveTau - 1.5) break;
              if (p.tau > liveTau || seenTry.has(p.tau) || p.kind === 'goal' || !(p.text.startsWith('Буллит,') || p.text.startsWith('Штрафной бросок не реализован'))) continue;
              seenTry.add(p.tau);
              // the key moment: the save (or the miss) of the attempt, else the moment it ended
              let key = p.tau - .3;
              for (let j = i - 1; j >= 0 && ai.plays[j].tau > p.tau - 12; j--) { const q = ai.plays[j]; if (q.kind === 'save' || q.kind === 'wide' || q.kind === 'freeze' || q.kind === 'block') { key = q.tau; break; } }
              const pk = toWorld(ai.frameAt(key).puck);
              tv = { kind: 'moment', phase: 'replay', t0: now, spec: { kind: p.text.startsWith('Буллит,') ? 'shootout' : 'pshot', from: key - 3.2, to: Math.min(liveTau, key + 1.2), key, netX: Math.sign(pk.x || 1) * NET_X, text: p.text, player: p.player }, goalTau: NaN };
              // (not the stoppage's own replay of the same save after it)
              stopSeen = liveTau; stopChecked = true;
              startReplay();
              break;
            }
          }
          // a stoppage: a replay of the big moment just before the whistle (now and then)
          if (!tv) {
            const fl = ai.frameAt(liveTau);
            if (!fl.stopped) stopSeen = NaN;
            else if (Number.isNaN(stopSeen)) { stopSeen = liveTau; stopChecked = false; }
            else if (!stopChecked && liveTau - stopSeen > .9) {
              stopChecked = true;
              const clock = ai.clockAt?.(liveTau) ?? NaN;
              const due = Number.isNaN(clock) || clock - lastMomentClock >= MOMENT_GAP || clock < lastMomentClock;
              if (due && !(ai as { ended?: boolean }).ended && !motion.goalAt(liveTau)) {
                const m = pickMoment(ai.plays, stopSeen - 9, stopSeen + .3);
                if (m) {
                  const pk = toWorld(ai.frameAt(m.tau).puck);
                  tv = { kind: 'moment', phase: 'replay', t0: now, spec: momentReplay(m, Math.sign(pk.x || 1) * NET_X, stopSeen + .8), goalTau: NaN };
                  if (!Number.isNaN(clock)) lastMomentClock = clock;
                  startReplay();
                }
              }
            }
          }
        }
        let tau = liveTau;
        if (tv?.phase === 'replay') {
          const real = (now - tv.t0) / 1000;
          if (real < replayLength(tv.spec)) tau = replayTau(tv.spec, real);
          else if (tv.kind === 'penalty' && !tv.ps) { tv.phase = 'box'; tv.t0 = now; tickerRef.current.hold = false; tickerRef.current.slow = true; tvFocus.init = false; forget(); }
          else endTv();
        }
        // the faceoff camera, from above over the dot: after the broadcast's own pictures, and at every other stoppage
        // once it has run a moment (the replay of the moment before the whistle goes first)
        {
          const fl = ai.frameAt(liveTau);
          if (!fl.stopped) foStop = NaN;
          else if (Number.isNaN(foStop)) foStop = liveTau;
          // (a frame or two with the same time is only the two loops out of step: held means held for a moment)
          if (liveTau !== foTau) foSince = now;
          else if (foCam && now - foSince > 120 && !Number.isNaN(foNow)) { const held = now - foNow; foCam.t0 += held; if (!Number.isNaN(foCam.playAt)) foCam.playAt += held; }
          foTau = liveTau; foNow = now;
          if (outro) foCam = null;
          else if (foWanted >= 0 && !tv && !intro) {
            foCam = fl.stopped && fl.dot ? { t0: now - foWanted * FACEOFF_CAM.descend * 1000, dot: toWorld(fl.dot), playAt: NaN } : null;
            foWanted = -1; foShown = foStop;
          } else if (!foCam && !tv && !intro && foWanted < 0 && fl.stopped && fl.dot && foShown !== foStop && liveTau - foStop >= FACEOFF_CAM.after) {
            foCam = { t0: now, dot: toWorld(fl.dot), playAt: NaN }; foShown = foStop;
          }
        }
        if (foCam) dirty = true;
        const replaying = tv?.phase === 'replay';
        if (tv) dirty = true;
        const realDt = Math.min(.1, (now - lastNow) / 1000); lastNow = now;
        const camKey = `${live.current.camera}|${live.current.zoom}|${camera.aspect}`;
        // Paused (or a whistle with nothing moving) and the camera at rest: nothing to draw.
        if (tau === lastTau && camKey === lastCam && !dirty && settled) return;
        lastCam = camKey; dirty = false;
        const dTau = Number.isNaN(lastTau) ? 0 : clamp(tau - lastTau, 0, .6);
        lastTau = tau;
        spray.update(dTau);
        // Simulate a little ahead (windups start before the release), then read the frame both rinks show.
        ai.ensure(tau + LOOKAHEAD);
        motion.update(); motion.prune(tau);
        const f = ai.frameAt(tau), fb = ai.frameAt(tau - .1), fb2 = ai.frameAt(tau - .2);
        // a fight's gear on the ice where it fell; picked up (and put back on) once the play goes on
        gear.update(tau);
        if (!f.stopped && (gear.size || [...actors.values()].some(a => a.fight))) {
          gear.clear();
          actors.forEach(a => { a.fight = undefined; a.figure?.setBare(null); });
        }
        const pw = toWorld(f.puck);
        puck.position.set(pw.x, Math.max(0, pw.y) + PUCK_H / 2, pw.z); puckShadow.position.set(pw.x, .012, pw.z); puckShadow.visible = pw.y > .03;
        puckWorld.copy(puck.position);
        const pv = puckVelocity(ai, tau), pSpeed = Math.hypot(pv.x, pv.z);
        const tr = trailGeo.getAttribute('position');
        for (let i = 0; i < 14; i++) { const v = toWorld(ai.frameAt(tau - i * .012).puck); tr.setXYZ(i, v.x, Math.max(0, v.y) + PUCK_H, v.z); }
        tr.needsUpdate = true; trail.visible = pSpeed > 14;
        // the officials: positions and signals from the crew both rinks share
        let crew: readonly Official[];
        if (replaying) crew = crewAt(tau);
        else { crew = crewFor(ai).update(f, ai.plays, tau); recordCrew(tau, crew); }
        const calling = tv?.phase === 'call' ? announceGesture((now - tv.t0) / 1000) : null;
        crew.forEach((c, i) => {
          const o = officials[i];
          o.group.position.set(c.x, 0, c.z); o.group.rotation.set(0, c.heading, 0);
          if (!o.figure) return;
          o.group.updateMatrixWorld(true);
          // the referee announcing a penalty (the clock held): the arm up, the infraction's signal, the point to the box
          let gesture = c.gesture, gt = c.gt, aimAt = c.aim;
          if (calling && i === tv!.ref) { gesture = calling.phase === 'armUp' ? 'armUp' : calling.phase === 'signal' ? tv!.gesture ?? 'fist' : 'point'; gt = calling.t; aimAt = calling.phase === 'point' ? tv!.box ?? null : null; }
          const aim = aimAt ? o.figure.root.worldToLocal(new T.Vector3(aimAt.x, 1.2, aimAt.z)) : null;
          const look = angleDiff(c.heading, Math.atan2(-(pw.z - c.z), pw.x - c.x));
          // at the dot: the hand with the puck comes up for the windup before the throw
          const windup = gesture === 'ready' && f.faceoff ? clamp((pw.y - 1.1) / .22, 0, 1) : 0;
          o.figure.officiate({ phase: c.phase, amp: clamp(Math.hypot(c.vx, c.vz) / 6, 0, 1), gesture, t: gt, aim, look, windup });
        });

        const goal = motion.goalAt(tau);
        lamp.intensity = goal && tau - goal.tau < 3 ? 14 : 0;
        if (goal) lamp.position.set(goal.netX + Math.sign(goal.netX) * 1.6, 2.6, 0);

        const shown = shownSkaters(f);
        const ctl = shown.find(p => p.ctrl);
        const am = ai.aimMarker?.() ?? null;
        aimMark.visible = !!am;
        if (am) {
          // a hair in front of the goal line, toward the shooter
          aimMark.position.set(am.x - Math.sign(am.x) * .06, clamp(am.y, .08, 1.12), am.z);
          aimMark.scale.setScalar(1 + am.charge * .45 + Math.sin(now / 140) * .05);
          aimMat.color.copy(aimCold).lerp(aimHot, am.charge);
        }
        ctrlRing.visible = ctrlArrow.visible = !!ctl;
        if (ctl) { const c = toWorld(ctl.pos); ctrlRing.position.set(c.x, .015, c.z); ctrlArrow.position.set(c.x, 2.35 + Math.sin(now / 180) * .06, c.z); ctrlArrow.rotation.y = now / 600; }
        const holder = f.carrier && !f.stopped ? shown.find(p => p.id === f.carrier && !p.goalie) : undefined;
        carrierRing.visible = !!holder;
        if (holder) { const c = toWorld(holder.pos); carrierRing.position.set(c.x, .017, c.z); const pulse = 1 + Math.sin(now / 160) * .05; carrierRing.scale.set(pulse, pulse, 1); }
        const onIce = new Set(shown.map(p => p.id));
        const bumpNow = tv?.phase === 'bump' && tv.bump ? bumpPose(tv.bump, (now - tv.t0) / 1000) : null;
        // Off the ice: the penalty box (everyone, every preset) or the bench (the real figures on the higher presets).
        const boxCount = [0, 0], boxOf = new Map<string, number>();
        for (const p of f.skaters) if (p.box) { boxOf.set(p.id, boxCount[p.side]++); actorFor(p.id, p.side, !!p.goalie); }
        const dressed = new Set(rosterRef.current.map(r => r.id));
        actors.forEach(a => {
          if (intro?.ids.has(a.id) || outro?.ids.has(a.id)) return; // the entrance (the scene after the siren) poses everybody itself
          if (onIce.has(a.id)) {
            // back onto the ice: out of the seat, through the door (over the boards from the bench)
            if (a.on === false) {
              // from his seat, from where he was going, or (the light preset seats nobody) from the bench
              const p = a.seat || a.off ? a.group.position : { x: BENCH.x[a.side] + (a.phase % 1 - .5) * 4, z: BENCH.seatZ };
              const bench = !a.seat?.startsWith('p') && p.z < 0;
              // as long as the rink holds him at the boards (the frames' `hop`): he skates only once he is out
              const fr = f.skaters.find(q => q.id === a.id), hold = fr?.hop ?? 0, track = fr ? toWorld(fr.pos) : null;
              // through the bench door when the rink says so (at a whistle without a hold: the door, as ever), else over the boards
              const gate = bench && (hold > 0 ? !!fr?.gate : !!f.stopped);
              const door = gate ? benchDoor(a.side, track && hold > 0 ? track.x : p.x) : undefined;
              if (bench && !gate) {
                // up from the seat to the boards and the climb (PlayerFigure.vault): he lands and pushes off as the rink lets him go
                const H = hold > 0 ? hold * 1000 : 1000, walk = clamp(H - VAULT_MS * .8, 120, 600);
                a.trips = (a.trips ?? 0) + 1;
                a.enter = { fx: p.x, fz: p.z, t0: now, hop: false, dur: walk + VAULT_MS + 320, vault: { x: vaultX(a.side, track?.x ?? p.x, p.x, 1.2), lead: (a.trips + a.id.length) % 2 ? 1 : -1, walk, jump: VAULT_MS } };
              } else {
                const base = door ? 750 + Math.hypot(door.x - p.x, door.z - p.z) / 2.2 * 1000 : 750;
                a.enter = { fx: p.x, fz: p.z, t0: now, hop: false, dur: hold > 0 ? Math.max(hold * 1000 + 180, 600) : base, door, out: hold > 0 ? clamp((hold * 1000) / (hold * 1000 + 180), .6, .9) : .45 };
              }
            }
            a.on = true; a.off = undefined;
            a.gate = !!f.skaters.find(q => q.id === a.id)?.gate;
            if (a.seat) { leaveSeat(a); a.lx = NaN; }
            return;
          }
          // just left the ice (the frame before he was on it): he skates the rest of the way himself
          const wasOn = a.on === true && !Number.isNaN(a.lx);
          const from = { x: a.lx, z: a.lz };
          a.lx = NaN; a.on = false;
          const box = boxOf.get(a.id);
          let seat: ReturnType<typeof benchSeat> | null = null;
          if (box !== undefined) { const key = `p${box}`; if (a.seat !== key) { leaveSeat(a); a.seat = key; a.sitAt = undefined; } seat = boxSeat(a.side, box); }
          else if (realBench && dressed.has(a.id)) seat = benchSeat(a.side, benchSlot(a));
          else if (a.seat) leaveSeat(a);
          if (wasOn) {
            const target = seat ?? (box === undefined ? { x: BENCH.x[a.side], z: BENCH.seatZ } : boxSeat(a.side, 0));
            // the way in: on the fly the rink's word (the defencemen mostly by the door, the forwards over the boards); at a
            // whistle most of them by the door, a few over the boards all the same
            a.trips = (a.trips ?? 0) + 1;
            const gate = box === undefined && (f.stopped ? whistleGate(a.id, a.trips) : !!a.gate);
            if (box === undefined && !gate) {
              // skating in to the boards, over them (PlayerFigure.vault), down onto the bench floor and along to his seat
              const vx = vaultX(a.side, from.x, seat?.x ?? from.x, 1.5), skate = clamp(Math.hypot(vx - from.x, -HW3 + .45 - from.z) / 6.8, .2, 5) * 1000;
              a.off = { fx: from.x, fz: from.z, t0: now, hop: false, dur: skate + VAULT_MS + (seat ? 300 + Math.abs(seat.x - vx) / 2.2 * 1000 : 0), vault: { x: vx, lead: (a.trips + a.id.length) % 2 ? 1 : -1, walk: skate, jump: VAULT_MS } };
            } else {
              const viaDoor = box === undefined && !!seat ? benchDoor(a.side, from.x) : undefined;
              const door = viaDoor ?? doorOf(target), inside = viaDoor ? Math.hypot(target.x - door.x, target.z - door.z) / 2.2 * 1000 : 0;
              // at skating speed all the way (a man sent off from the far end takes his time, he is not slid there)
              a.off = { fx: from.x, fz: from.z, t0: now, hop: false, dur: clamp(Math.hypot(door.x - from.x, door.z - from.z) / 6.8, .25, 5) * 1000 + (seat ? (box === undefined ? 600 + inside : 900) : 0), door: viaDoor };
            }
          }
          if (a.off?.vault) {
            const tr = a.off, vt = tr.vault!, ms = now - tr.t0;
            if (ms < tr.dur) {
              const bz = -HW3 + .45;
              let x: number, y = 0, z: number, head: number;
              a.group.visible = true;
              if (ms < vt.walk) {
                // skating in to the boards
                const v = smooth01(ms / vt.walk * .85 + .15 * (ms / vt.walk));
                x = tr.fx + (vt.x - tr.fx) * v; z = tr.fz + (bz - tr.fz) * v; head = Math.atan2(-(bz - tr.fz), vt.x - tr.fx);
                a.group.position.set(x, y, z); a.group.rotation.set(0, angleLerp(head, Math.PI / 2, smooth01((ms / vt.walk - .6) / .4)), 0);
                if (a.figure) { a.phase += realDt * 6; a.group.updateMatrixWorld(true); a.figure.skate(a.phase, .7 * (1 - ms / vt.walk), undefined, 0, { bank: 0, now: now / 1000 }); a.figure.castShadows(true); }
              } else if (ms < vt.walk + vt.jump) {
                // over them, facing the bench
                a.group.position.set(vt.x, 0, -HW3); a.group.rotation.set(0, Math.PI / 2, 0);
                if (a.figure) { a.group.updateMatrixWorld(true); a.figure.vault((ms - vt.walk) / vt.jump, { lead: vt.lead, from: 0, to: BENCH.floor }); a.figure.castShadows(true); }
              } else {
                // down on the bench floor and along to his seat
                const st = seat ?? { x: vt.x, y: BENCH.floor, z: BENCH.seatZ, heading: -Math.PI / 2 };
                const v = smooth01((ms - vt.walk - vt.jump) / Math.max(1, tr.dur - vt.walk - vt.jump)), sz = -HW3 - .46;
                x = vt.x + (st.x - vt.x) * v; z = sz + (st.z - sz) * v; y = BENCH.floor;
                head = angleLerp(Math.abs(st.x - vt.x) > .3 ? Math.atan2(0, st.x - vt.x) : Math.PI / 2, st.heading, v * v);
                a.group.position.set(x, y, z); a.group.rotation.set(0, head, 0);
                if (a.figure) { a.phase += realDt * 7; a.group.updateMatrixWorld(true); a.figure.skate(a.phase, .3, undefined, 0, { walk: 1, now: now / 1000 }); }
              }
              a.sitAt = undefined;
              return;
            }
            a.off = undefined;
          }
          if (a.off) {
            // the trip: to the door at skating speed, then through it (or over the boards) onto the seat
            const tr = a.off, target = seat ?? (box === undefined ? { x: BENCH.x[a.side], y: 0, z: BENCH.seatZ } : boxSeat(a.side, 0)), door = tr.door ?? doorOf(target);
            const u = (now - tr.t0) / tr.dur;
            if (u < 1) {
              const split = seat ? 1 - (box === undefined ? 600 + (tr.door ? Math.hypot(target.x - door.x, target.z - door.z) / 2.2 * 1000 : 0) : 900) / tr.dur : 1;
              let x: number, y = 0, z: number, head: number;
              if (u < split) { const v = smooth01(u / split * .85 + .15 * (u / split)); x = tr.fx + (door.x - tr.fx) * v; z = tr.fz + (door.z - tr.fz) * v; head = Math.atan2(-(door.z - tr.fz), door.x - tr.fx); }
              else { const v = smooth01((u - split) / (1 - split)); x = door.x + (target.x - door.x) * v; z = door.z + (target.z - door.z) * v; y = (tr.hop ? Math.sin(Math.PI * v) * .95 : 0) + (seat?.y ?? 0) * v; head = angleLerp(Math.atan2(-(target.z - door.z), target.x - door.x), seat?.heading ?? 0, v * v); }
              a.group.visible = true; a.group.position.set(x, y, z); a.group.rotation.set(0, head, 0);
              if (a.figure) { a.phase += realDt * 6; a.group.updateMatrixWorld(true); a.figure.skate(a.phase, u < split ? .8 : .3, undefined, 0, { bank: 0, now: now / 1000 }); a.figure.castShadows(true); }
              a.sitAt = undefined;
              return;
            }
            a.off = undefined;
          }
          if (!seat) { a.group.visible = false; return; }
          a.group.visible = true;
          a.group.position.set(seat.x, seat.y, seat.z); a.group.rotation.set(0, seat.heading, 0);
          if (!a.figure) return;
          // the fist bumps: the bench is up at the boards, a glove out over them as the line passes
          if (bumpNow && box === undefined && a.side === tv!.side) {
            a.group.position.z = seat.z + .85; a.group.updateMatrixWorld(true);
            a.figure.sit({ seat: BENCH.seatTop, look: 0, up: 1, reach: bumpReach(bumpNow, seat.x), t: now / 1000 + a.phase });
            a.sitAt = undefined; a.figure.castShadows(false);
            return;
          }
          // the seated pose follows the play a few times a second (and the bench gets up for its team's goal)
          if (a.sitAt !== undefined && now - a.sitAt < 220 + (a.phase % 1) * 160) return;
          if (a.sitAt === undefined) a.figure.castShadows(false);
          a.sitAt = now;
          const up = goal && goal.side === a.side && box === undefined ? clamp((tau - goal.tau) / .5, 0, 1) * (1 - smooth01((tau - goal.tau - 4) / 1.2)) : 0;
          a.group.updateMatrixWorld(true);
          a.figure.sit({ seat: BENCH.seatTop, look: clamp(angleDiff(seat.heading, Math.atan2(-(pw.z - seat.z), pw.x - seat.x)), -1.1, 1.1), up });
        });
        const prevOf = new Map(fb.skaters.map(p => [p.id, p.pos])), prev2Of = new Map(fb2.skaters.map(p => [p.id, p.pos]));
        const alpha = 1 - Math.exp(-dTau * 9);
        let carrierW = 0;
        const poses: { figure: PlayerFigure; args: Parameters<PlayerFigure['skate']> ; w: number; carrier: boolean; down?: { a: Actor; fall: number; st: FallState; dive: boolean }; fighter?: { a: Actor; fp: FightPose } }[] = [];
        const gp = goal ? goalPlay(ai, goal.tau) : undefined;
        for (const p of shown) {
          if (intro?.ids.has(p.id) || outro?.ids.has(p.id)) continue;
          const a = actorFor(p.id, p.side, !!p.goalie);
          const w = toWorld(p.pos), b = toWorld(prevOf.get(p.id) ?? p.pos), b2 = toWorld(prev2Of.get(p.id) ?? prevOf.get(p.id) ?? p.pos);
          a.group.visible = true;
          // over the boards for real: up from the seat to the boards and the vault (then the blend into his track below)
          if (a.enter?.vault) {
            const tr = a.enter, vt = tr.vault!, ms = now - tr.t0;
            if (ms < vt.walk + vt.jump) {
              a.group.rotation.order = 'YXZ';
              if (ms < vt.walk) {
                const v = smooth01(ms / vt.walk), tz = -HW3 - .45;
                a.group.position.set(tr.fx + (vt.x - tr.fx) * v, BENCH.floor, tr.fz + (tz - tr.fz) * v); a.group.rotation.set(0, -Math.PI / 2, 0);
                if (a.figure) { a.phase += realDt * 7; a.group.updateMatrixWorld(true); a.figure.skate(a.phase, .3, undefined, 0, { walk: 1, now: now / 1000 }); a.figure.castShadows(true); }
              } else {
                a.group.position.set(vt.x, 0, -HW3); a.group.rotation.set(0, -Math.PI / 2, 0);
                if (a.figure) { a.group.updateMatrixWorld(true); a.figure.vault((ms - vt.walk) / vt.jump, { lead: vt.lead, from: BENCH.floor, to: 0 }); a.figure.castShadows(true); }
              }
              a.lx = NaN; a.heading = -Math.PI / 2;
              continue;
            }
          }
          // stepping onto the ice from a seat: through the door / over the boards, then he blends into his track
          let lift = 0;
          if (a.enter?.vault) {
            const tr = a.enter, vt = tr.vault!, ms = now - tr.t0, k = vt.walk + vt.jump;
            if (ms >= tr.dur) a.enter = undefined;
            else { const v = smooth01((ms - k) / (tr.dur - k)), lz = -HW3 + .46; w.x = vt.x + (w.x - vt.x) * v; w.z = lz + (w.z - lz) * v; }
          } else if (a.enter) {
            const tr = a.enter, u = (now - tr.t0) / tr.dur;
            if (u >= 1) a.enter = undefined;
            else {
              const door = tr.door ?? doorOf({ x: tr.fx, z: tr.fz });
              // up to the boards (or along the bench to its door), over them, and only then away on his skates
              const k = tr.out ?? .45, reach = tr.hop ? k * .45 : k;
              if (u < reach) { const v = smooth01(u / reach); w.x = tr.fx + (door.x - tr.fx) * v; w.z = tr.fz + (door.z - tr.fz) * v; }
              else if (u < k) { const v = smooth01((u - reach) / (k - reach)); w.x = door.x; w.z = door.z; lift = tr.hop ? Math.sin(Math.PI * v) * .9 : 0; }
              else { const v = smooth01((u - k) / (1 - k)); w.x = door.x + (w.x - door.x) * v; w.z = door.z + (w.z - door.z) * v; }
            }
          }
          const bp = bumpNow?.get(p.id);
          if (bp) {
            // in the fist-bump line along the bench
            a.group.position.set(bp.x, 0, bp.z); a.group.rotation.order = 'YXZ'; a.group.rotation.set(0, bp.heading, 0);
            a.phase += bp.speed * realDt / STRIDE * Math.PI * 2; a.heading = bp.heading; a.lx = bp.x; a.lz = bp.z;
            if (!a.figure) continue;
            a.group.updateMatrixWorld(true);
            a.figure.skate(a.phase, .42, undefined, .2 * (1 - bp.bump), { bump: bp.bump, t: now / 1000, now: now / 1000 });
            continue;
          }
          a.group.position.set(w.x, lift, w.z);
          a.group.rotation.order = 'YXZ';
          const jumped = Number.isNaN(a.lx) || Math.hypot(w.x - a.lx, w.z - a.lz) > 4;
          const moved = Math.hypot(w.x - b.x, w.z - b.z), speed = moved / .1;
          const faceoff = a.goalie ? 0 : faceoffReadiness(f, p.id, speed);
          const settledRole = a.goalie ? 'goalie' : faceoff > .95 ? 'centre' : faceoff < .05 ? 'wing' : '';
          const waiting = (a.faceoffWait ??= new FaceoffWait()).sample(tau,
            !!a.figure && !!f.faceoff && !!settledRole && !jumped && !firstFrame && !a.enter && !a.off && !lift
              && !p.move && !p.fall && !p.stagger && !p.check && !p.poke && !p.deke && !p.hop
              && !(goal && tau - goal.tau < 5.5),
            `${f.dot?.x}:${f.dot?.y}:${settledRole}`, w.x, w.z, a.heading, speed);
          if (waiting && a.figure) {
            // Hold the ENTIRE presented player, not just two centre gloves.
            // Re-solving stationary wings was both expensive and unstable.
            a.group.position.set(waiting.x, 0, waiting.z);
            a.group.rotation.set(0, waiting.heading, 0); a.heading = waiting.heading;
            a.lx = w.x; a.lz = w.z;
            a.figure.holdMotion(tau);
            continue;
          }
          if (!jumped) a.phase += Math.hypot(w.x - a.lx, w.z - a.lz) / STRIDE * Math.PI * 2 * (a.gait && !a.goalie ? strideRate(a.gait) : 1);
          a.lx = w.x; a.lz = w.z;
          const facePuck = Math.atan2(-(pw.z - w.z), pw.x - w.x);
          if (a.goalie) {
            // Faces out of his net, turned a little toward the puck — out of his crease (behind the net for the puck,
            // jumping out at it) he faces the puck; laid out on the ice he keeps the way he jumped
            const out = w.x > 0 ? Math.PI : 0, gx = w.x > 0 ? RINK.length / 2 - RINK.goalLine : -(RINK.length / 2 - RINK.goalLine);
            const gm = p.move, gt = p.moveT ?? 0, outOfCrease = Math.hypot(w.x - gx, w.z) > 2.6 || Math.abs(w.x) > Math.abs(gx) + .3 || gm === 'gplay';
            const body = outOfCrease || gm === 'gjump' ? facePuck : out + clamp(angleDiff(out, facePuck), -.6, .6);
            const laidOut = gm === 'gdown' || (gm === 'gjump' && gt > .3) || gm === 'lie';
            if (!laidOut) a.heading = jumped ? body : angleLerp(a.heading, body, Math.max(alpha, gm === 'gjump' ? .5 : .25));
            // the jump out: launched forward onto the ice (the stick and the glove out ahead), down for a moment, back up;
            // lying on the puck: on his knees, the chest down over it
            const gUp = gm === 'gdown' ? smooth01((gt - .55) / .45) : 0;
            const dive = gm === 'gjump' ? smooth01(gt) : gm === 'gdown' ? 1 - gUp : 0;
            const gPitch = dive * 1.3 + (gm === 'lie' ? .35 * (p.moveT ?? 1) : 0);
            // (forward over his own lateral axis: the figure faces the group's +x — a turn about x would roll him onto his side)
            a.group.rotation.set(0, a.heading, -gPitch);
            // (the 2D man is the middle of the body laid out)
            if (dive > 0) { a.group.position.x -= Math.cos(a.heading) * .8 * dive; a.group.position.z += Math.sin(a.heading) * .8 * dive; }
            if (!a.figure) continue;
            a.group.updateMatrixWorld(true);
            const lateral = ((w.x - b.x) * -Math.sin(a.heading) + (w.z - b.z) * -Math.cos(a.heading)) / .1 / 2.2;
            // A fast puck coming at him: he reaches for the point where it passes him; the reaction fades after.
            const rx = w.x - pw.x, rz = w.z - pw.z, along = pSpeed > 0 ? (rx * pv.x + rz * pv.z) / pSpeed : 0;
            const lat = pSpeed > 0 ? Math.abs(rx * pv.z - rz * pv.x) / pSpeed : 99;
            if (pSpeed > 9 && along > -.3 && along < 12 && lat < 2.4) a.save = { x: pw.x + pv.x / pSpeed * along, y: Math.max(0, pw.y), z: pw.z + pv.z / pSpeed * along, tau: tau + along / pSpeed };
            let save: T.Vector3 | null = null, saveWeight = 0;
            if (a.save) {
              const sec = tau - a.save.tau;
              saveWeight = sec < 0 ? smooth01((sec + .3) / .22) : sec < .3 ? 1 : 1 - smooth01((sec - .3) / .45);
              if (sec > .8) a.save = null; else save = a.figure.root.worldToLocal(new T.Vector3(a.save.x, a.save.y, a.save.z));
            }
            const pl = a.figure.root.worldToLocal(local.copy(puckWorld)).clone(), pd = Math.hypot(pl.x, pl.z);
            const carrier = f.carrier ? shown.find(s => s.id === f.carrier) : undefined;
            const attacker = !!carrier && carrier.side !== a.side;
            // (the puck stopped on his stick behind his net: the blade on it)
            const pokeWeight = gm === 'gplay' ? .9 * gt : attacker && pw.y < .2 && pl.z > .4 && pd < 2.8 ? smooth01((2.8 - pd) / 1.0) * .85 : 0;
            const drop = Math.max(!attacker && !outOfCrease && pw.y < .3 && pl.z > -.3 && pd < 2.2 ? .6 * smooth01((2.2 - pd) / .8) : 0, save && a.save && a.save.y < .45 ? saveWeight * .8 : 0,
              gm === 'gdown' && gt > .55 ? 1 - smooth01((gt - .82) / .18) : 0);
            // the frozen puck: in his glove at the chest, covered under him (the glove out to where it lay first), pressed
            // to his chest, lying on it — the puck goes where his glove is (the save's reach gives way to the hold as he
            // brings the puck in: the glove starts where it stopped the puck)
            const hold = gm === 'glove' || gm === 'cover' || gm === 'clutch' || gm === 'lie' ? gm : null, holdW = p.moveT ?? 1;
            if (hold === 'cover' && !a.reach) a.reach = pl.clone();
            if (hold !== 'cover') a.reach = null;
            a.figure.goalie({ drop, lateral: clamp(laidOut ? 0 : lateral, -1, 1), save, saveWeight: hold || dive ? saveWeight * (1 - holdW) * (1 - dive) : saveWeight, poke: pl, pokeWeight: hold || dive ? 0 : pokeWeight, look: clamp(angleDiff(a.heading, facePuck), -1.2, 1.2), hold, holdW, reach: a.reach, dive, pitch: gPitch });
            // nothing of him under the ice (laid out, down on his knees over the puck)
            if (gPitch > 0) { a.group.updateMatrixWorld(true); a.group.position.y += a.figure.iceClearance(); }
            if (hold && !f.faceoff) {
              a.group.updateMatrixWorld(true);
              const gw = a.figure.gloveWorld(local);
              // the puck goes into the glove as the glove gets to it (it stays where he stopped it until then — the
              // rink brings it in over the same moment), not into the glove wherever the glove happens to be
              const k = hold === 'cover' && a.reach ? smooth01((holdW - .3) / .25) : smooth01(holdW * 1.25);
              const gx = pw.x + (gw.x - pw.x) * k, gz = pw.z + (gw.z - pw.z) * k;
              if (hold === 'glove') puck.position.set(gx, Math.max(PUCK_H / 2, pw.y + (gw.y - .04 - pw.y) * k), gz);
              else puck.position.set(gx, PUCK_H / 2, gz);
              puckShadow.position.set(puck.position.x, .012, puck.position.z); puckShadow.visible = puck.position.y > .05;
              trail.visible = false;
            }
            continue;
          }
          // Heading: the rink AI's own facing (forward along the motion, backwards facing the puck when he retreats,
          // to the puck when standing — the blade, and the puck on it, are where the 2D rink has them); turned to the
          // target in a release.
          const motionDir = Math.atan2(-(w.z - b.z), w.x - b.x);
          let target = p.dir ? Math.atan2(-p.dir.y, p.dir.x) : angleLerp(facePuck, motionDir, smooth01(moved / .35));
          const hand: 1 | -1 = players[p.id]?.hand === 'L' ? -1 : 1;
          const rel = motion.releaseAt(p.id, tau);
          let turnAway = 0;
          if (rel) {
            const aim = releaseHeading(rel.rel, w.x, w.z, hand, rel.s > 0 ? clamp(rel.s / .5, 0, 1) : 0);
            turnAway = rel.aim * smooth01(Math.abs(angleDiff(target, aim)) / 1.5);
            target = angleLerp(target, aim, rel.aim);
          }
          a.heading = jumped || firstFrame ? target : angleLerp(a.heading, target, Math.max(alpha, rel ? .35 : p.move === 'dive' ? .3 : 0));
          // knocked down (the rink's fall 0…1: tipping over, down, getting up): on his back, face first, or sideways
          // over the hip; the body rests on the ice a little above the skates' pivot
          const fall = p.fall ?? 0, fk = p.fallKind ?? 'back', fs = p.fallSide ?? 1;
          // a spin-o-rama: the whole body turns a full circle (toward his backhand side) and comes out facing ahead again
          const spinYaw = p.move === 'spin' ? -hand * Math.PI * 2 * smooth01(p.moveT ?? 0) : 0;
          // a dive: laid out flat along the way he slides, the body centred on his spot on the rink (the 2D man is the
          // middle of the body that blocks), the stick swept out in front; a fall: tipped over the way he goes down, like
          // a body falling (fallMotion.ts) — rested on the ice after the pose
          const diving = p.move === 'dive' && fk === 'front', laid = diving ? fall : 0;
          const ft = trackFall(a.fallTrack, fall, tau, p.id); a.fallTrack = ft.track;
          const tilt = fallTilt(fk, fs, fall, ft.st, diving), pitch = tilt.pitch;
          if (fall > 0) a.group.position.y = a.fallTrack?.y ?? 0;
          tiltGroup(a.group, a.heading + spinYaw, tilt);
          if (!a.figure) { a.group.position.y = Math.abs(Math.sin(a.phase)) * .04 * clamp(speed / 7, 0, 1); continue; }
          a.group.updateMatrixWorld(true);
          const h1 = Math.atan2(-(b.z - b2.z), b.x - b2.x), h2 = motionDir;
          const turn = moved > .3 ? angleDiff(h1, h2) / .1 : 0;
          const bank = clamp(turn * speed * .03, -.4, .4);
          const amp = clamp(speed / 7, 0, 1) * (1 - .4 * (rel?.aim ?? 0) - .45 * turnAway);
          const shot = rel && rel.s >= -1 && rel.s <= 1.9 ? rel.s : undefined;
          // the way he skates (a start, crossovers, a stop, backwards, a shuffle, one hand off the stick) from his motion
          a.style ??= styleOf(p.id, players[p.id]);
          const gait = a.gait ??= newGait(a.style);
          if (jumped) Object.assign(gait, newGait(a.style));
          else {
            const vx = (w.x - b.x) / .1, vz = (w.z - b.z) / .1, ch = Math.cos(a.heading), sh = Math.sin(a.heading);
            stepGait(gait, {
              speed, prevSpeed: Math.hypot(b.x - b2.x, b.z - b2.z) / .1, fwd: vx * ch - vz * sh, lat: -vx * sh - vz * ch, turn,
              carrier: f.carrier === p.id, busy: shot !== undefined || !!p.move || !!p.check || !!p.poke || fall > 0 || !!p.stagger || (!!p.stance && p.stance !== 'hustle') || !!(goal && goal.side === p.side && tau - goal.tau < 5.5),
            }, dTau);
            // snow off the blades in a hard stop
            if (gait.stop > .45 && speed > 2) spray.emit(w.x, w.z, vx / speed, vz / speed, speed, dTau);
          }
          const cheer = goal && goal.side === p.side ? clamp((tau - goal.tau) / .3, 0, 1) * (1 - smooth01((tau - goal.tau - 4) / 1.5)) * (gp?.player === p.id ? 1 : .7) : 0;
          // the scorer himself: a fist pump, and (some of them) down on one knee sliding
          let pump = 0, kneel = 0;
          // (a celebration the manager picked replaces the automatic one)
          if (goal && gp?.player === p.id && !p.move?.startsWith('cel')) {
            const gt = tau - goal.tau, style = [...p.id].reduce((h, c) => h + c.charCodeAt(0), 0) % 2;
            pump = smooth01((gt - .45) / .3) * (1 - smooth01((gt - 3.6) / .6));
            if (style) kneel = smooth01((gt - .3) / .35) * (1 - smooth01((gt - 2.4) / .5));
          }
          local.copy(puckWorld); a.figure.root.worldToLocal(local);
          let reach: T.Vector3 | null = null, reachWeight = 0;
          const near = Math.hypot(local.x + .3 * hand, local.z - .85);
          if (p.move === 'reach' && pw.y < .4 && local.z > .2 && Math.hypot(local.x, local.z) < 2.8) reach = local.clone();
          // Before the drop the draw pose owns the stick. Puck-tracking and
          // high-frequency procedural offsets used to shake both centres' arms.
          if (faceoff > .05) reach = null;
          if (faceoff <= .05 && pw.y < .25 && local.z > .1 && local.z < 1.8 && Math.abs(local.x) < 1.3 && near < 1.4 && !(shot !== undefined && shot > 0)) {
            reachWeight = (f.carrier === p.id ? 1 : .6) * (1 - smooth01((near - .55) / .85));
            carrierW = Math.max(carrierW, reachWeight);
            reach = local.clone();
          }
          // a hit's jolt: the way he was knocked, into his own frame (eased in over a few hundredths)
          if (p.staggerDir && p.staggerK) {
            const q = toWorld({ x: p.pos.x + p.staggerDir.x / .6, y: p.pos.y + p.staggerDir.y / .3, h: 0 }), dw = new T.Vector3(q.x - w.x, 0, q.z - w.z);
            dw.normalize().applyQuaternion(a.figure.root.getWorldQuaternion(tmpQ).invert());
            const j = a.jolt ??= { x: 0, z: 0, k: 0 };
            j.x = dw.x; j.z = dw.z; j.k = Math.min(p.staggerK, j.k + dTau * 14);
          } else if (a.jolt) a.jolt.k = Math.max(0, a.jolt.k - dTau * 6);
          // the carrier with a checker on him: where the man is (shielding the puck from him), and how tight it is
          let threat: T.Vector3 | null = null, tight = 0;
          if (f.carrier === p.id && !p.goalie) {
            let best = 3.2;
            for (const o of shown) {
              if (o.side === p.side || o.goalie || o.box) continue;
              const ow = toWorld(o.pos), d = Math.hypot(ow.x - w.x, ow.z - w.z);
              if (d < best) { best = d; threat = a.figure.root.worldToLocal(new T.Vector3(ow.x, 0, ow.z)); }
            }
            if (threat && shot === undefined && !p.move) tight = 1 - smooth01((best - .9) / 1.0);
          }
          // going down with the puck near: the stick shot out one-handed at it
          let fallReach = 0;
          if (fall > 0 && !laid && pw.y < .3 && local.z > .3 && Math.hypot(local.x, local.z) < 2.4) {
            fallReach = smooth01(fall / .3) * (1 - smooth01((Math.hypot(local.x, local.z) - 1.7) / .7));
            if (fallReach > 0) reach = local.clone();
          }
          // a fight: the other man (the nearest of the other team in it), who wins, how far into it; the gear he has
          // taken off is on the ice (bare hands, no stick, the helmet gone)
          let fightOpt: (FightPose & { foe: T.Vector3 | null; righty: boolean }) | undefined;
          if (p.move === 'fight') {
            let foeId = a.fight?.foe;
            if (!foeId || !shown.some(o => o.id === foeId)) {
              let bd = 4;
              for (const o of shown) {
                if (o.side === p.side || o.move !== 'fight') continue;
                const ow = toWorld(o.pos), d = Math.hypot(ow.x - w.x, ow.z - w.z);
                if (d < bd) { bd = d; foeId = o.id; }
              }
            }
            if (foeId) {
              const win = !!p.fightWin;
              if (!a.fight || a.fight.foe !== foeId || a.fight.win !== win) a.fight = { foe: foeId, win, me: fightPlan(p.id, foeId, win), them: fightPlan(foeId, p.id, !win) };
              const fp = fightPose(a.fight.me, a.fight.them, (p.moveT ?? 0) * FIGHT_DUR, win);
              const foeA = actors.get(foeId), fo = shown.find(o => o.id === foeId);
              const face = foeA?.face ?? (fo ? (() => { const ow = toWorld(fo.pos); return new T.Vector3(ow.x, 1.5, ow.z); })() : null);
              fightOpt = { ...fp, foe: face ? a.figure.root.worldToLocal(face.clone()) : null, righty: a.fight.me.righty };
            }
          }
          const bareStick = gear.has(`${p.id}:stick`);
          a.figure.setBare({ gloves: [gear.has(`${p.id}:gloveL`), gear.has(`${p.id}:gloveR`)], helmet: gear.has(`${p.id}:helmet`) });
          poses.push({ fighter: fightOpt ? { a, fp: fightOpt } : undefined, figure: a.figure, args: [a.phase, amp * (1 - fall), shot, cheer, { noStick: bareStick || undefined, fight: fightOpt, bank, faceoff, faceoffTechnique: drawTechnique(players[p.id]?.hand === 'L' ? 'L' : 'R', f.dot?.y ?? 50, p.side), receive: liveReception(ai, p.id, tau), reach, reachWeight, jolt: a.jolt && a.jolt.k > .01 ? a.jolt : null, threat, tight, fallReach, kind: rel?.rel.kind, deke: p.deke, check: p.check, poke: p.poke, move: p.move, moveT: p.moveT, stagger: p.stagger, down: fall, pitch: laid ? pitch : undefined, pitchLift: laid ? a.group.position.y : undefined, fall: fall > 0 && !laid ? { ...ft.st, kind: fk, side: fs } : undefined, gait, style: a.style, pump, kneel, t: tau - (goal?.tau ?? 0), stance: p.stance, stanceT: p.stanceT, handle: p.handle, now: tau }], w: reachWeight, carrier: f.carrier === p.id, down: fall > 0 ? { a, fall, st: ft.st, dive: diving } : undefined });
        }
        let blade: { x: number; z: number; w: number } | null = null;
        for (const { figure, args, w, carrier, down, fighter } of poses) {
          const o = args[4]!;
          figure.skate(args[0], args[1], args[2], args[3], { ...o, reachWeight: w >= carrierW - 1e-6 ? w : w * .35 });
          // down: on the ice — whatever of him is lowest rests on it, nothing under it
          if (down) {
            const y = restOnIce(down.a.group, figure.iceGap(), down.fall, down.st, down.dive);
            if (down.a.fallTrack) down.a.fallTrack.y = y;
            down.a.group.updateMatrixWorld(true);
            figure.keepStickOnIce(); // (lowered after the stick was placed: not into the ice with him)
          }
          if (!intro && !outro && !down) for (const side of ['L', 'R'] as const) {
            tracks.sample(figure.root.uuid + side, figure.skateContactWorld(side, skateContact), tau);
          }
          if (carrier && w > 0) { figure.bladeWorld(local); blade = { x: local.x, z: local.z, w }; }
          if (fighter) shedGear(fighter.a, figure, fighter.fp, tau);
        }
        // The carried puck sits on the blade of the 3D stick (the stick cups the rink AI's puck; what is left of the
        // gap goes to the puck). A pass or a shot leaves from there and the offset fades out within a few frames.
        const off = blade && Math.hypot(blade.x - pw.x, blade.z - pw.z) < 1 ? { x: (blade.x - pw.x) * smooth01(blade.w * 1.4), z: (blade.z - pw.z) * smooth01(blade.w * 1.4) } : { x: 0, z: 0 };
        const kOff = blade ? 1 : 1 - Math.exp(-dTau * 14);
        puckOff.x += (off.x - puckOff.x) * kOff; puckOff.z += (off.z - puckOff.z) * kOff;
        if (Math.abs(puckOff.x) + Math.abs(puckOff.z) > 1e-4) {
          puck.position.x = pw.x + puckOff.x; puck.position.z = pw.z + puckOff.z;
          puckShadow.position.x = puck.position.x; puckShadow.position.z = puck.position.z;
        }
        firstFrame = false;
        // The entrance: everybody dressed skates out on his own route (the rink waits at its first frame)
        const it = intro ? (now - intro.t0) / 1000 : -1;
        const ip = intro ? introPoses(intro.plan, it) : null;
        if (intro && ip) {
          const plan = intro.plan;
          for (const s of plan.skaters) {
            const a = actors.get(s.id), p = ip.get(s.id);
            if (!a || !p) continue;
            a.group.visible = p.visible;
            if (!p.visible) { a.lx = NaN; continue; }
            const fresh = Number.isNaN(a.lx), moved = fresh ? 0 : Math.hypot(p.x - a.lx, p.z - a.lz);
            // long, easy strides: the stride phase from the distance skated (steps while he walks off the ice)
            const wk = p.walk ?? 0;
            const turn = fresh || realDt <= 0 ? 0 : angleDiff(a.heading, p.heading) / realDt;
            const cg = ceremonyGait(a, p, moved, turn, realDt); a.lx = p.x; a.lz = p.z;
            a.group.position.set(p.x, p.y, p.z); a.group.rotation.set(0, p.heading, 0); a.heading = p.heading;
            // over the boards onto his bench seat: the figure stands on the boards' line and climbs
            if (p.vault) a.group.position.set(p.vault.x, 0, p.vault.z);
            if (!a.figure) continue;
            a.group.updateMatrixWorld(true);
            if (p.vault) { a.figure.vault(p.vault.u, { lead: p.vault.lead, from: p.vault.from, to: p.vault.to }); continue; }
            if (p.sit) { a.figure.sit({ seat: BENCH.seatTop, look: p.look ?? 0 }); continue; }
            if (s.goalie && p.speed < .5) a.figure.goalie({ drop: 0, look: p.look ?? 0, lateral: (p.idle ?? 0) * .12 * Math.sin(it * .5 + (a.seed ?? 0) * 6) * (1 - (p.still ?? 0)) });
            else a.figure.skate(a.phase, cg.amp, undefined, p.wave, { bank: clamp(turn * p.speed * .03, -.3, .3) * (1 - wk), shake: p.shake, t: it, now: it, walk: wk, gait: cg.gait, style: cg.style, seed: cg.seed, idle: p.idle, look: p.look, tap: p.tap, still: p.still });
          }
          const crewNow = crewFor(ai).officials;
          introOfficials(plan, it, crewNow.map(c => ({ x: c.x, z: c.z }))).forEach((p, i) => {
            const o = officials[i];
            o.group.visible = p.visible; o.group.position.set(p.x, 0, p.z); o.group.rotation.set(0, p.heading, 0);
            const wk = p.walk ?? 0;
            const moved = Number.isNaN(o.lx) ? 0 : Math.hypot(p.x - o.lx, p.z - o.lz); o.lx = p.x; o.lz = p.z; o.ph += moved * (1 / 3.4 + (1 / WALK_CYCLE - 1 / 3.4) * wk) * Math.PI * 2;
            if (!o.figure) return;
            o.group.updateMatrixWorld(true);
            o.figure.officiate({ phase: o.ph, amp: clamp(p.speed / 6, 0, 1), gesture: p.gesture, t: it, look: 0, walk: wk });
          });
          // the coaches walk out of the tunnel after their players (a gentle bob for the steps)
          introCoaches(plan, it).forEach(c => {
            const g = arena.coaches.filter(x => x.side === c.side)[c.i];
            if (!g) return;
            g.group.visible = c.visible;
            // walking: the legs step, the arms swing (coachRig); standing at the bench he watches the entrance
            g.group.position.set(c.x, 0, c.z); g.group.rotation.set(0, c.speed > 0 ? c.heading + Math.PI / 2 : g.yaw, 0);
            g.group.updateMatrix();
            if (c.visible) g.rig.update({ t: now / 1000, dt: realDt, puck: { x: -c.x * Math.cos(g.group.rotation.y) + c.z * Math.sin(g.group.rotation.y), z: -c.x * Math.sin(g.group.rotation.y) - c.z * Math.cos(g.group.rotation.y) }, mood: 'play', moodT: 99, excite: 0, walk: { phase: it * 5.2 + c.i, w: c.speed > 0 ? 1 : 0 }, head: g.head });
          });
          puck.visible = puckShadow.visible = trail.visible = false; carrierRing.visible = ctrlRing.visible = ctrlArrow.visible = aimMark.visible = false;
          // the captions: the chapter, and whose close-up it is (with his season)
          const shot = introShotAt(plan, it), who = shot ? players[shot.id] : undefined;
          const team = shot ? (shot.side ? away : home) : null, line = shot ? seasonLine(who) : undefined;
          showUi({ mode: 'intro', title: introChapter(plan, it), name: who ? `${who.number ? `#${who.number} ` : ''}${who.name}` : undefined, sub: shot && team ? `${SHOT_LABEL[shot.kind]} · ${team.name}` : undefined, color: team?.primaryColor, lines: line ? [line] : undefined });
        } else if (outro) {
          poseOutro(outro, Math.min(outro.plan.t.length, (now - outro.t0) / 1000), realDt, now);
        } else {
          puck.visible = true; officials.forEach(o => { o.group.visible = true; });
          if (replaying) { carrierRing.visible = ctrlRing.visible = ctrlArrow.visible = aimMark.visible = false; }
        }
        if (!intro) {
          // the coaches behind the benches are alive: they follow the play, gesture, react to the goals and the whistles
          const tSec = now / 1000, dtC = Number.isNaN(coachT) ? 0 : clamp(tSec - coachT, 0, .2); coachT = tSec;
          if (f.stopped) { if (Number.isNaN(coachStop)) coachStop = tSec; } else coachStop = NaN;
          const excite = clamp((Math.abs(pw.x) - 14) / 12, 0, 1), tmo = ai.timeoutNow?.() ?? null;
          arena.coaches.forEach(c => {
            if (!c.group.visible) return;
            const yaw = c.group.rotation.y, dx = pw.x - c.group.position.x, dz = pw.z - c.group.position.z;
            const since = goal ? tau - goal.tau : 99;
            let mood: 'timeout' | 'goalFor' | 'goalAgainst' | 'stop' | 'play' = tmo ? 'timeout' : since >= 0 && since < 6 && goal ? (goal.side === c.side ? 'goalFor' : 'goalAgainst') : f.stopped ? 'stop' : 'play';
            let moodT = mood === 'stop' ? tSec - coachStop : since;
            // the final siren: the winners' bench jumps, the losers' sags
            if (outro) { const ot = (now - outro.t0) / 1000; mood = ot < 6 ? (c.side === outro.plan.spec.winner ? 'goalFor' : 'goalAgainst') : 'stop'; moodT = ot < 6 ? ot : ot - 6; }
            c.rig.update({ t: tSec, dt: dtC, puck: { x: dx * Math.cos(yaw) - dz * Math.sin(yaw), z: dx * Math.sin(yaw) + dz * Math.cos(yaw) }, mood, moodT, excite, head: c.head });
          });
        }
        const sh = intro && ip ? introShow(intro.plan, it, ip) : null;
        const ot = outro ? Math.min(outro.plan.t.length, (now - outro.t0) / 1000) : -1;
        const os = outro ? outroShow(outro.plan, ot) : null;
        const L = sh?.level ?? os?.level ?? 0;
        // a home goal: the arena lights flash and the lasers fire for a few seconds
        const party = !intro && goal && goal.side === 0 ? Math.max(0, Math.sin(Math.PI * clamp((tau - goal.tau) / 4.5, 0, 1))) : 0;
        if (intro || outro) { hemi.intensity = lit.hemi * (1 - .9 * L); sun.intensity = lit.sun * (1 - .88 * L); fill.intensity = lit.fill * (1 - .92 * L); scene.environmentIntensity = lit.env * (1 - .88 * L); }
        if (outro && os) outro.props.confetti(os.confetti, ot);
        show.update(now, { level: Math.max(L, party * .55), team: sh?.team ?? (outro ? outro.plan.spec.winner : 0), focus: sh?.focus ?? (outro ? { x: 0, z: 0 } : { x: goal ? goal.netX * .6 : 0, z: 0 }), burst: Math.max(sh?.burst ?? 0, os?.burst ?? 0, party), flashes: os?.flashes ?? 1, scale: renderer.domElement.height / (2 * Math.tan(T.MathUtils.degToRad(camera.fov) / 2)) });
        if (party > 0) dirty = true;
        // Camera: follows a smoothed point of play, slightly ahead of the puck, in real time (not rink time).
        const lead = { x: pw.x + clamp(pv.x * .25, -4, 4), z: pw.z };
        if (!focus.init) { focus.x = lead.x; focus.z = lead.z; focus.init = true; }
        else { const k = 1 - Math.exp(-realDt * 2.6); focus.x += (lead.x - focus.x) * k; focus.z += (lead.z - focus.z) * k; }
        camSpeed += (Math.min(pSpeed, 30) - camSpeed) * (1 - Math.exp(-realDt * 1.6));
        settled = Math.hypot(lead.x - focus.x, lead.z - focus.z) < .01 && Math.abs(Math.min(pSpeed, 30) - camSpeed) < .05;
        const pose = liveCameraPose(live.current.camera, focus, live.current.zoom, aspect(), { attack: ai.attack ?? (ai.flipped ? -1 : 1), speed: camSpeed });
        if (tv) {
          // the broadcast's own pictures: the scorer in close-up, the fist bumps, the referee's call, the replay's
          // angles (smoothed on the puck, cut between angles), the man skating to the box
          let c;
          const follow = (w: { x: number; z: number }, rate: number) => {
            if (!tvFocus.init) { tvFocus.x = w.x; tvFocus.z = w.z; tvFocus.init = true; }
            else { const k = 1 - Math.exp(-realDt * rate); tvFocus.x += (w.x - tvFocus.x) * k; tvFocus.z += (w.z - tvFocus.z) * k; }
            return tvFocus;
          };
          if (tv.phase === 'celebrate') {
            const sc = shown.find(p => p.id === tv!.spec.player) ?? shown.filter(p => goal && p.side === goal.side && !p.goalie).sort((p, q) => { const a = toWorld(p.pos), b = toWorld(q.pos); return Math.hypot(a.x - pw.x, a.z - pw.z) - Math.hypot(b.x - pw.x, b.z - pw.z); })[0];
            c = celebrateCamera((now - tv.t0) / 1000, follow(sc ? toWorld(sc.pos) : pw, 5));
          } else if (tv.phase === 'bump' && bumpNow && tv.bump) {
            const lead = bumpNow.get(tv.bump.ids[0])!;
            c = bumpCamera(follow({ x: Math.max(lead.x, tv.bump.x1 - 1), z: lead.z }, 3));
          } else if (tv.phase === 'call') {
            const r = crew[tv.ref ?? 0];
            c = announceCamera({ x: r.x, z: r.z, heading: r.heading }, (now - tv.t0) / 1000);
          } else if (tv.phase === 'box') {
            const a = tv.player ? actors.get(tv.player) : undefined;
            c = boxCamera(follow(a ? { x: a.group.position.x, z: a.group.position.z } : tv.box ?? pw, 3.5));
          } else {
            const angle = replayAngle(tv.spec, tau);
            if (angle !== lastAngle) { lastAngle = angle; tvFocus.init = false; }
            c = replayCamera(tv.spec, tau, follow(pw, 4.5));
          }
          pose.pos = c.pos; pose.look = c.look; pose.fov = c.fov;
          const who = tv.spec.player ? players[tv.spec.player] : undefined, side = tv.kind === 'goal' ? goal?.side ?? tv.side : tv.side;
          const team = side !== undefined ? (side ? away : home) : null;
          const named = who ? `${who.number ? `#${who.number} ` : ''}${who.name}` : undefined;
          if (tv.phase === 'celebrate') {
            // the scorer's numbers: this match and the season
            const id = tv.spec.player, n = id ? ai.plays.filter(p => p.kind === 'goal' && p.player === id && p.tau <= tv!.goalTau + 1e-6).length : 0;
            showUi({ mode: 'celebrate', title: 'ГОЛ!', name: named ?? tv.spec.text.replace(/^ГОЛ!\s*/, ''), sub: team?.name, color: team?.primaryColor, lines: goalLines(who, n) });
          } else if (tv.phase === 'bump') showUi({ mode: 'celebrate', title: 'ГОЛ!', name: named, sub: 'Поздравления со скамейкой', color: team?.primaryColor });
          else if (tv.phase === 'call') showUi({ mode: 'call', title: tv.ps ? 'Штрафной бросок' : 'Удаление', name: named ?? tv.caption?.name, sub: tv.caption?.reason, color: team?.primaryColor });
          else if (tv.phase === 'box') showUi({ mode: 'call', title: 'Штрафная скамья', name: named ?? tv.caption?.name, sub: tv.caption?.reason, color: team?.primaryColor });
          else showUi({ mode: 'replay', title: RE_LABEL[tv.spec.kind], name: tv.kind !== 'moment' ? named ?? (tv.kind === 'penalty' ? tv.caption?.name : undefined) : tv.spec.text, sub: tv.kind === 'penalty' ? tv.caption?.reason : undefined });
        } else if (foCam && !intro) {
          // the faceoff: down from high over the circle while they take their places, the match camera after the drop
          const fc = faceoffCamera(foCam.dot, (now - foCam.t0) / 1000 / FACEOFF_CAM.descend);
          if (Number.isNaN(foCam.playAt) && !f.stopped) foCam.playAt = now;
          const k = Number.isNaN(foCam.playAt) ? 0 : smooth01((now - foCam.playAt) / 1000 / FACEOFF_CAM.handover);
          const m = mixCam(fc, { pos: pose.pos, look: pose.look, fov: pose.fov }, k);
          pose.pos = m.pos; pose.look = m.look; pose.fov = m.fov;
          if (k >= 1 || now - foCam.t0 > 20000) foCam = null;
        }
        // a timeout: the camera goes down to the bench of the team that called it — the huddle round the coach
        const tmoCam = !intro && !outro && !replaying ? ai.timeoutNow?.() ?? null : null;
        if (tmoCam) {
          if (Number.isNaN(toCamAt)) toCamAt = now;
          const bx = BENCH.x[tmoCam.side], sec = (now - toCamAt) / 1000, drift = Math.sin(sec * .09) * 1.6;
          const bench = { pos: { x: bx + 3.4 + drift, y: 2.1, z: -RINK.width / 2 + 6.2 }, look: { x: bx + drift * .3, y: 1.25, z: -RINK.width / 2 - 1.6 }, fov: 40 };
          const m = mixCam({ pos: pose.pos, look: pose.look, fov: pose.fov }, bench, smooth01(sec / 1.6));
          pose.pos = m.pos; pose.look = m.look; pose.fov = m.fov; dirty = true;
        } else toCamAt = NaN;
        if (intro && sh) {
          // the entrance's own camera, handing over to the match camera as everybody skates to his place
          const ic = introCamera(intro.plan, it, ip!);
          pose.pos = ic.pos; pose.look = ic.look; pose.fov = ic.fov;
        }
        if (outro && outroPosesNow) {
          const oc = outroCamera(outro.plan, ot, outroPosesNow);
          pose.pos = oc.pos; pose.look = oc.look; pose.fov = oc.fov;
        }
        // waiting for the entrance to start: an empty arena (nobody pops up and vanishes again)
        if (introWanted && !introStarted) {
          actors.forEach(a => { a.group.visible = false; }); officials.forEach(o => { o.group.visible = false; });
          puck.visible = puckShadow.visible = trail.visible = false; carrierRing.visible = ctrlRing.visible = ctrlArrow.visible = aimMark.visible = false;
          arena.coaches.forEach(c => { c.group.visible = false; });
        }
        // the doors in the boards open for whoever walks or skates through them (and close behind him)
        {
          const users: { x: number; z: number }[] = [];
          if (intro && ip) { ip.forEach(p => { if (p.visible) users.push(p); }); officials.forEach(o => { if (o.group.visible) users.push(o.group.position); }); }
          if (outro && outroPosesNow) { outroPosesNow.forEach(p => { if (p.visible && p.y < .5) users.push(p); }); officials.forEach(o => { if (o.group.visible) users.push(o.group.position); }); }
          actors.forEach(a => { if ((a.off && !a.off.vault) || (a.enter && !a.enter.vault)) users.push(a.group.position); });
          if (f.stopped) for (const p of shown) users.push(toWorld(p.pos));
          for (const d of arena.doors) {
            const want = users.some(u => Math.abs(u.x - d.x) < 1.25 && Math.abs(u.z - d.z) < 1.7) ? 1 : 0;
            const v = d.open + clamp(want - d.open, -realDt * 2.2, realDt * 3.2);
            if (v !== d.open) { d.set(v); dirty = true; }
          }
        }
        camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
        camera.lookAt(pose.look.x, pose.look.y, pose.look.z);
        if (Math.abs(camera.fov - pose.fov) > .01) { camera.fov = pose.fov; camera.updateProjectionMatrix(); }
        camera.updateMatrixWorld(); arena.view(camera); arena.tick(now); arena.lights(1 - .88 * L);
        // the skinned figures are never culled by three: the seated ones out of the picture are skipped here
        frustum.setFromProjectionMatrix(projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        if (!(introWanted && !introStarted)) actors.forEach(a => { if (a.seat) { seatBall.center.set(a.group.position.x, .8, a.group.position.z); a.group.visible = frustum.intersectsSphere(seatBall); } });
        // Distance LOD for the on-ice figures (steady play only: the entrance/post-match show
        // and the broadcast replays keep the rigged figures, whatever the cost).
        if (!intro && !outro && !tv) {
          const cp = camera.position;
          actors.forEach(a => {
            if (!a.figure || a.seat) return;
            const far = cp.distanceTo(a.group.position) > FIGURE_LOD_DIST;
            if (far !== a.lod) { a.lod = far; a.figure.root.visible = !far; a.standIn.visible = far; }
          });
        }
        sun.position.set(pose.look.x + 8, 25, pose.look.z + 12); sun.target.position.set(pose.look.x, 0, pose.look.z); sun.target.updateMatrixWorld();
        camera.updateMatrixWorld();
        // the aim marker always faces the camera (seen from the side the net's plane would hide it)
        if (aimMark.visible) aimMark.quaternion.copy(camera.quaternion);
        tracks.flush();
        renderer.render(scene, camera);
        countRenderedFrame(renderer.domElement);
        if (!readyRef) { readyRef = true; setReady(true); if (figuresDone) tickerRef.current.wait = false; }
      };
      const resize = () => {
        if (!renderer) return;
        const w = Math.max(1, element.clientWidth), h = Math.max(1, element.clientHeight);
        renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true;
      };
      observer = new ResizeObserver(resize); observer.observe(element); resize();
      // The mouse on the ice (the played match aims with it): a screen point → rink percent, through the camera.
      const ray = new T.Raycaster(), ice = new T.Plane(new T.Vector3(0, 1, 0), 0), hit = new T.Vector3(), ndc = new T.Vector2();
      // … a cursor on a goal mouth (a little beyond the posts and the bar too) aims at that point of it, height included
      const mouthX = RINK.length / 2 - RINK.goalLine, mouth = [new T.Plane(new T.Vector3(1, 0, 0), -mouthX), new T.Plane(new T.Vector3(1, 0, 0), mouthX)], onMouth = new T.Vector3();
      const pick = (cx: number, cy: number): { x: number; y: number; h?: number } | null => {
        const r = canvas.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        const onIce = ray.ray.intersectPlane(ice, hit);
        const iceAt = onIce ? ray.ray.origin.distanceTo(hit) : Infinity;
        for (const m of mouth) {
          if (!ray.ray.intersectPlane(m, onMouth) || ray.ray.origin.distanceTo(onMouth) > iceAt + 1e-6) continue;
          if (Math.abs(onMouth.z) > RINK.goalWidth / 2 + .35 || onMouth.y < 0 || onMouth.y > RINK.goalHeight + .3) continue;
          return { x: clamp(onMouth.x / RINK.length * 100 + 50, 0, 100), y: clamp(onMouth.z / RINK.width * 100 + 50, 0, 100), h: onMouth.y };
        }
        if (!onIce) return null;
        return { x: clamp(hit.x / RINK.length * 100 + 50, 0, 100), y: clamp(hit.z / RINK.width * 100 + 50, 0, 100) };
      };
      const src = live.current.ai;
      src.screenPick = pick;
      unbind.push(() => { if (src.screenPick === pick) src.screenPick = null; });
      // Adaptive resolution (see adaptiveResolution.ts): step down while frames are really slow; a raised
      // level must prove it holds the refresh before it is kept — never below the screen's native pixels
      // on a desktop (a blurry picture there is worse than a dropped frame).
      let prevNow = 0;
      const tick = (now: number) => {
        if (stopped) return;
        const dt = now - prevNow; prevNow = now;
        try { update(now); } catch (e) { console.error(e); failRef.current(); return; }
        // Load phase: the entrance/post-match show, a broadcast replay, or the figures still
        // attaching are heavy phases — the governor steps down at once instead of waiting for
        // slow frames (which the load itself causes).
        const load = (intro || outro || tv || !figuresDone) ? 1 : 0;
        if (preset.adaptive) {
          governor.setLoad(load);
          const changed = governor.observe(dt, now);
          if (changed !== null && renderer) { renderer.setPixelRatio(changed); resize(); }
        }
        const fs = readFrameStats();
        if (renderer) recordLoadSample(buildLoadSample(renderer, now, fs.frames, fs.source, fs.is3d, dt, preset.adaptive ? governor.ratio() : renderer.getPixelRatio(), load));
        raf = requestAnimationFrame(tick);
      };
      // The arena's shaders compile in the background; the first frame waits for them (at most 3 s).
      let started = false;
      const start = () => { if (started || stopped) return; started = true; raf = requestAnimationFrame(tick); };
      compileScene(renderer, scene, camera, null, false).finally(start);
      const giveUp = setTimeout(start, 3000); unbind.push(() => clearTimeout(giveUp));
      // Zoom: mouse wheel and two-finger pinch.
      const setZoom = (z: number) => { live.current.zoom = clamp(z, ZOOM.min, ZOOM.max); };
      const wheel = (e: WheelEvent) => { e.preventDefault(); setZoom(live.current.zoom * Math.exp(clamp(e.deltaY, -200, 200) * .0015)); };
      let pinch = 0;
      const span2 = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      const touchStart = (e: TouchEvent) => { if (e.touches.length === 2) pinch = span2(e); };
      const touchMove = (e: TouchEvent) => { if (e.touches.length === 2 && pinch > 0) { e.preventDefault(); const d = span2(e); setZoom(live.current.zoom * pinch / d); pinch = d; } };
      const touchEnd = () => { pinch = 0; };
      canvas.addEventListener('wheel', wheel, { passive: false });
      canvas.addEventListener('touchstart', touchStart, { passive: true });
      canvas.addEventListener('touchmove', touchMove, { passive: false });
      canvas.addEventListener('touchend', touchEnd);
      unbind.push(() => { canvas.removeEventListener('wheel', wheel); canvas.removeEventListener('touchstart', touchStart); canvas.removeEventListener('touchmove', touchMove); canvas.removeEventListener('touchend', touchEnd); });
    } catch {
      dispose(); failRef.current();
      return;
    }
    };
    // Wait for the background preparation (fall back to a direct build if it drags on).
    Promise.race([prewarm.done, new Promise<void>(r => setTimeout(r, 2500))]).then(build);
    return () => { prewarm.cancel(); dispose(); };
  }, [matchKey, quality]);

  return <div className="absolute inset-0" data-live-3d={ready ? 'ready' : 'loading'}>
    <div ref={host} className="w-full h-full" />
    {!ready && <div className="absolute inset-0 flex items-center justify-center text-xs text-white/70 bg-[#081421]">Загрузка 3D…</div>}
    {/* the broadcast's captions: a lower third (the entrance's chapters and close-ups, the scorer), the replay bug */}
    {(introOn || outroOn || ui) && <div className="absolute inset-0 pointer-events-none z-20" data-live-intro={introOn || undefined} data-live-outro={outroOn || undefined} data-live-show={ui && ui.mode !== 'intro' ? ui.mode : undefined}>
      {ui?.mode === 'replay' && <div className="absolute top-2 right-2 flex items-center gap-1.5 rounded-sm bg-black/60 px-2 py-1 text-[11px] font-black uppercase tracking-[.18em] text-white backdrop-blur-sm">
        <i className="inline-block w-2 h-2 rounded-full bg-red-500 animate-pulse" />Повтор
      </div>}
      <div className="absolute inset-x-0 bottom-3 flex flex-col items-center gap-1.5 px-3">
        {ui && (ui.name || ui.mode !== 'intro') && <div className="flex items-stretch max-w-[92%] overflow-hidden rounded-sm shadow-lg" data-live-caption>
          <span className="px-2.5 py-1 text-xs sm:text-sm font-black uppercase tracking-wide text-white" style={{ background: ui.color ?? (ui.mode === 'replay' ? '#b91c1c' : '#0f2a44') }}>{ui.title}</span>
          {ui.name && <span className="px-2.5 py-1 bg-black/70 text-white text-xs sm:text-sm font-semibold truncate backdrop-blur-sm">{ui.name}{ui.sub && <span className="ml-2 text-white/60 font-normal text-[11px]">{ui.sub}</span>}</span>}
        </div>}
        {ui?.lines && ui.lines.length > 0 && <div className="flex flex-col items-center gap-0.5 max-w-[92%] rounded-sm bg-black/65 px-2.5 py-1 text-[11px] sm:text-xs text-white backdrop-blur-sm shadow-lg" data-live-stats>
          {ui.lines.map((l, i) => <span key={i} className={i ? 'text-white/80' : 'font-semibold'}>{l}</span>)}
        </div>}
        {introOn && !(ui && ui.name) && <span className="text-[11px] font-bold uppercase tracking-[.2em] text-white/90 drop-shadow">{ui?.title ?? 'Выход команд'}</span>}
        {outroOn
          ? <button type="button" onClick={() => { skipOutro.current = true; }} className="pointer-events-auto rounded-sm bg-black/55 hover:bg-black/75 text-white text-xs font-semibold px-3 py-1 backdrop-blur-sm" data-live-outro-skip data-pad-a><span aria-hidden className="hidden [.pad-nav_&]:inline-flex mr-1.5 w-4 h-4 rounded-full bg-[#3fae49] text-[10px] font-black items-center justify-center align-[-2px]" data-pad-glyph>A</span>К итогам матча ▸</button>
          : introOn
          ? <button type="button" onClick={() => { skipIntro.current = true; }} className="pointer-events-auto rounded-sm bg-black/55 hover:bg-black/75 text-white text-xs font-semibold px-3 py-1 backdrop-blur-sm" data-live-intro-skip data-pad-a><span aria-hidden className="hidden [.pad-nav_&]:inline-flex mr-1.5 w-4 h-4 rounded-full bg-[#3fae49] text-[10px] font-black items-center justify-center align-[-2px]" data-pad-glyph>A</span>Пропустить ▸</button>
          : ui && <button type="button" onClick={() => { skipShow.current = true; }} className="pointer-events-auto rounded-sm bg-black/55 hover:bg-black/75 text-white text-xs font-semibold px-3 py-1 backdrop-blur-sm" data-live-show-skip data-pad-a><span aria-hidden className="hidden [.pad-nav_&]:inline-flex mr-1.5 w-4 h-4 rounded-full bg-[#3fae49] text-[10px] font-black items-center justify-center align-[-2px]" data-pad-glyph>A</span>Пропустить ▸</button>}
      </div>
    </div>}
  </div>;
}
