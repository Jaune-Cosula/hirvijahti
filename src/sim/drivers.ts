import type { LoadedMap, Vec2 } from '../types';
import type { ExternalThreat } from './moose';
import { isDitchWater, isPersonPassable } from './terrain';

export const DRIVER_COUNT = 3;
export const DEFAULT_DRIVER_SPACING_M = 60;
export const MIN_DRIVER_SPACING_M = 20;
export const MAX_DRIVER_SPACING_M = 120;
export const DRIVER_SPEED_MS = 1.15;
export const DITCH_SPEED_FACTOR = 0.6;
export const DRIVER_NOISE_RADIUS_M = 220;
export const DRIVER_MIN_ROUTE_M = 120;
export const DRIVER_MAX_ROUTE_M = 2000;

export interface DriverAgent {
  id: string;
  name: string;
  pos: Vec2;
  heading: number;
  offsetM: number;
}

export interface DriverPlan {
  start: Vec2;
  end: Vec2;
  lengthM: number;
  distanceM: number;
  spacingM: number;
  active: boolean;
  finished: boolean;
  drivers: DriverAgent[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampSpacing(value: number): number {
  return clamp(value, MIN_DRIVER_SPACING_M, MAX_DRIVER_SPACING_M);
}

function isInsideMap(map: LoadedMap, point: Vec2): boolean {
  return (
    point[0] >= 40 &&
    point[1] >= 40 &&
    point[0] <= map.widthM - 40 &&
    point[1] <= map.heightM - 40
  );
}

function routePoint(start: Vec2, end: Vec2, distanceM: number, offsetM: number): Vec2 {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
  const dx = (end[0] - start[0]) / length;
  const dy = (end[1] - start[1]) / length;
  const px = -dy;
  const py = dx;
  return [start[0] + dx * distanceM + px * offsetM, start[1] + dy * distanceM + py * offsetM];
}

export function canCreateDriverRoute(
  map: LoadedMap,
  start: Vec2,
  end: Vec2,
  spacingM = DEFAULT_DRIVER_SPACING_M
): { ok: boolean; reason: string } {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (length < DRIVER_MIN_ROUTE_M) {
    return { ok: false, reason: `Reitti on liian lyhyt (vähintään ${DRIVER_MIN_ROUTE_M} m).` };
  }
  if (length > DRIVER_MAX_ROUTE_M) {
    return { ok: false, reason: `Reitti on liian pitkä (enintään ${DRIVER_MAX_ROUTE_M} m).` };
  }
  if (!isInsideMap(map, start) || !isInsideMap(map, end)) {
    return { ok: false, reason: 'Reitti on liian lähellä kartan reunaa.' };
  }

  const spacing = clampSpacing(spacingM);
  const offsets = [-spacing, 0, spacing];
  const step = map.meta.cellSizeM * 0.75;
  const samples = Math.max(2, Math.ceil(length / step));
  for (let i = 0; i <= samples; i++) {
    const distanceM = (i / samples) * length;
    for (const offset of offsets) {
      const point = routePoint(start, end, distanceM, offset);
      if (!isInsideMap(map, point)) {
        return { ok: false, reason: 'Reitti on liian lähellä kartan reunaa.' };
      }
      if (!isPersonPassable(map, point[0], point[1])) {
        return {
          ok: false,
          reason: 'Reitillä on ylittämätön vesialue, rakennus tai rautatie.',
        };
      }
    }
  }
  return { ok: true, reason: '' };
}

export function createDriverPlan(
  map: LoadedMap,
  start: Vec2,
  end: Vec2,
  spacingM = DEFAULT_DRIVER_SPACING_M
): DriverPlan | null {
  const spacing = clampSpacing(spacingM);
  const check = canCreateDriverRoute(map, start, end, spacing);
  if (!check.ok) {
    return null;
  }
  const lengthM = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const heading = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const offsets = [-spacing, 0, spacing];
  const drivers: DriverAgent[] = offsets.map((offset, index) => {
    const pos = routePoint(start, end, 0, offset);
    return {
      id: `driver-${index + 1}`,
      name: `A${index + 1}`,
      pos,
      heading,
      offsetM: offset,
    };
  });
  return {
    start: [start[0], start[1]],
    end: [end[0], end[1]],
    lengthM,
    distanceM: 0,
    spacingM: spacing,
    active: false,
    finished: false,
    drivers,
  };
}

export function rebuildDriverPlan(
  map: LoadedMap,
  plan: DriverPlan,
  spacingM: number
): { ok: boolean; reason: string } {
  const spacing = clampSpacing(spacingM);
  const check = canCreateDriverRoute(map, plan.start, plan.end, spacing);
  if (!check.ok) {
    return check;
  }
  const offsets = [-spacing, 0, spacing];
  plan.spacingM = spacing;
  plan.drivers = plan.drivers.map((driver, index) => {
    const offset = offsets[index] ?? driver.offsetM;
    return {
      ...driver,
      offsetM: offset,
      pos: routePoint(plan.start, plan.end, plan.distanceM, offset),
    };
  });
  return { ok: true, reason: '' };
}

function updateDriverPositions(plan: DriverPlan): void {
  const heading = Math.atan2(plan.end[1] - plan.start[1], plan.end[0] - plan.start[0]);
  for (const driver of plan.drivers) {
    driver.pos = routePoint(plan.start, plan.end, plan.distanceM, driver.offsetM);
    driver.heading = heading;
  }
}

export function setDriverPlanActive(plan: DriverPlan, active: boolean): void {
  if (plan.finished && active) {
    return;
  }
  plan.active = active;
}

export function stepDrivers(map: LoadedMap, plan: DriverPlan, dt: number): void {
  if (!plan.active || plan.finished) {
    return;
  }
  const crossingDitch = plan.drivers.some((driver) =>
    isDitchWater(map, driver.pos[0], driver.pos[1])
  );
  const speed = DRIVER_SPEED_MS * (crossingDitch ? DITCH_SPEED_FACTOR : 1);
  plan.distanceM += speed * dt;
  if (plan.distanceM >= plan.lengthM) {
    plan.distanceM = plan.lengthM;
    plan.active = false;
    plan.finished = true;
  }
  updateDriverPositions(plan);
}

export function getDriverThreats(plan: DriverPlan): ExternalThreat[] {
  if (!plan.active) {
    return [];
  }
  return plan.drivers.map((driver) => ({
    pos: [driver.pos[0], driver.pos[1]],
    radiusM: DRIVER_NOISE_RADIUS_M,
    strength: 1,
  }));
}
