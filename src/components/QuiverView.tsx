import React, { useMemo, useState } from 'react';
import { Check, Pencil, Plus, Trash2, Wrench, X } from 'lucide-react';
import type { GearSetup, GearSetupInput, PumpfoilSession } from '../types';
import { UI_TEXT, type Lang } from '../i18n';
import { formatDurationHms } from '../utils/metrics';

interface QuiverViewProps {
  lang: Lang;
  uid: string;
  gearSetups: GearSetup[];
  sessions: PumpfoilSession[];
  onCreateGear: (input: GearSetupInput) => Promise<void>;
  onUpdateGear: (gearId: string, input: GearSetupInput) => Promise<void>;
  onDeleteGear: (gearId: string) => Promise<void>;
}

const EMPTY_FORM: GearSetupInput = {
  name: '',
  frontWing: '',
  stabilizer: '',
  mast: '',
  board: '',
  notes: '',
};

function norm(v: string | undefined): string {
  return (v || '').trim().toLowerCase();
}

function sessionMatchesGear(s: PumpfoilSession, g: GearSetup, uid: string): boolean {
  if (s.ownerId !== uid) return false;
  if (s.gearSetupId && s.gearSetupId === g.id) return true;
  if (s.gearSetupId && s.gearSetupId !== g.id) return false;
  const gWing = norm(g.frontWing || g.name);
  const sWing = norm(s.frontWing);
  if (!gWing || !sWing || gWing !== sWing) return false;
  if (norm(g.stabilizer) && norm(s.stabilizer) && norm(g.stabilizer) !== norm(s.stabilizer)) {
    return false;
  }
  if (norm(g.mast) && norm(s.mast) && norm(g.mast) !== norm(s.mast)) {
    return false;
  }
  if (norm(g.board) && norm(s.board) && norm(g.board) !== norm(s.board)) {
    return false;
  }
  return true;
}

export const QuiverView: React.FC<QuiverViewProps> = ({
  lang,
  uid,
  gearSetups,
  sessions,
  onCreateGear,
  onUpdateGear,
  onDeleteGear,
}) => {
  const t = UI_TEXT[lang];
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<GearSetupInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const statsByGearId = useMemo(() => {
    const map = new Map<string, { count: number; longestSec: number }>();
    for (const g of gearSetups) {
      let count = 0;
      let longestSec = 0;
      for (const s of sessions) {
        if (sessionMatchesGear(s, g, uid)) {
          count += 1;
          if (s.summary.longestRunSec > longestSec) {
            longestSec = s.summary.longestRunSec;
          }
        }
      }
      map.set(g.id, { count, longestSec });
    }
    return map;
  }, [gearSetups, sessions, uid]);

  const openCreateForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
    setFormOpen(true);
  };

  const openEditForm = (gear: GearSetup) => {
    setEditingId(gear.id);
    setForm({
      name: gear.name,
      frontWing: gear.frontWing,
      stabilizer: gear.stabilizer,
      mast: gear.mast,
      board: gear.board,
      notes: gear.notes,
    });
    setError(null);
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedName = form.name.trim() || form.frontWing.trim();
    if (!resolvedName) return;
    setSaving(true);
    setError(null);
    try {
      const payload: GearSetupInput = {
        name: resolvedName,
        frontWing: form.frontWing.trim() || resolvedName,
        stabilizer: form.stabilizer.trim(),
        mast: form.mast.trim(),
        board: form.board.trim(),
        notes: form.notes.trim(),
      };
      if (editingId) {
        await onUpdateGear(editingId, payload);
      } else {
        await onCreateGear(payload);
      }
      setFormOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ios-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 pb-24 pt-4">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-extrabold tracking-tight text-white">
          {t.savedQuiverTitle(gearSetups.length)}
        </h3>
        {!formOpen && (
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-sky-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 shadow-sm shadow-cyan-500/25 transition hover:from-cyan-300 hover:to-sky-400 active:scale-95"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.addGearBtn}
          </button>
        )}
      </div>

      {/* Add / Edit Gear Form */}
      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3 rounded-2xl border border-cyan-500/40 bg-slate-900/90 p-3.5 text-xs shadow-lg shadow-black/40"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-extrabold text-cyan-300">
              <Wrench className="h-4 w-4" />
              <span>{editingId ? t.editGearTitle : t.newGearTitle}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
                setError(null);
              }}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label={t.closeLabel}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-300">{t.gearNameLabel} *</span>
              <input
                type="text"
                required
                maxLength={80}
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder={t.gearNamePlaceholder}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-300">{t.frontWingLabel}</span>
              <input
                type="text"
                maxLength={80}
                value={form.frontWing}
                onChange={(e) => setForm((prev) => ({ ...prev, frontWing: e.target.value }))}
                placeholder={t.frontWingPlaceholder}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-300">{t.stabilizerLabel}</span>
              <input
                type="text"
                maxLength={80}
                value={form.stabilizer}
                onChange={(e) => setForm((prev) => ({ ...prev, stabilizer: e.target.value }))}
                placeholder={t.stabilizerPlaceholder}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-300">{t.mastLabel}</span>
              <input
                type="text"
                maxLength={80}
                value={form.mast}
                onChange={(e) => setForm((prev) => ({ ...prev, mast: e.target.value }))}
                placeholder={t.mastPlaceholder}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-300">{t.boardLabel}</span>
              <input
                type="text"
                maxLength={80}
                value={form.board}
                onChange={(e) => setForm((prev) => ({ ...prev, board: e.target.value }))}
                placeholder={t.boardPlaceholder}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-300">{t.gearNotesLabel}</span>
            <input
              type="text"
              maxLength={300}
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder={t.gearNotesPlaceholder}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-cyan-400 sm:text-xs"
            />
          </label>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
            >
              {t.cancelBtn}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-1.5 text-xs font-extrabold text-slate-950 hover:from-cyan-300 hover:to-emerald-300 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {saving ? t.saving : t.saveBtn}
            </button>
          </div>
        </form>
      )}

      {/* Quiver List */}
      {gearSetups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-10 text-center">
          <Wrench className="mx-auto mb-2.5 h-9 w-9 text-slate-600" />
          <p className="text-sm font-bold text-slate-200">{t.noGearYet}</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-slate-400">
            {t.noGearHint}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {gearSetups.map((gear) => {
            const stats = statsByGearId.get(gear.id) || { count: 0, longestSec: 0 };
            return (
              <div
                key={gear.id}
                className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4 shadow-md shadow-black/30"
              >
                {/* Title & Actions */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="truncate text-base font-extrabold tracking-tight text-white">
                      {gear.name}
                    </h4>
                    {gear.frontWing && (
                      <p className="mt-0.5 truncate text-xs font-semibold text-cyan-300">
                        {gear.frontWing}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {confirmDeleteId === gear.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            void onDeleteGear(gear.id);
                            setConfirmDeleteId(null);
                          }}
                          className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-400"
                        >
                          {t.confirmDelete}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-slate-300"
                        >
                          {t.cancelBtn}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditForm(gear)}
                          title={t.editMeta}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(gear.id)}
                          title={t.deleteBtn}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-950/70 hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Spec Grid (Stab / Mast / Board) */}
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-950/80 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-500">
                      {t.gearStabShort}
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-slate-100">
                      {gear.stabilizer || '—'}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-500">
                      {t.gearMastShort}
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-slate-100">
                      {gear.mast || '—'}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-500">
                      {t.gearBoardShort}
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-slate-100">
                      {gear.board || '—'}
                    </div>
                  </div>
                </div>

                {/* Notes (Fuselage / Shim / etc.) */}
                {gear.notes && (
                  <p className="text-xs leading-relaxed text-slate-300">{gear.notes}</p>
                )}

                {/* Bottom Stats Row */}
                <div className="flex items-center justify-between border-t border-slate-800/80 pt-2.5 text-xs text-slate-400">
                  <span>{t.gearSessionsStat(stats.count)}</span>
                  <span>
                    {t.gearLongestStat(
                      stats.longestSec > 0 ? formatDurationHms(stats.longestSec) : '—',
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
