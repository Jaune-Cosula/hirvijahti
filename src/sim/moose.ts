import type { LoadedMap, Vec2 } from '../types';
import { hashString, Rng } from './rng';

export type MooseRole = 'COW' | 'CALF' | 'BULL';
export type MooseState = 'FEED' | 'BED' | 'TRAVEL' | 'ALERT' | 'FLEE' | 'HELD';
export type Activity = 'FEED' | 'BED';

export interface Moose {
  id: string;
  role: MooseRole;
  pos: Vec2;
  heading: number;
  speed: number;
  state: MooseState;
  activity: Activity;
  target: Vec2 | null;
  activityTarget: Vec2 | null;
  pauseSec: number;
  energy: number;
  stress: number;
  homeCenter: Vec2;
  homeRadius: number;
  feedingSpots: Vec2[];
  beddingSpots: Vec2[];
  lastTrackX: number;
  lastTrackY: number;
  lastTrackTime: number;
  followOffset: number;
  stuckSec: number;
  lastTargetDist: number;
  lastPressureSec: number;
  isHarvested: boolean;
  isWounded: boolean;
  woundSeverity: number;
  heldByDog: boolean;
  holdRemainingSec: number;
  holdDogPos: Vec2 | null;
  dogImmuneUntilSec: number;
}

export interface ExternalThreat {
  pos: Vec2;
  radiusM: number;
  strength: number;
}

export interface TrackPoint {
  x: number;
  y: number;
  t: number;
  role: MooseRole;
}

export interface MooseHerd {
  id: string;
  cow: Moose;
  calves: Moose[];
}

export interface MooseWorld {
  map: LoadedMap;
  seed: number;
  rng: Rng;
  timeSec: number;
  startTimeSec: number;
  endTimeSec: number;
  dayEnded: boolean;
  herds: MooseHerd[];
  bull: Moose;
  tracks: TrackPoint[];
  composition: number;
}

export interface MooseWorldSnapshot {
  seed: number;
  rngState: number;
  timeSec: number;
  startTimeSec: number;
  endTimeSec: number;
  dayEnded: boolean;
  herds: MooseHerd[];
  bull: Moose;
  tracks: TrackPoint[];
  composition: number;
}

export function exportMooseWorld(world: MooseWorld): MooseWorldSnapshot {
  return {
    seed: world.seed,
    rngState: world.rng.getState(),
    timeSec: world.timeSec,
    startTimeSec: world.startTimeSec,
    endTimeSec: world.endTimeSec,
    dayEnded: world.dayEnded,
    herds: world.herds,
    bull: world.bull,
    tracks: world.tracks,
    composition: world.composition,
  };
}

function normalizeMooseDogState(moose: Moose): void {
  if (typeof moose.heldByDog !== 'boolean') {
    moose.heldByDog = false;
  }
  if (typeof moose.holdRemainingSec !== 'number') {
    moose.holdRemainingSec = 0;
  }
  if (!Array.isArray(moose.holdDogPos)) {
    moose.holdDogPos = null;
  }
  if (typeof moose.dogImmuneUntilSec !== 'number') {
    moose.dogImmuneUntilSec = 0;
  }
}

export function importMooseWorld(
  map: LoadedMap,
  snapshot: MooseWorldSnapshot
): MooseWorld {
  for (const herd of snapshot.herds) {
    normalizeMooseDogState(herd.cow);
    for (const calf of herd.calves) {
      normalizeMooseDogState(calf);
    }
  }
  normalizeMooseDogState(snapshot.bull);
  return {
    map,
    seed: snapshot.seed,
    rng: new Rng(snapshot.rngState),
    timeSec: snapshot.timeSec,
    startTimeSec: snapshot.startTimeSec,
    endTimeSec: snapshot.endTimeSec,
    dayEnded: snapshot.dayEnded,
    herds: snapshot.herds,
    bull: snapshot.bull,
    tracks: snapshot.tracks ?? [],
    composition: snapshot.composition,
  };
}

export interface MooseSummary {
  timeSec: number;
  calves: number;
  cowState: MooseState;
  bullState: MooseState;
  cowPos: Vec2;
  bullPos: Vec2;
  cowHarvested: boolean;
  bullHarvested: boolean;
}

export const MOOSE_STATE_FI: Record<MooseState, string> = {
  FEED: 'Ruokailu',
  BED: 'Makuu',
  TRAVEL: 'Siirtyminen',
  ALERT: 'Varuillaan',
  FLEE: 'Pako',
  HELD: 'Haukussa',
};

export const MOOSE_ROLE_FI: Record<MooseRole, string> = {
  COW: 'Lehmä',
  CALF: 'Vasa',
  BULL: 'Sonni',
};

const T = {
  VESI: 0,
  SUO: 1,
  SOISTUMA: 2,
  PELTO: 3,
  KALLIO: 4,
  TIE: 5,
  METSATIE: 6,
  PELTOTIE: 7,
  POLKU: 8,
  KUUSIKKO: 9,
  MANNIKKO: 10,
  SEKAMETSA: 11,
  RAKENNUS: 12,
  RAUTATIE: 13,
} as const;

const SPEED: Record<number, number> = {
  [T.VESI]: 0.35,
  [T.SUO]: 0.65,
  [T.SOISTUMA]: 0.8,
  [T.PELTO]: 1.0,
  [T.KALLIO]: 0.85,
  [T.TIE]: 1.15,
  [T.METSATIE]: 1.15,
  [T.PELTOTIE]: 1.1,
  [T.POLKU]: 0.95,
  [T.KUUSIKKO]: 0.85,
  [T.MANNIKKO]: 0.95,
  [T.SEKAMETSA]: 0.9,
  [T.RAKENNUS]: 0.2,
  [T.RAUTATIE]: 0.9,
};

const FEED_BASE: Record<number, number> = {
  [T.PELTO]: 3.2,
  [T.SUO]: 3.4,
  [T.SOISTUMA]: 2.2,
  [T.KUUSIKKO]: 1.2,
  [T.MANNIKKO]: 1.1,
  [T.SEKAMETSA]: 1.4,
};

const BED_BASE: Record<number, number> = {
  [T.KUUSIKKO]: 3.4,
  [T.SEKAMETSA]: 2.9,
  [T.SOISTUMA]: 2.1,
  [T.MANNIKKO]: 1.8,
};

const HOME_BASE: Record<number, number> = {
  [T.KUUSIKKO]: 2.6,
  [T.MANNIKKO]: 2.2,
  [T.SEKAMETSA]: 2.4,
  [T.SOISTUMA]: 1.8,
  [T.SUO]: 1.4,
  [T.PELTO]: 0.8,
};

const DAY_START_SEC = 7 * 3600;
const DAY_END_SEC = 17 * 3600;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeAngle(angle: number): number {
  while (angle > Math.PI) {
    angle -= Math.PI * 2;
  }
  while (angle < -Math.PI) {
    angle += Math.PI * 2;
  }
  return angle;
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function terrainAt(map: LoadedMap, x: number, y: number): number {
  const [nx, ny] = map.meta.grid;
  const cell = map.meta.cellSizeM;
  const c = clamp(Math.floor(x / cell), 0, nx - 1);
  const r = clamp(Math.floor(y / cell), 0, ny - 1);
  return map.terrain[r * nx + c];
}

function isPassable(map: LoadedMap, x: number, y: number): boolean {
  const code = terrainAt(map, x, y);
  return code !== T.RAKENNUS;
}

function isDryPassable(map: LoadedMap, x: number, y: number): boolean {
  const code = terrainAt(map, x, y);
  return code !== T.VESI && code !== T.RAKENNUS;
}

function terrainSpeed(code: number): number {
  return SPEED[code] ?? 0.85;
}

function countNearby(map: LoadedMap, x: number, y: number, radius: number, codes: readonly number[]): number {
  let count = 0;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    for (const r of [radius * 0.55, radius]) {
      const code = terrainAt(map, x + Math.cos(angle) * r, y + Math.sin(angle) * r);
      if (codes.includes(code)) {
        count += 1;
      }
    }
  }
  return count;
}

function homeScore(map: LoadedMap, x: number, y: number, mode: 'COW' | 'BULL'): number {
  const code = terrainAt(map, x, y);
  if (!isPassable(map, x, y) || code === T.RAUTATIE) {
    return -1;
  }
  let score = HOME_BASE[code] ?? 0;
  if (score <= 0) {
    return -1;
  }
  score += countNearby(map, x, y, 100, [T.SUO, T.PELTO, T.VESI]) * 0.25;
  score -= countNearby(map, x, y, 70, [T.TIE, T.METSATIE, T.PELTOTIE, T.POLKU, T.RAKENNUS]) * 0.45;
  if (mode === 'BULL') {
    score -= countNearby(map, x, y, 100, [T.PELTO]) * 0.2;
  }
  return score;
}

function spotScore(map: LoadedMap, x: number, y: number, kind: Activity): number {
  const code = terrainAt(map, x, y);
  if (!isPassable(map, x, y) || code === T.RAUTATIE || code === T.KALLIO) {
    return -1;
  }
  let score = kind === 'FEED' ? FEED_BASE[code] ?? 0 : BED_BASE[code] ?? 0;
  if (score <= 0) {
    return -1;
  }
  if (kind === 'FEED') {
    score += countNearby(map, x, y, 90, [T.PELTO, T.SUO, T.VESI]) * 0.3;
  } else {
    score += countNearby(map, x, y, 90, [T.SUO, T.VESI, T.SOISTUMA]) * 0.35;
  }
  score -= countNearby(map, x, y, 60, [T.TIE, T.METSATIE, T.PELTOTIE, T.POLKU, T.RAKENNUS]) * 0.5;
  return score;
}

function pickHome(
  map: LoadedMap,
  rng: Rng,
  mode: 'COW' | 'BULL',
  exclude?: Vec2,
  minDistance = 0
): Vec2 {
  const [nx, ny] = map.meta.grid;
  const cell = map.meta.cellSizeM;
  const margin = 8;
  const candidates: Array<{ x: number; y: number; score: number }> = [];
  for (let r = margin; r < ny - margin; r += 6) {
    for (let c = margin; c < nx - margin; c += 6) {
      const x = (c + 0.5) * cell;
      const y = (r + 0.5) * cell;
      if (exclude && Math.hypot(x - exclude[0], y - exclude[1]) < minDistance) {
        continue;
      }
      const score = homeScore(map, x, y, mode);
      if (score > 0) {
        candidates.push({ x, y, score: score + rng.range(0, 0.5) });
      }
    }
  }
  if (candidates.length === 0) {
    for (let i = 0; i < 400; i++) {
      const x = rng.range(80, map.widthM - 80);
      const y = rng.range(80, map.heightM - 80);
      if (isPassable(map, x, y)) {
        return [x, y];
      }
    }
    return [map.widthM / 2, map.heightM / 2];
  }
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.slice(0, Math.min(30, candidates.length));
  const chosen = top[Math.floor(rng.next() * Math.min(12, top.length))];
  return [chosen.x, chosen.y];
}

function sampleSpots(
  map: LoadedMap,
  rng: Rng,
  center: Vec2,
  radius: number,
  kind: Activity,
  count: number
): Vec2[] {
  const found: Array<{ x: number; y: number; score: number }> = [];
  for (let i = 0; i < 500; i++) {
    const angle = rng.angle();
    const dist = Math.sqrt(rng.next()) * radius;
    const x = center[0] + Math.cos(angle) * dist;
    const y = center[1] + Math.sin(angle) * dist;
    if (x < 70 || y < 70 || x > map.widthM - 70 || y > map.heightM - 70) {
      continue;
    }
    const score = spotScore(map, x, y, kind);
    if (score > 0.5) {
      found.push({ x, y, score: score + rng.range(0, 0.4) });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const out: Vec2[] = [];
  for (const spot of found) {
    if (out.every((p) => Math.hypot(p[0] - spot.x, p[1] - spot.y) > 45)) {
      out.push([spot.x, spot.y]);
      if (out.length >= count) {
        break;
      }
    }
  }
  for (let i = 0; i < 200 && out.length < count; i++) {
    const angle = rng.angle();
    const dist = rng.range(30, radius);
    const x = center[0] + Math.cos(angle) * dist;
    const y = center[1] + Math.sin(angle) * dist;
    if (isPassable(map, x, y) && out.every((p) => Math.hypot(p[0] - x, p[1] - y) > 45)) {
      out.push([x, y]);
    }
  }
  if (out.length === 0) {
    out.push([center[0], center[1]]);
  }
  return out;
}

function linePassable(map: LoadedMap, from: Vec2, to: Vec2): boolean {
  const dist = distance(from, to);
  const steps = Math.max(1, Math.ceil(dist / (map.meta.cellSizeM * 0.5)));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (!isDryPassable(map, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t)) {
      return false;
    }
  }
  return true;
}

function pickFromSpots(map: LoadedMap, spots: Vec2[], rng: Rng, current: Vec2): Vec2 {
  if (spots.length === 0) {
    return [current[0], current[1]];
  }
  const far = spots.filter((spot) => distance(spot, current) > 80);
  const reachable = far.filter((spot) => linePassable(map, current, spot));
  const pool = reachable.length > 0 ? reachable : far.length > 0 ? far : spots;
  const chosen = pool[Math.floor(rng.next() * pool.length)];
  return [chosen[0], chosen[1]];
}

function pickMicro(map: LoadedMap, rng: Rng, center: Vec2, radius: number): Vec2 {
  for (let i = 0; i < 40; i++) {
    const angle = rng.angle();
    const dist = rng.range(6, radius);
    const x = center[0] + Math.cos(angle) * dist;
    const y = center[1] + Math.sin(angle) * dist;
    if (isPassable(map, x, y)) {
      return [x, y];
    }
  }
  return [center[0], center[1]];
}

function createMoose(
  id: string,
  role: MooseRole,
  pos: Vec2,
  heading: number,
  homeCenter: Vec2,
  homeRadius: number,
  feedingSpots: Vec2[],
  beddingSpots: Vec2[],
  followOffset = 0
): Moose {
  return {
    id,
    role,
    pos: [pos[0], pos[1]],
    heading,
    speed: 0,
    state: 'FEED',
    activity: 'FEED',
    target: null,
    activityTarget: null,
    pauseSec: 0,
    energy: 0.85,
    stress: 0,
    homeCenter: [homeCenter[0], homeCenter[1]],
    homeRadius,
    feedingSpots,
    beddingSpots,
    lastTrackX: pos[0],
    lastTrackY: pos[1],
    lastTrackTime: 0,
    followOffset,
    stuckSec: 0,
    lastTargetDist: 0,
    lastPressureSec: -9999,
    isHarvested: false,
    isWounded: false,
    woundSeverity: 0,
    heldByDog: false,
    holdRemainingSec: 0,
    holdDogPos: null,
    dogImmuneUntilSec: 0,
  };
}

export function createMooseWorld(
  map: LoadedMap,
  seed = (hashString(map.meta.name) ^ 0x5f3759df) >>> 0
): MooseWorld {
  const rng = new Rng(seed);
  const cowHome = pickHome(map, rng, 'COW');
  let bullHome = pickHome(map, rng, 'BULL', cowHome, 1200);
  if (distance(cowHome, bullHome) < 700) {
    bullHome = pickHome(map, rng, 'BULL', cowHome, 600);
  }

  const cowRadius = rng.range(430, 650);
  const bullRadius = rng.range(680, 980);
  const cowFeed = sampleSpots(map, rng, cowHome, cowRadius, 'FEED', 5);
  const cowBed = sampleSpots(map, rng, cowHome, cowRadius, 'BED', 4);
  const bullFeed = sampleSpots(map, rng, bullHome, bullRadius, 'FEED', 5);
  const bullBed = sampleSpots(map, rng, bullHome, bullRadius, 'BED', 4);

  const cow = createMoose('cow', 'COW', cowFeed[0], rng.angle(), cowHome, cowRadius, cowFeed, cowBed);
  cow.activityTarget = [cowFeed[0][0], cowFeed[0][1]];
  cow.target = pickMicro(map, rng, cowFeed[0], 35);

  const roll = rng.next();
  const calfCount = roll < 0.35 ? 0 : roll < 0.8 ? 1 : 2;
  const calves: Moose[] = [];
  for (let i = 0; i < calfCount; i++) {
    const angle = cow.heading + Math.PI + (i - (calfCount - 1) / 2) * 0.8;
    const dist = rng.range(7, 14);
    const pos: Vec2 = [cow.pos[0] + Math.cos(angle) * dist, cow.pos[1] + Math.sin(angle) * dist];
    const calf = createMoose(
      `calf-${i + 1}`,
      'CALF',
      pos,
      cow.heading,
      cowHome,
      cowRadius,
      cowFeed,
      cowBed,
      (i - (calfCount - 1) / 2) * 0.7
    );
    calf.target = [cow.pos[0], cow.pos[1]];
    calf.activityTarget = [cow.pos[0], cow.pos[1]];
    calves.push(calf);
  }

  const bull = createMoose('bull', 'BULL', bullFeed[0], rng.angle(), bullHome, bullRadius, bullFeed, bullBed);
  bull.activityTarget = [bullFeed[0][0], bullFeed[0][1]];
  bull.target = pickMicro(map, rng, bullFeed[0], 35);

  const world: MooseWorld = {
    map,
    seed,
    rng,
    timeSec: DAY_START_SEC,
    startTimeSec: DAY_START_SEC,
    endTimeSec: DAY_END_SEC,
    dayEnded: false,
    herds: [{ id: 'cow-herd', cow, calves }],
    bull,
    tracks: [],
    composition: calfCount,
  };

  for (const moose of allMoose(world)) {
    moose.lastTrackTime = world.timeSec;
    world.tracks.push({ x: moose.pos[0], y: moose.pos[1], t: world.timeSec, role: moose.role });
  }

  return world;
}

export function allMoose(world: MooseWorld): Moose[] {
  return [world.herds[0].cow, ...world.herds[0].calves, world.bull];
}

export function spookMoose(
  world: MooseWorld,
  moose: Moose,
  threatPos: Vec2,
  wounded = false
): void {
  startFlee(world, moose, threatPos);
  if (wounded) {
    moose.isWounded = true;
    moose.woundSeverity = Math.max(moose.woundSeverity, 0.55);
  }
}

export function getMooseSummary(world: MooseWorld): MooseSummary {
  const herd = world.herds[0];
  return {
    timeSec: world.timeSec,
    calves: herd.calves.length,
    cowState: herd.cow.state,
    bullState: world.bull.state,
    cowPos: [herd.cow.pos[0], herd.cow.pos[1]],
    bullPos: [world.bull.pos[0], world.bull.pos[1]],
    cowHarvested: herd.cow.isHarvested,
    bullHarvested: world.bull.isHarvested,
  };
}

export function formatClock(timeSec: number): string {
  const total = Math.max(0, Math.floor(timeSec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function scheduledActivity(timeSec: number): Activity {
  const hour = timeSec / 3600;
  return hour < 10 ? 'FEED' : hour < 14 ? 'BED' : 'FEED';
}

function moveMoose(
  world: MooseWorld,
  moose: Moose,
  target: Vec2 | null,
  desiredSpeed: number,
  dt: number
): void {
  if (!target) {
    moose.speed = 0;
    return;
  }
  const map = world.map;
  const dx = target[0] - moose.pos[0];
  const dy = target[1] - moose.pos[1];
  const dist = Math.hypot(dx, dy);
  if (dist < 0.8) {
    moose.speed = 0;
    return;
  }
  const desiredHeading = Math.atan2(dy, dx);
  const code = terrainAt(map, moose.pos[0], moose.pos[1]);
  const speed = Math.max(0, desiredSpeed) * terrainSpeed(code);
  const step = Math.min(dist, speed * dt);
  if (step <= 0.0001) {
    moose.speed = 0;
    return;
  }

  const offsets = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.85, -1.85, 2.3, -2.3, Math.PI];
  let bestX = moose.pos[0];
  let bestY = moose.pos[1];
  let bestHeading = moose.heading;
  let bestScore = -Infinity;
  for (const offset of offsets) {
    const heading = normalizeAngle(desiredHeading + offset);
    const x = clamp(moose.pos[0] + Math.cos(heading) * step, 40, map.widthM - 40);
    const y = clamp(moose.pos[1] + Math.sin(heading) * step, 40, map.heightM - 40);
    if (!isPassable(map, x, y)) {
      continue;
    }
    const remaining = Math.hypot(target[0] - x, target[1] - y);
    const score = -remaining - Math.abs(offset) * 0.45;
    if (score > bestScore) {
      bestScore = score;
      bestX = x;
      bestY = y;
      bestHeading = heading;
    }
  }

  if (bestScore === -Infinity) {
    moose.speed = 0;
    moose.target = null;
    return;
  }

  moose.heading = bestHeading;
  const moved = Math.hypot(bestX - moose.pos[0], bestY - moose.pos[1]);
  moose.pos = [bestX, bestY];
  moose.speed = moved / dt;
}

function setTravelTarget(moose: Moose, spot: Vec2): void {
  moose.activityTarget = [spot[0], spot[1]];
  moose.target = [spot[0], spot[1]];
  moose.stuckSec = 0;
  moose.lastTargetDist = distance(moose.pos, spot);
}

function nearestThreat(
  pos: Vec2,
  threats: readonly ExternalThreat[]
): { threat: ExternalThreat; distanceM: number; pressure: number } | null {
  let best: { threat: ExternalThreat; distanceM: number; pressure: number } | null = null;
  for (const threat of threats) {
    const distanceM = distance(pos, threat.pos);
    if (distanceM > threat.radiusM) {
      continue;
    }
    const pressure = Math.max(0, 1 - distanceM / threat.radiusM) * threat.strength;
    if (!best || pressure > best.pressure) {
      best = { threat, distanceM, pressure };
    }
  }
  return best;
}

function startFlee(world: MooseWorld, moose: Moose, threatPos: Vec2): void {
  const away = Math.atan2(moose.pos[1] - threatPos[1], moose.pos[0] - threatPos[0]);
  let target: Vec2 | null = null;
  for (let i = 0; i < 16; i++) {
    const angle = away + world.rng.range(-0.55, 0.55);
    const dist = world.rng.range(240, 430);
    const x = clamp(moose.pos[0] + Math.cos(angle) * dist, 40, world.map.widthM - 40);
    const y = clamp(moose.pos[1] + Math.sin(angle) * dist, 40, world.map.heightM - 40);
    if (isDryPassable(world.map, x, y)) {
      target = [x, y];
      break;
    }
    if (!target && isPassable(world.map, x, y)) {
      target = [x, y];
    }
  }
  if (!target) {
    target = [
      clamp(moose.pos[0] + Math.cos(away) * 280, 40, world.map.widthM - 40),
      clamp(moose.pos[1] + Math.sin(away) * 280, 40, world.map.heightM - 40),
    ];
  }
  moose.target = target;
  moose.state = 'FLEE';
  moose.speed = 0;
  moose.stress = 1;
  moose.pauseSec = 0;
  moose.heldByDog = false;
  moose.holdRemainingSec = 0;
  moose.holdDogPos = null;
}

function resumeActivity(world: MooseWorld, moose: Moose, activity: Activity): void {
  moose.activity = activity;
  const spots = activity === 'BED' ? moose.beddingSpots : moose.feedingSpots;
  const spot = pickFromSpots(world.map, spots, world.rng, moose.pos);
  setTravelTarget(moose, spot);
  moose.state = 'TRAVEL';
  moose.pauseSec = 0;
  moose.lastPressureSec = -9999;
  moose.stress = Math.max(0, moose.stress - 0.5);
}

function stepLead(
  world: MooseWorld,
  moose: Moose,
  dt: number,
  activity: Activity,
  threats: readonly ExternalThreat[]
): void {
  if (moose.isHarvested) {
    return;
  }
  const threat = nearestThreat(moose.pos, threats);
  const pressure = threat ? threat.pressure : 0;
  if (pressure > 0.08) {
    moose.lastPressureSec = world.timeSec;
  }

  if (moose.state === 'HELD' && !moose.heldByDog) {
    moose.state = 'ALERT';
    moose.target = null;
    moose.speed = 0;
    moose.lastPressureSec = world.timeSec;
  }

  if (moose.heldByDog && moose.state !== 'FLEE') {
    moose.state = 'HELD';
    moose.speed = 0;
    moose.target = null;
    if (moose.holdDogPos) {
      moose.heading = Math.atan2(
        moose.holdDogPos[1] - moose.pos[1],
        moose.holdDogPos[0] - moose.pos[0]
      );
    }
    if (pressure > 0.45 && threat) {
      startFlee(world, moose, threat.threat.pos);
      return;
    }
    const remaining = typeof moose.holdRemainingSec === 'number' ? moose.holdRemainingSec : 0;
    moose.holdRemainingSec = remaining - dt;
    if (moose.holdRemainingSec <= 0) {
      moose.dogImmuneUntilSec = world.timeSec + 900;
      startFlee(world, moose, moose.holdDogPos ?? threat?.threat.pos ?? moose.pos);
      return;
    }
    return;
  }

  if (moose.state === 'FLEE') {
    moose.stress = Math.min(1, moose.stress + dt * 0.2);
    if (!moose.target || distance(moose.pos, moose.target) < 25) {
      if (pressure > 0.05 && threat) {
        startFlee(world, moose, threat.threat.pos);
      } else {
        moose.state = 'ALERT';
        moose.target = null;
        moose.speed = 0;
      }
    }
    if (moose.state === 'FLEE') {
      const fleeSpeed = moose.isWounded
        ? 3.6 * Math.max(0.35, 1 - moose.woundSeverity * 0.6)
        : 3.6;
      moveMoose(world, moose, moose.target, fleeSpeed, dt);
      return;
    }
  }

  if (moose.state === 'ALERT') {
    moose.speed = 0;
    if (pressure > 0.45 && threat) {
      startFlee(world, moose, threat.threat.pos);
      return;
    }
    if (world.timeSec - moose.lastPressureSec > 45) {
      resumeActivity(world, moose, activity);
    }
    return;
  }

  if (pressure > 0.45 && threat) {
    startFlee(world, moose, threat.threat.pos);
    return;
  }
  if (pressure > 0.12 && threat) {
    moose.state = 'ALERT';
    moose.target = null;
    moose.speed = 0;
    moose.heading = Math.atan2(
      threat.threat.pos[1] - moose.pos[1],
      threat.threat.pos[0] - moose.pos[0]
    );
    moose.stress = Math.min(1, moose.stress + dt * 0.35);
    return;
  }

  if (moose.activity !== activity) {
    moose.activity = activity;
    const spots = activity === 'BED' ? moose.beddingSpots : moose.feedingSpots;
    const spot = pickFromSpots(world.map, spots, world.rng, moose.pos);
    setTravelTarget(moose, spot);
    moose.state = 'TRAVEL';
    moose.pauseSec = 0;
  }

  if (moose.state === 'TRAVEL') {
    if (!moose.target) {
      const spots = moose.activity === 'BED' ? moose.beddingSpots : moose.feedingSpots;
      const spot = pickFromSpots(world.map, spots, world.rng, moose.pos);
      setTravelTarget(moose, spot);
    }

    let targetDist = moose.target ? distance(moose.pos, moose.target) : 0;
    if (targetDist > 12) {
      if (targetDist < moose.lastTargetDist - 0.5) {
        moose.lastTargetDist = targetDist;
        moose.stuckSec = 0;
      } else {
        moose.stuckSec += dt;
      }
      if (moose.stuckSec > 90) {
        const spots = moose.activity === 'BED' ? moose.beddingSpots : moose.feedingSpots;
        const spot = pickFromSpots(world.map, spots, world.rng, moose.pos);
        setTravelTarget(moose, spot);
        targetDist = moose.target ? distance(moose.pos, moose.target) : 0;
      }
    }

    const travelSpeed = moose.role === 'BULL' ? 1.35 : 1.2;
    moveMoose(world, moose, moose.target, travelSpeed, dt);
    if (moose.target && distance(moose.pos, moose.target) < 12) {
      moose.state = moose.activity;
      moose.speed = 0;
      moose.stuckSec = 0;
      moose.lastTargetDist = 0;
      if (moose.activity === 'BED') {
        moose.target = null;
        moose.pauseSec = 9999;
      } else {
        moose.pauseSec = world.rng.range(15, 40);
        moose.target = pickMicro(world.map, world.rng, moose.activityTarget ?? moose.pos, 35);
      }
    }
  } else if (moose.state === 'FEED') {
    if (moose.pauseSec > 0) {
      moose.pauseSec = Math.max(0, moose.pauseSec - dt);
      moose.speed = 0;
      return;
    }
    if (!moose.target || distance(moose.pos, moose.target) < 8) {
      moose.target = pickMicro(world.map, world.rng, moose.activityTarget ?? moose.pos, 35);
      moose.pauseSec = world.rng.range(6, 18);
    }
    moveMoose(world, moose, moose.target, world.rng.range(0.35, 0.65), dt);
  } else if (moose.state === 'BED') {
    moose.speed = 0;
  }
}

function stepCalves(world: MooseWorld, herd: MooseHerd, dt: number): void {
  const cow = herd.cow;
  const forwardX = Math.cos(cow.heading);
  const forwardY = Math.sin(cow.heading);
  const sideX = Math.cos(cow.heading + Math.PI / 2);
  const sideY = Math.sin(cow.heading + Math.PI / 2);
  const count = herd.calves.length;

  herd.calves.forEach((calf, index) => {
    if (calf.isHarvested) {
      return;
    }
    if (calf.heldByDog && calf.state !== 'FLEE') {
      calf.state = 'HELD';
      calf.speed = 0;
      calf.target = null;
      if (calf.holdDogPos) {
        calf.heading = Math.atan2(
          calf.holdDogPos[1] - calf.pos[1],
          calf.holdDogPos[0] - calf.pos[0]
        );
      }
      const remaining = typeof calf.holdRemainingSec === 'number' ? calf.holdRemainingSec : 0;
      calf.holdRemainingSec = remaining - dt;
      if (calf.holdRemainingSec <= 0) {
        calf.dogImmuneUntilSec = world.timeSec + 900;
        startFlee(world, calf, calf.holdDogPos ?? calf.pos);
      }
      return;
    }
    if (cow.isHarvested) {
      calf.state = 'ALERT';
      calf.speed = 0;
      calf.target = null;
      return;
    }
    let target: Vec2;
    if (cow.state === 'FLEE') {
      const side = calf.followOffset * 2 + (index - (count - 1) / 2) * 5;
      target = [
        cow.pos[0] - forwardX * 12 + sideX * side,
        cow.pos[1] - forwardY * 12 + sideY * side,
      ];
      calf.state = 'FLEE';
      const d = distance(calf.pos, target);
      if (d < 2.5) {
        calf.speed = 0;
      } else {
        moveMoose(world, calf, target, Math.max(1.4, cow.speed * 1.12), dt);
      }
      return;
    }
    if (cow.state === 'ALERT' || cow.state === 'HELD') {
      const angle = calf.followOffset + index * 2.1 + 0.7;
      target = [cow.pos[0] + Math.cos(angle) * 5, cow.pos[1] + Math.sin(angle) * 5];
      calf.state = 'ALERT';
      const d = distance(calf.pos, target);
      if (d < 2.5) {
        calf.speed = 0;
      } else {
        moveMoose(world, calf, target, 0.8, dt);
      }
      return;
    }
    if (cow.state === 'BED') {
      const angle = calf.followOffset + index * 2.1 + 0.7;
      target = [cow.pos[0] + Math.cos(angle) * 6, cow.pos[1] + Math.sin(angle) * 6];
    } else if (cow.state === 'TRAVEL') {
      const side = calf.followOffset * 2 + (index - (count - 1) / 2) * 4;
      target = [
        cow.pos[0] - forwardX * 10 + sideX * side,
        cow.pos[1] - forwardY * 10 + sideY * side,
      ];
    } else {
      const angle = cow.heading + Math.PI + calf.followOffset + (index - (count - 1) / 2) * 0.5;
      target = [cow.pos[0] + Math.cos(angle) * 14, cow.pos[1] + Math.sin(angle) * 14];
    }

    const dist = distance(calf.pos, target);
    if (dist < 2.5) {
      calf.speed = 0;
      calf.state = cow.state === 'BED' ? 'BED' : cow.state === 'FEED' ? 'FEED' : 'TRAVEL';
      return;
    }
    calf.state = 'TRAVEL';
    const speed =
      cow.state === 'BED' ? 0.7 : cow.state === 'TRAVEL' ? Math.max(0.8, cow.speed * 1.15) : 0.6;
    moveMoose(world, calf, target, speed, dt);
  });
}

function recordTracks(world: MooseWorld): void {
  for (const moose of allMoose(world)) {
    if (moose.isHarvested) {
      continue;
    }
    const spacing = moose.role === 'CALF' ? 4 : 6;
    const moved = Math.hypot(moose.pos[0] - moose.lastTrackX, moose.pos[1] - moose.lastTrackY);
    if (moved >= spacing) {
      world.tracks.push({
        x: moose.pos[0],
        y: moose.pos[1],
        t: world.timeSec,
        role: moose.role,
      });
      moose.lastTrackX = moose.pos[0];
      moose.lastTrackY = moose.pos[1];
      moose.lastTrackTime = world.timeSec;
    }
  }
  if (world.tracks.length > 12000) {
    world.tracks.splice(0, world.tracks.length - 10000);
  }
}

export function stepMooseWorld(
  world: MooseWorld,
  dt: number,
  threats: readonly ExternalThreat[] = []
): void {
  if (world.dayEnded) {
    return;
  }
  world.timeSec = Math.min(world.endTimeSec, world.timeSec + dt);
  const activity = scheduledActivity(world.timeSec);

  for (const herd of world.herds) {
    if (!herd.cow.isHarvested) {
      stepLead(world, herd.cow, dt, activity, threats);
    }
    stepCalves(world, herd, dt);
  }
  if (!world.bull.isHarvested) {
    stepLead(world, world.bull, dt, activity, threats);
  }
  recordTracks(world);

  if (world.timeSec >= world.endTimeSec) {
    world.dayEnded = true;
  }
}
