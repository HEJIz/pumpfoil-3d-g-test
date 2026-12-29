import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  GearSetup,
  GearSetupInput,
  GroupInvite,
  GroupMember,
  PumpfoilGroup,
  PumpfoilSession,
  SessionMetaInput,
  StartType,
  UserMembership,
} from '../types';

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VALID_START_TYPES: ReadonlySet<StartType> = new Set([
  'dock',
  'beach',
  'flat',
  'wake',
  'other',
]);

export function generateInviteCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => INVITE_ALPHABET[b % INVITE_ALPHABET.length]);
  return `PF-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
}

export function normalizeInviteCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function defaultRiderName(displayName: string | null | undefined): string {
  const clean = (displayName || '').trim().slice(0, 60);
  return clean.length > 0 ? clean : 'Rider';
}

export function subscribeUserMemberships(
  uid: string,
  onData: (memberships: UserMembership[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = 'userMemberships';
  const q = query(collection(db, path), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: UserMembership[] = snap.docs.map((d) => {
        const data = d.data() as Omit<UserMembership, 'id'>;
        return { id: d.id, ...data };
      });
      list.sort((a, b) => b.joinedAt.localeCompare(a.joinedAt));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export function subscribeGroup(
  groupId: string,
  onData: (group: PumpfoilGroup | null) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = `groups/${groupId}`;
  return onSnapshot(
    doc(db, 'groups', groupId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data() as Omit<PumpfoilGroup, 'id'>;
      onData({ id: snap.id, ...data });
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.GET, path);
    },
  );
}

export function subscribeGroupMembers(
  groupId: string,
  onData: (members: GroupMember[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = `groups/${groupId}/members`;
  return onSnapshot(
    collection(db, 'groups', groupId, 'members'),
    (snap) => {
      const list: GroupMember[] = snap.docs.map((d) => d.data() as GroupMember);
      list.sort((a, b) => {
        if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
        return a.joinedAt.localeCompare(b.joinedAt);
      });
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export function subscribeGroupSessions(
  groupId: string,
  onData: (sessions: PumpfoilSession[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = `groups/${groupId}/sessions`;
  const q = query(
    collection(db, 'groups', groupId, 'sessions'),
    orderBy('startedAt', 'desc'),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: PumpfoilSession[] = snap.docs.map((d) => {
        const data = d.data() as Omit<PumpfoilSession, 'id'>;
        return {
          ...data,
          id: d.id,
          isLocalPreview: false,
        };
      });
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export async function createLocalGroup(params: {
  uid: string;
  displayName: string;
  name: string;
  homeSpot: string;
  description: string;
}): Promise<PumpfoilGroup> {
  const now = new Date().toISOString();
  const groupRef = doc(collection(db, 'groups'));
  const groupId = groupRef.id;
  const inviteCode = generateInviteCode();

  const cleanName = clampStr(params.name, 80);
  if (!cleanName) throw new Error('Group name is required.');
  const cleanSpot = clampStr(params.homeSpot, 80);
  const cleanDesc = clampStr(params.description, 300);
  const cleanRider = clampStr(params.displayName, 60) || 'Rider';

  const groupData: Omit<PumpfoilGroup, 'id'> = {
    name: cleanName,
    homeSpot: cleanSpot,
    description: cleanDesc,
    inviteCode,
    ownerId: params.uid,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(groupRef, groupData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groups/${groupId}`);
  }

  const memberData: GroupMember = {
    groupId,
    userId: params.uid,
    displayName: cleanRider,
    role: 'owner',
    inviteCode: '',
    joinedAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'groups', groupId, 'members', params.uid), memberData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groups/${groupId}/members/${params.uid}`);
  }

  const inviteData: Omit<GroupInvite, 'code'> = {
    groupId,
    groupName: cleanName,
    homeSpot: cleanSpot,
    ownerId: params.uid,
    createdAt: now,
  };

  try {
    await setDoc(doc(db, 'invites', inviteCode), inviteData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invites/${inviteCode}`);
  }

  const membershipId = `${params.uid}_${groupId}`;
  const membershipData: Omit<UserMembership, 'id'> = {
    userId: params.uid,
    groupId,
    groupName: cleanName,
    homeSpot: cleanSpot,
    role: 'owner',
    joinedAt: now,
  };

  try {
    await setDoc(doc(db, 'userMemberships', membershipId), membershipData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `userMemberships/${membershipId}`);
  }

  return { id: groupId, ...groupData };
}

export async function lookupInviteByCode(rawCode: string): Promise<GroupInvite | null> {
  const code = normalizeInviteCode(rawCode);
  if (code.length < 10) return null;
  const path = `invites/${code}`;
  try {
    const snap = await getDoc(doc(db, 'invites', code));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<GroupInvite, 'code'>;
    return { code: snap.id, ...data };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function joinGroupByInviteCode(params: {
  uid: string;
  displayName: string;
  rawCode: string;
}): Promise<{ groupId: string; groupName: string }> {
  const code = normalizeInviteCode(params.rawCode);
  if (code.length < 10) {
    throw new Error('INVALID_CODE');
  }

  const invite = await lookupInviteByCode(code);
  if (!invite) {
    throw new Error('INVITE_NOT_FOUND');
  }

  const now = new Date().toISOString();
  const cleanRider = clampStr(params.displayName, 60) || 'Rider';
  const memberRef = doc(db, 'groups', invite.groupId, 'members', params.uid);

  let effectiveRole: 'owner' | 'member' = 'member';
  let effectiveJoinedAt = now;
  let alreadyMember = false;

  try {
    const existing = await getDoc(memberRef);
    if (existing.exists()) {
      alreadyMember = true;
      const existingData = existing.data() as GroupMember;
      effectiveRole = existingData.role;
      if (existingData.joinedAt) {
        effectiveJoinedAt = existingData.joinedAt;
      }
    }
  } catch {
    // Non-members cannot read groups/{groupId}/members/{uid} before joining; proceed to create.
  }

  if (!alreadyMember) {
    const memberData: GroupMember = {
      groupId: invite.groupId,
      userId: params.uid,
      displayName: cleanRider,
      role: 'member',
      inviteCode: code,
      joinedAt: now,
      updatedAt: now,
    };
    try {
      await setDoc(memberRef, memberData);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.CREATE,
        `groups/${invite.groupId}/members/${params.uid}`,
      );
    }
  }

  const membershipId = `${params.uid}_${invite.groupId}`;
  const membershipRef = doc(db, 'userMemberships', membershipId);
  let membershipExists = false;
  try {
    const existingMembership = await getDoc(membershipRef);
    membershipExists = existingMembership.exists();
  } catch {
    membershipExists = false;
  }

  if (membershipExists) {
    try {
      await updateDoc(membershipRef, {
        groupName: invite.groupName,
        homeSpot: invite.homeSpot,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `userMemberships/${membershipId}`);
    }
  } else {
    const membershipData: Omit<UserMembership, 'id'> = {
      userId: params.uid,
      groupId: invite.groupId,
      groupName: invite.groupName,
      homeSpot: invite.homeSpot,
      role: effectiveRole,
      joinedAt: effectiveJoinedAt,
    };

    try {
      await setDoc(membershipRef, membershipData);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `userMemberships/${membershipId}`);
    }
  }

  return { groupId: invite.groupId, groupName: invite.groupName };
}

export async function updateGroupDetails(
  groupId: string,
  uid: string,
  updates: { name: string; homeSpot: string; description: string },
): Promise<void> {
  const now = new Date().toISOString();
  const cleanName = clampStr(updates.name, 80);
  if (!cleanName) throw new Error('Group name is required.');
  const cleanSpot = clampStr(updates.homeSpot, 80);
  const cleanDesc = clampStr(updates.description, 300);

  try {
    await updateDoc(doc(db, 'groups', groupId), {
      name: cleanName,
      homeSpot: cleanSpot,
      description: cleanDesc,
      updatedAt: now,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${groupId}`);
  }

  // Keep owner's membership index in sync
  const membershipId = `${uid}_${groupId}`;
  try {
    await updateDoc(doc(db, 'userMemberships', membershipId), {
      groupName: cleanName,
      homeSpot: cleanSpot,
    });
  } catch {
    // Non-fatal if membership cache update fails
  }
}

export async function syncMembershipCache(
  uid: string,
  group: PumpfoilGroup,
  currentMembership: UserMembership | undefined,
): Promise<void> {
  if (!currentMembership) return;
  if (
    currentMembership.groupName === group.name &&
    currentMembership.homeSpot === group.homeSpot
  ) {
    return;
  }
  const membershipId = `${uid}_${group.id}`;
  try {
    await updateDoc(doc(db, 'userMemberships', membershipId), {
      groupName: group.name,
      homeSpot: group.homeSpot,
    });
  } catch {
    // Non-fatal cache refresh
  }
}

export async function regenerateInviteCode(group: PumpfoilGroup, uid: string): Promise<string> {
  const now = new Date().toISOString();
  const newCode = generateInviteCode();

  try {
    await setDoc(doc(db, 'invites', newCode), {
      groupId: group.id,
      groupName: group.name,
      homeSpot: group.homeSpot,
      ownerId: uid,
      createdAt: now,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invites/${newCode}`);
  }

  try {
    await updateDoc(doc(db, 'groups', group.id), {
      inviteCode: newCode,
      updatedAt: now,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${group.id}`);
  }

  if (group.inviteCode && group.inviteCode !== newCode) {
    try {
      await deleteDoc(doc(db, 'invites', group.inviteCode));
    } catch {
      // Ignore if old invite was already removed
    }
  }

  return newCode;
}

export const DEFAULT_BOARD_OUTLINE_COLOR = '#f97316';
export const DEFAULT_BOARD_CENTER_COLOR = '#38bdf8';

export function sanitizeHexColor(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export async function updateMemberDisplayName(
  groupId: string,
  uid: string,
  displayName: string,
  colors?: { boardOutlineColor?: string; boardCenterColor?: string },
): Promise<void> {
  const cleanName = clampStr(displayName, 60);
  if (!cleanName) throw new Error('Display name is required.');
  const path = `groups/${groupId}/members/${uid}`;
  const payload: Record<string, string> = {
    displayName: cleanName,
    updatedAt: new Date().toISOString(),
  };
  if (colors?.boardOutlineColor) {
    payload.boardOutlineColor = sanitizeHexColor(
      colors.boardOutlineColor,
      DEFAULT_BOARD_OUTLINE_COLOR,
    );
  }
  if (colors?.boardCenterColor) {
    payload.boardCenterColor = sanitizeHexColor(
      colors.boardCenterColor,
      DEFAULT_BOARD_CENTER_COLOR,
    );
  }
  try {
    await updateDoc(doc(db, 'groups', groupId, 'members', uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeGroupMember(groupId: string, targetUid: string): Promise<void> {
  const path = `groups/${groupId}/members/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'groups', groupId, 'members', targetUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function leaveGroup(groupId: string, uid: string): Promise<void> {
  const membershipId = `${uid}_${groupId}`;
  try {
    await deleteDoc(doc(db, 'userMemberships', membershipId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `userMemberships/${membershipId}`);
  }
  try {
    await deleteDoc(doc(db, 'groups', groupId, 'members', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `groups/${groupId}/members/${uid}`);
  }
}

export async function removeStaleMembership(uid: string, groupId: string): Promise<void> {
  const membershipId = `${uid}_${groupId}`;
  try {
    await deleteDoc(doc(db, 'userMemberships', membershipId));
  } catch {
    // Ignore if already deleted
  }
}

export async function recoverOwnedGroups(uid: string, displayName?: string | null): Promise<number> {
  try {
    const q = query(collection(db, 'groups'), where('ownerId', '==', uid));
    const snap = await getDocs(q);
    let recovered = 0;
    const now = new Date().toISOString();
    const cleanName = defaultRiderName(displayName);
    for (const d of snap.docs) {
      const grp = d.data() as Omit<PumpfoilGroup, 'id'>;
      const joinedAt = grp.createdAt || now;

      const memberRef = doc(db, 'groups', d.id, 'members', uid);
      const memberSnap = await getDoc(memberRef);
      if (!memberSnap.exists()) {
        await setDoc(memberRef, {
          groupId: d.id,
          userId: uid,
          displayName: cleanName,
          role: 'owner',
          inviteCode: '',
          joinedAt,
          updatedAt: now,
        });
        recovered++;
      }

      const membershipId = `${uid}_${d.id}`;
      const memRef = doc(db, 'userMemberships', membershipId);
      const memSnap = await getDoc(memRef);
      if (!memSnap.exists()) {
        await setDoc(memRef, {
          userId: uid,
          groupId: d.id,
          groupName: grp.name,
          homeSpot: grp.homeSpot || '',
          role: 'owner',
          joinedAt,
        });
        recovered++;
      }
    }
    return recovered;
  } catch (err) {
    console.error('recoverOwnedGroups error:', err);
    return 0;
  }
}

export async function saveSessionToGroup(
  groupId: string,
  uid: string,
  sourceSession: PumpfoilSession,
  meta: SessionMetaInput,
): Promise<PumpfoilSession> {
  const now = new Date().toISOString();
  const sessionsCol = collection(db, 'groups', groupId, 'sessions');
  const sessionRef = doc(sessionsCol);

  const startType: StartType = VALID_START_TYPES.has(meta.startType) ? meta.startType : 'dock';
  const cleanTitle = clampStr(meta.title, 120) || clampStr(sourceSession.title, 120) || 'Pumpfoil Session';
  const cleanRider = clampStr(meta.riderName, 60) || 'Rider';

  const clampNum = (v: number, min: number, max: number) =>
    Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;

  const MAX_SAVED_RUNS = 60;
  const rawTrack = sourceSession.track.slice(0, 4500);
  const trackPointCountByRun = new Map<number, number>();
  for (const pt of rawTrack) {
    const rIdx = Number.isFinite(pt.r) ? Math.round(pt.r) : 0;
    if (rIdx > 0) {
      trackPointCountByRun.set(rIdx, (trackPointCountByRun.get(rIdx) ?? 0) + 1);
    }
  }

  const indexedRuns = sourceSession.runs.map((run, idx) => ({
    run,
    origOrder: idx,
    oldIndex: Number.isFinite(run.index) && run.index > 0 ? Math.round(run.index) : idx + 1,
  }));

  const prioritizedRuns =
    indexedRuns.length > MAX_SAVED_RUNS
      ? [...indexedRuns]
          .sort((a, b) => {
            const aHasTrack = (trackPointCountByRun.get(a.oldIndex) ?? 0) >= 2 ? 1 : 0;
            const bHasTrack = (trackPointCountByRun.get(b.oldIndex) ?? 0) >= 2 ? 1 : 0;
            if (bHasTrack !== aHasTrack) return bHasTrack - aHasTrack;
            if (b.run.durationSec !== a.run.durationSec) {
              return b.run.durationSec - a.run.durationSec;
            }
            if (a.run.isFlight !== b.run.isFlight) {
              return Number(b.run.isFlight) - Number(a.run.isFlight);
            }
            if (b.run.distanceM !== a.run.distanceM) {
              return b.run.distanceM - a.run.distanceM;
            }
            return a.origOrder - b.origOrder;
          })
          .slice(0, MAX_SAVED_RUNS)
          .sort((a, b) => a.origOrder - b.origOrder)
      : indexedRuns;

  const runIndexMap = new Map<number, number>();
  const boundedRuns = prioritizedRuns.map(({ run: r, oldIndex }, idx) => {
    const newIndex = idx + 1;
    runIndexMap.set(oldIndex, newIndex);
    return {
      index: newIndex,
      isFlight: Boolean(r.isFlight),
      startTimeIso: clampStr(r.startTimeIso || sourceSession.startedAt || now, 40),
      startElapsedSec: clampNum(r.startElapsedSec, 0, 604800),
      endElapsedSec: clampNum(r.endElapsedSec, 0, 604800),
      durationSec: clampNum(r.durationSec, 0, 604800),
      distanceM: clampNum(r.distanceM, 0, 1000000),
      maxSpeedMs: clampNum(r.maxSpeedMs, 0, 200),
      avgSpeedMs: clampNum(r.avgSpeedMs, 0, 200),
      minFlightSpeedMs: clampNum(r.minFlightSpeedMs, 0, 200),
      avgCadenceSpm: clampNum(r.avgCadenceSpm, 0, 500),
      maxCadenceSpm: Math.round(clampNum(r.maxCadenceSpm, 0, 500)),
      avgPowerW: Math.round(clampNum(r.avgPowerW, 0, 10000)),
      maxPowerW: Math.round(clampNum(r.maxPowerW, 0, 10000)),
      avgHrBpm: Math.round(clampNum(r.avgHrBpm, 0, 300)),
      maxHrBpm: Math.round(clampNum(r.maxHrBpm, 0, 300)),
      hrDriftBpm: clampNum(r.hrDriftBpm, -300, 300),
      glideMetersPerPump: clampNum(r.glideMetersPerPump, 0, 200),
      startLat: clampNum(r.startLat, -90, 90),
      startLng: clampNum(r.startLng, -180, 180),
      endLat: clampNum(r.endLat, -90, 90),
      endLng: clampNum(r.endLng, -180, 180),
      peakSpeedLat: clampNum(r.peakSpeedLat, -90, 90),
      peakSpeedLng: clampNum(r.peakSpeedLng, -180, 180),
    };
  });

  const boundedTrack = rawTrack.map((p) => {
    const oldRunIdx = Number.isFinite(p.r) ? Math.round(p.r) : 0;
    const mappedRunIdx = oldRunIdx > 0 ? (runIndexMap.get(oldRunIdx) ?? 0) : 0;
    return {
      t: clampNum(p.t, 0, 604800),
      lat: clampNum(p.lat, -90, 90),
      lng: clampNum(p.lng, -180, 180),
      d: clampNum(p.d, 0, 1000000),
      s: clampNum(p.s, 0, 200),
      c: Math.round(clampNum(p.c, 0, 500)),
      p: Math.round(clampNum(p.p, 0, 10000)),
      h: Math.round(clampNum(p.h, 0, 300)),
      e: clampNum(p.e, -500, 10000),
      r: Math.round(clampNum(mappedRunIdx, 0, MAX_SAVED_RUNS)),
    };
  });

  const s = sourceSession.summary;
  const boundedSummary = {
    totalDurationSec: clampNum(s.totalDurationSec, 0, 604800),
    totalDistanceM: clampNum(s.totalDistanceM, 0, 1000000),
    activeFlightDurationSec: clampNum(s.activeFlightDurationSec, 0, 604800),
    activeFlightDistanceM: clampNum(s.activeFlightDistanceM, 0, 1000000),
    runCount: Math.round(clampNum(s.runCount, 0, 1000)),
    attemptCount: Math.round(clampNum(s.attemptCount, 0, 1000)),
    longestRunSec: clampNum(s.longestRunSec, 0, 604800),
    longestRunDistanceM: clampNum(s.longestRunDistanceM, 0, 1000000),
    maxSpeedMs: clampNum(s.maxSpeedMs, 0, 200),
    avgFlightSpeedMs: clampNum(s.avgFlightSpeedMs, 0, 200),
    avgFlightCadenceSpm: clampNum(s.avgFlightCadenceSpm, 0, 500),
    avgFlightPowerW: Math.round(clampNum(s.avgFlightPowerW, 0, 10000)),
    maxPowerW: Math.round(clampNum(s.maxPowerW, 0, 10000)),
    avgHrBpm: Math.round(clampNum(s.avgHrBpm, 0, 300)),
    maxHrBpm: Math.round(clampNum(s.maxHrBpm, 0, 300)),
    avgGlideMetersPerPump: clampNum(s.avgGlideMetersPerPump, 0, 200),
    centerLat: clampNum(s.centerLat, -90, 90),
    centerLng: clampNum(s.centerLng, -180, 180),
  };

  const payload = {
    groupId,
    ownerId: uid,
    riderName: cleanRider,
    title: cleanTitle,
    startedAt: clampStr(sourceSession.startedAt || now, 40),
    fileName: clampStr(sourceSession.fileName || 'session.gpx', 160),
    device: clampStr(sourceSession.device || 'GPS Device', 160),
    spot: clampStr(meta.spot, 80),
    startType,
    gearSetupId: clampStr(meta.gearSetupId ?? sourceSession.gearSetupId ?? '', 128),
    frontWing: clampStr(meta.frontWing, 80),
    stabilizer: clampStr(meta.stabilizer, 80),
    mast: clampStr(meta.mast, 80),
    board: clampStr(meta.board, 80),
    conditions: clampStr(meta.conditions, 160),
    notes: clampStr(meta.notes, 500),
    summary: boundedSummary,
    runs: boundedRuns,
    track: boundedTrack,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(sessionRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groups/${groupId}/sessions/${sessionRef.id}`);
  }

  const runTrimWarning =
    indexedRuns.length > MAX_SAVED_RUNS
      ? `ラン数が保存上限（${MAX_SAVED_RUNS}本）を超えたため、最長ランを含む上位${MAX_SAVED_RUNS}本を優先して保存しました（全${indexedRuns.length}本）。`
      : undefined;
  const truncationWarning = sourceSession.truncationWarning || runTrimWarning;

  return {
    ...payload,
    id: sessionRef.id,
    isLocalPreview: false,
    ...(truncationWarning ? { truncationWarning } : {}),
  };
}

export async function updateSessionMeta(
  groupId: string,
  sessionId: string,
  meta: SessionMetaInput,
): Promise<void> {
  const startType: StartType = VALID_START_TYPES.has(meta.startType) ? meta.startType : 'dock';
  const cleanTitle = clampStr(meta.title, 120);
  if (!cleanTitle) throw new Error('Title is required.');
  const cleanRider = clampStr(meta.riderName, 60) || 'Rider';

  const path = `groups/${groupId}/sessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'groups', groupId, 'sessions', sessionId), {
      title: cleanTitle,
      riderName: cleanRider,
      spot: clampStr(meta.spot, 80),
      startType,
      gearSetupId: clampStr(meta.gearSetupId ?? '', 128),
      frontWing: clampStr(meta.frontWing, 80),
      stabilizer: clampStr(meta.stabilizer, 80),
      mast: clampStr(meta.mast, 80),
      board: clampStr(meta.board, 80),
      conditions: clampStr(meta.conditions, 160),
      notes: clampStr(meta.notes, 500),
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSessionFromGroup(groupId: string, sessionId: string): Promise<void> {
  const path = `groups/${groupId}/sessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'groups', groupId, 'sessions', sessionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Personal Quiver (Gear Setups) — owner-private, reusable across all groups
// ---------------------------------------------------------------------------

export function subscribeUserGearSetups(
  uid: string,
  onData: (setups: GearSetup[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = 'gearSetups';
  const q = query(collection(db, path), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: GearSetup[] = snap.docs.map((d) => {
        const data = d.data() as Omit<GearSetup, 'id'>;
        return { id: d.id, ...data };
      });
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export async function createGearSetup(uid: string, input: GearSetupInput): Promise<GearSetup> {
  const now = new Date().toISOString();
  const cleanName = clampStr(input.name, 80) || clampStr(input.frontWing, 80);
  if (!cleanName) throw new Error('Setup name is required.');

  const gearRef = doc(collection(db, 'gearSetups'));
  const payload: Omit<GearSetup, 'id'> = {
    ownerId: uid,
    name: cleanName,
    frontWing: clampStr(input.frontWing, 80),
    stabilizer: clampStr(input.stabilizer, 80),
    mast: clampStr(input.mast, 80),
    board: clampStr(input.board, 80),
    notes: clampStr(input.notes, 300),
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(gearRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `gearSetups/${gearRef.id}`);
  }

  return { id: gearRef.id, ...payload };
}

export async function updateGearSetup(gearId: string, input: GearSetupInput): Promise<void> {
  const cleanName = clampStr(input.name, 80) || clampStr(input.frontWing, 80);
  if (!cleanName) throw new Error('Setup name is required.');

  const path = `gearSetups/${gearId}`;
  try {
    await updateDoc(doc(db, 'gearSetups', gearId), {
      name: cleanName,
      frontWing: clampStr(input.frontWing, 80),
      stabilizer: clampStr(input.stabilizer, 80),
      mast: clampStr(input.mast, 80),
      board: clampStr(input.board, 80),
      notes: clampStr(input.notes, 300),
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteGearSetup(gearId: string): Promise<void> {
  const path = `gearSetups/${gearId}`;
  try {
    await deleteDoc(doc(db, 'gearSetups', gearId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
