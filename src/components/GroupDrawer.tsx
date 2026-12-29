import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Award,
  Check,
  Compass,
  Copy,
  Crown,
  ExternalLink,
  FolderPlus,
  KeyRound,
  Link2,
  LogIn,
  LogOut,
  MapPin,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Trophy,
  Upload,
  UserMinus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type {
  GearSetup,
  GearSetupInput,
  GroupInvite,
  GroupMember,
  PumpfoilGroup,
  PumpfoilSession,
  SpeedUnit,
  UserMembership,
} from '../types';
import { getSavedLocalRiderColors, RIDER_COLOR_SWATCHES, START_TYPE_LABELS, UI_TEXT, type Lang } from '../i18n';
import { DEFAULT_BOARD_CENTER_COLOR, DEFAULT_BOARD_OUTLINE_COLOR, sanitizeHexColor } from '../services/groupService';
import {
  defaultRiderName,
  lookupInviteByCode,
  normalizeInviteCode,
} from '../services/groupService';
import { getStandaloneAuthUrl, isEmbeddedPreviewFrame } from '../firebase';
import {
  formatDateTimeLocale,
  formatDistance,
  formatDuration,
  formatDurationCompact,
  formatSpeed,
} from '../utils/metrics';
import { useVisualViewport } from '../hooks/useVisualViewport';
import { QuiverView } from './QuiverView';

function RiderColorDot({ member }: { member?: GroupMember }) {
  const outline = sanitizeHexColor(member?.boardOutlineColor, DEFAULT_BOARD_OUTLINE_COLOR);
  const center = sanitizeHexColor(member?.boardCenterColor, DEFAULT_BOARD_CENTER_COLOR);
  return (
    <span
      aria-hidden="true"
      className="mr-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border-2"
      style={{ borderColor: outline }}
    >
      <span className="h-2 w-[2px]" style={{ backgroundColor: center }} />
    </span>
  );
}

type DrawerTab = 'sessions' | 'leaderboard' | 'gear' | 'members';
type SortKey = 'newest' | 'longestTime' | 'longestDist' | 'bestGlide' | 'maxSpeed';
type LeaderboardCategory = 'longestTime' | 'longestDist' | 'bestGlide' | 'topSpeed' | 'totalFlight';

interface GroupDrawerProps {
  open: boolean;
  lang: Lang;
  unit: SpeedUnit;
  user: User | null;
  authLoading: boolean;
  authNeedsBrowserFallback: boolean;
  authError: string | null;
  pendingInviteCode: string;
  memberships: UserMembership[];
  activeGroupId: string | null;
  activeGroup: PumpfoilGroup | null;
  members: GroupMember[];
  sessions: PumpfoilSession[];
  gearSetups: GearSetup[];
  currentSession: PumpfoilSession | null;
  onClose: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: (params: {
    name: string;
    homeSpot: string;
    description: string;
    displayName: string;
  }) => Promise<void>;
  onJoinGroup: (params: { code: string; displayName: string }) => Promise<void>;
  onUpdateGroupInfo: (updates: {
    name: string;
    homeSpot: string;
    description: string;
  }) => Promise<void>;
  onRotateInvite: () => Promise<void>;
  onUpdateDisplayName: (
    displayName: string,
    colors?: { boardOutlineColor: string; boardCenterColor: string },
  ) => Promise<void>;
  onRemoveMember: (targetUid: string) => Promise<void>;
  onLeaveGroup: () => Promise<void>;
  onUploadGpxForGroup: () => void;
  onSaveCurrentSession: () => void;
  onReplaySession: (session: PumpfoilSession, runIndex?: number | null) => void;
  onEditSession: (session: PumpfoilSession) => void;
  onDeleteSession: (session: PumpfoilSession) => Promise<void>;
  onCreateGear: (input: GearSetupInput) => Promise<void>;
  onUpdateGear: (gearId: string, input: GearSetupInput) => Promise<void>;
  onDeleteGear: (gearId: string) => Promise<void>;
}

export const GroupDrawer: React.FC<GroupDrawerProps> = ({
  open,
  lang,
  unit,
  user,
  authLoading,
  authNeedsBrowserFallback,
  authError,
  pendingInviteCode,
  memberships,
  activeGroupId,
  activeGroup,
  members,
  sessions,
  gearSetups,
  currentSession,
  onClose,
  onSignIn,
  onSignOut,
  onSelectGroup,
  onCreateGroup,
  onJoinGroup,
  onUpdateGroupInfo,
  onRotateInvite,
  onUpdateDisplayName,
  onRemoveMember,
  onLeaveGroup,
  onUploadGpxForGroup,
  onSaveCurrentSession,
  onReplaySession,
  onEditSession,
  onDeleteSession,
  onCreateGear,
  onUpdateGear,
  onDeleteGear,
}) => {
  const t = UI_TEXT[lang];
  const vp = useVisualViewport(open);
  const [activeTab, setActiveTab] = useState<DrawerTab>('sessions');
  const [setupMode, setSetupMode] = useState<'none' | 'create' | 'join'>('none');

  // Create group form state
  const [newGroupName, setNewGroupName] = useState('');
  const [newHomeSpot, setNewHomeSpot] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [riderNameInput, setRiderNameInput] = useState('');

  // Join group form state
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [invitePreview, setInvitePreview] = useState<GroupInvite | null>(null);
  const [inviteLookupError, setInviteLookupError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Archive filters
  const [searchQuery, setSearchQuery] = useState('');
  const [riderFilter, setRiderFilter] = useState('all');
  const [spotFilter, setSpotFilter] = useState('all');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Leaderboard state
  const [lbCategory, setLbCategory] = useState<LeaderboardCategory>('longestTime');

  // Member & Group management state
  const [copiedType, setCopiedType] = useState<'link' | 'code' | null>(null);
  const [editingProfileName, setEditingProfileName] = useState('');
  const [profileOutline, setProfileOutline] = useState(DEFAULT_BOARD_OUTLINE_COLOR);
  const [profileCenter, setProfileCenter] = useState(DEFAULT_BOARD_CENTER_COLOR);
  const [editingGroupInfo, setEditingGroupInfo] = useState(false);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupSpot, setEditGroupSpot] = useState('');
  const [editGroupDesc, setEditGroupDesc] = useState('');
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmKickUid, setConfirmKickUid] = useState<string | null>(null);

  const myMember = useMemo(
    () => (user ? members.find((m) => m.userId === user.uid) ?? null : null),
    [members, user],
  );
  const isOwner = Boolean(user && activeGroup && activeGroup.ownerId === user.uid);

  useEffect(() => {
    if (user && !riderNameInput) {
      setRiderNameInput(defaultRiderName(user.displayName));
    }
  }, [user, riderNameInput]);

  useEffect(() => {
    if (myMember) {
      setEditingProfileName(myMember.displayName);
      setProfileOutline(sanitizeHexColor(myMember.boardOutlineColor, getSavedLocalRiderColors().outline));
      setProfileCenter(sanitizeHexColor(myMember.boardCenterColor, getSavedLocalRiderColors().center));
    }
  }, [myMember]);

  useEffect(() => {
    if (activeGroup) {
      setEditGroupName(activeGroup.name);
      setEditGroupSpot(activeGroup.homeSpot);
      setEditGroupDesc(activeGroup.description);
    }
  }, [activeGroup]);

  useEffect(() => {
    if (pendingInviteCode) {
      setJoinCodeInput(pendingInviteCode);
      if (user) {
        setSetupMode('join');
      }
    }
  }, [pendingInviteCode, user]);

  // Auto-lookup invite preview when pendingInviteCode is set and user is signed in
  useEffect(() => {
    if (!open || !user || !pendingInviteCode) return;
    let cancelled = false;
    void (async () => {
      try {
        const inv = await lookupInviteByCode(pendingInviteCode);
        if (!cancelled) {
          setInvitePreview(inv);
          setInviteLookupError(inv ? null : t.inviteNotFound);
        }
      } catch {
        // Ignore preview error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, user, pendingInviteCode, t.inviteNotFound]);

  // Reset transient confirmations when switching group
  useEffect(() => {
    setConfirmDeleteId(null);
    setConfirmRotate(false);
    setConfirmLeave(false);
    setConfirmKickUid(null);
    setEditingGroupInfo(false);
    setRiderFilter('all');
    setSpotFilter('all');
    setSearchQuery('');
  }, [activeGroupId]);

  const showOnboarding = Boolean(user) && (memberships.length === 0 || setupMode !== 'none');
  const effectiveSetupTab: 'create' | 'join' =
    setupMode === 'join' || (setupMode === 'none' && Boolean(pendingInviteCode)) ? 'join' : 'create';

  // Filter options & filtered sessions
  const uniqueRiders = useMemo(() => {
    const names = new Set<string>();
    for (const s of sessions) {
      if (s.riderName?.trim()) names.add(s.riderName.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [sessions]);

  const uniqueSpots = useMemo(() => {
    const spots = new Set<string>();
    for (const s of sessions) {
      if (s.spot?.trim()) spots.add(s.spot.trim());
    }
    return Array.from(spots).sort((a, b) => a.localeCompare(b));
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = sessions.filter((s) => {
      if (riderFilter !== 'all' && (s.riderName || '') !== riderFilter) return false;
      if (spotFilter !== 'all' && (s.spot || '') !== spotFilter) return false;
      if (!q) return true;
      const hay = [
        s.title,
        s.riderName,
        s.spot,
        s.frontWing,
        s.stabilizer,
        s.mast,
        s.board,
        s.conditions,
        s.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    list.sort((a, b) => {
      if (sortBy === 'longestTime') return b.summary.longestRunSec - a.summary.longestRunSec;
      if (sortBy === 'longestDist')
        return b.summary.longestRunDistanceM - a.summary.longestRunDistanceM;
      if (sortBy === 'bestGlide')
        return b.summary.avgGlideMetersPerPump - a.summary.avgGlideMetersPerPump;
      if (sortBy === 'maxSpeed') return b.summary.maxSpeedMs - a.summary.maxSpeedMs;
      return b.startedAt.localeCompare(a.startedAt);
    });
    return list;
  }, [sessions, searchQuery, riderFilter, spotFilter, sortBy]);

  // Group KPI summary
  const groupKpis = useMemo(() => {
    let totalFlights = 0;
    let bestTimeSec = 0;
    let bestDistM = 0;
    for (const s of sessions) {
      totalFlights += s.summary.runCount;
      if (s.summary.longestRunSec > bestTimeSec) bestTimeSec = s.summary.longestRunSec;
      if (s.summary.longestRunDistanceM > bestDistM) bestDistM = s.summary.longestRunDistanceM;
    }
    return {
      sessionCount: sessions.length,
      totalFlights,
      bestTimeSec,
      bestDistM,
    };
  }, [sessions]);

  // Leaderboard entries
  const leaderboardEntries = useMemo(() => {
    if (lbCategory === 'totalFlight') {
      const byRider = new Map<
        string,
        {
          key: string;
          riderName: string;
          totalSec: number;
          totalDistM: number;
          sessionCount: number;
          bestSession: PumpfoilSession;
          bestRunIndex: number | null;
        }
      >();
      for (const s of sessions) {
        const key = s.ownerId || s.riderName || s.id;
        const prev = byRider.get(key);
        const bestRun = s.runs
          .filter((r) => r.isFlight)
          .sort((a, b) => b.durationSec - a.durationSec)[0];
        if (!prev) {
          byRider.set(key, {
            key,
            riderName: members.find((mm) => mm.userId === s.ownerId)?.displayName || s.riderName || 'Rider',
            totalSec: s.summary.activeFlightDurationSec,
            totalDistM: s.summary.activeFlightDistanceM,
            sessionCount: 1,
            bestSession: s,
            bestRunIndex: bestRun?.index ?? null,
          });
        } else {
          prev.totalSec += s.summary.activeFlightDurationSec;
          prev.totalDistM += s.summary.activeFlightDistanceM;
          prev.sessionCount += 1;
          if (s.summary.longestRunSec > prev.bestSession.summary.longestRunSec) {
            prev.bestSession = s;
            prev.bestRunIndex = bestRun?.index ?? null;
          }
        }
      }
      return Array.from(byRider.values())
        .sort((a, b) => b.totalSec - a.totalSec)
        .slice(0, 20)
        .map((r) => ({
          id: r.key,
          riderName: r.riderName,
          valueLabel: formatDuration(r.totalSec, lang),
          subLabel: `${r.sessionCount} ${t.kpiSessions} · ${formatDistance(r.totalDistM)}`,
          gearLabel: [r.bestSession.frontWing, r.bestSession.board].filter(Boolean).join(' · '),
          spotLabel: r.bestSession.spot || '',
          dateLabel: formatDateTimeLocale(r.bestSession.startedAt, lang),
          session: r.bestSession,
          runIndex: r.bestRunIndex,
        }));
    }

    // Per-run individual leaderboard
    const runRows: Array<{
      id: string;
      riderName: string;
      metricValue: number;
      valueLabel: string;
      subLabel: string;
      gearLabel: string;
      spotLabel: string;
      dateLabel: string;
      session: PumpfoilSession;
      runIndex: number;
    }> = [];

    for (const s of sessions) {
      const candidates = s.runs.filter((r) => r.isFlight);
      const list = candidates.length > 0 ? candidates : s.runs;
      for (const r of list) {
        let metricValue = 0;
        let valueLabel = '';
        let subLabel = '';
        if (lbCategory === 'longestTime') {
          metricValue = r.durationSec;
          valueLabel = formatDurationCompact(r.durationSec);
          subLabel = `${formatDistance(r.distanceM)} · ${formatSpeed(r.avgSpeedMs, unit, 1)}`;
        } else if (lbCategory === 'longestDist') {
          metricValue = r.distanceM;
          valueLabel = formatDistance(r.distanceM);
          subLabel = `${formatDurationCompact(r.durationSec)} · ${formatSpeed(r.avgSpeedMs, unit, 1)}`;
        } else if (lbCategory === 'bestGlide') {
          if (r.glideMetersPerPump <= 0 || r.durationSec < 10) continue;
          metricValue = r.glideMetersPerPump;
          valueLabel = `${r.glideMetersPerPump.toFixed(2)} m/p`;
          subLabel = `${formatDurationCompact(r.durationSec)} · ${formatDistance(r.distanceM)}`;
        } else {
          metricValue = r.maxSpeedMs;
          valueLabel = formatSpeed(r.maxSpeedMs, unit, 1);
          subLabel = `${t.avgPrefix} ${formatSpeed(r.avgSpeedMs, unit, 1)} · ${formatDistance(r.distanceM)}`;
        }
        runRows.push({
          id: `${s.id}-${r.index}`,
          riderName: members.find((mm) => mm.userId === s.ownerId)?.displayName || s.riderName || 'Rider',
          metricValue,
          valueLabel,
          subLabel: `Run #${r.index} · ${subLabel}`,
          gearLabel: [s.frontWing, s.board].filter(Boolean).join(' · '),
          spotLabel: s.spot || '',
          dateLabel: formatDateTimeLocale(s.startedAt, lang),
          session: s,
          runIndex: r.index,
        });
      }
    }

    runRows.sort((a, b) => b.metricValue - a.metricValue);
    return runRows.slice(0, 20);
  }, [sessions, lbCategory, lang, unit, t.kpiSessions, t.avgPrefix]);

  // Member stats map
  const memberStats = useMemo(() => {
    const map = new Map<string, { sessions: number; bestSec: number; bestDistM: number }>();
    for (const s of sessions) {
      const prev = map.get(s.ownerId) || { sessions: 0, bestSec: 0, bestDistM: 0 };
      prev.sessions += 1;
      prev.bestSec = Math.max(prev.bestSec, s.summary.longestRunSec);
      prev.bestDistM = Math.max(prev.bestDistM, s.summary.longestRunDistanceM);
      map.set(s.ownerId, prev);
    }
    return map;
  }, [sessions]);

  if (!open) return null;

  const handleCopyInvite = async (kind: 'link' | 'code') => {
    if (!activeGroup) return;
    const text =
      kind === 'link'
        ? `${window.location.origin}/?join=${encodeURIComponent(activeGroup.inviteCode)}`
        : activeGroup.inviteCode;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 2200);
    } catch {
      // Fallback prompt if clipboard unavailable
      window.prompt(kind === 'link' ? t.copyInviteLink : t.copyInviteCode, text);
    }
  };

  const handleLookupInvite = async () => {
    setInviteLookupError(null);
    setInvitePreview(null);
    const code = normalizeInviteCode(joinCodeInput);
    if (code.length < 10) {
      setInviteLookupError(t.inviteNotFound);
      return;
    }
    setBusyAction(true);
    try {
      const inv = await lookupInviteByCode(code);
      if (!inv) {
        setInviteLookupError(t.inviteNotFound);
      } else {
        setInvitePreview(inv);
      }
    } catch (err) {
      setInviteLookupError(err instanceof Error ? err.message : t.inviteNotFound);
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setBusyAction(true);
    try {
      await onCreateGroup({
        name: newGroupName,
        homeSpot: newHomeSpot,
        description: newGroupDesc,
        displayName: riderNameInput || defaultRiderName(user?.displayName),
      });
      setNewGroupName('');
      setNewHomeSpot('');
      setNewGroupDesc('');
      setSetupMode('none');
      setActiveTab('sessions');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setInviteLookupError(null);
    setBusyAction(true);
    try {
      await onJoinGroup({
        code: joinCodeInput,
        displayName: riderNameInput || defaultRiderName(user?.displayName),
      });
      setJoinCodeInput('');
      setInvitePreview(null);
      setSetupMode('none');
      setActiveTab('sessions');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'INVALID_CODE' || msg === 'INVITE_NOT_FOUND') {
        setInviteLookupError(t.inviteNotFound);
      } else {
        setActionError(msg);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const standaloneUrl = getStandaloneAuthUrl();
  const inIframe = isEmbeddedPreviewFrame();

  const handleFocusCapture = (e: React.FocusEvent) => {
    const el = e.target as HTMLElement | null;
    if (!el) return;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      window.setTimeout(() => {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 180);
    }
  };

  return (
    <div
      className="fixed inset-x-0 z-40 flex justify-end"
      style={{
        top: `${vp.offsetTop}px`,
        height: vp.height ? `${vp.height}px` : '100dvh',
      }}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
        onClick={onClose}
      />

      {/* Slide-over Drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t.groupDrawerTitle}
        onFocusCapture={handleFocusCapture}
        className="relative z-50 flex h-full min-h-0 w-full max-w-xl flex-col overflow-hidden border-l border-slate-800 bg-[#07101f]/98 text-slate-100 shadow-2xl shadow-black/80"
        style={{
          paddingTop: vp.keyboardOpen ? '0px' : 'var(--header-pad-top, env(safe-area-inset-top, 0px))',
          paddingBottom: vp.keyboardOpen ? '0px' : 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        {/* Drawer Top Bar */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-sky-500 text-slate-950 shadow-sm shadow-cyan-500/25">
              <Users className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-extrabold text-white">
                {activeGroup && !showOnboarding ? activeGroup.name : t.groupDrawerTitle}
              </h2>
              {activeGroup && !showOnboarding && activeGroup.homeSpot && (
                <p className="flex items-center gap-1 truncate text-[11px] text-cyan-300/90">
                  <MapPin className="h-3 w-3 shrink-0" />
                  {activeGroup.homeSpot}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {user && (
              <button
                type="button"
                onClick={() => void onSignOut()}
                title={t.signOut}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 text-[11px] font-semibold text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.signOut}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t.closeLabel}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {!user ? (
          /* Signed-Out View */
          <div className="ios-scroll flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-6 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400/20 to-emerald-400/20 ring-1 ring-cyan-400/30">
              <Users className="h-8 w-8 text-cyan-300" />
            </div>
            <h3 className="text-base font-extrabold text-white">{t.signInPromptTitle}</h3>
            <p className="mt-2 max-w-sm text-xs leading-relaxed text-slate-400">
              {t.signInPromptBody}
            </p>

            {pendingInviteCode && (
              <div className="mt-4 w-full max-w-sm rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2.5 text-xs font-semibold text-cyan-200">
                {t.pendingInviteBanner(pendingInviteCode)}
              </div>
            )}

            {authError && (
              <div
                role="alert"
                className="mt-4 w-full max-w-sm rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {authError}
              </div>
            )}

            <div className="mt-5 flex w-full max-w-xs flex-col gap-2.5">
              <button
                type="button"
                disabled={authLoading}
                onClick={() => void onSignIn()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-cyan-500/25 transition hover:from-cyan-300 hover:to-emerald-300 active:scale-95 disabled:opacity-60"
              >
                <LogIn className="h-4 w-4" />
                {t.signInWithGoogle}
              </button>

              {(inIframe || authNeedsBrowserFallback) && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-left text-[11px] text-amber-100">
                  <p className="mb-2 leading-relaxed">{t.popupBlockedHint}</p>
                  <a
                    href={standaloneUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-bold text-cyan-300 underline hover:text-cyan-200"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {t.openInBrowserToSignIn}
                  </a>
                </div>
              )}
            </div>
          </div>
        ) : showOnboarding ? (
          /* Create or Join Group View */
          <div className="ios-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-24 pt-4">
            {memberships.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSetupMode('none');
                  setActionError(null);
                  setInviteLookupError(null);
                }}
                className="mb-3 self-start text-xs font-semibold text-cyan-300 hover:text-cyan-200"
              >
                ← {t.cancelBtn}
              </button>
            )}

            <div className="mb-4 grid shrink-0 grid-cols-2 rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setSetupMode('create');
                  setActionError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-bold transition ${
                  effectiveSetupTab === 'create'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <FolderPlus className="h-4 w-4" />
                {t.createGroupTab}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSetupMode('join');
                  setActionError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-bold transition ${
                  effectiveSetupTab === 'join'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <KeyRound className="h-4 w-4" />
                {t.joinGroupTab}
              </button>
            </div>

            {actionError && (
              <div
                role="alert"
                className="mb-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
              >
                {actionError}
              </div>
            )}

            {effectiveSetupTab === 'create' ? (
              <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3 text-xs">
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-300">{t.groupNameLabel} *</span>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder={t.groupNamePlaceholder}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-white outline-none focus:border-cyan-400 sm:text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-semibold text-slate-300">{t.homeSpotLabel}</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={newHomeSpot}
                    onChange={(e) => setNewHomeSpot(e.target.value)}
                    placeholder={t.homeSpotPlaceholder}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-white outline-none focus:border-cyan-400 sm:text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-semibold text-slate-300">{t.groupDescLabel}</span>
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={newGroupDesc}
                    onChange={(e) => setNewGroupDesc(e.target.value)}
                    placeholder={t.groupDescPlaceholder}
                    className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-semibold text-slate-300">{t.riderNameLabel} *</span>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={riderNameInput}
                    onChange={(e) => setRiderNameInput(e.target.value)}
                    placeholder={t.riderNamePlaceholder}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-white outline-none focus:border-cyan-400 sm:text-sm"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busyAction}
                  className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 py-3 text-sm font-extrabold text-slate-950 shadow-md shadow-cyan-500/25 transition hover:from-cyan-300 hover:to-emerald-300 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  {t.createGroupSubmit}
                </button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleJoinSubmit(e)} className="space-y-3 text-xs">
                <div className="space-y-1">
                  <label className="block font-semibold text-slate-300">
                    {t.inviteCodeLabel} *
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      maxLength={24}
                      value={joinCodeInput}
                      onChange={(e) => {
                        setJoinCodeInput(e.target.value.toUpperCase());
                        setInvitePreview(null);
                        setInviteLookupError(null);
                      }}
                      placeholder={t.inviteCodePlaceholder}
                      className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-base tracking-wider text-white uppercase outline-none focus:border-cyan-400 sm:text-sm"
                    />
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleLookupInvite()}
                      className="shrink-0 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {t.lookupInviteBtn}
                    </button>
                  </div>
                </div>

                {inviteLookupError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
                  >
                    {inviteLookupError}
                  </div>
                )}

                {invitePreview && (
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-emerald-100">
                    <div className="text-xs font-extrabold">
                      {t.inviteFoundPreview(invitePreview.groupName)}
                    </div>
                    {invitePreview.homeSpot && (
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-emerald-200/80">
                        <MapPin className="h-3 w-3" />
                        {invitePreview.homeSpot}
                      </div>
                    )}
                  </div>
                )}

                <label className="block space-y-1">
                  <span className="font-semibold text-slate-300">{t.riderNameLabel} *</span>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={riderNameInput}
                    onChange={(e) => setRiderNameInput(e.target.value)}
                    placeholder={t.riderNamePlaceholder}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-white outline-none focus:border-cyan-400 sm:text-sm"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busyAction}
                  className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 py-3 text-sm font-extrabold text-slate-950 shadow-md shadow-cyan-500/25 transition hover:from-cyan-300 hover:to-emerald-300 disabled:opacity-50"
                >
                  <Users className="h-4 w-4" />
                  {t.joinGroupSubmit}
                </button>
              </form>
            )}
          </div>
        ) : (
          /* Main Group Hub */
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Group Switcher + Add/Join */}
            <div className="flex items-center gap-2 border-b border-slate-800/80 bg-slate-950/60 px-4 py-2.5">
              <select
                aria-label={t.switchGroup}
                value={activeGroupId || ''}
                onChange={(e) => onSelectGroup(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-bold text-white outline-none focus:border-cyan-400"
              >
                {memberships.map((m) => (
                  <option key={m.groupId} value={m.groupId}>
                    {m.groupName}
                    {m.homeSpot ? ` (${m.homeSpot})` : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSetupMode('create')}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-cyan-300 hover:border-cyan-400/50 hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.addOrJoinGroup}</span>
              </button>
            </div>

            {/* Tabs */}
            <div className="grid shrink-0 grid-cols-4 border-b border-slate-800/80 bg-slate-950/40 px-2 pt-2 text-[11px] sm:px-3 sm:text-xs">
              {(
                [
                  ['sessions', t.tabSessions, Compass, null],
                  ['leaderboard', t.tabLeaderboard, Trophy, null],
                  ['gear', t.tabGear, Wrench, gearSetups.length],
                  ['members', t.tabMembers, Users, null],
                ] as const
              ).map(([key, label, Icon, badge]) => {
                const active = activeTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`flex items-center justify-center gap-1 border-b-2 pb-2.5 pt-1 font-bold transition ${
                      active
                        ? 'border-cyan-400 text-cyan-300'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                    {badge !== null && badge > 0 && (
                      <span className="rounded-full bg-cyan-400/20 px-1.5 py-0.2 text-[10px] font-extrabold text-cyan-200">
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Tab Content */}
            {activeTab === 'sessions' && (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="ios-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 pb-24 pt-4">
                  {/* Action Strip */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={onUploadGpxForGroup}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-sky-500 px-3 py-2.5 text-xs font-extrabold text-slate-950 shadow-sm shadow-cyan-500/25 transition hover:from-cyan-300 hover:to-sky-400 active:scale-[0.98]"
                    >
                      <Upload className="h-4 w-4 shrink-0" />
                      <span>{t.uploadAndSaveGpx}</span>
                    </button>
                    {currentSession?.isLocalPreview && (
                      <button
                        type="button"
                        onClick={onSaveCurrentSession}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-400/50 bg-emerald-500/15 px-3 py-2.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25 active:scale-[0.98]"
                      >
                        <Save className="h-4 w-4 shrink-0" />
                        <span className="truncate">{t.saveCurrentPreview}</span>
                      </button>
                    )}
                  </div>

                  {/* Group KPI Strip */}
                  <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-center">
                    <div>
                      <div className="text-[10px] text-slate-400">{t.kpiSessions}</div>
                      <div className="text-sm font-extrabold text-white">
                        {groupKpis.sessionCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">{t.kpiFlights}</div>
                      <div className="text-sm font-extrabold text-slate-100">
                        {groupKpis.totalFlights}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">{t.kpiBestTime}</div>
                      <div className="text-sm font-extrabold text-cyan-300">
                        {groupKpis.bestTimeSec > 0
                          ? formatDurationCompact(groupKpis.bestTimeSec)
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">{t.kpiBestDist}</div>
                      <div className="text-sm font-extrabold text-emerald-300">
                        {groupKpis.bestDistM > 0 ? formatDistance(groupKpis.bestDistM) : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Search & Filters */}
                  {sessions.length > 0 && (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={t.searchPlaceholder}
                          className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pl-8 pr-3 text-xs text-white outline-none focus:border-cyan-400"
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                        <select
                          value={riderFilter}
                          onChange={(e) => setRiderFilter(e.target.value)}
                          className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-200 outline-none focus:border-cyan-400"
                        >
                          <option value="all">{t.filterAllRiders}</option>
                          {uniqueRiders.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>

                        <select
                          value={spotFilter}
                          onChange={(e) => setSpotFilter(e.target.value)}
                          className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-200 outline-none focus:border-cyan-400"
                        >
                          <option value="all">{t.filterAllSpots}</option>
                          {uniqueSpots.map((sp) => (
                            <option key={sp} value={sp}>
                              {sp}
                            </option>
                          ))}
                        </select>

                        <select
                          value={sortBy}
                          onChange={(e) => setSortBy(e.target.value as SortKey)}
                          className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-200 outline-none focus:border-cyan-400"
                        >
                          <option value="newest">{t.sortNewest}</option>
                          <option value="longestTime">{t.sortLongestTime}</option>
                          <option value="longestDist">{t.sortLongestDist}</option>
                          <option value="bestGlide">{t.sortBestGlide}</option>
                          <option value="maxSpeed">{t.sortMaxSpeed}</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {/* Session Cards */}
                  {sessions.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-10 text-center">
                      <Compass className="mx-auto mb-2.5 h-9 w-9 text-slate-600" />
                      <p className="text-sm font-bold text-slate-200">{t.noSessionsYet}</p>
                      <p className="mx-auto mt-1 max-w-xs text-xs text-slate-400">
                        {t.noSessionsHint}
                      </p>
                    </div>
                  ) : filteredSessions.length === 0 ? (
                    <div className="rounded-2xl border border-slate-800 bg-slate-900/40 px-4 py-8 text-center text-xs text-slate-400">
                      {t.noMatchingSessions}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {filteredSessions.map((s) => {
                        const isPlaying = currentSession?.id === s.id;
                        const canEdit = s.ownerId === user.uid;
                        const canDelete = s.ownerId === user.uid || isOwner;
                        const gearParts = [s.frontWing, s.stabilizer, s.mast, s.board].filter(
                          Boolean,
                        );
                        return (
                          <div
                            key={s.id}
                            className={`rounded-2xl border p-3 transition ${
                              isPlaying
                                ? 'border-cyan-400/70 bg-cyan-500/10 shadow-md shadow-cyan-500/10'
                                : 'border-slate-800 bg-slate-900/75 hover:border-slate-700'
                            }`}
                          >
                            {/* Top Row */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[11px] font-bold text-cyan-200">
                                    <RiderColorDot
                                      member={members.find((mm) => mm.userId === s.ownerId)}
                                    />
                                    {members.find((mm) => mm.userId === s.ownerId)?.displayName || s.riderName || 'Rider'}
                                  </span>
                                  {s.spot && (
                                    <span className="inline-flex items-center gap-0.5 text-[11px] text-slate-300">
                                      <MapPin className="h-3 w-3 text-slate-400" />
                                      {s.spot}
                                    </span>
                                  )}
                                  <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                    {START_TYPE_LABELS[lang][s.startType] || s.startType}
                                  </span>
                                </div>
                                <h3 className="mt-1 truncate text-sm font-bold text-white">
                                  {s.startedAt ? `${new Date(s.startedAt).toLocaleDateString(lang === 'ja' ? 'ja-JP' : 'en-CA')} ` : ''}
                                  {s.title}
                                </h3>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  onReplaySession(s, null);
                                  onClose();
                                }}
                                className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-extrabold transition active:scale-95 ${
                                  isPlaying
                                    ? 'bg-emerald-400 text-slate-950'
                                    : 'bg-cyan-400 text-slate-950 hover:bg-cyan-300'
                                }`}
                              >
                                <Play className="h-3.5 w-3.5 fill-current" />
                                {isPlaying ? t.nowPlaying : t.replayIn3d}
                              </button>
                            </div>

                            {/* Key Metrics */}
                            <div className="mt-2.5 grid grid-cols-4 gap-1.5 rounded-xl bg-slate-950/75 px-2.5 py-2 text-center text-[11px]">
                              <div>
                                <div className="text-[10px] text-slate-500">{t.kpiFlights}</div>
                                <div className="font-bold text-slate-100">
                                  {s.summary.runCount}
                                  <span className="ml-0.5 text-[10px] font-normal text-slate-400">
                                    {t.flightsUnit}
                                  </span>
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500">{t.kpiBestTime}</div>
                                <div className="font-bold text-cyan-300">
                                  {formatDurationCompact(s.summary.longestRunSec)}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500">{t.kpiBestDist}</div>
                                <div className="font-bold text-emerald-300">
                                  {formatDistance(s.summary.longestRunDistanceM)}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500">{t.hudGlide}</div>
                                <div className="font-bold text-sky-300">
                                  {s.summary.avgGlideMetersPerPump > 0
                                    ? `${s.summary.avgGlideMetersPerPump.toFixed(2)} m/p`
                                    : formatSpeed(s.summary.avgFlightSpeedMs, unit, 1)}
                                </div>
                              </div>
                            </div>

                            {/* Gear Chips */}
                            {gearParts.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {gearParts.map((part, idx) => (
                                  <span
                                    key={idx}
                                    className="rounded-md border border-slate-800 bg-slate-950/80 px-2 py-0.5 text-[10px] text-slate-300"
                                  >
                                    {part}
                                  </span>
                                ))}
                              </div>
                            )}

                            {/* Conditions / Notes */}
                            {(s.conditions || s.notes) && (
                              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                                {[s.conditions, s.notes].filter(Boolean).join(' — ')}
                              </p>
                            )}

                            {/* Owner Actions */}
                            {(canEdit || canDelete) && (
                              <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-slate-800/70 pt-2 text-[11px]">
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => onEditSession(s)}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    {t.editMeta}
                                  </button>
                                )}
                                {canDelete &&
                                  (confirmDeleteId === s.id ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void onDeleteSession(s);
                                          setConfirmDeleteId(null);
                                        }}
                                        className="rounded-lg bg-rose-500 px-2.5 py-1 font-bold text-white hover:bg-rose-400"
                                      >
                                        {t.confirmDelete}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="rounded-lg bg-slate-800 px-2 py-1 text-slate-300 hover:text-white"
                                      >
                                        {t.cancelBtn}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(s.id)}
                                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-slate-400 hover:bg-rose-950/70 hover:text-rose-300"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      {t.deleteBtn}
                                    </button>
                                  ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'leaderboard' && (
              <div className="ios-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-24 pt-4">
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {(
                    [
                      ['longestTime', t.lbLongestTime],
                      ['longestDist', t.lbLongestDist],
                      ['bestGlide', t.lbBestGlide],
                      ['topSpeed', t.lbTopSpeed],
                      ['totalFlight', t.lbTotalFlight],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setLbCategory(key)}
                      className={`rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition ${
                        lbCategory === key
                          ? 'bg-cyan-400 text-slate-950 shadow-sm shadow-cyan-500/25'
                          : 'border border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <p className="mb-2.5 text-[11px] text-slate-400">{t.lbTapToReplay}</p>

                {leaderboardEntries.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-10 text-center">
                    <Trophy className="mx-auto mb-2 h-8 w-8 text-slate-600" />
                    <p className="text-xs text-slate-400">{t.lbNoData}</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {leaderboardEntries.map((row, idx) => {
                      const rank = idx + 1;
                      const badgeCls =
                        rank === 1
                          ? 'bg-amber-400 text-slate-950'
                          : rank === 2
                            ? 'bg-slate-300 text-slate-950'
                            : rank === 3
                              ? 'bg-amber-700 text-amber-50'
                              : 'bg-slate-800 text-slate-300';
                      return (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => {
                            onReplaySession(row.session, row.runIndex);
                            onClose();
                          }}
                          className="flex w-full items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-3 text-left transition hover:border-cyan-400/50 hover:bg-slate-900 active:scale-[0.99]"
                        >
                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${badgeCls}`}
                          >
                            {rank <= 3 ? <Award className="h-4 w-4" /> : rank}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-extrabold text-white">
                                {row.riderName}
                              </span>
                              <span className="shrink-0 text-sm font-black text-cyan-300">
                                {row.valueLabel}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-300">
                              {row.subLabel}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-slate-500">
                              {row.spotLabel && <span>{row.spotLabel}</span>}
                              {row.gearLabel && <span>{row.gearLabel}</span>}
                              <span>{row.dateLabel}</span>
                            </div>
                          </div>
                          <Play className="h-4 w-4 shrink-0 text-cyan-400" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'gear' && (
              <QuiverView
                lang={lang}
                uid={user.uid}
                gearSetups={gearSetups}
                sessions={sessions}
                onCreateGear={onCreateGear}
                onUpdateGear={onUpdateGear}
                onDeleteGear={onDeleteGear}
              />
            )}

            {activeTab === 'members' && !activeGroup && (
              <div className="ios-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-24 pt-10 text-center text-xs text-slate-400">
                {lang === 'ja'
                  ? 'グループ情報を読み込み中です…（表示されない場合は一度リロードしてください）'
                  : 'Loading group details… (Please reload if this persists.)'}
              </div>
            )}

            {activeTab === 'members' && activeGroup && (
              <div className="ios-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-24 pt-4 text-xs">
                {/* Invite Code Card */}
                <div className="rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/10 to-slate-900/90 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-cyan-200">
                      <KeyRound className="h-4 w-4 text-cyan-400" />
                      {t.inviteCardTitle}
                    </div>
                    {isOwner &&
                      (confirmRotate ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              void onRotateInvite();
                              setConfirmRotate(false);
                            }}
                            className="rounded-lg bg-amber-400 px-2 py-1 text-[11px] font-bold text-slate-950"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRotate(false)}
                            className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-slate-300"
                          >
                            {t.cancelBtn}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRotate(true)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/80 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                        >
                          <RefreshCw className="h-3 w-3" />
                          {t.rotateInviteCode}
                        </button>
                      ))}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                    {t.inviteCardHint}
                  </p>
                  {confirmRotate && (
                    <p className="mt-1.5 text-[11px] font-semibold text-amber-300">
                      {t.rotateInviteConfirm}
                    </p>
                  )}

                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2.5">
                    <span className="font-mono text-base font-extrabold tracking-widest text-white">
                      {activeGroup.inviteCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyInvite('code')}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
                    >
                      {copiedType === 'code' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          {t.copied}
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          {t.copyInviteCode}
                        </>
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyInvite('link')}
                    className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-cyan-400 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-cyan-300 active:scale-[0.99]"
                  >
                    {copiedType === 'link' ? (
                      <>
                        <Check className="h-4 w-4" />
                        {t.copied}
                      </>
                    ) : (
                      <>
                        <Link2 className="h-4 w-4" />
                        {t.copyInviteLink}
                      </>
                    )}
                  </button>
                </div>

                {/* My Display Name */}
                {myMember && (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
                    <div className="mb-2 font-bold text-slate-200">{t.myProfileTitle}</div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={60}
                        value={editingProfileName}
                        onChange={(e) => setEditingProfileName(e.target.value)}
                        className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                      />
                      <button
                        type="button"
                        disabled={
                          !editingProfileName.trim() ||
                          (editingProfileName.trim() === myMember.displayName &&
                            profileOutline === sanitizeHexColor(myMember.boardOutlineColor, getSavedLocalRiderColors().outline) &&
                            profileCenter === sanitizeHexColor(myMember.boardCenterColor, getSavedLocalRiderColors().center))
                        }
                        onClick={() =>
                          void onUpdateDisplayName(editingProfileName, {
                            boardOutlineColor: profileOutline,
                            boardCenterColor: profileCenter,
                          })
                        }
                        className="rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
                      >
                        {t.saveBtn}
                      </button>
                    </div>
                    <div className="mt-3 flex items-center gap-3">
                      <svg width="26" height="48" viewBox="-8 -15 16 30" aria-hidden="true">
                        <path
                          d="M0 -13 Q5.5 -6 5 8 Q0 12 -5 8 Q-5.5 -6 0 -13Z"
                          fill="#0f172a"
                          stroke={profileOutline}
                          strokeWidth="2.4"
                        />
                        <line x1="0" y1="-10.5" x2="0" y2="7" stroke={profileCenter} strokeWidth="2" />
                      </svg>
                      <div className="flex-1 space-y-2">
                        {(
                          [
                            [t.boardOutlineColorLabel, profileOutline, setProfileOutline],
                            [t.boardCenterColorLabel, profileCenter, setProfileCenter],
                          ] as const
                        ).map(([label, value, setter]) => (
                          <div key={label}>
                            <div className="mb-1 text-[11px] font-semibold text-slate-400">{label}</div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {RIDER_COLOR_SWATCHES.map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  aria-label={c}
                                  onClick={() => setter(c)}
                                  style={{ backgroundColor: c }}
                                  className={`h-5 w-5 rounded-full border-2 ${
                                    value.toLowerCase() === c.toLowerCase() ? 'border-white' : 'border-slate-700'
                                  }`}
                                />
                              ))}
                              <input
                                type="color"
                                aria-label={t.riderColorCustom}
                                title={t.riderColorCustom}
                                value={value}
                                onChange={(e) => setter(e.target.value)}
                                className="h-6 w-8 cursor-pointer rounded border border-slate-700 bg-transparent p-0"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Group Info (Editable by owner) */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-bold text-slate-200">{t.groupInfoTitle}</span>
                    {isOwner && !editingGroupInfo && (
                      <button
                        type="button"
                        onClick={() => setEditingGroupInfo(true)}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-cyan-300 hover:bg-slate-800"
                      >
                        <Pencil className="h-3 w-3" />
                        {t.editMeta}
                      </button>
                    )}
                  </div>

                  {editingGroupInfo ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        maxLength={80}
                        value={editGroupName}
                        onChange={(e) => setEditGroupName(e.target.value)}
                        placeholder={t.groupNamePlaceholder}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                      />
                      <input
                        type="text"
                        maxLength={80}
                        value={editGroupSpot}
                        onChange={(e) => setEditGroupSpot(e.target.value)}
                        placeholder={t.homeSpotPlaceholder}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                      />
                      <textarea
                        rows={2}
                        maxLength={300}
                        value={editGroupDesc}
                        onChange={(e) => setEditGroupDesc(e.target.value)}
                        placeholder={t.groupDescPlaceholder}
                        className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingGroupInfo(false)}
                          className="rounded-lg bg-slate-800 px-3 py-1 text-[11px] text-slate-300"
                        >
                          {t.cancelBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onUpdateGroupInfo({
                              name: editGroupName,
                              homeSpot: editGroupSpot,
                              description: editGroupDesc,
                            });
                            setEditingGroupInfo(false);
                          }}
                          className="rounded-lg bg-cyan-400 px-3 py-1 text-[11px] font-bold text-slate-950"
                        >
                          {t.saveBtn}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1 text-slate-300">
                      <div className="font-bold text-white">{activeGroup.name}</div>
                      {activeGroup.homeSpot && (
                        <div className="flex items-center gap-1 text-[11px] text-cyan-300">
                          <MapPin className="h-3 w-3" />
                          {activeGroup.homeSpot}
                        </div>
                      )}
                      {activeGroup.description && (
                        <p className="text-[11px] leading-relaxed text-slate-400">
                          {activeGroup.description}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Member Roster */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between font-bold text-slate-200">
                    <span>
                      {t.membersTitle} ({members.length})
                    </span>
                  </div>
                  {members.map((m) => {
                    const stats = memberStats.get(m.userId);
                    const isSelf = m.userId === user.uid;
                    return (
                      <div
                        key={m.userId}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/75 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <RiderColorDot member={m} />
                            <span className="truncate font-bold text-white">{m.displayName}</span>
                            {m.role === 'owner' ? (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                <Crown className="h-2.5 w-2.5" />
                                {t.ownerBadge}
                              </span>
                            ) : (
                              <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                {t.memberBadge}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {stats ? (
                              <>
                                {stats.sessions} {t.kpiSessions} · {t.kpiBestTime}{' '}
                                {formatDurationCompact(stats.bestSec)} ·{' '}
                                {formatDistance(stats.bestDistM)}
                              </>
                            ) : (
                              `0 ${t.kpiSessions}`
                            )}
                          </div>
                        </div>

                        {isOwner && !isSelf && (
                          confirmKickUid === m.userId ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  void onRemoveMember(m.userId);
                                  setConfirmKickUid(null);
                                }}
                                className="rounded-lg bg-rose-500 px-2 py-1 text-[10px] font-bold text-white"
                              >
                                OK
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKickUid(null)}
                                className="rounded-lg bg-slate-800 px-2 py-1 text-[10px] text-slate-300"
                              >
                                {t.cancelBtn}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKickUid(m.userId)}
                              title={t.removeMemberBtn}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-950/70 hover:text-rose-300"
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Leave Group (non-owners) */}
                {!isOwner && (
                  <div className="border-t border-slate-800 pt-3">
                    {confirmLeave ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 p-2.5">
                        <span className="text-[11px] text-rose-200">{t.leaveGroupConfirm}</span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void onLeaveGroup();
                              setConfirmLeave(false);
                            }}
                            className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-bold text-white"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmLeave(false)}
                            className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300"
                          >
                            {t.cancelBtn}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmLeave(true)}
                        className="w-full rounded-xl border border-rose-500/30 bg-rose-950/20 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-950/50"
                      >
                        {t.leaveGroupBtn}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
