import type { MapCamera } from '../renderer';
import type { DriverPlan } from './drivers';
import type { DogState } from './dog';
import type { MooseWorldSnapshot } from './moose';
import type { PassLineState } from './passShooters';
import type { ReportState } from './reports';
import type { Encounter } from './shooting';

export const SAVE_KEY = 'hirvijahti_save_v1';
export const SAVE_VERSION = 1;

export interface SavedHuntStats {
  shotsFired: number;
  cleanKills: number;
  wounded: number;
  missed: number;
  harvested: number;
  orphanedCalves: number;
}

export interface SavedGameV1 {
  version: 1;
  savedAtMs: number;
  moose: MooseWorldSnapshot;
  passLine: PassLineState;
  driverPlan: DriverPlan | null;
  reports: ReportState;
  dog: DogState | null;
  huntStats: SavedHuntStats;
  camera: MapCamera;
  speed: number;
  encounter: Encounter | null;
  encounterSuppressUntil: number;
  encounterSuppressMooseId: string | null;
  summaryShown: boolean;
  summaryOpen: boolean;
  showGrid: boolean;
  showLabels: boolean;
  showMoose: boolean;
  showTracks: boolean;
}

export function saveGameToStorage(game: SavedGameV1): { ok: boolean; error?: string } {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(game));
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function loadGameFromStorage(): SavedGameV1 | null {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as SavedGameV1;
    if (
      !parsed ||
      parsed.version !== SAVE_VERSION ||
      !parsed.moose ||
      !Array.isArray(parsed.moose.herds) ||
      !Array.isArray(parsed.moose.tracks) ||
      typeof parsed.moose.timeSec !== 'number' ||
      !parsed.passLine ||
      !Array.isArray(parsed.passLine.shooters) ||
      !parsed.camera
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearGameStorage(): void {
  try {
    window.localStorage.removeItem(SAVE_KEY);
  } catch {
    // Tallennustilan virheet sivuutetaan.
  }
}
