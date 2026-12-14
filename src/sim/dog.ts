import type { LoadedMap, Vec2 } from '../types';
import type { Moose, MooseWorld } from './moose';
import type { PassLineState } from './passShooters';
import { isPersonPassable } from './terrain';

export type DogStateName = 'IDLE' | 'SEARCH' | 'BARK' | 'RETURN';

export interface DogState {
  name: string;
  pos: Vec2;
  heading: number;
  state: DogStateName;
  handlerId: string | null;
  targetMooseId: string | null;
  searchTarget: Vec2 | null;
  workSec: number;
}

export interface DogEvent {
  messageFi: string;
}

export const DOG_NAME = 'Rekku';
export const DOG_SPEED_MS = 2.4;
export const DOG_SEARCH_RADIUS_M = 700;
export const DOG_BARK_RANGE_M = 55;
export const DOG_BARK_KEEP_M = 36;
export const DOG_BARK_MIN_M = 22;
export const DOG_HOLD_MIN_SEC = 900;
export const DOG_HOLD_MAX_SEC = 1500;
export const DOG_HOLD_IMMUNITY_SEC = 900;
export const DOG_MAX_WORK_SEC = 2400;
export const DOG_RETURN_RADIUS_M = 10;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function allMoose(world: MooseWorld): Moose[] {
  return [world.herds[0].cow, ...world.herds[0].calves, world.bull];
}

function findMoose(world: MooseWorld, id: string | null): Moose | null {
  if (!id) {
    return null;
  }
  return allMoose(world).find((moose) => moose.id === id) ?? null;
}

export function createDogState(pos: Vec2, handlerId: string | null): DogState {
  return {
    name: DOG_NAME,
    pos: [pos[0], pos[1]],
    heading: 0,
    state: 'IDLE',
    handlerId,
    targetMooseId: null,
    searchTarget: null,
    workSec: 0,
  };
}

function resolveHandler(
  passLine: PassLineState | null,
  dog: DogState
): { id: string; pos: Vec2 } | null {
  if (!passLine || passLine.shooters.length === 0) {
    return null;
  }
  const shooter =
    (dog.handlerId ? passLine.shooters.find((item) => item.id === dog.handlerId) : null) ??
    passLine.shooters[0];
  dog.handlerId = shooter.id;
  return { id: shooter.id, pos: shooter.pos };
}

function moveDogToward(
  map: LoadedMap,
  dog: DogState,
  target: Vec2,
  speed: number,
  dt: number
): void {
  const dx = target[0] - dog.pos[0];
  const dy = target[1] - dog.pos[1];
  const dist = Math.hypot(dx, dy);
  if (dist < 0.5) {
    return;
  }
  const desired = Math.atan2(dy, dx);
  const step = Math.min(dist, speed * dt);
  const offsets = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2, Math.PI];
  for (const offset of offsets) {
    const heading = desired + offset;
    const x = clamp(dog.pos[0] + Math.cos(heading) * step, 30, map.widthM - 30);
    const y = clamp(dog.pos[1] + Math.sin(heading) * step, 30, map.heightM - 30);
    if (!isPersonPassable(map, x, y)) {
      continue;
    }
    dog.pos = [x, y];
    dog.heading = heading;
    return;
  }
}

function pickTarget(
  world: MooseWorld,
  dog: DogState,
  anchor: Vec2
): Moose | null {
  let best: Moose | null = null;
  let bestScore = Infinity;
  for (const moose of allMoose(world)) {
    if (moose.isHarvested) {
      continue;
    }
    if (world.timeSec < (moose.dogImmuneUntilSec ?? 0)) {
      continue;
    }
    if (moose.state === 'FLEE') {
      continue;
    }
    if (distance(moose.pos, anchor) > DOG_SEARCH_RADIUS_M) {
      continue;
    }
    const score = distance(dog.pos, moose.pos) + (moose.role === 'CALF' ? 150 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = moose;
    }
  }
  return best;
}

function pickPatrolPoint(map: LoadedMap, world: MooseWorld, center: Vec2): Vec2 | null {
  for (let i = 0; i < 30; i++) {
    const angle = world.rng.angle();
    const dist = world.rng.range(60, 240);
    const x = clamp(center[0] + Math.cos(angle) * dist, 40, map.widthM - 40);
    const y = clamp(center[1] + Math.sin(angle) * dist, 40, map.heightM - 40);
    if (isPersonPassable(map, x, y)) {
      return [x, y];
    }
  }
  return null;
}

function releaseTarget(world: MooseWorld, dog: DogState): void {
  const target = findMoose(world, dog.targetMooseId);
  if (target && target.heldByDog) {
    target.heldByDog = false;
    target.holdRemainingSec = 0;
    target.holdDogPos = null;
    if (target.state === 'HELD') {
      target.state = 'ALERT';
      target.target = null;
      target.speed = 0;
      target.lastPressureSec = world.timeSec;
    }
  }
  dog.targetMooseId = null;
}

export function releaseDog(
  dog: DogState,
  passLine: PassLineState,
  selectedId: string | null
): DogEvent | null {
  const handler =
    (selectedId ? passLine.shooters.find((item) => item.id === selectedId) : null) ??
    passLine.shooters[0];
  if (!handler) {
    return null;
  }
  dog.handlerId = handler.id;
  dog.pos = [handler.pos[0], handler.pos[1]];
  dog.heading = 0;
  dog.state = 'SEARCH';
  dog.targetMooseId = null;
  dog.searchTarget = null;
  dog.workSec = 0;
  return { messageFi: `${dog.name} päästettiin irti.` };
}

export function recallDog(world: MooseWorld, dog: DogState): DogEvent | null {
  if (dog.state === 'IDLE' || dog.state === 'RETURN') {
    return null;
  }
  releaseTarget(world, dog);
  dog.state = 'RETURN';
  dog.searchTarget = null;
  return { messageFi: `${dog.name} kutsuttiin takaisin.` };
}

export function stepDog(
  map: LoadedMap,
  world: MooseWorld,
  passLine: PassLineState | null,
  dog: DogState,
  dt: number
): DogEvent[] {
  const events: DogEvent[] = [];
  const handler = resolveHandler(passLine, dog);

  if (dog.state === 'IDLE') {
    if (handler && distance(dog.pos, handler.pos) > 14) {
      moveDogToward(map, dog, handler.pos, DOG_SPEED_MS, dt);
    }
    return events;
  }

  if (dog.state === 'RETURN') {
    if (!handler) {
      dog.state = 'IDLE';
      dog.workSec = 0;
      return events;
    }
    if (distance(dog.pos, handler.pos) <= DOG_RETURN_RADIUS_M) {
      dog.state = 'IDLE';
      dog.workSec = 0;
      return events;
    }
    moveDogToward(map, dog, handler.pos, DOG_SPEED_MS, dt);
    return events;
  }

  dog.workSec += dt;
  if (dog.workSec > DOG_MAX_WORK_SEC) {
    releaseTarget(world, dog);
    dog.state = 'RETURN';
    dog.searchTarget = null;
    events.push({ messageFi: `${dog.name} väsyi ja palaa takaisin.` });
    return events;
  }

  if (dog.state === 'SEARCH') {
    const anchor = handler ? handler.pos : dog.pos;
    let target = findMoose(world, dog.targetMooseId);
    if (
      !target ||
      target.isHarvested ||
      target.state === 'FLEE' ||
      world.timeSec < (target.dogImmuneUntilSec ?? 0) ||
      distance(target.pos, anchor) > DOG_SEARCH_RADIUS_M
    ) {
      target = pickTarget(world, dog, anchor);
      dog.targetMooseId = target ? target.id : null;
      dog.searchTarget = null;
    }
    if (target) {
      if (distance(dog.pos, target.pos) <= DOG_BARK_RANGE_M) {
        dog.state = 'BARK';
        return events;
      }
      moveDogToward(map, dog, target.pos, DOG_SPEED_MS, dt);
      return events;
    }
    if (!dog.searchTarget || distance(dog.pos, dog.searchTarget) < 10) {
      dog.searchTarget = pickPatrolPoint(map, world, anchor);
    }
    if (dog.searchTarget) {
      moveDogToward(map, dog, dog.searchTarget, DOG_SPEED_MS * 0.8, dt);
    }
    return events;
  }

  if (dog.state === 'BARK') {
    const target = findMoose(world, dog.targetMooseId);
    if (
      !target ||
      target.isHarvested ||
      target.state === 'FLEE' ||
      world.timeSec < (target.dogImmuneUntilSec ?? 0)
    ) {
      const lostScent = target !== null && !target.isHarvested;
      releaseTarget(world, dog);
      dog.state = 'SEARCH';
      dog.searchTarget = null;
      if (lostScent) {
        events.push({ messageFi: `${dog.name}: haukku loppui — hirvi pääsi irti.` });
      }
      return events;
    }
    if (!target.heldByDog) {
      target.heldByDog = true;
      target.holdDogPos = [dog.pos[0], dog.pos[1]];
      const base = world.rng.range(DOG_HOLD_MIN_SEC, DOG_HOLD_MAX_SEC);
      target.holdRemainingSec = target.isWounded ? base * 0.6 : base;
      target.state = 'HELD';
      target.target = null;
      target.speed = 0;
      events.push({ messageFi: `${dog.name}: haukkuu hirveä — hirvi pysäytetty.` });
    } else {
      target.holdDogPos = [dog.pos[0], dog.pos[1]];
    }
    const dist = distance(dog.pos, target.pos);
    if (dist > DOG_BARK_KEEP_M + 8) {
      moveDogToward(map, dog, target.pos, DOG_SPEED_MS, dt);
    } else if (dist < DOG_BARK_MIN_M) {
      const away: Vec2 = [
        dog.pos[0] + (dog.pos[0] - target.pos[0]),
        dog.pos[1] + (dog.pos[1] - target.pos[1]),
      ];
      moveDogToward(map, dog, away, DOG_SPEED_MS * 0.7, dt);
    } else {
      dog.heading = Math.atan2(target.pos[1] - dog.pos[1], target.pos[0] - dog.pos[0]);
    }
  }
  return events;
}
