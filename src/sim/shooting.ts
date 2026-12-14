import type { LoadedMap, Vec2 } from '../types';
import { spookMoose, type Moose, type MooseWorld } from './moose';
import type { PassLineState, PassShooter } from './passShooters';
import type { DriverPlan } from './drivers';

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

const VISIBILITY: Record<number, number> = {
  [T.VESI]: 1.1,
  [T.SUO]: 0.85,
  [T.SOISTUMA]: 0.7,
  [T.PELTO]: 1.2,
  [T.KALLIO]: 0.9,
  [T.TIE]: 1.05,
  [T.METSATIE]: 1.0,
  [T.PELTOTIE]: 1.05,
  [T.POLKU]: 0.9,
  [T.KUUSIKKO]: 0.55,
  [T.MANNIKKO]: 0.7,
  [T.SEKAMETSA]: 0.65,
  [T.RAKENNUS]: 0.2,
  [T.RAUTATIE]: 0.9,
};

const COVER: Record<number, number> = {
  [T.VESI]: 0.05,
  [T.SUO]: 0.25,
  [T.SOISTUMA]: 0.45,
  [T.PELTO]: 0.1,
  [T.KALLIO]: 0.2,
  [T.TIE]: 0.05,
  [T.METSATIE]: 0.1,
  [T.PELTOTIE]: 0.1,
  [T.POLKU]: 0.2,
  [T.KUUSIKKO]: 0.68,
  [T.MANNIKKO]: 0.45,
  [T.SEKAMETSA]: 0.55,
  [T.RAKENNUS]: 0.7,
  [T.RAUTATIE]: 0.1,
};

export const AIM_MAX_SEC = 12;
export const AIM_MAX_BONUS = 0.2;
export const CLOSE_RANGE_AWARENESS_M = 25;

export interface ShotOdds {
  clean: number;
  wound: number;
  miss: number;
}

export interface Encounter {
  shooterId: string;
  mooseId: string;
  startedAtSec: number;
  observationSec: number;
  observedCalfIds: string[];
  calfConfidence: number;
  aimSec: number;
  outOfViewSec: number;
  result: EncounterResult | null;
}

export type EncounterResultKind = 'CLEAN' | 'WOUND' | 'MISS' | 'PASSED' | 'MISSED';

export interface EncounterResult {
  kind: EncounterResultKind;
  messageFi: string;
  orphanedCalves: number;
}

export interface EncounterMetrics {
  shooter: PassShooter;
  target: Moose;
  distanceM: number;
  effectiveRangeM: number;
  inSector: boolean;
  inRange: boolean;
  visible: boolean;
  lineSafe: boolean;
  lineReasons: string[];
  sectorWarning: boolean;
  sectorReasons: string[];
  coverFactor: number;
  terrainName: string;
  targetState: Moose['state'];
  aimSec: number;
  aimBonus: number;
  odds: ShotOdds;
  canShoot: boolean;
  blockReasons: string[];
}

export interface EncounterCandidate {
  shooter: PassShooter;
  moose: Moose;
}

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

export function terrainVisibility(map: LoadedMap, x: number, y: number): number {
  return VISIBILITY[terrainAt(map, x, y)] ?? 0.6;
}

function terrainCover(map: LoadedMap, x: number, y: number): number {
  return COVER[terrainAt(map, x, y)] ?? 0.4;
}

function terrainName(map: LoadedMap, x: number, y: number): string {
  return map.meta.terrainLegend[String(terrainAt(map, x, y))] ?? 'Tuntematon';
}

export function mooseRoleNameFi(role: Moose['role']): string {
  return role === 'COW' ? 'Lehmä' : role === 'CALF' ? 'Vasa' : 'Sonni';
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) {
    return distance(point, a);
  }
  const t = clamp(((point[0] - a[0]) * vx + (point[1] - a[1]) * vy) / len2, 0, 1);
  return Math.hypot(point[0] - (a[0] + vx * t), point[1] - (a[1] + vy * t));
}

function lineSafety(
  world: MooseWorld,
  passLine: PassLineState,
  driverPlan: DriverPlan | null,
  shooter: PassShooter,
  target: Moose
): { safe: boolean; reasons: string[] } {
  const reasons = new Set<string>();
  const dx = target.pos[0] - shooter.pos[0];
  const dy = target.pos[1] - shooter.pos[1];
  const length = Math.hypot(dx, dy) || 1;
  const direction: Vec2 = [dx / length, dy / length];
  const end: Vec2 = [
    target.pos[0] + direction[0] * 60,
    target.pos[1] + direction[1] * 60,
  ];

  for (const other of passLine.shooters) {
    if (other.id === shooter.id) {
      continue;
    }
    if (distanceToSegment(other.pos, shooter.pos, end) < 18) {
      reasons.add('Toinen passimies ampumalinjalla');
    }
  }

  if (driverPlan) {
    for (const driver of driverPlan.drivers) {
      if (distanceToSegment(driver.pos, shooter.pos, end) < 18) {
        reasons.add('Ajomies ampumalinjalla');
      }
    }
  }

  const cell = world.map.meta.cellSizeM;
  for (let d = cell; d <= 60; d += cell * 0.75) {
    const x = target.pos[0] + direction[0] * d;
    const y = target.pos[1] + direction[1] * d;
    if (terrainAt(world.map, x, y) === T.RAKENNUS) {
      reasons.add('Rakennus ampumalinjan taustalla');
      break;
    }
  }

  return { safe: reasons.size === 0, reasons: Array.from(reasons) };
}

function computeShotOdds(
  world: MooseWorld,
  shooter: PassShooter,
  target: Moose,
  distanceM: number,
  aimBonus: number
): ShotOdds {
  let clean: number;
  let wound: number;
  if (distanceM <= 30) {
    clean = 0.93;
    wound = 0.07;
  } else if (distanceM <= 60) {
    const t = (distanceM - 30) / 30;
    clean = 0.93 - t * 0.03;
    wound = 0.07 + t * 0.17;
  } else if (distanceM <= 80) {
    const t = (distanceM - 60) / 20;
    clean = 0.9 - t * 0.06;
    wound = 0.24 - t * 0.04;
  } else {
    const t = Math.min(1, (distanceM - 80) / 20);
    clean = 0.84 - t * 0.08;
    wound = 0.2 - t * 0.02;
  }

  clean *= 1 - terrainCover(world.map, target.pos[0], target.pos[1]) * 0.55;
  if (target.state === 'FLEE' || target.speed > 1.5) {
    clean *= 0.6;
    wound *= 0.9;
  } else if (target.speed > 0.5) {
    clean *= 0.85;
  }
  if (target.role === 'CALF') {
    clean *= 0.75;
    wound *= 0.8;
  }
  if (target.isWounded) {
    clean = Math.min(0.9, clean + 0.05);
  }

  // Shooter's own skill is deliberately abstract for the MVP.
  clean *= 0.92;
  clean += aimBonus;
  clean = clamp(clean, 0.05, 0.92);
  wound = clamp(wound, 0.05, Math.max(0.06, 0.95 - clean));
  const miss = Math.max(0.03, 1 - clean - wound);
  return { clean, wound, miss };
}

export function findEncounter(
  world: MooseWorld,
  passLine: PassLineState,
  isAllowed?: (moose: Moose) => boolean
): EncounterCandidate | null {
  if (passLine.shooters.length === 0) {
    return null;
  }
  let best: { shooter: PassShooter; moose: Moose; score: number } | null = null;

  for (const shooter of passLine.shooters) {
    // Kävelevä passimies ei voi ampua eikä havaita sektorillaan.
    if (shooter.moving) {
      continue;
    }
    for (const moose of [world.herds[0].cow, ...world.herds[0].calves, world.bull]) {
      if (moose.isHarvested) {
        continue;
      }
      if (isAllowed && !isAllowed(moose)) {
        continue;
      }
      const dx = moose.pos[0] - shooter.pos[0];
      const dy = moose.pos[1] - shooter.pos[1];
      const dist = Math.hypot(dx, dy);
      const bearing = Math.atan2(dy, dx);
      // Lähellä oleva hirvi huomataan sektorin suunnasta riippumatta.
      if (dist > CLOSE_RANGE_AWARENESS_M) {
        // Aloita vasta selvästi sektorin sisältä, jotta reunalla kävelevä hirvi
        // ei avaa tilannetta vain sulkeutuakseen heti uudelleen.
        const sectorMargin = Math.min(0.12, shooter.sectorWidthRad * 0.15);
        if (
          Math.abs(normalizeAngle(bearing - shooter.sectorCenterRad)) >
          shooter.sectorWidthRad / 2 - sectorMargin
        ) {
          continue;
        }
      }
      const visibility = Math.min(
        terrainVisibility(world.map, shooter.pos[0], shooter.pos[1]),
        terrainVisibility(world.map, moose.pos[0], moose.pos[1])
      );
      const effectiveRange = shooter.rangeM * clamp(visibility, 0.35, 1.15);
      // Myös kantaman on oltava voimassa: pelkkä näkyvyys voi yltää yli
      // ampumakantaman, jolloin tilanne sulkeutuisi saman tien.
      if (dist > Math.min(effectiveRange, shooter.rangeM) || dist < 2) {
        continue;
      }
      const adultPriority = moose.role === 'CALF' ? 0 : 1000;
      const score = adultPriority - dist;
      if (!best || score > best.score) {
        best = { shooter, moose, score };
      }
    }
  }

  return best ? { shooter: best.shooter, moose: best.moose } : null;
}

export function createEncounter(world: MooseWorld, candidate: EncounterCandidate): Encounter {
  return {
    shooterId: candidate.shooter.id,
    mooseId: candidate.moose.id,
    startedAtSec: world.timeSec,
    observationSec: 0,
    observedCalfIds: [],
    calfConfidence: 0.15,
    aimSec: 0,
    outOfViewSec: 0,
    result: null,
  };
}

export function stepEncounterAim(world: MooseWorld, encounter: Encounter, dt: number): void {
  if (encounter.result) {
    return;
  }
  const target = [world.herds[0].cow, ...world.herds[0].calves, world.bull].find(
    (moose) => moose.id === encounter.mooseId
  );
  if (!target || target.isHarvested) {
    return;
  }
  if (target.state !== 'FLEE' && target.speed <= 0.5) {
    encounter.aimSec = Math.min(AIM_MAX_SEC, encounter.aimSec + dt);
  } else if (target.speed <= 1.5) {
    encounter.aimSec = Math.max(0, encounter.aimSec - dt);
  } else {
    encounter.aimSec = 0;
  }
}

export function getEncounterMetrics(
  world: MooseWorld,
  passLine: PassLineState,
  driverPlan: DriverPlan | null,
  encounter: Encounter
): EncounterMetrics | null {
  const shooter = passLine.shooters.find((item) => item.id === encounter.shooterId);
  const target = [world.herds[0].cow, ...world.herds[0].calves, world.bull].find(
    (item) => item.id === encounter.mooseId
  );
  if (!shooter || !target) {
    return null;
  }

  const dx = target.pos[0] - shooter.pos[0];
  const dy = target.pos[1] - shooter.pos[1];
  const distanceM = Math.hypot(dx, dy);
  const bearing = Math.atan2(dy, dx);
  const inSector =
    distanceM <= CLOSE_RANGE_AWARENESS_M ||
    Math.abs(normalizeAngle(bearing - shooter.sectorCenterRad)) <= shooter.sectorWidthRad / 2;
  const visibility = Math.min(
    terrainVisibility(world.map, shooter.pos[0], shooter.pos[1]),
    terrainVisibility(world.map, target.pos[0], target.pos[1])
  );
  const effectiveRangeM = shooter.rangeM * clamp(visibility, 0.35, 1.15);
  const visible = distanceM <= effectiveRangeM;
  const inRange = distanceM <= shooter.rangeM;
  const line = lineSafety(world, passLine, driverPlan, shooter, target);
  const coverFactor = terrainCover(world.map, target.pos[0], target.pos[1]);
  const aimBonus = AIM_MAX_BONUS * clamp(encounter.aimSec / AIM_MAX_SEC, 0, 1);
  const odds = computeShotOdds(world, shooter, target, distanceM, aimBonus);

  const blockReasons: string[] = [];
  if (!inSector) {
    blockReasons.push('Hirvi ei ole ampumasektorissa');
  }
  if (!inRange) {
    blockReasons.push('Hirvi on kantaman ulkopuolella');
  }
  if (!visible) {
    blockReasons.push('Ei näköyhteyttä');
  }
  if (!line.safe) {
    blockReasons.push(...line.reasons);
  }
  if (target.isHarvested) {
    blockReasons.push('Hirvi on jo kaadettu');
  }

  return {
    shooter,
    target,
    distanceM,
    effectiveRangeM,
    inSector,
    inRange,
    visible,
    lineSafe: line.safe,
    lineReasons: line.reasons,
    sectorWarning: shooter.safety !== 'SAFE',
    sectorReasons: shooter.reasons,
    coverFactor,
    terrainName: terrainName(world.map, target.pos[0], target.pos[1]),
    targetState: target.state,
    aimSec: encounter.aimSec,
    aimBonus,
    odds,
    canShoot:
      inSector &&
      inRange &&
      visible &&
      line.safe &&
      !target.isHarvested &&
      encounter.result === null,
    blockReasons,
  };
}

export function updateCalfObservation(
  world: MooseWorld,
  encounter: Encounter,
  seconds: number
): void {
  encounter.observationSec += seconds;
  const cow = world.herds[0].cow;
  if (encounter.mooseId !== cow.id) {
    encounter.calfConfidence = 0;
    return;
  }
  const base = 0.15 + encounter.observationSec / 25;
  const confidence = clamp(base + 0.18, 0, 0.95);
  encounter.calfConfidence = confidence;

  for (const calf of world.herds[0].calves) {
    if (calf.isHarvested) {
      continue;
    }
    const hiddenScore =
      0.2 +
      clamp(distance(calf.pos, cow.pos) / 40, 0, 1) * 0.35 +
      terrainCover(world.map, calf.pos[0], calf.pos[1]) * 0.35 +
      (calf.state === 'BED' ? 0.1 : 0);
    if (confidence >= hiddenScore && !encounter.observedCalfIds.includes(calf.id)) {
      encounter.observedCalfIds.push(calf.id);
    }
  }
}

function cleanKillMessage(
  target: Moose,
  distanceM: number,
  orphanedCalves: number
): string {
  const role = mooseRoleNameFi(target.role);
  let message = `Puhdas kaato: ${role}, ${Math.round(distanceM)} m.`;
  if (orphanedCalves === 1) {
    message += ' 1 vasa jäi orvoksi.';
  } else if (orphanedCalves > 1) {
    message += ` ${orphanedCalves} vasaa jäi orvoksi.`;
  }
  return message;
}

export function resolveEncounterShot(
  world: MooseWorld,
  passLine: PassLineState,
  driverPlan: DriverPlan | null,
  encounter: Encounter
): { result: EncounterResult; metrics: EncounterMetrics } | { error: string } {
  const metrics = getEncounterMetrics(world, passLine, driverPlan, encounter);
  if (!metrics) {
    return { error: 'Ampumatilanne ei ole enää voimassa.' };
  }
  if (!metrics.canShoot) {
    return { error: metrics.blockReasons[0] ?? 'Laukaus ei ole turvallinen.' };
  }

  const roll = world.rng.next();
  const { clean, wound } = metrics.odds;
  const target = metrics.target;
  const shooter = metrics.shooter;
  let result: EncounterResult;

  if (roll < clean) {
    target.isHarvested = true;
    target.speed = 0;
    let orphanedCalves = 0;
    if (target.role === 'COW') {
      const calves = world.herds[0].calves.filter((calf) => !calf.isHarvested);
      orphanedCalves = calves.length;
      for (const calf of calves) {
        calf.state = 'ALERT';
        calf.speed = 0;
        calf.target = null;
      }
    } else if (target.role === 'CALF') {
      const cow = world.herds[0].cow;
      if (!cow.isHarvested) {
        spookMoose(world, cow, shooter.pos);
      }
    }
    result = {
      kind: 'CLEAN',
      messageFi: cleanKillMessage(target, metrics.distanceM, orphanedCalves),
      orphanedCalves,
    };
  } else if (roll < clean + wound) {
    target.isWounded = true;
    target.woundSeverity = Math.max(target.woundSeverity, world.rng.range(0.5, 0.9));
    spookMoose(world, target, shooter.pos, true);
    if (target.role === 'CALF') {
      const cow = world.herds[0].cow;
      if (!cow.isHarvested) {
        spookMoose(world, cow, shooter.pos);
      }
    }
    result = {
      kind: 'WOUND',
      messageFi: `Haavakko: ${mooseRoleNameFi(target.role)}, ${Math.round(
        metrics.distanceM
      )} m. Eläin pakeni.`,
      orphanedCalves: 0,
    };
  } else {
    spookMoose(world, target, shooter.pos);
    if (target.role === 'CALF') {
      const cow = world.herds[0].cow;
      if (!cow.isHarvested) {
        spookMoose(world, cow, shooter.pos);
      }
    }
    result = {
      kind: 'MISS',
      messageFi: `Ohilaukaus: ${mooseRoleNameFi(target.role)}, ${Math.round(
        metrics.distanceM
      )} m. Eläin pakeni.`,
      orphanedCalves: 0,
    };
  }

  encounter.result = result;
  return { result, metrics };
}
