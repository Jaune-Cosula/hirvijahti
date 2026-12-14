import type { Vec2 } from '../types';
import type { DriverPlan } from './drivers';
import type { Moose, MooseWorld } from './moose';
import type { PassLineState } from './passShooters';
import { mooseRoleNameFi, terrainVisibility } from './shooting';

export type ReportKind = 'SEEN' | 'HEARD' | 'RADIO';

export interface HuntReport {
  id: number;
  kind: ReportKind;
  pos: Vec2;
  radiusM: number;
  createdAtSec: number;
  sourceName: string;
  messageFi: string;
}

export interface ReportState {
  reports: HuntReport[];
  seenAt: Record<string, number>;
  heardAt: Record<string, number>;
  nextId: number;
}

export const HEARING_RANGE_M = 200;
export const HEARING_RANGE_FLEE_M = 340;
export const HEARING_COOLDOWN_SEC = 300;
export const SIGHT_RANGE_M = 110;
export const SIGHT_COOLDOWN_SEC = 480;
export const REPORT_LIFETIME_SEEN_SEC = 3 * 3600;
export const REPORT_LIFETIME_HEARD_SEC = 90 * 60;
export const REPORT_LIFETIME_RADIO_SEC = 60 * 60;
const MAX_REPORTS = 24;

const COMPASS_FI = [
  'idässä',
  'koillisessa',
  'pohjoisessa',
  'luoteessa',
  'lännessä',
  'lounaassa',
  'etelässä',
  'kaakossa',
];

interface Hunter {
  name: string;
  pos: Vec2;
}

export function createReportState(): ReportState {
  return { reports: [], seenAt: {}, heardAt: {}, nextId: 1 };
}

function compassFi(bearingRad: number): string {
  const deg = (((bearingRad * 180) / Math.PI) % 360 + 360) % 360;
  const index = Math.round(deg / 45) % 8;
  return COMPASS_FI[index];
}

function allMoose(world: MooseWorld): Moose[] {
  return [world.herds[0].cow, ...world.herds[0].calves, world.bull];
}

function collectHunters(passLine: PassLineState, driverPlan: DriverPlan | null): Hunter[] {
  const hunters: Hunter[] = passLine.shooters.map((shooter) => ({
    name: shooter.name,
    pos: shooter.pos,
  }));
  if (driverPlan) {
    for (const driver of driverPlan.drivers) {
      hunters.push({ name: driver.name, pos: driver.pos });
    }
  }
  return hunters;
}

function nearestHunter(hunters: readonly Hunter[], pos: Vec2): Hunter | null {
  let best: Hunter | null = null;
  let bestDist = Infinity;
  for (const hunter of hunters) {
    const dist = Math.hypot(hunter.pos[0] - pos[0], hunter.pos[1] - pos[1]);
    if (dist < bestDist) {
      bestDist = dist;
      best = hunter;
    }
  }
  return best;
}

function addReport(
  state: ReportState,
  kind: ReportKind,
  pos: Vec2,
  radiusM: number,
  sourceName: string,
  messageFi: string,
  timeSec: number
): HuntReport {
  const report: HuntReport = {
    id: state.nextId++,
    kind,
    pos: [pos[0], pos[1]],
    radiusM,
    createdAtSec: timeSec,
    sourceName,
    messageFi,
  };
  state.reports.push(report);
  return report;
}

function pruneReports(state: ReportState, nowSec: number): void {
  state.reports = state.reports.filter((report) => {
    const lifetime =
      report.kind === 'SEEN'
        ? REPORT_LIFETIME_SEEN_SEC
        : report.kind === 'HEARD'
        ? REPORT_LIFETIME_HEARD_SEC
        : REPORT_LIFETIME_RADIO_SEC;
    return nowSec - report.createdAtSec <= lifetime;
  });
  if (state.reports.length > MAX_REPORTS) {
    state.reports.splice(0, state.reports.length - MAX_REPORTS);
  }
}

export function addRadioMessage(
  state: ReportState,
  sourceName: string,
  messageFi: string,
  timeSec: number
): HuntReport {
  const report = addReport(state, 'RADIO', [0, 0], 0, sourceName, messageFi, timeSec);
  pruneReports(state, timeSec);
  return report;
}

export function recordEncounterSighting(
  world: MooseWorld,
  state: ReportState,
  sourceName: string,
  sourcePos: Vec2,
  moose: Moose
): HuntReport {
  const bearing = Math.atan2(moose.pos[1] - sourcePos[1], moose.pos[0] - sourcePos[0]);
  const report = addReport(
    state,
    'SEEN',
    moose.pos,
    14,
    sourceName,
    `${sourceName}: ${mooseRoleNameFi(moose.role)} näkyvissä ${compassFi(bearing)}.`,
    world.timeSec
  );
  state.seenAt[moose.id] = world.timeSec;
  state.heardAt[moose.id] = world.timeSec;
  pruneReports(state, world.timeSec);
  return report;
}

export function computeVisibleMooseIds(
  world: MooseWorld,
  passLine: PassLineState | null,
  driverPlan: DriverPlan | null,
  forcedMooseId?: string | null
): Set<string> {
  const ids = new Set<string>();
  if (forcedMooseId) {
    ids.add(forcedMooseId);
  }
  if (!passLine) {
    return ids;
  }
  const hunters = collectHunters(passLine, driverPlan);
  if (hunters.length === 0) {
    return ids;
  }
  for (const moose of allMoose(world)) {
    if (moose.isHarvested) {
      continue;
    }
    for (const hunter of hunters) {
      const dist = Math.hypot(moose.pos[0] - hunter.pos[0], moose.pos[1] - hunter.pos[1]);
      const visibility = Math.min(
        terrainVisibility(world.map, hunter.pos[0], hunter.pos[1]),
        terrainVisibility(world.map, moose.pos[0], moose.pos[1])
      );
      const sightRange = SIGHT_RANGE_M * Math.max(0.4, Math.min(1.15, visibility));
      if (dist <= sightRange) {
        ids.add(moose.id);
        break;
      }
    }
  }
  return ids;
}

export function stepReports(
  world: MooseWorld,
  passLine: PassLineState | null,
  driverPlan: DriverPlan | null,
  state: ReportState
): HuntReport[] {
  if (!passLine) {
    return [];
  }
  const hunters = collectHunters(passLine, driverPlan);
  if (hunters.length === 0) {
    pruneReports(state, world.timeSec);
    return [];
  }

  const now = world.timeSec;
  const created: HuntReport[] = [];

  for (const moose of allMoose(world)) {
    if (moose.isHarvested) {
      continue;
    }
    const hunter = nearestHunter(hunters, moose.pos);
    if (!hunter) {
      continue;
    }
    const dx = moose.pos[0] - hunter.pos[0];
    const dy = moose.pos[1] - hunter.pos[1];
    const distanceM = Math.hypot(dx, dy);
    const bearing = Math.atan2(dy, dx);

    const visibility = Math.min(
      terrainVisibility(world.map, hunter.pos[0], hunter.pos[1]),
      terrainVisibility(world.map, moose.pos[0], moose.pos[1])
    );
    const sightRange = SIGHT_RANGE_M * Math.max(0.4, Math.min(1.15, visibility));
    const sightReady = now - (state.seenAt[moose.id] ?? -Infinity) >= SIGHT_COOLDOWN_SEC;
    if (distanceM <= sightRange && sightReady) {
      created.push(
        addReport(
          state,
          'SEEN',
          moose.pos,
          14,
          hunter.name,
          `${hunter.name}: näen hirven ${compassFi(bearing)}.`,
          now
        )
      );
      state.seenAt[moose.id] = now;
      state.heardAt[moose.id] = now;
      continue;
    }

    const moving = moose.state === 'FLEE' || moose.speed > 0.3;
    if (!moving) {
      continue;
    }
    const hearingRange = moose.state === 'FLEE' ? HEARING_RANGE_FLEE_M : HEARING_RANGE_M;
    const heardReady = now - (state.heardAt[moose.id] ?? -Infinity) >= HEARING_COOLDOWN_SEC;
    if (distanceM > hearingRange || !heardReady) {
      continue;
    }

    const fuzzyAngle = bearing + world.rng.range(-0.35, 0.35);
    const fuzzyDist = world.rng.range(25, 75);
    const fuzzyPos: Vec2 = [
      moose.pos[0] + Math.cos(fuzzyAngle) * fuzzyDist,
      moose.pos[1] + Math.sin(fuzzyAngle) * fuzzyDist,
    ];
    const radiusM = 90 + world.rng.range(0, 50);
    created.push(
      addReport(
        state,
        'HEARD',
        fuzzyPos,
        radiusM,
        hunter.name,
        `${hunter.name}: kuulen liikettä ${compassFi(bearing)}.`,
        now
      )
    );
    state.heardAt[moose.id] = now;
  }

  pruneReports(state, now);
  return created;
}
