import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  FolderInput,
  Gauge,
  Globe,
  HelpCircle,
  Info,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Save,
  SlidersHorizontal,
  Type,
  Users,
  Waves,
  X,
} from 'lucide-react';
import type {
  GearSetup,
  GearSetupInput,
  GroupMember,
  PumpfoilGroup,
  PumpfoilSession,
  SessionMetaInput,
  SpeedUnit,
  UserMembership,
} from './types';
import {
  CAMERA_ZOOM_LABELS,
  DEFAULT_TELEMETRY_METRICS,
  detectInitialLang,
  detectInitialShowTelemetry,
  detectInitialTelemetryMetrics,
  detectInitialTextSize,
  detectInitialTrailColorMode,
  getSavedActiveGroupId,
  isGuideDismissed,
  persistActiveGroupId,
  persistGuideDismissed,
  persistLang,
  persistShowTelemetry,
  persistTelemetryMetrics,
  persistTextSize,
  persistTrailColorMode,
  TELEMETRY_METRIC_KEYS,
  TEXT_SIZE_LABELS,
  TEXT_SIZE_ROOT_PX,
  UI_TEXT,
  detectInitialMapViewMode,
  persistMapViewMode,
  getSavedLocalRiderColors,
  persistLocalRiderColors,
  type MapViewMode,
  type CameraZoom,
  type Lang,
  type TelemetryMetricKey,
  type TelemetryMetricsConfig,
  type TextSize,
  type TrailColorMode,
} from './i18n';
import { parsePumpfoilGpx } from './utils/gpxParser';
import { formatDateTimeLocale } from './utils/metrics';
import { Replay3DStage, type MapFallbackReason } from './components/Replay3DStage';
import { GroupDrawer } from './components/GroupDrawer';
import { SaveSessionModal } from './components/SaveSessionModal';
import { auth, signInWithGoogle, signOutUser } from './firebase';
import {
  createGearSetup,
  createLocalGroup,
  defaultRiderName,
  deleteGearSetup,
  deleteSessionFromGroup,
  joinGroupByInviteCode,
  leaveGroup,
  normalizeInviteCode,
  regenerateInviteCode,
  recoverOwnedGroups,
  removeGroupMember,
  removeStaleMembership,
  saveSessionToGroup,
  subscribeGroup,
  subscribeGroupMembers,
  subscribeGroupSessions,
  subscribeUserGearSetups,
  subscribeUserMemberships,
  syncMembershipCache,
  updateGearSetup,
  updateGroupDetails,
  updateMemberDisplayName,
  updateSessionMeta,
  DEFAULT_BOARD_OUTLINE_COLOR,
  DEFAULT_BOARD_CENTER_COLOR,
  sanitizeHexColor,
} from './services/groupService';

const SAMPLE_GPX_URL = `${import.meta.env.BASE_URL}samples/2026-12-19_0656_pumpfoil_full-session.gpx`;
const SAMPLE_GPX_NAME = '2026-12-19_0656_pumpfoil_full-session.gpx';

function Maps3DLibraryBridge({ onReady }: { onReady: (lib: unknown | null) => void }) {
  const lib = useMapsLibrary('maps3d');
  useEffect(() => {
    onReady(lib ?? null);
  }, [lib, onReady]);
  return null;
}

export default function App() {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const initialLang = useMemo<Lang>(() => detectInitialLang(), []);

  const [lang, setLang] = useState<Lang>(initialLang);
  const [textSize, setTextSize] = useState<TextSize>(() => detectInitialTextSize());
  const [unit, setUnit] = useState<SpeedUnit>('kmh');
  const [cameraZoom, setCameraZoom] = useState<CameraZoom>('normal');
  const [showTelemetry, setShowTelemetry] = useState<boolean>(() => detectInitialShowTelemetry());
  const [telemetryMetrics, setTelemetryMetrics] = useState<TelemetryMetricsConfig>(() =>
    detectInitialTelemetryMetrics(),
  );
  const [trailColorMode, setTrailColorMode] = useState<TrailColorMode>(() =>
    detectInitialTrailColorMode(),
  );
  const [cleanFullscreen, setCleanFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState<boolean>(() => !isGuideDismissed());
  const [dontShowGuide, setDontShowGuide] = useState<boolean>(() => isGuideDismissed());

  const [session, setSession] = useState<PumpfoilSession | null>(null);
  const [selectedRunIndex, setSelectedRunIndex] = useState<number | null>(null);
  const [loadingSample, setLoadingSample] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [maps3dLib, setMaps3dLib] = useState<unknown | null>(null);
  const [mapsFallbackReason, setMapsFallbackReason] = useState<MapFallbackReason | null>(() =>
    apiKey ? null : 'load',
  );
  const triggerMapsFallback = useCallback((reason: MapFallbackReason) => {
    setMapsFallbackReason((prev) => (prev === 'quota' ? prev : reason));
  }, []);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>(() => detectInitialMapViewMode());
  const [localRiderColors, setLocalRiderColors] = useState(() => getSavedLocalRiderColors());

  // Firebase Auth & Local Group state
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authNeedsBrowserFallback, setAuthNeedsBrowserFallback] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [groupDrawerOpen, setGroupDrawerOpen] = useState(false);
  const [pendingInviteCode, setPendingInviteCode] = useState('');

  const [memberships, setMemberships] = useState<UserMembership[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(() => getSavedActiveGroupId());
  const [activeGroup, setActiveGroup] = useState<PumpfoilGroup | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [groupSessions, setGroupSessions] = useState<PumpfoilSession[]>([]);
  const [gearSetups, setGearSetups] = useState<GearSetup[]>([]);

  // Save / Edit Session Modal state
  const [saveModalMode, setSaveModalMode] = useState<'create' | 'edit'>('create');
  const [saveModalSession, setSaveModalSession] = useState<PumpfoilSession | null>(null);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [savingSession, setSavingSession] = useState(false);
  const [saveModalError, setSaveModalError] = useState<string | null>(null);
  const [pendingUploadToGroup, setPendingUploadToGroup] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasAutoSelectedGroupSessionRef = useRef(false);
  const userLoadedSessionRef = useRef(false);
  const t = UI_TEXT[lang];

  const myMember = useMemo(
    () => (user ? members.find((m) => m.userId === user.uid) ?? null : null),
    [members, user],
  );

  const handleSetMapViewMode = useCallback((mode: MapViewMode) => {
    setMapViewMode(mode);
    persistMapViewMode(mode);
  }, []);

  // Resolve the replayed rider's display name + board image colors.
  const riderDisplay = useMemo(() => {
    const owner = session ? members.find((m) => m.userId === session.ownerId) ?? null : null;
    const isMine = !session || !session.ownerId || (user ? session.ownerId === user.uid : true) || session.ownerId === 'local';
    const source = owner ?? (isMine ? myMember : null);
    const fallbackOutline = isMine ? localRiderColors.outline : DEFAULT_BOARD_OUTLINE_COLOR;
    const fallbackCenter = isMine ? localRiderColors.center : DEFAULT_BOARD_CENTER_COLOR;
    return {
      name:
        owner?.displayName ||
        session?.riderName ||
        (isMine ? myMember?.displayName || user?.displayName : '') ||
        'Rider',
      outline: sanitizeHexColor(source?.boardOutlineColor, fallbackOutline),
      center: sanitizeHexColor(source?.boardCenterColor, fallbackCenter),
    };
  }, [session, members, user, myMember, localRiderColors]);

  // Detect ?join=INVITE_CODE on load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');
    if (joinParam) {
      const normalized = normalizeInviteCode(joinParam);
      if (normalized.length >= 10) {
        setPendingInviteCode(normalized);
        setGuideOpen(false);
        setGroupDrawerOpen(true);
      }
    }
  }, []);

  // Firebase Auth listener — strictly gates all Firestore subscriptions
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
      if (!nextUser) {
        setMemberships([]);
        setActiveGroup(null);
        setMembers([]);
        setGroupSessions([]);
        setGearSetups([]);
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to current user's joined groups & personal quiver (only when authenticated)
  useEffect(() => {
    if (!user) return;
    void recoverOwnedGroups(user.uid, user.displayName);
    const unsubMemberships = subscribeUserMemberships(
      user.uid,
      (list) => {
        setMemberships(list);
        setActiveGroupId((prev) => {
          if (prev && list.some((m) => m.groupId === prev)) return prev;
          const next = list[0]?.groupId ?? null;
          persistActiveGroupId(next);
          return next;
        });
      },
      (err) => {
        console.error('Membership listener error:', err);
      },
    );
    const unsubGear = subscribeUserGearSetups(
      user.uid,
      (list) => setGearSetups(list),
      (err) => {
        console.error('Gear quiver listener error:', err);
      },
    );
    return () => {
      unsubMemberships();
      unsubGear();
    };
  }, [user]);

  // Subscribe to active group details, members, and sessions (only when authenticated & group selected)
  useEffect(() => {
    if (!user || !activeGroupId) {
      setActiveGroup(null);
      setMembers([]);
      setGroupSessions([]);
      return;
    }

    const handleDenied = (err: unknown) => {
      console.error('Group listener error:', err);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
        setBanner({ type: 'error', text: msg });
      }
    };

    const unsubGroup = subscribeGroup(
      activeGroupId,
      (grp) => {
        setActiveGroup(grp);
      },
      handleDenied,
    );
    const unsubMembers = subscribeGroupMembers(
      activeGroupId,
      (list) => setMembers(list),
      handleDenied,
    );
    const unsubSessions = subscribeGroupSessions(
      activeGroupId,
      (list) => {
        setGroupSessions(list);
        if (
          !hasAutoSelectedGroupSessionRef.current &&
          !userLoadedSessionRef.current &&
          list.length > 0
        ) {
          hasAutoSelectedGroupSessionRef.current = true;
          setSession(list[0]);
          setSelectedRunIndex(null);
        }
      },
      handleDenied,
    );

    return () => {
      unsubGroup();
      unsubMembers();
      unsubSessions();
    };
  }, [user, activeGroupId]);

  // Keep user membership cache name/homeSpot synced if owner updated group info
  useEffect(() => {
    if (!user || !activeGroup) return;
    const currentMembership = memberships.find((m) => m.groupId === activeGroup.id);
    void syncMembershipCache(user.uid, activeGroup, currentMembership);
  }, [user, activeGroup, memberships]);

  const handleSelectGroup = useCallback((groupId: string) => {
    setActiveGroupId(groupId);
    persistActiveGroupId(groupId);
  }, []);

  const handleSignIn = useCallback(async () => {
    setAuthError(null);
    setAuthNeedsBrowserFallback(false);
    setAuthLoading(true);
    try {
      const result = await signInWithGoogle();
      if (result.needsExternalBrowser) {
        setAuthNeedsBrowserFallback(true);
      } else if (result.errorMessage && !result.user) {
        setAuthError(result.errorMessage);
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    await signOutUser();
    setSaveModalOpen(false);
  }, []);

  const handleSelectLang = useCallback((nextLang: Lang) => {
    setLang(nextLang);
    persistLang(nextLang);
  }, []);

  const handleSelectTrailColorMode = useCallback((mode: TrailColorMode) => {
    setTrailColorMode(mode);
    persistTrailColorMode(mode);
  }, []);

  const anyTelemetryMetricOn = TELEMETRY_METRIC_KEYS.some((k) => telemetryMetrics[k]);
  const effectiveShowTelemetry = showTelemetry && anyTelemetryMetricOn;

  const handleSetShowTelemetry = useCallback(
    (show: boolean) => {
      setShowTelemetry(show);
      persistShowTelemetry(show);
      if (show && !TELEMETRY_METRIC_KEYS.some((k) => telemetryMetrics[k])) {
        const allOn = { ...DEFAULT_TELEMETRY_METRICS };
        setTelemetryMetrics(allOn);
        persistTelemetryMetrics(allOn);
      }
    },
    [telemetryMetrics],
  );

  const handleToggleTelemetryMetric = useCallback(
    (key: TelemetryMetricKey) => {
      setTelemetryMetrics((prev) => {
        const nextVal = !showTelemetry ? true : !prev[key];
        const next = { ...prev, [key]: nextVal };
        persistTelemetryMetrics(next);
        if (nextVal && !showTelemetry) {
          setShowTelemetry(true);
          persistShowTelemetry(true);
        }
        return next;
      });
    },
    [showTelemetry],
  );

  const handleCloseGuide = useCallback(() => {
    persistGuideDismissed(dontShowGuide);
    setGuideOpen(false);
  }, [dontShowGuide]);

  useEffect(() => {
    document.documentElement.style.fontSize = `${TEXT_SIZE_ROOT_PX[textSize]}px`;
    persistTextSize(textSize);
  }, [textSize]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title =
      lang === 'en'
        ? 'PumpFoil 3D — 3D Run Replay & Group Archive'
        : 'PumpFoil 3D — パンプフォイル 3D ラン再生 & グループ共有';
  }, [lang]);

  useEffect(() => {
    const win = window as unknown as { gm_authFailure?: () => void };
    win.gm_authFailure = () => {
      triggerMapsFallback('quota');
    };

    const origConsoleError = console.error;
    const wrappedConsoleError: typeof console.error = (...args) => {
      origConsoleError.apply(console, args);
      try {
        const msg = args
          .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : ''))
          .join(' ');
        if (!msg) return;
        if (
          /OverQuotaMapError|over-quota-map-error|QuotaExceeded|RESOURCE_EXHAUSTED|BillingNotEnabledMapError|daily limit/i.test(
            msg,
          )
        ) {
          triggerMapsFallback('quota');
        } else if (
          /Google Maps JavaScript API error|RefererNotAllowedMapError|InvalidKeyMapError|ApiNotActivatedMapError|ApiTargetBlockedMapError/i.test(
            msg,
          )
        ) {
          triggerMapsFallback('auth');
        }
      } catch {
        // never interfere with logging
      }
    };
    console.error = wrappedConsoleError;

    return () => {
      win.gm_authFailure = undefined;
      if (console.error === wrappedConsoleError) {
        console.error = origConsoleError;
      }
    };
  }, [triggerMapsFallback]);

  // Load initial bundled GPX session immediately with zero login required
  useEffect(() => {
    let cancelled = false;
    async function loadSample() {
      try {
        const res = await fetch(SAMPLE_GPX_URL);
        if (!res.ok) throw new Error('Failed to load sample GPX');
        const text = await res.text();
        const parsed = parsePumpfoilGpx(text, SAMPLE_GPX_NAME);
        if (!cancelled) {
          setSession((prev) => prev ?? parsed);
        }
      } catch (err) {
        if (!cancelled) console.error(err);
      } finally {
        if (!cancelled) setLoadingSample(false);
      }
    }
    void loadSample();
    return () => {
      cancelled = true;
    };
  }, []);

  const openSaveSessionFlow = useCallback(
    async (targetSession: PumpfoilSession) => {
      if (!auth.currentUser) {
        setAuthError(null);
        const result = await signInWithGoogle();
        if (!result.user) {
          if (result.needsExternalBrowser) setAuthNeedsBrowserFallback(true);
          if (result.errorMessage) setAuthError(result.errorMessage);
          setGroupDrawerOpen(true);
          return;
        }
        // After fresh sign-in, open Group Drawer so user can pick/create a group first if needed
        if (!activeGroupId) {
          setBanner({ type: 'success', text: UI_TEXT[lang].needGroupBeforeSave });
          setGroupDrawerOpen(true);
          return;
        }
      }
      if (!activeGroupId) {
        setBanner({ type: 'error', text: UI_TEXT[lang].needGroupBeforeSave });
        setGroupDrawerOpen(true);
        return;
      }
      setSaveModalMode('create');
      setSaveModalSession(targetSession);
      setSaveModalError(null);
      setSaveModalOpen(true);
    },
    [activeGroup, activeGroupId, lang],
  );

  const handleFiles = useCallback(
    async (files: FileList | File[], openSaveAfter = false) => {
      const txt = UI_TEXT[lang];
      const gpxFile = Array.from(files).find((f) => f.name.toLowerCase().endsWith('.gpx'));
      if (!gpxFile) {
        setBanner({ type: 'error', text: txt.errGpxOnly });
        return;
      }
      try {
        const raw = await gpxFile.text();
        const parsed = parsePumpfoilGpx(raw, gpxFile.name);
        userLoadedSessionRef.current = true;
        setSession(parsed);
        setSelectedRunIndex(null);
        setBanner(
          parsed.truncationWarning
            ? {
                type: 'error',
                text: parsed.truncationWarning,
              }
            : {
                type: 'success',
                text: txt.okLoaded(parsed.title, parsed.summary.runCount),
              },
        );
        if (openSaveAfter) {
          setGroupDrawerOpen(false);
          await openSaveSessionFlow(parsed);
        }
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [lang, openSaveSessionFlow],
  );

  const handleSubmitSessionModal = useCallback(
    async (meta: SessionMetaInput) => {
      if (!user || !activeGroupId || !saveModalSession) return;
      setSavingSession(true);
      setSaveModalError(null);
      try {
        if (saveModalMode === 'create') {
          const prevSelectedStart =
            selectedRunIndex != null
              ? saveModalSession.runs.find((r) => r.index === selectedRunIndex)?.startElapsedSec
              : undefined;
          const saved = await saveSessionToGroup(activeGroupId, user.uid, saveModalSession, meta);
          const remappedRun =
            prevSelectedStart != null
              ? saved.runs.find((r) => Math.abs(r.startElapsedSec - prevSelectedStart) < 0.05)
              : undefined;
          userLoadedSessionRef.current = true;
          setSession(saved);
          setSelectedRunIndex(remappedRun ? remappedRun.index : null);
          setSaveModalOpen(false);
          setBanner({
            type: 'success',
            text: saved.truncationWarning
              ? `${UI_TEXT[lang].okSavedToGroup(saved.title)}（${saved.truncationWarning}）`
              : UI_TEXT[lang].okSavedToGroup(saved.title),
          });
        } else {
          await updateSessionMeta(activeGroupId, saveModalSession.id, meta);
          setSession((prev) =>
            prev && prev.id === saveModalSession.id
              ? { ...prev, ...meta, updatedAt: new Date().toISOString() }
              : prev,
          );
          setSaveModalOpen(false);
          setBanner({ type: 'success', text: UI_TEXT[lang].okUpdatedSession });
        }
      } catch (err) {
        setSaveModalError(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingSession(false);
      }
    },
    [activeGroupId, lang, saveModalMode, saveModalSession, selectedRunIndex, user],
  );

  const handleCreateGroup = useCallback(
    async (params: {
      name: string;
      homeSpot: string;
      description: string;
      displayName: string;
    }) => {
      if (!user) return;
      const created = await createLocalGroup({
        uid: user.uid,
        displayName: params.displayName,
        name: params.name,
        homeSpot: params.homeSpot,
        description: params.description,
      });
      setActiveGroupId(created.id);
      persistActiveGroupId(created.id);
      setBanner({ type: 'success', text: UI_TEXT[lang].okCreatedGroup(created.name) });
    },
    [lang, user],
  );

  const handleJoinGroup = useCallback(
    async (params: { code: string; displayName: string }) => {
      if (!user) return;
      const joined = await joinGroupByInviteCode({
        uid: user.uid,
        displayName: params.displayName,
        rawCode: params.code,
      });
      setActiveGroupId(joined.groupId);
      persistActiveGroupId(joined.groupId);
      setPendingInviteCode('');
      // Clean ?join= query param after joining
      if (window.location.search.includes('join=')) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('join');
        window.history.replaceState({}, '', cleanUrl.toString());
      }
      setBanner({ type: 'success', text: UI_TEXT[lang].okJoinedGroup(joined.groupName) });
    },
    [lang, user],
  );

  const handleUpdateGroupInfo = useCallback(
    async (updates: { name: string; homeSpot: string; description: string }) => {
      if (!user || !activeGroupId) return;
      await updateGroupDetails(activeGroupId, user.uid, updates);
      setBanner({ type: 'success', text: UI_TEXT[lang].okUpdatedSession });
    },
    [activeGroupId, lang, user],
  );

  const handleRotateInvite = useCallback(async () => {
    if (!user || !activeGroup) return;
    await regenerateInviteCode(activeGroup, user.uid);
    setBanner({ type: 'success', text: UI_TEXT[lang].okRotatedInvite });
  }, [activeGroup, lang, user]);

  const handleUpdateDisplayName = useCallback(
    async (
      displayName: string,
      colors?: { boardOutlineColor: string; boardCenterColor: string },
    ) => {
      if (colors) {
        persistLocalRiderColors(colors.boardOutlineColor, colors.boardCenterColor);
        setLocalRiderColors({ outline: colors.boardOutlineColor, center: colors.boardCenterColor });
      }
      if (!user || !activeGroupId) return;
      await updateMemberDisplayName(activeGroupId, user.uid, displayName, colors);
      setBanner({ type: 'success', text: UI_TEXT[lang].okUpdatedProfile });
    },
    [activeGroupId, lang, user],
  );

  const handleRemoveMember = useCallback(
    async (targetUid: string) => {
      if (!activeGroupId) return;
      await removeGroupMember(activeGroupId, targetUid);
    },
    [activeGroupId],
  );

  const handleLeaveGroup = useCallback(async () => {
    if (!user || !activeGroupId) return;
    await leaveGroup(activeGroupId, user.uid);
    setActiveGroupId(null);
    persistActiveGroupId(null);
    setBanner({ type: 'success', text: UI_TEXT[lang].okLeftGroup });
  }, [activeGroupId, lang, user]);

  const handleDeleteSession = useCallback(
    async (target: PumpfoilSession) => {
      if (!activeGroupId) return;
      await deleteSessionFromGroup(activeGroupId, target.id);
      setBanner({ type: 'success', text: UI_TEXT[lang].okDeletedSession });
    },
    [activeGroupId, lang],
  );

  const handleQuickSaveGear = useCallback(
    async (input: GearSetupInput): Promise<GearSetup> => {
      if (!user) throw new Error('Sign in required');
      const created = await createGearSetup(user.uid, input);
      setBanner({ type: 'success', text: UI_TEXT[lang].okSavedGear(created.name) });
      return created;
    },
    [lang, user],
  );

  const handleCreateGear = useCallback(
    async (input: GearSetupInput) => {
      await handleQuickSaveGear(input);
    },
    [handleQuickSaveGear],
  );

  const handleUpdateGear = useCallback(
    async (gearId: string, input: GearSetupInput) => {
      await updateGearSetup(gearId, input);
      setBanner({ type: 'success', text: UI_TEXT[lang].okUpdatedGear });
    },
    [lang],
  );

  const handleDeleteGear = useCallback(
    async (gearId: string) => {
      await deleteGearSetup(gearId);
      setBanner({ type: 'success', text: UI_TEXT[lang].okDeletedGear });
    },
    [lang],
  );

  useEffect(() => {
    if (!banner || banner.type !== 'success') return;
    const timer = window.setTimeout(() => setBanner(null), 3500);
    return () => window.clearTimeout(timer);
  }, [banner]);

  // Recover from iOS Safari / Standalone PWA orientation bugs
  useEffect(() => {
    const root = document.documentElement;
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);pointer-events:none;visibility:hidden;z-index:-1;';
    document.body.appendChild(probe);

    let cachedFullScreenTop = 0;
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as unknown as { standalone?: boolean }).standalone);
    const isIPhone = /iPhone/i.test(navigator.userAgent);

    const syncViewportAndSafeArea = () => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
        return;
      }

      window.scrollTo(0, 0);
      root.scrollTop = 0;
      document.body.scrollTop = 0;

      if (!isIPhone) {
        root.style.removeProperty('--header-pad-top');
        return;
      }

      const isPortrait = window.innerHeight > window.innerWidth;
      if (!isPortrait || !isStandalone) {
        root.style.setProperty('--header-pad-top', '0px');
        return;
      }

      const portraitScreenH = Math.max(window.screen.height, window.screen.width);
      const viewportH = window.visualViewport?.height ?? window.innerHeight;
      const nativeChromePx = portraitScreenH - viewportH;

      if (nativeChromePx >= 30) {
        root.style.setProperty('--header-pad-top', '0px');
      } else {
        const measured = probe.getBoundingClientRect().height;
        if (measured > 0) {
          cachedFullScreenTop = Math.max(cachedFullScreenTop, measured);
        }
        const topPad = cachedFullScreenTop > 0 ? cachedFullScreenTop + 6 : 54;
        root.style.setProperty('--header-pad-top', `${topPad}px`);
      }
    };

    const timers: number[] = [];
    const scheduleSync = () => {
      syncViewportAndSafeArea();
      for (const tId of timers) window.clearTimeout(tId);
      timers.length = 0;
      timers.push(window.setTimeout(syncViewportAndSafeArea, 80));
      timers.push(window.setTimeout(syncViewportAndSafeArea, 260));
      timers.push(window.setTimeout(syncViewportAndSafeArea, 520));
    };

    scheduleSync();
    window.addEventListener('orientationchange', scheduleSync);
    window.addEventListener('resize', scheduleSync);
    window.visualViewport?.addEventListener('resize', scheduleSync);
    window.visualViewport?.addEventListener('scroll', syncViewportAndSafeArea);

    return () => {
      for (const tId of timers) window.clearTimeout(tId);
      window.removeEventListener('orientationchange', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      window.visualViewport?.removeEventListener('resize', scheduleSync);
      window.visualViewport?.removeEventListener('scroll', syncViewportAndSafeArea);
      probe.remove();
    };
  }, []);

  const isSavedGroupSession = Boolean(session && !session.isLocalPreview && session.groupId);

  return (
    <div
      className="fixed inset-0 flex flex-col overflow-hidden bg-[#060d18] text-slate-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          void handleFiles(e.dataTransfer.files, false);
        }
      }}
    >
      {/* Full-Window GPX Drag & Drop Overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm">
          <div className="rounded-3xl border-2 border-dashed border-cyan-400 bg-slate-900/90 px-10 py-10 text-center">
            <FolderInput className="mx-auto mb-3 h-12 w-12 text-cyan-400" />
            <p className="text-lg font-bold text-white">{t.dragTitle}</p>
            <p className="mt-1 text-sm text-slate-400">{t.dragSub}</p>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".gpx,application/gpx+xml"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            const shouldSave = pendingUploadToGroup;
            setPendingUploadToGroup(false);
            void handleFiles(e.target.files, shouldSave);
            e.target.value = '';
          }
        }}
      />

      {/* Ultra-Slim Single-Row Header */}
      <header className="pwa-safe-header relative z-30 shrink-0 border-b border-slate-800/70 bg-[#060d18]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src={`${import.meta.env.BASE_URL}icon-192.png?v=2`}
              alt="PumpFoil Group"
              className="h-9 w-9 shrink-0 rounded-xl shadow-lg shadow-orange-500/20 ring-1 ring-orange-400/40"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-sm font-extrabold tracking-tight text-white sm:text-base">
                  PumpFoil 3D
                </h1>
                {isSavedGroupSession && session?.riderName && (
                  <span className="hidden rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200 sm:inline-block">
                    {riderDisplay.name}
                  </span>
                )}
              </div>
              {session && (
                <p className="truncate text-xs text-slate-400">
                  {[
                    isSavedGroupSession && session.riderName ? riderDisplay.name : null,
                    session.title,
                    session.spot || null,
                    formatDateTimeLocale(session.startedAt, lang),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Group Archive Button */}
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                setGroupDrawerOpen(true);
              }}
              aria-label={t.groupButton}
              title={activeGroup ? activeGroup.name : t.groupButton}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-bold transition active:scale-95 sm:h-10 sm:px-3 ${
                groupDrawerOpen || activeGroup
                  ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                  : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Users className="h-4 w-4 shrink-0 sm:h-4.5 sm:w-4.5" />
              <span className="hidden max-w-[7.5rem] truncate md:inline">
                {activeGroup ? activeGroup.name : t.groupButton}
              </span>
              {activeGroup && groupSessions.length > 0 && (
                <span className="rounded-md bg-cyan-400/25 px-1.5 py-0.5 text-[10px] font-extrabold text-cyan-200">
                  {groupSessions.length}
                </span>
              )}
            </button>

            {/* Quick Save Current GPX to Group (when previewing a local GPX) */}
            {session?.isLocalPreview && (
              <button
                type="button"
                onClick={() => void openSaveSessionFlow(session)}
                aria-label={t.saveToGroupBtn}
                title={t.saveToGroupBtn}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-emerald-400/50 bg-emerald-500/15 px-2.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25 active:scale-95 sm:h-10 sm:px-3"
              >
                <Save className="h-4 w-4 shrink-0" />
                <span className="hidden lg:inline">{t.saveToGroupBtn}</span>
              </button>
            )}

            {/* Load GPX Button */}
            <button
              type="button"
              onClick={() => {
                setPendingUploadToGroup(false);
                fileInputRef.current?.click();
              }}
              aria-label={t.importGpx}
              title={t.importGpx}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gradient-to-br from-cyan-400 to-sky-500 px-2.5 text-xs font-bold text-slate-950 shadow-sm shadow-cyan-500/30 transition hover:from-cyan-300 hover:to-sky-400 active:scale-95 sm:h-10 sm:px-3"
            >
              <FolderInput className="h-5 w-5 shrink-0" />
              <span className="hidden sm:inline">{t.importGpx}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                setCleanFullscreen((v) => !v);
              }}
              aria-label={cleanFullscreen ? t.fullscreenExit : t.fullscreenEnter}
              title={cleanFullscreen ? t.fullscreenExit : t.fullscreenEnter}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 sm:h-10 sm:w-10 ${
                cleanFullscreen
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-300'
                  : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {cleanFullscreen ? (
                <Minimize2 className="h-4 w-4 sm:h-5 sm:w-5" />
              ) : (
                <Maximize2 className="h-4 w-4 sm:h-5 sm:w-5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label={t.guideButtonTitle}
              title={t.guideButtonTitle}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 sm:h-10 sm:w-10 ${
                guideOpen
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-300'
                  : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <HelpCircle className="h-4 w-4 sm:h-5 sm:w-5" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen((open) => !open)}
              aria-label={t.settingsTitle}
              title={t.settingsTitle}
              aria-expanded={settingsOpen}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 sm:h-10 sm:w-10 ${
                settingsOpen
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-300'
                  : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4 sm:h-5 sm:w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Group Slide-Over Drawer */}
      <GroupDrawer
        open={groupDrawerOpen}
        lang={lang}
        unit={unit}
        user={user}
        authLoading={authLoading}
        authNeedsBrowserFallback={authNeedsBrowserFallback}
        authError={authError}
        pendingInviteCode={pendingInviteCode}
        memberships={memberships}
        activeGroupId={activeGroupId}
        activeGroup={activeGroup}
        members={members}
        sessions={groupSessions}
        gearSetups={gearSetups}
        currentSession={session}
        onClose={() => setGroupDrawerOpen(false)}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        onSelectGroup={handleSelectGroup}
        onCreateGroup={handleCreateGroup}
        onJoinGroup={handleJoinGroup}
        onUpdateGroupInfo={handleUpdateGroupInfo}
        onRotateInvite={handleRotateInvite}
        onUpdateDisplayName={handleUpdateDisplayName}
        onRemoveMember={handleRemoveMember}
        onLeaveGroup={handleLeaveGroup}
        onUploadGpxForGroup={() => {
          setPendingUploadToGroup(true);
          fileInputRef.current?.click();
        }}
        onSaveCurrentSession={() => {
          if (session) {
            setGroupDrawerOpen(false);
            void openSaveSessionFlow(session);
          }
        }}
        onReplaySession={(targetSession, runIndex) => {
          userLoadedSessionRef.current = true;
          setSession(targetSession);
          setSelectedRunIndex(runIndex ?? null);
        }}
        onEditSession={(targetSession) => {
          setSaveModalMode('edit');
          setSaveModalSession(targetSession);
          setSaveModalError(null);
          setSaveModalOpen(true);
        }}
        onDeleteSession={handleDeleteSession}
        onCreateGear={handleCreateGear}
        onUpdateGear={handleUpdateGear}
        onDeleteGear={handleDeleteGear}
      />

      {/* Save / Edit Group Session Modal */}
      <SaveSessionModal
        open={saveModalOpen}
        mode={saveModalMode}
        session={saveModalSession}
        groupName={activeGroup?.name || ''}
        defaultRiderName={myMember?.displayName || defaultRiderName(user?.displayName)}
        defaultSpot={activeGroup?.homeSpot || ''}
        existingSessions={groupSessions}
        gearSetups={gearSetups}
        lang={lang}
        unit={unit}
        saving={savingSession}
        error={saveModalError}
        onClose={() => setSaveModalOpen(false)}
        onSubmit={handleSubmitSessionModal}
        onQuickSaveGear={handleQuickSaveGear}
      />

      {/* Startup Welcome Guide & Data Disclaimer Modal */}
      {guideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 px-3 backdrop-blur-sm sm:px-4"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t.guideTitle}
            className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 shadow-2xl shadow-black/70"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 to-emerald-400 text-slate-950">
                  <Waves className="h-4 w-4" />
                </div>
                <h2 className="truncate text-sm font-extrabold text-white">{t.guideTitle}</h2>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
                  {(
                    [
                      ['en', 'EN'],
                      ['ja', '日本語'],
                    ] as const
                  ).map(([code, label]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => handleSelectLang(code)}
                      className={`rounded-md px-2 py-0.5 font-semibold transition ${
                        lang === code
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleCloseGuide}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  aria-label={t.closeLabel}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 overflow-y-auto px-4 py-4 text-xs leading-relaxed text-slate-200">
              <div>
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan-300">
                  <Info className="h-4 w-4 shrink-0" />
                  {t.guideHowToHeading}
                </h3>
                <ol className="space-y-2">
                  {t.guideSteps.map((step, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-[11px] font-bold text-cyan-300">
                        {i + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {t.guideNotesHeading}
                </h3>
                <ul className="space-y-1.5 text-amber-100/90">
                  {t.guideNotes.map((note, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/80 px-4 py-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={dontShowGuide}
                  onChange={(e) => setDontShowGuide(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                />
                <span>{t.guideDontShowAgain}</span>
              </label>

              <button
                type="button"
                onClick={handleCloseGuide}
                className="inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-sm shadow-cyan-500/30 transition hover:from-cyan-300 hover:to-emerald-300 active:scale-95"
              >
                {t.guideStartButton}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Display & 3D Camera Settings Popover */}
      {settingsOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-[2px]"
            onClick={() => setSettingsOpen(false)}
          />
          <div
            role="dialog"
            aria-label={t.settingsTitle}
            className="fixed right-3 z-50 max-h-[calc(100dvh-6rem)] w-[min(calc(100vw-1.5rem),22rem)] overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900/95 p-4 shadow-2xl shadow-black/60 backdrop-blur-xl"
            style={{ top: 'calc(var(--header-pad-top, 0px) + 3.75rem)' }}
          >
            <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
                {t.settingsTitle}
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                aria-label={t.closeLabel}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              {/* Map View Mode (3D / 2D) */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <MapIcon className="h-4 w-4 text-slate-400" />
                  <span>{t.mapViewModeTitle}</span>
                </div>
                <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
                  {(
                    [
                      ['3d', t.mapView3d],
                      ['2d', t.mapView2d],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={mapViewMode === mode}
                      onClick={() => handleSetMapViewMode(mode)}
                      className={`rounded-lg px-3 py-1 font-semibold transition ${
                        mapViewMode === mode
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Camera Distance */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <Camera className="h-4 w-4 text-slate-400" />
                  <span>{t.cameraZoomTitle}</span>
                </div>
                <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
                  {(['close', 'normal', 'far'] as CameraZoom[]).map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setCameraZoom(z)}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                        cameraZoom === z
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {CAMERA_ZOOM_LABELS[lang][z]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Text Size */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <Type className="h-4 w-4 text-slate-400" />
                  <span>{t.textSizeTitle}</span>
                </div>
                <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
                  {(['normal', 'large', 'xlarge'] as TextSize[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setTextSize(sz)}
                      className={`rounded-lg px-3 py-1 font-semibold transition ${
                        textSize === sz
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {TEXT_SIZE_LABELS[lang][sz]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Language */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <Globe className="h-4 w-4 text-slate-400" />
                  <span>{t.languageLabel}</span>
                </div>
                <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
                  {(
                    [
                      ['en', 'EN'],
                      ['ja', '日本語'],
                    ] as const
                  ).map(([code, label]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => handleSelectLang(code)}
                      className={`rounded-lg px-3 py-1 font-semibold transition ${
                        lang === code
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Speed Unit */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <Gauge className="h-4 w-4 text-slate-400" />
                  <span>{t.speedUnitTitle}</span>
                </div>
                <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
                  {(['kmh', 'kt', 'ms'] as SpeedUnit[]).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setUnit(u)}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                        unit === u
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {u === 'kmh' ? 'km/h' : u === 'kt' ? 'kt' : 'm/s'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Telemetry Card Visibility (Master + 6 Individual Metrics) */}
              <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                    <Activity className="h-4 w-4 text-slate-400" />
                    <span>{t.telemetryCardTitle}</span>
                  </div>
                  <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
                    {(
                      [
                        [true, t.toggleShow],
                        [false, t.toggleHide],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={String(val)}
                        type="button"
                        onClick={() => handleSetShowTelemetry(val)}
                        className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                          effectiveShowTelemetry === val
                            ? 'bg-cyan-500 text-slate-950'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className={`grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800/90 bg-slate-950/75 p-2 transition ${
                    effectiveShowTelemetry ? 'opacity-100' : 'opacity-55'
                  }`}
                >
                  {(
                    [
                      ['speed', t.hudSpeed, 'bg-white'],
                      ['speedDelta', t.hudSpeedDelta, 'bg-sky-300'],
                      ['glide', t.hudGlide, 'bg-cyan-300'],
                      ['power', t.hudPower, 'bg-orange-400'],
                      ['cadence', t.hudCadence, 'bg-emerald-400'],
                      ['hr', t.hudHr, 'bg-rose-400'],
                    ] as const
                  ).map(([key, label, dotClass]) => {
                    const active = effectiveShowTelemetry && telemetryMetrics[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        role="switch"
                        aria-checked={active}
                        onClick={() => handleToggleTelemetryMetric(key)}
                        className={`flex min-h-[36px] items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition active:scale-[0.98] ${
                          active
                            ? 'border-cyan-400/50 bg-cyan-500/15 text-slate-100'
                            : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              active ? dotClass : 'bg-slate-600'
                            }`}
                          />
                          <span className="truncate">{label}</span>
                        </span>
                        <span
                          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded ${
                            active
                              ? 'bg-cyan-400 text-slate-950'
                              : 'border border-slate-700 bg-slate-950 text-transparent'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Floating Status / Error Toast */}
      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`fixed inset-x-3 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-xl sm:text-sm ${
            banner.type === 'error'
              ? 'border-rose-500/40 bg-rose-950/90 text-rose-100'
              : 'border-emerald-500/40 bg-slate-900/95 text-emerald-200'
          }`}
          style={{
            top: cleanFullscreen
              ? 'max(1rem, calc(env(safe-area-inset-top, 0px) + 1rem))'
              : 'calc(env(safe-area-inset-top, 0px) * 1.28 + 4.25rem)',
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            {banner.type === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <span className="truncate">{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label={t.closeLabel}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Google Maps 3D loader (decoupled so 2D fallback preserves playback state seamlessly) */}
      {apiKey && !mapsFallbackReason && (mapViewMode === '3d' || maps3dLib !== null) && (
        <APIProvider
          apiKey={apiKey}
          version="beta"
          language={initialLang}
          region={initialLang === 'ja' ? 'JP' : 'US'}
          onError={() => triggerMapsFallback('load')}
        >
          <Maps3DLibraryBridge onReady={setMaps3dLib} />
        </APIProvider>
      )}

      {/* Main Content */}
      <main className="flex flex-1 flex-col overflow-hidden">
        {loadingSample && !session ? (
          <div className="flex flex-1 items-center justify-center bg-[#060d18] text-base text-slate-400">
            {t.loadingSample}
          </div>
        ) : !session ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div
              onClick={() => {
                setPendingUploadToGroup(false);
                fileInputRef.current?.click();
              }}
              className="w-full max-w-md cursor-pointer rounded-3xl border-2 border-dashed border-slate-700 bg-slate-900/40 p-12 text-center transition hover:border-cyan-500/70"
            >
              <FolderInput className="mx-auto mb-3 h-12 w-12 text-cyan-400" />
              <h2 className="text-base font-bold text-white">{t.dragTitle}</h2>
              <p className="mt-1 text-sm text-slate-400">{t.dragSub}</p>
            </div>
          </div>
        ) : (
          <Replay3DStage
            session={session}
            selectedRunIndex={selectedRunIndex}
            onSelectRun={setSelectedRunIndex}
            unit={unit}
            lang={lang}
            cameraZoom={cameraZoom}
            showTelemetry={effectiveShowTelemetry}
            telemetryMetrics={telemetryMetrics}
            trailColorMode={trailColorMode}
            onSelectTrailColorMode={handleSelectTrailColorMode}
            cleanFullscreen={cleanFullscreen}
            onExitFullscreen={() => setCleanFullscreen(false)}
            holdPlayback={guideOpen || groupDrawerOpen || saveModalOpen}
            maps3dLib={maps3dLib}
            mapsFallbackReason={mapsFallbackReason}
            onMapsFallback={triggerMapsFallback}
            forced2D={mapViewMode === '2d'}
            riderName={riderDisplay.name}
            boardOutlineColor={riderDisplay.outline}
            boardCenterColor={riderDisplay.center}
          />
        )}
      </main>
    </div>
  );
}
