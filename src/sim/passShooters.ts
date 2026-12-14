import type { LoadedMap, Vec2 } from '../types';
import type { ExternalThreat } from './moose';
import { isPersonPassable } from './terrain';

export type SafetyLevel = 'SAFE' | 'WARNING' | 'DANGER';

export interface PassShooter {
  id: string;
  name: string;
  pos: Vec2;
  sectorCenterRad: number;
  sectorWidthRad: number;
  rangeM: number;
  safety: SafetyLevel;
  reasons: string[];
  moving: boolean;
  moveTarget: Vec2 | null;
}

export interface PassLineState {
  shooters: PassShooter[];
  selectedId: string | null;
  maxShooters: number;
  nextId: number;
}

export const MAX_PASS_SHOOTERS = 5;
export const PASS_RANGE_M = 100;
export const PASS_MIN_SPACING_M = 60;
export const PASS_SAFETY_RANGE_M = 250;
export const DEFAULT_SECTOR_WIDTH_RAD = Math.PI / 2;
export const MIN_SECTOR_WIDTH_RAD = Math.PI / 6;
export const MAX_SECTOR_WIDTH_RAD = (Math.PI * 2) / 3;
export const ROTATION_STEP_RAD = Math.PI / 12;
export const PASS_WALK_SPEED_MS = 0.9;
export const PASS_WALK_NOISE_RADIUS_M = 90;
export const PASS_WALK_NOISE_STRENGTH = 0.6;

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
  [T.VESI]: 0.25,
  [T.SUO]: 0.7,
  [T.SOISTUMA]: 0.6,
  [T.PELTO]: 1.0,
  [T.KALLIO]: 0.6,
  [T.TIE]: 0.85,
  [T.METSATIE]: 0.8,
  [T.PELTOTIE]: 0.8,
  [T.POLKU]: 0.7,
  [T.KUUSIKKO]: 0.35,
  [T.MANNIKKO]: 0.45,
  [T.SEKAMETSA]: 0.4,
  [T.RAKENNUS]: 0,
  [T.RAUTATIE]: 0.6,
};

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

export function compassBearingDeg(rad: number): number {
  const deg = (rad * 180) / Math.PI;
  return Math.round((((90 - deg) % 360) + 360) % 360);
}

export function createPassLine(): PassLineState {
  return {
    shooters: [],
    selectedId: null,
    maxShooters: MAX_PASS_SHOOTERS,
    nextId: 1,
  };
}

export function canPlaceShooter(
  map: LoadedMap,
  line: PassLineState,
  pos: Vec2,
  ignoreId?: string
): { ok: boolean; reason: string } {
  if (!ignoreId && line.shooters.length >= line.maxShooters) {
    return { ok: false, reason: `Passimiehiä on jo ${line.maxShooters}.` };
  }
  if (pos[0] < 40 || pos[1] < 40 || pos[0] > map.widthM - 40 || pos[1] > map.heightM - 40) {
    return { ok: false, reason: 'Liian lähellä kartan reunaa.' };
  }
  const code = terrainAt(map, pos[0], pos[1]);
  if (code === T.VESI) {
    return { ok: false, reason: 'Veteen ei voi sijoittaa passimiestä.' };
  }
  if (code === T.RAKENNUS) {
    return { ok: false, reason: 'Rakennuksen päälle ei voi sijoittaa.' };
  }
  if (code === T.RAUTATIE) {
    return { ok: false, reason: 'Rautatielle ei voi sijoittaa.' };
  }
  for (const other of line.shooters) {
    if (other.id === ignoreId) {
      continue;
    }
    if (distance(pos, other.pos) < PASS_MIN_SPACING_M) {
      return { ok: false, reason: 'Liian lähellä toista passimiestä (vähintään 60 m).' };
    }
  }
  return { ok: true, reason: '' };
}

export function addShooter(map: LoadedMap, line: PassLineState, pos: Vec2): PassShooter | null {
  const check = canPlaceShooter(map, line, pos);
  if (!check.ok) {
    return null;
  }
  let number = 1;
  while (line.shooters.some((shooter) => shooter.name === `P${number}`)) {
    number += 1;
  }
  const shooter: PassShooter = {
    id: `pass-${line.nextId++}`,
    name: `P${number}`,
    pos: [pos[0], pos[1]],
    sectorCenterRad: defaultSectorAngle(map, line, pos),
    sectorWidthRad: DEFAULT_SECTOR_WIDTH_RAD,
    rangeM: PASS_RANGE_M,
    safety: 'SAFE',
    reasons: [],
    moving: false,
    moveTarget: null,
  };
  line.shooters.push(shooter);
  line.selectedId = shooter.id;
  evaluateSafety(map, line);
  return shooter;
}

function pathPassable(map: LoadedMap, from: Vec2, to: Vec2): boolean {
  const length = distance(from, to);
  const step = map.meta.cellSizeM * 0.75;
  const samples = Math.max(1, Math.ceil(length / step));
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    if (!isPersonPassable(map, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t)) {
      return false;
    }
  }
  return true;
}

export function moveShooter(
  map: LoadedMap,
  line: PassLineState,
  id: string,
  pos: Vec2
): { ok: boolean; reason: string } {
  const shooter = line.shooters.find((item) => item.id === id);
  if (!shooter) {
    return { ok: false, reason: 'Passimiestä ei löytynyt.' };
  }
  const check = canPlaceShooter(map, line, pos, id);
  if (!check.ok) {
    return check;
  }
  if (!pathPassable(map, shooter.pos, pos)) {
    return { ok: false, reason: 'Reitillä on este (vesialue, rakennus tai rautatie).' };
  }
  shooter.moveTarget = [pos[0], pos[1]];
  shooter.moving = true;
  return { ok: true, reason: '' };
}

export function stopShooterWalk(map: LoadedMap, line: PassLineState, id: string): void {
  const shooter = line.shooters.find((item) => item.id === id);
  if (!shooter) {
    return;
  }
  shooter.moving = false;
  shooter.moveTarget = null;
  evaluateSafety(map, line);
}

export function stepPassLine(map: LoadedMap, line: PassLineState, dt: number): boolean {
  let arrived = false;
  for (const shooter of line.shooters) {
    if (!shooter.moving || !shooter.moveTarget) {
      continue;
    }
    const dx = shooter.moveTarget[0] - shooter.pos[0];
    const dy = shooter.moveTarget[1] - shooter.pos[1];
    const remaining = Math.hypot(dx, dy);
    const step = PASS_WALK_SPEED_MS * dt;
    if (remaining <= step || remaining < 0.5) {
      shooter.pos = [shooter.moveTarget[0], shooter.moveTarget[1]];
      shooter.moving = false;
      shooter.moveTarget = null;
      arrived = true;
    } else {
      shooter.pos = [
        shooter.pos[0] + (dx / remaining) * step,
        shooter.pos[1] + (dy / remaining) * step,
      ];
    }
  }
  if (arrived) {
    evaluateSafety(map, line);
  }
  return arrived;
}

export function getPassThreats(line: PassLineState): ExternalThreat[] {
  const threats: ExternalThreat[] = [];
  for (const shooter of line.shooters) {
    if (!shooter.moving) {
      continue;
    }
    threats.push({
      pos: [shooter.pos[0], shooter.pos[1]],
      radiusM: PASS_WALK_NOISE_RADIUS_M,
      strength: PASS_WALK_NOISE_STRENGTH,
    });
  }
  return threats;
}

export function selectShooter(line: PassLineState, id: string | null): void {
  line.selectedId = id;
}

export function removeShooter(map: LoadedMap, line: PassLineState, id: string): void {
  line.shooters = line.shooters.filter((shooter) => shooter.id !== id);
  if (line.selectedId === id) {
    line.selectedId = null;
  }
  evaluateSafety(map, line);
}

export function rotateShooter(line: PassLineState, id: string, deltaRad: number): void {
  const shooter = line.shooters.find((item) => item.id === id);
  if (!shooter) {
    return;
  }
  shooter.sectorCenterRad = normalizeAngle(shooter.sectorCenterRad + deltaRad);
}

export function resizeShooter(line: PassLineState, id: string, deltaRad: number): void {
  const shooter = line.shooters.find((item) => item.id === id);
  if (!shooter) {
    return;
  }
  shooter.sectorWidthRad = clamp(
    shooter.sectorWidthRad + deltaRad,
    MIN_SECTOR_WIDTH_RAD,
    MAX_SECTOR_WIDTH_RAD
  );
}

export function evaluateSafety(map: LoadedMap, line: PassLineState): void {
  for (const shooter of line.shooters) {
    const reasons = new Set<string>();
    let danger = false;
    let warning = false;

    for (const other of line.shooters) {
      if (other.id === shooter.id) {
        continue;
      }
      const d = distance(shooter.pos, other.pos);
      if (d < PASS_MIN_SPACING_M) {
        warning = true;
        reasons.add('Liian lähellä toista passimiestä');
      }
      if (d <= PASS_SAFETY_RANGE_M) {
        const bearing = Math.atan2(other.pos[1] - shooter.pos[1], other.pos[0] - shooter.pos[0]);
        const diff = Math.abs(normalizeAngle(bearing - shooter.sectorCenterRad));
        if (diff <= shooter.sectorWidthRad / 2 + 0.05) {
          danger = true;
          reasons.add('Toinen passimies sektorissa');
        }
      }
    }

    const cell = map.meta.cellSizeM;
    const range = shooter.rangeM;
    let buildingFound = false;
    let roadFound = false;
    for (let dx = -range; dx <= range; dx += cell) {
      for (let dy = -range; dy <= range; dy += cell) {
        if (buildingFound && roadFound) {
          break;
        }
        const d = Math.hypot(dx, dy);
        if (d < 6 || d > range) {
          continue;
        }
        const angle = Math.atan2(dy, dx);
        if (Math.abs(normalizeAngle(angle - shooter.sectorCenterRad)) > shooter.sectorWidthRad / 2) {
          continue;
        }
        const code = terrainAt(map, shooter.pos[0] + dx, shooter.pos[1] + dy);
        if (code === T.RAKENNUS) {
          buildingFound = true;
        } else if (code === T.TIE || code === T.RAUTATIE) {
          roadFound = true;
        }
      }
    }
    if (buildingFound) {
      warning = true;
      reasons.add('Rakennus sektorissa');
    }
    if (roadFound) {
      warning = true;
      reasons.add('Julkinen tie tai rautatie sektorissa');
    }

    shooter.safety = danger ? 'DANGER' : warning ? 'WARNING' : 'SAFE';
    shooter.reasons = Array.from(reasons);
  }
}

export function defaultSectorAngle(map: LoadedMap, line: PassLineState, pos: Vec2): number {
  const directions = 24;
  const range = PASS_RANGE_M;
  let bestAngle = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < directions; i++) {
    const angle = (i / directions) * Math.PI * 2;
    let score = 0;
    for (let d = 10; d <= range; d += 10) {
      const code = terrainAt(map, pos[0] + Math.cos(angle) * d, pos[1] + Math.sin(angle) * d);
      score += VISIBILITY[code] ?? 0.4;
    }
    for (const other of line.shooters) {
      const dist = distance(pos, other.pos);
      if (dist > PASS_SAFETY_RANGE_M) {
        continue;
      }
      const bearing = Math.atan2(other.pos[1] - pos[1], other.pos[0] - pos[0]);
      if (Math.abs(normalizeAngle(bearing - angle)) < 0.45) {
        score -= 3;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestAngle = angle;
    }
  }
  return normalizeAngle(bestAngle);
}
