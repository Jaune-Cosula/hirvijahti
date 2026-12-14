import type { LoadedMap } from '../types';

export const TERRAIN = {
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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function terrainIndexAt(map: LoadedMap, x: number, y: number): number {
  const [nx, ny] = map.meta.grid;
  const cell = map.meta.cellSizeM;
  const c = clamp(Math.floor(x / cell), 0, nx - 1);
  const r = clamp(Math.floor(y / cell), 0, ny - 1);
  return r * nx + c;
}

export function terrainCodeAt(map: LoadedMap, x: number, y: number): number {
  return map.terrain[terrainIndexAt(map, x, y)];
}

const ditchCellCache = new WeakMap<LoadedMap, Set<number>>();

// Kapeat vesistöt (ojat ja purot) on rasteroitu VESI-soluiksi vesiviivojen
// kohdalle; järvet ja vesialueet eivät ole vesiviivoilla, joten ne jäävät
// ylittämättömiksi.
export function getDitchCells(map: LoadedMap): Set<number> {
  const cached = ditchCellCache.get(map);
  if (cached) {
    return cached;
  }
  const cells = new Set<number>();
  const step = map.meta.cellSizeM * 0.5;
  for (const line of map.meta.vectors.waterLines) {
    const points = line.points;
    for (let i = 0; i < points.length - 1; i++) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[i + 1];
      const length = Math.hypot(x2 - x1, y2 - y1);
      const samples = Math.max(1, Math.ceil(length / step));
      for (let k = 0; k <= samples; k++) {
        const t = k / samples;
        const index = terrainIndexAt(map, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
        if (map.terrain[index] === TERRAIN.VESI) {
          cells.add(index);
        }
      }
    }
  }
  ditchCellCache.set(map, cells);
  return cells;
}

export function isDitchWater(map: LoadedMap, x: number, y: number): boolean {
  const index = terrainIndexAt(map, x, y);
  return map.terrain[index] === TERRAIN.VESI && getDitchCells(map).has(index);
}

// Jalankulkija ylittää ojat ja purot, mutta ei järviä, rakennuksia tai rautatietä.
export function isPersonPassable(map: LoadedMap, x: number, y: number): boolean {
  const index = terrainIndexAt(map, x, y);
  const code = map.terrain[index];
  if (code === TERRAIN.VESI) {
    return getDitchCells(map).has(index);
  }
  return code !== TERRAIN.RAKENNUS && code !== TERRAIN.RAUTATIE;
}
