export type SpeedUnit = 'kmh' | 'kt' | 'ms';
export type StartType = 'dock' | 'beach' | 'flat' | 'wake' | 'other';
export type MapColorMetric = 'speed' | 'cadence' | 'power' | 'hr' | 'run';
export type GroupRole = 'owner' | 'member';

export interface TrackPoint {
  /** Elapsed seconds from session start */
  t: number;
  lat: number;
  lng: number;
  /** Cumulative distance (m) */
  d: number;
  /** Speed (m/s) */
  s: number;
  /** Pump cadence (spm) */
  c: number;
  /** Power (W) */
  p: number;
  /** Heart rate (bpm), 0 if unavailable */
  h: number;
  /** Elevation (m) */
  e: number;
  /** 1-based run index, or 0 if resting/walking back */
  r: number;
}

export interface DetectedRun {
  index: number;
  isFlight: boolean;
  startTimeIso: string;
  startElapsedSec: number;
  endElapsedSec: number;
  durationSec: number;
  distanceM: number;
  maxSpeedMs: number;
  avgSpeedMs: number;
  minFlightSpeedMs: number;
  avgCadenceSpm: number;
  maxCadenceSpm: number;
  avgPowerW: number;
  maxPowerW: number;
  avgHrBpm: number;
  maxHrBpm: number;
  hrDriftBpm: number;
  glideMetersPerPump: number;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  peakSpeedLat: number;
  peakSpeedLng: number;
}

export interface SessionSummary {
  totalDurationSec: number;
  totalDistanceM: number;
  activeFlightDurationSec: number;
  activeFlightDistanceM: number;
  runCount: number;
  attemptCount: number;
  longestRunSec: number;
  longestRunDistanceM: number;
  maxSpeedMs: number;
  avgFlightSpeedMs: number;
  avgFlightCadenceSpm: number;
  avgFlightPowerW: number;
  maxPowerW: number;
  avgHrBpm: number;
  maxHrBpm: number;
  avgGlideMetersPerPump: number;
  centerLat: number;
  centerLng: number;
}

export interface PumpfoilSession {
  id: string;
  groupId?: string;
  ownerId: string;
  riderName?: string;
  title: string;
  startedAt: string;
  fileName: string;
  device: string;
  spot: string;
  startType: StartType;
  gearSetupId: string;
  frontWing: string;
  stabilizer: string;
  mast: string;
  board: string;
  conditions: string;
  notes: string;
  summary: SessionSummary;
  runs: DetectedRun[];
  track: TrackPoint[];
  createdAt: string;
  updatedAt: string;
  /** True only for unsaved local preview sessions (stripped before writing to Firestore) */
  isLocalPreview?: boolean;
  /** Client-only warning message when GPX data exceeded the 4,500-point limit and was truncated */
  truncationWarning?: string;
}

export interface PumpfoilGroup {
  id: string;
  name: string;
  homeSpot: string;
  description: string;
  inviteCode: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface GroupMember {
  groupId: string;
  userId: string;
  displayName: string;
  boardOutlineColor?: string;
  boardCenterColor?: string;
  role: GroupRole;
  inviteCode: string;
  joinedAt: string;
  updatedAt: string;
}

export interface GroupInvite {
  code: string;
  groupId: string;
  groupName: string;
  homeSpot: string;
  ownerId: string;
  createdAt: string;
}

export interface UserMembership {
  id: string;
  userId: string;
  groupId: string;
  groupName: string;
  homeSpot: string;
  role: GroupRole;
  joinedAt: string;
}

export interface SessionMetaInput {
  title: string;
  riderName: string;
  spot: string;
  startType: StartType;
  gearSetupId?: string;
  frontWing: string;
  stabilizer: string;
  mast: string;
  board: string;
  conditions: string;
  notes: string;
}

export interface GearSetupInput {
  name: string;
  frontWing: string;
  stabilizer: string;
  mast: string;
  board: string;
  notes: string;
}

export interface GearSetup {
  id: string;
  ownerId: string;
  name: string;
  frontWing: string;
  stabilizer: string;
  mast: string;
  board: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CoachInsight {
  id: string;
  tone: 'positive' | 'info' | 'tip';
  title: string;
  body: string;
}
