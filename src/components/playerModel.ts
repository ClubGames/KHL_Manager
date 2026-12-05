import { attachJerseyPrint, bakeJerseyCoordinates } from './jerseyPrint';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
// Base body: "Ultimate Modular Men" by Quaternius (CC0 1.0, https://quaternius.com) — hair removed,
// materials renamed (Jersey/Pants/Skate) and meshopt-compressed to ~150 KB. Inlined by the single-file build.
import modelUrl from '../assets/hockey-player.glb?url';
import { buildHair, buildHelmet, kitUp } from './playerGear';
import type { FightPose } from './fightMotion';
import type { ReleaseKind } from './replayMotion';
import type { LiveMove, LiveStance } from '../game/rinkPlayback';
import type { FallKind, FallState } from './fallMotion';
import { NO_GAIT, type Gait, type SkateStyle } from './skateGait';
import { BLADE, bakeColors, bladeGeometry, invalidateShaftCentroid, shaftGeometry, stickLook } from './stickModel';
import { armBend, segmentGap } from './limbClearance';
import { ArmMotion } from './armMotion';
import { solveGripContact, type GripContactFrame, type GripArm } from './gripContact';
import { buildSkaterGlove, gripPalmRoll, type SkaterGlove } from './gloveModel';
import { GRIP_LIMITS as GRIP, STICK_GRIPS, sampleStickGrip, pressureProtection, type StickGripProfile } from './stickGrip';
import { mergeGeometriesNormalized, mergeMeshes } from './meshMerge';

/**
 * Rigged 3D hockey players for the goal replay. One skinned template is loaded once and cloned per
 * player; the kit is painted in club colours by a tiny shader patch (stripes, yoke, sock hoops computed
 * from rest-pose coordinates, so no textures need to ship), equipment (helmet, gloves, skates, stick,
 * goalie pads) is simple geometry glued to the bones, and every pose is solved procedurally with
 * two-bone IK so skates stay on the ice and both hands stay on the stick.
 *
 * Character space (PlayerFigure.root): +y up, +z forward (the way the player faces), +x = player's left.
 */

export type Kit = {
  jersey: string; trim: string; trim2: string; pants: string; socks: string; sockTrim: string;
  helmet: string; glove: string; number: string; numberFill: string; numberStroke: string; name?: string;
  goalie?: boolean; pads?: string; crest?: T.Material;
  /** Skaters: the stick hand (L — blade on the left). Goalies: the catching hand (L — glove on the left). Default L. */
  hand?: 'L' | 'R';
  /** an on-ice official instead of a player: black-and-white stripes, no stick; referees wear orange armbands */
  official?: 'ref' | 'line';
  /** a skater's hair colour (seen with the helmet off — a fight) */
  hair?: string;
};

/** What an official's arms do (see officialCrew): the IIHF signals, the faceoff drop, a point. */
export type OfficialPose = {
  phase: number; amp: number;
  gesture: 'none' | 'armUp' | 'point' | 'goal' | 'trip' | 'hook' | 'hold' | 'slash' | 'interference' | 'boarding' | 'charging' | 'highstick' | 'fist' | 'icing' | 'washout' | 'ready' | 'drop' | 'shake' | 'elbow' | 'head' | 'behind' | 'knee' | 'delay' | 'separate';
  /** seconds into the gesture */ t: number;
  /** a pointing arm's target in character space */ aim?: T.Vector3 | null;
  /** head turn toward the play (rad, + to his left) */ look?: number;
  /** at a faceoff ('ready'): the windup before the throw 0…1 — the hand with the puck comes up */ windup?: number;
  /** walking on the skates off the ice (out of the officials' corridor) 0…1; `phase` then counts steps (matchIntro's WALK_CYCLE) */ walk?: number;
};

/** The body over a walking stride: lowest as the weight lands on a foot, up over the standing leg. */
const walkCrouch = (phase: number) => .05 + .018 * Math.cos(phase * 2);
/**
 * One foot of a walk on skates (character space, side +1 left / -1 right): forward and back under the hip, lifted
 * clear of the floor as it swings through (the blade must not drag), set down flat — not the skating push out sideways.
 */
function walkFoot(ph: number, side: number): { foot: T.Vector3; yaw: number } {
  const swing = Math.max(0, Math.cos(ph));
  return { foot: vec(.13 * side, .023 + LIFT * .2 + .14 * Math.pow(swing, 1.5), .02 + .3 * Math.sin(ph)), yaw: side * .07 };
}

/** Goalie pose. Points are in character space (+x the goalie's left, +z out of the net). */
export type GoaliePose = {
  /** 0 stance … 1 butterfly */
  drop: number;
  /** sideways movement −1..1 (+ toward his left): shuffle, T-push when fast */
  lateral?: number;
  /** where the puck reaches him, and how far into the save he is (0..1) */
  save?: T.Vector3 | null; saveWeight?: number;
  /** poke check at a puck in front of him */
  poke?: T.Vector3 | null; pokeWeight?: number;
  /** head and shoulders follow the puck beyond his body angle (rad, + to his left) */
  look?: number;
  /** the frozen puck, 0..1 into it: caught in the glove (held up at the chest), covered on the ice under him (the
   *  glove reaching out to it first, `reach`), pressed to his chest sitting back on his heels, lying on it */
  hold?: 'glove' | 'cover' | 'clutch' | 'lie' | null; holdW?: number;
  /** where the puck was when he went to cover it (character space): the glove reaches out there, then pulls it in */
  reach?: T.Vector3 | null;
  /** laid out forward 0..1 — the jump out at a loose puck, down on the ice after it (the caller pitches the body
   *  forward onto the ice): legs straight back, the glove and the stick reaching out ahead */
  dive?: number;
  /** the caller's forward pitch of the whole body (rad): what is ahead on the ice is placed for it */
  pitch?: number;
};

type Rest = { pos: T.Vector3; quat: T.Quaternion };
type Template = { scene: T.Object3D; rest: Map<string, Rest> };

let pending: Promise<Template> | null = null;

/** Loads (once) and prepares the shared skinned template. Rejects if WebGL/GLB decoding fails. */
export function loadPlayerTemplate(): Promise<Template> {
  if (!pending) {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    pending = loader.loadAsync(modelUrl).then(gltf => prepare(gltf.scene));
    pending.catch(() => { pending = null; });
  }
  return pending;
}

function prepare(scene: T.Object3D): Template {
  kitUp(scene); // shoulder pads, pants, shin guards: the slim base body in full hockey kit
  scene.updateMatrixWorld(true);
  const rest = new Map<string, Rest>();
  scene.traverse(o => {
    if ((o as T.Bone).isBone) {
      const pos = new T.Vector3(), quat = new T.Quaternion(), scale = new T.Vector3();
      o.matrixWorld.decompose(pos, quat, scale);
      rest.set(o.name, { pos, quat });
    }
  });
  scene.traverse(o => { if ((o as T.SkinnedMesh).isSkinnedMesh && /Body_1/.test(o.name)) bakeJerseyCoordinates(o as T.SkinnedMesh); });
  return { scene, rest };
}

/** Kit shader: base colour + bands defined in rest-pose space. kind 0 jersey, 1 socks, 2 pants, 3 referee's
 *  shirt (stripes, orange armbands), 4 linesman's shirt (stripes). */
function kitMaterial(kind: 0 | 1 | 2 | 3 | 4, base: string, trim: string, trim2: string) {
  const material = new T.MeshStandardMaterial({ color: base, roughness: kind === 2 ? .8 : .86 });
  const uniforms = { uTrim: { value: new T.Color(trim) }, uTrim2: { value: new T.Color(trim2) }, uKind: { value: kind } };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      // COLOR_0 carries rest-pose |x| and y/2 (baked offline), declared by hand: USE_COLOR stays off.
      .replace('#include <common>', '#include <common>\nattribute vec3 color;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = vec3(color.r, color.g * 2., 0.);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nuniform vec3 uTrim;\nuniform vec3 uTrim2;\nuniform float uKind;\nfloat band(float v, float a, float b) { return step(a, v) * step(v, b); }')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float ax = abs(vRest.x), y = vRest.y;
        if (uKind > 2.5) {
          // officials: 5 cm black stripes down the shirt, a black collar; the referee's orange armbands
          float st = step(.5, fract(ax * 9.0 + .25)) * step(ax, .3) + step(.5, fract(y * 9.0)) * step(.3, ax);
          diffuseColor.rgb = mix(diffuseColor.rgb, uTrim, clamp(st + step(1.46, y) * step(ax, .29) * step(.03, ax), 0., 1.));
          if (uKind < 3.5) diffuseColor.rgb = mix(diffuseColor.rgb, uTrim2, band(ax, .3, .36));
        } else if (uKind < .5) {
          float t1 = band(y, 1.065, 1.115) * step(ax, .3) + band(ax, .435, .48) + step(1.475, y) * step(ax, .29) * step(.04, ax);
          float t2 = band(y, 1.13, 1.15) * step(ax, .3) + band(ax, .495, .512);
          diffuseColor.rgb = mix(mix(diffuseColor.rgb, uTrim, clamp(t1, 0., 1.)), uTrim2, clamp(t2, 0., 1.));
        } else if (uKind < 1.5) {
          diffuseColor.rgb = mix(mix(diffuseColor.rgb, uTrim, band(y, .34, .40)), uTrim2, band(y, .42, .445));
        } else {
          diffuseColor.rgb = mix(diffuseColor.rgb, uTrim, band(y, .645, .675) + band(ax, .175, .2) * step(.7, y));
        }
        // Subtle rest-space panels and knit, stable under skinning. Derivative
        // filtering fades subpixel threads instead of sparkling at TV distance.
        if (uKind < 2.5) {
          float detail = 1.0 - smoothstep(.35, 1.1, max(fwidth(ax), fwidth(y)) * 260.0);
          float knit = sin(ax * 1650.0) * sin(y * 1400.0);
          diffuseColor.rgb *= 1.0 + knit * .026 * detail;
          float folds = sin(y * 95.0 + sin(ax * 24.0) * 2.0) * sin(ax * 38.0 + y * 19.0);
          diffuseColor.rgb *= .98 + .02 * folds;
          if (uKind < .5) {
            float sidePanel = smoothstep(.20, .26, ax) * (1.0 - step(.3, ax)) * band(y, 1.16, 1.42);
            diffuseColor.rgb *= 1.0 - .08 * sidePanel;
            float seam = 1.0 - smoothstep(.001, .003, abs(ax - .224));
            diffuseColor.rgb *= 1.0 - .06 * seam * band(y, 1.16, 1.42);
          }
        }`);
  };
  material.customProgramCacheKey = () => 'khl-kit-2';
  return material;
}

const _a = new T.Vector3(), _b = new T.Vector3(), _c = new T.Vector3(), _d = new T.Vector3(), _e = new T.Vector3();
const _kv1 = new T.Vector3(), _kv2 = new T.Vector3();
const _up = new T.Vector3();
const _q = new T.Quaternion(), _wq = new T.Quaternion(), _pq = new T.Quaternion(), _bq = new T.Quaternion();
const Y = new T.Vector3(0, 1, 0), X = new T.Vector3(1, 0, 0), Z = new T.Vector3(0, 0, 1);
const _t1 = new T.Quaternion(), _t2 = new T.Quaternion(), _q2 = new T.Quaternion();
const _dp = new T.Vector3(), _ds = new T.Vector3();
/** World quaternion from an already-walked matrixWorld — no ancestor re-walk
 *  (pose code keeps every bone's matrix fresh; see PlayerFigure.syncRoot). */
function wq(o: T.Object3D, out: T.Quaternion) { o.matrixWorld.decompose(_dp, out, _ds); return out; }
/** Transient quaternion math inside one pose step: every result is consumed
 *  before the next use (aim/aimTwist/solveLimb use their own scratches). */
const _qa = new T.Quaternion(), _qb = new T.Quaternion();
const LIFT = .06; // skate blade height: the rig stands on its blades
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** The steepest a skater's stick is held in both hands with the blade on the ice (the sine of its rise: ~51°) — and how
 *  much steeper with the blade right by his skates, the bottom hand off it otherwise (up to ~73°, the knob kept low). */
const STICK_FIT_RISE = .78, STICK_CLOSE_RISE = .2;
/** Carry: drop the lower-hand shoulder AND rotate it forward along the shaft.
 * A negative twist retracted that shoulder: IK compensated by standing the stick
 * upright and choking both gloves together instead of using a hockey end grip. */
const CARRY_BEND = .22, CARRY_TWIST = .4;
/** With the puck out in front, the torso leans over the working hands: the shoulder girdle
 * swings toward the blade so both arms keep the end grip (top glove on the knob, the profile
 * gap) instead of stretching flat and choking the gloves together down the shaft. */
const CARRY_FWD = .14;
/** The same carry carries the body over the skates toward the puck (the feet stay planted —
 * their targets are root-frame) so the arms reach the forward blade without stretching flat. */
const CARRY_BODY = .03;
// Geometric search seed, not the authored inter-palm distance. Changing this
// with a profile also changes the shaft's reach iterations during releases.
const STICK_SEARCH_GAP = .30;
/** From the wrist to the middle of the fist round the shaft (m). */
const FIST = .07;
/** how long a glove takes to turn round on the shaft to grip it the other way along (s) */
const WRAP_TURN = .15;
/** how far (m) the shoulder comes out after a hand just out of the arm's reach */
const SHOULDER_REACH = .06;
/** the bottom hand's grip: up to this much `lowFree` it is only loosened — the glove still on the shaft, the fingers
 *  opening — past it the hand comes off towards his side */
const GRIP_LOOSE = .35;
const GRIP_FREE_EASE = .08;
/** The steepest a skater's stick stands with its blade on the ice (the sine of the shaft's rise): the knob about waist high. */
const STICK_MAX_RISE = .7;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const vec = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
const mixV = (a: T.Vector3, b: T.Vector3, t: number) => a.clone().lerp(b, t);
/** A smooth curve through keys [u, value] (a cubic Hermite with Catmull-Rom tangents, flat at both ends). */
const keyed = (u: number, k: [number, number][]) => {
  if (u <= k[0][0]) return k[0][1];
  const n = k.length;
  if (u >= k[n - 1][0]) return k[n - 1][1];
  let i = 0; while (u > k[i + 1][0]) i++;
  const [t0, v0] = k[i], [t1, v1] = k[i + 1], h = t1 - t0;
  const m0 = i > 0 ? (v1 - k[i - 1][1]) / (t1 - k[i - 1][0]) : 0, m1 = i + 2 < n ? (k[i + 2][1] - v0) / (k[i + 2][0] - t0) : 0;
  const s = (u - t0) / h, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * h * m0 + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * h * m1;
};

/** Rotate a bone so the direction to its child points at `target` (minimal rotation, world space). */
function aim(bone: T.Object3D, child: T.Object3D, target: T.Vector3) {
  const b = _a.setFromMatrixPosition(bone.matrixWorld), c = _b.setFromMatrixPosition(child.matrixWorld);
  const from = c.sub(b).normalize(), to = _c.copy(target).sub(b);
  if (to.lengthSq() < 1e-8) return;
  _q.setFromUnitVectors(from, to.normalize());
  wq(bone, _wq).premultiply(_q);
  wq(bone.parent!, _pq).invert();
  bone.quaternion.copy(_pq.multiply(_wq));
  bone.updateMatrixWorld(true);
}

const _m0 = new T.Matrix4(), _m1 = new T.Matrix4(), _f = new T.Vector3(), _g = new T.Vector3(), _h = new T.Vector3();
/**
 * Like `aim`, but with the twist about the bone held: the bone's own `bendLocal` axis (the way the next joint
 * folds, in the bone's frame) is turned onto `bend`. A minimal rotation leaves the twist to chance — an arm
 * swung from the T-pose across the chest to the stick came out rolled over, the shoulder pad wrung (the top hand).
 */
function aimTwist(bone: T.Object3D, child: T.Object3D, target: T.Vector3, bend: T.Vector3, bendLocal: T.Vector3) {
  const b = _a.setFromMatrixPosition(bone.matrixWorld), c = _b.setFromMatrixPosition(child.matrixWorld);
  const d0 = c.sub(b).normalize(), d1 = _c.copy(target).sub(b);
  if (d1.lengthSq() < 1e-8) return;
  d1.normalize();
  wq(bone, _wq);
  const b0 = _f.copy(bendLocal).applyQuaternion(_wq); b0.addScaledVector(d0, -b0.dot(d0));
  const b1 = _g.copy(bend); b1.addScaledVector(d1, -b1.dot(d1));
  if (b0.lengthSq() < 1e-6 || b1.lengthSq() < 1e-6) { aim(bone, child, target); return; }
  b0.normalize(); b1.normalize();
  _m0.makeBasis(d0, b0, _h.crossVectors(d0, b0));
  _m1.makeBasis(d1, b1, _e.crossVectors(d1, b1));
  _q.setFromRotationMatrix(_m1.multiply(_m0.transpose()));
  _wq.premultiply(_q);
  wq(bone.parent!, _pq).invert();
  bone.quaternion.copy(_pq.multiply(_wq));
  bone.updateMatrixWorld(true);
}

/** Analytic two-bone IK (shoulder-elbow-wrist, hip-knee-ankle) with a pole direction for the middle joint.
 *  `bendLocal`: the upper bone's fold axis in its own frame — its twist is then solved too (the arms). */
function solveLimb(upper: T.Object3D, lower: T.Object3D, end: T.Object3D, target: T.Vector3, pole: T.Vector3, joint?: T.Vector3, jointWeight = 0, bendLocal?: T.Vector3) {
  const s = new T.Vector3().setFromMatrixPosition(upper.matrixWorld);
  const m = new T.Vector3().setFromMatrixPosition(lower.matrixWorld);
  const e = new T.Vector3().setFromMatrixPosition(end.matrixWorld);
  const a = s.distanceTo(m), b = m.distanceTo(e);
  // (no further folded than about 150° at the middle joint: a hand pulled in onto the shoulder stops short of it)
  const dir = _d.copy(target).sub(s); const dist = Math.max(Math.abs(a - b) + .26 * Math.min(a, b) * 2, .01, Math.min(dir.length(), (a + b) * .999)); dir.normalize();
  const cosA = Math.max(-1, Math.min(1, (a * a + dist * dist - b * b) / (2 * a * dist))), sinA = Math.sqrt(1 - cosA * cosA);
  const n = _e.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (n.lengthSq() < 1e-6) n.set(0, 0, 1); n.normalize();
  const elbow = s.clone().addScaledVector(dir, a * cosA).addScaledVector(n, a * sinA);
  const reach = s.clone().addScaledVector(dir, dist);
  if (joint && jointWeight > 0) elbow.lerp(joint, jointWeight);
  if (bendLocal) {
    // the way the forearm folds off the upper arm (for a straight arm: away from the pole)
    const fold = reach.clone().sub(elbow), up = elbow.clone().sub(s).normalize();
    fold.addScaledVector(up, -fold.dot(up));
    if (fold.lengthSq() < 1e-5) fold.copy(n).negate();
    aimTwist(upper, lower, elbow, fold, bendLocal);
  } else aim(upper, lower, elbow);
  aim(lower, end, reach);
}

/**
 * Who gets a hand when several things want it (lower = stronger): resolveArms blends the requests over the hand's grip
 * from the weakest to the strongest, so a stronger one fading in takes the hand from wherever the weaker one had it.
 * (A fight, fightArms, comes after all of them; a shot or a pass is the grip itself, the hands on the stick.)
 */
export const ARM_PRIO = { fall: 2, contact: 3, gesture: 5, skating: 6 } as const;

export class PlayerFigure {
  readonly root = new T.Group();
  private rig: T.Object3D;
  private bones: Record<string, T.Bone> = {};
  private restLocal = new Map<T.Bone, T.Quaternion>();
  private restRig: Map<string, Rest>;
  /** the upper arms' fold axis in their own bone frames: the T-pose elbow folds the forearm forward (+z) */
  private fold: Record<'L' | 'R', T.Vector3> = { L: new T.Vector3(), R: new T.Vector3() };
  private shaft: T.Mesh; private blade: T.Mesh; private paddle?: T.Mesh;
  /** the shaft's flex this frame (m at its middle) and the bow its geometry has now; its straight vertices */
  private flex = 0; private bent = 0; private shaftRest?: Float32Array;
  private stickLength: number;
  /** the modelled skater's stick (stickModel.ts): the blade stood upright on the ice, its face square to the shaft's lie */
  private stickModel = false;
  /** the scene's clock for this frame's stick fit (skate's `now`), and the last fit (easeFit) */
  private fitClock: number | undefined;
  private lastFit: { at: number; dir: T.Vector3; vel: T.Vector3; top: number; low: number; lowFree: number; heel?: T.Vector3 } | null = null;
  /** this frame's blade heel (fitStick → easeFit: kept with the fit, the next frame's warm start keeps the knob where it was) */
  private fitHeel: T.Vector3 | null = null;
  /** the nearest checker eased over time (easeThreat): character space, and how much there is one (0…1) */
  private thrSm: { at: number; v: T.Vector3; k: number } | null = null;
  /** how quickly the fit follows (s): slower carrying it and skating, quick in a move, quickest in a shot (the stick
   *  whips through: three hundredths behind it left the bottom glove off the shaft through a backhand's follow-through) */
  private fitEase = .09;
  /** a stick stood up steeper when the blade is in by his skates (fitStick): how much, and the knob kept this far under his neck */
  private fitClose = 0;
  private fitKnob = .08;
  /** the bottom hand's natural place below the top one (fitStick): wider in a shot's load, the glove slid down the shaft */
  private fitGap = STICK_GRIPS.carry.gap;
  /** how much of the faceoff draw owns this frame (fitStick: its own shaft placement, blade pinned to the ice) */
  private faceoffW = 0;
  private gripProfile: StickGripProfile = STICK_GRIPS.carry;
  /** which way the knob went round his middle last time (fitStick: 1 / −1, 0 none) */
  private knobSide = 0;
  /** which way along the shaft each glove's grip runs (wrap), kept from frame to frame */
  private wrapSign: Record<'L' | 'R', number> = { L: 0, R: 0 };
  /** the glove turning round to grip the other way along the shaft (wrap): since when (the scene's clock) — a turn
   *  of ~0.15 s, not half a turn in one frame — and the clock this frame (skate's `now`) */
  /** the bottom hand's off-the-stick weight last frame (eased in time) */
  private freeSm: { at: number; v: number } | null = null;
  private wrapTurn: Record<'L' | 'R', number | null> = { L: null, R: null };
  private handClock: number | undefined;
  /** the forearm's roll last frame, each hand and each of holdOn's two passes ('L0', 'R1', …) */
  private wrapRoll: Record<string, number> = {};
  /** the wrap cue actually applied this frame, eased toward the profile's bias so a
   * newly authored grip turns the hands over at the turn's pace instead of landing
   * all at once (a full-turn cue in one frame spikes the contact solve's wrist error
   * and the fit answers by swinging the stick to suit the hands). */
  private wrapBiasAt: Record<'L' | 'R', { t: number; v: number }> = { L: { t: 0, v: 0 }, R: { t: 0, v: 0 } };
  /** an arm's reach (shoulder to wrist, straight) */
  private armLen = .56;
  /** Upright stick work only: falls, goalies and fights have their own contact constraints. */
  private armClearance = false;
  private armMotion = new ArmMotion();
  private plantedDraw: { since: number; at: number; technique: string } | null = null;
  /** The shoulders have their own clock: arm target generation happens later.
   * Filtering only the wrists still left a one-frame torso snap on possession. */
  private carryMotion = new ArmMotion();
  private presentedGrip: GripContactFrame | null = null;
  private gripRegrip = false;
  private presentedElbow: Partial<Record<'L' | 'R', T.Vector3>> = {};
  /** this frame's requests for the hands off the stick (want → resolveArms) */
  private armReq: { sd: 'L' | 'R'; prio: number; at: T.Vector3; pole: T.Vector3; w: number }[] = [];
  /** each hand's eased offset from its grip (character space) while something has it off the stick, and when */
  private armSm: Record<'L' | 'R', { at: number; off: T.Vector3; pole: T.Vector3 } | null> = { L: null, R: null };
  /** the way each elbow bent last time (character space, square to the shoulder–hand line): kept where the pole
   *  says nothing (it runs along that line) instead of a fixed fallback the elbow jumped to */
  private elbowN: Record<'L' | 'R', T.Vector3 | null> = { L: null, R: null };
  /** a skater's gloves (each on its hand), his helmet and the hair under it (shown with the helmet off) */
  private skateSteel: Partial<Record<'L' | 'R', T.Mesh>> = {};
  private gloveGrp: Partial<Record<'L' | 'R', T.Group>> = {};
  private gloveModel: Partial<Record<'L' | 'R', SkaterGlove>> = {};
  private gloveMotion = new ArmMotion();
  private handRelease = { L: 0, R: 0 };
  /** the merged rig index with its Body_2 section swapped per glove state (skaters only) */
  private handSkin: { mesh: T.SkinnedMesh; start: number; count: number; variants: (Uint16Array | Uint32Array)[]; base: Uint16Array | Uint32Array }[] = [];
  /** Final geometry diagnostics: a missed intended grip is NOT an intentional release. */
  readonly gripContacts: Partial<Record<'L' | 'R', { distance: number; state: 'held' | 'sliding' | 'recovering' | 'missed' | 'free' }>> = {};
  private helmet: T.Object3D; private hair: T.Object3D | null = null;
  /** what he has taken off (a fight): bare hands — the fists made with the fingers — and the helmet gone */
  private bareNow = { L: false, R: false, helmet: false };
  private owned: { geometries: T.BufferGeometry[]; materials: T.Material[]; textures: T.Texture[] } = { geometries: [], materials: [], textures: [] };

  /** +1: the rig's natural side (skater: blade on the right, a right shot; goalie: glove on the left). −1: mirrored. */
  private hand: 1 | -1;

  constructor(template: Template, private kit: Kit) {
    this.hand = kit.goalie ? (kit.hand === 'R' ? -1 : 1) : (kit.hand === 'L' ? -1 : 1);
    this.restRig = template.rest;
    this.rig = cloneSkinned(template.scene);
    this.root.add(this.rig);
    this.rig.position.y = LIFT;
    const own = <M extends T.Material>(m: M) => { this.owned.materials.push(m); return m; };
    const std = (color: string, extra: T.MeshStandardMaterialParameters = {}) => own(new T.MeshStandardMaterial({ color, roughness: .6, ...extra }));
    const jersey = own(kitMaterial(kit.official === 'ref' ? 3 : kit.official ? 4 : 0, kit.jersey, kit.trim, kit.trim2));
    const socks = own(kitMaterial(1, kit.socks, kit.sockTrim, kit.trim2));
    const pants = own(kitMaterial(2, kit.pants, kit.trim, kit.trim2));
    const boot = std('#16191f', { roughness: .45 });
    this.rig.traverse(o => {
      const bone = o as T.Bone;
      if (bone.isBone) { this.bones[bone.name] = bone; this.restLocal.set(bone, bone.quaternion.clone()); }
      const mesh = o as T.SkinnedMesh;
      if (mesh.isSkinnedMesh) {
        mesh.castShadow = !/Head_[23]/.test(mesh.name); mesh.frustumCulled = false;
        if (/Body_1/.test(mesh.name)) mesh.material = jersey;
        else if (/Legs_1/.test(mesh.name)) mesh.material = socks;
        else if (/Legs_2/.test(mesh.name)) mesh.material = pants;
        else if (/Feet/.test(mesh.name)) mesh.material = boot;
      }
    });
    // The skinned rig draws as FOUR meshes (one per GLB parent group) instead of nine: the meshes
    // inside each parent group share the same parent transform and an identity local matrix, so
    // their geometries merge exactly (one material group each) with no bake — the skinning output
    // is identical (the shared bones drive it), at half the draw calls and shadow casters.
    this.rig.updateMatrixWorld(true);
    const rigMeshes: T.SkinnedMesh[] = [];
    this.rig.traverse(o => { if ((o as T.SkinnedMesh).isSkinnedMesh) rigMeshes.push(o as T.SkinnedMesh); });
    const byParent = new Map<T.Object3D, T.SkinnedMesh[]>();
    for (const m of rigMeshes) {
      const p = m.parent!;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p)!.push(m);
    }
    for (const [parent, group] of byParent) {
      const merged = mergeGeometriesNormalized(group.map(m => m.geometry.clone()));
      this.owned.geometries.push(merged);
      const sm = new T.SkinnedMesh(merged, group.map(m => m.material as T.Material));
      sm.skeleton = group[0].skeleton!;
      sm.bindMatrix.copy(group[0].bindMatrix); sm.bindMatrixInverse.copy(group[0].bindMatrixInverse);
      sm.castShadow = true; sm.frustumCulled = false; sm.name = 'Rig';
      parent.add(sm);
      group.forEach(m => m.parent?.remove(m));
      // the hand-skin hiding (skaters): the merged Body mesh's Body_2 section swaps between the
      // four glove states (see coverHandSkin / setBare)
      if (!kit.goalie && !kit.official) {
        const body2 = group.find(m => /Body_2/.test(m.name));
        if (body2) {
          const body1 = group.find(m => /Body_1/.test(m.name));
          const vbase = body1 ? body1.geometry.getAttribute('position').count : 0;
          const skin = this.coverHandSkin(sm, body2, vbase);
          if (skin) this.handSkin.push(skin);
        }
      }
    }
    for (const sd of ['L', 'R'] as const) {
      const r = this.restRig.get('UpperArm' + sd);
      if (r) this.fold[sd].copy(Z).applyQuaternion(r.quat.clone().invert());
    }
    // Gloved fists: the base model's open hands are shrunk inside the gloves.
    this.bones.HandL.scale.setScalar(.6); this.bones.HandR.scale.setScalar(.6);
    this.rig.updateMatrixWorld(true);
    { const p = (n: string) => this.bones[n].getWorldPosition(new T.Vector3()); this.armLen = p('UpperArmL').distanceTo(p('LowerArmL')) + p('LowerArmL').distanceTo(p('HandL')); }
    const glove = std(kit.glove), steel = std('#c9d6de', { metalness: .7, roughness: .3 });
    const trim = std(kit.trim), black = std('#111418', { roughness: .5 });
    const geo = <G extends T.BufferGeometry>(g: G) => { this.owned.geometries.push(g); return g; };
    // Props glued to a bone: a holder cancels the bone's rest rotation & scale, so offsets are in character space.
    const holder = (name: string) => {
      const bone = this.bones[name], r = this.restRig.get(name)!;
      const h = new T.Group(); h.quaternion.copy(r.quat).invert();
      const s = new T.Vector3(); bone.matrixWorld.decompose(new T.Vector3(), new T.Quaternion(), s);
      h.scale.set(1 / s.x, 1 / s.y, 1 / s.z); bone.add(h); return h;
    };
    const part = (parent: T.Object3D, g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) => {
      const mesh = new T.Mesh(geo(g), m); mesh.position.set(x, y, z); parent.add(mesh); return mesh; // props skip the shadow pass (draw calls on phones)
    };
    const headH = holder('Head');
    this.helmet = buildHelmet(kit, this.owned); headH.add(this.helmet);
    if (!kit.goalie && !kit.official) { this.hair = buildHair(kit.hair ?? '#3a2a1e', this.owned); this.hair.visible = false; headH.add(this.hair); }
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1, hand = holder('Hand' + side);
      const gloveSide = kit.hand === 'R' ? 'R' : 'L';
      if (kit.goalie && side === gloveSide) { part(hand, new T.SphereGeometry(.13, 10, 8), glove, s * .09, 0, .02).scale.set(1.15, .72, 1.25); part(hand, new T.BoxGeometry(.1, .13, .15), trim, s * -.01, 0, .01); }
      else if (kit.goalie) { part(hand, new T.BoxGeometry(.28, .2, .035), glove, s * .08, .02, -.07); part(hand, new T.BoxGeometry(.12, .1, .12), glove, s * .03, 0, 0); }
      else if (kit.official) part(hand, new T.BoxGeometry(.12, .09, .1), glove, s * .07, 0, .01); // thin gloves
      else {
        const model = buildSkaterGlove(side, glove, trim, geo);
        this.gloveModel[side] = model; this.gloveGrp[side] = model.root; hand.add(model.root);
      }
      const foot = holder('Foot' + side);
      // the skate: the steel blade and the black holder draw as one merged mesh per foot
      const steelM = new T.Mesh(geo(new T.BoxGeometry(.018, .04, .32)), steel); steelM.position.set(0, -LIFT * .55, .115);
      const holderM = new T.Mesh(geo(new T.BoxGeometry(.06, .025, .26)), black); holderM.position.set(0, -LIFT * .2, .115);
      this.skateSteel[side] = mergeMeshes([steelM, holderM]);
      foot.add(this.skateSteel[side]);
      if (kit.goalie) {
        const pads = std(kit.pads ?? '#f2f4f6');
        const shin = holder('LowerLeg' + side);
        part(shin, new T.BoxGeometry(.2, .62, .13), pads, s * .01, -.25, .1).castShadow = true;
        part(shin, new T.BoxGeometry(.205, .05, .135), trim, s * .01, -.08, .1);
        part(shin, new T.BoxGeometry(.205, .05, .135), trim, s * .01, -.38, .1);
        part(holder('UpperLeg' + side), new T.BoxGeometry(.2, .26, .1), pads, s * .01, -.2, .12);
      }
    }
    if (kit.goalie) {
      const padding = part(holder('Chest'), new T.SphereGeometry(.15, 12, 8), jersey, 0, 0, .02);
      padding.scale.set(1.5, 1.0, .95);
      this.root.updateWorldMatrix(true, true);
      bakeJerseyCoordinates(padding, this.root.matrixWorld.clone().invert().premultiply(new T.Matrix4().makeTranslation(0, -LIFT, 0)));
      const coords = padding.geometry.getAttribute('jerseyRest'), colors = new Float32Array(coords.count * 3);
      for (let i = 0; i < coords.count; i++) { colors[i * 3] = Math.abs(coords.getX(i)); colors[i * 3 + 1] = coords.getY(i) / 2; }
      padding.geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
    }
    // Number/name and crest are albedo on the actual cloth triangles, not bone-mounted planes.
    let backPrint: T.Texture | null = null;
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx && !kit.official) {
      ctx.scale(2, 2);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      if (kit.name) { ctx.font = 'bold 19px Oswald, sans-serif'; ctx.fillStyle = kit.numberFill; ctx.strokeStyle = kit.numberStroke; ctx.lineWidth = 4; ctx.strokeText(kit.name.toUpperCase(), 64, 18, 120); ctx.fillText(kit.name.toUpperCase(), 64, 18, 120); }
      ctx.font = 'bold 82px Oswald, sans-serif'; ctx.lineWidth = 9; ctx.fillStyle = kit.numberFill; ctx.strokeStyle = kit.numberStroke;
      ctx.strokeText(kit.number, 64, 78); ctx.fillText(kit.number, 64, 78);
      const tex = new T.CanvasTexture(canvas); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4; this.owned.textures.push(tex);
      backPrint = tex;
    }
    if (!kit.official) attachJerseyPrint(jersey, backPrint, kit.crest);
    // Stick (character space, not bone-attached: the hands are solved onto it).
    this.stickLength = kit.goalie ? 1.32 : 1.48;
    if (kit.goalie || kit.official) {
      this.shaft = part(this.root, new T.CylinderGeometry(.016, .016, 1, 6, 6), black);
      this.blade = part(this.root, kit.goalie ? new T.BoxGeometry(.38, .09, .02) : new T.BoxGeometry(.31, .065, .018), black);
    } else {
      // a skater's own stick (stickModel.ts): the composite shaft with its graphic and the taped knob, the curved blade taped
      const look = stickLook(`${kit.number}|${kit.name ?? ''}|${kit.jersey}`);
      // (one vertex-coloured material: a draw call each for the shaft and the blade, as the plain stick had)
      const stickM = own(new T.MeshStandardMaterial({ vertexColors: true, roughness: .5, side: T.DoubleSide }));
      this.shaft = part(this.root, bakeColors(shaftGeometry(this.stickLength), [look.shaft, look.graphic, look.knob]), stickM);
      this.blade = part(this.root, bakeColors(bladeGeometry(this.hand > 0 ? -1 : 1), [look.shaft, look.tape]), stickM);
      this.stickModel = true;
    }
    if (kit.goalie) this.paddle = part(this.root, new T.BoxGeometry(.08, .62, .025), black);
    if (kit.official) this.shaft.visible = this.blade.visible = false;
    this.rig.updateMatrixWorld(true);
  }

  /** Keep the complete displayed pose while the live scene holds a settled
   * stoppage. Advance every motion clock and discard momentum, so the drop
   * resumes from this pose rather than resetting or integrating stale time. */
  holdMotion(now: number) {
    this.armMotion.hold(now); this.carryMotion.hold(now); this.gloveMotion.hold(now);
    this.handClock = now;
    if (this.lastFit) { this.lastFit.at = now; this.lastFit.vel.set(0, 0, 0); }
    if (this.freeSm) this.freeSm.at = now;
    for (const sd of ['L', 'R'] as const) if (this.armSm[sd]) this.armSm[sd]!.at = now;
  }

  /** Discard filtered presentation motion when scrubbing to an unrelated pose. */
  resetMotion() {
    this.plantedDraw = null;
    this.armMotion.reset(); this.carryMotion.reset(); this.gloveMotion.reset();
    this.presentedGrip = null; this.presentedElbow = {}; this.gripRegrip = false;
    this.fitClock = this.handClock = undefined; this.lastFit = null; this.fitHeel = null;
    this.thrSm = this.freeSm = null; this.knobSide = 0;
    this.armReq = []; this.armSm = { L: null, R: null }; this.elbowN = { L: null, R: null };
    this.wrapSign = { L: 0, R: 0 }; this.wrapTurn = { L: null, R: null }; this.wrapRoll = {};
    this.handRelease = { L: 0, R: 0 };
    this.reset(); this.syncRoot(); this.rig.updateMatrixWorld(true);
  }

  private reset() { this.restLocal.forEach((q, bone) => bone.quaternion.copy(q)); this.flex = 0; this.fitGap = STICK_GRIPS.carry.gap; this.faceoffW = 0; this.gripProfile = STICK_GRIPS.carry; this.rig.rotation.set(0, 0, 0); }
  /** The stick in his hands (or not: thrown away after the Cup, the Cup in his hands). */
  private props(on: boolean) { if (this.kit.official) return; this.shaft.visible = this.blade.visible = on; if (this.paddle) this.paddle.visible = on; }

  /** The merged Body mesh's index with its Body_2 section swapped per glove state. The GLB's open
   * hand skin pokes out of the articulated glove, so the triangles under each glove are
   * dropped from the draw by index variants (one list per glove state) — no shader patches,
   * no shared-template edits, no extra draw calls. `vbase` is Body_2's vertex offset in the
   * merged geometry (the Body_1 vertex count), used to rebase the variants into merged-index space. */
  private coverHandSkin(rigMesh: T.SkinnedMesh, body2: T.SkinnedMesh, vbase: number): { mesh: T.SkinnedMesh; start: number; count: number; variants: (Uint16Array | Uint32Array)[]; base: Uint16Array | Uint32Array } | null {
    const group = rigMesh.geometry.groups.find(g => g.materialIndex === 1);
    if (!group) return null;
    const source = body2.geometry, ids = source.attributes.skinIndex, weights = source.attributes.skinWeight;
    const sides = body2.skeleton.bones.map(b => {
      let p: T.Object3D | null = b;
      while (p) { if (p.name === 'HandL') return 1; if (p.name === 'HandR') return 2; p = p.parent; }
      return 0;
    });
    const mask = (vertex: number) => {
      const sums = [0, 0, 0];
      for (let j = 0; j < 4; j++) sums[sides[ids.getComponent(vertex, j)]] += weights.getComponent(vertex, j);
      return (sums[1] > .25 ? 1 : 0) | (sums[2] > .25 ? 2 : 0);
    };
    const lists: number[][] = [[], [], [], []], count = source.index?.count ?? source.attributes.position.count;
    for (let i = 0; i < count; i += 3) {
      const triangle = [0, 1, 2].map(j => source.index ? source.index.getX(i + j) : i + j);
      const side = triangle.reduce((m, v) => m | mask(v), 0);
      for (let hidden = 0; hidden < 4; hidden++) if (!(side & hidden)) lists[hidden].push(...triangle.map(v => v + vbase));
    }
    const ArrayType = source.attributes.position.count > 65535 ? Uint32Array : Uint16Array;
    const base = rigMesh.geometry.index?.array as Uint16Array | Uint32Array;
    if (!base) return null;
    return { mesh: rigMesh, start: group.start, count: group.count, variants: lists.map(l => new ArrayType(l) as Uint16Array | Uint32Array), base };
  }

  /**
   * What a skater has taken off (a fight): a glove off — the bare hand at its own size, the fingers made into a fist;
   * the helmet off — the hair under it. Kept until it is called again (null: all of it back on).
   */
  setBare(b: { gloves?: [boolean, boolean]; helmet?: boolean } | null) {
    if (this.kit.goalie || this.kit.official) return;
    const L = !!b?.gloves?.[0], R = !!b?.gloves?.[1], H = !!b?.helmet, n = this.bareNow;
    if (n.L === L && n.R === R && n.helmet === H) return;
    for (const [sd, on] of [['L', L], ['R', R]] as const) {
      const g = this.gloveGrp[sd]; if (g) g.visible = !on;
      this.bones['Hand' + sd].scale.setScalar(on ? 1 : .6);
    }
    this.helmet.visible = !H; if (this.hair) this.hair.visible = H;
    for (const skin of this.handSkin) {
      const state = (L ? 0 : 1) | (R ? 0 : 2);
      const idx = skin.mesh.geometry.index;
      idx!.array.set(skin.variants[state], skin.start);
      idx!.needsUpdate = true;
      skin.mesh.geometry.setDrawRange(0, skin.start + skin.variants[state].length + (skin.base.length - skin.start - skin.count));
    }
    this.bareNow = { L, R, helmet: H };
  }
  /** The fingers curled into fists on the bare hands (after the pose: the arms solved). */
  private fists() {
    const n = this.bareNow;
    for (const sd of ['L', 'R'] as const) {
      if (!n[sd]) continue;
      for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) for (let j = 2; j <= 4; j++) {
        const bone = this.bones[`${f}${j}${sd}`]; if (!bone) continue;
        bone.quaternion.copy(this.restLocal.get(bone)!).multiply(_t1.setFromAxisAngle(this.curlAxis(bone), j === 2 ? 1.35 : 1.5));
      }
      const th = this.bones[`Thumb2${sd}`]; if (th) th.quaternion.copy(this.restLocal.get(th)!).multiply(_t1.setFromAxisAngle(this.curlAxis(th), .7));
    }
  }
  private curlCache = new Map<T.Bone, T.Vector3>();
  /** A finger bone's curl axis in its own frame: across the finger, the way the palm closes (from the rest pose). */
  private curlAxis(bone: T.Bone): T.Vector3 {
    let a = this.curlCache.get(bone);
    if (a) return a;
    const r = this.restRig.get(bone.name), child = bone.children.find(c => (c as T.Bone).isBone) as T.Bone | undefined;
    const rc = child ? this.restRig.get(child.name) : undefined;
    // the finger runs out along the arm (character ±x in the rest T-pose); the palm faces down (−y): it closes
    // about the character z axis, toward −y — expressed in the bone's own frame
    const along = rc && r ? rc.pos.clone().sub(r.pos).normalize() : vec(Math.sign(r?.pos.x ?? 1), 0, 0);
    const axis = along.clone().cross(vec(0, -1, 0)).normalize();
    a = axis.applyQuaternion(r ? r.quat.clone().invert() : new T.Quaternion()).normalize();
    this.curlCache.set(bone, a);
    return a;
  }
  /**
   * A copy of a piece of his gear where it is now (world transform on the group, pivoting about the piece itself) —
   * to leave on the ice: a glove shaken off, the stick dropped, the helmet pulled off. Shares the materials (the
   * stick and articulated glove geometry are copied: their source buffers change in place).
   */
  gearClone(kind: 'gloveL' | 'gloveR' | 'stick' | 'helmet'): T.Group | null {
    const src = kind === 'stick' ? [this.shaft, this.blade] : kind === 'helmet' ? [this.helmet] : [this.gloveGrp[kind === 'gloveL' ? 'L' : 'R']];
    if (src.some(o => !o)) return null;
    this.root.updateWorldMatrix(true, true);
    const pivot = src[0]!, pos = new T.Vector3(), quat = new T.Quaternion(), sc = new T.Vector3();
    pivot.matrixWorld.decompose(pos, quat, sc);
    const g = new T.Group(); g.position.copy(pos); g.quaternion.copy(quat);
    const inv = new T.Matrix4().compose(pos, quat, new T.Vector3(1, 1, 1)).invert();
    for (const o of src) o!.traverse(c => {
      const mesh = c as T.Mesh;
      if (!mesh.isMesh) return;
      const ownGeometry = kind === 'stick' || mesh.geometry.userData.dynamicGlove;
      const copy = new T.Mesh(ownGeometry ? mesh.geometry.clone() : mesh.geometry, mesh.material);
      if (ownGeometry) copy.userData.ownGeometry = true;
      new T.Matrix4().multiplyMatrices(inv, mesh.matrixWorld).decompose(copy.position, copy.quaternion, copy.scale);
      copy.castShadow = mesh.castShadow; g.add(copy);
    });
    return g;
  }

  /** Where a trophy held in both hands sits (world): between the gloves. */
  cupPoint(out: T.Vector3): T.Vector3 {
    const a = this.bones.HandL.getWorldPosition(new T.Vector3()), b = this.bones.HandR.getWorldPosition(new T.Vector3());
    return out.copy(a).add(b).multiplyScalar(.5);
  }

  /** Rotate a bone by a rotation expressed in character space (relative to the rest pose). */
  private turn(name: string, q: T.Quaternion) {
    const bone = this.bones[name], r = this.restRig.get(name);
    if (!bone || !r) return;
    _bq.copy(r.quat).invert().multiply(q).multiply(r.quat);
    bone.quaternion.copy(this.restLocal.get(bone)!).multiply(_bq);
  }

  /** The root's inverse and rotation, cached right after each phase walk: pose code
   *  then reads world transforms straight from walked matrices — no ancestor re-walk. */
  private rootInv = new T.Matrix4();
  private rootQuat = new T.Quaternion();
  private syncRoot() {
    this.root.updateWorldMatrix(true, false);
    this.rootInv.copy(this.root.matrixWorld).invert();
    this.root.matrixWorld.decompose(_dp, this.rootQuat, _ds);
  }
  private world(v: T.Vector3) { return v.clone().applyMatrix4(this.root.matrixWorld); }
  private dirWorld(v: T.Vector3) { return v.clone().applyQuaternion(this.rootQuat).normalize(); }

  private legs(feet: [T.Vector3, T.Vector3], poles: [T.Vector3, T.Vector3], yaw: [number, number], knees?: [T.Vector3, T.Vector3], kneeWeight = 0) {
    (['L', 'R'] as const).forEach((side, i) => {
      const b = this.bones;
      solveLimb(b['UpperLeg' + side], b['LowerLeg' + side], b['Foot' + side], this.world(feet[i]), this.dirWorld(poles[i]), knees && this.world(knees[i]), kneeWeight);
      // Keep the blade flat on the ice whatever the shin angle.
      const foot = b['Foot' + side], r = this.restRig.get('Foot' + side)!;
      _wq.copy(this.rootQuat).multiply(_q.setFromAxisAngle(Y, yaw[i])).multiply(r.quat);
      wq(foot.parent!, _pq).invert(); foot.quaternion.copy(_pq.multiply(_wq)); foot.updateMatrixWorld(true);
    });
  }

  /** Where his face is (world, after the pose of this frame): in front of the head, between the eyes — what a punch aims at. */
  faceWorld(out: T.Vector3): T.Vector3 {
    const h = this.bones.Head;
    return out.set(0, .1, .1).applyQuaternion(this.root.getWorldQuaternion(_pq)).add(h.getWorldPosition(_kv1));
  }
  /** Bottom of the actual posed steel mesh, including rig/parent scale and yaw. */
  skateContactWorld(side: 'L' | 'R', out: T.Vector3): T.Vector3 {
    const steel = this.skateSteel[side]!;
    steel.updateWorldMatrix(true, false);
    return out.set(0, -.02, 0).applyMatrix4(steel.matrixWorld);
  }
  /** World position of the middle of the stick blade (after the pose of this frame). */
  bladeWorld(out: T.Vector3): T.Vector3 { return this.blade.getWorldPosition(out); }

  /** After the figure's group has been moved for this frame (a man down lowered onto the ice once posed): the stick
   *  lifted back out of the ice if that took its blade or shaft under it — a few cm, the hands' grip unchanged to the
   *  eye. Returns how far it went up (m). */
  keepStickOnIce(): number {
    if (this.kit.goalie || this.kit.official || !this.shaft.visible) return 0;
    this.root.updateWorldMatrix(true, true);
    const b = this.blade.getWorldPosition(_kv1).y, L = .5; // (a unit cylinder scaled to the stick's length)
    const e1 = _kv2.set(0, L, 0).applyMatrix4(this.shaft.matrixWorld).y, e2 = _kv2.set(0, -L, 0).applyMatrix4(this.shaft.matrixWorld).y;
    const need = Math.max(0, .035 - b, .018 - e1, .018 - e2);
    if (need < 1e-4) return 0;
    const upL = _up.set(0, 1, 0).applyQuaternion(this.root.getWorldQuaternion(_pq).invert()).multiplyScalar(need / this.root.getWorldScale(_kv1).y);
    this.shaft.position.add(upL); this.blade.position.add(upL);
    if (this.paddle) this.paddle.position.add(upL);
    this.shaft.updateMatrixWorld(); this.blade.updateMatrixWorld();
    return need;
  }

  /** Places the stick (heel on/near the ice, shaft towards `top`) and returns the two grip points. */
  private stick(heel: T.Vector3, top: T.Vector3, toeSign = 1, xSign = toeSign, solve = false, presented = false) {
    // the blade never into the ice (a man down: his own frame is tipped over, his own 'down' is not the ice's)
    const tipped = !this.kit.goalie && !this.kit.official && _up.set(0, 1, 0).applyQuaternion(this.rootQuat).y < .97;
    if (tipped) {
      const w = this.world(heel);
      if (w.y < .018) { w.y = .018; heel = w.applyMatrix4(this.rootInv); } // (the shaft's own thickness over the ice)
    }
    const dir = top.clone().sub(heel).normalize(), L = this.stickLength;
    // (and the top hand's end of it: the stick lies on the ice, it does not go into it)
    if (tipped) {
      const tw = this.world(heel.clone().addScaledVector(dir, L * .97));
      if (tw.y < .05) { tw.y = .05; dir.copy(tw.applyMatrix4(this.rootInv).sub(heel).normalize()); }
    }
    let choke = 0;
    // a skater's stick never stands up straight with the blade on the ice (the knob — and the top hand on it — would
    // go up over his head): a puck in close to his skates, the shaft keeps its lie and the top hand goes out to the side
    // by his hip (toward the top hand's side — out to the side, not back behind him: the knob back by his hip put the
    // shaft through his body and between his legs), the stick angled across him, and both hands slide down the shaft
    // (he chokes up on it, the knob sticking out past the top hand)
    if (!presented && !this.kit.goalie && !this.kit.official && heel.y < .3 && dir.y > STICK_MAX_RISE) {
      const u = clamp01((dir.y - STICK_MAX_RISE) / .15), hx = dir.x, hz = dir.z, hl = Math.hypot(hx, hz);
      const sx = this.hand * .92, sz = -.38;
      let nx = (hl > 1e-4 ? hx / hl : sx) * (1 - u) + sx * u, nz = (hl > 1e-4 ? hz / hl : sz) * (1 - u) + sz * u;
      const nl = Math.hypot(nx, nz) || 1, flat = Math.sqrt(1 - STICK_MAX_RISE * STICK_MAX_RISE);
      nx /= nl; nz /= nl;
      dir.set(nx * flat, STICK_MAX_RISE, nz * flat);
      choke = u;
    }
    // where the hands go on it (a skater holding it: the stick clear of his body and legs, each hand where its arm gets)
    const fit = solve && !this.kit.goalie && !this.kit.official ? this.fitStick(heel, dir, L * .97) : null;
    this.shaft.position.copy(heel).addScaledVector(dir, L / 2); this.shaft.quaternion.setFromUnitVectors(Y, dir); this.shaft.scale.set(1, L, 1);
    // the flex: the shaft bowed back (its middle behind the line from the blade to the hands)
    const bow = vec(0, 0, -1).addScaledVector(dir, dir.z); if (bow.lengthSq() < 1e-4) bow.set(1, 0, 0); bow.normalize();
    // The upper shaft is held as one rigid contact frame by both palms.
    // Flexing that segment through the gloves invalidates otherwise exact IK.
    const lowerContact = presented && this.presentedGrip
      ? this.presentedGrip.top.clone().sub(heel).dot(dir) - this.presentedGrip.gap
      : fit?.low ?? L * .6;
    const flexEnd = Math.max(.12, Math.min(.9, (lowerContact - .09) / L));
    this.bend(this.flex, bow.clone().applyQuaternion(this.shaft.quaternion.clone().invert()), flexEnd);
    const flat = vec(dir.x, 0, dir.z); if (flat.lengthSq() < 1e-4) flat.set(0, 0, -1); flat.normalize();
    let toe = vec(-flat.z, 0, flat.x); if (toe.z * toeSign < 0 || (Math.abs(toe.z) < .05 && toe.x * xSign < 0)) toe.negate();
    // (tipped over: the blade flat on the ice — its toe across the shaft in the ice's plane, the same way round)
    if (tipped) { const upL = _up.set(0, 1, 0).applyQuaternion(_pq.copy(this.rootQuat).invert()), t2 = dir.clone().cross(upL); if (t2.lengthSq() > 1e-4) { t2.normalize(); toe = t2.dot(toe) < 0 ? t2.negate() : t2; } }
    const half = this.kit.goalie ? .17 : this.stickModel ? BLADE.len / 2 - .01 : .14, bh = this.stickModel ? BLADE.hHeel / 2 : .035;
    this.blade.position.copy(heel).addScaledVector(toe, half);
    // (its middle a blade's height up off the ice — the ice's up, in his frame)
    const iceUp = tipped ? _up.set(0, 1, 0).applyQuaternion(_pq.copy(this.rootQuat).invert()).clone() : Y;
    if (!tipped) this.blade.position.y = Math.max(heel.y, 0) + bh;
    else this.blade.position.addScaledVector(iceUp, bh);
    if (this.stickModel) {
      // stood upright: along the toe, its height the ice's up (square to the toe), the face across — a frame, not the
      // least turn from its own x (which rolled the blade over onto its face as the stick swung round)
      const bx = toe.clone().normalize(), by = iceUp.clone().addScaledVector(bx, -iceUp.dot(bx));
      if (by.lengthSq() < 1e-4) by.copy(dir).addScaledVector(bx, -dir.dot(bx));
      by.normalize();
      this.blade.quaternion.setFromRotationMatrix(_m0.makeBasis(bx, by, bx.clone().cross(by)));
    } else this.blade.quaternion.setFromUnitVectors(X, toe);
    if (this.paddle) { this.paddle.position.copy(heel).addScaledVector(dir, .36); this.paddle.quaternion.copy(this.shaft.quaternion); }
    if (fit) return { top: heel.clone().addScaledVector(dir, fit.top), low: heel.clone().addScaledVector(dir, fit.low).addScaledVector(bow, this.flex * Math.sin(Math.PI * fit.low / L)), dir, lowFree: fit.lowFree };
    return { top: heel.clone().addScaledVector(dir, L * (this.kit.goalie ? .6 : .97 - .26 * choke)), low: heel.clone().addScaledVector(dir, L * (.6 - .14 * choke)).addScaledVector(bow, this.flex * Math.sin(Math.PI * .6)), dir, lowFree: 0 };
  }

  /**
   * A skater's stick in his hands (character space; `dir` is turned in place): first out of his body — the shaft
   * never through the torso, the thighs or the shins (turned about the blade's heel just clear of them) — then where
   * the hands go on it: the top hand as high up the shaft as its arm gets (up to `topMax` from the heel: on the knob,
   * or choked down it, the knob sticking out past the glove), the shaft swung in toward that shoulder if it cannot get
   * to it at all; the bottom hand 16–50 cm further down, where its arm gets (a natural 30 cm if it can), and off the
   * stick altogether (`lowFree` 0…1) when it is out of its reach — a stretch, a poke — rather than a stiff arm
   * pointing at it.
   */
  private fitStick(heel: T.Vector3, dir: T.Vector3, topMax: number): { top: number; low: number; lowFree: number } {
    this.syncRoot();
    this.rig.updateMatrixWorld(true);
    const P = (n: string) => new T.Vector3().setFromMatrixPosition(this.bones[n].matrixWorld).applyMatrix4(this.rootInv);
    const L = this.stickLength, R = this.armLen * .99 + FIST; // (to the fist's middle on the shaft, not the wrist)
    const topSd = this.topSd, lowSd = this.lowSd;
    const sT = P('UpperArm' + topSd), sL = P('UpperArm' + lowSd);
    // the body: the torso, the thighs, the shins (capsules: bone to bone, radius)
    const chest = P('Chest'), caps: [T.Vector3, T.Vector3, number][] = [[P('Hips'), chest, .17], [chest, P('Neck'), .15]];
    for (const sd of ['L', 'R']) { const k = P('LowerLeg' + sd); caps.push([P('UpperLeg' + sd), k, .095], [k, P('Foot' + sd), .07]); }
    // A raised blade/heel in a windup can itself enter the jersey. Turning the shaft
    // about an embedded pivot cannot clear it: first move that pivot outside the kit.
    for (let it = 0; this.armClearance && it < 3; it++) for (const [a, b, r] of caps.slice(0, 2)) {
      const n = segmentGap(heel, heel, a, b);
      if (n.distance < r + .035) {
        if (n.push.lengthSq() < 1e-8) n.push.set(0, 0, 1);
        heel.addScaledVector(n.push.normalize(), r + .036 - n.distance);
      }
    }
    const near = (a0: number, b0: number, c: [T.Vector3, T.Vector3, number]) => {
      const n = segmentGap(heel.clone().addScaledVector(dir, a0), heel.clone().addScaledVector(dir, b0), c[0], c[1]);
      return { t: lerp(a0, b0, n.s), d: n.distance, push: n.push };
    };
    const swing = (t: number, by: T.Vector3) => { const p = heel.clone().addScaledVector(dir, t).add(by); dir.copy(p.sub(heel).normalize()); };
    const reach = (s: T.Vector3) => { const rel = s.clone().sub(heel), pr = rel.dot(dir); return { rel, pr, perp: Math.sqrt(Math.max(0, rel.lengthSq() - pr * pr)) }; };
    // (where the hands are meant to go on it: the top hand's point, the bottom hand a natural gap below it) — with the
    // knob end up, the top hand no higher than a hand's breadth under his chest (a steep stick: he chokes down it, the
    // knob sticking up past the glove, rather than holding it up by his face; a shot's release the same)
    // Upright hockey work needs the upper glove near the butt end. The old low
    // ceiling forced a choked grip even when both wrists were easily reachable.
    const capY = heel.y > .35 && heel.y < sT.y
      ? Math.max(sT.y - .22, Math.min(sT.y - .08, heel.y + .15)) : sT.y - (this.armClearance ? .18 : .22);
    const capT = (t: number) => (dir.y > .15 && heel.y + dir.y * t > capY ? Math.max(L * .5, (capY - heel.y) / dir.y) : t);
    let tT = capT(topMax);
    const pull = (t: number, sh: T.Vector3, k: number) => {
      const p = heel.clone().addScaledVector(dir, t), d = p.distanceTo(sh);
      if (d <= R * k) return t;
      const q = sh.clone().add(p.sub(sh).setLength(R * k));
      dir.copy(q.clone().sub(heel).normalize());
      return q.distanceTo(heel);
    };
    let riseMax = STICK_FIT_RISE;
    const settle = (from: number) => { for (let pass = from; pass < 4; pass++) {
      // the two hands' points on the shaft within their shoulders' reach — the top hand's (the shaft swung in toward
      // its shoulder, the hand sliding along it), then the bottom hand's a natural gap below (the blade stays where it
      // is: the shaft stands up, or comes across, a little)
      if (pass < 3) {
        { const p = heel.clone().addScaledVector(dir, tT), d = p.distanceTo(sT); if (d < R * .6) tT = Math.max(L * .5, tT - (R * .6 - d)); }
        // (the bottom hand's first, the top hand's last: the top hand is the one that holds the stick — the bottom one
        // may let go of it, the top one never; pulled for the bottom hand last, the knob went out past the top hand's reach)
        // (the last time round the bottom hand's last after all — by then the knob is within the top hand's reach, and the
        // bottom hand's pull only brings the shaft in; the stick stood up by his skates, the top hand's pull last swung the
        // shaft out of the bottom one's and the bounds then left the top glove off the knob)
        const byTop = () => { tT = capT(Math.max(L * .5, Math.min(topMax, pull(tT, sT, .94)))); };
        // Neutral search seed; place() below applies the active profile gap.
        // Pulling about the full loaded gap here destabilises the release fit.
        const byLow = () => { tT = capT(Math.max(L * .5, Math.min(topMax, pull(tT - STICK_SEARCH_GAP, sL, .92) + STICK_SEARCH_GAP))); };
        if (pass < 2) { byLow(); byTop(); } else { byTop(); byLow(); }
      }
      // never stood up straight with the blade on the ice (a wrist shot's drag in by the back skate pulled the knob up
      // past his face): no steeper than STICK_FIT_RISE, the top swung out the way it leans (out to the top hand's side,
      // a little forward, when it stands straight up) — the hands choke down it, or the bottom one lets go
      if (heel.y < .7 && dir.y > riseMax) {
        let hx = dir.x, hz = dir.z; const hl = Math.hypot(hx, hz);
        if (hl < .12) { const w = hl / .12; hx = hx * w + this.hand * .8 * (1 - w); hz = hz * w + .3 * (1 - w); }
        const n = Math.hypot(hx, hz) || 1, fl = Math.sqrt(1 - riseMax * riseMax);
        dir.set(hx / n * fl, riseMax, hz / n * fl);
      }
      // out of the body (the blade's own end of it, by his skates, does not count: it is on the ice beside them): the
      // legs pushed off the way it is already off them; the torso always in front of him — a stick across the body to
      // behind it (the knob back by the far hip) comes round in front of his stomach and chest, never through them
      for (let k = 0; k < (pass === 3 ? 8 : 1); k++) for (let ci = caps.length - 1; ci >= 0; ci--) {
        const c = caps[ci], n = near(ci < 2 ? 0 : .12, topMax + .04, c), need = c[2] + .03 - n.d;
        if (need <= 0) continue;
        if (ci < 2) {
          const p = heel.clone().addScaledVector(dir, n.t), q = p.clone().sub(n.push), side = Math.abs(p.x - q.x);
          const fwd = q.z - p.z + Math.sqrt(Math.max(0, (c[2] + .03) ** 2 - side * side));
          if (fwd > 0) {
            const by = vec(0, 0, fwd); by.addScaledVector(dir, -by.dot(dir)); if (by.z > .02) by.multiplyScalar(fwd / by.z);
            // (the last time round, not when that would stand it up past STICK_FIT_RISE — the blade out in front of him,
            // the knob would come up by his face: round his side instead — the side it is already off his middle, and
            // the side it went last time while it is near the middle (the puck moved across in front of him: the knob
            // does not flip from one hip to the other and back every few frames)
            const to = heel.clone().addScaledVector(dir, n.t).add(by).sub(heel).normalize();
            if (pass === 3 && heel.y < .7 && to.y > riseMax + .02) {
              const now = p.x - q.x, geo = Math.abs(now) > .02 ? Math.sign(now) : (this.knobSide || this.hand);
              const sg = this.knobSide && geo !== this.knobSide && Math.abs(now) < .1 ? this.knobSide : geo;
              sideUsed = sg;
              swing(n.t, vec(sg * (c[2] + .03) - now, -.02, 0)); continue;
            }
            swing(n.t, by); continue;
          }
        }
        // pushed out the way it is already off the axis (forward when it runs right through it)
        const push = n.push.lengthSq() > 1e-6 ? n.push.normalize() : vec(0, 0, 1);
        push.addScaledVector(dir, -push.dot(dir)); if (push.lengthSq() < 1e-6) push.set(0, 0, 1); push.normalize();
        swing(n.t, push.multiplyScalar(need));
      }
    } };
    let sideUsed = 0;
    // the top hand: as high as it gets (no higher than topMax, no lower than half way down) — and no higher than lets the
    // bottom hand onto the shaft below it (GRIP)
    const place = () => {
    const rt = reach(sT), ht = Math.sqrt(Math.max(0, R * R - rt.perp * rt.perp));
    const rl = reach(sL), hl = rl.perp < R ? Math.sqrt(R * R - rl.perp * rl.perp) : -1;
    // the window for the top hand: its own arm's reach, and a bottom hand's place GRIP below it within the other's
    let top = Math.min(capT(topMax), rt.perp < R ? rt.pr + ht : rt.pr);
    let floor = rt.perp < R ? rt.pr - ht : -1e9;
    if (hl >= 0) { top = Math.min(top, rl.pr + hl + GRIP.far); floor = Math.max(floor, rl.pr - hl + GRIP.near); }
    // (not tucked in at his shoulder, the elbow folded flat: down the shaft to a little way off it — unless that takes
    // the bottom hand off the stick)
    const h6 = rt.perp < R * .6 ? Math.sqrt(R * R * .36 - rt.perp * rt.perp) : -1;
    if (h6 >= 0 && top > rt.pr - h6 && top < rt.pr + h6) top = Math.min(top, Math.max(rt.pr - h6, floor));
    top = Math.max(L * .5, top);
    const lo = top - GRIP.far, hi = top - GRIP.near;
    if (hl >= 0) {
      const a = Math.max(lo, rl.pr - hl), b = Math.min(hi, rl.pr + hl);
      if (a <= b) return { top, low: Math.max(a, Math.min(b, top - this.fitGap)), lowFree: 0 };
    }
    // out of its reach: the nearest it gets, and how far short (the hand lets go of it)
    const low = Math.max(lo, Math.min(hi, rl.pr)), short = heel.clone().addScaledVector(dir, low).distanceTo(sL) - R;
    return { top, low, lowFree: smooth(clamp01(short / .12)) };
    };
    // the bottom hand short of it: the shaft swung in to that hand's shoulder too and cleared of the body again —
    // kept if the hand gets onto it then and the top one still does (a wrist shot's drag, a stride's reach)
    const solve = () => {
      settle(0);
      let best = place(), bestDir = dir.clone();
      // A fit that keeps both hands on the stick but crams them together up the shaft
      // (the reachable window ends above the profile gap) is as much a miss as a hand
      // falling short — it needs the same shaft swing toward the bottom shoulder.
      const gapOf = (f: { top: number; low: number }) => f.top - f.low;
      // The faceoff draw pins the blade on the ice with its own shaft placement: a gap
      // swing there lifts it (faceoff-stability), so only ordinary holds are re-solved.
      const gapMiss = (f: { top: number; low: number; lowFree: number }) =>
        this.faceoffW < .1 && f.lowFree <= 0 && gapOf(f) < this.fitGap * .85;
      if (best.lowFree <= 0 && !gapMiss(best)) return best;
      const retry = () => {
        for (const k of [.9, .84, .78]) {
          tT = best.top; pull(best.top - STICK_SEARCH_GAP, sL, k); settle(3);
          const again = place(), rtA = reach(sT);
          const clear = caps.every((c, ci) => near(ci < 2 ? 0 : .12, topMax + .04, c).d > c[2] + .02);
          const better = again.lowFree < best.lowFree
            || (best.lowFree <= 0 && again.lowFree <= 0 && gapOf(again) > gapOf(best) + .01);
          if (better && rtA.perp < R && clear) { best = again; bestDir = dir.clone(); if (best.lowFree <= 0 && !gapMiss(best)) break; }
        }
        dir.copy(bestDir);
      };
      retry();
      // the blade in by his skates (the puck in close, a wrist shot's sweep across in front of them): his shoulders nearly
      // straight above it, a stick at the usual angle passes well out of the bottom hand's reach — stood up steeper (the
      // hands out in front of him), the knob still under his chin (`fitKnob` under the neck: carrying it; lower in a shot)
      const close = this.fitClose * smooth(clamp01((.85 - Math.hypot(heel.x, heel.z)) / .3));
      if (best.lowFree > 0 && close > 0 && heel.y < .7) {
        riseMax = Math.max(STICK_FIT_RISE, Math.min(STICK_FIT_RISE + STICK_CLOSE_RISE * close, (caps[1][1].y - this.fitKnob - heel.y) / L));
        if (riseMax > STICK_FIT_RISE + .005) retry();
        riseMax = STICK_FIT_RISE;
      }
      return best;
    };
    // how badly a fit misses: the bottom hand off it, the top one out of its reach
    const miss = (f: { lowFree: number }) => f.lowFree + 4 * Math.max(0, reach(sT).perp - R * .97);
    // (started from where it was last frame, mostly: the solve is a few rounds of pulls and pushes, and from a fresh
    // start each frame two near-identical frames could end up far apart — but not kept in a fit with a hand off the
    // stick when a fresh start finds one with both on: in a shot's follow-through, the blade up and still, the shaft
    // stayed stood up with both gloves off it for as long as he held it)
    const dir0 = dir.clone(), tT0 = tT, pf = this.lastFit, nw = this.fitClock;
    const warm = !!pf && nw !== undefined && nw > pf.at && nw - pf.at <= .25;
    // (the knob kept where it was — not the shaft's direction: with the blade moved across in front of him that swung the
    // knob a metre out past the other hip, beyond either hand)
    if (warm) { const wDir = pf!.heel ? pf!.heel.clone().addScaledVector(pf!.dir, L * .97).sub(heel) : null; dir.lerp(wDir && wDir.lengthSq() > .04 ? wDir.normalize() : pf!.dir, .6).normalize(); }
    let fit = solve();
    if (warm && miss(fit) > .05) {
      const wDir = dir.clone(), wSide = sideUsed, wMiss = miss(fit);
      dir.copy(dir0); tT = tT0; sideUsed = 0;
      const cold = solve();
      if (miss(cold) < wMiss - .15) fit = cold; else { dir.copy(wDir); sideUsed = wSide; }
    }
    const sided = () => { this.knobSide = sideUsed || (this.knobSide && Math.abs(dir.x) < .2 ? this.knobSide : 0); };
    sided();
    // Fit the arms as well as the shaft: a shaft outside a hip can still demand a
    // fully extended cross-body forearm through the stomach. Search nearby knob
    // positions only when no elbow on the IK circle can clear the authored grip.
    const lengths = (sd: string, sh: T.Vector3) => { const e = P('LowerArm' + sd); return [sh.distanceTo(e), e.distanceTo(P('Hand' + sd))] as const; };
    const lt = lengths(topSd, sT), ll = lengths(lowSd, sL);
    const armCost = (f: typeof fit) => {
      let depth = 0;
      for (const [sd, sh, t, lens, weight] of [[topSd, sT, f.top, lt, 1], [lowSd, sL, f.low, ll, 1 - f.lowFree]] as const) {
        if (weight < .1) continue;
        const h = heel.clone().addScaledVector(dir, t);
        h.z -= FIST;
        // Reserve the small inward/downward collarbone motion applied by arm().
        const posedShoulder = sh.clone().add(vec(sd === 'L' ? -.02 : .02, -.04, .01));
        const dep = armBend(posedShoulder, h, lens[0], lens[1], vec(sd === 'L' ? 1 : -1, -.6, -.3), caps.slice(0, 2), null, 12).depth;
        depth = Math.max(depth, dep * weight, Math.max(0, posedShoulder.distanceTo(h) - this.armLen) * weight);
      }
      return depth;
    };
    const clearGrips = (f: typeof fit) => {
      if (!this.armClearance || armCost(f) < .015) return f;
      const original = dir.clone(), knob = heel.clone().addScaledVector(dir, f.top);
      let best = f, bestDir = dir.clone();
      const cost = (g: typeof fit) => {
        const shaftDepth = Math.max(0, ...caps.map((c, ci) => c[2] + .02 - near(ci < 2 ? 0 : .12, topMax + .04, c).d));
        return 10 * Math.max(armCost(g), shaftDepth) + 1.5 * g.lowFree + .02 * (1 - dir.dot(original))
          + (warm ? .3 * (1 - dir.dot(pf!.dir)) : 0);
      };
      let score = cost(f);
      const targets: T.Vector3[] = [];
      if (warm && pf!.heel) targets.push(pf!.heel.clone().addScaledVector(pf!.dir, pf!.top));
      for (const dz of [.08, .16, .26, .38]) for (const dx of [0, -.12, .12, -.24, .24]) for (const dy of [0, -.12, .12]) targets.push(knob.clone().add(vec(dx, dy, dz)));
      for (const dx of [-.18, 0, .18]) for (const dy of [-.12, 0, .12]) for (const dz of [.25, .4, .55]) targets.push(vec(sT.x + dx, chest.y - .12 + dy, chest.z + dz));
      for (const target of targets) {
        dir.copy(target).sub(heel).normalize();
        // Choke down a steeper shaft when necessary; forcing a fixed shallow lie
        // can leave the only reachable grip on the opposite side of the torso.
        if (heel.y < .1 && (dir.y > .96 || heel.y + dir.y * L > caps[1][1].y + .1)) continue;
        if (caps.some((c, ci) => near(ci < 2 ? 0 : .12, topMax + .04, c).d < c[2] + .016)) continue;
        const candidate = place();
        const value = cost(candidate);
        if (value < score) { best = candidate; bestDir = dir.clone(); score = value; }
      }
      dir.copy(bestDir);
      return best;
    };
    fit = clearGrips(fit);
    this.fitHeel = heel.clone();
    return this.easeFit(fit, dir, () => {
      // Smoothing is only a proposal. Re-project it against THIS frame's posed body before
      // either the stick or the hands are drawn; an interpolation between safe poses need not be safe.
      settle(3);
      return clearGrips(place());
    });
  }
  /**
   * Frame to frame, the stick moves as a stick does: the fit eased toward this frame's from the last one (carrying it
   * and skating a critically damped spring, about a tenth of a second; in a shot or a move a few hundredths) — the solve has more than one answer near a boundary (the knob by one hip or by the other,
   * the bottom hand on or off it), and a jump between them read as the arms twitching from side to side. Only with a
   * clock (`fitClock`, the scene's time): a still pose, a first frame, a jump in time or a rewind are taken as they are.
   * `refit` clears the eased shaft against the current body before placing the hands on it again.
   */
  private easeFit(fit: { top: number; low: number; lowFree: number }, dir: T.Vector3, refit: () => { top: number; low: number; lowFree: number }) {
    const now = this.fitClock, prev = this.lastFit;
    this.fitClock = undefined;
    if (now === undefined) { this.lastFit = null; return fit; }
    const dt = prev ? now - prev.at : -1;
    const tau = this.fitEase;
    const heel = this.fitHeel ?? undefined; this.fitHeel = null;
    if (!prev || dt <= 0 || dt > .25) { this.lastFit = { at: now, dir: dir.clone(), vel: new T.Vector3(), ...fit, heel }; return fit; }
    const k = 1 - Math.exp(-dt / Math.min(tau, .05)), kf = 1 - Math.exp(-dt / .2);
    // what is eased is the KNOB's place (where the hands are), the blade going where the puck is — not the shaft's
    // direction: with the blade moving quickly across in front of him (the puck pulled from one side to the other) an
    // eased direction carried the knob along with the blade, out past the top hand's reach, the glove off the stick
    const Lk = this.stickLength * .97, byKnob = !!heel && !!prev.heel;
    const want = byKnob ? heel!.clone().addScaledVector(dir, Lk) : dir.clone();
    const from = byKnob ? prev.heel!.clone().addScaledVector(prev.dir, Lk) : prev.dir.clone();
    let eased: T.Vector3, vel = prev.vel.clone();
    if (tau > .05) {
      // carrying it, skating: a critically damped spring (no sudden start when it swings across — the knob from one
      // hip to the other as the puck goes from his forehand to his backhand)
      const w = 2 / tau, n = Math.ceil(dt / (1 / 120)), h = dt / n;
      eased = from;
      for (let i = 0; i < n; i++) {
        vel.addScaledVector(want.clone().sub(eased).multiplyScalar(w * w).addScaledVector(vel, -2 * w), h);
        eased.addScaledVector(vel, h);
      }
    } else { eased = from.lerp(want, k); vel.set(0, 0, 0); } // (a shot: quick, a few hundredths behind)
    if (byKnob) eased.sub(heel!);
    if (eased.lengthSq() > (byKnob ? .09 : 1e-6) && prev.dir.dot(dir) > -.5) {
      dir.copy(eased.normalize());
      const f2 = refit();
      // (the bottom hand lets go quickly once the shaft is out of its reach — eased in over a fifth of a second the arm
      // hung stretched out at full length the while, the glove short of the stick up by the other one — and takes
      // hold of it again more slowly)
      const kr = f2.lowFree > prev.lowFree ? 1 - Math.exp(-dt / .06) : kf;
      fit = { top: lerp(prev.top, f2.top, k), low: lerp(prev.low, f2.low, k), lowFree: lerp(prev.lowFree, f2.lowFree, kr) };
      fit.low = Math.min(fit.low, fit.top - GRIP.near);
    } else vel.set(0, 0, 0);
    this.lastFit = { at: now, dir: dir.clone(), vel, ...fit, heel };
    return fit;
  }
  /** Bows only the free lower shaft by `amount` metres; the upper grip segment stays rigid. */
  private bend(amount: number, dirLocal: T.Vector3, flexEnd: number) {
    if (amount === 0 && this.bent === 0) return;
    const pos = this.shaft.geometry.getAttribute('position') as T.BufferAttribute;
    this.shaftRest ??= Float32Array.from(pos.array as Float32Array);
    const r = this.shaftRest;
    for (let i = 0; i < pos.count; i++) {
      const y = r[i * 3 + 1], u = (y + .5) / flexEnd;
      // Zero displacement AND tangent at the blade and below the grip zone.
      const k = u > 0 && u < 1 ? amount * Math.sin(Math.PI * u) ** 2 : 0;
      pos.setXYZ(i, r[i * 3] + dirLocal.x * k, y, r[i * 3 + 2] + dirLocal.z * k);
    }
    pos.needsUpdate = true; this.bent = amount;
    invalidateShaftCentroid(this.shaft.geometry);
  }

  private arms(left: T.Vector3, right: T.Vector3, leftPole: T.Vector3, rightPole: T.Vector3) {
    this.arm('L', this.world(left), this.dirWorld(leftPole));
    this.arm('R', this.world(right), this.dirWorld(rightPole));
  }
  /** The nearest checker (character space) eased toward this frame's (~0.15 s), fading out when there is none. */
  private easeThreat(t: T.Vector3 | null | undefined, now?: number): { v: T.Vector3; k: number } | null {
    const prev = this.thrSm, dt = prev && now !== undefined ? now - prev.at : -1;
    if (!prev || !(dt > 0 && dt <= .25)) {
      this.thrSm = t && now !== undefined ? { at: now, v: t.clone(), k: 1 } : null;
      return t ? { v: t.clone(), k: 1 } : null;
    }
    const a = 1 - Math.exp(-dt / .15);
    prev.at = now!;
    if (t) { if (prev.k < .3) prev.v.copy(t); else prev.v.lerp(t, a); prev.k += (1 - prev.k) * a; }
    else prev.k -= prev.k * a;
    if (!t && prev.k < .02) { this.thrSm = null; return null; }
    return { v: prev.v.clone(), k: prev.k };
  }
  /** The hand on the knob: the left one for a right shot, the right one for a left shot (a lefty). */
  private get topSd(): 'L' | 'R' { return this.hand > 0 ? 'L' : 'R'; }
  /** The hand lower down the shaft — the one that comes off the stick for anything else. */
  private get lowSd(): 'L' | 'R' { return this.hand > 0 ? 'R' : 'L'; }
  /** Asks for a hand off its grip: `at`/`pole` in character space, priority ARM_PRIO, weight 0…1. */
  private want(sd: 'L' | 'R', prio: number, at: T.Vector3, pole: T.Vector3, w: number) {
    if (w > .001) this.armReq.push({ sd, prio, at: at.clone(), pole: pole.clone(), w: clamp01(w) });
  }
  /**
   * Each hand solved once from this frame's requests: from where its grip put it, blended toward each request in turn
   * (the weakest priority first). The offset from the grip is eased with the clock (`now`, ~45 ms: a request that
   * starts or changes its target sharply does not snap the hand across), the grip itself followed as it is.
   */
  private resolveArms(now?: number) {
    const reqs = this.armReq; this.armReq = [];
    for (const sd of ['L', 'R'] as const) {
      this.handRelease[sd] = 0;
      const mine = reqs.filter(r => r.sd === sd).sort((a, b) => b.prio - a.prio);
      if (!mine.length) { this.armSm[sd] = null; continue; }
      const grip = new T.Vector3().setFromMatrixPosition(this.bones['Hand' + sd].matrixWorld).applyMatrix4(this.rootInv);
      const at = grip.clone(), pole = mine[0].pole.clone().normalize();
      for (const r of mine) { this.handRelease[sd] = 1 - (1 - this.handRelease[sd]) * (1 - r.w); at.lerp(r.at, r.w); pole.lerp(r.pole.clone().normalize(), r.w); }
      const off = at.sub(grip), prev = this.armSm[sd], dt = prev && now !== undefined ? now - prev.at : -1;
      if (prev && dt > 0 && dt <= .25) {
        const k = 1 - Math.exp(-dt / .045);
        prev.off.lerp(off, k); prev.pole.lerp(pole, k); prev.at = now!;
      } else this.armSm[sd] = now !== undefined ? { at: now, off: off.clone(), pole: pole.clone() } : null;
      const sm = this.armSm[sd] ?? { off, pole };
      this.arm(sd, this.world(grip.add(sm.off)), this.dirWorld(sm.pole.lengthSq() > 1e-6 ? sm.pole : pole));
    }
  }
  /** One arm onto a world point, the elbow toward a world pole, the upper arm's twist solved with it. */
  private arm(side: 'L' | 'R', target: T.Vector3, pole: T.Vector3, held = false) {
    const b = this.bones, sg = side === 'L' ? 1 : -1;
    if (this.armClearance) {
      const p = target.clone().applyMatrix4(this.rootInv);
      const P = (n: string) => new T.Vector3().setFromMatrixPosition(b[n].matrixWorld).applyMatrix4(this.rootInv);
      const chest = P('Chest');
      // Requests (a hook, elbow, fist pump, or the wrist offset behind a grip) can
      // themselves lie inside the jersey. An elbow pole cannot fix an embedded wrist.
      for (let it = 0; it < 3; it++) for (const [a, z, r] of [[P('Hips'), chest, .17], [chest, P('Neck'), .15]] as const) {
        const n = segmentGap(p, p, a, z);
        const depth = r + .055 - n.distance;
        if (depth > 0) {
          const q = p.clone().sub(n.push);
          // Route a crossing hand over the FRONT of the jersey, not around whichever
          // side a near-zero radial vector happens to choose on this particular frame.
          p.z = q.z + Math.sqrt(Math.max(0, (r + .057) ** 2 - (p.x - q.x) ** 2 - (p.y - q.y) ** 2));
        }
      }
      target = this.world(p);
    }
    // the collarbone goes with the arm: down when the hand is low (the T-pose pad stood up in a peak over a hanging
    // arm), forward when it reaches in front or across the body
    const tl = target.clone().applyMatrix4(this.rootInv), sh = _f.setFromMatrixPosition(b['UpperArm' + side].matrixWorld), shl = sh.applyMatrix4(this.rootInv);
    const drop = clamp01((shl.y - tl.y) / .55) - clamp01((tl.y - shl.y) / .4) * .8, fwd = clamp01(tl.z / .55) * .7 + clamp01((.12 - sg * tl.x) / .35) * .5;
    this.turn('Shoulder' + side, _t1.setFromAxisAngle(Z, -.34 * drop * sg).multiply(_t2.setFromAxisAngle(Y, -.26 * fwd * sg)));
    b['Shoulder' + side].updateMatrixWorld(true);
    // and out after the hand when it is just out of the arm's reach (the shoulder blade sliding round the ribs: the last
    // few centimetres of a reach come from the shoulder, not a glove stopped short of the stick in mid-air)
    {
      const cl = b['Shoulder' + side], piv = new T.Vector3().setFromMatrixPosition(cl.matrixWorld), s1 = new T.Vector3().setFromMatrixPosition(b['UpperArm' + side].matrixWorld);
      const short = s1.distanceTo(target) - this.armLen * .995, v = s1.clone().sub(piv), vl = v.length();
      if (short > .003 && vl > .03) {
        const to = target.clone().sub(piv), ax = v.clone().cross(to);
        if (ax.lengthSq() > 1e-8) this.rotWorld(cl, ax.normalize(), Math.min(SHOULDER_REACH / vl, short / vl, v.angleTo(to)));
      }
    }
    // the elbow's way: the pole, square to the shoulder–hand line — where it runs nearly along that line it says
    // nothing about which way the elbow goes, and the last way it went is kept (blended back in as the pole firms up)
    const s0 = new T.Vector3().setFromMatrixPosition(b['UpperArm' + side].matrixWorld), along = target.clone().sub(s0).normalize();
    const pn = pole.clone().normalize(), perp = pn.clone().addScaledVector(along, -pn.dot(along)), firm = smooth(clamp01((perp.length() - .12) / .4));
    const prevL = this.elbowN[side];
    let use = pole;
    if (prevL && firm < 1) {
      const prev = this.dirWorld(prevL); prev.addScaledVector(along, -prev.dot(along));
      if (prev.lengthSq() > 1e-4) { prev.normalize(); use = (perp.lengthSq() > 1e-8 ? perp.normalize() : perp).multiplyScalar(firm).addScaledVector(prev, 1 - firm); if (use.lengthSq() < 1e-6) use = prev; }
    }
    if (this.armClearance) use = this.clearArmPole(side, s0, target, use, held);
    solveLimb(b['UpperArm' + side], b['LowerArm' + side], b['Hand' + side], target, use, undefined, 0, this.fold[side]);
    // (kept: the elbow's actual way off the shoulder–hand line, in character space)
    const e = new T.Vector3().setFromMatrixPosition(b['LowerArm' + side].matrixWorld), n = e.sub(s0); n.addScaledVector(along, -n.dot(along));
    if (n.lengthSq() > 1e-6) this.elbowN[side] = n.normalize().applyQuaternion(this.rootQuat.clone().invert());
  }

  /** Prefer clearing the padded torso by turning the elbow, without stretching either bone.
   * If no elbow can clear an impossible wrist target, route the wrist around the front. The elbow has one free degree of freedom: a circle about shoulder–wrist.
   * Search that circle only when the authored pole collides, preferring the smallest change.
   * All distances are character-space metres, so rink rotation/scale do not change the answer. */
  private clearArmPole(side: 'L' | 'R', shoulder: T.Vector3, target: T.Vector3, pole: T.Vector3, held: boolean): T.Vector3 {
    const P = (n: string) => new T.Vector3().setFromMatrixPosition(this.bones[n].matrixWorld).applyMatrix4(this.rootInv);
    const s = shoulder.clone().applyMatrix4(this.rootInv), h = target.clone().applyMatrix4(this.rootInv);
    const e = P('LowerArm' + side), wrist = P('Hand' + side), chest = P('Chest');
    const caps: [T.Vector3, T.Vector3, number][] = [[P('Hips'), chest, .17], [chest, P('Neck'), .15]];
    const localPole = pole.clone().applyQuaternion(this.rootQuat.clone().invert());
    const a = s.distanceTo(e), b = e.distanceTo(wrist);
    let best = armBend(s, h, a, b, localPole, caps, this.elbowN[side]);
    // If the requested wrist is unreachable without crossing the ribs (notably a
    // free-hand gesture), bring it round the front rather than straight through him.
    if (best.depth > .012) {
      let score = best.depth * 100, at = h;
      const limit = held && side === this.topSd && best.depth < .06;
      for (const dz of [.04, .08, .12, .18, .26, .36, .5]) for (const dx of [0, .08, .16, .26, .36]) {
        if (limit && Math.hypot(dx, dz) > .085) continue;
        const p = h.clone().add(vec((side === 'L' ? 1 : -1) * dx, 0, dz));
        const bend = armBend(s, p, a, b, localPole, caps, this.elbowN[side], 16);
        const cost = bend.depth * 100 + p.distanceTo(h);
        if (cost < score) { best = bend; at = p; score = cost; }
      }
      target.copy(this.world(at));
    }
    return this.dirWorld(best.pole);
  }

  /** Mirror a character-space point across the body (left ↔ right) for a figure of the other hand. */
  private mir(v: T.Vector3) { if (this.hand < 0) v.x = -v.x; return v; }

  /** Cosmetic articulation follows final contact, not the unsmoothed IK target.
   * Anchors/shaft and bone transforms are never moved by closing the glove. */
  private updateGloves(now?: number) {
    if (this.kit.goalie || this.kit.official) return;
    this.root.updateWorldMatrix(true, true);
    this.syncRoot();
    const a = new T.Vector3(0, -.5, 0).applyMatrix4(this.shaft.matrixWorld).applyMatrix4(this.rootInv);
    const b = new T.Vector3(0, .5, 0).applyMatrix4(this.shaft.matrixWorld).applyMatrix4(this.rootInv);
    const dt = this.gloveMotion.begin(now);
    for (const sd of ['L', 'R'] as const) {
      const model = this.gloveModel[sd]; if (!model) continue;
      const p = new T.Vector3().setFromMatrixPosition(model.contact.matrixWorld).applyMatrix4(this.rootInv);
      const distance = segmentGap(p, p, a, b).distance;
      const on = this.shaft.visible ? 1 - smooth(clamp01((distance - .025) / .1)) : 0;
      const wrap = sd === this.lowSd ? this.gripProfile.lowerWrap : 1;
      const intentionalFree = !this.shaft.visible || this.bareNow[sd] || this.handRelease[sd] > .5 || wrap < .2;
      this.gripContacts[sd] = { distance, state: intentionalFree ? 'free'
        : this.gripRegrip && distance > .001 ? 'recovering' : distance > .06 ? 'missed' : distance > .025 ? 'recovering' : wrap < .97 ? 'sliding' : 'held' };
      const target = on * wrap * (1 - this.handRelease[sd]);
      model.setClosure(this.gloveMotion.scalar(sd, target, dt, 4), this.shaft, dt);
    }
  }

  /**
   * Both hands on the stick: the top hand on the knob (or choked down the shaft), the other one lower down (sides swap
   * with the hand) — each where its arm gets (fitStick), the gloves wrapped round the shaft; the bottom hand off it,
   * down by his side, when the stick is out of its reach.
   */
  private grip(heel: T.Vector3, top: T.Vector3, topPole: T.Vector3, lowPole: T.Vector3, toeSign = 1) {
    const g = this.stick(this.mir(heel), this.mir(top), toeSign, toeSign * this.hand, true);
    this.mir(topPole); this.mir(lowPole);
    const topSd = this.topSd, lowSd = this.lowSd;
    // (off the stick: by his side a little in front, at the hip — from where his shoulder is now)
    // (three ways of holding it, one into the next: the full grip; loosened — the glove sliding on the shaft, the fingers
    // opening, the shoulder out after it; off it. Mixed straight from the grip to his side, the glove hung a hand's
    // breadth off the shaft in mid-air for a third of every carry)
    const loose = clamp01(g.lowFree / GRIP_LOOSE), free0 = smooth(clamp01((g.lowFree - GRIP_LOOSE) / (1 - GRIP_LOOSE)));
    // (the hand coming off and back on over a moment of its own: the grip's narrower band took it off twice as fast)
    const now = this.handClock, fs = this.freeSm;
    let free = free0;
    if (fs && now !== undefined && now > fs.at && now - fs.at < .25) free = lerp(fs.v, free0, 1 - Math.exp(-(now - fs.at) / GRIP_FREE_EASE));
    this.freeSm = now !== undefined ? { at: now, v: free } : null;
    let low = g.low;
    if (free > 0) {
      const sh = new T.Vector3().setFromMatrixPosition(this.bones['UpperArm' + lowSd].matrixWorld).applyMatrix4(this.rootInv);
      const rest = sh.add(vec(lowSd === 'L' ? .12 : -.12, -.46, .14));
      // (never on top of the other glove: with the body turned — shielding the puck, the knob down by that hip — his
      // side was where the top hand holds the stick, and the two gloves came together on the knob like a bat's grip)
      const d = rest.clone().sub(g.top), dl = d.length();
      if (dl < .25) rest.copy(g.top).addScaledVector(dl > 1e-3 ? d.divideScalar(dl) : vec(lowSd === 'L' ? .7 : -.7, -.7, 0), .25);
      low = g.low.clone().lerp(rest, free);
    }
    this.holdOn(topSd, g.top, topPole, g.dir, 1);
    this.holdOn(lowSd, low, lowPole, g.dir, 1 - free, (1 - .4 * loose) * this.gripProfile.lowerWrap);
    if (this.armClearance && free < .1) {
      const palm = () => new T.Vector3().setFromMatrixPosition((this.gloveModel[lowSd]?.contact ?? this.gloveGrp[lowSd]!.children[0]).matrixWorld).applyMatrix4(this.rootInv);
      let best = low.clone(), error = palm().distanceTo(low);
      // Slide the lower glove up before letting it leave the shaft: a cross-body carry
      // needs a shorter grip than a windup. Do not pull a closed fist through the ribs.
      const retry = error > .1;
      if (retry) for (const by of [.04, .08, .12, .16, .2]) {
        const gap = low.distanceTo(g.top), travel = Math.min(by, gap - GRIP.near);
        if (travel <= 0) break;
        const at = low.clone().addScaledVector(g.dir, travel);
        this.holdOn(lowSd, at, lowPole, g.dir, 1, (1 - .4 * loose) * this.gripProfile.lowerWrap);
        const miss = palm().distanceTo(at);
        if (miss < error) { error = miss; best = at; }
        if (error < .08) break;
      }
      if (retry) this.holdOn(lowSd, best, lowPole, g.dir, 1, (1 - .4 * loose) * this.gripProfile.lowerWrap);
    }
  }
  /**
   * One hand onto the stick at `at` (character space): the arm solved, then the glove turned round the shaft — the
   * forearm rolling a little of the way, the wrist the rest (a fist round a stick: the shaft across the palm), and the
   * arm solved again with the fist's middle (not the wrist) on the shaft. `on` < 1: the hand coming off it.
   */
  private holdOn(sd: 'L' | 'R', at: T.Vector3, pole: T.Vector3, dir: T.Vector3, on: number, closed = 1) {
    const poleW = this.dirWorld(pole);
    this.arm(sd, this.world(at), poleW, on > .9);
    if (on <= .01 || !this.gloveGrp[sd]) return;
    this.wrap(sd, dir, on * closed);
    // the fist's middle on the shaft: the wrist back from it, along the fingers
    const hand = this.bones['Hand' + sd], fist = new T.Vector3().setFromMatrixPosition(((this.gloveModel[sd]?.contact ?? this.gloveGrp[sd]!.children[0]) as T.Object3D).matrixWorld);
    const off = fist.sub(new T.Vector3().setFromMatrixPosition(hand.matrixWorld));
    if (off.lengthSq() < 1e-6) return;
    off.setLength(FIST * on);
    this.arm(sd, this.world(at).sub(off), poleW, on > .9);
    this.wrap(sd, dir, on * closed, 1);
  }
  /** The glove turned round the shaft (character-space direction `dir`), weight `k`: the forearm rolls up to 45°, the wrist the rest (up to 80°). */
  private wrap(sd: 'L' | 'R', dir: T.Vector3, k: number, pass = 0) {
    const hand = this.bones['Hand' + sd], fore = this.bones['LowerArm' + sd], rest = this.restRig.get('Hand' + sd);
    if (!rest) return;
    const dW = this.dirWorld(dir.clone());
    const restInv = rest.quat.clone().invert();
    const gripAxis = () => Z.clone().applyQuaternion(restInv).applyQuaternion(wq(hand, new T.Quaternion())).normalize();
    // the roll about the forearm that best lines the grip up with the shaft (either way along it)
    const a = new T.Vector3().setFromMatrixPosition(hand.matrixWorld).sub(new T.Vector3().setFromMatrixPosition(fore.matrixWorld)).normalize();
    const g0 = gripAxis(), flat = (v: T.Vector3) => v.clone().addScaledVector(a, -v.dot(a));
    // (which way along it: the way it was last frame unless that is now plainly the wrong way round — chosen afresh
    // each frame, a grip square to the shaft flipped the glove over and back, the fist jumping from side to side)
    const dot0 = g0.dot(dW), was = this.wrapSign[sd];
    // (decided once a frame, on the first pass: the second pass deciding again from the glove the first pass had just
    // turned flipped it straight back — the forearm wrung half a turn and back in a frame)
    const sgn = pass > 0 && was !== 0 ? was : was !== 0 && dot0 * was > -.8 ? was : dot0 < 0 ? -1 : 1;
    this.wrapSign[sd] = sgn;
    // (and when it does turn the other way round, it turns: the grip's target swung round over WRAP_TURN through the
    // direction square to the forearm and the shaft — the fist turned over in one frame read as the hand jumping)
    const now = this.handClock;
    if (pass === 0 && was !== 0 && sgn !== was) {
      const t0 = this.wrapTurn[sd], u0 = t0 !== null && now !== undefined ? clamp01((now - t0) / WRAP_TURN) : 1;
      this.wrapTurn[sd] = now === undefined ? null : now - (1 - u0) * WRAP_TURN; // (a turn back mid-turn: from where it got to)
    }
    const tFull = sgn < 0 ? dW.clone().negate() : dW.clone();
    let tgtDir = tFull;
    const ts = this.wrapTurn[sd];
    if (ts !== null) {
      const u = now !== undefined ? clamp01((now - ts) / WRAP_TURN) : 1;
      if (u >= 1 || now === undefined || now < ts) this.wrapTurn[sd] = null;
      else {
        const sq = a.clone().cross(dW); if (sq.lengthSq() < 1e-6) sq.set(0, 1, 0).cross(dW); sq.normalize();
        const ph = Math.PI * smooth(u);
        tgtDir = tFull.clone().multiplyScalar(-Math.cos(ph)).addScaledVector(sq, Math.sin(ph)).normalize();
      }
    }
    const gp = flat(g0), want = flat(tgtDir);
    // (how well the roll is defined: none when the forearm runs along the shaft, or the grip along the forearm — the
    // roll there turned the glove about at random from frame to frame)
    const cond = smooth(clamp01((Math.min(gp.length(), want.length()) - .12) / .3));
    if (cond > 0) {
      gp.normalize(); want.normalize();
      // (round the same way as last frame when it is near half a turn either way: not flipping from one to the other)
      let roll = Math.atan2(gp.clone().cross(want).dot(a), gp.dot(want));
      const slot = sd + pass, pr = this.wrapRoll[slot] ?? roll;
      if (Math.abs(roll - pr) > Math.PI) roll -= 2 * Math.PI * Math.sign(roll - pr);
      if (Math.abs(roll) > 1.5 * Math.PI) roll -= 2 * Math.PI * Math.sign(roll);
      this.wrapRoll[slot] = roll;
      const fr = Math.max(-.8, Math.min(.8, roll * .45)) * k * cond;
      if (Math.abs(fr) > 1e-3) { this.rotWorld(fore, a, fr); }
    }
    // the wrist: the rest of the way (the least turn that puts the grip along the shaft)
    const g1 = gripAxis(), tgt = tgtDir;
    const ang = g1.angleTo(tgt);
    if (ang >= 1e-3) {
      const ax = g1.clone().cross(tgt).normalize();
      this.rotWorld(hand, ax, Math.min(ang, 1.4) * k);
    }
    if (pass === 0 && this.armClearance) {
      // Shaft alignment leaves rotation ABOUT that shaft unspecified. Use the
      // forearm approach as the second cue, before holdOn measures the palm
      // offset and solves the wrist again. Never add an unfiltered final twist.
      const fingers = X.clone().multiplyScalar(sd === 'L' ? 1 : -1)
        .applyQuaternion(restInv).applyQuaternion(wq(hand, new T.Quaternion()));
      const bias = (sd === this.topSd ? this.gripProfile.topRoll : this.gripProfile.lowRoll) * this.hand * sgn;
      // Keep the authored wrap cue of the late contact solver identical to this
      // pose-pass cue, so the displayed glove rolls to the same side of the hold.
      this.wrapBiasAt[sd] = { t: this.handClock ?? 0, v: bias };
      const roll = gripPalmRoll(tgtDir, fingers, a, bias) * k;
      if (Math.abs(roll) > 1e-4) this.rotWorld(hand, tgtDir, roll);
    }
  }
  /** A bone turned by `angle` about a world axis (its children with it). */
  private rotWorld(bone: T.Object3D, axisW: T.Vector3, angle: number) {
    const bw = wq(bone, new T.Quaternion()).premultiply(new T.Quaternion().setFromAxisAngle(axisW, angle));
    const pq = wq(bone.parent!, new T.Quaternion()).invert();
    bone.quaternion.copy(pq.multiply(bw)); bone.updateMatrixWorld(true);
  }

  /**
   * Skater pose. phase: stride phase (rad); amp 0..1 skating effort; shot: undefined, or time relative to
   * the release in shot units (-1 windup start, 0 puck leaves the blade, >0 follow-through, over at 1.9);
   * cheer 0..1 goal celebration (stick up).
   * opts.kind: what is released — shots (wrist, snap, slap, backhand, tip) or a pass;
   * opts.bank: lean into a turn (rad, + = toward the player's left); opts.reach: a puck point in character
   * space the blade should cup (weight opts.reachWeight 0..1), so a carried puck sits on the blade;
   * opts.deke: sideways stickhandling offset of the puck (m, + = his left) — shoulders and head sell the fake.
   * opts.check 0..1: a body check — low, the lead shoulder driven forward, stick down and tight;
   * opts.poke 0..1: a poke check — lunge with the stick shot out along the ice at arm's length.
   * opts.move/moveT: a named move and its progress 0..1 — a toe drag (the blade turned over pulls the puck back
   * to the skates and across), between the legs (forehand → through the feet → backhand), a spin-o-rama (low and
   * tucked, the turn itself is the group's yaw), a shot fake (a full windup that never comes down), a hip check
   * (hips swung into the man), a board pin (tall, chest and gloves on the man), a shoulder check, a stick lift
   * (the blade comes up under his stick), a stretch (reach: the stick shot out one-handed to a puck beyond the
   * blade, the body lunging after it); opts.stagger 0..1: knocked off balance after a hit — a wobble, arms out;
   * opts.fall: how he goes down (fallMotion.ts) — face first the hands out ahead to break it and the skates flying up
   * behind, on his back the arms thrown out and the legs up in front, over the hip the arm underneath out to the ice.
   * opts.down 0..1: on the ice after a fall (the group itself is tipped over by the caller) — knees bent, arms
   * thrown out to break the fall, the stick flung wide, the head up.
   * opts.shake 0..1: the right hand out for a handshake (the stick stays in the other one), shaking with opts.t;
   * opts.pump 0..1: a goal scorer's fist pump with the free (right) arm, in time with opts.t; opts.kneel 0..1:
   * down on one knee, sliding (the celebration after a goal).
   * After the final siren: opts.slump 0..1 — a loser's head down, shoulders sunk, the stick dragged; opts.noStick —
   * the stick gone (thrown away): the gloves at his sides, or both fists up with `cheer`; opts.trophy 0..1 — a Cup in
   * both hands, .5 at the chest, 1 high over his head (no stick; `cupPoint` is where the Cup goes).
   * Contact and traffic: opts.jolt — the way a hit knocked him (character space, x his left, z ahead) and how hard 0…1,
   * scaled by `stagger`: a catch step that way, the body thrown with it, a big one sideways puts a glove down on the ice;
   * opts.threat — where the nearest checker is (character space): protecting the puck turns his back or side to him,
   * low and wide, the puck out at arm's length on the far side, the near arm barring him off; opts.tight 0…1 — a man on
   * him with the puck: the stick in close, compact, the body leaning into him; opts.fallReach 0…1 — going down, the
   * stick shot out one-handed at the puck (opts.reach).
   * Shots: the weight goes from the back skate onto the front one (the back skate comes off the ice in the follow-
   * through), the hips open with the shoulders and the shaft flexes as the blade loads into the ice.
   * Standing about (the entrance, the post-match): opts.idle 0…1 — the weight going from one skate to the other, a
   * skate slid back and forth, the blade worked on the ice, breathing (opts.t the time, opts.seed his own rhythm);
   * opts.look — the head (and a little of the chest) turned that way (rad, + to his left); opts.tap 0…1 — the stick
   * tapped on the ice; opts.still 0…1 — the anthem: upright and quiet, the stick planted in front.
   * Everything is solved for a right shot and mirrored for a left one.
   */
  skate(phase: number, amp: number, shot?: number, cheer = 0, opts: { /** 0..1 a centre set for the draw (not the other skaters) */ faceoff?: number; faceoffTechnique?: 'forehand' | 'backhand'; receive?: number; bank?: number; reach?: T.Vector3 | null; reachWeight?: number; kind?: ReleaseKind; deke?: number; check?: number; poke?: number; move?: LiveMove; moveT?: number; stagger?: number; down?: number; shake?: number; pump?: number; kneel?: number; bump?: number; t?: number; stance?: LiveStance; stanceT?: number; handle?: number; now?: number; walk?: number; slump?: number; noStick?: boolean; trophy?: number; pitch?: number; pitchLift?: number; gait?: Gait; style?: SkateStyle; jolt?: { x: number; z: number; k: number } | null; threat?: T.Vector3 | null; tight?: number; fallReach?: number; fall?: FallState & { kind: FallKind; side: 1 | -1 }; fight?: FightPose & { foe: T.Vector3 | null; righty: boolean }; idle?: number; look?: number; tap?: number; still?: number; seed?: number } = {}) {
    const smoothArms = !this.kit.goalie && !this.kit.official && !opts.noStick && !(opts.trophy && opts.trophy > 0)
      && opts.move !== 'fight' && !opts.fall && (opts.down ?? 0) < .05;
    // Do not even regenerate targets while paused: that mutates warm-start / wrist
    // state and can make the first frame after unpausing differ from uninterrupted play.
    if (smoothArms && this.armMotion.isPaused(opts.now)) return;
    // A fully set centre waits in ONE coordinated body/arm/grip solution.
    // Re-running the discrete clearance/wrist searches with unchanged targets
    // makes them alternate branches, even when the physical player is still.
    const planted = smoothArms && opts.now !== undefined && (opts.faceoff ?? 0) > .995 && amp < .015
      && shot === undefined && !cheer && !opts.move && !opts.stance && !opts.reach && !opts.threat
      && !opts.down && !opts.stagger && !opts.pump && !opts.kneel && !opts.walk && !opts.idle
      && (!opts.gait || Math.max(opts.gait.oneHand, opts.gait.back, Math.abs(opts.gait.shuffle), Math.abs(opts.gait.cross), opts.gait.burst, opts.gait.stop) < .03)
      && !(opts.receive && opts.receive > .01)
      && Math.abs(opts.bank ?? 0) < .01 && !opts.check && !opts.poke && !opts.deke && !opts.handle;
    if (planted) {
      const now = opts.now!, technique = opts.faceoffTechnique ?? 'forehand', prev = this.plantedDraw;
      if (!prev || prev.technique !== technique || now < prev.at || now - prev.at > .25) {
        this.plantedDraw = { since: now, at: now, technique };
      } else {
        prev.at = now;
        // Allow the approach and shoulders to settle before holding anything.
        if (now - prev.since >= .65) {
          this.holdMotion(now);
          return;
        }
      }
    } else this.plantedDraw = null;
    this.reset();
    this.handClock = opts.now;
    const slump = smooth(clamp01(opts.slump ?? 0)), trophy = clamp01(opts.trophy ?? 0), noStick = !!opts.noStick || trophy > 0;
    this.armClearance = smoothArms;
    this.props(!noStick);
    const m = this.hand, kind = opts.kind ?? 'wrist';
    // walking on the skates (off the ice: out of the tunnel, over the bench floor): upright, a step with each foot
    const walk = smooth(clamp01(opts.walk ?? 0));
    const chk = smooth(clamp01(opts.check ?? 0)), poke = smooth(clamp01(opts.poke ?? 0));
    let bank = clamp01(Math.abs(opts.bank ?? 0) / .4) * .4 * Math.sign(opts.bank ?? 0) * (1 - cheer);
    const deke = (opts.deke ?? 0) * m; // in the right-shot frame
    // named moves: a bell over the move (in, hold, out) and its progress
    const mv = opts.move, mu = clamp01(opts.moveT ?? 0), bell = mv ? Math.sin(Math.PI * mu) : 0;
    const w = (k: LiveMove) => (mv === k ? bell : 0);
    const toe = w('toe'), btw = w('between'), spin = w('spin'), fake = w('fake'), hip = w('hip'), pin = w('pin'), lift = w('lift'), rch = w('reach');
    // infractions (see FoulMove): a quick rise into the act, held, then out (`fw` the envelope of each)
    const fw = (k: LiveMove) => (mv === k ? smooth(clamp01(mu / .22)) * (1 - smooth(clamp01((mu - .72) / .28))) : 0);
    const fHead = fw('fHead'), fElbow = fw('fElbow'), fKnee = fw('fKnee'), fSlash = fw('fSlash'), fHigh = fw('fHigh'), fTrip = fw('fTrip');
    const fHook = fw('fHook'), fHold = fw('fHold'), fCross = fw('fCross'), fBoard = fw('fBoard');
    let fRough = fw('fRough');
    const stag = clamp01(opts.stagger ?? 0), down = smooth(clamp01(opts.down ?? 0));
    // a jolt: knocked the way of the hit — the body goes with it, a catch step; a hard one sideways puts a glove on the ice
    const jo = opts.jolt, jw = jo ? clamp01(jo.k) * smooth(clamp01(stag * 1.8)) * (1 - down) : 0, jx = jo ? jo.x : 0, jz = jo ? jo.z : 0;
    const handIce = jo ? smooth(clamp01((jo.k - .6) / .3)) * smooth(clamp01(stag * 2.2)) * smooth(clamp01((Math.abs(jx) - .35) / .4)) * (1 - down) : 0;
    // (a directed jolt replaces most of the plain wobble)
    const wob = stag * Math.sin(stag * 18) * (1 - .7 * clamp01(jo?.k ?? 0));
    // the manager's goal celebrations (moveT over the whole of it): in quickly, held, out at the end
    const cw = (k: LiveMove) => (mv === k ? smooth(clamp01(mu / .25)) * (1 - smooth(clamp01((mu - .7) / .3))) : 0);
    const cArms = cw('cel1'), cBow = cw('cel2'), cSky = cw('cel3'), cEar = cw('cel4');
    const cStick = Math.max(cw('celStick'), cw('celStickPump')), cKnee = Math.max(cw('celKnee'), cw('celKneePump'));
    const cPump = Math.max(cw('celPump'), cw('celStickPump'), cw('celKneePump'));
    if (cArms > 0) cheer = Math.max(cheer, cArms);
    if (cPump > 0) opts = { ...opts, pump: Math.max(opts.pump ?? 0, cPump), t: (opts.now ?? 0) };
    if (cKnee > 0) opts = { ...opts, kneel: Math.max(opts.kneel ?? 0, cKnee) };
    // a fight: the gloves off, punches with the right (as roughing, harder), the left holding his jersey
    const fgt = mv === 'fight' ? smooth(clamp01(mu / .08)) : 0;
    // (the 3D match's choreography, fightMotion.ts: the gloves shaken off, the fists up, the jersey grabbed, hooks and
    // uppercuts at his head, the head snapped away by one that lands; without it the old loop of punches)
    const fp = mv === 'fight' ? opts.fight : undefined, fpX = fp ? (fp.righty ? 1 : -1) : 0;
    const fpk = fp?.punch ?? null, pExt = fpk ? fpk.ext * (fpk.kind === 'jab' ? .5 : 1) : 0, pCock = fpk ? fpk.cock : 0;
    // the shoulders into the punch (the punching side's shoulder forward), knocked round by one that lands
    const fgTwist = fp ? fpX * (.55 * pExt - .3 * pCock) - fp.hitSide * .3 * fp.hit * (fp.hitKind === 'upper' ? .3 : 1) : 0;
    // over him, holding on; rocked back by a punch (an uppercut the most); upright over the loser at the end
    const fgLean = fp ? .13 * fp.grab + .12 * pExt - .22 * fp.hit * (fp.hitKind === 'upper' ? 1.3 : .7) - .1 * fp.over + .06 * fp.drop : 0;
    const hitUp = fp && fp.hitKind === 'upper' ? fp.hit : 0, hitTurn = fp && fp.hitKind !== 'upper' ? fp.hit * fp.hitSide : 0;
    const kick = w('kick'), dive = mv === 'dive' ? smooth(clamp01(mu / .2)) : 0;
    // laid out in a dive (the caller pitches the whole figure forward by opts.pitch): flat on the chest, the legs
    // straight out behind, the head up — and the stick swept across the ice out in front to catch the puck
    const lay = dive * down;
    // a fall (not a dive): which way, how far into it; the rebound off the ice, the limbs coming to rest after it
    const fo = opts.fall, fkd = fo && lay < .01 ? fo.kind : null;
    const fF = fkd === 'front' ? down : 0, fB = fkd === 'back' ? down : 0, fS = fkd === 'side' ? down : 0;
    const fSeed = fo?.seed ?? .5, fImp = fo?.impact ?? 0, fSet = fo?.settle ?? 0, fSide = fo?.side ?? 1;
    fRough = Math.max(fRough, fp ? 0 : fgt);
    const fArm = Math.max(fHead, fElbow, fHold, fRough);
    // held stances (the played match): blocking — down on one knee, the stick flat across; a one-timer — the stick
    // cocked; calling for the puck — the blade tapping the ice; vision — wide, the stick out in front; hustle — leaning
    // into a burst; the manager's stickhandling turns the shoulders with the puck
    const stw = smooth(clamp01(opts.stanceT ?? 0)), st = opts.stance;
    // where the checker is: his side (character x, + = his left) and how far behind; the side in the right-shot frame
    // (eased over time: the nearest checker changes from one man to another in a frame, and the puck's side, the body
    // and the barring arm all jumped with it)
    const thE = this.easeThreat(opts.threat, opts.now), thr = thE?.v ?? null, thK = thE?.k ?? 0;
    const automaticProtection = !st && !opts.move && shot === undefined && !cheer && !(opts.faceoff && opts.faceoff > 0)
      && (opts.reachWeight ?? 0) >= .99 ? pressureProtection(thr) * thK : 0;
    const carryDt = this.carryMotion.begin(opts.now);
    const prot = this.carryMotion.scalar('protection', st === 'protect' ? stw : automaticProtection, carryDt, 4);
    const thrD = thr ? Math.hypot(thr.x, thr.z) || 1 : 1, tSide = thr ? thr.x / thrD : 0, tNear = thr ? thK * (1 - smooth((thrD - 1.1) / 1.8)) : 0;
    const tSideR = tSide * m, tSgn = Math.sign(tSideR) || 1, tLat = smooth(clamp01(Math.abs(tSide) / .6)) * thK, pDir = thr ? prot * thK : 0;
    const armBar = pDir * tLat * tNear;
    const tight = smooth(clamp01(opts.tight ?? 0)) * (1 - prot) * (1 - walk);
    const fallReach = smooth(clamp01(opts.fallReach ?? 0)) * (opts.reach ? 1 : 0);
    const brd = st === 'board' ? stw : 0, swp = st === 'sweep' ? stw : 0;
    const blk = Math.max(st === 'block' ? stw : 0, dive), ot = st === 'oneTimer' ? stw : 0, call = st === 'call' ? stw : 0, vis = st === 'vision' ? stw : 0, hus = st === 'hustle' ? stw : 0;
    // Blocking/one-timer poses own the stick; carrying input must not twist it through that pose.
    const hdl = Math.max(-1, Math.min(1, opts.handle ?? 0)) * (1 - blk) * (1 - ot), shove = w('push'), now = opts.now ?? 0;
    const kneel = Math.max(smooth(clamp01(opts.kneel ?? 0)), (st === 'block' ? stw : 0) * .9);
    // (leaning: with a jolt, and into the checker when he shields the puck or has a man on him)
    bank += jx * jw * .34 + Math.sign(jx) * handIce * .3 + tSide * (pDir * .2 + tight * .12) * tNear;
    // plain skating (skateGait.ts): an explosive start, a hard stop, backwards, a shuffle, crossovers, one hand off
    // the stick — none of it while he walks, lies on the ice, kneels, blocks or fights
    const gt = opts.gait ?? NO_GAIT, sty = opts.style, plain = (1 - walk) * (1 - down) * (1 - kneel) * (1 - fgt) * (1 - cheer);
    // standing about: alive (fades out as he skates off); still for the anthem
    const stl = smooth(clamp01(opts.still ?? 0)), idl = smooth(clamp01(opts.idle ?? 0)) * plain * (1 - clamp01(amp * 3)), sd = opts.seed ?? 0, it = opts.t ?? 0;
    const fid = idl * (1 - .85 * stl), lk = Math.max(-1.2, Math.min(1.2, opts.look ?? 0)), tp = smooth(clamp01(opts.tap ?? 0));
    const sway = Math.sin(it * .55 + sd * 6.28), breath = Math.sin(it * 1.7 + sd * 3);
    const gBurst = smooth(clamp01(gt.burst)) * plain, gStop = smooth(clamp01(gt.stop)) * plain, gSS = gt.stopSide, gBack = smooth(clamp01(gt.back)) * plain;
    const gShuf = Math.max(-1, Math.min(1, gt.shuffle)) * plain, gCross = Math.max(-1, Math.min(1, gt.cross)) * plain, gOne = smooth(clamp01(gt.oneHand)) * plain;
    // carrying the puck (the blade on it in front of him): the bottom shoulder dropped over the stick and turned a
    // little in toward it — near enough the shaft for the bottom hand to stay on it as he handles the puck from side to
    // side (with the arms this short it let go of it most of the time); not with the puck in by his skates, where the
    // stick stands up and the top hand needs that shoulder where it is
    // The carry stance fades into the windup and returns during recovery. Switching
    // it off as soon as a shot exists snaps the shoulders before the stick even loads.
    // A pass, saucer or deflection keeps the working carry shoulder: applying a
    // full shot's unwind pulls the lower glove off during an otherwise short sweep.
    const carryBlend = shot === undefined || kind === 'pass' || kind === 'saucer' || kind === 'tip'
      ? 1 : shot < 0 ? 1 - smooth((shot + 1) / .65) : smooth((shot - 1.1) / .8);
    const carryK = this.armClearance && opts.reach && !cheer ? smooth(clamp01(opts.reachWeight ?? 0)) : 0;
    const carryTarget = opts.reach ? carryK * smooth(clamp01((opts.reach.z - .5) / .25)) : 0;
    // Pickup/loss and a puck pulled back toward the skates can all change this
    // target in one tick. Ease the shoulders, not the physical puck position.
    // Special poses own the whole body; never carry stale momentum into a fall.
    if (!this.armClearance) this.carryMotion.reset();
    // The draw lowers hips and shoulders together. Ease into/out of the full
    // stance; ordinary carry lean must not stack on top when the puck drops.
    const faceoff = this.armClearance ? this.carryMotion.scalar('faceoff', smooth(clamp01(opts.faceoff ?? 0)), carryDt, 4) * plain : 0;
    const carryLean = this.armClearance
      ? this.carryMotion.scalar('lean', carryTarget, carryDt, 4) * carryBlend * (1 - faceoff)
      : 0;
    // A hockey-ready stance exists WITHOUT a puck target as well. An upright
    // idle torso made the lower arm reach from chest height and collapsed the
    // grip. Lower hips and bring the shoulder girdle over the working hands.
    const readyTarget = (1 - smooth(clamp01(amp / .3))) * (1 - carryK) * (1 - gOne)
      * (1 - Math.max(chk, poke, blk, ot, pin, lift, shove, prot, brd, swp, call, vis, hus, rch))
      * (1 - faceoff) * carryBlend * (noStick ? 0 : 1);
    const ready = this.armClearance ? this.carryMotion.scalar('ready', readyTarget, carryDt, 2)
      * plain * (1 - walk) * (1 - faceoff) : 0;
    // Deeper knee bend on a hard stride, a little bob with every push.
    const crouch = lerp(.1 + .07 * amp + .012 * amp * Math.cos(phase * 2), .02, cheer) * (1 - walk) + walk * walkCrouch(phase) + Math.abs(bank) * .08 + Math.abs(deke) * .06 + chk * .1 + poke * .07
      + toe * .08 + btw * .16 + spin * .12 + hip * .14 - pin * .04 + lift * .05 - stag * .03 + rch * .14 + down * .22 * (1 - lay) - lay * .06 + kneel * .42
      + ot * .06 + vis * .08 + hus * .04 + Math.abs(hdl) * .05 + shove * .05 + prot * .1 + brd * .2 + swp * .12 + cStick * .2 + fgt * .06 - kick * .04
      - fHead * .05 + fTrip * .14 + fKnee * .05 + fHook * .05 + fCross * .04 + fBoard * .06 - fRough * .03
      + gBurst * .08 + gStop * .2 + gBack * .12 + Math.abs(gShuf) * .07 + (sty ? sty.low * .04 * (1 - walk) : 0)
      + pDir * .08 + tight * .05 + jw * .1 + handIce * .26 + faceoff * .18 + carryLean * .04 + ready * .07
      - stl * idl * .05 + idl * .012 * breath + fid * .02 * Math.max(0, Math.sin(it * .37 + sd * 9));
    // Shot profile: load (stick back, shoulders closed), whip through the puck, follow through.
    const s = shot === undefined ? -9 : shot;
    // a shot fake: the windup comes up and is held, the puck stays on the blade
    const load = Math.max(s < -1 ? 0 : s < -.35 ? smooth((s + 1) / .65) : s < 0 ? 1 - smooth((s + .35) / .35) : 0, smooth(Math.min(1, fake * 1.4)));
    const follow = s < 0 ? 0 : s < .5 ? smooth(s / .5) : 1 - smooth((s - 1.1) / .8);
    const size = kind === 'pass' ? .55 : kind === 'saucer' ? .65 : kind === 'tip' ? .3 : kind === 'slap' ? 1.25 : 1;
    const back = kind === 'backhand';
    // the weight: onto the back skate in the load, over onto the front one through the release (right-shot frame: the
    // back skate is on the forehand side, −x; a backhand the other way round); `shift` + = toward the front skate
    const receiving = this.armClearance ? smooth(clamp01(opts.receive ?? 0)) * (1 - Math.max(load, follow)) : 0;
    const shotW = kind === 'pass' || kind === 'tip' ? .4 : 1, shift = (-.8 * load + follow) * Math.min(1.15, size) * shotW * (back ? -1 : 1);
    // Move the shoulder girdle with the working hands rather than widening
    // only the gloves. The draw uses a larger, eased shift toward the top side.
    this.rig.position.set(.035 * Math.sin(phase) * lerp(amp, .7, walk) * (1 - cheer) * (1 - gStop) + bank * .1 + (opts.deke ?? 0) * .12 + wob * .08 + hip * .12 * m + gShuf * .05
      + (carryLean * .07 + faceoff * .1) * m + shift * .085 * m + jx * jw * .1 + fid * .045 * sway, LIFT - crouch, -gStop * .06 + jz * jw * .08 + carryLean * CARRY_BODY * (1 - Math.max(load, follow)));
    // a body check turns the lead shoulder (the one away from the stick) into the man; a poke reaches with the top hand
    // Keep the lower shoulder in both arms' working range. Full closed-chest
    // windup shared by wrist/snap/slap retracted it until a two-hand grip became
    // unreachable. Slap still has the overhead backswing; hips load separately.
    const twist = ((back ? .45 : kind === 'wrist' ? .4 : kind === 'slap' ? .15 : kind === 'snap' ? .25 : -.55) * load + (back ? -.4 : .4) * follow) * size + deke * .5 + chk * .5 - poke * .3 + (carryLean * CARRY_TWIST + faceoff * .4 + ready * .14) * (1 - walk)
      + toe * .3 + (mv === 'between' ? Math.sin(2 * Math.PI * mu) * .35 : 0) + hip * .9 + pin * .35 + wob * .3 - rch * .45
      - ot * .4 + hdl * .22 * m - prot * .55 * (1 - pDir) - pDir * tSgn * .75 * tLat + brd * .25 + cBow * .5 - tight * tSgn * .2 * tNear
      // the free arm's shoulder driven into the man (head, elbow, punches), the stick swung across (slash, trip)
      - (fHead * .55 + fElbow * .5 + fRough * (.3 + .25 * Math.sin(now * 9))) + fSlash * .3 + fTrip * .35 - fHook * .2
      + fgTwist * m;
    const lean = lerp(lerp(.2 + .14 * amp, .07, walk) + .1 * load * size, -.05, cheer) + chk * .22 + poke * .28 + btw * .25 + spin * .2 + toe * .1 - pin * .05 + lift * .18 - stag * .35 + rch * .42 - (fkd ? fF * .2 + fS * .3 - fB * .3 * (1 - .8 * fSet) : down * .45) * (1 - lay) - lay * .08
      - blk * .2 * (1 - lay) + vis * .06 + hus * .16 + shove * .22 + Math.abs(hdl) * .08 + prot * .12 + brd * .3 + swp * .2 + cStick * .1 - cSky * .1 - cEar * .05
      + fHead * .12 + fElbow * .06 + fTrip * .3 + fHook * .14 + fCross * .24 + fBoard * .3 - fHold * .04 + fRough * .04 + fSlash * .1 + slump * .26 + fgLean
      // a start: far forward over the toes; a stop: back against it, the skates out ahead; backwards: upright, sitting
      + gBurst * .62 - gStop * .3 - gBack * .12
      // a jolt from behind throws him forward, from the front back; over the front skate in a shot's follow-through
      + jz * jw * .42 + Math.max(0, shift) * .08 + tight * .06
      // his own style: a speed man leans into it, a power forward stands taller
      + (sty ? sty.lean * .12 * amp * plain - Math.max(0, -sty.low) * .05 * plain : 0)
      // standing about: breathing; for the anthem upright
      + idl * .018 * breath - stl * idl * .1
      // both hands on the stick, the blade on the ice: over it (the bottom hand gets down the shaft)
      + .2 * plain * (1 - walk) * (noStick ? 0 : 1) + faceoff * .65 + carryLean * .1 + ready * .16;
    // Shoulders counter-rotate the stride a little (real skaters swing the upper body against the legs).
    const swing = .07 * lerp(amp, 1.2, walk) * Math.sin(phase) * (1 - load) * (1 - follow) * (1 - cheer) * (1 + 1.6 * hus) * (1 - blk);
    // a stop: the hips (and the legs with them) turned across the way he slides, the shoulders kept square to it
    // the hips open with the shot (and come round with the shoulders), turn across in a stop
    const hipTurn = gSS * gStop * .8 + ((back ? .28 : -.32) * load + (back ? -.3 : .34) * follow) * Math.min(1, size) * shotW * m
      - pDir * tSgn * .4 * tLat * m // (shielding: the hips come round too, the back to the checker)
      + fid * .09 * Math.sin(it * .55 + sd * 6.28 + 1.1) + lk * idl * .08;
    if (hipTurn !== 0) this.turn('Hips', _t1.setFromAxisAngle(Y, hipTurn));
    this.turn('Abdomen', _q2.setFromAxisAngle(Y, -gSS * gStop * .7).multiply(_t1.setFromAxisAngle(Z, -bank * .45 - (opts.deke ?? 0) * .25 - hip * .35 * m + wob * .2 - Math.sign(jx) * handIce * .42)).multiply(_t2.setFromAxisAngle(X, lean * .55 + carryLean * CARRY_FWD * .5 * (1 - walk))));
    this.turn('Torso', _t1.setFromAxisAngle(Y, (twist * .6 + swing) * m).multiply(_t2.setFromAxisAngle(X, lean * .3 + carryLean * CARRY_FWD * .3 * (1 - walk))).multiply(_q.setFromAxisAngle(Z, -bank * .35 - Math.sign(jx) * handIce * .3 + (carryLean * CARRY_BEND + faceoff * .3 + ready * .25) * m * (1 - walk))));
    this.turn('Chest', _t1.setFromAxisAngle(Y, (twist * .4 + swing * .6) * m + lk * .22).multiply(_t2.setFromAxisAngle(X, lean * .25 + carryLean * CARRY_FWD * .2 * (1 - walk))));
    // the head stays on the play: it turns back against the shoulders (and sells a deke the other way)
    this.turn('Neck', _t1.setFromAxisAngle(X, -lean * .8 - carryLean * CARRY_FWD * .8 * (1 - walk) + slump * .72 - lay * .75 - stl * idl * .1 - fF * .6 + fB * .55 - hitUp * .6).multiply(_t2.setFromAxisAngle(Z, bank * .5 + fS * fSide * .35 + hitTurn * .25)).multiply(_q.setFromAxisAngle(Y, -twist * .55 * m - deke * .4 * m + lk * .6 - hitTurn * .6)));
    this.syncRoot();
    this.root.updateMatrixWorld(true);
    const feet: [T.Vector3, T.Vector3] = [vec(0, 0, 0), vec(0, 0, 0)], yaw: [number, number] = [0, 0];
    const brace = (follow + load) * Math.min(1, size);
    [1, -1].forEach((side, i) => {
      const ph = phase + (i ? Math.PI : 0), push = Math.max(0, Math.sin(ph)), backS = Math.sin(ph);
      // Push out to the side and back, recover low and forward; the inside skate carries the turn.
      const wide = (.17 + .2 * push * amp) * side + brace * .07 * side + bank * .12 + (btw * .14 + hip * .1 + pin * .06 + stag * .08 + down * .14 + rch * .08 + vis * .08 + pDir * .1 + tight * .04) * side;
      const lift = .065 * amp * smooth(Math.max(0, -Math.sin(ph + .5)));
      feet[i].set(wide * (1 + (sty ? sty.wide * .18 : 0)), .023 + LIFT * .2 + lift, .08 - .28 * amp * backS);
      yaw[i] = side * (.1 + .32 * amp * push) + bank * .3;
      const ice = .023 + LIFT * .2;
      // the start: short, quick, V-shaped pushes on the toes, the skates turned well out, high off the ice coming back
      if (gBurst > 0) { feet[i].lerp(vec(side * (.21 + .12 * push), ice + .1 * smooth(Math.max(0, -Math.sin(ph + .5))), .02 - .2 * backS), gBurst); yaw[i] = lerp(yaw[i], side * (.6 + .2 * push), gBurst); }
      // crossovers: the outside skate lifted over in front of the inside one, the inside one pushing out under him
      if (gCross !== 0) {
        const c = Math.sign(gCross), cw2 = Math.abs(gCross), rec = smooth(Math.max(0, -Math.sin(ph + .3)));
        if (side === -c) feet[i].lerp(vec(side * .17 + c * .32 * rec, ice + .1 * rec, .1 + .12 * rec - .2 * push), cw2);
        else feet[i].lerp(vec(side * .16 - c * .3 * push, ice + .03 * rec, .1 - .1 * backS), cw2);
        feet[i].x -= c * .08 * cw2; yaw[i] = lerp(yaw[i], c * .35, cw2);
      }
      // the stop: both skates turned across, one out ahead of the other, the blades scraping the ice
      if (gStop > 0) { const front = side === -gSS; feet[i].lerp(vec((front ? -.02 : .06) * gSS, ice, front ? .46 : 0), gStop); yaw[i] = lerp(yaw[i], gSS * 1.45, gStop); }
      // backwards: C-cuts — each skate pushed out in an arc and pulled back in under him, toes in
      if (gBack > 0) { const c = Math.max(0, Math.sin(ph)), a2 = Math.max(.4, amp); feet[i].lerp(vec(side * (.19 + .14 * c * a2), ice + .04 * smooth(Math.max(0, -Math.sin(ph))), .06 + .14 * Math.cos(ph) * a2), gBack); yaw[i] = lerp(yaw[i], -side * .3 * c, gBack); }
      // a shuffle: wide, low side steps, the skates never crossing
      if (gShuf !== 0) { const sw = Math.abs(gShuf), sp2 = Math.sin(ph); feet[i].lerp(vec(side * (.25 + .07 * sp2), ice + .06 * Math.max(0, sp2), .06), sw); yaw[i] = lerp(yaw[i], side * .2, sw); }
      // a catch step: the skate on the side he is knocked to goes out that way, the other one braces
      if (jw > 0) { const lead = Math.sign(jx) === side; feet[i].x += jx * jw * (lead ? .26 : .06); feet[i].z += jz * jw * (lead ? .22 : -.06); feet[i].y += (lead ? .05 : 0) * jw * Math.sin(Math.PI * clamp01(stag)); }
      // The draw is a planted, wide base, not a skating stride with the stick
      // pointed at the dot. A slight stagger leaves room to sweep the puck back.
      if (faceoff > 0) { feet[i].lerp(vec(side * .34, ice, side * m * .1), faceoff); yaw[i] = lerp(yaw[i], side * .26, faceoff); }
      // the shot's follow-through: the back skate comes off the ice and trails (the weight all on the front one)
      const backSide = -m * (back ? -1 : 1);
      if (follow > 0 && side === backSide && kind !== 'pass' && kind !== 'tip') { const u = follow * Math.min(1, size) * (1 - gStop) * (1 - kneel); feet[i].y += .1 * u; feet[i].z -= .14 * u; feet[i].x -= side * .05 * u; }
      // on one knee: the left skate planted ahead, the right shin flat on the ice behind
      if (kneel > 0) feet[i].lerp(i ? vec(-.16, .1, -.62) : vec(.2, .023 + LIFT * .2, .38), kneel);
      if (walk > 0) { const wf = walkFoot(ph, side); feet[i].lerp(wf.foot, walk); yaw[i] = lerp(yaw[i], wf.yaw, walk); }
      // a kick of the puck: the right skate swung forward and across under the body, then back
      if (kick > 0 && i === 1) { feet[i].lerp(vec(-.02, .07, .48), kick); yaw[i] = lerp(yaw[i], .7, kick); }
      // board play: wide, low, the skates working the puck between them
      if (brd > 0) feet[i].x += side * .1 * brd;
      // riding the stick: the skates together, gliding
      if (cStick > 0) feet[i].lerp(vec(side * .14, .023 + LIFT * .2, i ? -.12 : .12), cStick);
      // a knee: the leg on the man's side swung out, the knee first, the skate off the ice
      if (fKnee > 0 && i === 1) { feet[i].lerp(vec(-.46, .3, .22), fKnee); yaw[i] = lerp(yaw[i], -.6, fKnee); }
      // laid out: the legs straight, a little apart, the skates trailing (toes down on the ice)
      if (lay > 0) { feet[i].lerp(vec(side * .2, .03, -.12), lay); yaw[i] = lerp(yaw[i], side * .15, lay); }
      // falling: the legs go with the body, not planted — face first the knees bend and the skates fly up behind him
      // (one higher), on his back they are thrown up in front and come down (one knee stays up), over the hip scissored
      // (the top leg forward); a little kick as he hits the ice
      if (fkd) {
        const hi = (side > 0) === (fSeed > .5) ? 1 : .55, kickI = .06 * fImp;
        if (fF > 0) feet[i].lerp(vec(side * (.19 + .06 * hi), .34 + .16 * hi - .12 * fSet + kickI, -.4 - .14 * hi + .06 * fSet), fF);
        if (fB > 0) feet[i].lerp(vec(side * (.22 + .06 * hi), .3 + (.12 + .2 * hi) * fSet, .66 - (.3 + .22 * hi) * fSet + kickI), fB);
        if (fS > 0) { const top = side === fSide; feet[i].lerp(vec(side * .14, .22 + (top ? .1 : 0), top ? .38 + kickI : -.18), fS); }
        yaw[i] = lerp(yaw[i], side * (.25 + .2 * hi), down);
      }
      // standing about: now and then a skate slid forward and back on the ice, the weight going onto the other one
      if (fid > 0) { const sl = Math.max(0, Math.sin(it * .8 + sd * 4 + i * Math.PI)); feet[i].z += fid * .12 * sl * sl; feet[i].x += fid * .025 * sway * side; }
    });
    const knee = fKnee > 0 ? vec(-1, .1, .7) : vec(-.25, -.1, 1);
    this.legs(feet, [vec(.25, -.1, 1), knee], yaw);
    // Stick (right-shot frame): blade on the ice at the forehand side, ≈1 m ahead, 0.55 m right.
    let carry = vec(-.52 + .07 * Math.sin(phase) * amp + deke * .55, .0, .98), carryTop = vec(.1 + deke * .2, 1.02 - crouch, .3 + ready * .06);
    // his own style of carrying it: a dangler far out in front and wide, the blade flat; a power forward in close with
    // the blade riding a little off the ice; a stay-at-home defenceman the long stick out in the lane
    if (sty && plain > 0) {
      const cw = plain * (1 - walk), c = sty.carry * cw, bl = Math.max(0, sty.blade) * cw * (1 - gBack);
      carry = vec(carry.x - .16 * Math.max(0, c), carry.y + .1 * bl, carry.z + .34 * c);
      carryTop = vec(carryTop.x, carryTop.y + .03 * bl, carryTop.z + .14 * c);
    }
    // walking: the stick carried low in front, the blade off the floor, swinging a little with the steps
    if (walk > 0) { carry = mixV(carry, vec(-.42, .16, .74 + .06 * Math.sin(phase)), walk); carryTop = mixV(carryTop, vec(.12, .98 - crouch, .24), walk); }
    // backwards (a defenceman's gap): the stick out in front along the ice in the top hand, taking away the lane
    if (gBack > 0) { carry = mixV(carry, vec(-.3, 0, 1.4), gBack * .8); carryTop = mixV(carryTop, vec(.06, .95 - crouch, .5), gBack * .8); }
    // a stop: the stick lifted a little off the ice to the side, out of the way of the skates
    if (gStop > 0) { carry = mixV(carry, vec(-.62, .12, .78), gStop * .7); carryTop = mixV(carryTop, vec(.14, 1.02 - crouch, .26), gStop * .7); }
    const reachW = opts.reach ? clamp01(opts.reachWeight ?? 0) : 0;
    if (reachW > 0 && opts.reach) {
      // The blade's middle goes onto the puck: heel a little behind and to the forehand side of it.
      const r = opts.reach, rx = r.x * m;
      const target = vec(Math.max(-1.05, Math.min(.6, rx - .04)), 0, Math.max(.35, Math.min(1.45, r.z - .1)));
      carry = mixV(carry, target, smooth(reachW));
      carryTop = mixV(carryTop, vec(.1 + target.x * .25, 1.02 - crouch, .22 + target.z * .1), smooth(reachW) * .6);
    }
    if (faceoff > 0) {
      const backDraw = opts.faceoffTechnique === 'backhand';
      const readyBlade = vec(backDraw ? .12 : -.3, 0, .9);
      // Set beside the dot, then contest the dropped puck without snapping
      // across the centreline and switching to the far-side elbow solution.
      if (opts.reach) readyBlade.lerp(vec(Math.max(-.6, Math.min(.3, opts.reach.x * m - .22)), 0, Math.max(.6, Math.min(1.1, opts.reach.z - .08))), smooth(reachW));
      carry = mixV(carry, readyBlade, faceoff);
      // Keep the upper wrist ahead of the chest. The old rearward cue made
      // the late contact solver shorten the .44 m draw grip to ~.315 m.
      carryTop = mixV(carryTop, vec(backDraw ? .1 : .24, .94 - crouch, .4), faceoff);
    }
    if (chk > 0) { carry = mixV(carry, vec(-.38, 0, .62), chk); carryTop = mixV(carryTop, vec(.05, .95 - crouch, .28), chk); }
    if (poke > 0) { carry = mixV(carry, vec(-.25, 0, 1.85), poke); carryTop = mixV(carryTop, vec(.05, .98 - crouch, .78), poke); }
    if (mv === 'toe') {
      // the toe turned over the puck: pulled back in to the skates, then dragged across to the backhand side
      const pull = smooth(mu / .55), across = smooth((mu - .45) / .45);
      carry = mixV(carry, vec(lerp(-.55, .38, across), 0, lerp(.95, .5, pull) + across * .15), Math.min(1, bell * 1.6));
      carryTop = mixV(carryTop, vec(.05, .95 - crouch, .3), toe);
    } else if (mv === 'between') {
      // forehand → between the skates (blade almost under him) → out on the backhand
      const x = mu < .5 ? lerp(-.55, 0, smooth(mu / .5)) : lerp(0, .45, smooth((mu - .5) / .5)), z = lerp(.95, .05, Math.sin(Math.PI * mu));
      carry = mixV(carry, vec(x, 0, z), Math.min(1, bell * 2));
      carryTop = mixV(carryTop, vec(.08, .8 - crouch, .12), btw);
    } else if (spin > 0) {
      // tucked in tight while he turns, the puck on the forehand close to the skates
      carry = mixV(carry, vec(-.5, 0, .5), spin); carryTop = mixV(carryTop, vec(.1, .95 - crouch, .22), spin);
    } else if (mv === 'shoulder' || hip > 0) {
      carry = mixV(carry, vec(-.45, 0, .5), Math.max(chk, hip)); carryTop = mixV(carryTop, vec(.1, .95 - crouch, .2), hip);
    } else if (pin > 0) {
      // up against the man on the boards: the stick held across in front, gloves at chest height
      carry = mixV(carry, vec(-.55, .7, .7), pin); carryTop = mixV(carryTop, vec(.45, 1.15 - crouch, .5), pin);
    } else if (lift > 0) {
      // the blade under his stick and up
      const up = smooth(mu / .5);
      carry = mixV(carry, vec(-.2, .05 + .4 * up, 1.35), lift); carryTop = mixV(carryTop, vec(.05, .82 - crouch, .55), lift);
    }
    if (shove > 0) {
      // a push check: the stick held across in both hands at the chest, shoved out into the man
      carry = mixV(carry, vec(-.95, .92 - crouch, .5 + .3 * shove), Math.min(1, shove * 1.5)); carryTop = mixV(carryTop, vec(.38, .98 - crouch, .38 + .3 * shove), Math.min(1, shove * 1.5));
    }
    if (blk > 0) {
      // down to block: the stick laid flat across in front, the shaft low
      carry = mixV(carry, vec(-.85, .02, .5), blk); carryTop = mixV(carryTop, vec(.38, .5, .42), blk);
    }
    if (ot > 0) {
      // a one-timer coming: the stick wound up high behind him (a slap shot's backswing), ready to swing through
      carry = mixV(carry, vec(-.72, 1.3, -.45), ot); carryTop = mixV(carryTop, vec(.12, 1.06 - crouch, .26), ot);
    }
    if (idl > 0) {
      // standing about: the blade worked on the ice (a slow sweep side to side); for the anthem planted in front
      carry = vec(carry.x + fid * .14 * Math.sin(it * .9 + sd * 3), carry.y, carry.z + fid * .1 * Math.sin(it * .6 + sd * 5));
      carry = mixV(carry, vec(-.32, 0, .62), stl * idl); carryTop = mixV(carryTop, vec(.06, 1.08 - crouch, .22), stl * idl);
    }
    if (tp > 0) {
      // tapping the stick on the ice (for a teammate, after the anthem)
      const tap = Math.pow(Math.max(0, Math.sin(it * 8.5 + sd)), 2);
      carry = mixV(carry, vec(-.48, .2 * tap, .9), tp); carryTop = mixV(carryTop, vec(.1, 1.04 - crouch, .3), tp);
    }
    if (call > 0) {
      // «Пас!»: the blade tapping the ice
      const tap = Math.pow(Math.max(0, Math.sin(now * 13)), 2);
      carry = mixV(carry, vec(-.5, .16 * tap, .95), call); carryTop = mixV(carryTop, vec(.1, 1.05 - crouch, .32), call);
    }
    if (vis > 0) {
      // the defensive stance: the stick out in front on the ice, in the lane
      carry = mixV(carry, vec(-.3, 0, 1.38), vis); carryTop = mixV(carryTop, vec(.06, .98 - crouch, .52), vis);
    }
    if (hus > 0) {
      // a burst: the stick in close, swinging with the stride
      carry = mixV(carry, vec(-.45 + .12 * Math.sin(phase), .05, .75), hus * .7); carryTop = mixV(carryTop, vec(.14, 1.0 - crouch, .22), hus * .6);
    }
    if (prot > 0) {
      // protecting the puck: the stick out wide on the forehand side, the body (the lead shoulder) turned into the man;
      // knowing where the checker is: the puck at arm's length on the side away from him (forehand or backhand), in
      // front when he is right behind
      let pc = vec(-1.0, 0, .62), pt = vec(.06, .96 - crouch, .22);
      if (thr) {
        const side = tSgn > 0 ? vec(-1.15, 0, .58) : vec(.66, 0, .66), sideT = tSgn > 0 ? vec(-.12, .95 - crouch, .3) : vec(.02, .95 - crouch, .34);
        pc = mixV(vec(-.42, 0, 1.15), side, tLat); pt = mixV(vec(.06, .95 - crouch, .4), sideT, tLat);
      }
      carry = mixV(carry, pc, prot); carryTop = mixV(carryTop, pt, prot);
    }
    if (tight > 0) {
      // traffic: the stick in close and short, the puck in his feet
      carry = mixV(carry, vec(-.4, 0, .64), tight * .85); carryTop = mixV(carryTop, vec(.1, .97 - crouch, .2), tight * .7);
    }
    if (brd > 0) {
      // on the boards: the blade down in his skates, the shaft almost upright, his body over the puck
      carry = mixV(carry, vec(-.18, 0, .32), brd); carryTop = mixV(carryTop, vec(.1, .92 - crouch, .3), brd);
    }
    if (swp > 0) {
      // a stick sweep: the blade flat on the ice in a wide arc in front, side to side
      const sw = Math.sin(now * 8.5);
      carry = mixV(carry, vec(-.35 + .8 * sw, 0, 1.25 - .25 * Math.abs(sw)), swp); carryTop = mixV(carryTop, vec(.05 + .1 * sw, .9 - crouch, .45), swp);
    }
    if (kick > 0) { carry = mixV(carry, vec(-.6, .02, .7), kick * .7); }
    if (fgt > 0) {
      // the gloves are off: the stick dropped at his feet
      carry = mixV(carry, vec(-.9, 0, .1), fgt); carryTop = mixV(carryTop, vec(-.2, .03, 1.1), fgt);
    }
    if (cStick > 0) {
      // riding the stick like a horse: the shaft between the legs, the blade on the ice behind, the knob out in front
      carry = mixV(carry, vec(-.05, 0, -.75), cStick);
      // Bring the blade round the outside of the skates, not straight through both legs.
      carry.x -= .65 * Math.sin(Math.PI * cStick);
      carryTop = mixV(carryTop, vec(.0, .78 - crouch, .45), cStick);
    }
    if (cBow > 0) {
      // the bow and arrow: the stick held out level in front like a bow
      carry = mixV(carry, vec(.45, 1.35 - crouch, .75), cBow); carryTop = mixV(carryTop, vec(-.25, 1.3 - crouch, .55), cBow);
    }
    if (stag > 0) { carry = mixV(carry, vec(-.75, .35, .6), stag * .6); carryTop = mixV(carryTop, vec(.2, 1.15 - crouch, .25), stag * .5); }
    if (rch > 0) {
      // the stretch: the top hand shoots the stick out to the puck (or straight ahead), the blade flat on the ice
      const r = opts.reach;
      const target = r ? vec(Math.max(-1.2, Math.min(.7, r.x * m - .04)), 0, Math.max(1.1, Math.min(2.05, r.z - .05))) : vec(-.4, 0, 1.95);
      carry = mixV(carry, target, Math.min(1, rch * 1.3));
      carryTop = mixV(carryTop, vec(.02 + target.x * .2, .9 - crouch, .5 + target.z * .2), rch);
    }
    if (down > 0) {
      // on the ice: arms out to break the fall, the stick flung wide — face first out ahead of him across the ice
      // (the top hand on it, down on the ice too), on his back thrown out to the side by his head
      if (fF > 0) { carry = mixV(carry, vec(-.8, 1.5 - crouch, .5), fF); carryTop = mixV(carryTop, vec(.4, 1.25 - crouch, .56), fF); }
      else if (fB > 0) { carry = mixV(carry, vec(-1.1, 1.15 - crouch, -.2 + .1 * fImp), fB); carryTop = mixV(carryTop, vec(.4, 1.4 - crouch, -.3), fB); }
      else if (fS > 0) {
        // over the hip: the stick along the ice by him, on the side he lies on (right-shot frame: ×m)
        const sx = -fSide * m;
        carry = mixV(carry, vec(sx * .5, .55, 1.0), fS); carryTop = mixV(carryTop, vec(sx * .35, 1.25 - crouch, .1), fS);
      } else { carry = mixV(carry, vec(-1.0, .5, .3), down); carryTop = mixV(carryTop, vec(.38, .95 - crouch, -.05), down); }
    }
    if (fallReach > 0 && opts.reach) {
      // going down, the stick shot out one-handed at the puck (the top arm straight out, the blade flat on it)
      // (the puck's own height in his frame: tipped over, the ice ahead of him is up off his skates' plane)
      const r = opts.reach, target = vec(Math.max(-1.3, Math.min(.8, r.x * m - .04)), Math.max(-.2, Math.min(1.3, r.y)), Math.max(.6, Math.min(2.0, r.z - .05)));
      carry = mixV(carry, target, fallReach); carryTop = mixV(carryTop, vec(target.x * .3, .88 - crouch, .45 + target.z * .25), fallReach);
    }
    // the stick fouls (right-shot frame)
    if (fSlash > 0) {
      // raised over the shoulder, then chopped down across his stick / hands
      const chop = smooth(clamp01((mu - .35) / .18));
      carry = mixV(carry, mixV(vec(-.55, 1.45, .35), vec(-.25, .45, 1.25), chop), fSlash); carryTop = mixV(carryTop, vec(.1, 1.12 - crouch, .32 + .12 * chop), fSlash);
    }
    if (fHigh > 0) {
      // the blade up at face height out in front, swinging across
      carry = mixV(carry, vec(-.35 + .35 * Math.sin(mu * Math.PI * 2), 1.65, 1.15), fHigh); carryTop = mixV(carryTop, vec(.12, 1.12 - crouch, .38), fHigh);
    }
    if (fTrip > 0) {
      // swept low across in front, the blade into his skates
      carry = mixV(carry, vec(lerp(-1.05, .35, smooth(mu)), .03, .95), fTrip); carryTop = mixV(carryTop, vec(.1, .8 - crouch, .38), fTrip);
    }
    if (fHook > 0) {
      // the blade round his waist, pulled back in
      carry = mixV(carry, vec(-.25, .9, lerp(1.45, .85, smooth(clamp01((mu - .2) / .6)))), fHook); carryTop = mixV(carryTop, vec(.12, 1.02 - crouch, .3), fHook);
    }
    if (fCross > 0 || fBoard > 0) {
      // the shaft across in both hands, shoved out into him at chest height (into the boards from behind: harder, lower)
      const k = Math.max(fCross, fBoard), thrust = smooth(clamp01((mu - .1) / .25)), lo = fBoard > fCross ? .12 : 0;
      carry = mixV(carry, vec(-.95, 1.08 - crouch - lo, .45 + .5 * thrust), k); carryTop = mixV(carryTop, vec(.4, 1.1 - crouch - lo, .45 + .5 * thrust), k);
    }
    if (slump > 0) {
      // dejected: the blade dragged along the ice close in, the knob low
      carry = mixV(carry, vec(-.38, 0, .78), slump * .7); carryTop = mixV(carryTop, vec(.12, .86 - crouch, .22), slump * .7);
    }
    // Give with an arriving pass through the wrists/elbows; the authoritative
    // puck stays untouched. A blade tracking it keeps its world-space target.
    if (receiving > 0) {
      carryTop.z -= .045 * receiving;
      if (!opts.reach) carry.z -= .08 * receiving;
    }
    let heel = carry, top = carryTop;
    if (load > 0) {
      let wind: T.Vector3, windTop: T.Vector3;
      if (kind === 'slap') { wind = vec(-.65, 1.75, -.6); windTop = vec(.12, 1.0, .3); } // full backswing: blade high above and behind the shoulder
      else if (back) { wind = vec(Math.max(carry.x + .12, .6), .04, Math.max(.55, carry.z - .25)); windTop = vec(-.12, 1.0, .2); } // puck pulled back wide on the backhand side (not in under his skates: the shaft flipped over forward)
      // Short two-handed sweeps. Pulling the heel far under the rear shoulder
      // makes the shaft unreachable just before release, especially for a saucer.
      else if (kind === 'pass') { wind = vec(carry.x - .08, .02, carry.z - .2); windTop = vec(carryTop.x, carryTop.y, carryTop.z - .05); }
      else if (kind === 'saucer') { wind = vec(carry.x - .12, .03, carry.z - .18); windTop = vec(carryTop.x + .04, carryTop.y - .04, carryTop.z - .04); } // the blade cupped under the puck
      else if (kind === 'tip') { wind = vec(carry.x + .05, .12, carry.z + .05); windTop = vec(carryTop.x, carryTop.y + .02, carryTop.z); }
      else {
        // With the puck on the blade the windup is a short drag behind it, blade low (wrist/snap); without, a full backswing.
        // (drawn back wide on the forehand side, not straight in by the back skate from a puck in the middle: the shaft
        // came in under the bottom shoulder, out of that hand's reach)
        wind = mixV(vec(-.82, .3 + (kind === 'snap' ? .2 : 0), -.15), vec(Math.min(carry.x - .12, -.72), .04, Math.max(.25, carry.z - .5)), smooth(reachW));
        windTop = mixV(carryTop, vec(.12, 1.12, .02), 1 - .5 * smooth(reachW));
        // Wrist load with possession is a compact drag beside/in front of the
        // rear skate, not the long backswing used without the puck. Keep the
        // upper-hand target; bring the heel into both arms' working range.
        if (kind === 'wrist') wind = mixV(wind, vec(Math.min(carry.x - .08, -.64), .04, Math.max(.55, carry.z - .3)), smooth(reachW));
      }
      heel = mixV(carry, wind, load); top = mixV(carryTop, windTop, load);
    }
    if (follow > 0) {
      // Follow-through toward the target: high for shots, low and long for a pass (the blade points where the puck goes).
      const f: [T.Vector3, T.Vector3] = kind === 'slap' ? [vec(.05, 1.3, 1.15), vec(.42, 1.05, .55)]
        : back ? [vec(.8, 1.05, 1.0), vec(-.18, 1.0, .5)]
        : kind === 'pass' ? [vec(-.2, .1, 1.35), vec(.24, .95, .6)]
        : kind === 'saucer' ? [vec(-.22, .5, 1.3), vec(.26, 1.0, .58)] // the blade opens and lifts: the puck flips up and spins
        : kind === 'tip' ? [vec(-.35, .35, 1.3), vec(.15, 1.0, .5)]
        : kind === 'snap' ? [vec(-.15, .7, 1.3), vec(.32, .98, .6)]
        : [vec(-.08, 1.0, 1.25), vec(.36, .98, .6)];
      heel = mixV(heel, f[0], follow); top = mixV(top, f[1], follow);
    }
    if (cheer > 0) { heel = mixV(heel, vec(-.2, 2.25, .45), smooth(cheer)); top = mixV(top, vec(.2, 1.12, .3), smooth(cheer)); }
    if (lay > 0) {
      // the sweep: the top hand out past the head, the blade flat on the ice a stick's length ahead, swung in an arc
      // from the forehand side across to the backhand and back (about one and a half passes in the dive)
      const th = opts.pitch ?? 1.3 * down, up = opts.pitchLift ?? .1 * Math.sin(down * Math.PI / 2), c = Math.cos(th), sn = Math.sin(th);
      // (the hand by his helmet a little off the ice, over the ice: height hh, ahead hf — into the figure's frame)
      const hh = .2, hf = 1.6, hand = vec(-.08, c * (hh - up) + sn * hf, -sn * (hh - up) + c * hf);
      const reach = Math.sqrt(Math.max(.2, (this.stickLength * .97) ** 2 - hh * hh));
      const phi = .62 * Math.sin((mu - .12) * Math.PI * 2 * 1.25) - .1; // + = toward his forehand (right-shot frame)
      const bx = hand.x - reach * Math.sin(phi), bf = hf + reach * Math.cos(phi), bh = .01 - up;
      const blade = vec(bx, c * bh + sn * bf, -sn * bh + c * bf);
      heel = mixV(heel, blade, lay); top = mixV(top, hand, lay);
    }
    // the shaft loads as the blade digs in behind the puck (a slap shot most), springs back through the release
    const flexK = kind === 'slap' ? .1 : kind === 'snap' ? .075 : kind === 'wrist' ? .06 : kind === 'backhand' ? .04 : .02;
    this.flex = s < -.45 || s > .25 ? 0 : flexK * Math.sin(Math.PI * clamp01((s + .45) / .7));
    const freeW = Math.max(gOne, gBack * .6) * (1 - Math.max(load, follow)) * (1 - reachW) * (1 - lay) * (1 - chk) * (1 - poke);
    if (!noStick) {
      // Profiles author technique; IK still decides what is reachable, and the
      // priority-based requests below may release a hand for contact or a gesture.
      this.faceoffW = faceoff;
      this.gripProfile = this.armClearance ? sampleStickGrip({ kind, load, follow, faceoff,
        handling: Math.max(Math.abs(hdl), toe, btw), protection: prot, receiving, poke: Math.max(poke, rch), oneHanded: freeW }) : STICK_GRIPS.carry;
      this.fitClock = opts.now; this.fitEase = shot !== undefined ? .02 : mv ? .03 : .09;
      this.fitClose = mv ? 0 : shot !== undefined ? 1 : carryK; this.fitKnob = shot !== undefined ? .14 : .08;
      // Only the quiet ready stance gets a wider, firmer working grip. Do not
      // widen inherited shot/handling profiles or alter the fitting limits.
      if (ready > 0) this.gripProfile = { ...this.gripProfile,
        gap: lerp(this.gripProfile.gap, .34, ready), guidance: lerp(this.gripProfile.guidance, .75, ready) };
      this.fitGap = this.gripProfile.gap;
      top = top.clone().add(new T.Vector3(...this.gripProfile.topOffset));
      this.grip(heel, top, new T.Vector3(...this.gripProfile.topPole), new T.Vector3(...this.gripProfile.lowPole));
    }
    else {
      // no stick: the gloves at his sides, fists up when he cheers; a Cup at the chest (.5) and high overhead (1)
      const c = smooth(cheer), hold = smooth(clamp01(trophy * 2)), high = smooth(clamp01((trophy - .5) * 2));
      const side = (x: number) => mixV(mixV(vec(x * .3, .98 - crouch, .1), vec(x * .34, 2.02 - crouch, .16), c),
        mixV(vec(x * .18, 1.22 - crouch, .4), vec(x * .16, 2.06 - crouch, .1), high), hold);
      this.arms(side(1), side(-1), vec(1, -.5 + .4 * c, -.4), vec(-1, -.5 + .4 * c, -.4));
    }
    // The hands off the stick: every block below asks for a hand (want) with a priority and a weight; each hand is then
    // solved ONCE (resolveArms) — the requests blended over its grip in order of priority — rather than each block
    // solving it again over the last one. Which hand: the free one is the BOTTOM hand (the top hand keeps the stick:
    // a lefty's right hand is his top hand), save the handshake and the fist bump along the bench (on his right), done
    // with the right hand whatever the stick. The targets below are written for the right hand (x < 0, his right) and
    // mirrored onto the left one when that is the free hand.
    const low = this.lowSd;
    const freeSd: 'L' | 'R' = noStick ? 'R' : low;
    const forSd = (sd: 'L' | 'R', v: T.Vector3) => { if (sd === 'L') v.x = -v.x; return v; };
    const shake = smooth(clamp01(opts.shake ?? 0)), pump = smooth(clamp01(opts.pump ?? 0)), bump = smooth(clamp01(opts.bump ?? 0)), tt = opts.t ?? 0;
    if (fArm > 0) {
      // a forearm / elbow up into his head, an elbow out, a glove grabbing his jersey, punches (roughing, with the stick:
      // the bottom hand; in a fight without the choreography, the stick gone: the right)
      const drive = smooth(clamp01(mu / .3));
      const hand = fHead === fArm ? vec(lerp(-.4, -.02, drive), lerp(1.25, 1.66, drive) - crouch, lerp(.1, .42, drive))
        : fElbow === fArm ? vec(-.08, 1.42 - crouch, .1 + .08 * drive)
        : fHold === fArm ? vec(-.12, 1.18 - crouch, lerp(.72, .5, smooth(clamp01((mu - .3) / .5))))
        : vec(-.06, 1.5 - crouch, .3 + .32 * Math.pow(Math.max(0, Math.sin(now * 9)), .7));
      const pole = fHead === fArm || fElbow === fArm ? vec(-1, .55, .35) : fHold === fArm ? vec(-1, -.6, -.2) : vec(-1, -.3, -.4);
      this.want(freeSd, ARM_PRIO.contact, forSd(freeSd, hand), forSd(freeSd, pole), fArm);
    }
    if (cBow > 0 || cSky > 0 || cEar > 0) {
      // the bowstring drawn back to the cheek / a finger up at the sky / a glove cupped at the ear (the free hand)
      const k = Math.max(cBow, cSky, cEar);
      const draw = smooth(clamp01((mu - .1) / .25)), tt2 = opts.now ?? 0;
      const hand = cBow === k ? vec(lerp(-.2, -.12, draw), 1.45 - crouch, lerp(.5, .05, draw))
        : cSky === k ? vec(-.22, 2.05 - crouch, .18)
        : vec(-.24 + .02 * Math.sin(tt2 * 5), 1.62 - crouch, .02);
      const pole = cSky === k ? vec(-1, .2, -.2) : vec(-1, -.4, -.5);
      this.want(freeSd, ARM_PRIO.gesture, forSd(freeSd, hand), forSd(freeSd, pole), k);
    }
    if (shake > 0) this.want('R', ARM_PRIO.gesture, vec(-.12, 1.02 - crouch + .035 * Math.sin(tt * 13), .52), vec(-1, -.8, -.2), shake);
    if (bump > 0) this.want('R', ARM_PRIO.gesture, vec(-.58 - .06 * Math.max(0, Math.sin(tt * 9)), 1.16 - crouch, .2 + .05 * Math.sin(tt * 9)), vec(-.3, -1, -.5), bump);
    if (pump > 0) this.want(freeSd, ARM_PRIO.gesture, forSd(freeSd, vec(-.3, 1.42 - crouch + .36 * Math.pow(Math.max(0, Math.sin(tt * 6.5)), .6), .22)), forSd(freeSd, vec(-1, -.2, -.6)), pump);
    if (!noStick) {
      // one hand off the stick: at top speed the bottom hand lets go and swings with the strides for balance; skating
      // backwards it is held out to the side (the stick out front in the top hand)
      if (freeW > .01) {
        const sw = Math.sin(phase) * (.8 + .3 * (sty?.swing ?? 0));
        const tgt = gBack > gOne ? vec(-.4, .9 - crouch, .3) : vec(-.3, .98 - crouch + .05 * Math.abs(sw), .12 + .34 * sw);
        this.want(low, ARM_PRIO.skating, forSd(low, tgt), forSd(low, vec(-1, -.5, -.3)), freeW);
      }
    }
    // (character space from here: L is the +x side) a glove down on the ice on the side a hard jolt throws him to (the
    // bottom hand; thrown toward the top hand's side the top hand keeps the stick — he leans on it instead); the bottom
    // arm barring the checker off while he shields the puck — only with the checker on that side (the puck out on the
    // far side in the top hand: protecting the puck one-handed is done with the top hand, the bottom arm fending off;
    // a checker on the top hand's side gets the body and the puck held wide on the forehand in both hands — the top
    // hand never comes off the stick to bar him, nor do the arms change over as he goes round behind); going down for
    // the puck, the bottom hand off the stick
    const lowX = low === 'L' ? 1 : -1;
    if (handIce > .01 && (noStick || Math.sign(jx) === lowX)) { const sx = Math.sign(jx), sd: 'L' | 'R' = sx > 0 ? 'L' : 'R'; this.want(sd, ARM_PRIO.contact, vec(sx * .72, .06, .28 + jz * .2), vec(sx, .3, -.4), handIce); }
    const barW = armBar * smooth(clamp01((tSide * lowX - .1) / .35));
    if (barW > .01 && !noStick) this.want(low, ARM_PRIO.contact, vec(lowX * .5, 1.1 - crouch, .1 + .12 * Math.max(0, thr!.z / thrD)), vec(lowX, .25, -.6), barW);
    if (fallReach > .01 && !noStick) this.want(low, ARM_PRIO.contact, vec(lowX * .55, .75 - crouch, .15), vec(lowX, -.3, -.5), fallReach);
    if (fkd && down > .01) {
      // falling: the hand off the stick goes out to break it — face first out ahead to the ice, on his back flung out
      // and up, over the hip the arm underneath out to the ice (each a little thrown about as he hits it); a hand
      // that gets to the ice stays on it (the elbow gives) — it does not prop him up off it
      const j = .07 * fImp;
      const onIce = (v: T.Vector3) => { const w = this.world(v); if (w.y < .06) { w.y = .06; return w.applyMatrix4(this.rootInv); } return v; };
      if (fF > 0) this.want(low, ARM_PRIO.fall, onIce(vec(lowX * .36, 1.28 - crouch + j, .58)), vec(lowX, -.2, -.6), fF);
      else if (fB > 0) this.want(low, ARM_PRIO.fall, onIce(vec(lowX * (.62 + .1 * fSeed), 1.48 - crouch - .12 * fSet, -.2 - j)), vec(lowX, .3, .5), fB);
      else {
        const under = fSide > 0 ? 'R' : 'L', ux = under === 'L' ? 1 : -1;
        this.want(under, ARM_PRIO.fall, onIce(vec(ux * .55, 1.05 - crouch + j, .32)), vec(ux, -.4, -.4), fS);
      }
    }
    this.resolveArms(opts.now);
    // Ready/carry and a wrist load with possession use the tracking air buffer.
    // The larger free-action buffer can lever a neutral shaft upright and force
    // the top hand far below the knob. Hard body/limb guards remain unchanged.
    const tracking = (faceoff > .01 || (opts.reachWeight ?? 0) >= .99 || shot === undefined)
      && (shot === undefined || (kind === 'wrist' && shot < 0)) && !opts.move && !opts.stance;
    const closedGrip = this.gripProfile.lowerWrap > .7
      && this.handRelease.L < .01 && this.handRelease.R < .01;
    if (this.armClearance) this.presentArms(opts.now, tracking, faceoff, shot !== undefined && !opts.move && !opts.stance, closedGrip, ready);
    else this.armMotion.reset();
    if (fp && fgt > 0) this.fightArms(fp, fgt, crouch, now);
    this.updateGloves(opts.now);
    this.fists();
  }

  /** Pose builders produce targets. A single temporal pass owns the displayed arms and
   * rigid stick; collision-search branches must never be written straight to the skin. */
  private presentArms(now?: number, tracking = false, planted = 0, coupled = false, closed = false, ready = 0) {
    this.root.updateWorldMatrix(true, true);
    this.syncRoot();
    const inv = this.rootQuat.clone().invert();
    const topSd = this.topSd, lowSd = this.lowSd;
    const palm = (sd: 'L' | 'R') => new T.Vector3().setFromMatrixPosition((this.gloveModel[sd]?.contact ?? this.gloveGrp[sd]!.children[0]).matrixWorld).applyMatrix4(this.rootInv);
    const topRaw = palm(topSd), lowRaw = palm(lowSd);
    const heel = new T.Vector3(0, -.5, 0).applyMatrix4(this.shaft.matrixWorld).applyMatrix4(this.rootInv);
    const end = new T.Vector3(0, .5, 0).applyMatrix4(this.shaft.matrixWorld).applyMatrix4(this.rootInv);
    const dir = end.clone().sub(heel).normalize();
    const distance = (p: T.Vector3) => segmentGap(p, p, heel, end).distance;
    const holdingTarget = 1 - smooth(clamp01((distance(lowRaw) - .06) / .12));
    const topT = T.MathUtils.clamp(topRaw.clone().sub(heel).dot(dir), .4, this.stickLength * .97);
    const dt = this.armMotion.begin(now);
    if (dt < 0) { this.presentedElbow = {}; this.presentedGrip = null; this.gripRegrip = false; }
    // Filter absolute character-space joint orientations before applying the hierarchy.
    const targets = new Map<string, T.Quaternion>();
    for (const sd of ['L', 'R']) for (const part of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand']) {
      const key = part + sd;
      targets.set(key, new T.Quaternion().copy(inv).multiply(wq(this.bones[key], _qa)));
    }
    for (const sd of ['L', 'R']) for (const part of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand']) {
      const key = part + sd, bone = this.bones[key];
      const q = this.armMotion.rotation(key, targets.get(key)!, dt, part === 'Hand');
      const world = _qa.copy(this.rootQuat).multiply(q);
      bone.quaternion.copy(wq(bone.parent!, _qb).invert().multiply(world));
      bone.updateMatrixWorld(true);
    }
    // Resolve only the residual contact of the filtered limb. Preserve the displayed
    // wrist orientation; never run the old wrist-target/grid search after filtering.
    const P = (n: string) => new T.Vector3().setFromMatrixPosition(this.bones[n].matrixWorld).applyMatrix4(this.rootInv);
    const chest = P('Chest'), caps: [T.Vector3, T.Vector3, number][] = [[P('Hips'), chest, .17], [chest, P('Neck'), .15]];
    const apply = (sd: 'L' | 'R', target: T.Vector3, pole: T.Vector3) => {
      const hand = this.bones['Hand' + sd], handQ = wq(hand, _qa);
      solveLimb(this.bones['UpperArm' + sd], this.bones['LowerArm' + sd], hand, this.world(target), this.dirWorld(pole), undefined, 0, this.fold[sd]);
      hand.quaternion.copy(wq(hand.parent!, _qb).invert().multiply(handQ));
      hand.updateMatrixWorld(true);
      // Feed constrained output back into the spring. Otherwise each frame would
      // pull toward an unsafe point and then undo that motion in the contact solve.
      for (const part of ['UpperArm', 'LowerArm', 'Hand']) {
        const key = part + sd;
        this.armMotion.accept(key, _qb.copy(inv).multiply(wq(this.bones[key], _qa)));
      }
    };
    for (const sd of ['L', 'R'] as const) {
      const shoulder = P('UpperArm' + sd), elbow = P('LowerArm' + sd), wrist = P('Hand' + sd);
      const palmOffset = palm(sd).sub(wrist);
      for (let i = 0; i < 3; i++) for (const [a, b, radius] of caps) {
        const n = segmentGap(wrist, wrist, a, b);
        if (n.distance < radius + .055) {
          const q = wrist.clone().sub(n.push);
          wrist.z = q.z + Math.sqrt(Math.max(0, (radius + .057) ** 2 - (wrist.x - q.x) ** 2 - (wrist.y - q.y) ** 2));
        }
      }
      for (let i = 0; i < 3; i++) for (const [a, b, radius] of caps) {
        const p = wrist.clone().add(palmOffset), n = segmentGap(p, p, a, b);
        if (n.distance < radius + .05) {
          const q = p.clone().sub(n.push);
          const front = q.z + Math.sqrt(Math.max(0, (radius + .052) ** 2 - (p.x - q.x) ** 2 - (p.y - q.y) ** 2));
          wrist.z += front - p.z;
        }
      }
      const axis = wrist.clone().sub(shoulder).normalize(), pole = elbow.clone().sub(shoulder);
      pole.addScaledVector(axis, -pole.dot(axis));
      const bend = armBend(shoulder, wrist, shoulder.distanceTo(elbow), elbow.distanceTo(P('Hand' + sd)), pole, caps, this.presentedElbow[sd], 32, dt > 0 ? 12 * dt : Math.PI);
      apply(sd, wrist, bend.pole);
    }
    const stickCaps = caps.slice();
    for (const sd of ['L', 'R']) {
      const knee = P('LowerLeg' + sd);
      stickCaps.push([P('UpperLeg' + sd), knee, .095], [knee, P('Foot' + sd), .07]);
    }
    const top = palm(topSd);
    let direction = dir.clone();
    const holding = this.armMotion.scalar('holding', holdingTarget, dt, 7);
    let t = this.armMotion.scalar('choke', topT, dt, 1.6);
    // Anticipate contact in the spring's TARGET. Free actions get a generous
    // buffer; when cupping a physical puck, that extra 10 cm inflated capsule
    // pushed the heel far away during a cross-body transfer. Use 4.5 cm there
    // (still outside the kit). A crouched, planted draw uses 2.5 cm: the wider
    // air buffer lifts the blade off the dot. Hard guards below stay unchanged.
    for (let i = 0; i < 6; i++) for (const [a, b, radius] of stickCaps) {
      const base = top.clone().addScaledVector(direction, -t), end = base.clone().addScaledVector(direction, this.stickLength);
      const n = segmentGap(base, end, a, b), need = radius + lerp(tracking ? .045 : .1, .025, planted) - n.distance;
      const lever = n.s * this.stickLength - t;
      if (need <= 0 || Math.abs(lever) < .06) continue;
      if (n.push.lengthSq() < 1e-8) n.push.set(0, 0, 1);
      direction.multiplyScalar(Math.abs(lever)).addScaledVector(n.push.normalize(), (need + .002) * Math.sign(lever)).normalize();
    }
    // With a playback clock during a shot, steer the spring TARGET toward the two displayed palms.
    // This is not a hard post-filter projection: the rigid shaft still obeys
    // temporal limits and the residual collision guard below. Carry/handling
    // must keep tracking the puck rather than steer toward a lagging glove.
    const across = top.clone().sub(palm(lowSd));
    if (coupled && now !== undefined && across.length() > GRIP.near && across.dot(direction) > 0) {
      direction.lerp(across.normalize(), .5 * holding).normalize();
    }
    direction = this.armMotion.stick(direction, dt);
    if (direction.y > .01) t = Math.min(t, Math.max(.1, top.y / direction.y));
    // Give the grip a little space before rotating the entire 1.48 m lever. A
    // fixed wrist pivot can amplify a centimetre of torso contact into a huge tip jerk.
    for (let pass = 0; pass < 3; pass++) {
      const shift = new T.Vector3();
      for (const [a, b, radius] of stickCaps) {
        const base = top.clone().addScaledVector(direction, -t).add(shift), end = base.clone().addScaledVector(direction, this.stickLength);
        const n = segmentGap(base, end, a, b), need = radius + .035 - n.distance;
        if (need <= 0) continue;
        if (n.push.lengthSq() < 1e-8) n.push.set(0, 0, 1);
        shift.addScaledVector(n.push.normalize(), need + .002);
      }
      if (shift.lengthSq() < 1e-8) break;
      for (const sd of ['L', 'R'] as const) {
        if (sd === lowSd && holding < .5) continue;
        const shoulder = P('UpperArm' + sd), elbow = P('LowerArm' + sd), wrist = P('Hand' + sd);
        const target = wrist.clone().add(shift), pole = elbow.clone().sub(shoulder);
        const bend = armBend(shoulder, target, shoulder.distanceTo(elbow), elbow.distanceTo(wrist), pole, caps, this.presentedElbow[sd], 32, dt > 0 ? 12 * dt : Math.PI);
        if (bend.depth > .025) continue;
        apply(sd, target, bend.pole);
      }
      top.copy(palm(topSd));
    }
    // Final residual guard, normally inactive after the soft steering / grip clearance.
    // A pass that changes neither `t` nor `direction` reads the same inputs as every
    // later pass, so the rest would repeat it exactly — stop there.
    for (let i = 0; i < 16; i++) {
      let settled = true;
      for (const [a, b, radius] of stickCaps) {
        if (direction.y > .01) { const was = t; t = Math.min(t, Math.max(.1, top.y / direction.y)); if (t !== was) settled = false; }
        const base = top.clone().addScaledVector(direction, -t), end = base.clone().addScaledVector(direction, this.stickLength);
        const n = segmentGap(base, end, a, b), need = radius + .025 - n.distance;
        if (need <= 0) continue;
        const lever = n.s * this.stickLength - t;
        if (Math.abs(lever) < .02) continue;
        const push = n.push;
        if (push.lengthSq() < 1e-8) push.set(0, 0, 1);
        const point = top.clone().addScaledVector(direction, lever).addScaledVector(push.normalize(), need + .002);
        direction.copy(point.sub(top).multiplyScalar(Math.sign(lever)).normalize());
        settled = false;
      }
      if (settled) break;
    }
    if (direction.y > .01) t = Math.min(t, Math.max(.1, top.y / direction.y));
    const base = top.clone().addScaledVector(direction, -t);
    // Keep the stick rigid, and on the top palm, rather than independently smoothing
    // gloves and prop (which makes both gloves swim along/off the shaft).
    // The lower hand is a sliding IK contact on the SAME displayed shaft. It is
    // not independently chased toward last frame's target stick.
    let contactFit = false;
    // An explicit release may regrip only after the existing bounded free-arm
    // motion has brought the palm back. Never teleport it onto the rod.
    if (this.handRelease.L > .01 || this.handRelease.R > .01 || this.gripProfile.lowerWrap < .2) this.gripRegrip = true;
    const returning = segmentGap(palm(lowSd), palm(lowSd), base, base.clone().addScaledVector(direction, this.stickLength)).distance;
    if (closed && (!this.gripRegrip || returning < .025)) {
      const sides = [topSd, lowSd] as const;
      const armData = (sd: 'L' | 'R'): GripArm => {
        const shoulder = P('UpperArm' + sd), wrist = P('Hand' + sd), elbow = P('LowerArm' + sd);
        const a = shoulder.distanceTo(elbow), b = elbow.distanceTo(wrist);
        // Do not fold the elbow onto the shoulder merely to preserve contact.
        // Quiet ready also keeps ~30° flexion instead of locking the lower arm
        // at its reach limit. Ease back to full reach for skating/actions.
        return { shoulder, wrist, offset: palm(sd).sub(wrist), min: Math.sqrt(a * a + b * b - 2 * a * b * Math.SQRT1_2) + .002, max: (a + b) * lerp(.995, .965, ready), a, b, elbow,
          // The same wrap cue `wrap()` applies in the pose pass, so the displayed
          // roll targets the profile's side of the hold and the cone bounds the
          // wrist against THAT, not against the bare forearm line.
          wrapBias: this.wrapBiasAt[sd].v,
          orientation: new T.Quaternion().copy(inv).multiply(wq(this.bones['Hand' + sd], _qa)),
          axis: Z.clone().applyQuaternion(_qb.copy(inv).multiply(wq(this.gloveGrp[sd]!, _qa))) };
      };
      const data: [GripArm, GripArm] = [armData(topSd), armData(lowSd)];
      const best = solveGripContact({ top, dir: direction, gap: lerp(top.clone().sub(palm(lowSd)).dot(direction), this.fitGap, Math.max(planted, this.gripProfile.guidance)),
        planted, choke: t, length: this.stickLength, arms: data, body: caps, obstacles: stickCaps,
        minimumGap: lerp(GRIP.near, this.fitGap * .85, Math.max(planted, ready)), previous: this.presentedGrip, previousPoles: sides.map(sd => this.presentedElbow[sd]), dt });
      // A returning palm being near the rod is not sufficient: its elbow must
      // also be able to reach the common pose within this frame's speed bounds.
      // Otherwise keep the existing bounded free-arm recovery for another tick.
      if (best && (!this.gripRegrip || best.error < 1e-5)) {
        for (let i = 0; i < 2; i++) {
          const hand = this.bones['Hand' + sides[i]], world = _qa.copy(this.rootQuat).multiply(best.orientations[i]);
          hand.quaternion.copy(wq(hand.parent!, _qb).invert().multiply(world)); hand.updateMatrixWorld(true);
          apply(sides[i], best.targets[i], best.poles[i]);
        }
        top.copy(palm(topSd)); direction.copy(best.fit.dir); t = best.fit.choke;
        base.copy(top).addScaledVector(direction, -t); contactFit = true; this.gripRegrip = false;
      }
    }
    if (holding > .01 && !contactFit) {
      const sh = P('UpperArm' + lowSd), elbow = P('LowerArm' + lowSd), wrist = P('Hand' + lowSd), palmNow = palm(lowSd);
      // Slide along the shaft to stay inside the lower arm's reachable sphere.
      // Projecting only the old palm can ask IK for an unreachable cross-body grip.
      const centre = sh.clone().add(palmNow).sub(wrist), shoulderT = centre.clone().sub(base).dot(direction);
      const shoulderAxis = base.clone().addScaledVector(direction, shoulderT);
      const radial = Math.sqrt(Math.max(0, (this.armLen * .96) ** 2 - centre.distanceToSquared(shoulderAxis)));
      const minT = Math.max(0, t - GRIP.far, shoulderT - radial), maxT = Math.min(t - GRIP.near, shoulderT + radial);
      // Preserve the profile spacing when requested, especially at the draw
      // and in the shot load. Reach bounds still win; never force a wider grip
      // through the ribs or hold it rigidly through a fast release.
      const gripT = minT <= maxT
        ? T.MathUtils.clamp(lerp(palmNow.clone().sub(base).dot(direction), t - this.fitGap, Math.max(planted, this.gripProfile.guidance)), minT, maxT)
        : T.MathUtils.clamp(shoulderT, Math.max(0, t - GRIP.far), Math.max(0, t - GRIP.near));
      const contact = base.clone().addScaledVector(direction, gripT);
      const command = wrist.clone().add(contact.sub(palmNow).multiplyScalar(holding));
      const target = this.armMotion.point('lower-contact', command, wrist, dt, coupled);
      const bend = armBend(sh, target, sh.distanceTo(elbow), elbow.distanceTo(wrist), elbow.clone().sub(sh), caps, this.presentedElbow[lowSd], 32, dt > 0 ? 12 * dt : Math.PI);
      if (bend.depth < .025 && sh.distanceTo(target) < this.armLen * 1.02) {
        apply(lowSd, target, bend.pole);
      }
    }
    for (const sd of ['L', 'R'] as const) {
      const s = P('UpperArm' + sd), axis = P('Hand' + sd).sub(s).normalize(), n = P('LowerArm' + sd).sub(s);
      n.addScaledVector(axis, -n.dot(axis));
      if (n.lengthSq() > .0001) this.presentedElbow[sd] = n.normalize();
    }
    this.presentedGrip = { top: palm(topSd), dir: direction.clone(), gap: T.MathUtils.clamp(palm(topSd).sub(palm(lowSd)).dot(direction), GRIP.near, GRIP.far), wrists: [P('Hand' + topSd), P('Hand' + lowSd)], elbows: [P('LowerArm' + topSd), P('LowerArm' + lowSd)], orientations: [topSd, lowSd].map(sd => new T.Quaternion().copy(inv).multiply(wq(this.bones['Hand' + sd], _qa))) };
    this.armMotion.acceptPoint('lower-contact', P('Hand' + lowSd));
    this.armMotion.acceptScalar('choke', t);
    this.armMotion.acceptStick(direction);
    this.stick(base, base.clone().add(direction), 1, this.hand, false, true);
  }

  /**
   * Both arms in a fight (fightMotion.ts), solved for a man who throws with his right and mirrored for a lefty:
   * shaking the gloves off (the arms flicked down and out), the fists up in front of the face, the other hand on the
   * man's jersey at the collar (or up on his helmet, yanking it off), the punch drawn back and thrown at his head —
   * a hook round from the side, an uppercut up from below, a jab straight and short; at the end, over the loser, the
   * arms down. `foe` is the other man's head (character space); w eases it in from wherever the hands were.
   */
  private fightArms(fp: FightPose & { foe: T.Vector3 | null; righty: boolean }, w: number, crouch: number, now: number) {
    const mx = fp.righty ? 1 : -1, P: 'L' | 'R' = fp.righty ? 'R' : 'L', H: 'L' | 'R' = fp.righty ? 'L' : 'R';
    const sy = 1.42 - crouch;
    // (the right-puncher frame: x mirrored for a lefty)
    const head = fp.foe ? fp.foe.clone() : vec(0, 1.55 - crouch, .78); head.x *= mx;
    const shP = vec(-.19, sy, .02), shH = vec(.19, sy, .02);
    const reach = (sh: T.Vector3, t: T.Vector3, max: number) => { const d = t.clone().sub(sh), l = d.length(); return l > max ? sh.clone().addScaledVector(d, max / l) : t; };
    const guardP = vec(-.13, sy - .03, .26), guardH = vec(.12, sy + .01, .31);
    const flick = (side: number, f: number) => vec(side * (.36 + .05 * Math.sin(now * f)), .98 - crouch + .06 * Math.sin(now * f * 1.3), .22);
    const rest = (side: number) => vec(side * .3, .98 - crouch, .14);
    // the punching hand
    let hp = mixV(mixV(flick(-1, 19), guardP, fp.guard), rest(-1), fp.over);
    let poleP = vec(-.8, -1, -.3);
    const pk = fp.punch;
    if (pk) {
      const cocked = pk.kind === 'hook' ? vec(-.36, sy + .05, -.03) : pk.kind === 'upper' ? vec(-.2, sy - .4, .14) : vec(-.12, sy, .16);
      const aim = pk.kind === 'upper' ? head.clone().add(vec(0, -.11, -.02)) : head.clone().add(vec(-.04, -.02, -.05));
      const target = reach(shP, aim, pk.kind === 'jab' ? .46 : .7);
      hp = mixV(mixV(hp, cocked, pk.cock), target, pk.ext);
      // a hook comes round from the side (out wide half way), an uppercut up from underneath
      if (pk.kind === 'hook') { hp.x -= .17 * Math.sin(Math.PI * pk.ext); poleP = mixV(poleP, vec(-.9, .25, -.35), Math.max(pk.cock, pk.ext)); }
      if (pk.kind === 'upper') { hp.z -= .08 * Math.sin(Math.PI * pk.ext); poleP = mixV(poleP, vec(-.5, -1, .1), Math.max(pk.cock, pk.ext)); }
    }
    // the holding hand: the collar of his jersey, up on his helmet to pull it off, back by his side over the loser
    const collar = reach(shH, head.clone().add(vec(.02, -.3, -.1)), .64);
    let hh = mixV(mixV(flick(1, 23), guardH, fp.guard), collar, fp.grab);
    if (fp.pull > 0) hh = mixV(hh, reach(shH, head.clone().add(vec(0, .1, -.02)), .72), fp.pull);
    if (fp.yank > 0) hh.add(vec(.06, -.16, -.26).multiplyScalar(fp.yank));
    hh = mixV(hh, rest(1), fp.over);
    const poleH = mixV(vec(.8, -1, -.3), vec(.9, -.4, -.2), fp.grab);
    // back into his own frame (a lefty: mirrored), eased in from where the hands were
    const toChar = (v: T.Vector3) => { v.x *= mx; return v; };
    for (const [sd, t, pole] of [[P, hp, poleP], [H, hh, poleH]] as const) {
      const cur = new T.Vector3().setFromMatrixPosition(this.bones['Hand' + sd].matrixWorld).applyMatrix4(this.rootInv);
      this.arm(sd, this.world(cur.lerp(toChar(t.clone()), w)), this.dirWorld(toChar(pole.clone())));
    }
  }

  /**
   * Goalie: stance → butterfly, shuffles and T-pushes, head on the puck, and real saves — glove, blocker
   * (the stick goes with it), butterfly with the pad stretched out toward a low puck, a poke check.
   * Solved for a goalie who catches with the left hand and mirrored for the other one.
   */
  goalie(pose: GoaliePose) {
    this.reset();
    this.props(true);
    const m = this.hand;
    const sv = pose.save ? vec(pose.save.x * m, pose.save.y, pose.save.z) : null, w = sv ? smooth(pose.saveWeight ?? 0) : 0;
    let drop = clamp01(pose.drop), glove = 0, blocker = 0, padL = 0, padR = 0;
    const hw = pose.hold ? smooth(clamp01(pose.holdW ?? 1)) : 0, gHold = pose.hold === 'glove' ? hw : 0, cHold = pose.hold === 'cover' ? hw : 0;
    const clHold = pose.hold === 'clutch' ? hw : 0, lHold = pose.hold === 'lie' ? hw : 0, dive = smooth(clamp01(pose.dive ?? 0));
    // covering it: down in the butterfly, bent over the puck (the glove out to it first, then pulled in under him);
    // pressed to his chest: sitting back on his heels, upright; lying on it: on his knees, the chest down on it
    const raw = pose.hold === 'cover' ? clamp01(pose.holdW ?? 1) : 0, rOut = smooth(clamp01(raw * 2)), rIn = smooth(clamp01(raw * 2 - 1));
    drop = Math.max(drop, cHold, clHold, lHold) * (1 - dive);
    if (sv && w > 0) {
      if (sv.y < .42) {
        drop = Math.max(drop, w); // along the ice: butterfly, the pad slides out toward a puck wide of him
        if (sv.x > .35) padL = w * smooth((sv.x - .35) / .45); else if (sv.x < -.35) padR = w * smooth((-sv.x - .35) / .45);
        if (sv.x > .2 && sv.y > .2) glove = w * .6;
      } else if (sv.x > -.12) { glove = w; if (sv.y < .95) drop = Math.max(drop, w * .75); }
      else { blocker = w; if (sv.y < .95) drop = Math.max(drop, w * .75); }
    }
    const d = smooth(drop), lat = Math.max(-1, Math.min(1, (pose.lateral ?? 0) * m));
    const tpush = smooth((Math.abs(lat) - .35) / .4) * (1 - d) * (1 - w), dirP = Math.sign(lat) || 1;
    const crouch = lerp(.2, .5, d) + tpush * .06 - (glove + blocker) * (1 - d) * .04;
    const slide = (padL - padR) * .14 + lat * .05;
    this.rig.position.set(slide, LIFT - crouch - clHold * .06 - lHold * .04, -.08 * d - clHold * .06);
    // (reaching out to cover it he leans further over, then sits back over it)
    const lean = (lerp(.4, .18, d) + tpush * .1 + cHold * .42) * (1 - dive) - gHold * .08 - clHold * .16 + lHold * .95 + (rOut - rIn) * .25;
    const reachX = sv ? Math.max(-1, Math.min(1, sv.x)) * w : 0; // leans into the save
    const look = Math.max(-.8, Math.min(.8, (pose.look ?? 0) * m));
    this.turn('Abdomen', _t1.setFromAxisAngle(Z, (-reachX * .32 - (padL - padR) * .1) * m).multiply(_t2.setFromAxisAngle(X, lean * .55)));
    this.turn('Torso', _t1.setFromAxisAngle(Y, look * .3 * m).multiply(_t2.setFromAxisAngle(X, lean * .3)));
    this.turn('Chest', _t1.setFromAxisAngle(Y, (look * .2 + reachX * .15) * m).multiply(_t2.setFromAxisAngle(X, lean * .2)));
    // (laid out on the ice he lifts his head to see ahead)
    this.turn('Neck', _t1.setFromAxisAngle(X, -lean * .9 - dive * .75).multiply(_t2.setFromAxisAngle(Y, look * .45 * m * (1 - dive))));
    this.syncRoot();
    this.root.updateMatrixWorld(true);
    // Feet (glove-left frame): stance, butterfly, T-push (lead skate turned along the crease, the other one pushing), pad extension.
    const fy = lerp(.025 + LIFT * .2, .08, d), fx = lerp(.36, .62, d), fz = lerp(0, -.12, d);
    const feet: [T.Vector3, T.Vector3] = [vec(fx, fy, fz), vec(-fx, fy, fz)];
    const yaw: [number, number] = [lerp(.25, 1.1, d), -lerp(.25, 1.1, d)];
    if (tpush > 0) {
      const lead = dirP > 0 ? 0 : 1, trail = 1 - lead;
      feet[lead].lerp(vec(dirP * .5, fy + .02, .06), tpush); feet[trail].lerp(vec(-dirP * .62, fy, -.06), tpush);
      yaw[lead] = lerp(yaw[lead], dirP * 1.35, tpush); yaw[trail] = lerp(yaw[trail], -dirP * .15, tpush);
    }
    if (padL > 0) { feet[0].lerp(vec(1.08, .1, .06), padL); yaw[0] = lerp(yaw[0], 1.5, padL); }
    if (padR > 0) { feet[1].lerp(vec(-1.08, .1, .06), padR); yaw[1] = lerp(yaw[1], -1.5, padR); }
    // laid out: the legs straight, a little apart, the skates' toes on the ice behind him
    if (dive > 0) { feet[0].lerp(vec(.28, .02, -.12), dive); feet[1].lerp(vec(-.28, .02, -.12), dive); yaw[0] = lerp(yaw[0], .2, dive); yaw[1] = lerp(yaw[1], -.2, dive); }
    // Butterfly: knees together on the ice in front (the stretched leg keeps its knee off the ice).
    const knees: [T.Vector3, T.Vector3] = [vec(.12 + padL * .3, .1 + padL * .05, .26 - padL * .08), vec(-.12 - padR * .3, .1 + padR * .05, .26 - padR * .08)];
    const poles: [T.Vector3, T.Vector3] = [vec(.4, padL * .8, 1), vec(-.4, padR * .8, 1)];
    if (m > 0) this.legs(feet, poles, yaw, knees, d * (1 - Math.max(padL, padR) * .5));
    else this.legs([this.mir(feet[1]), this.mir(feet[0])], [this.mir(poles[1]), this.mir(poles[0])], [-yaw[1], -yaw[0]], [this.mir(knees[1]), this.mir(knees[0])], d * (1 - Math.max(padL, padR) * .5));
    // Stick: blade on the ice in front of the five-hole; a poke goes at the puck; a blocker save takes it along.
    let heel = vec(-.04, 0, lerp(.62, .52, d)), top = vec(-.3, lerp(.95, .8, d), .3);
    const pokeW = pose.poke ? smooth(pose.pokeWeight ?? 0) * (1 - w) : 0;
    if (pokeW > 0 && pose.poke) {
      const px = Math.max(-.9, Math.min(.5, pose.poke.x * m)), pz = Math.max(.7, Math.min(1.7, pose.poke.z));
      heel = mixV(heel, vec(px, 0, pz), pokeW); top = mixV(top, vec(-.25 + px * .3, .75, .45 + pz * .2), pokeW);
    }
    if (blocker > 0 && sv) {
      const B = vec(Math.max(-1.05, Math.min(-.25, sv.x)), Math.max(.45, Math.min(1.5, sv.y)), Math.max(.2, Math.min(.65, sv.z)));
      // the blade stays low and slants out under the blocker
      heel = mixV(heel, vec(B.x - .3, Math.max(0, B.y - .88), B.z + .35), blocker);
      top = mixV(top, vec(B.x + .15, B.y + .2, B.z - .1), blocker);
    }
    if (padR > 0) heel = mixV(heel, vec(-.75, 0, .45), padR * .7); // the paddle covers the post on a low blocker-side puck
    // pressed to his chest: the blocker hand comes in over the glove, the blade stays on the ice in front
    if (clHold > 0) { heel = mixV(heel, vec(-.32, 0, .5), clHold); top = mixV(top, vec(-.04, .92 - crouch * .4, .26), clHold); }
    // lying on it: the stick flat along the ice beside him, the blocker hand down by the glove
    if (lHold > 0) { heel = mixV(heel, vec(-.55, 0, .62), lHold); top = mixV(top, vec(-.12, .3, .42), lHold); }
    // laid out: the stick out ahead along the ice at full stretch (the caller's pitch puts it on the ice: local y up the body)
    // (a point `ahead` metres out along the ice at `up` metres height, in the pitched body's own frame)
    const th = pose.pitch ?? 0, onIce = (x: number, ahead: number, up: number) => vec(x, up * Math.cos(th) + ahead * Math.sin(th), -up * Math.sin(th) + ahead * Math.cos(th));
    // (the stick and the glove go out first, the body follows them down)
    const reachOut = smooth(clamp01((pose.dive ?? 0) * 2.5));
    if (reachOut > 0) { heel = mixV(heel, onIce(-.32, 2.0, 0), reachOut); top = mixV(top, onIce(-.26, 1.3, .35), reachOut); }
    const g = this.stick(this.mir(heel), this.mir(top), -1, -m);
    const stance = vec(.5, lerp(.9, .85, d) - crouch * .45 + .2 * d, .38);
    const gloveAt = sv ? vec(Math.max(.2, Math.min(1.15, sv.x)), Math.max(.25, Math.min(1.75, sv.y + .05)), Math.max(.15, Math.min(.65, sv.z + .1))) : stance;
    let gl = mixV(stance, gloveAt, glove);
    // the puck held: the glove closed up at his chest; covered: the glove flat on the ice in front, over the puck
    if (gHold > 0) gl = mixV(gl, vec(.26, 1.12 - crouch * .3, .3), gHold);
    if (cHold > 0) {
      if (pose.reach) {
        // out to where the puck lies, then pulled in under his pads
        const R = vec(Math.max(-.3, Math.min(1.1, pose.reach.x * m)), .07, Math.max(.3, Math.min(1.3, pose.reach.z)));
        gl = mixV(mixV(gl, R, rOut), vec(.04, .07, .5), rIn);
      } else gl = mixV(gl, vec(.04, .07, .5), cHold);
    }
    if (clHold > 0) gl = mixV(gl, vec(.07, .86 - crouch * .4, .3), clHold);
    if (lHold > 0) gl = mixV(gl, vec(.08, .07, .4), lHold);
    if (reachOut > 0) gl = mixV(gl, onIce(.34, 1.85, .22), reachOut);
    const left = this.mir(gl);
    const gp = this.mir(vec(1, -.8 + Math.max(glove, gHold) * .9, -.3)), bp = this.mir(vec(-1, -.8 + blocker * .7, -.3));
    if (m > 0) this.arms(left, g.top, gp, bp); else this.arms(g.top, left, bp, gp);
  }

  /**
   * How far the figure (as posed, its group placed) must come up so that nothing of him is under the ice: the
   * head, the chest, the hips, the knees and the skates with the gear around them (a fall, a dive, a goalie laid out
   * on the ice). 0 when he is clear of it.
   */
  iceClearance(): number { return Math.max(0, -this.iceGap()); }
  /** How far the lowest part of him is above the ice (m; negative: into it) — the joints, each with how thick he is
   *  there (a skater down on the ice also rests on his hands, his elbows, his knees). */
  iceGap(): number {
    const g = this.kit.goalie;
    const clear: [string, number][] = [['Head', .12], ['Neck', .1], ['Chest', g ? .2 : .14], ['Torso', .13], ['Abdomen', .12], ['Hips', .12],
      ['LowerLegL', g ? .13 : .07], ['LowerLegR', g ? .13 : .07], ['FootL', .05], ['FootR', .05], ['ShoulderL', .1], ['ShoulderR', .1],
      ...(g ? [] : [['HandL', .05], ['HandR', .05], ['LowerArmL', .06], ['LowerArmR', .06], ['UpperArmL', .08], ['UpperArmR', .08], ['UpperLegL', .1], ['UpperLegR', .1]] as [string, number][])];
    let gap = 99;
    const w = new T.Vector3();
    for (const [n, c] of clear) { const b = this.bones[n]; if (b) gap = Math.min(gap, b.getWorldPosition(w).y - c); }
    return gap;
  }

  /** Where the goalie's catching glove is in the world (the frozen puck goes there). */
  gloveWorld(out = new T.Vector3()): T.Vector3 {
    return (this.hand > 0 ? this.bones.HandL : this.bones.HandR).getWorldPosition(out);
  }

  /**
   * On the bench or in the penalty box: seated (the root stands on the bench floor), leaning on the stick held
   * upright between the knees, head and shoulders turned toward the play. o.seat: height of the seat above the
   * floor; o.look: turn toward the play (rad, + to his left); o.up 0..1: standing up (a goal of his team).
   */
  sit(o: { seat?: number; look?: number; up?: number; /** standing at the boards: the right glove out over them (a fist bump) 0…1 */ reach?: number; t?: number } = {}) {
    this.reset();
    this.props(true);
    const seat = o.seat ?? .48, up = smooth(clamp01(o.up ?? 0)), look = Math.max(-1.1, Math.min(1.1, o.look ?? 0));
    const hip = this.restRig.get('UpperLegL')?.pos.y ?? .9;
    this.rig.position.set(0, lerp(seat + .1 - hip, LIFT, up), lerp(-.1, 0, up));
    const lean = lerp(.32, .12, up);
    this.turn('Abdomen', _t1.setFromAxisAngle(X, lean * .6));
    this.turn('Torso', _t1.setFromAxisAngle(Y, look * .3).multiply(_t2.setFromAxisAngle(X, lean * .3)));
    this.turn('Chest', _t1.setFromAxisAngle(Y, look * .25));
    this.turn('Neck', _t1.setFromAxisAngle(X, -lean * .8).multiply(_t2.setFromAxisAngle(Y, look * .45)));
    this.syncRoot();
    this.root.updateMatrixWorld(true);
    const fy = .025 + LIFT * .2, fz = lerp(.36, .04, up);
    this.legs([vec(.16, fy, fz), vec(-.16, fy, fz)], [vec(.2, lerp(.6, 0, up), 1), vec(-.2, lerp(.6, 0, up), 1)], [.12, -.12]);
    // the stick: blade on the floor out in front, the knob up by the chin, both gloves on the shaft
    const heel = mixV(vec(-.04, 0, 1.25), vec(-.3, 0, .62), up), top = mixV(vec(-.02, .74, .58), vec(-.2, 1.2, .3), up);
    this.grip(heel, top, vec(.9, -.5, -.1), vec(-.9, -.6, -.1));
    const reach = smooth(clamp01(o.reach ?? 0)) * up;
    if (reach > 0) {
      const now = new T.Vector3().setFromMatrixPosition(this.bones.HandR.matrixWorld).applyMatrix4(this.rootInv);
      const tt = o.t ?? 0;
      this.arm('R', this.world(now.lerp(vec(-.16, 1.28 + .04 * Math.sin(tt * 8), .62 + .06 * Math.max(0, Math.sin(tt * 8))), reach)), this.dirWorld(vec(-1, -.6, -.2)));
    }
  }

  /**
   * Over the boards (a line change on the fly, off the ice into the bench, the reserves to their seats before the
   * match) the way a player really climbs it — not a jump: the root stands on the boards' line facing the way he goes
   * (+z); he leaves the floor at height `from` (behind him) and lands on `to` (in front). u 0…1:
   *  0–.16  both gloves onto the top of the boards (the stick in the top hand, its blade hanging down the far side),
   *         the knees bent, the weight onto the hands;
   *  .16–.44 the lead knee up, the hips up onto the top cap and turned side-on, the lead skate swung round over it
   *         (`lead` +1 his left), the other one a beat behind;
   *  .44–.58 sitting on the cap for a moment, both legs coming over;
   *  .58–.74 sliding off the far side, the skates down to the floor, the gloves pushing off the top;
   *  .74–1  the knees taking the landing, square again, the stick back on the ice, the first push.
   */
  vault(u: number, o: { lead?: 1 | -1; from?: number; to?: number } = {}) {
    this.reset();
    this.props(true);
    u = clamp01(u);
    const L = o.lead ?? 1, y0 = o.from ?? 0, y1 = o.to ?? 0, m = this.hand, FY = .023 + LIFT * .2;
    const hipRest = this.restRig.get('UpperLegL')?.pos.y ?? .9, H0 = hipRest + LIFT, CAP = 1.09;
    // the hips: crouched behind the boards → up onto the cap (sitting on it, off to the side away from the legs) → off the far side, low on the landing
    const hipY = keyed(u, [[0, y0 + H0 - .07], [.16, y0 + H0 - .17], [.32, CAP + .07], [.44, CAP + .13], [.56, CAP + .11], [.68, y1 + H0 - .1], [.8, y1 + H0 - .3], [1, y1 + H0 - .13]]);
    const hipZ = keyed(u, [[0, -.34], [.16, -.3], [.32, -.12], [.44, -.01], [.56, .08], [.68, .27], [.8, .4], [1, .48]]);
    const hipX = -L * keyed(u, [[0, 0], [.3, .06], [.44, .12], [.56, .1], [.7, .03], [.82, 0]]);
    const yaw = L * keyed(u, [[0, 0], [.2, .08], [.36, .85], [.48, 1.2], [.6, 1], [.72, .35], [.86, 0], [1, 0]]);
    const lean = keyed(u, [[0, .28], [.16, .55], [.32, .5], [.46, .22], [.6, .32], [.72, .55], [.82, .62], [1, .36]]);
    const roll = -L * keyed(u, [[0, 0], [.3, .12], [.46, .22], [.6, .14], [.72, 0]]);
    this.rig.rotation.set(0, yaw, 0);
    this.rig.position.set(hipX, hipY - hipRest, hipZ);
    this.turn('Abdomen', _t1.setFromAxisAngle(X, lean * .6).multiply(_t2.setFromAxisAngle(Z, roll)));
    // the shoulders stay square to where he goes (the eyes on the play) while the hips turn under them
    this.turn('Torso', _t1.setFromAxisAngle(Y, -yaw * .5).multiply(_t2.setFromAxisAngle(X, lean * .3)));
    this.turn('Chest', _t1.setFromAxisAngle(Y, -yaw * .25));
    this.turn('Neck', _t1.setFromAxisAngle(X, -lean * .8).multiply(_t2.setFromAxisAngle(Y, -yaw * .2)));
    this.syncRoot();
    this.root.updateMatrixWorld(true);
    // the skates: the lead one up and round over the cap, the other a beat behind and tighter; staggered on landing
    const lx = (k: number) => k * L;
    const leadF = {
      x: keyed(u, [[0, .16 * L], [.18, .16 * L], [.3, lx(.34)], [.42, lx(.72)], [.54, lx(.6)], [.66, lx(.26)], [.74, .17 * L], [1, .17 * L]]),
      y: keyed(u, [[0, y0], [.18, y0 + .02], [.3, .82], [.42, 1.17], [.54, 1.02], [.66, y1 + .42], [.73, y1], [1, y1]]),
      z: keyed(u, [[0, -.38], [.18, -.36], [.3, -.24], [.42, .02], [.54, .3], [.66, .44], [.74, .47], [1, .56]]),
    };
    const trailF = {
      x: keyed(u, [[0, -.16 * L], [.24, -.16 * L], [.36, lx(.16)], [.48, lx(.56)], [.6, lx(.42)], [.7, lx(.08)], [.78, -.17 * L], [1, -.17 * L]]),
      y: keyed(u, [[0, y0], [.24, y0 + .02], [.36, .74], [.48, 1.14], [.6, .92], [.7, y1 + .32], [.77, y1], [1, y1]]),
      z: keyed(u, [[0, -.38], [.24, -.36], [.36, -.22], [.48, .04], [.6, .32], [.7, .43], [.78, .4], [1, .36]]),
    };
    const air = (f: { y: number; z: number }, floor: number) => clamp01((f.y - floor - .05) / .5);
    const feet: [T.Vector3, T.Vector3] = [vec(0, 0, 0), vec(0, 0, 0)], yawF: [number, number] = [.12, -.12];
    const poles: [T.Vector3, T.Vector3] = [vec(0, 0, 0), vec(0, 0, 0)];
    ([0, 1] as const).forEach(i => {
      const side = i ? -1 : 1, f = side === L ? leadF : trailF;
      // never through the boards: over the cap a skate is above it; never through a floor
      let y = Math.max(f.y, f.z < 0 ? y0 : y1);
      if (Math.abs(f.z) < .16) y = Math.max(y, CAP + .05 + .1 * (1 - Math.abs(f.z) / .16));
      feet[i].set(f.x, y + FY, f.z);
      const k = air({ y, z: f.z }, f.z < 0 ? y0 : y1);
      yawF[i] = side * .12 + L * .9 * k;
      // the knees up and out to the lead side (round the boards, not into them)
      poles[i].set(side * .25 + L * 1.1 * k, -.1 + .65 * k, 1 - .75 * k);
    });
    this.legs(feet, poles, yawF);
    // the gloves on the cap, both on the side away from the legs (out of their way), until he is over and off
    const topSide = m > 0 ? 'L' : 'R', lowSide = m > 0 ? 'R' : 'L';
    const plantAt = (side: 'L' | 'R') => { const sx = side === 'L' ? 1 : -1; return vec(sx === L ? sx * .08 : sx * .42, CAP + .02, (sx === L ? -.03 : .02)); };
    const reach = smooth(u / .08);
    const topOn = reach * (1 - smooth((u - .6) / .1)), lowOn = reach * (1 - smooth((u - .55) / .1));
    const land = smooth((u - .7) / .14);
    // the stick: planted, its shaft over the top and the blade down the far side → carried as he skates away
    const tp = plantAt(topSide), out = vec(.12 * Math.sign(tp.x || 1), -.5, 1).normalize();
    const plantTop = tp, plantHeel = tp.clone().addScaledVector(out, this.stickLength * .97);
    const skTop = this.mir(vec(.1, .98 - .14 * land, .3)).add(vec(hipX, 0, hipZ)), skHeel = this.mir(vec(-.5, 0, .98)).add(vec(hipX, 0, hipZ));
    const g = this.stick(mixV(skHeel, plantHeel, topOn), mixV(skTop, plantTop, topOn), 1, this.hand);
    this.arm(topSide, this.world(g.top), this.dirWorld(vec(m * .9, -.4, -.3)));
    this.arm(lowSide, this.world(g.low.clone().lerp(plantAt(lowSide), lowOn)), this.dirWorld(vec(-m * .9, -.3 + .5 * lowOn, -.3)));
  }

  /**
   * An on-ice official: an easy upright stride (or standing, knees soft), the head on the play, and the arms
   * giving the signals of the IIHF rule book — the arm straight up (delayed call, whistle), tripping (a chop at
   * the leg below the knee), hooking (a tug toward the stomach), holding (one wrist clasped), slashing (a chop
   * across the forearm), interference (arms crossed), boarding (a fist into the palm), charging (fists rolling),
   * high-sticking (both fists stacked at the forehead), roughing (a fist out from the shoulder), icing (arms folded
   * high on the chest), a wash-out, a point (to the penalty box, at the net); at a faceoff bent over with the
   * puck held out, then the drop.
   */
  officiate(o: OfficialPose) {
    this.reset();
    const t = o.t, g = o.gesture, amp = clamp01(o.amp);
    const into = smooth(Math.min(1, t / .22)); // arms swing into a signal
    const ready = g === 'ready' ? smooth(Math.min(1, t / .4)) : g === 'drop' ? 1 - smooth((t - .25) / .3) : 0;
    const walk = smooth(clamp01(o.walk ?? 0));
    const crouch = (.06 + .05 * amp + ready * .14 + (g === 'trip' ? .08 * into : 0)) * (1 - walk) + walk * walkCrouch(o.phase);
    this.rig.position.set(.03 * Math.sin(o.phase) * lerp(amp, .7, walk), LIFT - crouch, 0);
    const lean = .1 + .12 * amp + ready * .45 + (g === 'trip' ? .3 * into : 0) + (g === 'goal' ? .08 : 0);
    const look = Math.max(-1.2, Math.min(1.2, o.look ?? 0));
    const swing = .06 * amp * Math.sin(o.phase);
    this.turn('Abdomen', _t1.setFromAxisAngle(X, lean * .5));
    this.turn('Torso', _t1.setFromAxisAngle(Y, swing + look * .15).multiply(_t2.setFromAxisAngle(X, lean * .3)));
    this.turn('Chest', _t1.setFromAxisAngle(Y, look * .2).multiply(_t2.setFromAxisAngle(X, lean * .2)));
    this.turn('Neck', _t1.setFromAxisAngle(X, -lean * .75).multiply(_t2.setFromAxisAngle(Y, look * .55)));
    this.syncRoot();
    this.root.updateMatrixWorld(true);
    const feet: [T.Vector3, T.Vector3] = [vec(0, 0, 0), vec(0, 0, 0)], yaw: [number, number] = [0, 0];
    [1, -1].forEach((side, i) => {
      const ph = o.phase + (i ? Math.PI : 0), push = Math.max(0, Math.sin(ph)), back = Math.sin(ph);
      feet[i].set((.16 + .16 * push * amp + ready * .1) * side, .023 + LIFT * .2 + .05 * amp * smooth(Math.max(0, -Math.sin(ph + .5))), .05 - .22 * amp * back);
      yaw[i] = side * (.12 + .25 * amp * push);
      if (walk > 0) { const wf = walkFoot(ph, side); feet[i].lerp(wf.foot, walk); yaw[i] = lerp(yaw[i], wf.yaw, walk); }
    });
    this.legs(feet, [vec(.25, -.1, 1), vec(-.25, -.1, 1)], yaw);
    // shoulders (character space) — the arms are solved onto targets around them
    const sh = this.restRig.get('UpperArmL')?.pos ?? vec(.17, 1.42, 0);
    const sy = sh.y - crouch - lean * .12, sx = Math.abs(sh.x), sz = lean * .32;
    // walking: the arms swing against the legs (the left arm forward with the right foot)
    const armWalk = (side: 1 | -1) => walk * .2 * Math.sin(o.phase + (side > 0 ? 0 : Math.PI));
    const rest = (side: 1 | -1) => vec(side * (sx + .1 - .04 * walk), sy - .5 + .04 * Math.sin(o.phase + (side > 0 ? Math.PI : 0)) * amp + .03 * walk * Math.abs(armWalk(side)) * 4, sz + .08 + .1 * side * swing + armWalk(side));
    let L = rest(1), R = rest(-1);
    const poleOut = (side: 1 | -1) => vec(side, -.7, -.5), poleDown = (side: 1 | -1) => vec(side * .8, -1, -.2);
    let PL = poleOut(1), PR = poleOut(-1);
    const chest = sy - .18, front = sz + .32;
    const osc = (f: number) => Math.sin(t * f);
    const pointAt = (target: T.Vector3 | null | undefined, down = 0) => {
      const s0 = vec(-sx, sy, sz);
      const d = target ? target.clone().sub(s0) : vec(-1, 0, 1);
      d.y = Math.max(-.5, Math.min(.35, d.y * .2)) - down;
      // the right arm points to his right and forward: a target behind him or across his body is pointed at as far
      // round as the shoulder goes (the arm never wraps behind the back or through the chest)
      const flat = Math.hypot(d.x, d.z) || 1; d.x /= flat; d.z /= flat;
      if (d.x > -.3) { d.x = -.3; d.z = Math.sign(d.z || 1) * Math.sqrt(1 - .09); }
      if (d.z < -.35) { d.z = -.35; d.x = -Math.sqrt(1 - .35 * .35); }
      d.normalize();
      return s0.addScaledVector(d, .62);
    };
    switch (g) {
      case 'armUp': R = vec(-sx + .04, sy + .62, sz + .05); PR = vec(-1, 0, -.2); break;
      case 'point': R = pointAt(o.aim); PR = vec(-.3, -1, 0); break;
      case 'goal': R = pointAt(o.aim, .25); PR = vec(-.3, -1, 0); L = vec(sx + .05, sy - .45, sz + .2); break;
      case 'trip': R = vec(-.12, .55 + .06 * osc(10), sz + .32); PR = poleDown(-1); break;
      case 'hook': { const k = (osc(7) + 1) / 2; L = vec(.12, chest - .12, front + .12 - .2 * k); R = vec(-.12, chest - .12, front + .12 - .2 * k); PL = poleDown(1); PR = poleDown(-1); break; }
      case 'hold': L = vec(.02, chest - .05, front + .02); R = vec(-.06, chest - .05, front + .05); PL = poleDown(1); PR = poleDown(-1); break;
      case 'slash': L = vec(.18, chest, front + .05); R = vec(-.02, chest + .07 + .16 * Math.abs(osc(6)), front + .1); PL = poleDown(1); PR = vec(-1, -.3, -.3); break;
      case 'interference': L = vec(-.16, chest + .02, front - .06); R = vec(.16, chest + .05, front - .04); PL = poleDown(1); PR = poleDown(-1); break;
      case 'boarding': L = vec(.04, chest, front + .02); R = vec(-.04, chest + .02, front + .12 - .1 * Math.abs(osc(6))); PL = poleDown(1); PR = poleDown(-1); break;
      case 'charging': { const a = t * 9, c = vec(0, chest, front + .02); L = c.clone().add(vec(.09 * Math.cos(a), .09 * Math.sin(a), 0)); R = c.clone().add(vec(-.09 * Math.cos(a), -.09 * Math.sin(a), 0)); PL = poleDown(1); PR = poleDown(-1); break; }
      case 'highstick': L = vec(.03, sy + .24, front - .04); R = vec(.03, sy + .1, front); PL = vec(1, -.4, -.2); PR = vec(-1, -.4, -.2); break;
      case 'fist': R = vec(-sx - .55, sy + .05, sz + .25); PR = vec(0, -1, -.3); break;
      case 'icing': L = vec(-.12, sy - .08, front - .1); R = vec(.12, sy - .1, front - .08); PL = poleDown(1); PR = poleDown(-1); break;
      case 'washout': { const k = osc(7); L = vec(sx + .25 + .3 * k, sy - .05, front); R = vec(-sx - .25 - .3 * k, sy - .05, front); PL = vec(.3, -1, -.3); PR = vec(-.3, -1, -.3); break; }
      // elbowing: the left hand taps the right elbow, held out at the side
      case 'elbow': { const k = Math.abs(osc(8)); R = vec(-sx - .12, chest + .02, front + .1); L = vec(-sx + .02 + .05 * k, chest - .04, front - .02); PL = poleDown(1); PR = vec(-.2, -1, .2); break; }
      // a check to the head: the open hand taps the side of the helmet
      case 'head': R = vec(-.2, sy + .3 + .03 * osc(9), sz + .02); PR = vec(-.3, .8, -.2); break;
      // checking from behind: both arms pushed out from the chest, palms forward
      case 'behind': { const k = (osc(6) + 1) / 2; L = vec(.14, sy - .02, front + .1 + .28 * k); R = vec(-.14, sy - .02, front + .1 + .28 * k); PL = vec(.1, 1, .1); PR = vec(-.1, 1, .1); break; }
      // kneeing: the hand slaps the knee
      case 'knee': R = vec(-.14, .62 + .06 * Math.abs(osc(8)), sz + .28); PR = poleDown(-1); break;
      // delay of game: the open hand across the chest, then straight out in front
      case 'delay': { const k = smooth(Math.min(1, Math.max(0, (t - .5) / .4))); R = vec(-sx + (sx * 1.6) * (1 - k), chest + .04 + .1 * k, front + .02 + .45 * k); PR = vec(0, 1, .1); break; }
      case 'shake': R = vec(-.1, chest - .14 + .035 * osc(13), front + .42); PR = poleDown(-1); break;
      // breaking up a fight: both arms round the man in front of him (at his chest), tugging him back
      case 'separate': { const tug = .03 * Math.sin(t * 7); L = vec(.2, chest + .02, front + .3 - tug); R = vec(-.2, chest + .02, front + .3 - tug); PL = vec(1, -.4, -.3); PR = vec(-1, -.4, -.3); break; }
      case 'ready': case 'drop': {
        // holding the puck out over the dot; the windup brings it up and back a little, the throw snaps it down past the
        // puck's height and the arm swings back as he backs off
        const w = g === 'ready' ? smooth(clamp01(o.windup ?? 0)) : 0;
        const d = g === 'drop' ? smooth(Math.min(1, t / .12)) : 0, back = g === 'drop' ? smooth((t - .14) / .3) : 0;
        R = vec(-.06, sy - .3 + .26 * w - .34 * d + .1 * back, front + .3 - .1 * w + .06 * d - .25 * back); PR = poleDown(-1);
        if (g === 'drop' && t < .1) R.y += .26 * (1 - t / .1) * (1 - d);
        L = vec(.22, sy - .55 + .05 * w, sz + .25); break;
      }
      default: break;
    }
    // (the first signal of a fresh figure swings in from the side)
    if (!this.offArms && g !== 'none' && g !== 'ready' && g !== 'drop') { L = rest(1).lerp(L, into); R = rest(-1).lerp(R, into); }
    // From one signal to the next (the arm up → the infraction → the point to the box → down again) the hands and the
    // elbows travel from where they were — never a snap back to the side and up again, never an elbow flipping over —
    // and the hands swing a little out from the body on the way, not through it.
    const m = this.offArms;
    if (!m || m.g !== g || t < m.t0 - 1e-6) {
      // (the throw at a faceoff is quick on purpose: no blending into it)
      const from = m && !(m.g === 'ready' && g === 'drop') ? { L: m.L.clone(), R: m.R.clone(), PL: m.PL.clone(), PR: m.PR.clone() } : null;
      this.offArms = { g, t0: t, from, L: L.clone(), R: R.clone(), PL: PL.clone(), PR: PR.clone() };
    }
    const a = this.offArms!;
    if (a.from) {
      const k = smooth(clamp01((t - a.t0) / .32)), bulge = Math.sin(Math.PI * k) * .14;
      if (k >= 1) a.from = null;
      else {
        L = a.from.L.clone().lerp(L, k).add(vec(bulge, 0, bulge * .6)); R = a.from.R.clone().lerp(R, k).add(vec(-bulge, 0, bulge * .6));
        PL = a.from.PL.clone().lerp(PL, k).normalize(); PR = a.from.PR.clone().lerp(PR, k).normalize();
      }
    }
    a.L.copy(L); a.R.copy(R); a.PL.copy(PL); a.PR.copy(PR);
    this.arms(L, R, PL, PR);
  }
  private offArms: { g: string; t0: number; from: { L: T.Vector3; R: T.Vector3; PL: T.Vector3; PR: T.Vector3 } | null; L: T.Vector3; R: T.Vector3; PL: T.Vector3; PR: T.Vector3 } | null = null;

  private shadowCasters: T.Object3D[] | null = null;
  /** Off the ice the figure needs no shadow (the bench is outside the shadow map anyway): saves the shadow pass. */
  castShadows(on: boolean) {
    if (!this.shadowCasters) { this.shadowCasters = []; this.root.traverse(o => { if ((o as T.Mesh).isMesh && o.castShadow) this.shadowCasters!.push(o); }); }
    this.shadowCasters.forEach(o => { o.castShadow = on; });
  }

  dispose() {
    this.owned.geometries.forEach(g => g.dispose()); this.owned.materials.forEach(m => m.dispose()); this.owned.textures.forEach(t => t.dispose());
    this.root.removeFromParent();
  }
}
