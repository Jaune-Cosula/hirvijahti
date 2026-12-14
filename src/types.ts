export type Vec2 = [number, number];

export interface RoadVector {
  roadClass: string;
  name: string;
  points: Vec2[];
}

export interface AreaVector {
  kind: string;
  rings: Vec2[][];
}

export interface LineVector {
  points: Vec2[];
}

export interface LabelVector {
  text: string;
  x: number;
  y: number;
  importance: number;
}

export interface VectorSet {
  roads: RoadVector[];
  railways: LineVector[];
  waterAreas: AreaVector[];
  waterLines: LineVector[];
  mires: AreaVector[];
  fields: AreaVector[];
  rock: AreaVector[];
  buildings: AreaVector[];
}

export interface MapStats {
  cells?: number;
  cellSizeM?: number;
  terrainCounts?: Record<string, number>;
  terrainPct?: Record<string, number>;
  elevationMinM?: number;
  elevationMaxM?: number;
  elevationMeanM?: number;
  seededCells?: number;
  seedCoveragePct?: number;
  checks?: Record<string, { terrain: string; elevM: number }>;
  [key: string]: unknown;
}

export interface MapMeta {
  format: string;
  name: string;
  source: string;
  attribution: string;
  crs: string;
  origin: Vec2;
  bounds: [number, number, number, number];
  cellSizeM: number;
  grid: [number, number];
  rowOrder: string;
  terrainLegend: Record<string, string>;
  files: {
    terrain: string;
    elevation: string;
  };
  elevationUnit: string;
  stats: MapStats;
  vectors: VectorSet;
  labels: LabelVector[];
}

export interface LoadedMap {
  meta: MapMeta;
  terrain: Uint8Array;
  elevationDm: Uint16Array;
  widthM: number;
  heightM: number;
}
