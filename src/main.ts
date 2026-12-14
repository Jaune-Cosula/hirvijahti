import './style.css';
import { loadMapPackage } from './mapLoader';
import { MapRenderer, MOOSE_STATE_COLORS, PASS_SAFETY_COLORS, TERRAIN_COLORS } from './renderer';
import type { MapCamera } from './renderer';
import type { LoadedMap, MapMeta, Vec2 } from './types';
import {
  createMooseWorld,
  exportMooseWorld,
  formatClock,
  getMooseSummary,
  importMooseWorld,
  MOOSE_STATE_FI,
  stepMooseWorld,
  type MooseState,
  type MooseWorld,
} from './sim/moose';
import {
  addShooter,
  canPlaceShooter,
  compassBearingDeg,
  createPassLine,
  evaluateSafety,
  getPassThreats,
  MAX_PASS_SHOOTERS,
  moveShooter,
  PASS_RANGE_M,
  removeShooter,
  resizeShooter,
  rotateShooter,
  ROTATION_STEP_RAD,
  selectShooter,
  stepPassLine,
  stopShooterWalk,
  type PassLineState,
  type SafetyLevel,
} from './sim/passShooters';
import {
  canCreateDriverRoute,
  createDriverPlan,
  DEFAULT_DRIVER_SPACING_M,
  getDriverThreats,
  MAX_DRIVER_SPACING_M,
  MIN_DRIVER_SPACING_M,
  rebuildDriverPlan,
  setDriverPlanActive,
  stepDrivers,
  type DriverPlan,
} from './sim/drivers';
import {
  createEncounter,
  findEncounter,
  getEncounterMetrics,
  mooseRoleNameFi,
  resolveEncounterShot,
  stepEncounterAim,
  updateCalfObservation,
  type Encounter,
  type EncounterCandidate,
} from './sim/shooting';
import {
  buildDaySummary,
  computeHarvestCounts,
  DEFAULT_QUOTA,
  quotaAllowsMoose,
} from './sim/daySummary';
import {
  loadGameFromStorage,
  saveGameToStorage,
  type SavedGameV1,
} from './sim/saveGame';
import {
  addRadioMessage,
  computeVisibleMooseIds,
  createReportState,
  recordEncounterSighting,
  stepReports,
  type ReportState,
} from './sim/reports';
import {
  createDogState,
  DOG_NAME,
  recallDog,
  releaseDog,
  stepDog,
  type DogEvent,
  type DogState,
} from './sim/dog';

function el<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Elementtiä ei löytynyt: ${selector}`);
  }
  return element;
}

const canvas = el<HTMLCanvasElement>('#map');
const context = canvas.getContext('2d');
const mapNameEl = el<HTMLElement>('#map-name');
const mapSourceEl = el<HTMLElement>('#map-source');
const coordsEl = el<HTMLElement>('#coords');
const terrainEl = el<HTMLElement>('#terrain');
const elevationEl = el<HTMLElement>('#elevation');
const zoomEl = el<HTMLElement>('#zoom');
const saveStatusEl = el<HTMLElement>('#save-status');
const legendEl = el<HTMLElement>('#legend');
const controlsEl = el<HTMLElement>('#controls');
const clockEl = el<HTMLElement>('#clock');
const moosePanelEl = el<HTMLElement>('#moose-panel');
const mooseSummaryEl = el<HTMLElement>('#moose-summary');
const passPanelEl = el<HTMLElement>('#pass-panel');
const passCountEl = el<HTMLElement>('#pass-count');
const passPlaceEl = el<HTMLButtonElement>('#pass-place');
const passFeedbackEl = el<HTMLElement>('#pass-feedback');
const passListEl = el<HTMLElement>('#pass-list');
const passDetailEl = el<HTMLElement>('#pass-detail');
const driverPanelEl = el<HTMLElement>('#driver-panel');
const driverStatusEl = el<HTMLElement>('#driver-status');
const driverDrawEl = el<HTMLButtonElement>('#driver-draw');
const driverMoveEl = el<HTMLButtonElement>('#driver-move');
const driverToggleEl = el<HTMLButtonElement>('#driver-toggle');
const driverClearEl = el<HTMLButtonElement>('#driver-clear');
const driverFeedbackEl = el<HTMLElement>('#driver-feedback');
const driverHelpEl = el<HTMLElement>('#driver-help');
const driverSpacingEl = el<HTMLInputElement>('#driver-spacing');
const driverSpacingValueEl = el<HTMLElement>('#driver-spacing-value');
const radioPanelEl = el<HTMLElement>('#radio-panel');
const radioLogEl = el<HTMLElement>('#radio-log');
const dogStatusEl = el<HTMLElement>('#dog-status');
const dogReleaseEl = el<HTMLButtonElement>('#dog-release');
const dogRecallEl = el<HTMLButtonElement>('#dog-recall');
const encounterEl = el<HTMLElement>('#encounter');
const encounterTitleEl = el<HTMLElement>('#encounter-title');
const encounterStateEl = el<HTMLElement>('#encounter-state');
const encounterInfoEl = el<HTMLElement>('#encounter-info');
const encounterSafetyEl = el<HTMLElement>('#encounter-safety');
const encounterCalfEl = el<HTMLElement>('#encounter-calf');
const encounterOddsEl = el<HTMLElement>('#encounter-odds');
const encounterResultEl = el<HTMLElement>('#encounter-result');
const encounterObserveEl = el<HTMLButtonElement>('#encounter-observe');
const encounterShootEl = el<HTMLButtonElement>('#encounter-shoot');
const encounterPassEl = el<HTMLButtonElement>('#encounter-pass');
const encounterContinueEl = el<HTMLButtonElement>('#encounter-continue');
const encounterFeedbackEl = el<HTMLElement>('#encounter-feedback');
const summaryEl = el<HTMLElement>('#summary');
const summaryTimeEl = el<HTMLElement>('#summary-time');
const summarySubtitleEl = el<HTMLElement>('#summary-subtitle');
const summaryQuotaEl = el<HTMLElement>('#summary-quota');
const summaryHarvestEl = el<HTMLElement>('#summary-harvest');
const summaryShotsEl = el<HTMLElement>('#summary-shots');
const summaryEthicsEl = el<HTMLElement>('#summary-ethics');
const summaryNotesEl = el<HTMLElement>('#summary-notes');
const summaryScoreEl = el<HTMLElement>('#summary-score');
const endDayBtn = el<HTMLButtonElement>('#end-day-btn');
const loadingEl = el<HTMLElement>('#loading');
const errorEl = el<HTMLElement>('#error');
const errorTextEl = el<HTMLElement>('#error-text');

if (!context) {
  throw new Error('Canvas 2D -kontekstia ei saatu luotua.');
}

const BASE_URL = `${import.meta.env.BASE_URL}maps/riihioja_5km`;

let loaded: LoadedMap | null = null;
let renderer: MapRenderer | null = null;
let mooseWorld: MooseWorld | null = null;
let passLine: PassLineState | null = null;
let driverPlan: DriverPlan | null = null;
let driverDraft: { start: Vec2 | null; end: Vec2 | null } = { start: null, end: null };
let driverSpacingM = DEFAULT_DRIVER_SPACING_M;
let drawingDriverRoute = false;
let relocatingDriverRoute = false;
let driverFeedbackTimer = 0;
let encounter: Encounter | null = null;
let reportState: ReportState = createReportState();
let dog: DogState | null = null;
let encounterSuppressUntil = 0;
let encounterSuppressMooseId: string | null = null;
let encounterFeedbackTimer = 0;
let preEncounterSpeed = 60;
let preEncounterCamera: MapCamera | null = null;
const huntStats = {
  shotsFired: 0,
  cleanKills: 0,
  wounded: 0,
  missed: 0,
  harvested: 0,
  orphanedCalves: 0,
};
const QUOTA = DEFAULT_QUOTA;
const ENCOUNTER_SUPPRESS_SEC = 300;
const ENCOUNTER_SUPPRESS_SHORT_SEC = 60;
const ENCOUNTER_GRACE_SEC = 2.5;
let daySummaryShown = false;
let dpr = 1;
let viewW = 1;
let viewH = 1;
let hover: Vec2 | null = null;
let showGrid = true;
let showLabels = true;
let showMoose = true;
let showTracks = true;
let simSpeed = 60;
let simAccumulator = 0;
let lastFrameMs = 0;
let lastUiMs = 0;
let dragging = false;
let dragMoved = false;
let dragStartX = 0;
let dragStartY = 0;
let lastPointerX = 0;
let lastPointerY = 0;
let placingPass = false;
let movingPassId: string | null = null;
let passFeedbackTimer = 0;
let fittedOnce = false;
let pendingCamera: MapCamera | null = null;
let saveDirty = false;
let saveTimer = 0;
let lastSaveMs = 0;

function resize(): void {
  const rect = canvas.getBoundingClientRect();
  dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  viewW = Math.max(1, rect.width);
  viewH = Math.max(1, rect.height);
  canvas.width = Math.floor(viewW * dpr);
  canvas.height = Math.floor(viewH * dpr);
}

function updateZoomLabel(): void {
  if (!renderer) {
    zoomEl.textContent = '—';
    return;
  }
  const zoom = renderer.camera.zoom;
  zoomEl.textContent = `1 px ≈ ${(1 / zoom).toFixed(zoom < 0.1 ? 1 : 2)} m`;
  markDirty();
}

function clearHover(): void {
  hover = null;
  coordsEl.textContent = '—';
  terrainEl.textContent = '—';
  elevationEl.textContent = '—';
}

function updateHover(screenX: number, screenY: number): void {
  if (!renderer || !loaded) {
    return;
  }
  const point = renderer.screenToWorld(screenX, screenY, viewW, viewH);
  if (
    point[0] < 0 ||
    point[1] < 0 ||
    point[0] > loaded.widthM ||
    point[1] > loaded.heightM
  ) {
    clearHover();
    return;
  }
  hover = point;
  const sample = renderer.sampleAt(point[0], point[1]);
  coordsEl.textContent = `${Math.round(loaded.meta.origin[0] + point[0])}, ${Math.round(
    loaded.meta.origin[1] + point[1]
  )}`;
  terrainEl.textContent = sample.name;
  elevationEl.textContent = `${sample.elevationM.toFixed(1)} m`;
}

function fitView(): void {
  if (!renderer) {
    return;
  }
  renderer.fit(viewW, viewH);
  fittedOnce = true;
  updateZoomLabel();
}

function fitWhenReady(attempt = 0): void {
  if (!renderer) {
    return;
  }
  resize();
  if (viewW > 20 && viewH > 20) {
    renderer.fit(viewW, viewH);
    if (pendingCamera) {
      renderer.camera.centerX = pendingCamera.centerX;
      renderer.camera.centerY = pendingCamera.centerY;
      renderer.camera.zoom = pendingCamera.zoom;
      pendingCamera = null;
      renderer.panBy(0, 0, viewW, viewH);
    }
    fittedOnce = true;
    updateZoomLabel();
    updateHover(viewW / 2, viewH / 2);
    renderScene();
    return;
  }
  if (attempt < 40) {
    window.setTimeout(() => fitWhenReady(attempt + 1), 100);
  }
}

function zoomCenter(factor: number): void {
  if (!renderer) {
    return;
  }
  renderer.zoomAt(viewW / 2, viewH / 2, viewW, viewH, factor);
  updateZoomLabel();
}

function getButton(action: string): HTMLButtonElement | null {
  return controlsEl.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`);
}

function setToggle(action: 'grid' | 'labels' | 'moose' | 'tracks', value: boolean): void {
  if (action === 'grid') {
    showGrid = value;
  } else if (action === 'labels') {
    showLabels = value;
  } else if (action === 'moose') {
    showMoose = value;
  } else {
    showTracks = value;
  }
  getButton(action)?.classList.toggle('active', value);
  markDirty();
}

function setSimSpeed(value: number): void {
  simSpeed = value;
  controlsEl.querySelectorAll<HTMLButtonElement>('button[data-speed]').forEach((button) => {
    button.classList.toggle('active', Number(button.dataset.speed) === value);
  });
  markDirty();
}

function formatSaveTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('fi-FI', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function updateSaveStatus(message: string, error = false): void {
  saveStatusEl.textContent = message;
  saveStatusEl.classList.toggle('error', error);
}

function updateRadioLog(): void {
  const reports = reportState.reports.slice(-3).reverse();
  radioPanelEl.hidden = reports.length === 0;
  const rows = reports.map((report) => {
    const row = document.createElement('div');
    row.className = 'radio-line';
    const time = document.createElement('span');
    time.className = 'radio-time';
    time.textContent = formatClock(report.createdAtSec);
    const text = document.createElement('span');
    text.textContent = report.messageFi;
    row.append(time, text);
    return row;
  });
  radioLogEl.replaceChildren(...rows);
}

function updateDogPanel(): void {
  const hasShooters = Boolean(passLine && passLine.shooters.length > 0);
  if (!dog) {
    dogStatusEl.textContent = hasShooters ? 'Valmis päästettäväksi' : 'Ei passimiestä';
    dogReleaseEl.disabled = !hasShooters;
    dogRecallEl.disabled = true;
    return;
  }
  const labels: Record<DogState['state'], string> = {
    IDLE: 'Paikallaan',
    SEARCH: 'Hakee hirveä',
    BARK: 'Haukkuu hirveä',
    RETURN: 'Palaa takaisin',
  };
  dogStatusEl.textContent = labels[dog.state] ?? 'Paikallaan';
  dogReleaseEl.disabled = !hasShooters || dog.state !== 'IDLE';
  dogRecallEl.disabled = dog.state === 'IDLE' || dog.state === 'RETURN';
}

function pushDogEvent(event: DogEvent): void {
  addRadioMessage(
    reportState,
    dog ? dog.name : DOG_NAME,
    event.messageFi,
    mooseWorld ? mooseWorld.timeSec : 0
  );
  updateRadioLog();
  markDirty();
}

function snapshotGame(): SavedGameV1 | null {
  if (!mooseWorld || !passLine || !renderer) {
    return null;
  }
  return {
    version: 1,
    savedAtMs: Date.now(),
    moose: exportMooseWorld(mooseWorld),
    passLine,
    driverPlan,
    reports: reportState,
    dog,
    huntStats,
    camera: { ...renderer.camera },
    speed: simSpeed,
    encounter,
    encounterSuppressUntil,
    encounterSuppressMooseId,
    summaryShown: daySummaryShown,
    summaryOpen: !summaryEl.hidden,
    showGrid,
    showLabels,
    showMoose,
    showTracks,
  };
}

function flushSave(): void {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
  }
  if (!saveDirty) {
    return;
  }
  const game = snapshotGame();
  if (!game) {
    return;
  }
  const result = saveGameToStorage(game);
  if (!result.ok) {
    updateSaveStatus(`Tallennus epäonnistui: ${result.error ?? 'tuntematon virhe'}`, true);
    return;
  }
  saveDirty = false;
  lastSaveMs = game.savedAtMs;
  updateSaveStatus(`Tallennettu ${formatSaveTime(lastSaveMs)}`);
}

function markDirty(): void {
  saveDirty = true;
  if (!saveTimer) {
    saveTimer = window.setTimeout(flushSave, 1500);
  }
}

function saveNow(): void {
  saveDirty = true;
  flushSave();
}

function updateClock(): void {
  clockEl.textContent = formatClock(mooseWorld ? mooseWorld.timeSec : 7 * 3600);
  updateDayControl();
}

function updateMoosePanel(): void {
  if (!mooseWorld) {
    mooseSummaryEl.textContent = '—';
    return;
  }
  const summary = getMooseSummary(mooseWorld);
  const composition =
    summary.calves === 0
      ? 'Lehmä yksin'
      : summary.calves === 1
      ? 'Lehmä + 1 vasa'
      : `Lehmä + ${summary.calves} vasaa`;

  const makeRow = (text: string, state: MooseState, harvested = false): HTMLDivElement => {
    const row = document.createElement('div');
    row.className = 'moose-row';
    const dot = document.createElement('span');
    dot.className = 'moose-dot';
    dot.style.background = harvested ? '#4a4a44' : MOOSE_STATE_COLORS[state];
    const label = document.createElement('span');
    label.textContent = text;
    row.append(dot, label);
    return row;
  };

  const cowText = summary.cowHarvested
    ? `${composition} · Kaatunut`
    : `${composition} · ${MOOSE_STATE_FI[summary.cowState]}`;
  const bullText = summary.bullHarvested
    ? 'Sonni · Kaatunut'
    : `Sonni · ${MOOSE_STATE_FI[summary.bullState]}`;
  const harvested = computeHarvestCounts(mooseWorld);
  const quota = document.createElement('div');
  quota.className = 'moose-quota';
  quota.textContent = `Kiintiö: aikuiset ${harvested.adults}/${QUOTA.adults} · vasat ${harvested.calves}/${QUOTA.calves}`;
  const stats = document.createElement('div');
  stats.className = 'moose-stats';
  stats.textContent = `Kaadot ${harvested.adults + harvested.calves} · Haavakot ${harvested.woundedRemaining} · Ohilaukaukset ${huntStats.missed} · Orvot ${harvested.orphansRemaining}`;

  mooseSummaryEl.replaceChildren(
    makeRow(cowText, summary.cowState, summary.cowHarvested),
    makeRow(bullText, summary.bullState, summary.bullHarvested),
    quota,
    stats
  );
}

function safetyLabel(level: SafetyLevel): string {
  return level === 'SAFE' ? 'Turvallinen' : level === 'WARNING' ? 'Varoitus' : 'Vaarallinen';
}

function showPassFeedback(message: string, kind: 'info' | 'error' = 'error'): void {
  passFeedbackEl.textContent = message;
  passFeedbackEl.classList.toggle('info', kind === 'info');
  passFeedbackEl.classList.remove('hidden');
  passFeedbackEl.setAttribute('aria-hidden', 'false');
  if (passFeedbackTimer) {
    window.clearTimeout(passFeedbackTimer);
  }
  passFeedbackTimer = window.setTimeout(() => {
    passFeedbackEl.classList.add('hidden');
    passFeedbackEl.setAttribute('aria-hidden', 'true');
  }, 4000);
}

function renderScene(): void {
  if (!renderer) {
    return;
  }
  const visibleMooseIds = mooseWorld
    ? computeVisibleMooseIds(mooseWorld, passLine, driverPlan, encounter?.mooseId ?? null)
    : null;
  renderer.render(context!, viewW, viewH, dpr, {
    showGrid,
    showLabels,
    showMoose,
    showTracks,
    mooseWorld,
    passLine,
    driverPlan,
    driverDraft,
    reports: reportState.reports,
    visibleMooseIds,
    dog,
    hover,
  });
}

function updatePassPanel(): void {
  updateDogPanel();
  if (!passLine) {
    passCountEl.textContent = '—';
    return;
  }
  passCountEl.textContent = `${passLine.shooters.length} / ${passLine.maxShooters}`;
  passPlaceEl.disabled =
    passLine.shooters.length >= passLine.maxShooters && !placingPass;
  passPlaceEl.textContent = placingPass ? 'Peruuta sijoitus' : 'Sijoita passimies';
  passPlaceEl.classList.toggle('active', placingPass);

  const list = document.createDocumentFragment();
  for (const shooter of passLine.shooters) {
    const row = document.createElement('div');
    row.className = `pass-row${passLine.selectedId === shooter.id ? ' active' : ''}`;
    row.dataset.passAction = 'select';
    row.dataset.id = shooter.id;
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    const dot = document.createElement('span');
    dot.className = 'safety-dot';
    dot.style.background = PASS_SAFETY_COLORS[shooter.safety];
    const name = document.createElement('span');
    name.textContent = shooter.name;
    const meta = document.createElement('span');
    meta.className = 'pass-meta';
    const terrain = renderer ? renderer.sampleAt(shooter.pos[0], shooter.pos[1]).name : '—';
    meta.textContent = `${terrain} · ${compassBearingDeg(shooter.sectorCenterRad)}°${
      shooter.moving ? ' · siirtyy' : ''
    }`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'pass-remove';
    remove.dataset.passAction = 'remove';
    remove.dataset.id = shooter.id;
    remove.title = 'Poista passimies';
    remove.setAttribute('aria-label', `Poista ${shooter.name}`);
    remove.textContent = '×';
    row.append(dot, name, meta, remove);
    list.append(row);
  }
  passListEl.replaceChildren(list);

  const selectedId = passLine.selectedId;
  const selected = passLine.shooters.find((shooter) => shooter.id === selectedId);
  if (!selected) {
    passDetailEl.hidden = true;
    passDetailEl.replaceChildren();
    return;
  }

  passDetailEl.hidden = false;
  const wrap = document.createDocumentFragment();
  const title = document.createElement('div');
  title.className = 'pass-detail-title';
  title.textContent = `${selected.name} · ${
    renderer ? renderer.sampleAt(selected.pos[0], selected.pos[1]).name : '—'
  }`;
  const info = document.createElement('div');
  const moveText =
    selected.moving && selected.moveTarget
      ? ` · siirtymässä ${Math.round(
          Math.hypot(
            selected.moveTarget[0] - selected.pos[0],
            selected.moveTarget[1] - selected.pos[1]
          )
        )} m`
      : '';
  info.textContent = `Sektori ${compassBearingDeg(selected.sectorCenterRad)}° · leveys ${Math.round(
    (selected.sectorWidthRad * 180) / Math.PI
  )}° · kantama ${selected.rangeM} m${moveText}`;
  const safety = document.createElement('div');
  safety.className = 'pass-safety';
  safety.style.color = PASS_SAFETY_COLORS[selected.safety];
  safety.textContent = `${safetyLabel(selected.safety)}${
    selected.reasons.length ? `: ${selected.reasons.join(', ')}` : ''
  }`;
  const actions = document.createElement('div');
  actions.className = 'pass-actions';
  const makeAction = (label: string, action: string, className = ''): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.passAction = action;
    button.dataset.id = selected.id;
    if (className) {
      button.className = className;
    }
    return button;
  };
  const moveActive = movingPassId === selected.id;
  actions.append(
    makeAction(moveActive ? 'Peruuta siirto' : 'Siirrä', 'move', moveActive ? 'active' : ''),
    makeAction('↺ 15°', 'rotate-left'),
    makeAction('15° ↻', 'rotate-right'),
    makeAction('Kapeampi', 'narrower'),
    makeAction('Leveämpi', 'wider')
  );
  if (selected.moving) {
    actions.append(makeAction('Seis', 'stop-move'));
  }
  wrap.append(title, info, safety, actions);
  passDetailEl.replaceChildren(wrap);
}

function setPlacingPass(value: boolean): void {
  if (value) {
    movingPassId = null;
    if (drawingDriverRoute || relocatingDriverRoute) {
      drawingDriverRoute = false;
      relocatingDriverRoute = false;
      driverDraft = { start: null, end: null };
      canvas.classList.remove('drawing-route');
      updateDriverPanel();
    }
  }
  placingPass = value;
  canvas.classList.toggle('placing', value || Boolean(movingPassId));
  updatePassPanel();
  if (value) {
    showPassFeedback('Klikkaa kartalta passipaikka.', 'info');
  } else {
    passFeedbackEl.classList.add('hidden');
    passFeedbackEl.setAttribute('aria-hidden', 'true');
  }
}

function setMovingPass(id: string | null): void {
  if (id) {
    placingPass = false;
    if (drawingDriverRoute || relocatingDriverRoute) {
      drawingDriverRoute = false;
      relocatingDriverRoute = false;
      driverDraft = { start: null, end: null };
      canvas.classList.remove('drawing-route');
      updateDriverPanel();
    }
    movingPassId = id;
    canvas.classList.add('placing');
    const shooter = passLine?.shooters.find((item) => item.id === id);
    showPassFeedback(
      `Klikkaa kartalta uusi paikka ${shooter ? shooter.name : 'passimiehelle'}.`,
      'info'
    );
  } else {
    movingPassId = null;
    if (!placingPass) {
      canvas.classList.remove('placing');
    }
    passFeedbackEl.classList.add('hidden');
    passFeedbackEl.setAttribute('aria-hidden', 'true');
  }
  updatePassPanel();
}

function handleMapClick(event: PointerEvent): void {
  if (!renderer || !loaded || !passLine) {
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const sx = event.clientX - rect.left;
  const sy = event.clientY - rect.top;
  if (sx < 0 || sy < 0 || sx > viewW || sy > viewH) {
    return;
  }
  const world = renderer.screenToWorld(sx, sy, viewW, viewH);
  if (
    world[0] < 0 ||
    world[1] < 0 ||
    world[0] > loaded.widthM ||
    world[1] > loaded.heightM
  ) {
    return;
  }

  if (drawingDriverRoute || relocatingDriverRoute) {
    handleDriverRouteClick(world);
    return;
  }

  if (movingPassId) {
    const movingId = movingPassId;
    const shooter = passLine.shooters.find((item) => item.id === movingId);
    const travelM = shooter
      ? Math.hypot(world[0] - shooter.pos[0], world[1] - shooter.pos[1])
      : 0;
    const result = moveShooter(loaded, passLine, movingId, world);
    if (!result.ok) {
      showPassFeedback(result.reason);
      return;
    }
    setMovingPass(null);
    showPassFeedback(
      `${shooter ? shooter.name : 'Passimies'} lähtee siirtymään (${Math.round(travelM)} m).`,
      'info'
    );
    updatePassPanel();
    markDirty();
    renderScene();
    return;
  }

  if (placingPass) {
    const check = canPlaceShooter(loaded, passLine, world);
    if (!check.ok) {
      showPassFeedback(check.reason);
      return;
    }
    const shooter = addShooter(loaded, passLine, world);
    if (!shooter) {
      showPassFeedback('Sijoitusta ei voitu tehdä.');
      return;
    }
    setPlacingPass(false);
    showPassFeedback(`${shooter.name} sijoitettu.`, 'info');
    updatePassPanel();
    markDirty();
    renderScene();
    return;
  }

  let bestId: string | null = null;
  let bestDistance = 16;
  for (const shooter of passLine.shooters) {
    const [px, py] = renderer.worldToScreen(shooter.pos[0], shooter.pos[1], viewW, viewH);
    const d = Math.hypot(sx - px, sy - py);
    if (d < bestDistance) {
      bestDistance = d;
      bestId = shooter.id;
    }
  }
  selectShooter(passLine, bestId);
  updatePassPanel();
  markDirty();
  renderScene();
}

function showDriverFeedback(message: string, kind: 'info' | 'error' = 'error'): void {
  driverFeedbackEl.textContent = message;
  driverFeedbackEl.classList.toggle('info', kind === 'info');
  driverFeedbackEl.hidden = false;
  if (driverFeedbackTimer) {
    window.clearTimeout(driverFeedbackTimer);
  }
  driverFeedbackTimer = window.setTimeout(() => {
    driverFeedbackEl.hidden = true;
  }, 4000);
}

function updateDriverPanel(): void {
  const hasPlan = Boolean(driverPlan);
  driverSpacingEl.disabled = Boolean(driverPlan?.active);
  if (document.activeElement !== driverSpacingEl) {
    driverSpacingEl.value = String(driverSpacingM);
  }
  driverSpacingValueEl.textContent = `${Math.round(driverSpacingM)} m`;
  driverDrawEl.classList.toggle('active', drawingDriverRoute);
  driverDrawEl.textContent = drawingDriverRoute ? 'Peruuta piirto' : 'Piirrä ajolinja';
  driverMoveEl.disabled = !hasPlan || Boolean(driverPlan?.active);
  driverMoveEl.classList.toggle('active', relocatingDriverRoute);
  driverMoveEl.textContent = relocatingDriverRoute ? 'Peruuta siirto' : 'Siirrä ajolinjaa';
  driverClearEl.disabled = !hasPlan && !drawingDriverRoute && !relocatingDriverRoute;

  if (!driverPlan) {
    driverStatusEl.textContent = drawingDriverRoute ? 'Piirretään reittiä…' : 'Ei reittiä';
    driverToggleEl.disabled = true;
    driverToggleEl.textContent = 'Aloita ajo';
    driverHelpEl.textContent = drawingDriverRoute
      ? 'Klikkaa reitin aloitus- ja loppupiste.'
      : 'Piirrä ajolinja aloittaaksesi.';
    return;
  }

  const progress = Math.round((driverPlan.distanceM / Math.max(1, driverPlan.lengthM)) * 100);
  driverStatusEl.textContent = relocatingDriverRoute
    ? driverDraft.start
      ? 'Siirto: valitse uusi loppupiste'
      : 'Siirto: valitse uusi aloituspiste'
    : driverPlan.finished
    ? `Ajo päättyi · ${Math.round(driverPlan.lengthM)} m`
    : driverPlan.active
    ? `Ajo käynnissä · ${progress} %`
    : `Reitti ${Math.round(driverPlan.lengthM)} m · ${progress} %`;
  driverToggleEl.disabled = driverPlan.finished || relocatingDriverRoute;
  driverToggleEl.textContent = relocatingDriverRoute
    ? 'Siirretään…'
    : driverPlan.finished
    ? 'Ajo päättyi'
    : driverPlan.active
    ? 'Pysäytä ajo'
    : driverPlan.distanceM > 0
    ? 'Jatka ajoa'
    : 'Aloita ajo';
  driverHelpEl.textContent = relocatingDriverRoute
    ? 'Klikkaa reitin uusi aloitus- ja loppupiste. Vanha reitti säilyy, kunnes uusi on valmis.'
    : `3 ajomiestä · väli ${Math.round(driverSpacingM)} m · melu 220 m.`;
}

function setDriverDrawing(value: boolean): void {
  if (value) {
    setPlacingPass(false);
    movingPassId = null;
    relocatingDriverRoute = false;
    updateDriverPanel();
    updateDebugHandle();
  }
  drawingDriverRoute = value;
  driverDraft = { start: null, end: null };
  canvas.classList.toggle('drawing-route', drawingDriverRoute || relocatingDriverRoute);
  updateDriverPanel();
  if (value) {
    showDriverFeedback('Klikkaa reitin aloituspiste.', 'info');
  } else {
    driverFeedbackEl.hidden = true;
  }
  renderScene();
}

function setDriverRelocating(value: boolean): void {
  if (value) {
    if (!driverPlan || driverPlan.active) {
      showDriverFeedback('Pysäytä ajo ennen ajolinjan siirtoa.');
      return;
    }
    setPlacingPass(false);
    movingPassId = null;
    drawingDriverRoute = false;
    relocatingDriverRoute = true;
    driverDraft = { start: null, end: null };
    canvas.classList.add('drawing-route');
    showDriverFeedback('Klikkaa reitin uusi aloituspiste.', 'info');
  } else {
    relocatingDriverRoute = false;
    driverDraft = { start: null, end: null };
    canvas.classList.remove('drawing-route');
    driverFeedbackEl.hidden = true;
  }
  updateDriverPanel();
  renderScene();
}

function stepSimulation(dt: number): void {
  if (loaded && driverPlan) {
    stepDrivers(loaded, driverPlan, dt);
  }
  let arrived = false;
  if (loaded && passLine) {
    arrived = stepPassLine(loaded, passLine, dt);
  }
  let dogEvents: DogEvent[] = [];
  if (loaded && dog && mooseWorld) {
    dogEvents = stepDog(loaded, mooseWorld, passLine, dog, dt);
  }
  const threats = [
    ...(driverPlan ? getDriverThreats(driverPlan) : []),
    ...(passLine ? getPassThreats(passLine) : []),
  ];
  if (mooseWorld) {
    stepMooseWorld(mooseWorld, dt, threats);
    for (const event of dogEvents) {
      pushDogEvent(event);
    }
    if (encounter && !encounter.result) {
      stepEncounterAim(mooseWorld, encounter, dt);
    }
    if (passLine) {
      const newReports = stepReports(mooseWorld, passLine, driverPlan, reportState);
      if (newReports.length > 0) {
        updateRadioLog();
        markDirty();
      }
    }
  }
  if (arrived) {
    updatePassPanel();
    markDirty();
  }
}

function advanceSimulation(dt: number): boolean {
  stepSimulation(dt);
  if (encounter) {
    updateEncounterProgress(dt);
    return false;
  }
  if (!mooseWorld || !passLine) {
    return false;
  }
  const world = mooseWorld;
  const line = passLine;
  // Haavakko on hoidettava, vaikka kiintiö olisi jo täynnä.
  const candidate = findEncounter(
    world,
    line,
    (moose) => moose.isWounded || quotaAllowsMoose(world, QUOTA, moose)
  );
  if (!candidate) {
    return false;
  }
  if (
    candidate.moose.id === encounterSuppressMooseId &&
    world.timeSec < encounterSuppressUntil
  ) {
    return false;
  }
  startEncounter(candidate);
  return true;
}

function focusEncounterCamera(shooterPos: Vec2, moosePos: Vec2): void {
  if (!renderer) {
    return;
  }
  const card = encounterEl.querySelector<HTMLElement>('.encounter-card');
  const rect = card?.getBoundingClientRect();
  let areaRight = viewW;
  let areaBottom = viewH;
  if (rect) {
    if (rect.left > viewW * 0.4) {
      areaRight = Math.max(180, rect.left - 8);
    } else if (rect.top > viewH * 0.3) {
      areaBottom = Math.max(160, rect.top - 8);
    }
  }
  const centerScreenX = areaRight / 2;
  const centerScreenY = areaBottom / 2;
  const midX = (shooterPos[0] + moosePos[0]) / 2;
  const midY = (shooterPos[1] + moosePos[1]) / 2;
  const separation = Math.hypot(moosePos[0] - shooterPos[0], moosePos[1] - shooterPos[1]);
  const span = Math.max(90, separation * 1.9);
  const zoom = Math.max(0.25, Math.min(1.5, Math.min(areaRight / span, areaBottom / span)));
  renderer.camera.zoom = zoom;
  renderer.camera.centerX = midX - (centerScreenX - viewW / 2) / zoom;
  renderer.camera.centerY = midY + (centerScreenY - viewH / 2) / zoom;
  updateZoomLabel();
}

function startEncounter(candidate: EncounterCandidate): void {
  if (!mooseWorld || !passLine) {
    return;
  }
  if (renderer) {
    preEncounterCamera = { ...renderer.camera };
  }
  encounter = createEncounter(mooseWorld, candidate);
  recordEncounterSighting(
    mooseWorld,
    reportState,
    candidate.shooter.name,
    candidate.shooter.pos,
    candidate.moose
  );
  passLine.selectedId = candidate.shooter.id;
  updatePassPanel();
  updateRadioLog();
  preEncounterSpeed = simSpeed;
  setSimSpeed(1);
  encounterEl.hidden = false;
  updateEncounterUI();
  focusEncounterCamera(candidate.shooter.pos, candidate.moose.pos);
  updateDebugHandle();
  markDirty();
  renderScene();
}

function showEncounterFeedback(message: string): void {
  encounterFeedbackEl.textContent = message;
  encounterFeedbackEl.hidden = false;
  if (encounterFeedbackTimer) {
    window.clearTimeout(encounterFeedbackTimer);
  }
  encounterFeedbackTimer = window.setTimeout(() => {
    encounterFeedbackEl.hidden = true;
  }, 3500);
}

function buildInfoRow(label: string, value: string): HTMLDivElement {
  const row = document.createElement('div');
  const labelEl = document.createElement('span');
  labelEl.textContent = label;
  const valueEl = document.createElement('strong');
  valueEl.textContent = value;
  row.append(labelEl, valueEl);
  return row;
}

function updateEncounterUI(): void {
  if (!encounter || !mooseWorld || !passLine) {
    encounterEl.hidden = true;
    return;
  }
  const metrics = getEncounterMetrics(mooseWorld, passLine, driverPlan, encounter);
  if (!metrics) {
    closeEncounter();
    return;
  }

  encounterEl.hidden = false;
  const target = metrics.target;
  const shooter = metrics.shooter;
  const stateFi = target.isHarvested ? 'Kaatunut' : MOOSE_STATE_FI[target.state];

  encounterTitleEl.textContent = `${mooseRoleNameFi(target.role)} · ${shooter.name}`;
  encounterStateEl.textContent = stateFi;
  encounterStateEl.style.color = target.isHarvested
    ? '#4a4a44'
    : MOOSE_STATE_COLORS[target.state];

  const harvest = computeHarvestCounts(mooseWorld);
  const toShooterBearing = Math.atan2(
    shooter.pos[1] - target.pos[1],
    shooter.pos[0] - target.pos[0]
  );
  const approach = target.speed * Math.cos(target.heading - toShooterBearing);
  const motionText =
    target.state === 'FLEE'
      ? `Pakenee · ${target.speed.toFixed(1)} m/s`
      : approach > 0.15
      ? `Lähestyy · ${approach.toFixed(1)} m/s`
      : approach < -0.15
      ? `Etääntyy · ${Math.abs(approach).toFixed(1)} m/s`
      : target.speed > 0.15
      ? `Liikkuu sivuttain · ${target.speed.toFixed(1)} m/s`
      : 'Paikallaan';
  const aimText =
    target.state === 'FLEE'
      ? 'pako – ei vakautta'
      : target.speed > 1.5
      ? 'liikkuu nopeasti'
      : target.speed > 0.5
      ? 'liikkuu – vakaus laskee'
      : `${Math.floor(metrics.aimSec)} s · +${Math.round(metrics.aimBonus * 100)} %`;
  encounterInfoEl.replaceChildren(
    buildInfoRow('Etäisyys', `${Math.round(metrics.distanceM)} m`),
    buildInfoRow('Liike', motionText),
    buildInfoRow('Maasto', metrics.terrainName),
    buildInfoRow('Näkyvyys', `${Math.round(metrics.effectiveRangeM)} m`),
    buildInfoRow('Peite', `${Math.round(metrics.coverFactor * 100)} %`),
    buildInfoRow('Ampuja', shooter.name),
    buildInfoRow('Tila', stateFi),
    buildInfoRow('Tähtäys', aimText),
    buildInfoRow(
      'Kiintiö',
      `Aikuiset ${harvest.adults}/${QUOTA.adults} · vasat ${harvest.calves}/${QUOTA.calves}`
    )
  );

  encounterSafetyEl.className = 'encounter-safety';
  if (!metrics.lineSafe) {
    encounterSafetyEl.classList.add('danger');
    encounterSafetyEl.textContent = `VAARALLINEN: ${metrics.lineReasons.join(' · ')}`;
  } else if (metrics.sectorWarning) {
    encounterSafetyEl.classList.add('warning');
    encounterSafetyEl.textContent = `Ampumalinja turvallinen · sektorin huomio: ${metrics.sectorReasons.join(
      ' · '
    )}`;
  } else {
    encounterSafetyEl.classList.add('safe');
    encounterSafetyEl.textContent = 'Ampumalinja turvallinen.';
  }

  encounterCalfEl.hidden = true;
  if (target.role === 'COW' && !encounter.result) {
    const actualCalves = mooseWorld.herds[0].calves.filter((calf) => !calf.isHarvested).length;
    const observed = encounter.observedCalfIds.length;
    const confidence = Math.round(encounter.calfConfidence * 100);
    let calfText: string;
    if (observed > 0) {
      calfText = `${observed} ${observed === 1 ? 'vasa' : 'vasaa'} havaittu. Havaintovarmuus ${confidence} %.`;
    } else if (actualCalves === 0 && confidence >= 70) {
      calfText = `Ei vasoja havaittu. Havaintovarmuus ${confidence} %.`;
    } else {
      calfText = `Vasaa ei ole havaittu. Havaintovarmuus ${confidence} %.`;
    }
    const title = document.createElement('strong');
    title.textContent = 'Vasa';
    const text = document.createElement('div');
    text.textContent = calfText;
    const hint = document.createElement('div');
    hint.className = 'muted';
    hint.textContent = 'Tarkkaile rauhassa ennen lehmän ampumista.';
    encounterCalfEl.hidden = false;
    encounterCalfEl.replaceChildren(title, text, hint);
  }

  if (encounter.result) {
    encounterOddsEl.hidden = true;
    encounterResultEl.hidden = false;
    encounterResultEl.className = `encounter-result ${encounter.result.kind.toLowerCase()}`;
    encounterResultEl.textContent = encounter.result.messageFi;
    encounterObserveEl.hidden = true;
    encounterShootEl.hidden = true;
    encounterPassEl.hidden = true;
    encounterContinueEl.hidden = false;
  } else {
    encounterOddsEl.hidden = false;
    encounterResultEl.hidden = true;
    encounterContinueEl.hidden = true;
    encounterObserveEl.hidden = target.role !== 'COW';
    encounterShootEl.hidden = false;
    encounterPassEl.hidden = false;
    encounterShootEl.disabled = !metrics.canShoot;
    encounterShootEl.title = metrics.canShoot
      ? 'Ammu hirveä'
      : metrics.blockReasons.join(' · ');

    const bar = document.createElement('div');
    bar.className = 'odds-bar';
    const segments: Array<[string, number]> = [
      ['clean', metrics.odds.clean],
      ['wound', metrics.odds.wound],
      ['miss', metrics.odds.miss],
    ];
    for (const [kind, value] of segments) {
      const span = document.createElement('span');
      span.className = kind;
      span.style.width = `${Math.round(value * 100)}%`;
      bar.append(span);
    }
    const labels = document.createElement('div');
    labels.className = 'odds-labels';
    const label = (text: string, value: number, cls: string) => {
      const span = document.createElement('span');
      const strong = document.createElement('strong');
      strong.className = cls;
      strong.textContent = `${Math.round(value * 100)} %`;
      span.textContent = `${text} `;
      span.append(strong);
      return span;
    };
    labels.append(
      label('Puhdas', metrics.odds.clean, 'clean'),
      label('Haavakko', metrics.odds.wound, 'wound'),
      label('Ohi', metrics.odds.miss, 'miss')
    );
    encounterOddsEl.replaceChildren(bar, labels);
  }
}

function updateEncounterProgress(dt: number): void {
  if (!encounter || !mooseWorld || !passLine) {
    return;
  }
  const metrics = getEncounterMetrics(mooseWorld, passLine, driverPlan, encounter);
  if (!metrics) {
    closeEncounter();
    return;
  }
  if (!encounter.result) {
    const invalid =
      !metrics.inSector || !metrics.inRange || !metrics.visible || metrics.target.isHarvested;
    if (invalid) {
      encounter.outOfViewSec += dt;
      if (encounter.outOfViewSec >= ENCOUNTER_GRACE_SEC) {
        encounter.result = {
          kind: 'MISSED',
          messageFi:
            'Tilanne meni ohi — hirvi poistui ampumasektorista, kantaman ulkopuolelle tai katosi näkyvistä.',
          orphanedCalves: 0,
        };
      }
    } else {
      encounter.outOfViewSec = 0;
    }
  }
  updateEncounterUI();
}

function observeEncounter(): void {
  if (!encounter || encounter.result || !mooseWorld || !passLine) {
    return;
  }
  stepSimulation(5);
  updateCalfObservation(mooseWorld, encounter, 5);
  updateClock();
  updateMoosePanel();
  updateDriverPanel();
  renderScene();
  updateEncounterProgress(5);
  markDirty();
}

function shootEncounter(): void {
  if (!encounter || encounter.result || !mooseWorld || !passLine) {
    return;
  }
  const resolution = resolveEncounterShot(mooseWorld, passLine, driverPlan, encounter);
  if ('error' in resolution) {
    showEncounterFeedback(resolution.error);
    return;
  }
  const result = resolution.result;
  huntStats.shotsFired += 1;
  if (result.kind === 'CLEAN') {
    huntStats.cleanKills += 1;
    huntStats.harvested += 1;
    huntStats.orphanedCalves += result.orphanedCalves;
  } else if (result.kind === 'WOUND') {
    huntStats.wounded += 1;
  } else if (result.kind === 'MISS') {
    huntStats.missed += 1;
  }
  encounter.result = result;
  updateMoosePanel();
  updatePassPanel();
  updateEncounterUI();
  markDirty();
  renderScene();
}

function passEncounter(): void {
  if (!encounter) {
    return;
  }
  encounter.result = {
    kind: 'PASSED',
    messageFi: 'Päästit eläimen menemään.',
    orphanedCalves: 0,
  };
  updateEncounterUI();
  markDirty();
}

function closeEncounter(): void {
  if (!encounter) {
    return;
  }
  const kind = encounter.result?.kind;
  if (mooseWorld && kind !== 'MISSED') {
    const suppressSec =
      kind === 'WOUND' || kind === 'MISS' ? ENCOUNTER_SUPPRESS_SHORT_SEC : ENCOUNTER_SUPPRESS_SEC;
    encounterSuppressUntil = mooseWorld.timeSec + suppressSec;
    encounterSuppressMooseId = encounter.mooseId;
  }
  encounter = null;
  encounterEl.hidden = true;
  encounterFeedbackEl.hidden = true;
  if (preEncounterCamera && renderer) {
    renderer.camera.centerX = preEncounterCamera.centerX;
    renderer.camera.centerY = preEncounterCamera.centerY;
    renderer.camera.zoom = preEncounterCamera.zoom;
    preEncounterCamera = null;
    updateZoomLabel();
  }
  const counts = mooseWorld ? computeHarvestCounts(mooseWorld) : null;
  const quotaFull =
    counts !== null && counts.adults >= QUOTA.adults && counts.calves >= QUOTA.calves;
  if (quotaFull && mooseWorld) {
    mooseWorld.dayEnded = true;
    setSimSpeed(0);
    showDaySummary();
  } else {
    setSimSpeed(preEncounterSpeed);
  }
  updateClock();
  updateMoosePanel();
  updatePassPanel();
  updateDebugHandle();
  markDirty();
  renderScene();
}

function updateDayControl(): void {
  endDayBtn.disabled = !mooseWorld || Boolean(encounter);
  endDayBtn.textContent = mooseWorld?.dayEnded ? 'Yhteenveto' : 'Päätä päivä';
}

function endDayNow(): void {
  if (!mooseWorld || encounter) {
    return;
  }
  if (mooseWorld.dayEnded) {
    showDaySummary(true);
    return;
  }
  mooseWorld.dayEnded = true;
  setSimSpeed(0);
  showDaySummary();
}

function showDaySummary(force = false): void {
  if (!mooseWorld || encounter) {
    return;
  }
  if (daySummaryShown && !force) {
    return;
  }
  mooseWorld.dayEnded = true;
  setSimSpeed(0);
  daySummaryShown = true;
  const data = buildDaySummary(mooseWorld, huntStats, QUOTA);

  const makeRow = (label: string, value: string, className = ''): HTMLDivElement => {
    const row = document.createElement('div');
    row.className = 'summary-row';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const valueEl = document.createElement('span');
    if (className) {
      valueEl.className = className;
    }
    valueEl.textContent = value;
    row.append(labelEl, valueEl);
    return row;
  };

  const makeQuotaCard = (
    label: string,
    current: number,
    max: number,
    filled: boolean
  ): HTMLDivElement => {
    const card = document.createElement('div');
    card.className = `quota-card ${filled ? 'filled' : 'unfilled'}`;
    const value = document.createElement('strong');
    value.textContent = `${current} / ${max}`;
    const caption = document.createElement('span');
    caption.textContent = label;
    card.append(value, caption);
    return card;
  };

  summaryTimeEl.textContent = `${formatClock(data.startTimeSec)}–${formatClock(
    data.endTimeSec
  )}`;
  summarySubtitleEl.textContent = `${data.mapNameFi} · ${data.weatherNameFi}`;
  summaryQuotaEl.replaceChildren(
    makeQuotaCard('Aikuiset', data.harvested.adults, data.quota.adults, data.adultQuotaFilled),
    makeQuotaCard('Vasat', data.harvested.calves, data.quota.calves, data.calfQuotaFilled)
  );
  const totalHarvested = data.harvested.adults + data.harvested.calves;
  summaryHarvestEl.replaceChildren(
    makeRow('Lehmä', String(data.harvested.cows), data.harvested.cows > 0 ? 'pos' : ''),
    makeRow('Sonni', String(data.harvested.bulls), data.harvested.bulls > 0 ? 'pos' : ''),
    makeRow('Vasat', String(data.harvested.calves), data.harvested.calves > 0 ? 'pos' : ''),
    makeRow('Kaadot yhteensä', String(totalHarvested), totalHarvested > 0 ? 'pos' : '')
  );
  summaryShotsEl.replaceChildren(
    makeRow('Laukauksia', String(data.shotsFired)),
    makeRow('Puhdas kaato', String(data.cleanKills), data.cleanKills > 0 ? 'pos' : ''),
    makeRow('Haavakot', String(data.wounds), data.wounds > 0 ? 'neg' : ''),
    makeRow('Ohilaukaukset', String(data.missed), data.missed > 0 ? 'neg' : '')
  );

  const ethicsRows: HTMLDivElement[] = [
    makeRow(
      'Orpoja vasoja jäljellä',
      String(data.harvested.orphansRemaining),
      data.harvested.orphansRemaining > 0 ? 'neg' : ''
    ),
    makeRow(
      'Haavoittuneita löytämättä',
      String(data.harvested.woundedRemaining),
      data.harvested.woundedRemaining > 0 ? 'neg' : ''
    ),
  ];
  if (data.penalties.length === 0) {
    ethicsRows.push(makeRow('Eettisiä huomautuksia', 'Ei huomautettavaa', 'pos'));
  } else {
    for (const penalty of data.penalties) {
      ethicsRows.push(makeRow(penalty.labelFi, `−${penalty.points} p`, 'neg'));
    }
  }
  summaryEthicsEl.replaceChildren(...ethicsRows);

  summaryNotesEl.replaceChildren(
    ...data.notesFi.map((note) => {
      const div = document.createElement('div');
      div.className = 'summary-note';
      div.textContent = note;
      return div;
    })
  );

  const scoreLeft = document.createElement('div');
  const scoreNumber = document.createElement('div');
  scoreNumber.className = 'score-number';
  scoreNumber.textContent = String(data.ethicalScore);
  const scoreLabel = document.createElement('div');
  scoreLabel.className = 'score-label';
  scoreLabel.textContent = 'Eettinen pistemäärä';
  scoreLeft.append(scoreNumber, scoreLabel);
  const grade = document.createElement('div');
  grade.className = 'score-grade';
  grade.textContent = data.ethicalGrade;
  grade.style.color =
    data.ethicalScore >= 75 ? '#2f6b3a' : data.ethicalScore >= 55 ? '#8a5a18' : '#9a3228';
  summaryScoreEl.replaceChildren(scoreLeft, grade);

  summaryEl.hidden = false;
  updateDayControl();
  updateClock();
  updateMoosePanel();
  markDirty();
  renderScene();
}

function closeDaySummary(): void {
  summaryEl.hidden = true;
  updateDayControl();
  markDirty();
}

function handleDriverRouteClick(world: Vec2): void {
  if (!loaded) {
    return;
  }
  if (!driverDraft.start) {
    driverDraft.start = [world[0], world[1]];
    driverDraft.end = null;
    showDriverFeedback('Valitse reitin loppupiste.', 'info');
    updateDriverPanel();
    renderScene();
    return;
  }

  driverDraft.end = [world[0], world[1]];
  const check = canCreateDriverRoute(loaded, driverDraft.start, world, driverSpacingM);
  if (!check.ok) {
    showDriverFeedback(check.reason);
    renderScene();
    return;
  }
  const plan = createDriverPlan(loaded, driverDraft.start, world, driverSpacingM);
  if (!plan) {
    showDriverFeedback('Reitin luonti epäonnistui.');
    return;
  }
  const wasRelocating = relocatingDriverRoute;
  driverPlan = plan;
  driverSpacingM = plan.spacingM;
  drawingDriverRoute = false;
  relocatingDriverRoute = false;
  driverDraft = { start: null, end: null };
  canvas.classList.remove('drawing-route');
  updateDriverPanel();
  updateDebugHandle();
  showDriverFeedback(
    wasRelocating
      ? `Ajolinja siirretty: ${Math.round(plan.lengthM)} m.`
      : `Reitti valmis: ${Math.round(plan.lengthM)} m.`,
    'info'
  );
  markDirty();
  renderScene();
}

function updateDebugHandle(): void {
  if (!renderer || !loaded || !mooseWorld) {
    return;
  }
  const handle = window as unknown as {
    __hirvijahti?: {
      renderer: MapRenderer;
      map: LoadedMap;
      moose: MooseWorld;
      passLine: PassLineState | null;
      driverPlan: DriverPlan | null;
      encounter: Encounter | null;
      reportState: ReportState;
      dog: DogState | null;
      stats: {
        shotsFired: number;
        cleanKills: number;
        wounded: number;
        missed: number;
        harvested: number;
        orphanedCalves: number;
      };
      step: (seconds: number) => void;
      draw: () => void;
      refreshPass: () => void;
    };
  };
  handle.__hirvijahti = {
    renderer,
    map: loaded,
    moose: mooseWorld,
    passLine,
    driverPlan,
    get encounter() {
      return encounter;
    },
    get reportState() {
      return reportState;
    },
    get dog() {
      return dog;
    },
    get stats() {
      return huntStats;
    },
    step: (seconds: number) => {
      if (!mooseWorld || encounter) {
        return;
      }
      const steps = Math.max(1, Math.ceil(seconds / 0.5));
      for (let i = 0; i < steps && !mooseWorld.dayEnded; i++) {
        if (advanceSimulation(0.5)) {
          break;
        }
      }
      updateClock();
      updateMoosePanel();
      updateDriverPanel();
      updateDogPanel();
      if (mooseWorld.dayEnded && !daySummaryShown) {
        showDaySummary();
      }
    },
    draw: () => {
      updateZoomLabel();
      renderScene();
    },
    refreshPass: () => {
      if (passLine && loaded) {
        evaluateSafety(loaded, passLine);
        updatePassPanel();
        updateZoomLabel();
        renderScene();
      }
    },
  };
}

function centerOnMoose(): void {
  if (!renderer || !mooseWorld) {
    return;
  }
  const cow = mooseWorld.herds[0].cow;
  renderer.camera.centerX = cow.pos[0];
  renderer.camera.centerY = cow.pos[1];
  renderer.camera.zoom = Math.max(renderer.camera.zoom, 0.45);
  renderer.panBy(0, 0, viewW, viewH);
  updateZoomLabel();
}

function resetDay(): void {
  if (!loaded) {
    return;
  }
  const nextSeed = mooseWorld ? (mooseWorld.seed + 0x9e3779b9) >>> 0 : undefined;
  mooseWorld = createMooseWorld(loaded, nextSeed);
  passLine = createPassLine();
  driverPlan = null;
  driverDraft = { start: null, end: null };
  driverSpacingM = DEFAULT_DRIVER_SPACING_M;
  drawingDriverRoute = false;
  relocatingDriverRoute = false;
  placingPass = false;
  movingPassId = null;
  encounter = null;
  preEncounterCamera = null;
  reportState = createReportState();
  dog = null;
  encounterSuppressUntil = 0;
  encounterSuppressMooseId = null;
  encounterEl.hidden = true;
  daySummaryShown = false;
  summaryEl.hidden = true;
  canvas.classList.remove('placing');
  canvas.classList.remove('drawing-route');
  huntStats.shotsFired = 0;
  huntStats.cleanKills = 0;
  huntStats.wounded = 0;
  huntStats.missed = 0;
  huntStats.harvested = 0;
  huntStats.orphanedCalves = 0;
  simAccumulator = 0;
  setSimSpeed(60);
  updateClock();
  updateMoosePanel();
  updatePassPanel();
  updateDriverPanel();
  updateRadioLog();
  updateDogPanel();
  updateDebugHandle();
  saveNow();
}

function applySavedGame(map: LoadedMap, saved: SavedGameV1): boolean {
  try {
    mooseWorld = importMooseWorld(map, saved.moose);
  } catch {
    return false;
  }
  passLine = saved.passLine;
  passLine.maxShooters = MAX_PASS_SHOOTERS;
  for (const shooter of passLine.shooters) {
    shooter.rangeM = PASS_RANGE_M;
    shooter.moving = shooter.moving === true;
    shooter.moveTarget = Array.isArray(shooter.moveTarget) ? shooter.moveTarget : null;
  }
  driverPlan = saved.driverPlan ?? null;
  if (driverPlan) {
    const rawSpacing = driverPlan.spacingM;
    const spacing =
      typeof rawSpacing === 'number'
        ? Math.max(MIN_DRIVER_SPACING_M, Math.min(MAX_DRIVER_SPACING_M, rawSpacing))
        : 35;
    driverPlan.spacingM = spacing;
    rebuildDriverPlan(map, driverPlan, spacing);
    driverSpacingM = driverPlan.spacingM;
  } else {
    driverSpacingM = DEFAULT_DRIVER_SPACING_M;
  }
  driverDraft = { start: null, end: null };
  drawingDriverRoute = false;
  relocatingDriverRoute = false;
  placingPass = false;
  movingPassId = null;
  preEncounterCamera = null;
  encounter = saved.encounter ?? null;
  if (encounter) {
    encounter.aimSec = typeof encounter.aimSec === 'number' ? encounter.aimSec : 0;
    encounter.outOfViewSec = typeof encounter.outOfViewSec === 'number' ? encounter.outOfViewSec : 0;
  }
  reportState =
    saved.reports && Array.isArray(saved.reports.reports) ? saved.reports : createReportState();
  reportState.seenAt = reportState.seenAt ?? {};
  reportState.heardAt = reportState.heardAt ?? {};
  reportState.nextId = typeof reportState.nextId === 'number' ? reportState.nextId : 1;
  dog = saved.dog ?? null;
  if (dog) {
    if (!Array.isArray(dog.pos)) {
      dog.pos = [0, 0];
    }
    if (typeof dog.workSec !== 'number') {
      dog.workSec = 0;
    }
    dog.targetMooseId = dog.targetMooseId ?? null;
    dog.searchTarget = Array.isArray(dog.searchTarget) ? dog.searchTarget : null;
    dog.handlerId = dog.handlerId ?? null;
    if (!dog.state) {
      dog.state = 'IDLE';
    }
  }
  encounterSuppressUntil = saved.encounterSuppressUntil ?? 0;
  encounterSuppressMooseId = saved.encounterSuppressMooseId ?? null;
  daySummaryShown = saved.summaryShown === true;
  huntStats.shotsFired = saved.huntStats?.shotsFired ?? 0;
  huntStats.cleanKills = saved.huntStats?.cleanKills ?? 0;
  huntStats.wounded = saved.huntStats?.wounded ?? 0;
  huntStats.missed = saved.huntStats?.missed ?? 0;
  huntStats.harvested = saved.huntStats?.harvested ?? 0;
  huntStats.orphanedCalves = saved.huntStats?.orphanedCalves ?? 0;
  pendingCamera = saved.camera ?? null;
  setToggle('grid', saved.showGrid !== false);
  setToggle('labels', saved.showLabels !== false);
  setToggle('moose', saved.showMoose !== false);
  setToggle('tracks', saved.showTracks !== false);
  setSimSpeed(mooseWorld.dayEnded ? 0 : typeof saved.speed === 'number' ? saved.speed : 60);
  canvas.classList.remove('placing', 'drawing-route');
  encounterEl.hidden = true;
  summaryEl.hidden = true;
  updateSaveStatus(`Tallennettu ${formatSaveTime(saved.savedAtMs)}`);
  return true;
}

function buildLegend(meta: MapMeta): void {
  legendEl.replaceChildren();
  const title = document.createElement('div');
  title.className = 'legend-title';
  title.textContent = 'Maastoluokat';
  legendEl.append(title);

  const order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
  for (const code of order) {
    const name = meta.terrainLegend[String(code)];
    if (!name) {
      continue;
    }
    const rgb = TERRAIN_COLORS[code] ?? [128, 128, 128];
    const item = document.createElement('div');
    item.className = 'legend-item';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    const label = document.createElement('span');
    label.textContent = name;
    item.append(swatch, label);
    legendEl.append(item);
  }
}

function showError(error: unknown): void {
  loadingEl.hidden = true;
  errorEl.hidden = false;
  const message = error instanceof Error ? error.message : String(error);
  errorTextEl.textContent = `${message} Tarkista, että karttapaketti on polussa public/maps/riihioja_5km.`;
  console.error(error);
}

function frame(timestamp: number): void {
  if (!lastFrameMs) {
    lastFrameMs = timestamp;
  }
  const realDt = Math.min(0.2, Math.max(0, (timestamp - lastFrameMs) / 1000));
  lastFrameMs = timestamp;

  if (
    mooseWorld &&
    simSpeed > 0 &&
    !mooseWorld.dayEnded &&
    (!encounter || encounter.result === null)
  ) {
    simAccumulator += realDt * simSpeed;
    const step = 0.5;
    let steps = 0;
    while (simAccumulator >= step && steps < 240) {
      const startedEncounter = advanceSimulation(step);
      simAccumulator -= step;
      steps += 1;
      if (startedEncounter || (encounter && encounter.result)) {
        simAccumulator = 0;
        break;
      }
    }
    if (steps > 0) {
      markDirty();
    }
    if (mooseWorld.dayEnded) {
      setSimSpeed(0);
      if (!daySummaryShown) {
        showDaySummary();
      }
    }
    if (timestamp - lastUiMs > 150) {
      lastUiMs = timestamp;
      updateClock();
      updateMoosePanel();
      updateDriverPanel();
      updateDogPanel();
    }
  }

  renderScene();
  requestAnimationFrame(frame);
}

async function init(): Promise<void> {
  resize();
  try {
    const map = await loadMapPackage(BASE_URL);
    loaded = map;
    renderer = new MapRenderer(map);
    mapNameEl.textContent = map.meta.name;
    mapSourceEl.textContent = `${map.meta.source} · ${map.meta.attribution}`;
    buildLegend(map.meta);
    const saved = loadGameFromStorage();
    if (!saved || !applySavedGame(map, saved)) {
      mooseWorld = createMooseWorld(map);
      passLine = createPassLine();
      driverPlan = null;
      driverDraft = { start: null, end: null };
      drawingDriverRoute = false;
      relocatingDriverRoute = false;
      movingPassId = null;
      encounter = null;
      reportState = createReportState();
      dog = null;
      encounterSuppressUntil = 0;
      encounterSuppressMooseId = null;
      encounterEl.hidden = true;
      daySummaryShown = false;
      summaryEl.hidden = true;
      huntStats.shotsFired = 0;
      huntStats.cleanKills = 0;
      huntStats.wounded = 0;
      huntStats.missed = 0;
      huntStats.harvested = 0;
      huntStats.orphanedCalves = 0;
      setSimSpeed(60);
      updateSaveStatus('Automaattitallennus käytössä');
    } else if (encounter) {
      updateEncounterUI();
      if (mooseWorld && passLine) {
        const metrics = getEncounterMetrics(mooseWorld, passLine, driverPlan, encounter);
        if (metrics) {
          focusEncounterCamera(metrics.shooter.pos, metrics.target.pos);
        }
      }
    } else if (saved.summaryOpen) {
      showDaySummary(true);
    }
    fitWhenReady();
    updateClock();
    updateMoosePanel();
    updatePassPanel();
    updateDriverPanel();
    updateRadioLog();
    updateDogPanel();
    updateDebugHandle();
    loadingEl.hidden = true;
    requestAnimationFrame(frame);
  } catch (error) {
    showError(error);
  }
}

controlsEl.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const speedButton = target.closest('button[data-speed]');
  if (speedButton) {
    const speed = Number(speedButton.getAttribute('data-speed') ?? '0');
    setSimSpeed(speed);
    return;
  }

  const button = target.closest('button');
  if (!button || !renderer) {
    return;
  }
  switch (button.dataset.action) {
    case 'fit':
      fitView();
      break;
    case 'zoom-in':
      zoomCenter(1.3);
      break;
    case 'zoom-out':
      zoomCenter(1 / 1.3);
      break;
    case 'grid':
      setToggle('grid', !showGrid);
      break;
    case 'labels':
      setToggle('labels', !showLabels);
      break;
    case 'moose':
      setToggle('moose', !showMoose);
      break;
    case 'tracks':
      setToggle('tracks', !showTracks);
      break;
    case 'reset-day':
      resetDay();
      break;
    case 'center-moose':
      centerOnMoose();
      break;
    case 'end-day':
      endDayNow();
      break;
  }
});

moosePanelEl.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  if (target.closest('button[data-action="center-moose"]')) {
    centerOnMoose();
  }
});

passPanelEl.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element) || !passLine || !loaded) {
    return;
  }
  const actionEl = target.closest<HTMLElement>('[data-pass-action]');
  if (!actionEl) {
    return;
  }
  const action = actionEl.getAttribute('data-pass-action');
  if (!action) {
    return;
  }

  if (action === 'place') {
    setPlacingPass(!placingPass);
    return;
  }
  if (action === 'move') {
    const moveId = actionEl.getAttribute('data-id');
    if (moveId) {
      setMovingPass(movingPassId === moveId ? null : moveId);
    }
    return;
  }
  if (action === 'select') {
    const id = actionEl.getAttribute('data-id');
    if (id) {
      if (movingPassId && movingPassId !== id) {
        setMovingPass(null);
      }
      selectShooter(passLine, id);
      updatePassPanel();
      markDirty();
      renderScene();
    }
    return;
  }

  const id = actionEl.getAttribute('data-id');
  if (!id) {
    return;
  }
  const shooter = passLine.shooters.find((item) => item.id === id);
  switch (action) {
    case 'rotate-left':
      rotateShooter(passLine, id, -ROTATION_STEP_RAD);
      break;
    case 'rotate-right':
      rotateShooter(passLine, id, ROTATION_STEP_RAD);
      break;
    case 'narrower':
      resizeShooter(passLine, id, -ROTATION_STEP_RAD);
      break;
    case 'wider':
      resizeShooter(passLine, id, ROTATION_STEP_RAD);
      break;
    case 'stop-move':
      stopShooterWalk(loaded, passLine, id);
      showPassFeedback(`${shooter ? shooter.name : 'Passimies'} pysähtyi.`, 'info');
      break;
    case 'remove':
      if (shooter) {
        if (movingPassId === id) {
          movingPassId = null;
        }
        removeShooter(loaded, passLine, id);
        showPassFeedback(`${shooter.name} poistettu.`, 'info');
      }
      break;
    default:
      return;
  }
  evaluateSafety(loaded, passLine);
  updatePassPanel();
  markDirty();
  renderScene();
});

passPanelEl.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') {
    return;
  }
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.closest('button') || !passLine) {
    return;
  }
  const row = target.closest<HTMLElement>('[data-pass-action="select"]');
  if (!row) {
    return;
  }
  event.preventDefault();
  const id = row.getAttribute('data-id');
  if (id) {
    selectShooter(passLine, id);
    updatePassPanel();
    markDirty();
    renderScene();
  }
});

driverPanelEl.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const button = target.closest('button');
  if (!button) {
    return;
  }
  const action = button.getAttribute('data-driver-action');
  if (!action) {
    return;
  }

  if (action === 'draw') {
    setDriverDrawing(!drawingDriverRoute);
    return;
  }
  if (action === 'move') {
    setDriverRelocating(!relocatingDriverRoute);
    return;
  }
  if (action === 'toggle') {
    if (!driverPlan || driverPlan.finished || relocatingDriverRoute) {
      return;
    }
    const nextActive = !driverPlan.active;
    setDriverPlanActive(driverPlan, nextActive);
    updateDriverPanel();
    showDriverFeedback(nextActive ? 'Ajo alkoi.' : 'Ajo pysäytetty.', 'info');
    markDirty();
    renderScene();
    return;
  }
  if (action === 'clear') {
    driverPlan = null;
    drawingDriverRoute = false;
    relocatingDriverRoute = false;
    driverDraft = { start: null, end: null };
    canvas.classList.remove('drawing-route');
    updateDriverPanel();
    updateDebugHandle();
    showDriverFeedback('Reitti tyhjennetty.', 'info');
    markDirty();
    renderScene();
  }
});

driverSpacingEl.addEventListener('input', () => {
  driverSpacingM = Number(driverSpacingEl.value) || DEFAULT_DRIVER_SPACING_M;
  driverSpacingValueEl.textContent = `${Math.round(driverSpacingM)} m`;
});

driverSpacingEl.addEventListener('change', () => {
  const value = Math.max(
    MIN_DRIVER_SPACING_M,
    Math.min(MAX_DRIVER_SPACING_M, Number(driverSpacingEl.value) || DEFAULT_DRIVER_SPACING_M)
  );
  driverSpacingM = value;
  if (!loaded || !driverPlan || driverPlan.active) {
    updateDriverPanel();
    markDirty();
    return;
  }
  const result = rebuildDriverPlan(loaded, driverPlan, value);
  if (!result.ok) {
    driverSpacingM = driverPlan.spacingM;
    showDriverFeedback(result.reason);
    updateDriverPanel();
    return;
  }
  driverSpacingM = driverPlan.spacingM;
  updateDriverPanel();
  updateDebugHandle();
  markDirty();
  renderScene();
});

dogReleaseEl.addEventListener('click', () => {
  const line = passLine;
  if (!line || line.shooters.length === 0) {
    return;
  }
  if (!dog) {
    const handler =
      line.shooters.find((item) => item.id === line.selectedId) ??
      line.shooters[0];
    dog = createDogState(handler.pos, handler.id);
    updateDebugHandle();
  }
  if (dog.state !== 'IDLE') {
    return;
  }
  const event = releaseDog(dog, line, line.selectedId);
  if (event) {
    pushDogEvent(event);
  }
  updateDogPanel();
  markDirty();
  renderScene();
});

dogRecallEl.addEventListener('click', () => {
  if (!dog || !mooseWorld) {
    return;
  }
  const event = recallDog(mooseWorld, dog);
  if (event) {
    pushDogEvent(event);
  }
  updateDogPanel();
  updateMoosePanel();
  markDirty();
  renderScene();
});

encounterEl.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const button = target.closest('button');
  if (!button) {
    return;
  }
  const action = button.getAttribute('data-encounter-action');
  switch (action) {
    case 'observe':
      observeEncounter();
      break;
    case 'shoot':
      shootEncounter();
      break;
    case 'pass':
      passEncounter();
      break;
    case 'continue':
      closeEncounter();
      break;
  }
});

summaryEl.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const button = target.closest('button');
  if (!button) {
    return;
  }
  const action = button.getAttribute('data-summary-action');
  if (action === 'new-day') {
    summaryEl.hidden = true;
    resetDay();
  } else if (action === 'close') {
    closeDaySummary();
  }
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) {
    return;
  }
  dragging = true;
  dragMoved = false;
  dragStartX = event.clientX;
  dragStartY = event.clientY;
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  canvas.classList.add('dragging');
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Synteettiset pointer-tapahtumat eivät tue capturea; itse veto toimii silti.
  }
});

canvas.addEventListener('pointermove', (event) => {
  if (dragging && renderer) {
    if (Math.hypot(event.clientX - dragStartX, event.clientY - dragStartY) > 5) {
      dragMoved = true;
    }
    const dx = event.clientX - lastPointerX;
    const dy = event.clientY - lastPointerY;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    renderer.panBy(dx, dy, viewW, viewH);
    updateZoomLabel();
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const sx = event.clientX - rect.left;
  const sy = event.clientY - rect.top;
  updateHover(sx, sy);
  if (drawingDriverRoute && renderer && driverDraft.start) {
    const world = renderer.screenToWorld(sx, sy, viewW, viewH);
    driverDraft.end = [world[0], world[1]];
    renderScene();
  }
});

function endDrag(event: PointerEvent): void {
  const wasClick = event.type === 'pointerup' && !dragMoved && event.button === 0;
  dragging = false;
  canvas.classList.remove('dragging');
  try {
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  } catch {
    // Sivuuta capture-virheet.
  }
  if (wasClick) {
    handleMapClick(event);
  }
}

canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('pointerleave', () => {
  if (!dragging) {
    clearHover();
  }
});

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    if (!renderer) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const screenX = event.clientX - rect.left;
    const screenY = event.clientY - rect.top;
    const factor = Math.exp(-event.deltaY * 0.0015);
    renderer.zoomAt(screenX, screenY, viewW, viewH, factor);
    updateZoomLabel();
    updateHover(screenX, screenY);
  },
  { passive: false }
);

window.addEventListener('resize', () => {
  resize();
  if (renderer) {
    if (!fittedOnce) {
      fitWhenReady();
    } else {
      renderer.panBy(0, 0, viewW, viewH);
      updateZoomLabel();
    }
  }
});

window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
    return;
  }
  switch (event.key) {
    case '0':
      fitView();
      break;
    case '+':
    case '=':
      zoomCenter(1.3);
      break;
    case '-':
      zoomCenter(1 / 1.3);
      break;
    case 'g':
    case 'G':
      setToggle('grid', !showGrid);
      break;
    case 'l':
    case 'L':
      setToggle('labels', !showLabels);
      break;
    case 'Escape':
      if (movingPassId) {
        setMovingPass(null);
      } else if (placingPass) {
        setPlacingPass(false);
      } else if (drawingDriverRoute) {
        setDriverDrawing(false);
      } else if (relocatingDriverRoute) {
        setDriverRelocating(false);
      }
      break;
  }
});

window.addEventListener('pagehide', () => {
  flushSave();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushSave();
  }
});

void init();
