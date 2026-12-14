import type {
  AreaVector,
  LabelVector,
  LoadedMap,
  LineVector,
  RoadVector,
  Vec2,
} from './types';
import {
  MOOSE_ROLE_FI,
  MOOSE_STATE_FI,
  type MooseRole,
  type MooseState,
  type MooseWorld,
} from './sim/moose';
import { PASS_SAFETY_RANGE_M, type PassLineState, type SafetyLevel } from './sim/passShooters';
import { DRIVER_NOISE_RADIUS_M, type DriverPlan } from './sim/drivers';
import type { HuntReport } from './sim/reports';
import type { DogState } from './sim/dog';

export type RGB = [number, number, number];

export const TERRAIN_COLORS: Record<number, RGB> = {
  0: [96, 145, 170],
  1: [184, 161, 122],
  2: [120, 130, 92],
  3: [232, 216, 136],
  4: [181, 177, 167],
  5: [172, 156, 133],
  6: [156, 124, 86],
  7: [192, 160, 103],
  8: [122, 100, 72],
  9: [56, 99, 64],
  10: [92, 124, 73],
  11: [76, 112, 70],
  12: [157, 59, 50],
  13: [88, 88, 88],
};

interface RoadStyle {
  color: string;
  width: number;
  dash?: [number, number];
}

const ROAD_STYLES: Record<string, RoadStyle> = {
  TIE: { color: '#a94e2e', width: 3.1 },
  METSATIE: { color: '#8f6c48', width: 2.1 },
  PELTOTIE: { color: '#b9965e', width: 1.7 },
  POLKU: { color: '#766044', width: 1.05, dash: [4, 3] },
};

const MOOSE_COLORS: Record<MooseRole, string> = {
  COW: '#6b4a2f',
  CALF: '#8a6a48',
  BULL: '#3f2c1d',
};

const TRACK_COLORS: Record<MooseRole, string> = {
  COW: '#4a3322',
  CALF: '#7a5a3c',
  BULL: '#2a2119',
};

export const MOOSE_STATE_COLORS: Record<MooseState, string> = {
  FEED: '#4f7a4a',
  BED: '#4f6f8a',
  TRAVEL: '#b58a3a',
  ALERT: '#c46b2e',
  FLEE: '#b3402f',
  HELD: '#8a5a2b',
};

export const PASS_SAFETY_COLORS: Record<SafetyLevel, string> = {
  SAFE: '#2f6b3a',
  WARNING: '#b07d2a',
  DANGER: '#a33a2e',
};

const BASE_SCALE = 0.5;
const MIN_ZOOM = 0.03;
const MAX_ZOOM = 2.0;

export interface MapCamera {
  centerX: number;
  centerY: number;
  zoom: number;
}

export interface RenderOptions {
  showGrid: boolean;
  showLabels: boolean;
  showMoose: boolean;
  showTracks: boolean;
  mooseWorld: MooseWorld | null;
  passLine: PassLineState | null;
  driverPlan: DriverPlan | null;
  driverDraft: { start: Vec2 | null; end: Vec2 | null } | null;
  reports: readonly HuntReport[] | null;
  visibleMooseIds: Set<string> | null;
  dog: DogState | null;
  hover: Vec2 | null;
}

export interface TerrainSample {
  code: number;
  name: string;
  elevationM: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampByte(value: number): number {
  return clamp(Math.round(value), 0, 255);
}

export class MapRenderer {
  readonly map: LoadedMap;
  readonly baseCanvas: HTMLCanvasElement;
  readonly baseW: number;
  readonly baseH: number;
  camera: MapCamera = { centerX: 0, centerY: 0, zoom: 0.18 };

  private readonly nx: number;
  private readonly ny: number;
  private readonly cell: number;

  constructor(map: LoadedMap) {
    this.map = map;
    this.nx = map.meta.grid[0];
    this.ny = map.meta.grid[1];
    this.cell = map.meta.cellSizeM;
    this.baseW = Math.ceil(map.widthM * BASE_SCALE);
    this.baseH = Math.ceil(map.heightM * BASE_SCALE);
    this.baseCanvas = this.buildBaseCanvas();
    this.camera = {
      centerX: map.widthM / 2,
      centerY: map.heightM / 2,
      zoom: 0.18,
    };
  }

  fit(width: number, height: number): void {
    const zoom = Math.min(width / (this.map.widthM * 1.06), height / (this.map.heightM * 1.06));
    this.camera.zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    this.camera.centerX = this.map.widthM / 2;
    this.camera.centerY = this.map.heightM / 2;
    this.clampCenter(width, height);
  }

  zoomAt(screenX: number, screenY: number, width: number, height: number, factor: number): void {
    const before = this.screenToWorld(screenX, screenY, width, height);
    const nextZoom = clamp(this.camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    if (nextZoom === this.camera.zoom) {
      return;
    }
    this.camera.zoom = nextZoom;
    const after = this.screenToWorld(screenX, screenY, width, height);
    this.camera.centerX += before[0] - after[0];
    this.camera.centerY += before[1] - after[1];
    this.clampCenter(width, height);
  }

  panBy(dxPx: number, dyPx: number, width: number, height: number): void {
    this.camera.centerX -= dxPx / this.camera.zoom;
    this.camera.centerY += dyPx / this.camera.zoom;
    this.clampCenter(width, height);
  }

  screenToWorld(screenX: number, screenY: number, width: number, height: number): Vec2 {
    return [
      this.camera.centerX + (screenX - width / 2) / this.camera.zoom,
      this.camera.centerY - (screenY - height / 2) / this.camera.zoom,
    ];
  }

  worldToScreen(x: number, y: number, width: number, height: number): Vec2 {
    return [
      width / 2 + (x - this.camera.centerX) * this.camera.zoom,
      height / 2 - (y - this.camera.centerY) * this.camera.zoom,
    ];
  }

  sampleAt(x: number, y: number): TerrainSample {
    const c = clamp(Math.floor(x / this.cell), 0, this.nx - 1);
    const r = clamp(Math.floor(y / this.cell), 0, this.ny - 1);
    const index = r * this.nx + c;
    const code = this.map.terrain[index];
    return {
      code,
      name: this.map.meta.terrainLegend[String(code)] ?? `Tuntematon (${code})`,
      elevationM: this.map.elevationDm[index] / 10,
    };
  }

  render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    options: RenderOptions
  ): void {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#e8e5dc';
    ctx.fillRect(0, 0, width, height);

    const zoom = this.camera.zoom;
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(zoom, -zoom);
    ctx.translate(-this.camera.centerX, -this.camera.centerY);

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      this.baseCanvas,
      0,
      0,
      this.baseW,
      this.baseH,
      0,
      0,
      this.map.widthM,
      this.map.heightM
    );

    this.drawTerrainVectors(ctx);
    this.drawGrid(ctx, zoom, options.showGrid);
    this.drawWater(ctx, zoom);
    this.drawRoads(ctx, zoom);
    this.drawRailways(ctx, zoom);
    this.drawBuildings(ctx, zoom);
    this.drawDriverRoute(ctx, options.driverPlan, options.driverDraft, zoom);
    this.drawPassSectors(ctx, options.passLine, zoom);
    this.drawPassWalkPaths(ctx, options.passLine, zoom);
    ctx.restore();

    if (options.showTracks && options.mooseWorld) {
      this.drawTracks(ctx, options.mooseWorld, width, height, zoom);
    }
    if (options.reports && options.mooseWorld) {
      this.drawReports(ctx, options.reports, options.mooseWorld.timeSec, width, height, zoom);
    }
    if (options.showLabels) {
      this.drawLabels(ctx, width, height, zoom);
    }
    if (options.mooseWorld) {
      this.drawMoose(
        ctx,
        options.mooseWorld,
        width,
        height,
        zoom,
        options.showMoose ? null : options.visibleMooseIds
      );
    }
    this.drawPassMarkers(ctx, options.passLine, width, height, zoom);
    this.drawDriverMarkers(ctx, options.driverPlan, width, height, zoom);
    if (options.dog) {
      this.drawDog(ctx, options.dog, width, height, zoom);
    }
    if (options.hover) {
      this.drawHover(ctx, width, height, options.hover);
    }
    this.drawScaleBar(ctx, width, height, zoom);
  }

  private buildBaseCanvas(): HTMLCanvasElement {
    const tile = document.createElement('canvas');
    tile.width = this.nx;
    tile.height = this.ny;
    const tileCtx = tile.getContext('2d');
    if (!tileCtx) {
      throw new Error('Canvas 2D -kontekstia ei saatu luotua.');
    }

    const image = tileCtx.createImageData(this.nx, this.ny);
    for (let r = 0; r < this.ny; r++) {
      for (let c = 0; c < this.nx; c++) {
        const index = r * this.nx + c;
        const code = this.map.terrain[index];
        const rgb = TERRAIN_COLORS[code] ?? [128, 128, 128];
        const shade = this.hillshade(c, r);
        const out = index * 4;
        image.data[out] = clampByte(rgb[0] * shade);
        image.data[out + 1] = clampByte(rgb[1] * shade);
        image.data[out + 2] = clampByte(rgb[2] * shade);
        image.data[out + 3] = 255;
      }
    }
    tileCtx.putImageData(image, 0, 0);

    const base = document.createElement('canvas');
    base.width = this.baseW;
    base.height = this.baseH;
    const baseCtx = base.getContext('2d');
    if (!baseCtx) {
      throw new Error('Canvas 2D -kontekstia ei saatu luotua.');
    }
    baseCtx.imageSmoothingEnabled = false;
    baseCtx.drawImage(tile, 0, 0, this.nx, this.ny, 0, 0, this.baseW, this.baseH);
    return base;
  }

  private hillshade(c: number, r: number): number {
    if (c <= 0 || r <= 0 || c >= this.nx - 1 || r >= this.ny - 1) {
      return 1;
    }
    const index = r * this.nx + c;
    const elevation = this.map.elevationDm;
    const dzdx = (elevation[index + 1] - elevation[index - 1]) / (2 * this.cell * 10);
    const dzdy = (elevation[index + this.nx] - elevation[index - this.nx]) / (2 * this.cell * 10);
    const slope = Math.atan(Math.hypot(dzdx, dzdy));
    const aspect = Math.atan2(dzdy, -dzdx);
    const azimuth = (315 * Math.PI) / 180;
    const altitude = (45 * Math.PI) / 180;
    const v =
      Math.sin(altitude) * Math.cos(slope) +
      Math.cos(altitude) * Math.sin(slope) * Math.cos(azimuth - aspect);
    return clamp(0.76 + v * 0.28, 0.68, 1.12);
  }

  private clampCenter(width: number, height: number): void {
    const zoom = this.camera.zoom;
    const halfW = width / (2 * zoom);
    const halfH = height / (2 * zoom);
    if (this.map.widthM <= halfW * 2) {
      this.camera.centerX = this.map.widthM / 2;
    } else {
      this.camera.centerX = clamp(this.camera.centerX, halfW, this.map.widthM - halfW);
    }
    if (this.map.heightM <= halfH * 2) {
      this.camera.centerY = this.map.heightM / 2;
    } else {
      this.camera.centerY = clamp(this.camera.centerY, halfH, this.map.heightM - halfH);
    }
  }

  private traceArea(ctx: CanvasRenderingContext2D, area: AreaVector): void {
    ctx.beginPath();
    for (const ring of area.rings) {
      if (ring.length < 3) {
        continue;
      }
      ctx.moveTo(ring[0][0], ring[0][1]);
      for (let i = 1; i < ring.length; i++) {
        ctx.lineTo(ring[i][0], ring[i][1]);
      }
      ctx.closePath();
    }
  }

  private traceLine(ctx: CanvasRenderingContext2D, line: LineVector): void {
    const points = line.points;
    if (points.length < 2) {
      return;
    }
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i][0], points[i][1]);
    }
  }

  private drawGrid(ctx: CanvasRenderingContext2D, zoom: number, enabled: boolean): void {
    if (!enabled) {
      return;
    }
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = 1 / zoom;
    ctx.beginPath();
    for (let x = 0; x <= this.map.widthM; x += 1000) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.map.heightM);
    }
    for (let y = 0; y <= this.map.heightM; y += 1000) {
      ctx.moveTo(0, y);
      ctx.lineTo(this.map.widthM, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawTerrainVectors(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const area of this.map.meta.vectors.fields) {
      ctx.fillStyle = area.kind === 'meadow' ? 'rgba(230, 223, 168, 0.95)' : 'rgba(232, 216, 136, 0.95)';
      this.traceArea(ctx, area);
      ctx.fill('evenodd');
    }
    for (const area of this.map.meta.vectors.mires) {
      ctx.fillStyle = area.kind === 'wetForest' ? 'rgba(120, 130, 92, 0.92)' : 'rgba(184, 161, 122, 0.95)';
      this.traceArea(ctx, area);
      ctx.fill('evenodd');
    }
    for (const area of this.map.meta.vectors.rock) {
      ctx.fillStyle = 'rgba(181, 177, 167, 0.9)';
      this.traceArea(ctx, area);
      ctx.fill('evenodd');
    }
    ctx.restore();
  }

  private drawWater(ctx: CanvasRenderingContext2D, zoom: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(92, 146, 174, 0.94)';
    ctx.strokeStyle = 'rgba(66, 119, 147, 0.9)';
    ctx.lineWidth = 0.8 / zoom;
    for (const area of this.map.meta.vectors.waterAreas) {
      this.traceArea(ctx, area);
      ctx.fill('evenodd');
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(66, 128, 160, 0.95)';
    ctx.lineWidth = 1.05 / zoom;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const line of this.map.meta.vectors.waterLines) {
      this.traceLine(ctx, line);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawRoads(ctx: CanvasRenderingContext2D, zoom: number): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of this.map.meta.vectors.roads) {
      const style = ROAD_STYLES[road.roadClass] ?? ROAD_STYLES.POLKU;
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.width / zoom;
      ctx.setLineDash(style.dash ? [style.dash[0] / zoom, style.dash[1] / zoom] : []);
      this.traceLine(ctx, road);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawRailways(ctx: CanvasRenderingContext2D, zoom: number): void {
    ctx.save();
    ctx.strokeStyle = '#4b4b4b';
    ctx.lineWidth = 1.7 / zoom;
    ctx.setLineDash([5 / zoom, 3 / zoom]);
    ctx.lineCap = 'butt';
    for (const line of this.map.meta.vectors.railways) {
      this.traceLine(ctx, line);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawBuildings(ctx: CanvasRenderingContext2D, zoom: number): void {
    if (zoom < 0.08) {
      return;
    }
    ctx.save();
    ctx.fillStyle = '#a63a2e';
    ctx.strokeStyle = '#7d2a21';
    ctx.lineWidth = 0.45 / zoom;
    for (const building of this.map.meta.vectors.buildings) {
      this.traceArea(ctx, building);
      ctx.fill('evenodd');
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTracks(
    ctx: CanvasRenderingContext2D,
    world: MooseWorld,
    width: number,
    height: number,
    zoom: number
  ): void {
    const radius = clamp(1.1 + zoom * 1.8, 1.2, 3.2);
    ctx.save();
    for (const role of ['COW', 'CALF', 'BULL'] as const) {
      ctx.fillStyle = TRACK_COLORS[role];
      for (const point of world.tracks) {
        if (point.role !== role) {
          continue;
        }
        const [sx, sy] = this.worldToScreen(point.x, point.y, width, height);
        if (sx < -10 || sy < -10 || sx > width + 10 || sy > height + 10) {
          continue;
        }
        const age = world.timeSec - point.t;
        ctx.globalAlpha = age < 3600 ? 0.68 : age < 7200 ? 0.44 : 0.24;
        ctx.fillRect(sx - radius, sy - radius, radius * 2, radius * 2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawMoose(
    ctx: CanvasRenderingContext2D,
    world: MooseWorld,
    width: number,
    height: number,
    zoom: number,
    visibleIds: Set<string> | null
  ): void {
    const herd = world.herds[0];
    const showCalves = zoom >= 0.28;
    const candidates = [...(showCalves ? herd.calves : []), herd.cow, world.bull];
    const members = visibleIds
      ? candidates.filter((moose) => moose.isHarvested || visibleIds.has(moose.id))
      : candidates;
    if (members.length === 0) {
      return;
    }
    const [cowScreenX, cowScreenY] = this.worldToScreen(
      herd.cow.pos[0],
      herd.cow.pos[1],
      width,
      height
    );
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let memberIndex = 0;
    for (const moose of members) {
      let [sx, sy] = this.worldToScreen(moose.pos[0], moose.pos[1], width, height);
      if (moose.role === 'CALF' && showCalves) {
        const dx = sx - cowScreenX;
        const dy = sy - cowScreenY;
        const len = Math.hypot(dx, dy);
        const minSeparation = 24;
        if (len < minSeparation) {
          const baseAngle = len > 0.01 ? Math.atan2(dy, dx) : -Math.PI / 2;
          const spread = (memberIndex - (herd.calves.length - 1) / 2) * 0.9;
          sx = cowScreenX + Math.cos(baseAngle + spread) * minSeparation;
          sy = cowScreenY + Math.sin(baseAngle + spread) * minSeparation;
        }
      }
      memberIndex += 1;
      if (sx < -40 || sy < -40 || sx > width + 40 || sy > height + 40) {
        continue;
      }
      const baseRadius = moose.role === 'COW' ? 9 : moose.role === 'CALF' ? 5.5 : 11;
      const radius = baseRadius * clamp(0.85 + zoom * 0.8, 1, 1.4);

      if (moose.isHarvested) {
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fillStyle = '#4a4a44';
        ctx.fill();
        ctx.strokeStyle = '#fbfaf5';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx - radius * 0.55, sy - radius * 0.55);
        ctx.lineTo(sx + radius * 0.55, sy + radius * 0.55);
        ctx.moveTo(sx + radius * 0.55, sy - radius * 0.55);
        ctx.lineTo(sx - radius * 0.55, sy + radius * 0.55);
        ctx.strokeStyle = '#fbfaf5';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        if (zoom > 0.06) {
          ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const label = `${MOOSE_ROLE_FI[moose.role]} · Kaatunut`;
          const textWidth = ctx.measureText(label).width;
          const tx = sx + radius + 6;
          const ty = sy - radius - 5;
          ctx.fillStyle = 'rgba(250, 250, 246, 0.9)';
          ctx.fillRect(tx - 3, ty - 7, textWidth + 6, 14);
          ctx.fillStyle = '#5a2a22';
          ctx.fillText(label, tx, ty);
        }
        continue;
      }

      ctx.beginPath();
      ctx.arc(sx + 1.5, sy + 2.5, radius + 2.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 25, 20, 0.22)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = MOOSE_COLORS[moose.role];
      ctx.fill();
      ctx.strokeStyle = '#fbfaf5';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sx, sy, radius + 3.5, 0, Math.PI * 2);
      ctx.strokeStyle = MOOSE_STATE_COLORS[moose.state];
      ctx.lineWidth = 2.2;
      ctx.stroke();

      if (moose.isWounded) {
        ctx.beginPath();
        ctx.arc(sx - radius * 0.55, sy + radius * 0.55, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = '#b3402f';
        ctx.fill();
        ctx.strokeStyle = '#fbfaf5';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      const hx = sx + Math.cos(moose.heading) * (radius + 1.5);
      const hy = sy - Math.sin(moose.heading) * (radius + 1.5);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(hx, hy);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const showLabel = moose.role === 'CALF' ? zoom > 0.8 : zoom > 0.06;
      if (!showLabel) {
        continue;
      }
      const label = `${MOOSE_ROLE_FI[moose.role]} · ${MOOSE_STATE_FI[moose.state]}`;
      ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
      const textWidth = ctx.measureText(label).width;
      const tx = sx + radius + 8;
      const ty = sy - radius - 8;
      ctx.fillStyle = 'rgba(250, 250, 246, 0.88)';
      ctx.fillRect(tx - 4, ty - 8, textWidth + 8, 16);
      ctx.fillStyle = '#26312b';
      ctx.fillText(label, tx, ty);
    }

    const cowVisible = !visibleIds || visibleIds.has(herd.cow.id);
    if (!showCalves && herd.calves.length > 0 && cowVisible) {
      const [sx, sy] = this.worldToScreen(herd.cow.pos[0], herd.cow.pos[1], width, height);
      const badge = `Vasa ×${herd.calves.length}`;
      ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
      const textWidth = ctx.measureText(badge).width;
      const bx = sx + 13;
      const by = sy + 18;
      ctx.fillStyle = 'rgba(250, 250, 246, 0.88)';
      ctx.fillRect(bx - 4, by - 8, textWidth + 18, 16);
      ctx.beginPath();
      ctx.arc(bx + 2, by, 3, 0, Math.PI * 2);
      ctx.fillStyle = MOOSE_COLORS.CALF;
      ctx.fill();
      ctx.fillStyle = '#26312b';
      ctx.fillText(badge, bx + 9, by);
    }
    ctx.restore();
  }

  private drawDriverRoute(
    ctx: CanvasRenderingContext2D,
    plan: DriverPlan | null,
    draft: { start: Vec2 | null; end: Vec2 | null } | null,
    zoom: number
  ): void {
    const color = '#c9712e';
    ctx.save();
    if (draft && draft.start) {
      const start = draft.start;
      const end = draft.end ?? draft.start;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 / zoom;
      ctx.globalAlpha = 0.85;
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.beginPath();
      ctx.moveTo(start[0], start[1]);
      ctx.lineTo(end[0], end[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(start[0], start[1], 4 / zoom, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      if (draft.end) {
        ctx.beginPath();
        ctx.arc(end[0], end[1], 4 / zoom, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (plan) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 / zoom;
      ctx.globalAlpha = plan.active ? 0.9 : 0.55;
      ctx.setLineDash([7 / zoom, 5 / zoom]);
      ctx.beginPath();
      ctx.moveTo(plan.start[0], plan.start[1]);
      ctx.lineTo(plan.end[0], plan.end[1]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.globalAlpha = 0.75;
      for (const point of [plan.start, plan.end]) {
        ctx.beginPath();
        ctx.arc(point[0], point[1], 4 / zoom, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }

      if (plan.active) {
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.045;
        for (const driver of plan.drivers) {
          ctx.beginPath();
          ctx.arc(driver.pos[0], driver.pos[1], DRIVER_NOISE_RADIUS_M, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 0.42;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2 / zoom;
        ctx.setLineDash([3 / zoom, 5 / zoom]);
        for (const driver of plan.drivers) {
          ctx.beginPath();
          ctx.arc(driver.pos[0], driver.pos[1], DRIVER_NOISE_RADIUS_M, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawDriverMarkers(
    ctx: CanvasRenderingContext2D,
    plan: DriverPlan | null,
    width: number,
    height: number,
    zoom: number
  ): void {
    if (!plan) {
      return;
    }
    for (const driver of plan.drivers) {
      const [sx, sy] = this.worldToScreen(driver.pos[0], driver.pos[1], width, height);
      if (sx < -30 || sy < -30 || sx > width + 30 || sy > height + 30) {
        continue;
      }
      const radius = 6.5;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx + 1.5, sy + 2.5, radius + 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 25, 20, 0.2)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#c9712e';
      ctx.fill();
      ctx.strokeStyle = '#fbfaf5';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#fbfaf5';
      ctx.font = '700 9px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(driver.name.replace(/^A/, ''), sx, sy + 0.5);

      if (zoom > 0.1) {
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const label = driver.name;
        const textWidth = ctx.measureText(label).width;
        const tx = sx + radius + 6;
        const ty = sy - radius - 4;
        ctx.fillStyle = 'rgba(250, 250, 246, 0.9)';
        ctx.fillRect(tx - 3, ty - 7, textWidth + 6, 14);
        ctx.fillStyle = '#5a3416';
        ctx.fillText(label, tx, ty);
      }
      ctx.restore();
    }
  }

  private drawDog(
    ctx: CanvasRenderingContext2D,
    dog: DogState,
    width: number,
    height: number,
    zoom: number
  ): void {
    const [sx, sy] = this.worldToScreen(dog.pos[0], dog.pos[1], width, height);
    if (sx < -40 || sy < -40 || sx > width + 40 || sy > height + 40) {
      return;
    }
    const radius = 7;
    ctx.save();
    if (dog.state === 'BARK') {
      ctx.beginPath();
      ctx.arc(sx, sy, radius + 13, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(138, 90, 43, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(138, 90, 43, 0.85)';
      ctx.lineWidth = 1.4;
      for (const arcRadius of [radius + 5, radius + 10]) {
        ctx.beginPath();
        ctx.arc(sx, sy, arcRadius, -0.5, 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, arcRadius, Math.PI - 0.5, Math.PI + 0.5);
        ctx.stroke();
      }
    }
    ctx.beginPath();
    ctx.arc(sx + 1.5, sy + 2.5, radius + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 25, 20, 0.2)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#8a5a2b';
    ctx.fill();
    ctx.strokeStyle = '#fbfaf5';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#fbfaf5';
    ctx.font = '700 9px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('R', sx, sy + 0.5);
    if (zoom > 0.1) {
      const label =
        dog.state === 'BARK'
          ? `${dog.name} · haukkuu`
          : dog.state === 'SEARCH'
          ? `${dog.name} · hakee`
          : dog.state === 'RETURN'
          ? `${dog.name} · palaa`
          : dog.name;
      ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const textWidth = ctx.measureText(label).width;
      const tx = sx + radius + 6;
      const ty = sy - radius - 4;
      ctx.fillStyle = 'rgba(250, 250, 246, 0.9)';
      ctx.fillRect(tx - 3, ty - 7, textWidth + 6, 14);
      ctx.fillStyle = '#5a3416';
      ctx.fillText(label, tx, ty);
    }
    ctx.restore();
  }

  private drawPassSectors(
    ctx: CanvasRenderingContext2D,
    passLine: PassLineState | null,
    zoom: number
  ): void {
    if (!passLine) {
      return;
    }
    ctx.save();
    for (const shooter of passLine.shooters) {
      if (shooter.moving) {
        continue;
      }
      const selected = passLine.selectedId === shooter.id;
      const color = PASS_SAFETY_COLORS[shooter.safety];
      const start = shooter.sectorCenterRad - shooter.sectorWidthRad / 2;
      const end = shooter.sectorCenterRad + shooter.sectorWidthRad / 2;
      const steps = 30;

      ctx.beginPath();
      ctx.moveTo(shooter.pos[0], shooter.pos[1]);
      for (let i = 0; i <= steps; i++) {
        const angle = start + ((end - start) * i) / steps;
        ctx.lineTo(
          shooter.pos[0] + Math.cos(angle) * shooter.rangeM,
          shooter.pos[1] + Math.sin(angle) * shooter.rangeM
        );
      }
      ctx.closePath();
      ctx.globalAlpha = selected ? 0.24 : 0.13;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = selected ? 0.9 : 0.55;
      ctx.strokeStyle = color;
      ctx.lineWidth = (selected ? 2.2 : 1.2) / zoom;
      ctx.stroke();

      ctx.globalAlpha = selected ? 0.7 : 0.35;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1 / zoom;
      ctx.setLineDash([4 / zoom, 4 / zoom]);
      ctx.beginPath();
      ctx.moveTo(shooter.pos[0], shooter.pos[1]);
      ctx.lineTo(
        shooter.pos[0] + Math.cos(shooter.sectorCenterRad) * shooter.rangeM,
        shooter.pos[1] + Math.sin(shooter.sectorCenterRad) * shooter.rangeM
      );
      ctx.stroke();
      ctx.setLineDash([]);

      if (shooter.safety === 'DANGER') {
        ctx.beginPath();
        ctx.moveTo(shooter.pos[0], shooter.pos[1]);
        for (let i = 0; i <= steps; i++) {
          const angle = start + ((end - start) * i) / steps;
          ctx.lineTo(
            shooter.pos[0] + Math.cos(angle) * PASS_SAFETY_RANGE_M,
            shooter.pos[1] + Math.sin(angle) * PASS_SAFETY_RANGE_M
          );
        }
        ctx.closePath();
        ctx.globalAlpha = selected ? 0.08 : 0.05;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.globalAlpha = selected ? 0.65 : 0.4;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1 / zoom;
        ctx.setLineDash([3 / zoom, 5 / zoom]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawPassWalkPaths(
    ctx: CanvasRenderingContext2D,
    passLine: PassLineState | null,
    zoom: number
  ): void {
    if (!passLine) {
      return;
    }
    ctx.save();
    ctx.strokeStyle = '#1f3b2a';
    ctx.lineWidth = 1.1 / zoom;
    ctx.setLineDash([4 / zoom, 4 / zoom]);
    ctx.globalAlpha = 0.45;
    for (const shooter of passLine.shooters) {
      if (!shooter.moving || !shooter.moveTarget) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(shooter.pos[0], shooter.pos[1]);
      ctx.lineTo(shooter.moveTarget[0], shooter.moveTarget[1]);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(shooter.moveTarget[0], shooter.moveTarget[1], 3.5 / zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawReports(
    ctx: CanvasRenderingContext2D,
    reports: readonly HuntReport[],
    nowSec: number,
    width: number,
    height: number,
    zoom: number
  ): void {
    ctx.save();
    for (const report of reports) {
      const [sx, sy] = this.worldToScreen(report.pos[0], report.pos[1], width, height);
      if (sx < -140 || sy < -140 || sx > width + 140 || sy > height + 140) {
        continue;
      }
      const age = Math.max(0, nowSec - report.createdAtSec);
      const alpha = age < 1800 ? 1 : age < 7200 ? 0.6 : 0.3;
      if (report.kind === 'HEARD') {
        const radius = clamp(report.radiusM * zoom, 16, 90);
        ctx.globalAlpha = 0.09 * alpha;
        ctx.fillStyle = '#8a6a2a';
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.55 * alpha;
        ctx.strokeStyle = '#8a6a2a';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.9 * alpha;
        ctx.fillStyle = '#7a5a20';
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`Kuultu · ${report.sourceName}`, sx, sy - radius - 4);
      } else if (report.kind === 'SEEN') {
        ctx.globalAlpha = 0.9 * alpha;
        ctx.strokeStyle = '#1f3b2a';
        ctx.fillStyle = '#fbfaf5';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx - 9, sy);
        ctx.lineTo(sx - 2, sy);
        ctx.moveTo(sx + 2, sy);
        ctx.lineTo(sx + 9, sy);
        ctx.moveTo(sx, sy - 9);
        ctx.lineTo(sx, sy - 2);
        ctx.moveTo(sx, sy + 2);
        ctx.lineTo(sx, sy + 9);
        ctx.stroke();
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const label = `Nähty · ${report.sourceName}`;
        const textWidth = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(250, 250, 246, 0.88)';
        ctx.fillRect(sx + 10, sy - 15, textWidth + 6, 13);
        ctx.fillStyle = '#26312b';
        ctx.fillText(label, sx + 13, sy - 8.5);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawPassMarkers(
    ctx: CanvasRenderingContext2D,
    passLine: PassLineState | null,
    width: number,
    height: number,
    zoom: number
  ): void {
    if (!passLine) {
      return;
    }
    for (const shooter of passLine.shooters) {
      const [sx, sy] = this.worldToScreen(shooter.pos[0], shooter.pos[1], width, height);
      if (sx < -30 || sy < -30 || sx > width + 30 || sy > height + 30) {
        continue;
      }
      const selected = passLine.selectedId === shooter.id;
      const moving = shooter.moving;
      const radius = clamp(7 + zoom * 4, 7, 11) * (selected ? 1.12 : 1);
      ctx.save();

      if (moving) {
        ctx.beginPath();
        ctx.arc(sx, sy, radius + 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(31, 59, 42, 0.75)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.beginPath();
      ctx.arc(sx + 1.5, sy + 2.5, radius + 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 25, 20, 0.2)';
      ctx.fill();

      if (selected) {
        ctx.beginPath();
        ctx.arc(sx, sy, radius + 5, 0, Math.PI * 2);
        ctx.strokeStyle = '#fbfaf5';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = moving ? '#41604c' : '#1f3b2a';
      ctx.fill();
      ctx.strokeStyle = '#fbfaf5';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#fbfaf5';
      ctx.font = `700 ${Math.round(radius * 1.05)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(shooter.name.replace(/^P/, ''), sx, sy + 0.5);

      ctx.beginPath();
      ctx.arc(sx + radius * 0.82, sy + radius * 0.82, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = PASS_SAFETY_COLORS[shooter.safety];
      ctx.fill();
      ctx.strokeStyle = '#fbfaf5';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      if (zoom > 0.1) {
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const label = shooter.moving ? `${shooter.name} · siirtyy` : shooter.name;
        const textWidth = ctx.measureText(label).width;
        const tx = sx + radius + 6;
        const ty = sy - radius - 4;
        ctx.fillStyle = 'rgba(250, 250, 246, 0.9)';
        ctx.fillRect(tx - 3, ty - 7, textWidth + 6, 14);
        ctx.fillStyle = '#26312b';
        ctx.fillText(label, tx, ty);
      }
      ctx.restore();
    }
  }

  private drawLabels(ctx: CanvasRenderingContext2D, width: number, height: number, zoom: number): void {
    const minImportance =
      zoom < 0.1 ? 220 : zoom < 0.16 ? 200 : zoom < 0.24 ? 180 : zoom < 0.4 ? 150 : 0;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    let drawn = 0;
    for (const label of this.map.meta.labels) {
      if (label.importance < minImportance) {
        continue;
      }
      const [sx, sy] = this.worldToScreen(label.x, label.y, width, height);
      if (sx < -120 || sy < -60 || sx > width + 120 || sy > height + 60) {
        continue;
      }
      const size = clamp(8 + label.importance / 40 + zoom * 6, 9, 16);
      ctx.font = `600 ${size.toFixed(1)}px ui-sans-serif, system-ui, sans-serif`;
      const textWidth = ctx.measureText(label.text).width;
      const halfW = textWidth / 2 + 5;
      const halfH = size * 0.68 + 2;
      const rect = { x1: sx - halfW, y1: sy - halfH, x2: sx + halfW, y2: sy + halfH };
      const collides = placed.some(
        (other) =>
          !(rect.x2 < other.x1 || rect.x1 > other.x2 || rect.y2 < other.y1 || rect.y1 > other.y2)
      );
      if (collides) {
        continue;
      }
      placed.push(rect);
      ctx.strokeStyle = 'rgba(250, 250, 246, 0.92)';
      ctx.lineWidth = 3;
      ctx.strokeText(label.text, sx, sy);
      ctx.fillStyle = '#26312b';
      ctx.fillText(label.text, sx, sy);
      drawn += 1;
      if (drawn >= 60) {
        break;
      }
    }
    ctx.restore();
  }

  private drawHover(ctx: CanvasRenderingContext2D, width: number, height: number, hover: Vec2): void {
    const [sx, sy] = this.worldToScreen(hover[0], hover[1], width, height);
    if (sx < 0 || sy < 0 || sx > width || sy > height) {
      return;
    }
    ctx.save();
    ctx.strokeStyle = 'rgba(31, 42, 34, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(sx, sy, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sx - 12, sy);
    ctx.lineTo(sx - 4, sy);
    ctx.moveTo(sx + 4, sy);
    ctx.lineTo(sx + 12, sy);
    ctx.moveTo(sx, sy - 12);
    ctx.lineTo(sx, sy - 4);
    ctx.moveTo(sx, sy + 4);
    ctx.lineTo(sx, sy + 12);
    ctx.stroke();
    ctx.restore();
  }

  private drawScaleBar(ctx: CanvasRenderingContext2D, width: number, height: number, zoom: number): void {
    if (width < 640) {
      return;
    }
    const candidates = [5000, 2000, 1000, 500, 250, 100, 50];
    let meters = 50;
    for (const candidate of candidates) {
      const px = candidate * zoom;
      if (px >= 55 && px <= Math.min(170, width * 0.4)) {
        meters = candidate;
        break;
      }
    }
    const px = meters * zoom;
    const x = 22;
    const y = height - 78;
    ctx.save();
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.strokeStyle = 'rgba(31, 42, 34, 0.9)';
    ctx.fillStyle = 'rgba(250, 250, 246, 0.86)';
    ctx.lineWidth = 1;
    ctx.fillRect(x - 8, y - 24, Math.max(90, px + 28), 26);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + px, y);
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y + 5);
    ctx.moveTo(x + px, y - 5);
    ctx.lineTo(x + px, y + 5);
    ctx.stroke();
    ctx.fillStyle = '#1f2a22';
    ctx.fillText(meters >= 1000 ? `${meters / 1000} km` : `${meters} m`, x + px + 8, y + 3);
    ctx.restore();
  }
}
