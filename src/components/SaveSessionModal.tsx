import React, { useEffect, useMemo, useState } from 'react';
import { Check, Compass, Save, Sparkles, Waves, Wrench, X } from 'lucide-react';
import type {
  GearSetup,
  GearSetupInput,
  PumpfoilSession,
  SessionMetaInput,
  SpeedUnit,
  StartType,
} from '../types';
import { START_TYPE_LABELS, UI_TEXT, type Lang } from '../i18n';
import { formatDistance, formatDurationCompact, formatSpeed } from '../utils/metrics';
import { useVisualViewport } from '../hooks/useVisualViewport';

interface SaveSessionModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  session: PumpfoilSession | null;
  groupName: string;
  defaultRiderName: string;
  defaultSpot: string;
  existingSessions: PumpfoilSession[];
  gearSetups: GearSetup[];
  lang: Lang;
  unit: SpeedUnit;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (meta: SessionMetaInput) => Promise<void>;
  onQuickSaveGear?: (input: GearSetupInput) => Promise<GearSetup>;
}

const START_TYPES: readonly StartType[] = ['dock', 'beach', 'flat', 'wake', 'other'] as const;

export const SaveSessionModal: React.FC<SaveSessionModalProps> = ({
  open,
  mode,
  session,
  groupName,
  defaultRiderName,
  defaultSpot,
  existingSessions,
  gearSetups,
  lang,
  unit,
  saving,
  error,
  onClose,
  onSubmit,
  onQuickSaveGear,
}) => {
  const t = UI_TEXT[lang];
  const vp = useVisualViewport(open);
  const [title, setTitle] = useState('');
  const [riderName, setRiderName] = useState('');
  const [spot, setSpot] = useState('');
  const [startType, setStartType] = useState<StartType>('dock');
  const [gearSetupId, setGearSetupId] = useState('');
  const [frontWing, setFrontWing] = useState('');
  const [stabilizer, setStabilizer] = useState('');
  const [mast, setMast] = useState('');
  const [board, setBoard] = useState('');
  const [conditions, setConditions] = useState('');
  const [notes, setNotes] = useState('');
  const [saveToQuiver, setSaveToQuiver] = useState(false);

  useEffect(() => {
    if (!open || !session) return;
    setTitle(session.title || '');
    setRiderName(defaultRiderName || session.riderName || 'Rider');
    setSpot(session.spot || defaultSpot || '');
    setStartType(session.startType || 'dock');
    setGearSetupId(session.gearSetupId || '');
    setFrontWing(session.frontWing || '');
    setStabilizer(session.stabilizer || '');
    setMast(session.mast || '');
    setBoard(session.board || '');
    setConditions(session.conditions || '');
    setNotes(session.notes || '');
    setSaveToQuiver(false);
  }, [open, session, defaultRiderName, defaultSpot]);

  const recentSpots = useMemo(() => {
    const set = new Set<string>();
    if (defaultSpot.trim()) set.add(defaultSpot.trim());
    for (const s of existingSessions) {
      if (s.spot?.trim()) set.add(s.spot.trim());
      if (set.size >= 6) break;
    }
    return Array.from(set);
  }, [existingSessions, defaultSpot]);

  const recentGears = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      label: string;
      frontWing: string;
      stabilizer: string;
      mast: string;
      board: string;
    }> = [];
    for (const s of existingSessions) {
      if (!s.frontWing && !s.board && !s.stabilizer && !s.mast) continue;
      const key = `${s.frontWing}|${s.stabilizer}|${s.mast}|${s.board}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = [s.frontWing, s.stabilizer, s.board].filter(Boolean).join(' · ') || s.mast;
      list.push({
        label,
        frontWing: s.frontWing,
        stabilizer: s.stabilizer,
        mast: s.mast,
        board: s.board,
      });
      if (list.length >= 5) break;
    }
    return list;
  }, [existingSessions]);

  if (!open || !session) return null;

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let resolvedGearId = gearSetupId;
    if (saveToQuiver && !resolvedGearId && onQuickSaveGear && (frontWing.trim() || board.trim())) {
      const created = await onQuickSaveGear({
        name: frontWing.trim() || board.trim(),
        frontWing: frontWing.trim(),
        stabilizer: stabilizer.trim(),
        mast: mast.trim(),
        board: board.trim(),
        notes: '',
      });
      resolvedGearId = created.id;
    }
    await onSubmit({
      title: title.trim() || session.title,
      riderName: riderName.trim() || defaultRiderName || 'Rider',
      spot: spot.trim(),
      startType,
      gearSetupId: resolvedGearId,
      frontWing: frontWing.trim(),
      stabilizer: stabilizer.trim(),
      mast: mast.trim(),
      board: board.trim(),
      conditions: conditions.trim(),
      notes: notes.trim(),
    });
  };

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
      className="fixed inset-x-0 z-50 flex items-center justify-center bg-slate-950/80 px-3 backdrop-blur-sm sm:px-4"
      style={{
        top: `${vp.offsetTop}px`,
        height: vp.height ? `${vp.height}px` : '100dvh',
        paddingTop: vp.keyboardOpen ? '0.5rem' : 'max(0.75rem, env(safe-area-inset-top, 0px))',
        paddingBottom: vp.keyboardOpen ? '0.5rem' : 'max(0.75rem, env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'create' ? t.saveModalTitle : t.editModalTitle}
        onFocusCapture={handleFocusCapture}
        className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 shadow-2xl shadow-black/75"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-emerald-400 text-slate-950">
              <Save className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-extrabold text-white">
                {mode === 'create' ? t.saveModalTitle : t.editModalTitle}
              </h2>
              <p className="truncate text-[11px] text-cyan-300/90">{groupName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
            aria-label={t.closeLabel}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleFormSubmit(e)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="ios-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 pb-16 pt-3.5 text-xs">
            {/* Session Telemetry Strip */}
            <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-cyan-500/20 bg-slate-950/80 p-2.5 text-center">
              <div>
                <div className="text-[10px] text-slate-400">{t.kpiFlights}</div>
                <div className="font-bold text-white">
                  {session.summary.runCount}
                  <span className="ml-0.5 text-[10px] font-normal text-slate-400">
                    {t.flightsUnit}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.kpiBestTime}</div>
                <div className="font-bold text-cyan-300">
                  {formatDurationCompact(session.summary.longestRunSec)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.kpiBestDist}</div>
                <div className="font-bold text-emerald-300">
                  {formatDistance(session.summary.longestRunDistanceM)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.avgPrefix}</div>
                <div className="font-bold text-slate-100">
                  {formatSpeed(session.summary.avgFlightSpeedMs, unit, 1)}
                </div>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="break-all rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
              >
                {error}
              </div>
            )}

            {/* Title & Rider */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-300">{t.sessionTitleLabel} *</span>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none transition focus:border-cyan-400 sm:text-xs"
                />
              </label>

            </div>

            {/* Spot & Start Type */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block space-y-1">
                  <span className="flex items-center gap-1 font-semibold text-slate-300">
                    <Compass className="h-3.5 w-3.5 text-cyan-400" />
                    {t.spotLabel}
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    value={spot}
                    onChange={(e) => setSpot(e.target.value)}
                    placeholder={t.spotPlaceholder}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none transition focus:border-cyan-400 sm:text-xs"
                  />
                </label>
                {recentSpots.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {recentSpots.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setSpot(sp)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                          spot === sp
                            ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-950/80 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                        }`}
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <label className="block space-y-1">
                <span className="flex items-center gap-1 font-semibold text-slate-300">
                  <Waves className="h-3.5 w-3.5 text-cyan-400" />
                  {t.startTypeLabel}
                </span>
                <select
                  value={startType}
                  onChange={(e) => setStartType(e.target.value as StartType)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none transition focus:border-cyan-400 sm:text-xs"
                >
                  {START_TYPES.map((st) => (
                    <option key={st} value={st}>
                      {START_TYPE_LABELS[lang][st]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Select from Personal Saved Quiver */}
            {gearSetups.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-300">
                  <Wrench className="h-3.5 w-3.5" />
                  {t.selectFromMyQuiver}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {gearSetups.map((g) => {
                    const selected = gearSetupId === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setGearSetupId(g.id);
                          setFrontWing(g.frontWing || g.name);
                          setStabilizer(g.stabilizer);
                          setMast(g.mast);
                          setBoard(g.board);
                          setSaveToQuiver(false);
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                          selected
                            ? 'border-cyan-400 bg-cyan-400/20 text-cyan-100'
                            : 'border-slate-700/80 bg-slate-900 text-slate-200 hover:border-cyan-400/60 hover:bg-cyan-500/15 hover:text-cyan-200'
                        }`}
                      >
                        {g.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quick-fill Gear from Group */}
            {recentGears.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                  <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                  {t.quickFillGear}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recentGears.map((g, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        setGearSetupId('');
                        setFrontWing(g.frontWing);
                        setStabilizer(g.stabilizer);
                        setMast(g.mast);
                        setBoard(g.board);
                      }}
                      className="rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/15 hover:text-cyan-200"
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Gear Grid */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-300">{t.frontWingLabel}</span>
                <input
                  type="text"
                  maxLength={80}
                  value={frontWing}
                  onChange={(e) => {
                    setGearSetupId('');
                    setFrontWing(e.target.value);
                  }}
                  placeholder={t.frontWingPlaceholder}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-300">{t.stabilizerLabel}</span>
                <input
                  type="text"
                  maxLength={80}
                  value={stabilizer}
                  onChange={(e) => {
                    setGearSetupId('');
                    setStabilizer(e.target.value);
                  }}
                  placeholder={t.stabilizerPlaceholder}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-300">{t.mastLabel}</span>
                <input
                  type="text"
                  maxLength={80}
                  value={mast}
                  onChange={(e) => {
                    setGearSetupId('');
                    setMast(e.target.value);
                  }}
                  placeholder={t.mastPlaceholder}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-300">{t.boardLabel}</span>
                <input
                  type="text"
                  maxLength={80}
                  value={board}
                  onChange={(e) => {
                    setGearSetupId('');
                    setBoard(e.target.value);
                  }}
                  placeholder={t.boardPlaceholder}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
                />
              </label>
            </div>

            {onQuickSaveGear && !gearSetupId && (frontWing.trim() || board.trim()) && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-cyan-200">
                <input
                  type="checkbox"
                  checked={saveToQuiver}
                  onChange={(e) => setSaveToQuiver(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                />
                <span>{t.saveToMyQuiverCheck}</span>
              </label>
            )}

            {/* Conditions & Notes */}
            <label className="block space-y-1">
              <span className="font-semibold text-slate-300">{t.conditionsLabel}</span>
              <input
                type="text"
                maxLength={160}
                value={conditions}
                onChange={(e) => setConditions(e.target.value)}
                placeholder={t.conditionsPlaceholder}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-300">{t.notesLabel}</span>
              <textarea
                rows={2}
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t.notesPlaceholder}
                className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
              />
            </label>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/80 px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40"
            >
              {t.cancelBtn}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-sm shadow-cyan-500/30 transition hover:from-cyan-300 hover:to-emerald-300 active:scale-95 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              {saving
                ? t.saving
                : mode === 'create'
                  ? t.saveToGroupSubmit
                  : t.updateSessionSubmit}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
