import type { SpeedUnit } from '../types';
import type { Lang } from '../i18n';

export function convertSpeed(speedMs: number, unit: SpeedUnit): number {
  if (unit === 'kmh') return speedMs * 3.6;
  if (unit === 'kt') return speedMs * 1.943844;
  return speedMs;
}

export function speedUnitLabel(unit: SpeedUnit): string {
  if (unit === 'kmh') return 'km/h';
  if (unit === 'kt') return 'kt';
  return 'm/s';
}

export function formatSpeed(speedMs: number, unit: SpeedUnit, decimals = 1): string {
  return `${convertSpeed(speedMs, unit).toFixed(decimals)} ${speedUnitLabel(unit)}`;
}

export function formatDuration(totalSec: number, lang: Lang = 'ja'): string {
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (lang === 'en') {
    if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
    return `${s}s`;
  }
  if (m > 0) return `${m}分${String(s).padStart(2, '0')}秒`;
  return `${s}秒`;
}

export function formatDurationHms(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  }
  if (m > 0) {
    return `${m}m ${String(s).padStart(2, '0')}s`;
  }
  return `${s}s`;
}

export function formatDurationCompact(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

export function formatDateTimeLocale(iso: string, lang: Lang = 'ja'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'ja' ? 'ja-JP' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
