import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  BarChart3,
  Camera,
  Check,
  ChevronDown,
  MapPin,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Waves,
  Zap,
} from 'lucide-react';
import type { DetectedRun, PumpfoilSession, SpeedUnit, TrackPoint } from '../types';
import {
  CAMERA_ZOOM_FACTOR,
  TELEMETRY_METRIC_KEYS,
  UI_TEXT,
  type CameraZoom,
  type Lang,
  type TelemetryMetricKey,
  type TelemetryMetricsConfig,
  type TrailColorMode,
} from '../i18n';
import {
  convertSpeed,
  formatDistance,
  formatDurationCompact,
  formatDurationHms,
  speedUnitLabel,
} from '../utils/metrics';
import { drawTrail2DCanvas, type Trail2DViewState } from '../utils/trail2dRenderer';

export type MapFallbackReason = 'quota' | 'auth' | 'load' | 'webgl';

interface Replay3DStageProps {
  session: PumpfoilSession;
  selectedRunIndex: number | null;
  onSelectRun: (runIndex: number | null) => void;
  unit: SpeedUnit;
  lang: Lang;
  cameraZoom: CameraZoom;
  showTelemetry: boolean;
  telemetryMetrics: TelemetryMetricsConfig;
  trailColorMode: TrailColorMode;
  onSelectTrailColorMode: (mode: TrailColorMode) => void;
  cleanFullscreen: boolean;
  onExitFullscreen: () => void;
  holdPlayback?: boolean;
  maps3dLib: unknown | null;
  mapsFallbackReason: MapFallbackReason | null;
  onMapsFallback: (reason: MapFallbackReason) => void;
  forced2D?: boolean;
  riderName: string;
  boardOutlineColor: string;
  boardCenterColor: string;
}

type CameraMode = 'chase' | 'side' | 'overview' | 'orbit' | 'fixed';

interface FixedCameraEye {
  lat: number;
  lng: number;
  altitude: number;
}

interface InterpolatedSample {
  elapsedSec: number;
  lat: number;
  lng: number;
  distM: number;
  speedMs: number;
  accelMs2: number;
  cadenceSpm: number;
  powerW: number;
  hrBpm: number;
  headingDeg: number;
  pointIdx: number;
}

interface PumpRipple {
  lat: number;
  lng: number;
  bornAtMs: number;
  powerW: number;
}

interface Maps3DLib {
  Map3DElement: new (opts?: Record<string, unknown>) => HTMLElement & {
    center: { lat: number; lng: number; altitude: number };
    cameraPosition?: { lat: number; lng: number; altitude?: number };
    range: number;
    tilt: number;
    heading: number;
    roll?: number;
    mode: string;
    internalUsageAttributionIds?: string[];
  };
  Polyline3DElement: new (opts?: Record<string, unknown>) => HTMLElement & {
    path: Array<{ lat: number; lng: number; altitude: number }>;
    strokeColor: string;
    strokeWidth: number;
    outerColor?: string;
    outerWidth?: number;
    altitudeMode: string;
    extruded: boolean;
    drawsOccludedSegments?: boolean;
  };
  Polygon3DElement: new (opts?: Record<string, unknown>) => HTMLElement & {
    path: Array<{ lat: number; lng: number; altitude: number }>;
    strokeColor: string;
    strokeWidth: number;
    fillColor: string;
    altitudeMode: string;
    extruded: boolean;
    drawsOccludedSegments?: boolean;
  };
  Marker3DElement: new (opts?: Record<string, unknown>) => HTMLElement & {
    position: { lat: number; lng: number; altitude: number };
    altitudeMode: string;
    extruded?: boolean;
    label?: string;
  };
}

function readLatLngAlt(val: unknown): FixedCameraEye | null {
  if (!val || typeof val !== 'object') return null;
  const v = val as Record<string, unknown>;
  const lat = typeof v.lat === 'function' ? (v.lat as () => number)() : Number(v.lat);
  const lng = typeof v.lng === 'function' ? (v.lng as () => number)() : Number(v.lng);
  const altRaw =
    typeof v.altitude === 'function' ? (v.altitude as () => number)() : Number(v.altitude ?? 0);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, altitude: Number.isFinite(altRaw) ? altRaw : 0 };
}

function wgs84MetersPerDeg(latDeg: number): { mPerDegLat: number; mPerDegLng: number } {
  const latRad = (latDeg * Math.PI) / 180;
  const mPerDegLat =
    111132.92 - 559.82 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad);
  const mPerDegLng = Math.max(
    15000,
    111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad),
  );
  return { mPerDegLat, mPerDegLng };
}

type FixedHeightPreset = 'low' | 'mid' | 'high';
const FIXED_HEIGHT_ORDER: FixedHeightPreset[] = ['low', 'mid', 'high'];
const FIXED_EYE_HEIGHT_M = 4.0;
const FIXED_EYE_HEIGHT_PRESET_M: Record<FixedHeightPreset, number> = {
  low: FIXED_EYE_HEIGHT_M,
  mid: 12.0,
  high: 28.0,
};
const FIXED_TARGET_HEIGHT_M = 2.0;

function readCameraEyeFromMap(
  mapEl: InstanceType<Maps3DLib['Map3DElement']>,
  baseEle: number,
): FixedCameraEye | null {
  const c = readLatLngAlt(mapEl.center);
  const range = Number(mapEl.range);
  const tilt = Number(mapEl.tilt);
  const heading = Number(mapEl.heading);
  if (!c || !Number.isFinite(range) || !Number.isFinite(tilt) || !Number.isFinite(heading)) {
    return null;
  }
  const tiltRad = (tilt * Math.PI) / 180;
  const headRad = (heading * Math.PI) / 180;
  const dHoriz = range * Math.sin(tiltRad);
  const { mPerDegLat, mPerDegLng } = wgs84MetersPerDeg(c.lat);
  return {
    lat: c.lat - (dHoriz * Math.cos(headRad)) / mPerDegLat,
    lng: c.lng - (dHoriz * Math.sin(headRad)) / mPerDegLng,
    altitude: baseEle + FIXED_EYE_HEIGHT_M,
  };
}

function computeFixedAimFromEye(
  eye: FixedCameraEye,
  targetLat: number,
  targetLng: number,
  targetAlt: number,
  fallbackHeading: number,
): { heading: number; tilt: number; range: number } {
  const { mPerDegLat, mPerDegLng } = wgs84MetersPerDeg(eye.lat);
  const dNorth = (targetLat - eye.lat) * mPerDegLat;
  const dEast = (targetLng - eye.lng) * mPerDegLng;
  const dHoriz = Math.hypot(dNorth, dEast);
  const dDown = Math.max(0.2, eye.altitude - targetAlt);
  const heading =
    dHoriz >= 0.25 ? ((Math.atan2(dEast, dNorth) * 180) / Math.PI + 360) % 360 : fallbackHeading;
  const tilt = Math.max(2, Math.min(89.5, (Math.atan2(dHoriz, dDown) * 180) / Math.PI));
  const range = Math.max(6, Math.hypot(dHoriz, dDown));
  return { heading, tilt, range };
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLam = toRad(lng2 - lng1);
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function lerpAngleDeg(current: number, target: number, alpha: number): number {
  const diff = ((target - current + 540) % 360) - 180;
  return (current + diff * alpha + 360) % 360;
}

function dampFactor(rate: number, dtSec: number): number {
  return 1 - Math.exp(-rate * dtSec);
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function smoothTrackCoords(
  pts: TrackPoint[],
  passes = 2,
): Array<{ lat: number; lng: number }> {
  const n = pts.length;
  let coords = pts.map((p) => ({ lat: p.lat, lng: p.lng }));
  if (n < 3) return coords;

  for (let pass = 0; pass < passes; pass++) {
    const next = coords.map((c) => ({ ...c }));
    for (let i = 1; i < n - 1; i++) {
      // Preserve sharp edges around large recording gaps (>4s)
      if (pts[i].t - pts[i - 1].t > 4 || pts[i + 1].t - pts[i].t > 4) continue;
      next[i] = {
        lat: coords[i - 1].lat * 0.22 + coords[i].lat * 0.56 + coords[i + 1].lat * 0.22,
        lng: coords[i - 1].lng * 0.22 + coords[i].lng * 0.56 + coords[i + 1].lng * 0.22,
      };
    }
    coords = next;
  }
  return coords;
}

function localToWorld(
  originLat: number,
  originLng: number,
  baseAlt: number,
  headingDeg: number,
  pitchRad: number,
  fwd: number,
  right: number,
  up: number,
): { lat: number; lng: number; altitude: number } {
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const fwdP = fwd * cp - up * sp;
  const upP = fwd * sp + up * cp;

  const theta = (headingDeg * Math.PI) / 180;
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  const northM = fwdP * ct - right * st;
  const eastM = fwdP * st + right * ct;

  const cosLat = Math.max(0.15, Math.cos((originLat * Math.PI) / 180));
  return {
    lat: originLat + northM / 111320,
    lng: originLng + eastM / (111320 * cosLat),
    altitude: baseAlt + upP,
  };
}

function makeCircleRing(
  lat: number,
  lng: number,
  radiusMeters: number,
  altitude: number,
  steps = 22,
): Array<{ lat: number; lng: number; altitude: number }> {
  const dLat = radiusMeters / 111320;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const dLng = radiusMeters / (111320 * cosLat);
  const ring: Array<{ lat: number; lng: number; altitude: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    ring.push({
      lat: lat + Math.sin(theta) * dLat,
      lng: lng + Math.cos(theta) * dLng,
      altitude,
    });
  }
  return ring;
}

function alphaHex(hex6: string, alpha01: number): string {
  const clamped = Math.max(0, Math.min(1, alpha01));
  const byte = Math.round(clamped * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex6}${byte}`;
}

// 5 anchor stops (blue → cyan → green → yellow → red) with 3 intermediate shades each (17 colors total)
const THERMO_COLORS = [
  '#3b82f6', '#2e8fee', '#219ce5', '#13a9dd',
  '#06b6d4', '#0dbab7', '#14be99', '#1bc17c',
  '#22c55e', '#58c74c', '#8ec93a', '#c4ca27',
  '#facc15', '#f7aa21', '#f5882d', '#f26638',
  '#ef4444',
] as const;
const THERMO_MAX_TIER = THERMO_COLORS.length - 1;
const INITIAL_TRAIL_POOL_SIZE = 32;
const MAX_TRAIL_SEGMENTS = 96;

function valueToThermoTier(tNorm: number): number {
  const clamped = Math.max(0, Math.min(1, tNorm));
  return Math.min(THERMO_MAX_TIER, Math.round(clamped * THERMO_MAX_TIER));
}

function sortedPercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function polarToSvgPoint(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeSvgArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
  const start = polarToSvgPoint(cx, cy, r, startDeg);
  const end = polarToSvgPoint(cx, cy, r, endDeg);
  const largeArcFlag = endDeg - startDeg <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const TACH_START_DEG = 145;
const TACH_SWEEP_DEG = 250;
const TACH_RADIUS = 40;
const TACH_ARC_PATH = describeSvgArc(50, 50, TACH_RADIUS, TACH_START_DEG, TACH_START_DEG + TACH_SWEEP_DEG);
const TACH_ARC_LEN = (2 * Math.PI * TACH_RADIUS * TACH_SWEEP_DEG) / 360;
const TACH_TICKS = Array.from({ length: 11 }, (_, k) => {
  const angle = TACH_START_DEG + k * (TACH_SWEEP_DEG / 10);
  const isMajor = k % 2 === 0;
  const inner = polarToSvgPoint(50, 50, isMajor ? 31.2 : 33.0, angle);
  const outer = polarToSvgPoint(50, 50, 35.3, angle);
  return { k, isMajor, isRedline: k >= 8, x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y };
});

function pumpColorHex(powerW: number): string {
  if (powerW >= 340) return '#fb923c';
  if (powerW >= 220) return '#10b981';
  return '#22d3ee';
}

function estimatePumpCadenceSpm(speedMs: number, accelMs2: number): number {
  if (speedMs < 2.0 && !(speedMs >= 1.6 && accelMs2 > 0.25)) return 0;
  // Sustained low-to-mid flight speeds require brisker pumping; acceleration adds stroke tempo
  const speedTerm = Math.max(82, Math.min(102, 104 - (speedMs - 2.0) * 4.5));
  const accelBoost = Math.max(-6, Math.min(14, accelMs2 * 10));
  return Math.round(Math.max(76, Math.min(118, speedTerm + accelBoost)));
}

function estimateVisualPowerW(speedMs: number, accelMs2: number): number {
  if (accelMs2 >= 0.35 || speedMs >= 4.6) return 360;
  if (speedMs >= 3.0 || accelMs2 >= 0.1) return 265;
  return 185;
}

function hasWebGL2Support(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

const BOARD_DECK_LOCAL: Array<[number, number]> = [
  [2.5, 0.0],
  [2.05, 0.52],
  [1.1, 0.82],
  [-0.5, 0.82],
  [-1.65, 0.65],
  [-2.05, 0.42],
  [-2.05, -0.42],
  [-1.65, -0.65],
  [-0.5, -0.82],
  [1.1, -0.82],
  [2.05, -0.52],
  [2.5, 0.0],
];

const FRONT_WING_LOCAL: Array<[number, number]> = [
  [0.95, 0.0],
  [0.82, 1.3],
  [0.52, 2.55],
  [0.28, 2.95],
  [0.05, 2.55],
  [0.12, 1.2],
  [0.1, 0.0],
  [0.12, -1.2],
  [0.05, -2.55],
  [0.28, -2.95],
  [0.52, -2.55],
  [0.82, -1.3],
  [0.95, 0.0],
];

const FRONT_WING_SPAR_LOCAL: Array<[number, number]> = [
  [0.22, -2.65],
  [0.46, -1.25],
  [0.54, 0.0],
  [0.46, 1.25],
  [0.22, 2.65],
];

const STABILIZER_LOCAL: Array<[number, number]> = [
  [-1.6, 0.0],
  [-1.72, 0.95],
  [-1.96, 1.05],
  [-2.02, 0.0],
  [-1.96, -1.05],
  [-1.72, -0.95],
  [-1.6, 0.0],
];

export const Replay3DStage: React.FC<Replay3DStageProps> = ({
  session,
  selectedRunIndex,
  onSelectRun,
  unit,
  lang,
  cameraZoom,
  showTelemetry,
  telemetryMetrics,
  trailColorMode,
  onSelectTrailColorMode,
  cleanFullscreen,
  onExitFullscreen,
  holdPlayback = false,
  maps3dLib: maps3dLibProp,
  mapsFallbackReason,
  onMapsFallback,
  forced2D = false,
  riderName,
  boardOutlineColor,
  boardCenterColor,
}) => {
  const t = UI_TEXT[lang];
  const cameraLabels: Record<CameraMode, string> = {
    chase: t.camChase,
    side: t.camSide,
    overview: t.camOverview,
    orbit: t.camOrbit,
    fixed: t.camFixed,
  };
  const cameraDescs: Record<CameraMode, string> = {
    chase: t.camChaseDesc,
    side: t.camSideDesc,
    overview: t.camOverviewDesc,
    orbit: t.camOrbitDesc,
    fixed: t.camFixedDesc,
  };

  const maps3dLib = maps3dLibProp as Maps3DLib | null;
  const is2DFallback = mapsFallbackReason !== null || forced2D;
  const is2DFallbackRef = useRef(is2DFallback);
  is2DFallbackRef.current = is2DFallback;
  const riderNameRef = useRef(riderName);
  riderNameRef.current = riderName;
  const riderColorsRef = useRef({ outline: boardOutlineColor, center: boardCenterColor });
  riderColorsRef.current = { outline: boardOutlineColor, center: boardCenterColor };

  const containerRef = useRef<HTMLDivElement>(null);
  const canvas2dRef = useRef<HTMLCanvasElement>(null);
  const canvas2dViewRef = useRef<Trail2DViewState>({ panEastM: 0, panNorthM: 0, zoomScale: 1 });
  const canvas2dDragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const mapElRef = useRef<InstanceType<Maps3DLib['Map3DElement']> | null>(null);
  const fullPathElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const trailPoolRef = useRef<Array<InstanceType<Maps3DLib['Polyline3DElement']>>>([]);
  const boardDeckElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const noseStripeElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const frontWingElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const frontWingSparElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const stabilizerElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const fuselageElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const mastElRef = useRef<InstanceType<Maps3DLib['Polyline3DElement']> | null>(null);
  const startMarkerElRef = useRef<InstanceType<Maps3DLib['Marker3DElement']> | null>(null);
  const goalMarkerElRef = useRef<InstanceType<Maps3DLib['Marker3DElement']> | null>(null);
  const ripplePoolRef = useRef<Array<InstanceType<Maps3DLib['Polygon3DElement']>>>([]);
  const topHudOverlayRef = useRef<HTMLDivElement>(null);
  const telemetryOverlayRef = useRef<HTMLDivElement>(null);
  const chartPlotRef = useRef<HTMLDivElement>(null);
  const chartScrubPointerIdRef = useRef<number | null>(null);

  const [webglError, setWebglError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [hasFinished, setHasFinished] = useState(false);
  const [overlayMode, setOverlayMode] = useState<'telemetry' | 'stats'>('telemetry');
  useEffect(() => {
    setOverlayMode(hasFinished ? 'stats' : 'telemetry');
    forceRenderFrameRef.current = true;
  }, [hasFinished]);
  const [isChartScrubbing, setIsChartScrubbing] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [fixedHeightPreset, setFixedHeightPreset] = useState<FixedHeightPreset>('low');
  const fixedHeightPresetRef = useRef<FixedHeightPreset>('low');
  const [isPlaying, setIsPlaying] = useState(true);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [openMenu, setOpenMenu] = useState<'run' | 'camera' | 'speed' | null>(null);
  const [showAttempts, setShowAttempts] = useState(false);

  useEffect(() => {
    if (cleanFullscreen) {
      setOpenMenu((prev) => (prev === 'speed' ? prev : null));
    }
  }, [cleanFullscreen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openMenu) {
        setOpenMenu(null);
      } else if (cleanFullscreen) {
        onExitFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openMenu, cleanFullscreen, onExitFullscreen]);

  const flightRuns = useMemo(() => session.runs.filter((r) => r.isFlight), [session.runs]);
  const hasShortAttempts = flightRuns.length > 0 && session.runs.length > flightRuns.length;

  const selectableRuns = useMemo(() => {
    if (showAttempts || flightRuns.length === 0) return session.runs;
    return flightRuns;
  }, [session.runs, flightRuns, showAttempts]);

  const defaultRun = useMemo<DetectedRun | null>(() => {
    if (selectableRuns.length === 0) return null;
    return selectableRuns.reduce(
      (best, r) => (r.durationSec > best.durationSec ? r : best),
      selectableRuns[0],
    );
  }, [selectableRuns]);

  const activeRunIndex = selectedRunIndex ?? defaultRun?.index ?? null;
  const activeRun = useMemo(
    () => session.runs.find((r) => r.index === activeRunIndex) ?? defaultRun,
    [session.runs, activeRunIndex, defaultRun],
  );
  const activeRunPosition = useMemo(() => {
    if (!activeRun) return 1;
    const idx = selectableRuns.findIndex((r) => r.index === activeRun.index);
    return idx >= 0 ? idx + 1 : activeRun.index;
  }, [selectableRuns, activeRun]);

  const runPoints = useMemo<TrackPoint[]>(() => {
    if (activeRun) {
      const filtered = session.track.filter((p) => p.r === activeRun.index);
      if (filtered.length >= 2) return filtered;
    }
    return session.track;
  }, [session.track, activeRun]);

  const finalStats = useMemo(() => {
    const pts = runPoints;
    if (pts.length < 2) return null;
    const cads = pts.map((p) => p.c).filter((c) => c > 0);
    let longestGlideM = 0;
    let startD: number | null = null;
    let lastD = 0;
    for (const p of pts) {
      if (p.c <= 0) {
        if (startD === null) startD = p.d;
        lastD = p.d;
      } else {
        if (startD !== null) longestGlideM = Math.max(longestGlideM, lastD - startD);
        startD = null;
      }
    }
    if (startD !== null) longestGlideM = Math.max(longestGlideM, lastD - startD);
    const durationSec = pts[pts.length - 1].t - pts[0].t;
    const distanceM = pts[pts.length - 1].d - pts[0].d;
    let maxSpeedMs = 0;
    let minSpeedMs = Infinity;
    let minGlide = Infinity;
    for (const p of pts) {
      if (p.s > maxSpeedMs) maxSpeedMs = p.s;
      if (p.s >= 1 && p.s < minSpeedMs) minSpeedMs = p.s;
      if (p.c > 0 && p.s >= 1) minGlide = Math.min(minGlide, (p.s * 60) / p.c);
    }
    return {
      durationSec,
      distanceM: activeRun?.distanceM ?? distanceM,
      minSpeedMs: Number.isFinite(minSpeedMs) ? minSpeedMs : 0,
      minGlide: Number.isFinite(minGlide) ? minGlide : 0,
      avgSpeedMs: activeRun?.avgSpeedMs ?? (durationSec > 0 ? distanceM / durationSec : 0),
      maxSpeedMs: activeRun?.maxSpeedMs ?? maxSpeedMs,
      avgGlide: activeRun?.glideMetersPerPump ?? 0,
      longestGlideM,
      minCad: cads.length ? Math.min(...cads) : 0,
      avgCad: activeRun?.avgCadenceSpm ?? (cads.length ? cads.reduce((a, b) => a + b, 0) / cads.length : 0),
      maxCad: cads.length ? Math.max(...cads) : 0,
    };
  }, [runPoints, activeRun]);

  const runDurationSec = useMemo(() => {
    if (runPoints.length < 2) return 1;
    const rawDuration = runPoints[runPoints.length - 1].t - runPoints[0].t;
    return Math.max(0.5, activeRun ? rawDuration - 0.5 : rawDuration);
  }, [runPoints, activeRun]);

  const smoothedCoords = useMemo(() => smoothTrackCoords(runPoints, 2), [runPoints]);

  const runBounds = useMemo(() => {
    if (smoothedCoords.length === 0) {
      return {
        centerLat: session.summary.centerLat || 35.3015,
        centerLng: session.summary.centerLng || 139.5528,
        cosLat: 0.816,
        spanNorthM: 60,
        spanEastM: 60,
        maxRadiusM: 42,
      };
    }
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of smoothedCoords) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    const centerLat = (minLat + maxLat) / 2;
    const centerLng = (minLng + maxLng) / 2;
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const spanNorthM = Math.max(20, (maxLat - minLat) * 111320);
    const spanEastM = Math.max(20, (maxLng - minLng) * 111320 * cosLat);
    let maxRadiusM = 20;
    for (const p of smoothedCoords) {
      const dn = (p.lat - centerLat) * 111320;
      const de = (p.lng - centerLng) * 111320 * cosLat;
      const r = Math.hypot(dn, de);
      if (r > maxRadiusM) maxRadiusM = r;
    }
    return { centerLat, centerLng, cosLat, spanNorthM, spanEastM, maxRadiusM };
  }, [smoothedCoords, session.summary.centerLat, session.summary.centerLng]);

  const baseElevationM = useMemo(() => {
    const valid = runPoints
      .map((p) => p.e)
      .filter((e) => Number.isFinite(e) && e !== 0)
      .sort((a, b) => a - b);
    if (valid.length === 0) return 0;
    const median = valid[Math.floor(valid.length / 2)];
    return median > 8 ? Math.min(4500, Math.round(median)) : 0;
  }, [runPoints]);

  const hasMeasuredCadence = useMemo(
    () => runPoints.some((p) => p.c >= 30),
    [runPoints],
  );

  const hasMeasuredPower = useMemo(
    () => runPoints.some((p) => p.p > 0),
    [runPoints],
  );

  const cumulativePumps = useMemo(() => {
    const cum: number[] = new Array(runPoints.length).fill(0);
    let total = 0;
    for (let i = 1; i < runPoints.length; i++) {
      const dt = Math.max(0, runPoints[i].t - runPoints[i - 1].t);
      if (hasMeasuredCadence) {
        const cad = runPoints[i].c;
        if (cad >= 30 && runPoints[i].s >= 1.2) {
          total += (cad / 60) * dt;
        }
      } else {
        const prev = runPoints[Math.max(0, i - 1)];
        const next = runPoints[Math.min(runPoints.length - 1, i + 1)];
        const accel = (next.s - prev.s) / Math.max(0.5, next.t - prev.t);
        const estCad = estimatePumpCadenceSpm(runPoints[i].s, accel);
        if (estCad >= 30) {
          total += (estCad / 60) * dt;
        }
      }
      cum[i] = total;
    }
    return cum;
  }, [runPoints, hasMeasuredCadence]);

  const totalEstimatedPumps = useMemo(
    () => Math.max(1, Math.round(cumulativePumps[cumulativePumps.length - 1] ?? 0)),
    [cumulativePumps],
  );

  const sampleCumulativePumpsAt = useCallback(
    (relSec: number): number => {
      const n = runPoints.length;
      if (n < 2 || cumulativePumps.length !== n) return 0;
      const firstT = runPoints[0].t;
      const targetT = firstT + Math.max(0, Math.min(runDurationSec, relSec));
      if (targetT <= firstT) return cumulativePumps[0] ?? 0;
      if (targetT >= runPoints[n - 1].t) return cumulativePumps[n - 1] ?? 0;
      let lo = 0;
      let hi = n - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (runPoints[mid].t <= targetT) lo = mid;
        else hi = mid;
      }
      const p0 = runPoints[lo];
      const p1 = runPoints[hi];
      const span = Math.max(0.001, p1.t - p0.t);
      const frac = Math.max(0, Math.min(1, (targetT - p0.t) / span));
      return cumulativePumps[lo] + (cumulativePumps[hi] - cumulativePumps[lo]) * frac;
    },
    [runPoints, cumulativePumps, runDurationSec],
  );

  const headingInfo = useMemo(() => {
    const n = smoothedCoords.length;
    if (n === 0) {
      return {
        pointHeadings: [] as number[],
        isLowSpeedFlags: [] as boolean[],
        lastValidFlightIdx: 0,
      };
    }
    const HOLD_REPORTED_SPEED_MS = 2.0;
    const HOLD_GPS_SPEED_MS = 1.4;

    // Precompute actual coordinate speed between consecutive smoothed points
    const stepGpsSpeed = new Array<number>(n).fill(0);
    for (let i = 1; i < n; i++) {
      const a = smoothedCoords[i - 1];
      const b = smoothedCoords[i];
      const dt = Math.max(0.1, (runPoints[i]?.t ?? 0) - (runPoints[i - 1]?.t ?? 0));
      const dLatM = (b.lat - a.lat) * 111320;
      const dLngM = (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
      stepGpsSpeed[i] = Math.hypot(dLatM, dLngM) / dt;
    }
    if (n > 1) stepGpsSpeed[0] = stepGpsSpeed[1];

    // Walk backward from the end to find the start of the final stopped/touchdown tail
    // (where either GPS displacement speed stops or reported GPX speed drops below threshold).
    let lastValidFlightIdx = n - 1;
    while (
      lastValidFlightIdx > 0 &&
      (stepGpsSpeed[lastValidFlightIdx] < HOLD_GPS_SPEED_MS ||
        (runPoints[lastValidFlightIdx]?.s ?? 0) < HOLD_REPORTED_SPEED_MS)
    ) {
      lastValidFlightIdx--;
    }

    const isLowSpeedFlags = new Array<boolean>(n);
    for (let i = 0; i < n; i++) {
      isLowSpeedFlags[i] =
        i > lastValidFlightIdx ||
        (stepGpsSpeed[i] < 0.35 && (runPoints[i]?.s ?? 0) < 0.8);
    }

    const pointHeadings: number[] = [];
    for (let i = 0; i < n; i++) {
      if (i > 0 && isLowSpeedFlags[i]) {
        pointHeadings.push(pointHeadings[i - 1]);
        continue;
      }
      // Forward chord aligned with the upcoming trail segment (no backward lag)
      const hiIdx = Math.min(lastValidFlightIdx, i + 1);
      const a = smoothedCoords[i];
      const b = smoothedCoords[hiIdx];
      const distSq = (b.lat - a.lat) ** 2 + (b.lng - a.lng) ** 2;
      if (hiIdx <= i || distSq < 1e-12) {
        pointHeadings.push(pointHeadings[i - 1] ?? 0);
      } else {
        pointHeadings.push(computeBearingDeg(a.lat, a.lng, b.lat, b.lng));
      }
    }

    return { pointHeadings, isLowSpeedFlags, lastValidFlightIdx };
  }, [smoothedCoords, runPoints]);
  const pointHeadings = headingInfo.pointHeadings;

  const sampleAt = useCallback(
    (relSec: number): InterpolatedSample => {
      const first = runPoints[0];
      if (!first || runPoints.length < 2) {
        return {
          elapsedSec: 0,
          lat: session.summary.centerLat || 35.3015,
          lng: session.summary.centerLng || 139.5528,
          distM: 0,
          speedMs: 0,
          accelMs2: 0,
          cadenceSpm: 0,
          powerW: 0,
          hrBpm: 0,
          headingDeg: 0,
          pointIdx: 0,
        };
      }
      const targetT = first.t + Math.max(0, Math.min(runDurationSec, relSec));
      let lo = 0;
      let hi = runPoints.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (runPoints[mid].t <= targetT) lo = mid;
        else hi = mid;
      }
      const p0 = runPoints[lo];
      const p1 = runPoints[hi];
      const span = Math.max(0.001, p1.t - p0.t);
      const frac = Math.max(0, Math.min(1, (targetT - p0.t) / span));
      const prevIdx = Math.max(0, lo - 1);
      const nextIdx = Math.min(runPoints.length - 1, hi + 1);
      const prevPt = runPoints[prevIdx];
      const nextPt = runPoints[nextIdx];
      const accelMs2 = (nextPt.s - prevPt.s) / Math.max(0.5, nextPt.t - prevPt.t);

      const cPrev = smoothedCoords[prevIdx] ?? p0;
      const c0 = smoothedCoords[lo] ?? p0;
      const c1 = smoothedCoords[hi] ?? p1;
      const cNext = smoothedCoords[nextIdx] ?? p1;
      const canSpline =
        span <= 5.0 &&
        p0.t - prevPt.t <= 5.0 &&
        nextPt.t - p1.t <= 5.0 &&
        Math.abs(c1.lat - c0.lat) < 0.001 &&
        Math.abs(c1.lng - c0.lng) < 0.001;
      const lat = canSpline
        ? catmullRom(cPrev.lat, c0.lat, c1.lat, cNext.lat, frac)
        : c0.lat + (c1.lat - c0.lat) * frac;
      const lng = canSpline
        ? catmullRom(cPrev.lng, c0.lng, c1.lng, cNext.lng, frac)
        : c0.lng + (c1.lng - c0.lng) * frac;

      const evalSplinePos = (tSec: number): { lat: number; lng: number } => {
        let a = 0;
        let b = runPoints.length - 1;
        while (a + 1 < b) {
          const mid = (a + b) >> 1;
          if (runPoints[mid].t <= tSec) a = mid;
          else b = mid;
        }
        const q0 = runPoints[a];
        const q1 = runPoints[b];
        const qSpan = Math.max(0.001, q1.t - q0.t);
        const qFrac = Math.max(0, Math.min(1, (tSec - q0.t) / qSpan));
        const pIdx = Math.max(0, a - 1);
        const nIdx = Math.min(runPoints.length - 1, b + 1);
        const qPrev = runPoints[pIdx];
        const qNext = runPoints[nIdx];
        const scPrev = smoothedCoords[pIdx] ?? qPrev;
        const sc0 = smoothedCoords[a] ?? q0;
        const sc1 = smoothedCoords[b] ?? q1;
        const scNext = smoothedCoords[nIdx] ?? qNext;
        const splineOk =
          qSpan <= 5.0 &&
          q0.t - qPrev.t <= 5.0 &&
          qNext.t - q1.t <= 5.0 &&
          Math.abs(sc1.lat - sc0.lat) < 0.001 &&
          Math.abs(sc1.lng - sc0.lng) < 0.001;
        return {
          lat: splineOk
            ? catmullRom(scPrev.lat, sc0.lat, sc1.lat, scNext.lat, qFrac)
            : sc0.lat + (sc1.lat - sc0.lat) * qFrac,
          lng: splineOk
            ? catmullRom(scPrev.lng, sc0.lng, sc1.lng, scNext.lng, qFrac)
            : sc0.lng + (sc1.lng - sc0.lng) * qFrac,
        };
      };

      const { isLowSpeedFlags, lastValidFlightIdx } = headingInfo;
      const maxFlightT = runPoints[lastValidFlightIdx]?.t ?? targetT;
      let headingDeg = pointHeadings[lo] ?? 0;
      if (!isLowSpeedFlags[lo] && targetT < maxFlightT - 0.05) {
        const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
        let aheadPos = evalSplinePos(Math.min(maxFlightT, targetT + 0.45));
        let dLatM = (aheadPos.lat - lat) * 111320;
        let dLngM = (aheadPos.lng - lng) * 111320 * cosLat;
        if (Math.hypot(dLatM, dLngM) < 1.2 && targetT + 0.45 < maxFlightT) {
          aheadPos = evalSplinePos(Math.min(maxFlightT, targetT + 0.9));
          dLatM = (aheadPos.lat - lat) * 111320;
          dLngM = (aheadPos.lng - lng) * 111320 * cosLat;
        }
        if (dLatM * dLatM + dLngM * dLngM > 0.04) {
          headingDeg = computeBearingDeg(lat, lng, aheadPos.lat, aheadPos.lng);
        }
      }

      return {
        elapsedSec: Math.max(0, Math.min(runDurationSec, relSec)),
        lat,
        lng,
        distM: p0.d - first.d + (p1.d - p0.d) * frac,
        speedMs: p0.s + (p1.s - p0.s) * frac,
        accelMs2,
        cadenceSpm: p0.c + (p1.c - p0.c) * frac,
        powerW: p0.p + (p1.p - p0.p) * frac,
        hrBpm: p0.h > 0 && p1.h > 0 ? p0.h + (p1.h - p0.h) * frac : p0.h || p1.h,
        headingDeg,
        pointIdx: lo,
      };
    },
    [
      runPoints,
      smoothedCoords,
      runDurationSec,
      headingInfo,
      pointHeadings,
      session.summary.centerLat,
      session.summary.centerLng,
    ],
  );

  const sampleRollingAvgAt = useCallback(
    (
      relSec: number,
      sample: InterpolatedSample,
    ): { speedMs: number; powerW: number; cadenceSpm: number; hrBpm: number } => {
      const first = runPoints[0];
      if (!first || runPoints.length < 2) {
        return {
          speedMs: sample.speedMs,
          powerW: sample.powerW,
          cadenceSpm: hasMeasuredCadence
            ? sample.cadenceSpm
            : estimatePumpCadenceSpm(sample.speedMs, sample.accelMs2),
          hrBpm: sample.hrBpm,
        };
      }

      const targetT = first.t + Math.max(0, Math.min(runDurationSec, relSec));
      const windowStartT = targetT - 3.0;
      let speedSum = sample.speedMs;
      let powerSum = sample.powerW;
      let count = 1;
      let hrSum = sample.hrBpm > 0 ? sample.hrBpm : 0;
      let hrCount = sample.hrBpm > 0 ? 1 : 0;
      let activeCadSum = 0;
      let activeCadCount = 0;

      const curCad = hasMeasuredCadence
        ? sample.cadenceSpm
        : estimatePumpCadenceSpm(sample.speedMs, sample.accelMs2);
      if (curCad >= 30) {
        activeCadSum += curCad;
        activeCadCount++;
      }

      for (let i = sample.pointIdx; i >= 0; i--) {
        const pt = runPoints[i];
        if (pt.t < windowStartT) break;
        speedSum += pt.s;
        powerSum += pt.p;
        count++;
        if (pt.h > 0) {
          hrSum += pt.h;
          hrCount++;
        }
        let ptCad = pt.c;
        if (!hasMeasuredCadence) {
          const prev = runPoints[Math.max(0, i - 1)];
          const next = runPoints[Math.min(runPoints.length - 1, i + 1)];
          const accel = (next.s - prev.s) / Math.max(0.5, next.t - prev.t);
          ptCad = estimatePumpCadenceSpm(pt.s, accel);
        }
        if (ptCad >= 30) {
          activeCadSum += ptCad;
          activeCadCount++;
        }
      }

      return {
        speedMs: speedSum / count,
        powerW: powerSum / count,
        cadenceSpm: activeCadCount > 0 && activeCadCount / count >= 0.25 ? activeCadSum / activeCadCount : 0,
        hrBpm: hrCount > 0 ? hrSum / hrCount : 0,
      };
    },
    [runPoints, runDurationSec, hasMeasuredCadence],
  );

  // Speed delta per pump averaged over each completed 3-pump block (updates every 3 pumps)
  const samplePumpSpeedDeltaAt = useCallback(
    (relSec: number, sample: InterpolatedSample): number | null => {
      const n = runPoints.length;
      if (n < 2 || cumulativePumps.length !== n) return null;
      const first = runPoints[0];
      const targetT = first.t + Math.max(0, Math.min(runDurationSec, relSec));
      const lo = sample.pointIdx;
      const hi = Math.min(n - 1, lo + 1);
      const p0 = runPoints[lo];
      const p1 = runPoints[hi];
      const spanT = Math.max(0.001, p1.t - p0.t);
      const fracT = Math.max(0, Math.min(1, (targetT - p0.t) / spanT));
      const curPump =
        cumulativePumps[lo] + (cumulativePumps[hi] - cumulativePumps[lo]) * fracT;
      const blockEnd = Math.floor(curPump / 3) * 3;
      if (blockEnd < 3) return null;

      const smoothedSpeedAt = (idx: number): number => {
        const a = runPoints[Math.max(0, idx - 1)].s;
        const b = runPoints[idx].s;
        const c = runPoints[Math.min(n - 1, idx + 1)].s;
        return a * 0.25 + b * 0.5 + c * 0.25;
      };

      const speedAtPump = (targetPump: number): number => {
        if (targetPump <= cumulativePumps[0]) return smoothedSpeedAt(0);
        if (targetPump >= cumulativePumps[n - 1]) return smoothedSpeedAt(n - 1);
        let l = 0;
        let r = n - 1;
        while (l + 1 < r) {
          const mid = (l + r) >> 1;
          if (cumulativePumps[mid] <= targetPump) l = mid;
          else r = mid;
        }
        const spanP = Math.max(1e-6, cumulativePumps[r] - cumulativePumps[l]);
        const f = Math.max(0, Math.min(1, (targetPump - cumulativePumps[l]) / spanP));
        return smoothedSpeedAt(l) + (smoothedSpeedAt(r) - smoothedSpeedAt(l)) * f;
      };

      return (speedAtPump(blockEnd) - speedAtPump(blockEnd - 3)) / 3;
    },
    [runPoints, cumulativePumps, runDurationSec],
  );

  const hasMeasuredHr = useMemo(() => runPoints.some((p) => p.h > 0), [runPoints]);

  const availableTrailModes = useMemo<TelemetryMetricKey[]>(() => {
    const modes = TELEMETRY_METRIC_KEYS.filter((key) => {
      if (!telemetryMetrics[key]) return false;
      if (key === 'power' && !hasMeasuredPower) return false;
      if (key === 'hr' && !hasMeasuredHr) return false;
      return true;
    });
    return modes.length > 0 ? modes : ['speed'];
  }, [telemetryMetrics, hasMeasuredPower, hasMeasuredHr]);

  const effectiveTrailMode = useMemo<TrailColorMode>(() => {
    if ((availableTrailModes as readonly string[]).includes(trailColorMode)) {
      return trailColorMode;
    }
    return availableTrailModes[0] ?? 'speed';
  }, [trailColorMode, availableTrailModes]);

  const handleCycleTrailColorMode = useCallback(() => {
    if (availableTrailModes.length <= 1) return;
    const curIdx = availableTrailModes.indexOf(effectiveTrailMode as TelemetryMetricKey);
    const nextMode = availableTrailModes[(curIdx + 1) % availableTrailModes.length] ?? 'speed';
    onSelectTrailColorMode(nextMode);
  }, [availableTrailModes, effectiveTrailMode, onSelectTrailColorMode]);

  const trailColorModel = useMemo(() => {
    const n = runPoints.length;
    const firstT = runPoints[0]?.t ?? 0;
    const trailCoords = runPoints.map((p, idx) => {
      const sc = smoothedCoords[idx] ?? p;
      const pFreq = p.c >= 30 ? p.c / 60 : !hasMeasuredCadence && p.s >= 2.0 ? 1.55 : 0;
      const wave = pFreq > 0 ? Math.sin((p.t - firstT) * pFreq * Math.PI * 2) * 0.6 : 0;
      return {
        lat: sc.lat,
        lng: sc.lng,
        altitude: baseElevationM + Math.max(0.3, 0.8 + Math.min(1.4, p.s * 0.25) + wave),
      };
    });

    if (n < 2) {
      return {
        trailCoords,
        segments: [] as Array<{ startIdx: number; endIdx: number; color: string }>,
        minVal: 0,
        maxVal: 0,
      };
    }

    if (effectiveTrailMode === 'solid') {
      return {
        trailCoords,
        segments: [{ startIdx: 0, endIdx: n - 1, color: '#22d3ee' }],
        minVal: 0,
        maxVal: 0,
      };
    }

    // Compute per-point smoothed cadence array once if needed
    const ptCadences = new Float64Array(n);
    if (effectiveTrailMode === 'cadence' || effectiveTrailMode === 'glide') {
      for (let i = 0; i < n; i++) {
        if (hasMeasuredCadence) {
          ptCadences[i] = runPoints[i].c;
        } else {
          const prev = runPoints[Math.max(0, i - 1)];
          const next = runPoints[Math.min(n - 1, i + 1)];
          const accel = (next.s - prev.s) / Math.max(0.5, next.t - prev.t);
          ptCadences[i] = estimatePumpCadenceSpm(runPoints[i].s, accel);
        }
      }
    }

    const rawVals: Array<number | null> = new Array(n).fill(null);

    if (effectiveTrailMode === 'speedDelta') {
      const smoothedSpeedAt = (idx: number): number => {
        const a = runPoints[Math.max(0, idx - 1)].s;
        const b = runPoints[idx].s;
        const c = runPoints[Math.min(n - 1, idx + 1)].s;
        return a * 0.25 + b * 0.5 + c * 0.25;
      };
      const speedAtPump = (targetPump: number): number => {
        if (targetPump <= cumulativePumps[0]) return smoothedSpeedAt(0);
        if (targetPump >= cumulativePumps[n - 1]) return smoothedSpeedAt(n - 1);
        let l = 0;
        let r = n - 1;
        while (l + 1 < r) {
          const mid = (l + r) >> 1;
          if (cumulativePumps[mid] <= targetPump) l = mid;
          else r = mid;
        }
        const spanP = Math.max(1e-6, cumulativePumps[r] - cumulativePumps[l]);
        const f = Math.max(0, Math.min(1, (targetPump - cumulativePumps[l]) / spanP));
        return smoothedSpeedAt(l) + (smoothedSpeedAt(r) - smoothedSpeedAt(l)) * f;
      };
      for (let i = 0; i < n; i++) {
        const blockEnd = Math.floor(cumulativePumps[i] / 3) * 3;
        if (blockEnd >= 3) {
          rawVals[i] = (speedAtPump(blockEnd) - speedAtPump(blockEnd - 3)) / 3;
        }
      }
    } else {
      // Sliding 3-second trailing window (matches telemetry smoothing)
      let j = 0;
      let speedSum = 0;
      let powerSum = 0;
      let hrSum = 0;
      let hrCount = 0;
      let activeCadSum = 0;
      let activeCadCount = 0;

      for (let i = 0; i < n; i++) {
        const pt = runPoints[i];
        speedSum += pt.s;
        powerSum += pt.p;
        if (pt.h > 0) {
          hrSum += pt.h;
          hrCount++;
        }
        if (ptCadences[i] >= 30) {
          activeCadSum += ptCadences[i];
          activeCadCount++;
        }
        const winStart = pt.t - 3.0;
        while (j < i && runPoints[j].t < winStart) {
          const old = runPoints[j];
          speedSum -= old.s;
          powerSum -= old.p;
          if (old.h > 0) {
            hrSum -= old.h;
            hrCount--;
          }
          if (ptCadences[j] >= 30) {
            activeCadSum -= ptCadences[j];
            activeCadCount--;
          }
          j++;
        }
        const cnt = i - j + 1;
        const avgS = speedSum / cnt;
        if (effectiveTrailMode === 'speed') {
          rawVals[i] = avgS;
        } else if (effectiveTrailMode === 'power') {
          rawVals[i] = powerSum / cnt;
        } else if (effectiveTrailMode === 'hr') {
          rawVals[i] = hrCount > 0 ? hrSum / hrCount : null;
        } else if (effectiveTrailMode === 'cadence') {
          rawVals[i] =
            activeCadCount > 0 && activeCadCount / cnt >= 0.25
              ? activeCadSum / activeCadCount
              : null;
        } else if (effectiveTrailMode === 'glide') {
          const avgC =
            activeCadCount > 0 && activeCadCount / cnt >= 0.25
              ? activeCadSum / activeCadCount
              : 0;
          rawVals[i] = avgC >= 30 && avgS >= 1.2 ? (avgS * 60) / avgC : null;
        }
      }
    }

    const validVals = rawVals.filter((v): v is number => v !== null && Number.isFinite(v));
    if (validVals.length === 0) {
      return {
        trailCoords,
        segments: [{ startIdx: 0, endIdx: n - 1, color: '#22d3ee' }],
        minVal: 0,
        maxVal: 0,
      };
    }

    let minVal = 0;
    let maxVal = 1;
    if (effectiveTrailMode === 'speedDelta') {
      const absSorted = validVals.map((v) => Math.abs(v)).sort((a, b) => a - b);
      const halfSpan = Math.max(0.35, sortedPercentile(absSorted, 0.92));
      minVal = -halfSpan;
      maxVal = halfSpan;
    } else {
      const sorted = validVals.slice().sort((a, b) => a - b);
      let lo = sortedPercentile(sorted, 0.05);
      let hi = sortedPercentile(sorted, 0.95);
      const minSpan =
        effectiveTrailMode === 'speed'
          ? 1.4
          : effectiveTrailMode === 'glide'
            ? 0.7
            : effectiveTrailMode === 'power'
              ? 80
              : effectiveTrailMode === 'cadence'
                ? 18
                : 14;
      if (hi - lo < minSpan) {
        const mid = (lo + hi) / 2;
        lo = Math.max(0, mid - minSpan / 2);
        hi = lo + minSpan;
      }
      minVal = lo;
      maxVal = hi;
    }

    const span = Math.max(1e-6, maxVal - minVal);
    const firstValid = validVals[0];
    let lastTier = valueToThermoTier((firstValid - minVal) / span);
    const tiers = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const v = rawVals[i];
      if (v === null || !Number.isFinite(v)) {
        tiers[i] = lastTier;
      } else {
        const tier = valueToThermoTier((v - minVal) / span);
        tiers[i] = tier;
        lastTier = tier;
      }
    }

    // 1-pass despeckle to avoid 1-point color splinters
    for (let i = 1; i < n - 1; i++) {
      if (tiers[i - 1] === tiers[i + 1] && tiers[i] !== tiers[i - 1]) {
        tiers[i] = tiers[i - 1];
      }
    }

    // Run-length encode into seamless overlapping-junction segments
    const segments: Array<{ startIdx: number; endIdx: number; tier: number }> = [];
    let segStart = 0;
    for (let i = 1; i < n; i++) {
      if (tiers[i] !== tiers[segStart]) {
        segments.push({ startIdx: segStart, endIdx: i, tier: tiers[segStart] });
        segStart = i;
      }
    }
    if (segStart < n - 1 || segments.length === 0) {
      segments.push({ startIdx: segStart, endIdx: n - 1, tier: tiers[segStart] });
    }

    // Safety cap for very long GPX tracks to keep WebGL ultra-smooth;
    // merge shortest segment into whichever neighbor is closer in color tier.
    while (segments.length > MAX_TRAIL_SEGMENTS) {
      let shortestIdx = 0;
      let shortestLen = Infinity;
      for (let k = 0; k < segments.length; k++) {
        const len = segments[k].endIdx - segments[k].startIdx;
        if (len < shortestLen) {
          shortestLen = len;
          shortestIdx = k;
        }
      }
      const seg = segments[shortestIdx];
      const prevDiff =
        shortestIdx > 0 ? Math.abs(segments[shortestIdx - 1].tier - seg.tier) : Infinity;
      const nextDiff =
        shortestIdx < segments.length - 1
          ? Math.abs(segments[shortestIdx + 1].tier - seg.tier)
          : Infinity;
      if (prevDiff <= nextDiff && shortestIdx > 0) {
        segments[shortestIdx - 1].endIdx = seg.endIdx;
        segments.splice(shortestIdx, 1);
      } else {
        segments[shortestIdx + 1].startIdx = seg.startIdx;
        segments.splice(shortestIdx, 1);
      }
    }

    return {
      trailCoords,
      segments: segments.map((s) => ({
        startIdx: s.startIdx,
        endIdx: s.endIdx,
        color: THERMO_COLORS[s.tier],
      })),
      minVal,
      maxVal,
    };
  }, [
    runPoints,
    smoothedCoords,
    baseElevationM,
    effectiveTrailMode,
    hasMeasuredCadence,
    cumulativePumps,
  ]);

  const trailModelRef = useRef(trailColorModel);
  trailModelRef.current = trailColorModel;

  const telemetryChartModel = useMemo(() => {
    const n = runPoints.length;
    if (n < 2) {
      return {
        speedPath: '',
        speedAreaPath: '',
        speedDeltaPath: '',
        glidePath: '',
        powerPath: '',
        cadencePath: '',
        hrPath: '',
        hasSpeed: false,
        hasSpeedDelta: false,
        hasGlide: false,
        hasPower: false,
        hasCadence: false,
        hasHr: false,
      };
    }

    const firstT = runPoints[0].t;
    const totalDur = Math.max(0.5, runDurationSec);
    const ptCadences = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (hasMeasuredCadence) {
        ptCadences[i] = runPoints[i].c;
      } else {
        const prev = runPoints[Math.max(0, i - 1)];
        const next = runPoints[Math.min(n - 1, i + 1)];
        const accel = (next.s - prev.s) / Math.max(0.5, next.t - prev.t);
        ptCadences[i] = estimatePumpCadenceSpm(runPoints[i].s, accel);
      }
    }

    const speedSeries: Array<number | null> = new Array(n).fill(null);
    const speedDeltaSeries: Array<number | null> = new Array(n).fill(null);
    const glideSeries: Array<number | null> = new Array(n).fill(null);
    const powerSeries: Array<number | null> = new Array(n).fill(null);
    const cadenceSeries: Array<number | null> = new Array(n).fill(null);
    const hrSeries: Array<number | null> = new Array(n).fill(null);

    // Precompute 3-pump delta speed per pump
    const smoothedSpeedAt = (idx: number): number => {
      const a = runPoints[Math.max(0, idx - 1)].s;
      const b = runPoints[idx].s;
      const c = runPoints[Math.min(n - 1, idx + 1)].s;
      return a * 0.25 + b * 0.5 + c * 0.25;
    };
    const speedAtPump = (targetPump: number): number => {
      if (targetPump <= cumulativePumps[0]) return smoothedSpeedAt(0);
      if (targetPump >= cumulativePumps[n - 1]) return smoothedSpeedAt(n - 1);
      let l = 0;
      let r = n - 1;
      while (l + 1 < r) {
        const mid = (l + r) >> 1;
        if (cumulativePumps[mid] <= targetPump) l = mid;
        else r = mid;
      }
      const spanP = Math.max(1e-6, cumulativePumps[r] - cumulativePumps[l]);
      const f = Math.max(0, Math.min(1, (targetPump - cumulativePumps[l]) / spanP));
      return smoothedSpeedAt(l) + (smoothedSpeedAt(r) - smoothedSpeedAt(l)) * f;
    };

    let j = 0;
    let speedSum = 0;
    let powerSum = 0;
    let hrSum = 0;
    let hrCount = 0;
    let activeCadSum = 0;
    let activeCadCount = 0;

    for (let i = 0; i < n; i++) {
      const pt = runPoints[i];
      speedSum += pt.s;
      powerSum += pt.p;
      if (pt.h > 0) {
        hrSum += pt.h;
        hrCount++;
      }
      if (ptCadences[i] >= 30) {
        activeCadSum += ptCadences[i];
        activeCadCount++;
      }
      const winStart = pt.t - 2.5;
      while (j < i && runPoints[j].t < winStart) {
        const old = runPoints[j];
        speedSum -= old.s;
        powerSum -= old.p;
        if (old.h > 0) {
          hrSum -= old.h;
          hrCount--;
        }
        if (ptCadences[j] >= 30) {
          activeCadSum -= ptCadences[j];
          activeCadCount--;
        }
        j++;
      }
      const cnt = i - j + 1;
      const avgS = speedSum / cnt;
      speedSeries[i] = avgS;
      if (hasMeasuredPower) {
        powerSeries[i] = powerSum / cnt;
      }
      if (hrCount > 0) {
        hrSeries[i] = hrSum / hrCount;
      }
      const avgC =
        activeCadCount > 0 && activeCadCount / cnt >= 0.25 ? activeCadSum / activeCadCount : 0;
      if (avgC >= 30) {
        cadenceSeries[i] = avgC;
      }
      if (avgC >= 30 && avgS >= 1.2) {
        glideSeries[i] = (avgS * 60) / avgC;
      }
      const blockEnd = Math.floor(cumulativePumps[i] / 3) * 3;
      if (blockEnd >= 3 && (ptCadences[i] >= 30 || avgC >= 30)) {
        speedDeltaSeries[i] = (speedAtPump(blockEnd) - speedAtPump(blockEnd - 3)) / 3;
      }
    }

    // Downsample evenly to <= 140 vertices while preserving exact start and finish
    const maxSamples = 140;
    const sampleIndices: number[] = [];
    if (n <= maxSamples) {
      for (let i = 0; i < n; i++) sampleIndices.push(i);
    } else {
      for (let s = 0; s < maxSamples; s++) {
        sampleIndices.push(Math.round((s / (maxSamples - 1)) * (n - 1)));
      }
    }

    const W = 240;
    const H = 60;
    const Y_TOP = 5;
    const Y_BOT = 55;

    const buildPath = (
      series: Array<number | null>,
      minSpan: number,
      opts?: { withArea?: boolean; symmetricZero?: boolean },
    ): { line: string; area: string; validCount: number } => {
      const valid: number[] = [];
      for (const idx of sampleIndices) {
        const v = series[idx];
        if (v !== null && Number.isFinite(v)) valid.push(v);
      }
      if (valid.length < 2) return { line: '', area: '', validCount: valid.length };

      let lo = 0;
      let hi = 1;
      if (opts?.symmetricZero) {
        const absSorted = valid.map((v) => Math.abs(v)).sort((a, b) => a - b);
        const half = Math.max(minSpan / 2, sortedPercentile(absSorted, 0.95));
        lo = -half;
        hi = half;
      } else {
        const sorted = valid.slice().sort((a, b) => a - b);
        lo = sortedPercentile(sorted, 0.02);
        hi = sortedPercentile(sorted, 0.98);
        if (hi - lo < minSpan) {
          const mid = (lo + hi) / 2;
          lo = Math.max(0, mid - minSpan / 2);
          hi = lo + minSpan;
        }
      }
      const span = Math.max(1e-6, hi - lo);

      let line = '';
      let started = false;
      let firstX = 0;
      let lastX = 0;
      for (const idx of sampleIndices) {
        const v = series[idx];
        if (v === null || !Number.isFinite(v)) {
          started = false;
          continue;
        }
        const x = Math.max(0, Math.min(W, ((runPoints[idx].t - firstT) / totalDur) * W));
        const norm = Math.max(0, Math.min(1, (v - lo) / span));
        const y = Y_BOT - norm * (Y_BOT - Y_TOP);
        if (!started) {
          line += `${line ? ' ' : ''}M ${x.toFixed(1)} ${y.toFixed(1)}`;
          if (firstX === 0 && !line.includes('L')) firstX = x;
          started = true;
        } else {
          line += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
        }
        lastX = x;
      }

      const area =
        opts?.withArea && line
          ? `${line} L ${lastX.toFixed(1)} ${H} L ${firstX.toFixed(1)} ${H} Z`
          : '';
      return { line, area, validCount: valid.length };
    };

    const spd = buildPath(speedSeries, 1.4, { withArea: true });
    const dlt = buildPath(speedDeltaSeries, 0.7, { symmetricZero: true });
    const gld = buildPath(glideSeries, 0.6);
    const pwr = buildPath(powerSeries, 70);
    const cad = buildPath(cadenceSeries, 16);
    const hr = buildPath(hrSeries, 12);

    return {
      speedPath: spd.line,
      speedAreaPath: spd.area,
      speedDeltaPath: dlt.line,
      glidePath: gld.line,
      powerPath: pwr.line,
      cadencePath: cad.line,
      hrPath: hr.line,
      hasSpeed: spd.validCount >= 2,
      hasSpeedDelta: dlt.validCount >= 2,
      hasGlide: gld.validCount >= 2,
      hasPower: pwr.validCount >= 2,
      hasCadence: cad.validCount >= 2,
      hasHr: hr.validCount >= 2,
    };
  }, [runPoints, runDurationSec, hasMeasuredCadence, hasMeasuredPower, cumulativePumps]);

  const [hasCustomFixedEye, setHasCustomFixedEye] = useState(false);

  const relSecRef = useRef(0);
  const pumpPhaseRef = useRef(0);
  const lastPumpStrokeRef = useRef(0);
  const pumpCountRef = useRef(0);
  const lastPumpFlashAtRef = useRef(0);
  const smoothBoardHeadingRef = useRef(pointHeadings[0] ?? 0);
  const smoothCameraHeadingRef = useRef(pointHeadings[0] ?? 0);
  const smoothOverviewHeadingRef = useRef(pointHeadings[0] ?? 0);
  const smoothCamLatRef = useRef(smoothedCoords[0]?.lat ?? session.summary.centerLat ?? 35.3015);
  const smoothCamLngRef = useRef(smoothedCoords[0]?.lng ?? session.summary.centerLng ?? 139.5528);
  const smoothCamAltRef = useRef(baseElevationM + 2.0);
  const smoothCamTiltRef = useRef(64);
  const smoothCamRangeRef = useRef(46);
  const fixedEyeRef = useRef<FixedCameraEye | null>(null);
  const fixedEyeEditedRef = useRef(false);
  const lastFixedHeadingRef = useRef(pointHeadings[0] ?? 0);
  const lastAppliedHeadingRef = useRef(pointHeadings[0] ?? 0);
  const finishOverviewAnimRef = useRef<{
    startMs: number;
    fromLat: number;
    fromLng: number;
    fromAlt: number;
    fromHeading: number;
    fromTilt: number;
    fromRange: number;
  } | null>(null);
  const snapCameraRef = useRef(true);
  const orbitOffsetRef = useRef(0);
  const ripplesRef = useRef<PumpRipple[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const isPlayingRef = useRef(isPlaying);
  const playbackRateRef = useRef(playbackRate);
  const cameraModeRef = useRef(cameraMode);
  const cameraZoomRef = useRef(cameraZoom);
  const soundEnabledRef = useRef(soundEnabled);
  const holdPlaybackRef = useRef(holdPlayback);
  const mapReadyRef = useRef(false);
  const forceRenderFrameRef = useRef(true);
  const forceCameraUpdateRef = useRef(true);
  const runPointsRef = useRef(runPoints);
  const smoothedCoordsRef = useRef(smoothedCoords);
  const runBoundsRef = useRef(runBounds);
  const baseElevationRef = useRef(baseElevationM);
  const sampleAtRef = useRef(sampleAt);
  const labelsRef = useRef({ startLabel: t.startLabel, goalLabel: t.goalLabel });

  runPointsRef.current = runPoints;
  smoothedCoordsRef.current = smoothedCoords;
  runBoundsRef.current = runBounds;
  baseElevationRef.current = baseElevationM;
  sampleAtRef.current = sampleAt;
  labelsRef.current = { startLabel: t.startLabel, goalLabel: t.goalLabel };

  const getDefaultFixedEye = useCallback((): FixedCameraEye => {
    const startSample = sampleAtRef.current(0);
    const headRad = (startSample.headingDeg * Math.PI) / 180;
    const { mPerDegLat, mPerDegLng } = wgs84MetersPerDeg(startSample.lat);
    const backM = 16;
    const sideM = 6;
    const northOff = -backM * Math.cos(headRad) - sideM * Math.sin(headRad);
    const eastOff = -backM * Math.sin(headRad) + sideM * Math.cos(headRad);
    return {
      lat: startSample.lat + northOff / mPerDegLat,
      lng: startSample.lng + eastOff / mPerDegLng,
      altitude: baseElevationRef.current + FIXED_EYE_HEIGHT_PRESET_M[fixedHeightPresetRef.current],
    };
  }, []);

  const commitPausedFixedEyeIfEdited = useCallback(() => {
    if (cameraModeRef.current !== 'fixed' || !fixedEyeEditedRef.current || !mapElRef.current) {
      return;
    }
    const captured = readCameraEyeFromMap(mapElRef.current, baseElevationRef.current);
    if (captured) {
      fixedEyeRef.current = captured;
      setHasCustomFixedEye(true);
      smoothCamAltRef.current = baseElevationRef.current + FIXED_TARGET_HEIGHT_M;
      const currentHeading = Number(mapElRef.current.heading);
      if (Number.isFinite(currentHeading)) {
        lastFixedHeadingRef.current = ((currentHeading % 360) + 360) % 360;
      }
      snapCameraRef.current = true;
    }
    fixedEyeEditedRef.current = false;
  }, []);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    playbackRateRef.current = playbackRate;
  }, [playbackRate]);
  useEffect(() => {
    cameraModeRef.current = cameraMode;
    forceCameraUpdateRef.current = true;
    forceRenderFrameRef.current = true;
  }, [cameraMode]);
  useEffect(() => {
    cameraZoomRef.current = cameraZoom;
    forceCameraUpdateRef.current = true;
    forceRenderFrameRef.current = true;
  }, [cameraZoom]);
  useEffect(() => {
    forceRenderFrameRef.current = true;
  }, [cleanFullscreen, runBounds, trailColorModel, showTelemetry, telemetryMetrics]);

  useEffect(() => {
    const onResize = () => {
      forceRenderFrameRef.current = true;
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);
  useEffect(() => {
    holdPlaybackRef.current = holdPlayback;
    if (!holdPlayback) {
      forceRenderFrameRef.current = true;
    }
  }, [holdPlayback]);

  const [hud, setHud] = useState<{
    elapsedSec: number;
    distM: number;
    speedMs: number;
    telemetrySpeedMs: number;
    speedDeltaMsPerPump: number | null;
    cadenceSpm: number;
    powerW: number;
    visualPowerW: number;
    hrBpm: number;
    pumpCount: number;
    pumpPulseIntensity: number;
    foilWaveNorm: number;
  }>({
    elapsedSec: 0,
    distM: 0,
    speedMs: 0,
    telemetrySpeedMs: 0,
    speedDeltaMsPerPump: null,
    cadenceSpm: 0,
    powerW: 0,
    visualPowerW: 0,
    hrBpm: 0,
    pumpCount: 0,
    pumpPulseIntensity: 0,
    foilWaveNorm: 0,
  });

  const lastPumpAudioMsRef = useRef(0);

  const playPumpSound = useCallback((powerW: number) => {
    if (!soundEnabledRef.current) return;
    const nowPerf = performance.now();
    if (nowPerf - lastPumpAudioMsRef.current < 75) return;
    lastPumpAudioMsRef.current = nowPerf;
    try {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtor();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(powerW >= 340 ? 220 : powerW >= 220 ? 175 : 145, now);
      osc.frequency.exponentialRampToValueAtTime(62, now + 0.085);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
    } catch {
      // Ignore audio restrictions
    }
  }, []);

  const syncStaticOverlays = useCallback(() => {
    const coords = smoothedCoordsRef.current;
    if (coords.length < 2) return;
    const baseEle = baseElevationRef.current;
    if (fullPathElRef.current) {
      fullPathElRef.current.path = coords.map((p) => ({
        lat: p.lat,
        lng: p.lng,
        altitude: baseEle + 0.4,
      }));
    }
    if (startMarkerElRef.current) {
      startMarkerElRef.current.position = {
        lat: coords[0].lat,
        lng: coords[0].lng,
        altitude: baseEle + 1.5,
      };
      startMarkerElRef.current.label = labelsRef.current.startLabel;
    }
    if (goalMarkerElRef.current) {
      const last = coords[coords.length - 1];
      goalMarkerElRef.current.position = {
        lat: last.lat,
        lng: last.lng,
        altitude: baseEle + 1.5,
      };
      goalMarkerElRef.current.label = labelsRef.current.goalLabel;
    }
  }, []);

  const syncStaticOverlaysRef = useRef(syncStaticOverlays);
  syncStaticOverlaysRef.current = syncStaticOverlays;

  useEffect(() => {
    relSecRef.current = 0;
    pumpPhaseRef.current = 0;
    lastPumpStrokeRef.current = 0;
    pumpCountRef.current = 0;
    lastPumpFlashAtRef.current = 0;
    ripplesRef.current = [];
    const initHead = pointHeadings[0] ?? 0;
    smoothBoardHeadingRef.current = initHead;
    smoothCameraHeadingRef.current = initHead;
    smoothOverviewHeadingRef.current = initHead;
    lastFixedHeadingRef.current = initHead;
    lastAppliedHeadingRef.current = initHead;
    finishOverviewAnimRef.current = null;
    const startSample = sampleAtRef.current(0);
    smoothCamLatRef.current = startSample.lat;
    smoothCamLngRef.current = startSample.lng;
    smoothCamAltRef.current = baseElevationRef.current + 2.0;
    fixedEyeRef.current = null;
    fixedEyeEditedRef.current = false;
    setHasCustomFixedEye(false);
    snapCameraRef.current = true;
    forceRenderFrameRef.current = true;
    setHasFinished(false);
    setIsPlaying(true);
    setHud({
      elapsedSec: 0,
      distM: startSample.distM,
      speedMs: startSample.speedMs,
      telemetrySpeedMs: startSample.speedMs,
      speedDeltaMsPerPump: null,
      cadenceSpm: hasMeasuredCadence
        ? startSample.cadenceSpm
        : estimatePumpCadenceSpm(startSample.speedMs, startSample.accelMs2),
      powerW: startSample.powerW,
      visualPowerW: hasMeasuredPower
        ? startSample.powerW
        : estimateVisualPowerW(startSample.speedMs, startSample.accelMs2),
      hrBpm: startSample.hrBpm,
      pumpCount: 0,
      pumpPulseIntensity: 0,
      foilWaveNorm: 0,
    });
    canvas2dViewRef.current = { panEastM: 0, panNorthM: 0, zoomScale: 1 };
  }, [session.id, activeRun?.index, pointHeadings, hasMeasuredCadence, hasMeasuredPower]);

  // Reset manual 2D pan/zoom when switching camera mode or zoom preset
  useEffect(() => {
    canvas2dViewRef.current = { panEastM: 0, panNorthM: 0, zoomScale: 1 };
    forceRenderFrameRef.current = true;
  }, [cameraMode, cameraZoom, is2DFallback]);

  // Fallback to 2D automatically if Google Maps 3D library fails to load within 8 seconds
  useEffect(() => {
    if (maps3dLib || is2DFallback || forced2D) return;
    const timer = window.setTimeout(() => {
      onMapsFallback('load');
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [maps3dLib, is2DFallback, onMapsFallback]);

  useEffect(() => {
    if (is2DFallback) {
      if (containerRef.current) containerRef.current.innerHTML = '';
      mapReadyRef.current = false;
      return;
    }
    if (!maps3dLib || !containerRef.current) return;
    if (!hasWebGL2Support()) {
      onMapsFallback('webgl');
      return;
    }

    const container = containerRef.current;
    container.innerHTML = '';
    mapReadyRef.current = false;
    setMapReady(false);

    let fallbackTimer = 0;
    let resyncTimer = 0;
    let errPollInterval = 0;
    let errObserver: MutationObserver | null = null;
    let shadowErrObserver: MutationObserver | null = null;
    let mapElRefLocal: InstanceType<Maps3DLib['Map3DElement']> | null = null;
    let onSteadyChange: ((e: Event) => void) | null = null;
    let onMapError: ((e: Event) => void) | null = null;

    try {
      const startSample = sampleAtRef.current(0);
      const pts = runPointsRef.current;
      const zoomFactor = CAMERA_ZOOM_FACTOR[cameraZoomRef.current];
      const boardHeading = startSample.headingDeg;
      const baseEle = baseElevationRef.current;
      const boardAlt = baseEle + 2.6 + Math.min(1.6, startSample.speedMs * 0.3);
      const initialPitch = 0.04;

      const mapEl = new maps3dLib.Map3DElement({
        center: { lat: startSample.lat, lng: startSample.lng, altitude: baseEle + 2.0 },
        range: Math.round(46 * zoomFactor),
        tilt: 64,
        heading: (boardHeading + 16) % 360,
        mode: 'HYBRID',
        defaultUIHidden: true,
        gestureHandling: 'GREEDY',
        internalUsageAttributionIds: ['gmp_git_agentskills_v1'],
      });
      mapEl.style.width = '100%';
      mapEl.style.height = '100%';
      mapEl.style.display = 'block';
      mapElRefLocal = mapEl;

      const initialFullPath =
        pts.length >= 2
          ? pts.map((p) => ({ lat: p.lat, lng: p.lng, altitude: baseEle + 0.4 }))
          : [
              { lat: startSample.lat, lng: startSample.lng, altitude: baseEle + 0.4 },
              localToWorld(startSample.lat, startSample.lng, baseEle + 0.4, boardHeading, 0, 1, 0, 0),
            ];

      const fullPathEl = new maps3dLib.Polyline3DElement({
        path: initialFullPath,
        strokeColor: '#cbd5e166',
        strokeWidth: 3,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const dummyTrailPath = initialFullPath
        .slice(0, 2)
        .map((p) => ({ ...p, altitude: Math.max(baseEle + 0.4, boardAlt - 1.6) }));
      const trailPool: Array<InstanceType<Maps3DLib['Polyline3DElement']>> = [];
      for (let i = 0; i < INITIAL_TRAIL_POOL_SIZE; i++) {
        const segEl = new maps3dLib.Polyline3DElement({
          path: dummyTrailPath,
          strokeColor: '#22d3eeff',
          outerColor: '#22d3ee66',
          outerWidth: 0.25,
          strokeWidth: 6,
          altitudeMode: 'ABSOLUTE',
          extruded: true,
          drawsOccludedSegments: true,
        });
        trailPool.push(segEl);
      }

      // All foilboard parts use Polyline3DElement + ABSOLUTE altitudeMode anchored at baseEle
      // so seabed/coastal DTM slopes never warp or deform the rigid board & foil geometry.
      const frontWingSparEl = new maps3dLib.Polyline3DElement({
        path: FRONT_WING_SPAR_LOCAL.map(([fwd, right]) =>
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, fwd, right, -1.6),
        ),
        strokeColor: '#0ea5e9ee',
        strokeWidth: 5.5,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const frontWingEl = new maps3dLib.Polyline3DElement({
        path: FRONT_WING_LOCAL.map(([fwd, right]) =>
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, fwd, right, -1.6),
        ),
        strokeColor: '#38bdf8ff',
        outerColor: '#0284c7ee',
        outerWidth: 0.45,
        strokeWidth: 4.5,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const stabilizerEl = new maps3dLib.Polyline3DElement({
        path: STABILIZER_LOCAL.map(([fwd, right]) =>
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, fwd, right, -1.6),
        ),
        strokeColor: '#38bdf8ee',
        outerColor: '#0369a1ee',
        outerWidth: 0.4,
        strokeWidth: 3.5,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const fuselageEl = new maps3dLib.Polyline3DElement({
        path: [
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, 0.85, 0, -1.6),
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, -1.95, 0, -1.6),
        ],
        strokeColor: '#e2e8f0ff',
        strokeWidth: 4.5,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const mastEl = new maps3dLib.Polyline3DElement({
        path: [
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, -0.15, 0, 0),
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, -0.15, 0, -1.6),
        ],
        strokeColor: '#f8fafcff',
        strokeWidth: 5,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const boardDeckEl = new maps3dLib.Polyline3DElement({
        path: BOARD_DECK_LOCAL.map(([fwd, right]) =>
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, fwd, right, 0),
        ),
        strokeColor: '#f8fafcff',
        outerColor: `${riderColorsRef.current.outline}ff`,
        outerWidth: 0.45,
        strokeWidth: 5,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const noseStripeEl = new maps3dLib.Polyline3DElement({
        path: [
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, -1.6, 0, 0.04),
          localToWorld(startSample.lat, startSample.lng, boardAlt, boardHeading, initialPitch, 2.45, 0, 0.04),
        ],
        strokeColor: `${riderColorsRef.current.center}ff`,
        strokeWidth: 4.5,
        altitudeMode: 'ABSOLUTE',
        extruded: false,
        drawsOccludedSegments: true,
      });

      const startMarkerEl = new maps3dLib.Marker3DElement({
        position: { lat: startSample.lat, lng: startSample.lng, altitude: baseEle + 1.5 },
        altitudeMode: 'ABSOLUTE',
        extruded: true,
        label: labelsRef.current.startLabel,
      });

      const lastPt = pts[pts.length - 1] ?? startSample;
      const goalMarkerEl = new maps3dLib.Marker3DElement({
        position: { lat: lastPt.lat, lng: lastPt.lng, altitude: baseEle + 1.5 },
        altitudeMode: 'ABSOLUTE',
        extruded: true,
        label: labelsRef.current.goalLabel,
      });

      const pool: Array<InstanceType<Maps3DLib['Polygon3DElement']>> = [];
      for (let i = 0; i < 4; i++) {
        const ring = new maps3dLib.Polygon3DElement({
          strokeColor: '#22d3ee00',
          strokeWidth: 5,
          fillColor: '#22d3ee00',
          altitudeMode: 'ABSOLUTE',
          extruded: false,
          drawsOccludedSegments: true,
        });
        mapEl.append(ring);
        pool.push(ring);
      }

      mapEl.append(fullPathEl);
      mapEl.append(frontWingSparEl);
      mapEl.append(frontWingEl);
      mapEl.append(stabilizerEl);
      mapEl.append(fuselageEl);
      mapEl.append(mastEl);
      mapEl.append(boardDeckEl);
      mapEl.append(noseStripeEl);
      mapEl.append(startMarkerEl);
      mapEl.append(goalMarkerEl);
      container.append(mapEl);

      mapElRef.current = mapEl;
      fullPathElRef.current = fullPathEl;
      trailPoolRef.current = trailPool;
      boardDeckElRef.current = boardDeckEl;
      noseStripeElRef.current = noseStripeEl;
      frontWingElRef.current = frontWingEl;
      frontWingSparElRef.current = frontWingSparEl;
      stabilizerElRef.current = stabilizerEl;
      fuselageElRef.current = fuselageEl;
      mastElRef.current = mastEl;
      startMarkerElRef.current = startMarkerEl;
      goalMarkerElRef.current = goalMarkerEl;
      ripplePoolRef.current = pool;
      setWebglError(null);

      // Wait until Map3DElement finishes loading its initial 3D tiles & terrain mesh
      // before starting 60fps camera/path updates so 3D overlays appear immediately.
      let readyResolved = false;
      const markReady = () => {
        if (readyResolved) return;
        readyResolved = true;
        window.clearTimeout(fallbackTimer);
        mapReadyRef.current = true;
        setMapReady(true);
        syncStaticOverlaysRef.current();
        forceCameraUpdateRef.current = true;
        forceRenderFrameRef.current = true;
        resyncTimer = window.setTimeout(() => {
          syncStaticOverlaysRef.current();
          forceRenderFrameRef.current = true;
        }, 160);
      };

      onSteadyChange = (e: Event) => {
        const steadyEvent = e as Event & { isSteady?: boolean };
        if (steadyEvent.isSteady) {
          markReady();
        }
      };
      onMapError = () => {
        onMapsFallback('quota');
      };

      const hasGoogleMapsErrorOverlay = (root: ParentNode | null | undefined): boolean => {
        if (!root) return false;
        if (root.querySelector?.('.gm-err-container, .gm-err-title, .gm-err-message')) {
          return true;
        }
        const text = (root as HTMLElement).textContent || '';
        return /Oops!\s*Something went wrong|didn't load Google Maps|Google\s*マップを正しく読み込めませんでした/i.test(
          text,
        );
      };

      const inspectMapErrors = () => {
        if (
          hasGoogleMapsErrorOverlay(container) ||
          hasGoogleMapsErrorOverlay(mapEl) ||
          hasGoogleMapsErrorOverlay(mapEl.shadowRoot)
        ) {
          onMapsFallback('quota');
        }
      };

      mapEl.addEventListener('gmp-steadychange', onSteadyChange);
      mapEl.addEventListener('gmp-error', onMapError);

      try {
        errObserver = new MutationObserver(inspectMapErrors);
        errObserver.observe(container, { childList: true, subtree: true, characterData: true });
        if (mapEl.shadowRoot) {
          shadowErrObserver = new MutationObserver(inspectMapErrors);
          shadowErrObserver.observe(mapEl.shadowRoot, {
            childList: true,
            subtree: true,
            characterData: true,
          });
        }
      } catch {
        // Fallback polling below still inspects error overlays
      }

      let pollCount = 0;
      errPollInterval = window.setInterval(() => {
        pollCount++;
        inspectMapErrors();
        if (!shadowErrObserver && mapEl.shadowRoot) {
          try {
            shadowErrObserver = new MutationObserver(inspectMapErrors);
            shadowErrObserver.observe(mapEl.shadowRoot, {
              childList: true,
              subtree: true,
              characterData: true,
            });
          } catch {
            // ignore
          }
        }
        if (pollCount >= 35) {
          window.clearInterval(errPollInterval);
        }
      }, 600);

      fallbackTimer = window.setTimeout(markReady, 2800);
    } catch {
      onMapsFallback('load');
    }

    return () => {
      window.clearTimeout(fallbackTimer);
      window.clearTimeout(resyncTimer);
      window.clearInterval(errPollInterval);
      errObserver?.disconnect();
      shadowErrObserver?.disconnect();
      if (mapElRefLocal && onSteadyChange) {
        mapElRefLocal.removeEventListener('gmp-steadychange', onSteadyChange);
      }
      if (mapElRefLocal && onMapError) {
        mapElRefLocal.removeEventListener('gmp-error', onMapError);
      }
      mapReadyRef.current = false;
      mapElRef.current = null;
      fullPathElRef.current = null;
      trailPoolRef.current = [];
      boardDeckElRef.current = null;
      noseStripeElRef.current = null;
      frontWingElRef.current = null;
      frontWingSparElRef.current = null;
      stabilizerElRef.current = null;
      fuselageElRef.current = null;
      mastElRef.current = null;
      startMarkerElRef.current = null;
      goalMarkerElRef.current = null;
      ripplePoolRef.current = [];
      container.innerHTML = '';
    };
  }, [maps3dLib, is2DFallback, onMapsFallback]);

  useEffect(() => {
    syncStaticOverlays();
    forceRenderFrameRef.current = true;
  }, [runPoints, maps3dLib, is2DFallback, t.startLabel, t.goalLabel, syncStaticOverlays]);

  useEffect(() => {
    if ((!maps3dLib && !is2DFallback) || runPoints.length < 2) return;

    let rafId = 0;
    let lastFrameMs = performance.now();
    let lastHudUpdateMs = 0;
    let lastSpeedBlock = -1;
    let lastTelemetryBlock = -1;
    let lastTrailUpdateMs = 0;
    let lastTrailModel: typeof trailModelRef.current | null = null;
    let lastTrailPointIdx = -1;
    let lastTrailFinalizedCount = 0;
    let cachedSpeedMs = 0;
    let cachedTelemetry = { speedMs: 0, powerW: 0, cadenceSpm: 0, hrBpm: 0 };

    const frame = (nowMs: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      // Hold playback & camera steady until Map3DElement completes initial 3D tile boot
      if (!is2DFallbackRef.current && !mapReadyRef.current) {
        rafId = requestAnimationFrame(frame);
        return;
      }

      let forceHudSync = false;
      const effectivePlaying =
        isPlayingRef.current && !holdPlaybackRef.current && chartScrubPointerIdRef.current === null;
      if (effectivePlaying) {
        const nextSec = relSecRef.current + dtSec * playbackRateRef.current;
        if (nextSec >= runDurationSec) {
          relSecRef.current = runDurationSec;
          isPlayingRef.current = false;
          setIsPlaying(false);
          setHasFinished(true);
          pumpPhaseRef.current = totalEstimatedPumps;
          lastPumpStrokeRef.current = totalEstimatedPumps;
          pumpCountRef.current = totalEstimatedPumps;
          lastPumpFlashAtRef.current = 0;
          if (!is2DFallbackRef.current) {
            finishOverviewAnimRef.current = {
              startMs: nowMs,
              fromLat: smoothCamLatRef.current,
              fromLng: smoothCamLngRef.current,
              fromAlt: smoothCamAltRef.current,
              fromHeading: lastAppliedHeadingRef.current,
              fromTilt: smoothCamTiltRef.current,
              fromRange: smoothCamRangeRef.current,
            };
          }
          forceRenderFrameRef.current = true;
          forceHudSync = true;
        } else {
          relSecRef.current = nextSec;
        }
      }

      const forced = forceRenderFrameRef.current;
      const forceCameraUpdate = forceCameraUpdateRef.current;
      const shouldUpdate3D =
        effectivePlaying ||
        forced ||
        forceCameraUpdate ||
        snapCameraRef.current ||
        finishOverviewAnimRef.current !== null ||
        ripplesRef.current.length > 0 ||
        (!holdPlaybackRef.current && cameraModeRef.current === 'orbit');

      const sample = sampleAt(relSecRef.current);

      const effectiveCadenceSpm = hasMeasuredCadence
        ? sample.cadenceSpm
        : estimatePumpCadenceSpm(sample.speedMs, sample.accelMs2);
      const visualPowerW = hasMeasuredPower
        ? sample.powerW
        : estimateVisualPowerW(sample.speedMs, sample.accelMs2);

      const prevPumpPhase = pumpPhaseRef.current;
      const targetPumpPhase = sampleCumulativePumpsAt(relSecRef.current);
      const phaseDelta = targetPumpPhase - prevPumpPhase;
      const isPumping =
        phaseDelta > 1e-5 ||
        (hasMeasuredCadence
          ? effectiveCadenceSpm >= 30 && sample.speedMs >= 1.2
          : effectiveCadenceSpm >= 30);
      if (effectivePlaying) {
        pumpPhaseRef.current = targetPumpPhase;
        const currentStroke = Math.min(totalEstimatedPumps, Math.floor(targetPumpPhase));
        if (currentStroke > lastPumpStrokeRef.current) {
          lastPumpStrokeRef.current = currentStroke;
          pumpCountRef.current = currentStroke;
          lastPumpFlashAtRef.current = nowMs;
          ripplesRef.current.push({
            lat: sample.lat,
            lng: sample.lng,
            bornAtMs: nowMs,
            powerW: visualPowerW,
          });
          if (ripplesRef.current.length > 2) ripplesRef.current.shift();
          playPumpSound(visualPowerW);
        }
      }

      const pumpAgeMs = nowMs - lastPumpFlashAtRef.current;
      const pulseIntensity =
        lastPumpFlashAtRef.current > 0 && pumpAgeMs < 380
          ? Math.max(0, 1 - pumpAgeMs / 380)
          : 0;

      const isGliding = !isPumping && sample.speedMs >= 1.0;
      const glideWavePhase = relSecRef.current * Math.PI * 1.4;
      const foilWaveNorm = isPumping
        ? Math.sin(pumpPhaseRef.current * Math.PI * 2)
        : isGliding
          ? Math.sin(glideWavePhase) * 0.25
          : 0;
      const foilPitchRad = isPumping
        ? Math.cos(pumpPhaseRef.current * Math.PI * 2) * 0.16
        : isGliding
          ? 0.04 + Math.cos(glideWavePhase) * 0.03
          : 0.04;

      if (shouldUpdate3D) {
        const rateScale = Math.min(18, Math.max(1, playbackRateRef.current * 0.72));
        if (snapCameraRef.current || (forced && !effectivePlaying)) {
          smoothBoardHeadingRef.current = sample.headingDeg;
          smoothCameraHeadingRef.current = sample.headingDeg;
          smoothOverviewHeadingRef.current = sample.headingDeg;
        } else {
          smoothBoardHeadingRef.current = sample.headingDeg;
          smoothCameraHeadingRef.current = lerpAngleDeg(
            smoothCameraHeadingRef.current,
            sample.headingDeg,
            dampFactor(1.15 * rateScale, dtSec),
          );
          smoothOverviewHeadingRef.current = lerpAngleDeg(
            smoothOverviewHeadingRef.current,
            sample.headingDeg,
            dampFactor(0.75 * rateScale, dtSec),
          );
        }

        const boardHeading = smoothBoardHeadingRef.current;
        const baseEle = baseElevationRef.current;
        const boardAlt = baseEle + 2.6 + Math.min(1.6, sample.speedMs * 0.3) + foilWaveNorm * 0.95;
        const pHex = pumpColorHex(visualPowerW);

        if (is2DFallbackRef.current) {
          const canvas2d = canvas2dRef.current;
          if (canvas2d) {
            ripplesRef.current = ripplesRef.current.filter((r) => nowMs - r.bornAtMs < 900);
            const model = trailModelRef.current;
            const bounds = runBoundsRef.current;
            const stageRect = canvas2d.getBoundingClientRect();
            const topRect = topHudOverlayRef.current?.getBoundingClientRect();
            const bottomRect = telemetryOverlayRef.current?.getBoundingClientRect();
            const topSafePx = topRect
              ? Math.max(96, Math.round(topRect.bottom - stageRect.top) + 46)
              : 108;
            const bottomSafePx =
              bottomRect && bottomRect.height > 0
                ? Math.max(36, Math.round(stageRect.bottom - bottomRect.top) + 18)
                : 36;
            drawTrail2DCanvas({
              canvas: canvas2d,
              coords: model.trailCoords,
              segments: model.segments,
              centerLat: bounds.centerLat,
              centerLng: bounds.centerLng,
              spanEastM: bounds.spanEastM,
              spanNorthM: bounds.spanNorthM,
              riderLat: sample.lat,
              riderLng: sample.lng,
              riderHeadingDeg: boardHeading,
              pointIdx: sample.pointIdx,
              pumpPulseIntensity: pulseIntensity,
              ripples: ripplesRef.current.map((r) => ({
                lat: r.lat,
                lng: r.lng,
                bornMs: r.bornAtMs,
                color: pumpColorHex(r.powerW),
              })),
              nowMs,
              cameraMode: cameraModeRef.current,
              zoomFactor: CAMERA_ZOOM_FACTOR[cameraZoomRef.current],
              topSafePx,
              bottomSafePx,
              rightSafePx: 70,
              startLabel: labelsRef.current.startLabel,
              goalLabel: labelsRef.current.goalLabel,
              boardOutlineColor: riderColorsRef.current.outline,
              boardCenterColor: riderColorsRef.current.center,
              userView: canvas2dViewRef.current,
            });
          }
          snapCameraRef.current = false;
          forceCameraUpdateRef.current = false;
          forceRenderFrameRef.current = false;
        }

        const mapEl = is2DFallbackRef.current ? null : mapElRef.current;
        if (
          mapEl &&
          boardDeckElRef.current &&
          noseStripeElRef.current &&
          frontWingElRef.current &&
          frontWingSparElRef.current &&
          stabilizerElRef.current &&
          fuselageElRef.current &&
          mastElRef.current
        ) {
          boardDeckElRef.current.path = BOARD_DECK_LOCAL.map(([fwd, right]) =>
            localToWorld(sample.lat, sample.lng, boardAlt, boardHeading, foilPitchRad, fwd, right, 0),
          );
          boardDeckElRef.current.outerColor =
            pulseIntensity > 0.3 ? alphaHex(pHex, 1) : `${riderColorsRef.current.outline}ff`;
          noseStripeElRef.current.strokeColor = `${riderColorsRef.current.center}ff`;

          noseStripeElRef.current.path = [
            localToWorld(sample.lat, sample.lng, boardAlt, boardHeading, foilPitchRad, -1.6, 0, 0.04),
            localToWorld(sample.lat, sample.lng, boardAlt, boardHeading, foilPitchRad, 2.45, 0, 0.04),
          ];

          frontWingElRef.current.path = FRONT_WING_LOCAL.map(([fwd, right]) =>
            localToWorld(
              sample.lat,
              sample.lng,
              boardAlt,
              boardHeading,
              foilPitchRad,
              fwd,
              right,
              -1.6,
            ),
          );
          frontWingElRef.current.outerColor =
            pulseIntensity > 0.3 ? alphaHex(pHex, 0.95) : '#0284c7ee';
          frontWingElRef.current.strokeColor =
            pulseIntensity > 0.3 ? '#ffffffff' : '#38bdf8ff';

          frontWingSparElRef.current.path = FRONT_WING_SPAR_LOCAL.map(([fwd, right]) =>
            localToWorld(
              sample.lat,
              sample.lng,
              boardAlt,
              boardHeading,
              foilPitchRad,
              fwd,
              right,
              -1.6,
            ),
          );
          frontWingSparElRef.current.strokeColor =
            pulseIntensity > 0.3 ? alphaHex(pHex, 0.98) : '#0ea5e9ee';

          stabilizerElRef.current.path = STABILIZER_LOCAL.map(([fwd, right]) =>
            localToWorld(
              sample.lat,
              sample.lng,
              boardAlt,
              boardHeading,
              foilPitchRad,
              fwd,
              right,
              -1.6,
            ),
          );

          fuselageElRef.current.path = [
            localToWorld(sample.lat, sample.lng, boardAlt, boardHeading, foilPitchRad, 0.85, 0, -1.6),
            localToWorld(
              sample.lat,
              sample.lng,
              boardAlt,
              boardHeading,
              foilPitchRad,
              -1.95,
              0,
              -1.6,
            ),
          ];

          mastElRef.current.path = [
            localToWorld(sample.lat, sample.lng, boardAlt, boardHeading, foilPitchRad, -0.15, 0, 0),
            localToWorld(
              sample.lat,
              sample.lng,
              boardAlt,
              boardHeading,
              foilPitchRad,
              -0.15,
              0,
              -1.6,
            ),
          ];

          const RIPPLE_LIFE_MS = 460;
          ripplesRef.current = ripplesRef.current.filter(
            (r) => nowMs - r.bornAtMs < RIPPLE_LIFE_MS,
          );
          const pool = ripplePoolRef.current;
          for (let i = 0; i < pool.length; i++) {
            const el = pool[i];
            const rip = ripplesRef.current[i];
            if (!rip) {
              el.strokeColor = '#22d3ee00';
              el.fillColor = '#00000000';
              continue;
            }
            const progress = Math.min(1, (nowMs - rip.bornAtMs) / RIPPLE_LIFE_MS);
            const eased = 1 - Math.pow(1 - progress, 2);
            const radius = 1.1 + eased * 3.1;
            const fade = 1 - progress;
            const hex = pumpColorHex(rip.powerW);
            el.path = makeCircleRing(rip.lat, rip.lng, radius, baseEle + 0.35, 22);
            el.strokeColor = alphaHex(hex, fade * 0.85);
            el.fillColor = '#00000000';
            el.strokeWidth = 2 + fade * 2.2;
          }

          const trailPool = trailPoolRef.current;
          if (trailPool.length > 0 && (forced || nowMs - lastTrailUpdateMs > 65)) {
            lastTrailUpdateMs = nowMs;
            const model = trailModelRef.current;
            const segs = model.segments;
            const mapElForTrail = mapElRef.current;

            const tipPoint = {
              lat: sample.lat,
              lng: sample.lng,
              altitude: Math.max(baseEle + 0.4, boardAlt - 1.6),
            };
            const fallbackTwoPt = [model.trailCoords[0] ?? tipPoint, tipPoint];

            // Lazily expand pool if a long run needs more than INITIAL_TRAIL_POOL_SIZE segments
            while (trailPool.length < segs.length && mapElForTrail && maps3dLib) {
              const extraEl = new maps3dLib.Polyline3DElement({
                path: fallbackTwoPt,
                strokeColor: '#22d3eeff',
                outerColor: '#22d3ee66',
                outerWidth: 0.25,
                strokeWidth: 6,
                altitudeMode: 'ABSOLUTE',
                extruded: true,
                drawsOccludedSegments: true,
              });
              trailPool.push(extraEl);
            }

            const attachTrailEl = (el: InstanceType<Maps3DLib['Polyline3DElement']>) => {
              if (!mapElForTrail || el.parentNode === mapElForTrail) return;
              const insertBeforeEl = frontWingSparElRef.current;
              if (insertBeforeEl && insertBeforeEl.parentNode === mapElForTrail) {
                mapElForTrail.insertBefore(el, insertBeforeEl);
              } else {
                mapElForTrail.append(el);
              }
            };

            const detachTrailEl = (el: InstanceType<Maps3DLib['Polyline3DElement']>) => {
              if (el.parentNode) {
                el.remove();
              }
            };

            const needsFullReset =
              model !== lastTrailModel || sample.pointIdx < lastTrailPointIdx || forced;
            let newFinalizedCount = needsFullReset ? 0 : lastTrailFinalizedCount;

            let activePoolUsed = 0;
            for (let s = 0; s < segs.length; s++) {
              const seg = segs[s];
              if (seg.startIdx > sample.pointIdx) break;
              const el = trailPool[s];
              if (!el) break;

              const strokeCol = alphaHex(seg.color, 1);
              const outerCol = alphaHex(seg.color, 0.42);

              if (seg.endIdx <= sample.pointIdx) {
                const segPts = model.trailCoords.slice(seg.startIdx, seg.endIdx + 1);
                if (segPts.length >= 2) {
                  if (needsFullReset || s >= lastTrailFinalizedCount) {
                    el.strokeColor = strokeCol;
                    el.outerColor = outerCol;
                    el.path = segPts;
                  }
                  attachTrailEl(el);
                  activePoolUsed = s + 1;
                } else {
                  detachTrailEl(el);
                }
                newFinalizedCount = s + 1;
              } else {
                const segPts = model.trailCoords.slice(seg.startIdx, sample.pointIdx + 1);
                segPts.push(tipPoint);
                if (segPts.length >= 2) {
                  el.strokeColor = strokeCol;
                  el.outerColor = outerCol;
                  el.path = segPts;
                  attachTrailEl(el);
                  activePoolUsed = s + 1;
                } else {
                  detachTrailEl(el);
                }
                break;
              }
            }

            for (let k = activePoolUsed; k < trailPool.length; k++) {
              detachTrailEl(trailPool[k]);
            }

            lastTrailModel = model;
            lastTrailPointIdx = sample.pointIdx;
            lastTrailFinalizedCount = newFinalizedCount;
          }

          // Mellow exponential gimbal camera across all modes; pauses cleanly for touch inspection
          const finAnim = finishOverviewAnimRef.current;
          const userAdjustingFixed =
            cameraModeRef.current === 'fixed' && !effectivePlaying && fixedEyeEditedRef.current;
          if (finAnim && !userAdjustingFixed) {
            // Compute overview target using 'normal' (mid) zoom factor
            const rect = containerRef.current?.getBoundingClientRect();
            const viewH = rect && rect.height > 0 ? rect.height : 600;
            const aspect = rect && rect.height > 0 ? rect.width / rect.height : 0.9;

            const topRect = topHudOverlayRef.current?.getBoundingClientRect();
            const rawTopSafePx =
              rect && topRect && topRect.height > 0
                ? Math.max(24, topRect.bottom - rect.top + 12)
                : 72;

            const telRect = telemetryOverlayRef.current?.getBoundingClientRect();
            const rawBottomSafePx =
              rect && telRect && telRect.height > 0
                ? Math.max(36, rect.bottom - telRect.top + 20)
                : 36;

            const topSafePx = Math.min(rawTopSafePx, viewH * 0.28);
            const bottomSafePx = Math.min(rawBottomSafePx, viewH * 0.62);
            let vTop = 1 - (2 * topSafePx) / viewH;
            let vBot = -1 + (2 * bottomSafePx) / viewH;
            if (vTop - vBot < 0.28) {
              const mid = Math.min(0.72, Math.max(-0.5, (vTop + vBot) / 2));
              vTop = Math.min(0.92, mid + 0.14);
              vBot = Math.max(-0.92, mid - 0.14);
            }

            const tiltDeg = 44;
            const tiltRad = (tiltDeg * Math.PI) / 180;
            const cosT = Math.cos(tiltRad);
            const sinT = Math.sin(tiltRad);
            const tanHalfV = Math.tan((17.5 * Math.PI) / 180);
            const groundKAtV = (v: number) =>
              (v * tanHalfV) / Math.max(0.18, cosT - v * tanHalfV * sinT);

            const kTop = groundKAtV(vTop);
            const kBot = groundKAtV(vBot);
            const kSpan = Math.max(0.16, kTop - kBot);
            const kMid = (kTop + kBot) / 2;
            const horizScaleAtBot = cosT / Math.max(0.18, cosT - vBot * tanHalfV * sinT);

            const b = runBoundsRef.current;
            const rangeH =
              ((b.spanEastM / 2) / (tanHalfV * Math.max(0.45, aspect) * horizScaleAtBot)) * 1.26;
            const rangeV = (b.spanNorthM / kSpan) * 1.38;
            const fitRange = Math.max(95, Math.ceil(Math.max(rangeH, rangeV)));
            const targetRange = fitRange * CAMERA_ZOOM_FACTOR.normal;
            const targetHeading = 0;
            const targetLat = b.centerLat - (kMid * targetRange) / 111320;
            const targetLng = b.centerLng;
            const targetAlt = baseElevationRef.current + 1.5;
            const targetTilt = tiltDeg;

            const tRaw = Math.min(1, Math.max(0, (nowMs - finAnim.startMs) / 1000));
            const ease =
              tRaw < 0.5 ? 4 * tRaw * tRaw * tRaw : 1 - Math.pow(-2 * tRaw + 2, 3) / 2;

            smoothCamLatRef.current = finAnim.fromLat + (targetLat - finAnim.fromLat) * ease;
            smoothCamLngRef.current = finAnim.fromLng + (targetLng - finAnim.fromLng) * ease;
            smoothCamAltRef.current = finAnim.fromAlt + (targetAlt - finAnim.fromAlt) * ease;
            smoothCamTiltRef.current = finAnim.fromTilt + (targetTilt - finAnim.fromTilt) * ease;
            smoothCamRangeRef.current =
              finAnim.fromRange + (targetRange - finAnim.fromRange) * ease;
            const curHeading = lerpAngleDeg(finAnim.fromHeading, targetHeading, ease);
            lastAppliedHeadingRef.current = curHeading;

            mapEl.center = {
              lat: smoothCamLatRef.current,
              lng: smoothCamLngRef.current,
              altitude: smoothCamAltRef.current,
            };
            mapEl.heading = curHeading;
            mapEl.tilt = smoothCamTiltRef.current;
            mapEl.range = smoothCamRangeRef.current;

            if (tRaw >= 1) {
              finishOverviewAnimRef.current = null;
            }
          } else if (
            !userAdjustingFixed &&
            (effectivePlaying ||
              forceCameraUpdate ||
              snapCameraRef.current ||
              (!holdPlaybackRef.current && cameraModeRef.current === 'orbit'))
          ) {
            const mode = cameraModeRef.current;
            const zoomFactor = CAMERA_ZOOM_FACTOR[cameraZoomRef.current];

            if (mode === 'fixed') {
              const eye = fixedEyeRef.current ?? getDefaultFixedEye();
              if (!fixedEyeRef.current) fixedEyeRef.current = eye;
              const targetLat = sample.lat;
              const targetLng = sample.lng;
              const targetAlt = baseElevationRef.current + FIXED_TARGET_HEIGHT_M;

              if (snapCameraRef.current || (forceCameraUpdate && !effectivePlaying)) {
                smoothCamLatRef.current = targetLat;
                smoothCamLngRef.current = targetLng;
                smoothCamAltRef.current = targetAlt;
                snapCameraRef.current = false;
              } else {
                const aimAlpha = dampFactor(2.4 * rateScale, dtSec);
                smoothCamLatRef.current += (targetLat - smoothCamLatRef.current) * aimAlpha;
                smoothCamLngRef.current += (targetLng - smoothCamLngRef.current) * aimAlpha;
                smoothCamAltRef.current += (targetAlt - smoothCamAltRef.current) * aimAlpha;
              }

              const aim = computeFixedAimFromEye(
                eye,
                smoothCamLatRef.current,
                smoothCamLngRef.current,
                smoothCamAltRef.current,
                lastFixedHeadingRef.current,
              );
              lastFixedHeadingRef.current = aim.heading;
              lastAppliedHeadingRef.current = aim.heading;
              smoothCamTiltRef.current = aim.tilt;
              smoothCamRangeRef.current = aim.range;

              mapEl.center = {
                lat: smoothCamLatRef.current,
                lng: smoothCamLngRef.current,
                altitude: smoothCamAltRef.current,
              };
              mapEl.heading = aim.heading;
              mapEl.tilt = aim.tilt;
              mapEl.range = aim.range;
            } else {
              let targetLat = sample.lat;
              let targetLng = sample.lng;
              let targetAlt = baseElevationRef.current + 2.0;
              let targetHeading = (smoothCameraHeadingRef.current + 16) % 360;
              let targetTilt = 64;
              let targetRange = 46 * zoomFactor;

              if (mode === 'chase') {
                targetHeading = (smoothCameraHeadingRef.current + 16) % 360;
                targetTilt = 64;
                targetRange = 46 * zoomFactor;
              } else if (mode === 'side') {
                targetHeading = (smoothCameraHeadingRef.current + 82) % 360;
                targetTilt = 71;
                targetRange = 38 * zoomFactor;
              } else if (mode === 'overview') {
                // Static North-up framing of the entire run track, keeping it cleanly inside the
                // unobstructed area between the top HUD and the bottom telemetry/graph overlay.
                const rect = containerRef.current?.getBoundingClientRect();
                const viewH = rect && rect.height > 0 ? rect.height : 600;
                const aspect = rect && rect.height > 0 ? rect.width / rect.height : 0.9;

                const topRect = topHudOverlayRef.current?.getBoundingClientRect();
                const rawTopSafePx =
                  rect && topRect && topRect.height > 0
                    ? Math.max(24, topRect.bottom - rect.top + 12)
                    : 72;

                const telRect = telemetryOverlayRef.current?.getBoundingClientRect();
                const rawBottomSafePx =
                  rect && telRect && telRect.height > 0
                    ? Math.max(36, rect.bottom - telRect.top + 20)
                    : 36;

                const topSafePx = Math.min(rawTopSafePx, viewH * 0.28);
                const bottomSafePx = Math.min(rawBottomSafePx, viewH * 0.62);
                let vTop = 1 - (2 * topSafePx) / viewH;
                let vBot = -1 + (2 * bottomSafePx) / viewH;
                if (vTop - vBot < 0.28) {
                  const mid = Math.min(0.72, Math.max(-0.5, (vTop + vBot) / 2));
                  vTop = Math.min(0.92, mid + 0.14);
                  vBot = Math.max(-0.92, mid - 0.14);
                }

                const tiltDeg = 44;
                const tiltRad = (tiltDeg * Math.PI) / 180;
                const cosT = Math.cos(tiltRad);
                const sinT = Math.sin(tiltRad);
                const tanHalfV = Math.tan((17.5 * Math.PI) / 180);
                const groundKAtV = (v: number) =>
                  (v * tanHalfV) / Math.max(0.18, cosT - v * tanHalfV * sinT);

                const kTop = groundKAtV(vTop);
                const kBot = groundKAtV(vBot);
                const kSpan = Math.max(0.16, kTop - kBot);
                const kMid = (kTop + kBot) / 2;
                const horizScaleAtBot = cosT / Math.max(0.18, cosT - vBot * tanHalfV * sinT);

                const b = runBoundsRef.current;
                const rangeH =
                  ((b.spanEastM / 2) / (tanHalfV * Math.max(0.45, aspect) * horizScaleAtBot)) *
                  1.26;
                const rangeV = (b.spanNorthM / kSpan) * 1.38;
                const fitRange = Math.max(95, Math.ceil(Math.max(rangeH, rangeV)));
                targetRange = fitRange * zoomFactor;
                targetHeading = 0;
                // Shift camera look-at South so the track lifts North into the safe band above the graph
                targetLat = b.centerLat - (kMid * targetRange) / 111320;
                targetLng = b.centerLng;
                targetAlt = baseElevationRef.current + 1.5;
                targetTilt = tiltDeg;
              } else {
                orbitOffsetRef.current = (orbitOffsetRef.current + dtSec * 16) % 360;
                targetHeading = (smoothCameraHeadingRef.current + orbitOffsetRef.current) % 360;
                targetTilt = 63;
                targetRange = 56 * zoomFactor;
              }

              if (snapCameraRef.current || (forceCameraUpdate && !effectivePlaying)) {
                smoothCamLatRef.current = targetLat;
                smoothCamLngRef.current = targetLng;
                smoothCamAltRef.current = targetAlt;
                smoothCamTiltRef.current = targetTilt;
                smoothCamRangeRef.current = targetRange;
                snapCameraRef.current = false;
              } else {
                const posAlpha = dampFactor(mode === 'overview' ? 3.2 : 2.8 * rateScale, dtSec);
                const optAlpha = dampFactor(3.8, dtSec);
                smoothCamLatRef.current += (targetLat - smoothCamLatRef.current) * posAlpha;
                smoothCamLngRef.current += (targetLng - smoothCamLngRef.current) * posAlpha;
                smoothCamAltRef.current += (targetAlt - smoothCamAltRef.current) * optAlpha;
                smoothCamTiltRef.current += (targetTilt - smoothCamTiltRef.current) * optAlpha;
                smoothCamRangeRef.current += (targetRange - smoothCamRangeRef.current) * optAlpha;
              }

              lastAppliedHeadingRef.current = targetHeading;
              mapEl.center = {
                lat: smoothCamLatRef.current,
                lng: smoothCamLngRef.current,
                altitude: smoothCamAltRef.current,
              };
              mapEl.heading = targetHeading;
              mapEl.tilt = smoothCamTiltRef.current;
              mapEl.range = smoothCamRangeRef.current;
            }
          }
        }
        forceCameraUpdateRef.current = false;
        forceRenderFrameRef.current = false;
      }

      if (forceHudSync || (effectivePlaying && nowMs - lastHudUpdateMs > 55)) {
        lastHudUpdateMs = nowMs;
        const isEnd = relSecRef.current >= runDurationSec - 0.05;
        const curSpeedBlock = isEnd ? -2 : Math.floor(relSecRef.current);
        if (forceHudSync || curSpeedBlock !== lastSpeedBlock) {
          lastSpeedBlock = curSpeedBlock;
          const speedSec = isEnd ? relSecRef.current : curSpeedBlock;
          const speedSample = isEnd ? sample : sampleAt(speedSec);
          cachedSpeedMs = sampleRollingAvgAt(speedSec, speedSample).speedMs;
        }
        const curBlock = isEnd ? -2 : Math.floor(relSecRef.current / 2);
        if (forceHudSync || curBlock !== lastTelemetryBlock) {
          lastTelemetryBlock = curBlock;
          const blockSec = isEnd ? relSecRef.current : curBlock * 2;
          const blockSample = isEnd ? sample : sampleAt(blockSec);
          cachedTelemetry = sampleRollingAvgAt(blockSec, blockSample);
        }
        const speedDeltaMsPerPump =
          isPumping || cachedTelemetry.cadenceSpm >= 30
            ? samplePumpSpeedDeltaAt(relSecRef.current, sample)
            : null;
        setHud({
          elapsedSec: sample.elapsedSec,
          distM: sample.distM,
          speedMs: cachedSpeedMs,
          telemetrySpeedMs: cachedTelemetry.speedMs,
          speedDeltaMsPerPump,
          cadenceSpm: cachedTelemetry.cadenceSpm,
          powerW: cachedTelemetry.powerW,
          visualPowerW,
          hrBpm: cachedTelemetry.hrBpm,
          pumpCount: pumpCountRef.current,
          pumpPulseIntensity: pulseIntensity,
          foilWaveNorm,
        });
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [
    maps3dLib,
    is2DFallback,
    runPoints,
    runDurationSec,
    sampleAt,
    sampleRollingAvgAt,
    samplePumpSpeedDeltaAt,
    sampleCumulativePumpsAt,
    totalEstimatedPumps,
    playPumpSound,
    hasMeasuredCadence,
    hasMeasuredPower,
    getDefaultFixedEye,
  ]);

  const handleTogglePlay = () => {
    if (!isPlayingRef.current) {
      commitPausedFixedEyeIfEdited();
    }
    if (!isPlayingRef.current && relSecRef.current >= runDurationSec - 0.05) {
      // Restart cleanly from 0:00 when pressing Play after run finished
      finishOverviewAnimRef.current = null;
      relSecRef.current = 0;
      pumpPhaseRef.current = 0;
      lastPumpStrokeRef.current = 0;
      pumpCountRef.current = 0;
      lastPumpFlashAtRef.current = 0;
      ripplesRef.current = [];
      const initHead = pointHeadings[0] ?? 0;
      smoothBoardHeadingRef.current = initHead;
      smoothCameraHeadingRef.current = initHead;
      smoothOverviewHeadingRef.current = initHead;
      if (cameraModeRef.current !== 'fixed') {
        snapCameraRef.current = true;
      }
      forceRenderFrameRef.current = true;
      setHasFinished(false);
      setIsPlaying(true);
      return;
    }
    finishOverviewAnimRef.current = null;
    setIsPlaying((p) => !p);
  };

  const handleScrub = (nextSec: number) => {
    finishOverviewAnimRef.current = null;
    commitPausedFixedEyeIfEdited();
    const clamped = Math.max(0, Math.min(runDurationSec, nextSec));
    relSecRef.current = clamped;
    const isEnd = clamped >= runDurationSec - 0.05;
    const cumPhase = isEnd ? totalEstimatedPumps : sampleCumulativePumpsAt(clamped);
    const estPumps = isEnd ? totalEstimatedPumps : Math.min(totalEstimatedPumps, Math.floor(cumPhase));
    pumpPhaseRef.current = cumPhase;
    lastPumpStrokeRef.current = estPumps;
    pumpCountRef.current = estPumps;
    lastPumpFlashAtRef.current = 0;
    ripplesRef.current = [];
    forceCameraUpdateRef.current = true;
    forceRenderFrameRef.current = true;
    setHasFinished(isEnd);
    const sample = sampleAt(clamped);
    const speedSec = isEnd ? clamped : Math.floor(clamped);
    const speedSample = isEnd ? sample : sampleAt(speedSec);
    const speedAvg = sampleRollingAvgAt(speedSec, speedSample);
    const blockSec = isEnd ? clamped : Math.floor(clamped / 2) * 2;
    const blockSample = isEnd ? sample : sampleAt(blockSec);
    const avg = sampleRollingAvgAt(blockSec, blockSample);
    const instantCad = hasMeasuredCadence
      ? sample.cadenceSpm
      : estimatePumpCadenceSpm(sample.speedMs, sample.accelMs2);
    setHud({
      elapsedSec: sample.elapsedSec,
      distM: sample.distM,
      speedMs: speedAvg.speedMs,
      telemetrySpeedMs: avg.speedMs,
      speedDeltaMsPerPump:
        instantCad >= 30 || avg.cadenceSpm >= 30
          ? samplePumpSpeedDeltaAt(clamped, sample)
          : null,
      cadenceSpm: avg.cadenceSpm,
      powerW: avg.powerW,
      visualPowerW: hasMeasuredPower
        ? sample.powerW
        : estimateVisualPowerW(sample.speedMs, sample.accelMs2),
      hrBpm: avg.hrBpm,
      pumpCount: estPumps,
      pumpPulseIntensity: 0,
      foilWaveNorm: 0,
    });
  };

  const scrubChartAtClientX = (clientX: number, fallbackEl: HTMLElement) => {
    if (runDurationSec <= 0) return;
    const rect = (chartPlotRef.current ?? fallbackEl).getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    handleScrub(frac * runDurationSec);
  };

  const handleChartPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    chartScrubPointerIdRef.current = e.pointerId;
    setIsChartScrubbing(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unavailable
    }
    scrubChartAtClientX(e.clientX, e.currentTarget);
  };

  const handleChartPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (chartScrubPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    scrubChartAtClientX(e.clientX, e.currentTarget);
  };

  const handleChartPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (chartScrubPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    chartScrubPointerIdRef.current = null;
    setIsChartScrubbing(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const handleReset = () => {
    finishOverviewAnimRef.current = null;
    commitPausedFixedEyeIfEdited();
    relSecRef.current = 0;
    pumpPhaseRef.current = 0;
    lastPumpStrokeRef.current = 0;
    pumpCountRef.current = 0;
    lastPumpFlashAtRef.current = 0;
    ripplesRef.current = [];
    const initHead = pointHeadings[0] ?? 0;
    smoothBoardHeadingRef.current = initHead;
    smoothCameraHeadingRef.current = initHead;
    smoothOverviewHeadingRef.current = initHead;
    if (cameraModeRef.current !== 'fixed') {
      snapCameraRef.current = true;
    }
    forceRenderFrameRef.current = true;
    setHasFinished(false);
    setIsPlaying(true);
  };

  const handleResetFixedCamera = () => {
    finishOverviewAnimRef.current = null;
    fixedHeightPresetRef.current = 'low';
    setFixedHeightPreset('low');
    fixedEyeRef.current = getDefaultFixedEye();
    fixedEyeEditedRef.current = false;
    setHasCustomFixedEye(false);
    snapCameraRef.current = true;
    forceRenderFrameRef.current = true;
  };

  const handleCycleFixedHeight = () => {
    finishOverviewAnimRef.current = null;
    commitPausedFixedEyeIfEdited();
    const curIdx = FIXED_HEIGHT_ORDER.indexOf(fixedHeightPresetRef.current);
    const next = FIXED_HEIGHT_ORDER[(curIdx + 1) % FIXED_HEIGHT_ORDER.length];
    fixedHeightPresetRef.current = next;
    setFixedHeightPreset(next);
    const currentEye = fixedEyeRef.current ?? getDefaultFixedEye();
    fixedEyeRef.current = {
      lat: currentEye.lat,
      lng: currentEye.lng,
      altitude: baseElevationRef.current + FIXED_EYE_HEIGHT_PRESET_M[next],
    };
    fixedEyeEditedRef.current = false;
    snapCameraRef.current = true;
    forceRenderFrameRef.current = true;
  };

  const handleMapUserInteract = () => {
    finishOverviewAnimRef.current = null;
    if (cameraModeRef.current === 'fixed' && !isPlayingRef.current) {
      fixedEyeEditedRef.current = true;
      setHasCustomFixedEye(true);
    }
  };

  const liveGlide =
    hud.cadenceSpm >= 30 && hud.telemetrySpeedMs >= 1.2
      ? ((hud.telemetrySpeedMs * 60) / hud.cadenceSpm).toFixed(2)
      : '-';

  const progressPct =
    runDurationSec > 0 ? Math.max(0, Math.min(100, (hud.elapsedSec / runDurationSec) * 100)) : 0;

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden bg-[#060d18]">
      {/* Click-outside backdrop for any open Run / Camera / Speed dropdown */}
      {openMenu !== null && (
        <div
          className="fixed inset-0 z-30"
          aria-hidden="true"
          onClick={() => setOpenMenu(null)}
        />
      )}

      {/* Top 1-Row Selector Bar: Run Dropdown + Camera Dropdown (hidden in clean fullscreen) */}
      {!cleanFullscreen && (
        <div
          className={`relative shrink-0 border-b border-slate-800/70 bg-[#060d18] px-3 py-2 sm:px-4 ${
            openMenu === 'run' || openMenu === 'camera' ? 'z-40' : 'z-20'
          }`}
        >
          <div
            className={`mx-auto grid max-w-4xl gap-2 ${
              cameraMode === 'fixed' && !is2DFallback
                ? 'grid-cols-[1fr_1fr_auto_auto]'
                : 'grid-cols-[1fr_1fr_auto]'
            }`}
          >
            {/* Run Selector Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'run' ? null : 'run'))}
                aria-expanded={openMenu === 'run'}
                aria-haspopup="listbox"
                aria-label={t.selectRunLabel}
                className={`flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl border px-3 text-sm font-bold transition active:scale-[0.98] ${
                  openMenu === 'run'
                    ? 'border-cyan-400 bg-cyan-950/60 text-cyan-200 shadow-sm shadow-cyan-500/20'
                    : 'border-cyan-400/55 bg-cyan-950/30 text-cyan-300 shadow-[inset_0_1px_0_rgba(34,211,238,0.16)] hover:border-cyan-400/80 hover:bg-cyan-950/50'
                }`}
              >
                <span className="truncate">Run {activeRunPosition}</span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-cyan-300/85 transition-transform duration-150 ${
                    openMenu === 'run' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {openMenu === 'run' && (
                <div
                  role="listbox"
                  aria-label={t.selectRunLabel}
                  className="absolute left-0 top-full z-40 mt-1.5 w-[min(calc(100vw-1.5rem),21rem)] overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 shadow-2xl shadow-black/80 backdrop-blur-xl"
                >
                  <div className="max-h-[min(56dvh,20rem)] space-y-1 overflow-y-auto p-1.5">
                    {(() => {
                      const bestDurationSec = selectableRuns.reduce(
                        (max, run) => Math.max(max, run.durationSec),
                        0,
                      );
                      const bestDistanceM = selectableRuns.reduce(
                        (max, run) => Math.max(max, run.distanceM),
                        0,
                      );
                      return selectableRuns.map((r, i) => {
                        const active = r.index === activeRun?.index;
                        const isBestTime =
                          bestDurationSec > 0 && r.durationSec >= bestDurationSec - 0.05;
                        const isBestDist =
                          bestDistanceM > 0 && r.distanceM >= bestDistanceM - 0.5;
                        return (
                          <button
                            key={r.index}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => {
                              onSelectRun(r.index);
                              setOpenMenu(null);
                            }}
                            className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition ${
                              active
                                ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-400/45'
                                : 'text-slate-200 hover:bg-slate-800/80'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="shrink-0 text-sm font-bold">Run {i + 1}</span>
                              {!r.isFlight && (
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400">
                                  {t.attemptTag}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="flex items-center gap-1.5 text-xs tabular-nums text-slate-400">
                                <span
                                  className={
                                    isBestTime
                                      ? 'rounded-md bg-amber-400/20 px-1.5 py-0.5 text-sm font-extrabold text-amber-300 ring-1 ring-amber-400/50'
                                      : undefined
                                  }
                                >
                                  {formatDurationCompact(r.durationSec)}
                                </span>
                                <span className="text-slate-500">·</span>
                                <span
                                  className={
                                    isBestDist
                                      ? 'rounded-md bg-amber-400/20 px-1.5 py-0.5 text-sm font-extrabold text-amber-300 ring-1 ring-amber-400/50'
                                      : undefined
                                  }
                                >
                                  {formatDistance(r.distanceM)}
                                </span>
                              </span>
                              {active && <Check className="h-4 w-4 shrink-0 text-cyan-400" />}
                            </div>
                          </button>
                        );
                      });
                    })()}
                  </div>

                  {hasShortAttempts && (
                    <div className="border-t border-slate-800 bg-slate-950/70 px-3 py-2">
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={showAttempts}
                          onChange={(e) => setShowAttempts(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                        />
                        <span>
                          {t.showAttempts} ({session.runs.length})
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Camera Angle Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'camera' ? null : 'camera'))}
                aria-expanded={openMenu === 'camera'}
                aria-haspopup="listbox"
                aria-label={t.selectCameraLabel}
                className={`flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl border px-3 text-sm font-bold transition active:scale-[0.98] ${
                  openMenu === 'camera'
                    ? 'border-slate-500 bg-slate-800/95 text-white shadow-sm'
                    : 'border-slate-700/80 bg-slate-900/80 text-slate-100 hover:border-slate-500/80 hover:bg-slate-800/85'
                }`}
              >
                <Camera className="h-4 w-4 shrink-0 text-slate-300" />
                <span className="truncate">{cameraLabels[cameraMode]}</span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150 ${
                    openMenu === 'camera' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {openMenu === 'camera' && (
                <div
                  role="listbox"
                  aria-label={t.selectCameraLabel}
                  className="absolute left-1/2 top-full z-40 mt-1.5 w-[min(calc(100vw-1.5rem),19rem)] -translate-x-1/2 space-y-1 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 p-1.5 shadow-2xl shadow-black/80 backdrop-blur-xl"
                >
                  {(Object.keys(cameraLabels) as CameraMode[]).map((mode) => {
                    const active = cameraMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          finishOverviewAnimRef.current = null;
                          fixedEyeEditedRef.current = false;
                          if (mode === 'fixed' && !fixedEyeRef.current) {
                            fixedEyeRef.current = getDefaultFixedEye();
                          }
                          snapCameraRef.current = true;
                          setCameraMode(mode);
                          forceRenderFrameRef.current = true;
                          setOpenMenu(null);
                        }}
                        className={`flex min-h-[46px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition ${
                          active
                            ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-400/45'
                            : 'text-slate-200 hover:bg-slate-800/80'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-bold leading-tight">
                            {cameraLabels[mode]}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-slate-400">
                            {cameraDescs[mode]}
                          </div>
                        </div>
                        {active && <Check className="h-4 w-4 shrink-0 text-cyan-400" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {cameraMode === 'fixed' && !is2DFallback && (
              <button
                type="button"
                onClick={handleCycleFixedHeight}
                aria-label={
                  lang === 'ja'
                    ? `固定視点のカメラ高度を切替（現在: ${fixedHeightPreset === 'low' ? '低' : fixedHeightPreset === 'mid' ? '中' : '高'}）`
                    : `Cycle fixed camera altitude (current: ${fixedHeightPreset === 'low' ? 'Low' : fixedHeightPreset === 'mid' ? 'Mid' : 'High'})`
                }
                title={
                  lang === 'ja'
                    ? `カメラ高度を切替（低 4m / 中 12m / 高 28m）`
                    : `Cycle camera altitude (Low 4m / Mid 12m / High 28m)`
                }
                className={`flex h-10 shrink-0 items-center justify-center gap-1 rounded-2xl border px-2.5 text-xs font-bold transition active:scale-[0.98] sm:px-3 sm:text-sm ${
                  fixedHeightPreset === 'low'
                    ? 'border-slate-700/80 bg-slate-900/80 text-slate-200 hover:border-slate-500/80 hover:bg-slate-800/85'
                    : 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200 shadow-sm shadow-cyan-500/20 hover:bg-cyan-500/25'
                }`}
              >
                <ArrowUpDown className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">
                  {fixedHeightPreset === 'low'
                    ? lang === 'ja'
                      ? '低'
                      : 'Low'
                    : fixedHeightPreset === 'mid'
                      ? lang === 'ja'
                        ? '中'
                        : 'Mid'
                      : lang === 'ja'
                        ? '高'
                        : 'High'}
                </span>
              </button>
            )}

            {/* Telemetry / Stats Overlay Toggle Button */}
            <button
              type="button"
              onClick={() => setOverlayMode((m) => (m === 'stats' ? 'telemetry' : 'stats'))}
              aria-pressed={overlayMode === 'stats'}
              aria-label={
                overlayMode === 'stats'
                  ? lang === 'ja'
                    ? 'テレメトリー表示に切替'
                    : 'Switch to Telemetry view'
                  : lang === 'ja'
                    ? 'スタッツ表示に切替'
                    : 'Switch to Stats view'
              }
              title={
                overlayMode === 'stats'
                  ? lang === 'ja'
                    ? 'テレメトリー表示'
                    : 'Telemetry'
                  : lang === 'ja'
                    ? 'スタッツ表示'
                    : 'Stats'
              }
              className={`flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-2xl border px-3 text-xs font-bold transition active:scale-[0.98] sm:text-sm ${
                overlayMode === 'stats'
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 shadow-sm shadow-cyan-500/20'
                  : 'border-slate-700/80 bg-slate-900/80 text-slate-200 hover:border-slate-500/80 hover:bg-slate-800/85'
              }`}
            >
              {overlayMode === 'stats' ? (
                <>
                  <Activity className="h-4 w-4 shrink-0 text-cyan-300" />
                  <span className="whitespace-nowrap">{lang === 'ja' ? 'テレメトリー' : 'Live'}</span>
                </>
              ) : (
                <>
                  <BarChart3 className="h-4 w-4 shrink-0 text-slate-300" />
                  <span className="whitespace-nowrap">{lang === 'ja' ? 'スタッツ' : 'Stats'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Hero 3D / 2D Fallback Viewport */}
      {webglError && !is2DFallback ? (
        <div
          role="alert"
          className="flex min-h-[300px] flex-1 flex-col items-center justify-center gap-2 bg-[#060d18] p-6 text-center"
        >
          <p className="text-base font-semibold text-amber-300">{t.mapLoadErrorTitle}</p>
          <p className="max-w-md text-sm text-slate-400">{webglError}</p>
        </div>
      ) : (
        <div className="relative min-h-[200px] w-full flex-1 bg-[#060d18]">
          {is2DFallback ? (
            <canvas
              ref={canvas2dRef}
              className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                canvas2dDragRef.current = {
                  pointerId: e.pointerId,
                  lastX: e.clientX,
                  lastY: e.clientY,
                };
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }}
              onPointerMove={(e) => {
                const drag = canvas2dDragRef.current;
                if (!drag || drag.pointerId !== e.pointerId) return;
                const dx = e.clientX - drag.lastX;
                const dy = e.clientY - drag.lastY;
                drag.lastX = e.clientX;
                drag.lastY = e.clientY;
                const bounds = runBoundsRef.current;
                const rect = e.currentTarget.getBoundingClientRect();
                const refSpan = Math.max(30, Math.max(bounds.spanEastM, bounds.spanNorthM));
                const approxPxPerM =
                  (Math.min(rect.width, rect.height) / (refSpan * 1.25)) *
                  canvas2dViewRef.current.zoomScale;
                const metersPerPx = 1 / Math.max(0.2, approxPxPerM);
                canvas2dViewRef.current = {
                  ...canvas2dViewRef.current,
                  panEastM: canvas2dViewRef.current.panEastM - dx * metersPerPx,
                  panNorthM: canvas2dViewRef.current.panNorthM + dy * metersPerPx,
                };
                forceRenderFrameRef.current = true;
              }}
              onPointerUp={(e) => {
                if (canvas2dDragRef.current?.pointerId === e.pointerId) {
                  canvas2dDragRef.current = null;
                }
              }}
              onPointerCancel={(e) => {
                if (canvas2dDragRef.current?.pointerId === e.pointerId) {
                  canvas2dDragRef.current = null;
                }
              }}
              onWheel={(e) => {
                const factor = e.deltaY < 0 ? 1.12 : 0.89;
                canvas2dViewRef.current = {
                  ...canvas2dViewRef.current,
                  zoomScale: Math.max(
                    0.4,
                    Math.min(6.0, canvas2dViewRef.current.zoomScale * factor),
                  ),
                };
                forceRenderFrameRef.current = true;
              }}
              onDoubleClick={() => {
                canvas2dViewRef.current = { panEastM: 0, panNorthM: 0, zoomScale: 1 };
                forceRenderFrameRef.current = true;
              }}
            />
          ) : (
            <div
              ref={containerRef}
              className="h-full w-full"
              onPointerDownCapture={handleMapUserInteract}
              onTouchStartCapture={handleMapUserInteract}
              onWheelCapture={handleMapUserInteract}
              onKeyDownCapture={handleMapUserInteract}
            />
          )}

          {is2DFallback && mapsFallbackReason !== null && (
            <div className="pointer-events-none absolute inset-x-3 top-[4.4rem] z-10 flex justify-center sm:top-[4.6rem]">
              <div
                role="alert"
                className="pointer-events-auto flex max-w-md items-center gap-2 rounded-2xl border border-amber-400/45 bg-slate-950/88 px-3 py-1.5 text-xs font-medium text-amber-200 shadow-lg shadow-black/50 backdrop-blur-md"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="leading-snug">
                  {mapsFallbackReason === 'quota'
                    ? t.mapQuotaFallback2d
                    : t.mapErrorFallback2d}
                </span>
              </div>
            </div>
          )}

          {!is2DFallback && !maps3dLib && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-sm text-slate-300">
              {t.loading3d}
            </div>
          )}

          {!is2DFallback && maps3dLib && !mapReady && (
            <div
              className={`pointer-events-none absolute inset-x-0 flex justify-center ${
                showTelemetry && telemetryMetrics.speed
                  ? 'bottom-[12rem] sm:bottom-[13rem]'
                  : showTelemetry
                    ? 'bottom-[6.25rem]'
                    : 'bottom-9'
              }`}
            >
              <div className="rounded-full border border-cyan-400/40 bg-slate-950/85 px-4 py-1.5 text-xs font-semibold text-cyan-200 shadow-lg backdrop-blur-md">
                {t.preparing3d}
              </div>
            </div>
          )}

          {!is2DFallback && mapReady && cameraMode === 'fixed' && !isPlaying && !hasFinished && (
            <div
              className={`pointer-events-none absolute inset-x-3 flex justify-center ${
                showTelemetry && (telemetryMetrics.speed || (hasFinished && finalStats))
                  ? 'bottom-[12rem] sm:bottom-[13rem]'
                  : showTelemetry
                    ? 'bottom-[6.25rem]'
                    : 'bottom-9'
              }`}
            >
              <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-cyan-400/40 bg-slate-950/88 px-3 py-1.5 text-xs text-slate-100 shadow-lg backdrop-blur-md">
                <span className="flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                  <span>{t.fixedPausedHint}</span>
                </span>
                {hasCustomFixedEye && (
                  <button
                    type="button"
                    onClick={handleResetFixedCamera}
                    className="rounded-lg bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-cyan-300 transition hover:bg-slate-700 hover:text-white"
                  >
                    {t.fixedResetStart}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Top HUD Overlay Row */}
          {overlayMode === 'stats' && finalStats ? (
            <div
              ref={topHudOverlayRef}
              className="pointer-events-none absolute left-3.5 top-3.5 right-14 z-10 sm:left-5 sm:top-5"
            >
              <div className="flex flex-wrap items-center gap-2.5 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
                <span className="text-[22px] font-medium tracking-[0.06em] text-white sm:text-[28px]">
                  PUMPFOIL
                </span>
                {riderName && (
                  <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/15 bg-slate-950/45 px-2.5 py-0.5 text-xs font-bold text-white backdrop-blur-[3px] sm:text-sm">
                    <span
                      aria-hidden="true"
                      className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border-2"
                      style={{ borderColor: boardOutlineColor }}
                    >
                      <span className="h-2 w-[2px]" style={{ backgroundColor: boardCenterColor }} />
                    </span>
                    <span className="truncate">{riderName}</span>
                  </span>
                )}
              </div>

              <div className="mt-3 flex flex-col gap-2.5 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] sm:mt-4 sm:gap-3">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-white/75 sm:text-[11px]">
                    RUN DISTANCE
                  </div>
                  <div className="text-[26px] font-extrabold italic leading-tight tracking-tight tabular-nums text-white sm:text-[32px]">
                    {formatDistance(activeRun?.distanceM ?? finalStats.distanceM)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-white/75 sm:text-[11px]">
                    RUN DURATION
                  </div>
                  <div className="text-[26px] font-extrabold italic leading-tight tracking-tight tabular-nums text-white sm:text-[32px]">
                    {formatDurationHms(activeRun?.durationSec ?? finalStats.durationSec)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-white/75 sm:text-[11px]">
                    RUN AVG SPEED
                  </div>
                  <div className="text-[26px] font-extrabold italic leading-tight tracking-tight tabular-nums text-white sm:text-[32px]">
                    {convertSpeed(finalStats.avgSpeedMs, unit).toFixed(1)} {speedUnitLabel(unit)}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={topHudOverlayRef}
              className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-start justify-between gap-2"
            >
              <div className="flex min-w-0 flex-col items-start gap-1">
                {(activeRun || finalStats) && (
                  <div className="min-w-0 rounded-2xl border border-white/12 bg-slate-950/78 px-3 py-1.5 shadow-lg shadow-black/40 backdrop-blur-md">
                    <div className="flex items-baseline whitespace-nowrap text-[15px] font-extrabold leading-tight tracking-tight tabular-nums text-white sm:text-lg">
                      <span>
                        {formatDurationHms(activeRun?.durationSec ?? finalStats?.durationSec ?? 0)}
                      </span>
                      <span className="mx-1.5 text-xs font-semibold text-slate-400 sm:text-sm">/</span>
                      <span className="text-cyan-300">
                        {formatDistance(activeRun?.distanceM ?? finalStats?.distanceM ?? 0)}
                      </span>
                    </div>
                    {activeRun && (
                      <div className="mt-0.5 truncate text-[11px] tabular-nums text-slate-300 sm:text-xs">
                        {t.avgPrefix} {convertSpeed(activeRun.avgSpeedMs, unit).toFixed(1)}{' '}
                        {speedUnitLabel(unit)} ·{' '}
                        {activeRun.glideMetersPerPump > 0
                          ? `${activeRun.glideMetersPerPump.toFixed(2)} m/p`
                          : `${t.maxPrefix} ${convertSpeed(activeRun.maxSpeedMs, unit).toFixed(1)}`}
                      </div>
                    )}
                  </div>
                )}
                {riderName && (
                  <div className="flex max-w-full items-center gap-1.5 rounded-xl border border-white/12 bg-slate-950/75 px-2.5 py-1 text-xs font-bold text-white shadow-lg shadow-black/40 backdrop-blur-md">
                    <span
                      aria-hidden="true"
                      className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border-2"
                      style={{ borderColor: boardOutlineColor }}
                    >
                      <span className="h-2 w-[2px]" style={{ backgroundColor: boardCenterColor }} />
                    </span>
                    <span className="truncate">{riderName}</span>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2 rounded-2xl border border-white/12 bg-slate-950/80 px-3 py-1.5 shadow-lg shadow-black/40 backdrop-blur-md">
                <div className="relative flex h-8 w-8 items-center justify-center">
                  <span
                    className="absolute inset-0 rounded-full border-2"
                    style={{
                      borderColor: pumpColorHex(hud.visualPowerW),
                      opacity: hasFinished ? 0 : hud.pumpPulseIntensity,
                      transform: `scale(${1 + (1 - hud.pumpPulseIntensity) * 0.8})`,
                    }}
                  />
                  <div
                    className="flex h-7 w-7 items-center justify-center rounded-full"
                    style={{
                      backgroundColor:
                        hud.pumpPulseIntensity > 0.25
                          ? alphaHex(
                              pumpColorHex(hud.visualPowerW),
                              0.35 + hud.pumpPulseIntensity * 0.5,
                            )
                          : 'rgba(15, 23, 42, 0.9)',
                      transform: `translateY(${-hud.foilWaveNorm * 4}px) scale(${1 + hud.pumpPulseIntensity * 0.14})`,
                    }}
                  >
                    {hud.pumpPulseIntensity > 0.3 ? (
                      <Zap className="h-3.5 w-3.5 text-white" />
                    ) : (
                      <Waves className="h-3.5 w-3.5 text-cyan-400" />
                    )}
                  </div>
                </div>

                <div className="min-w-[5.25rem] whitespace-nowrap text-right">
                  <div className="flex items-center justify-end gap-1 text-xs font-bold leading-none">
                    <span
                      style={{
                        color: hasFinished
                          ? '#34d399'
                          : hud.pumpPulseIntensity > 0.3
                            ? pumpColorHex(hud.visualPowerW)
                            : '#38bdf8',
                      }}
                    >
                      {hasFinished
                        ? t.runFinished
                        : hud.pumpPulseIntensity > 0.3
                          ? 'PUMP!'
                          : t.gliding}
                    </span>
                    {!hasMeasuredCadence && (
                      <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-bold tracking-normal text-amber-300">
                        {t.pumpEstimatedTag}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-sm font-extrabold tabular-nums leading-none text-white">
                    {hud.pumpCount}{' '}
                    <span className="text-xs font-medium text-slate-400">
                      / {totalEstimatedPumps}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Right-Edge Vertical Thermography Trail Color Bar (tappable to cycle enabled metrics) */}
          {effectiveTrailMode !== 'solid' && (() => {
            const metricLabel =
              effectiveTrailMode === 'speed'
                ? t.hudSpeed
                : effectiveTrailMode === 'speedDelta'
                  ? t.hudSpeedDelta
                  : effectiveTrailMode === 'glide'
                    ? t.hudGlide
                    : effectiveTrailMode === 'power'
                      ? t.hudPower
                      : effectiveTrailMode === 'cadence'
                        ? t.hudCadence
                        : t.hudHr;
            let minText = '';
            let maxText = '';
            let unitSuffix = '';
            if (effectiveTrailMode === 'speed') {
              minText = convertSpeed(trailColorModel.minVal, unit).toFixed(1);
              maxText = convertSpeed(trailColorModel.maxVal, unit).toFixed(1);
              unitSuffix = speedUnitLabel(unit);
            } else if (effectiveTrailMode === 'speedDelta') {
              const hi = Math.abs(convertSpeed(trailColorModel.maxVal, unit));
              minText = `-${hi.toFixed(1)}`;
              maxText = `+${hi.toFixed(1)}`;
              unitSuffix = speedUnitLabel(unit);
            } else if (effectiveTrailMode === 'glide') {
              minText = trailColorModel.minVal.toFixed(1);
              maxText = trailColorModel.maxVal.toFixed(1);
              unitSuffix = 'm/p';
            } else if (effectiveTrailMode === 'power') {
              minText = String(Math.round(trailColorModel.minVal));
              maxText = String(Math.round(trailColorModel.maxVal));
              unitSuffix = 'W';
            } else if (effectiveTrailMode === 'cadence') {
              minText = String(Math.round(trailColorModel.minVal));
              maxText = String(Math.round(trailColorModel.maxVal));
              unitSuffix = 'spm';
            } else if (effectiveTrailMode === 'hr') {
              minText = String(Math.round(trailColorModel.minVal));
              maxText = String(Math.round(trailColorModel.maxVal));
              unitSuffix = 'bpm';
            }
            const hasBottomCards =
              showTelemetry &&
              (telemetryMetrics.speedDelta ||
                telemetryMetrics.glide ||
                telemetryMetrics.power ||
                telemetryMetrics.cadence ||
                telemetryMetrics.hr);
            const hasTopTelemetryRow =
              showTelemetry &&
              (telemetryMetrics.speed ||
                telemetryMetrics.speedDelta ||
                telemetryMetrics.glide ||
                (telemetryMetrics.power && hasMeasuredPower) ||
                telemetryMetrics.cadence ||
                (telemetryMetrics.hr && hasMeasuredHr));
            const bottomBoundClass =
              overlayMode === 'stats'
                ? 'bottom-16'
                : !showTelemetry
                  ? 'bottom-10'
                  : hasBottomCards && hasTopTelemetryRow
                    ? 'bottom-[12.5rem] sm:bottom-[13.5rem]'
                    : 'bottom-[8.25rem]';
            const canCycle = availableTrailModes.length > 1;
            if (overlayMode === 'stats') {
              return (
                <div
                  className={`pointer-events-none absolute right-3 top-14 z-10 flex flex-col items-center justify-center sm:right-5 sm:top-16 ${bottomBoundClass}`}
                >
                  <button
                    type="button"
                    onClick={handleCycleTrailColorMode}
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    aria-label={`${t.trailColorTitle}: ${metricLabel}`}
                    title={`${t.trailColorTitle}: ${metricLabel}`}
                    className={`pointer-events-auto flex flex-1 select-none flex-col items-center justify-center gap-1.5 text-center drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] transition ${
                      canCycle ? 'cursor-pointer active:scale-95' : 'cursor-default'
                    }`}
                  >
                    <span className="text-[11px] font-bold leading-none tabular-nums text-white sm:text-xs">
                      {maxText}
                    </span>
                    <span
                      aria-hidden="true"
                      className="w-2.5 flex-1 max-h-[340px] min-h-[120px] rounded-full shadow-md shadow-black/50 ring-1 ring-white/25"
                      style={{
                        background:
                          'linear-gradient(to top, #3b82f6 0%, #06b6d4 25%, #22c55e 50%, #facc15 75%, #ef4444 100%)',
                      }}
                    />
                    <span className="text-[11px] font-bold leading-none tabular-nums text-white sm:text-xs">
                      {minText}
                    </span>
                    <span className="text-[10px] font-medium leading-none text-white/80">
                      {unitSuffix}
                    </span>
                  </button>
                </div>
              );
            }
            return (
              <div
                className={`pointer-events-none absolute right-2 top-[4.75rem] flex items-center sm:right-3 ${bottomBoundClass}`}
              >
                <button
                  type="button"
                  onClick={handleCycleTrailColorMode}
                  onPointerDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  aria-label={`${t.trailColorTitle}: ${metricLabel}`}
                  title={`${t.trailColorTitle}: ${metricLabel}`}
                  className={`pointer-events-auto flex w-[50px] select-none flex-col items-center gap-1 rounded-2xl border border-white/18 bg-slate-950/42 px-1 py-2 text-center shadow-lg shadow-black/40 backdrop-blur-[3px] transition sm:w-[56px] ${
                    canCycle
                      ? 'cursor-pointer hover:border-cyan-300/50 hover:bg-slate-950/58 active:scale-95'
                      : 'cursor-default'
                  }`}
                >
                  <span className="w-full truncate text-[9.5px] font-bold leading-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] sm:text-[10px]">
                    {metricLabel}
                  </span>
                  <span className="text-[9.5px] font-bold leading-none tabular-nums text-rose-200 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                    {maxText}
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-24 w-2.5 rounded-full ring-1 ring-white/25 sm:h-28"
                    style={{
                      background:
                        'linear-gradient(to top, #3b82f6 0%, #06b6d4 25%, #22c55e 50%, #facc15 75%, #ef4444 100%)',
                    }}
                  />
                  <span className="text-[9.5px] font-bold leading-none tabular-nums text-sky-200 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                    {minText}
                  </span>
                  <span className="text-[8.5px] font-medium leading-none text-slate-300/90">
                    {unitSuffix}
                  </span>
                </button>
              </div>
            );
          })()}

          {/* Stats Overlay Bottom Summary Line (Strava-style, frameless) */}
          {overlayMode === 'stats' && finalStats && (
            <div
              ref={telemetryOverlayRef}
              role="region"
              aria-label={lang === 'ja' ? 'トータルスタッツ' : 'Total Stats'}
              className="pointer-events-none absolute inset-x-3 bottom-10 z-10 flex justify-center sm:bottom-10"
            >
              <div className="flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] font-medium tracking-wide text-white/85 drop-shadow-[0_2px_5px_rgba(0,0,0,0.95)] sm:gap-x-3 sm:text-xs">
                <span className="whitespace-nowrap">
                  <span className="mr-1 text-white/65">MAX</span>
                  <span className="font-bold tabular-nums text-white">
                    {convertSpeed(finalStats.maxSpeedMs, unit).toFixed(1)} {speedUnitLabel(unit)}
                  </span>
                </span>
                <span aria-hidden="true" className="text-white/40">
                  ·
                </span>
                <span className="whitespace-nowrap">
                  <span className="mr-1 text-white/65">GLIDE</span>
                  <span className="font-bold tabular-nums text-white">
                    {finalStats.avgGlide > 0 ? `${finalStats.avgGlide.toFixed(2)} m/p` : '-'}
                  </span>
                </span>
                <span aria-hidden="true" className="text-white/40">
                  ·
                </span>
                <span className="whitespace-nowrap">
                  <span className="mr-1 text-white/65">CADENCE</span>
                  <span className="font-bold tabular-nums text-white">
                    {Math.round(finalStats.avgCad)} spm
                  </span>
                </span>
              </div>
            </div>
          )}

          {/* Overlaid Speedometer Tachometer + Full-Run Line Chart + Frosted Glass Telemetry Card */}
          {overlayMode === 'telemetry' && showTelemetry && (() => {
            const deltaUnitVal =
              hud.speedDeltaMsPerPump !== null
                ? Math.round(convertSpeed(hud.speedDeltaMsPerPump, unit) * 10) / 10
                : null;
            const deltaText =
              deltaUnitVal === null
                ? '-'
                : deltaUnitVal > 0
                  ? `+${deltaUnitVal.toFixed(1)}`
                  : deltaUnitVal < 0
                    ? deltaUnitVal.toFixed(1)
                    : '0.0';
            const deltaColorClass =
              deltaUnitVal === null
                ? 'text-slate-400'
                : deltaUnitVal > 0
                  ? 'text-sky-300'
                  : deltaUnitVal < 0
                    ? 'text-amber-400'
                    : 'text-slate-200';

            const otherCards = [
              {
                key: 'speedDelta' as const,
                enabled: telemetryMetrics.speedDelta,
                value: deltaText,
                unitText: speedUnitLabel(unit),
                valueClass: deltaColorClass,
                label: t.hudSpeedDelta,
              },
              {
                key: 'glide' as const,
                enabled: telemetryMetrics.glide,
                value: liveGlide,
                unitText: 'm/p',
                valueClass: 'text-cyan-300',
                label: `${t.hudGlide}${!hasMeasuredCadence ? ` (${t.pumpEstimatedTag})` : ''}`,
              },
              {
                key: 'power' as const,
                enabled: telemetryMetrics.power,
                value: hasMeasuredPower ? String(Math.round(hud.powerW)) : '-',
                unitText: 'W',
                valueClass: 'text-orange-400',
                label: t.hudPower,
              },
              {
                key: 'cadence' as const,
                enabled: telemetryMetrics.cadence,
                value: `${!hasMeasuredCadence && hud.cadenceSpm > 0 ? '~' : ''}${Math.round(hud.cadenceSpm)}`,
                unitText: 'spm',
                valueClass: 'text-emerald-400',
                label: `${t.hudCadence}${!hasMeasuredCadence ? ` (${t.pumpEstimatedTag})` : ''}`,
              },
              {
                key: 'hr' as const,
                enabled: telemetryMetrics.hr,
                value: hud.hrBpm > 0 ? String(Math.round(hud.hrBpm)) : '-',
                unitText: 'bpm',
                valueClass: 'text-rose-400',
                label: t.hudHr,
              },
            ];

            const activeCards = otherCards.filter((c) => c.enabled);
            const showSpeedGauge = telemetryMetrics.speed;
            const showChartSpeed = telemetryMetrics.speed && telemetryChartModel.hasSpeed;
            const showChartDelta = telemetryMetrics.speedDelta && telemetryChartModel.hasSpeedDelta;
            const showChartGlide = telemetryMetrics.glide && telemetryChartModel.hasGlide;
            const showChartPower = telemetryMetrics.power && telemetryChartModel.hasPower;
            const showChartCadence = telemetryMetrics.cadence && telemetryChartModel.hasCadence;
            const showChartHr = telemetryMetrics.hr && telemetryChartModel.hasHr;
            const showChart =
              showChartSpeed ||
              showChartDelta ||
              showChartGlide ||
              showChartPower ||
              showChartCadence ||
              showChartHr;
            if (!showSpeedGauge && !showChart && activeCards.length === 0) return null;

            const speedUnitVal = convertSpeed(hud.speedMs, unit);
            const runMaxUnit = convertSpeed(activeRun?.maxSpeedMs ?? 5.5, unit);
            const gaugeMaxUnit =
              unit === 'kmh'
                ? Math.max(20, Math.ceil((runMaxUnit * 1.15) / 5) * 5)
                : unit === 'kt'
                  ? Math.max(12, Math.ceil((runMaxUnit * 1.15) / 2) * 2)
                  : Math.max(6, Math.ceil(runMaxUnit * 1.15));
            const speedFrac = Math.max(0, Math.min(1, speedUnitVal / Math.max(0.1, gaugeMaxUnit)));
            const tipAngle = TACH_START_DEG + TACH_SWEEP_DEG * speedFrac;
            const tipPt = polarToSvgPoint(50, 50, TACH_RADIUS, tipAngle);
            const tipColor = THERMO_COLORS[valueToThermoTier(speedFrac)];

            const maxWidthClass =
              showChart
                ? 'max-w-4xl'
                : activeCards.length === 0
                  ? 'max-w-4xl'
                  : activeCards.length === 1
                    ? 'max-w-[11rem]'
                    : activeCards.length === 2
                      ? 'max-w-xs'
                      : activeCards.length === 3
                        ? 'max-w-md'
                        : activeCards.length === 4
                          ? 'max-w-xl'
                          : 'max-w-4xl';

            return (
              <div
                ref={telemetryOverlayRef}
                className="pointer-events-none absolute inset-x-2.5 bottom-7 sm:inset-x-4"
              >
                <div className={`mx-auto flex w-full flex-col gap-2 ${maxWidthClass}`}>
                  {/* Row A: Speedometer Tachometer (Left) + Full-Run Synced Telemetry Chart (Right) */}
                  {(showSpeedGauge || showChart) && (
                    <div className="flex items-end gap-2">
                      {showSpeedGauge && (() => {
                        const isSpeedTrailActive = effectiveTrailMode === 'speed';
                        return (
                          <button
                            type="button"
                            onClick={() => onSelectTrailColorMode('speed')}
                            onPointerDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                            aria-pressed={isSpeedTrailActive}
                            aria-label={`${t.trailColorTitle}: ${t.hudSpeed}`}
                            title={`${t.trailColorTitle}: ${t.hudSpeed}`}
                            className={`pointer-events-auto relative h-[86px] w-[86px] shrink-0 cursor-pointer select-none rounded-full border bg-slate-950/78 shadow-xl shadow-black/55 backdrop-blur-md transition active:scale-95 sm:h-[96px] sm:w-[96px] ${
                              isSpeedTrailActive
                                ? 'border-cyan-300/80 ring-2 ring-cyan-400/50'
                                : 'border-white/15 hover:border-white/30'
                            }`}
                          >
                            <svg
                              viewBox="0 0 100 100"
                              className="h-full w-full overflow-visible"
                              aria-hidden="true"
                            >
                              <defs>
                                <linearGradient id="speedTachGrad" x1="0%" y1="80%" x2="100%" y2="80%">
                                  <stop offset="0%" stopColor="#3b82f6" />
                                  <stop offset="28%" stopColor="#06b6d4" />
                                  <stop offset="54%" stopColor="#22c55e" />
                                  <stop offset="78%" stopColor="#facc15" />
                                  <stop offset="100%" stopColor="#ef4444" />
                                </linearGradient>
                              </defs>

                              {/* Subtle radial tachometer tick marks */}
                              {TACH_TICKS.map((tk) => (
                                <line
                                  key={tk.k}
                                  x1={tk.x1}
                                  y1={tk.y1}
                                  x2={tk.x2}
                                  y2={tk.y2}
                                  stroke={
                                    tk.isRedline
                                      ? 'rgba(248, 113, 113, 0.72)'
                                      : tk.isMajor
                                        ? 'rgba(226, 232, 240, 0.55)'
                                        : 'rgba(148, 163, 184, 0.32)'
                                  }
                                  strokeWidth={tk.isMajor ? 1.5 : 1}
                                  strokeLinecap="round"
                                />
                              ))}

                              {/* Background 250-deg tachometer track */}
                              <path
                                d={TACH_ARC_PATH}
                                fill="none"
                                stroke="rgba(148, 163, 184, 0.22)"
                                strokeWidth={6.5}
                                strokeLinecap="round"
                              />

                              {/* Live filled thermography speed arc */}
                              <path
                                d={TACH_ARC_PATH}
                                fill="none"
                                stroke="url(#speedTachGrad)"
                                strokeWidth={6.5}
                                strokeLinecap="round"
                                strokeDasharray={TACH_ARC_LEN}
                                strokeDashoffset={TACH_ARC_LEN * (1 - speedFrac)}
                                style={{ transition: 'stroke-dashoffset 280ms ease-out' }}
                              />

                              {/* Glowing pointer dot at current speed tip */}
                              {speedFrac > 0.01 && (
                                <g>
                                  <circle
                                    cx={tipPt.x}
                                    cy={tipPt.y}
                                    r={4.6}
                                    fill={tipColor}
                                    opacity={0.45}
                                  />
                                  <circle cx={tipPt.x} cy={tipPt.y} r={2.4} fill="#ffffff" />
                                </g>
                              )}
                            </svg>

                            {/* Numeric Speed Readout Centered Inside Tachometer */}
                            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1.5">
                              <span className="text-[20px] font-extrabold leading-none tracking-tight tabular-nums text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] sm:text-[23px]">
                                {speedUnitVal.toFixed(1)}
                              </span>
                              <span className="mt-0.5 text-[10px] font-semibold leading-none text-slate-300 sm:text-[11px]">
                                {speedUnitLabel(unit)}
                              </span>
                              <span
                                className={`mt-1.5 text-[8.5px] font-bold uppercase leading-none tracking-wider sm:text-[9px] ${
                                  isSpeedTrailActive ? 'text-cyan-200' : 'text-slate-400'
                                }`}
                              >
                                {t.hudSpeed}
                              </span>
                              {isSpeedTrailActive && (
                                <span
                                  aria-hidden="true"
                                  className="mt-1 h-[2.5px] w-6 rounded-full"
                                  style={{
                                    background:
                                      'linear-gradient(to right, #3b82f6, #06b6d4, #22c55e, #facc15, #ef4444)',
                                  }}
                                />
                              )}
                            </div>
                          </button>
                        );
                      })()}

                      {/* Full-Run Telemetry Line Graph (Synced to Telemetry ON/OFF toggles, Lighter Translucent Glass, Touch/Drag Seekable) */}
                      {showChart && (
                        <div
                          role="slider"
                          aria-label={t.telemetryCardTitle}
                          aria-valuemin={0}
                          aria-valuemax={Math.round(runDurationSec)}
                          aria-valuenow={Math.round(hud.elapsedSec)}
                          onPointerDown={handleChartPointerDown}
                          onPointerMove={handleChartPointerMove}
                          onPointerUp={handleChartPointerEnd}
                          onPointerCancel={handleChartPointerEnd}
                          onLostPointerCapture={handleChartPointerEnd}
                          onTouchStart={(e) => e.stopPropagation()}
                          onTouchMove={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                          className={`pointer-events-auto flex h-[86px] min-w-0 flex-1 cursor-ew-resize select-none touch-none flex-col rounded-2xl border px-2.5 pb-1.5 pt-1.5 shadow-lg shadow-black/35 backdrop-blur-[3px] transition-colors sm:h-[96px] sm:px-3 ${
                            isChartScrubbing
                              ? 'border-cyan-300/65 bg-slate-950/48'
                              : 'border-white/15 bg-slate-950/35 hover:border-white/25'
                          }`}
                        >
                          <div className="pointer-events-none flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[8.5px] font-semibold leading-none text-slate-100 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] sm:gap-x-2.5 sm:text-[10px]">
                            {showChartSpeed && (
                              <span className="flex items-center gap-1">
                                <span className="h-[2px] w-2 rounded-full bg-white sm:w-2.5" />
                                <span>{t.hudSpeed}</span>
                              </span>
                            )}
                            {showChartDelta && (
                              <span className="flex items-center gap-1">
                                <span className="h-[2px] w-2 rounded-full bg-blue-400 sm:w-2.5" />
                                <span>{t.hudSpeedDelta}</span>
                              </span>
                            )}
                            {showChartGlide && (
                              <span className="flex items-center gap-1">
                                <span className="h-[2px] w-2 rounded-full bg-cyan-300 sm:w-2.5" />
                                <span>{t.hudGlide}</span>
                              </span>
                            )}
                            {showChartPower && (
                              <span className="flex items-center gap-1">
                                <span className="h-[2px] w-2 rounded-full bg-orange-400 sm:w-2.5" />
                                <span>{t.hudPower}</span>
                              </span>
                            )}
                            {showChartCadence && (
                              <span className="flex items-center gap-1">
                                <span className="h-[2px] w-2 rounded-full bg-emerald-400 sm:w-2.5" />
                                <span>{t.hudCadence}</span>
                              </span>
                            )}
                            {showChartHr && (
                              <span className="flex items-center gap-1">
                                <span className="h-[2px] w-2 rounded-full bg-rose-400 sm:w-2.5" />
                                <span>{t.hudHr}</span>
                              </span>
                            )}
                          </div>

                          <div
                            ref={chartPlotRef}
                            className="pointer-events-none relative mt-1 min-h-0 w-full flex-1 overflow-hidden"
                          >
                            <svg
                              viewBox="0 0 240 60"
                              preserveAspectRatio="none"
                              className="h-full w-full drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]"
                              aria-hidden="true"
                            >
                              <defs>
                                <linearGradient id="chartSpeedFill" x1="0%" y1="0%" x2="0%" y2="100%">
                                  <stop offset="0%" stopColor="#f8fafc" stopOpacity="0.14" />
                                  <stop offset="100%" stopColor="#f8fafc" stopOpacity="0" />
                                </linearGradient>
                              </defs>

                              {/* Subtle horizontal guide lines */}
                              <line
                                x1="0"
                                y1="15"
                                x2="240"
                                y2="15"
                                stroke="rgba(226, 232, 240, 0.16)"
                                strokeWidth="1"
                                strokeDasharray="3 3"
                                vectorEffect="non-scaling-stroke"
                              />
                              <line
                                x1="0"
                                y1="30"
                                x2="240"
                                y2="30"
                                stroke="rgba(226, 232, 240, 0.2)"
                                strokeWidth="1"
                                strokeDasharray="3 3"
                                vectorEffect="non-scaling-stroke"
                              />
                              <line
                                x1="0"
                                y1="45"
                                x2="240"
                                y2="45"
                                stroke="rgba(226, 232, 240, 0.16)"
                                strokeWidth="1"
                                strokeDasharray="3 3"
                                vectorEffect="non-scaling-stroke"
                              />

                              {/* Subtle speed area fill (only when Speed is enabled) */}
                              {showChartSpeed && telemetryChartModel.speedAreaPath && (
                                <path d={telemetryChartModel.speedAreaPath} fill="url(#chartSpeedFill)" />
                              )}

                              {/* Heart Rate (Rose) */}
                              {showChartHr && telemetryChartModel.hrPath && (
                                <path
                                  d={telemetryChartModel.hrPath}
                                  fill="none"
                                  stroke="#fb7185"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.92"
                                  vectorEffect="non-scaling-stroke"
                                />
                              )}

                              {/* Cadence (Emerald) */}
                              {showChartCadence && telemetryChartModel.cadencePath && (
                                <path
                                  d={telemetryChartModel.cadencePath}
                                  fill="none"
                                  stroke="#34d399"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.92"
                                  vectorEffect="non-scaling-stroke"
                                />
                              )}

                              {/* Power (Orange) */}
                              {showChartPower && telemetryChartModel.powerPath && (
                                <path
                                  d={telemetryChartModel.powerPath}
                                  fill="none"
                                  stroke="#fb923c"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.92"
                                  vectorEffect="non-scaling-stroke"
                                />
                              )}

                              {/* ΔSpeed/p (Blue) */}
                              {showChartDelta && telemetryChartModel.speedDeltaPath && (
                                <path
                                  d={telemetryChartModel.speedDeltaPath}
                                  fill="none"
                                  stroke="#60a5fa"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.92"
                                  vectorEffect="non-scaling-stroke"
                                />
                              )}

                              {/* Glide (Cyan) */}
                              {showChartGlide && telemetryChartModel.glidePath && (
                                <path
                                  d={telemetryChartModel.glidePath}
                                  fill="none"
                                  stroke="#67e8f9"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.95"
                                  vectorEffect="non-scaling-stroke"
                                />
                              )}

                              {/* Speed (White) */}
                              {showChartSpeed && telemetryChartModel.speedPath && (
                                <path
                                  d={telemetryChartModel.speedPath}
                                  fill="none"
                                  stroke="#f8fafc"
                                  strokeWidth="2.0"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.98"
                                  vectorEffect="non-scaling-stroke"
                                />
                              )}
                            </svg>

                            {/* Subtle played-portion tint */}
                            <div
                              className="pointer-events-none absolute inset-y-0 left-0 bg-white/[0.06]"
                              style={{ width: `${progressPct}%` }}
                            />

                            {/* Moving White Vertical Playhead */}
                            <div
                              className="pointer-events-none absolute inset-y-0 -translate-x-1/2"
                              style={{ left: `${progressPct}%` }}
                            >
                              <div
                                className={`h-full transition-all ${
                                  isChartScrubbing
                                    ? 'w-[2px] bg-white shadow-[0_0_8px_rgba(34,211,238,0.95)]'
                                    : 'w-[1.5px] bg-white/95 shadow-[0_0_6px_rgba(255,255,255,0.9)]'
                                }`}
                              />
                              {isChartScrubbing && (
                                <div className="absolute -top-0.5 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_rgba(34,211,238,0.95)]" />
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Row B: Remaining Telemetry Metrics Bar (up to 5 columns, tap any metric to set Trail Color) */}
                  {activeCards.length > 0 && (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      className="pointer-events-auto grid w-full gap-1 rounded-2xl border border-white/15 bg-slate-950/72 px-1.5 py-1.5 text-center shadow-xl shadow-black/50 backdrop-blur-md sm:gap-2 sm:px-3 sm:py-2"
                      style={{
                        gridTemplateColumns: `repeat(${activeCards.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {activeCards.map((item) => {
                        const isTrailSelectable = availableTrailModes.includes(item.key);
                        const isTrailActive = effectiveTrailMode === item.key;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            disabled={!isTrailSelectable}
                            onClick={() => {
                              if (isTrailSelectable) onSelectTrailColorMode(item.key);
                            }}
                            aria-pressed={isTrailActive}
                            aria-label={`${t.trailColorTitle}: ${item.label}`}
                            title={
                              isTrailSelectable ? `${t.trailColorTitle}: ${item.label}` : undefined
                            }
                            className={`relative min-w-0 select-none overflow-hidden rounded-xl px-1 py-1 transition ${
                              isTrailActive
                                ? 'cursor-pointer bg-white/12 ring-1 ring-cyan-300/70'
                                : isTrailSelectable
                                  ? 'cursor-pointer hover:bg-white/[0.07] active:scale-95'
                                  : 'cursor-default opacity-75'
                            }`}
                          >
                            <div className="whitespace-nowrap text-sm font-extrabold tabular-nums sm:text-base">
                              <span className={item.valueClass}>{item.value}</span>
                              <span className="ml-0.5 text-[10px] font-medium text-slate-300 sm:text-xs">
                                {item.unitText}
                              </span>
                            </div>
                            <div
                              className={`mt-0.5 truncate text-[10px] sm:text-xs ${
                                isTrailActive
                                  ? 'font-semibold text-cyan-200'
                                  : 'text-slate-300/90'
                              }`}
                            >
                              {item.label}
                            </div>
                            {isTrailActive && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-x-2 bottom-0 h-[2.5px] rounded-full"
                                style={{
                                  background:
                                    'linear-gradient(to right, #3b82f6, #06b6d4, #22c55e, #facc15, #ef4444)',
                                }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Subtle Bottom-Right URL Watermark */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-[14px] right-3 select-none text-[13px] font-semibold leading-none tracking-wide text-white/85 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
          >
            pumpfoil3dreplay.cloud.run
          </div>
        </div>
      )}

      {/* Bottom Thumb-Zone 1-Row Playback Dock */}
      <div
        className={`relative shrink-0 bg-[#060d18] px-2.5 pt-2 sm:px-4 ${
          openMenu === 'speed' ? 'z-40' : 'z-20'
        }`}
        style={{ paddingBottom: 'max(0.65rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto w-full max-w-4xl">
          <div className="flex flex-nowrap items-center gap-1.5 rounded-2xl border border-white/10 bg-slate-900/90 px-2 py-2 shadow-lg shadow-black/50 backdrop-blur-md sm:gap-2.5 sm:px-3">
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-sky-500 text-slate-950 shadow-sm shadow-cyan-500/30 transition hover:from-cyan-300 hover:to-sky-400 active:scale-95"
                title={isPlaying ? t.pauseTitle : t.playTitle}
                aria-label={isPlaying ? t.pauseTitle : t.playTitle}
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-slate-800/80 text-slate-200 transition hover:bg-slate-700 active:scale-95"
                title={t.resetTitle}
                aria-label={t.resetTitle}
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 ${
                  soundEnabled
                    ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-300'
                    : 'border-white/10 bg-slate-800/80 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
                }`}
                title={soundEnabled ? t.soundOnTitle : t.soundOffTitle}
                aria-label={soundEnabled ? t.soundOnTitle : t.soundOffTitle}
              >
                {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
            </div>

            <div className="flex min-w-0 flex-1 items-center gap-1.5 px-0.5 sm:gap-2">
              <span className="shrink-0 text-right text-xs font-semibold tabular-nums text-slate-200">
                {formatDurationCompact(hud.elapsedSec)}
              </span>
              <input
                type="range"
                min={0}
                max={runDurationSec}
                step={0.1}
                value={hud.elapsedSec}
                onChange={(e) => handleScrub(Number(e.target.value))}
                style={{
                  background: `linear-gradient(to right, #22d3ee ${progressPct}%, rgba(148,163,184,0.28) ${progressPct}%)`,
                }}
                className="replay-slider min-w-0 flex-1 cursor-pointer"
              />
              <span className="shrink-0 text-xs tabular-nums text-slate-400">
                {formatDurationCompact(runDurationSec)}
              </span>
            </div>

            {/* Playback Speed Drop-Up Pill */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'speed' ? null : 'speed'))}
                aria-expanded={openMenu === 'speed'}
                aria-haspopup="listbox"
                aria-label={t.playbackSpeedLabel}
                title={t.playbackSpeedLabel}
                className={`inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold tabular-nums transition active:scale-95 ${
                  openMenu === 'speed'
                    ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                    : 'border-white/12 bg-slate-800/85 text-slate-100 hover:border-slate-500 hover:bg-slate-800'
                }`}
              >
                <span>{playbackRate}x</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 ${
                    openMenu === 'speed' ? 'rotate-180 text-cyan-300' : ''
                  }`}
                />
              </button>

              {openMenu === 'speed' && (
                <div
                  role="listbox"
                  aria-label={t.playbackSpeedLabel}
                  className="absolute bottom-full right-0 z-40 mb-2 w-24 space-y-0.5 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 p-1 shadow-2xl shadow-black/80 backdrop-blur-xl"
                >
                  {[1, 8, 16, 64].map((r) => {
                    const active = playbackRate === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setPlaybackRate(r);
                          setOpenMenu(null);
                        }}
                        className={`flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 py-1.5 text-xs font-bold tabular-nums transition ${
                          active
                            ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/45'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        <span>{r}x</span>
                        {active && <Check className="h-3.5 w-3.5 text-cyan-400" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
