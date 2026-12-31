import type { DetectedRun, PumpfoilSession, SessionSummary, TrackPoint } from '../types';

interface RawPoint {
  timeMs: number;
  timeIso: string;
  t: number;
  lat: number;
  lng: number;
  d: number;
  s: number;
  c: number;
  p: number;
  h: number;
  e: number;
}

function round(n: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findChildTextByLocalName(parent: Element | null, names: string[]): string | null {
  if (!parent) return null;
  const all = parent.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const local = el.localName.toLowerCase();
    if (names.includes(local) && el.textContent != null) {
      const trimmed = el.textContent.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return null;
}

function findDirectTextByLocalName(parent: Element | null, name: string): string | null {
  if (!parent) return null;
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName.toLowerCase() === name) {
      return child.textContent?.trim() || null;
    }
  }
  return null;
}

function computeMaxRollingSpeedMs(
  pts: RawPoint[],
  windowSec = 5.0,
): { maxSpeedMs: number; peakPt: RawPoint | null } {
  const len = pts.length;
  if (len < 2 || pts[len - 1].t - pts[0].t < windowSec - 0.05) {
    return { maxSpeedMs: 0, peakPt: null };
  }

  let bestSpeed = 0;
  let peakPt: RawPoint | null = null;
  let j = 0;

  for (let i = 0; i < len; i++) {
    const startT = pts[i].t;
    while (j < len && pts[j].t - startT < windowSec - 0.05) {
      j++;
    }
    if (j >= len) break;
    const dt = pts[j].t - startT;
    // Ignore windows that bridge large recording gaps
    if (dt >= windowSec - 0.05 && dt <= windowSec + 3.0) {
      const dist = Math.max(0, pts[j].d - pts[i].d);
      const speed = dist / dt;
      if (speed > bestSpeed) {
        bestSpeed = speed;
        peakPt = pts[Math.floor((i + j) / 2)];
      }
    }
  }

  return { maxSpeedMs: bestSpeed, peakPt };
}

function detectRuns(raw: RawPoint[]): { runs: DetectedRun[]; pointRunIdx: number[] } {
  const n = raw.length;
  const pointRunIdx = new Array<number>(n).fill(0);
  if (n < 4) return { runs: [], pointRunIdx };

  const sessionHasCadence = raw.some((p) => p.c > 0);

  // Estimate typical sampling interval so gap detection adapts to 2Hz (FoilMotion), 1Hz (Garmin), etc.
  const sampleDts: number[] = [];
  const stepStride = Math.max(1, Math.floor(n / 200));
  for (let i = 1; i < n; i += stepStride) {
    const dt = raw[i].t - raw[i - 1].t;
    if (dt > 0 && dt <= 10) sampleDts.push(dt);
  }
  sampleDts.sort((a, b) => a - b);
  const medianDt = sampleDts.length ? sampleDts[Math.floor(sampleDts.length / 2)] : 1.0;
  const GAP_BREAK_SEC = Math.max(3.0, medianDt * 4.5);

  // Calibrated to FoilMotion on-foil detection:
  // capture takeoff launch, break on GPS recording gaps, and exclude non-pumping bursts.
  const SPEED_START = 2.05; // m/s (~7.4 km/h)
  const SPEED_END = 0.9; // m/s (~3.2 km/h)
  const SPEED_RECOVER = 1.75; // m/s (~6.3 km/h)
  const END_HOLD_SEC = 3.5;

  const rawSegments: Array<{ startIdx: number; endIdx: number }> = [];
  let inRun = false;
  let startIdx = 0;

  for (let i = 0; i < n; i++) {
    // End any active run immediately before a GPS recording gap (e.g. underwater/watch pause after touchdown)
    if (inRun && i > 0 && raw[i].t - raw[i - 1].t > GAP_BREAK_SEC) {
      inRun = false;
      const dur = raw[i - 1].t - raw[startIdx].t;
      if (dur >= 3.0) {
        rawSegments.push({ startIdx, endIdx: i - 1 });
      }
    }

    const pt = raw[i];
    if (!inRun && pt.s >= SPEED_START) {
      // Backtrack up to 2.5s (without crossing a GPS gap) to capture takeoff push and initial strokes
      let sIdx = i;
      while (
        sIdx > 0 &&
        raw[i].t - raw[sIdx - 1].t <= 2.5 &&
        raw[sIdx].t - raw[sIdx - 1].t <= GAP_BREAK_SEC &&
        (raw[sIdx - 1].s >= 0.8 || raw[sIdx - 1].c >= 40 || raw[sIdx - 1].p >= 25)
      ) {
        sIdx--;
      }
      inRun = true;
      startIdx = sIdx;
    } else if (inRun && pt.s < SPEED_END) {
      let staysLow = true;
      for (let j = i + 1; j < n && raw[j].t - pt.t <= END_HOLD_SEC; j++) {
        if (raw[j].t - raw[j - 1].t > GAP_BREAK_SEC) break;
        if (raw[j].s >= SPEED_RECOVER) {
          staysLow = false;
          break;
        }
      }
      if (staysLow) {
        inRun = false;
        const dur = raw[i].t - raw[startIdx].t;
        if (dur >= 3.0) {
          rawSegments.push({ startIdx, endIdx: i });
        }
      }
    }
  }
  if (inRun) {
    const endIdx = n - 1;
    if (raw[endIdx].t - raw[startIdx].t >= 3.0) {
      rawSegments.push({ startIdx, endIdx });
    }
  }

  // Merge segments separated by less than 3.5s gap (unless separated by a GPS recording gap)
  const merged: Array<{ startIdx: number; endIdx: number }> = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && raw[seg.startIdx].t - raw[prev.endIdx].t < 3.5) {
      let hasGap = false;
      for (let k = prev.endIdx + 1; k <= seg.startIdx; k++) {
        if (raw[k].t - raw[k - 1].t > GAP_BREAK_SEC) {
          hasGap = true;
          break;
        }
      }
      if (!hasGap) {
        prev.endIdx = Math.max(prev.endIdx, seg.endIdx);
        continue;
      }
    }
    merged.push({ ...seg });
  }

  // Cap at 60 segments to stay strictly within schema bounds, prioritizing the longest-duration runs
  const MAX_RUNS = 60;
  const bounded =
    merged.length > MAX_RUNS
      ? merged
          .map((seg, origOrder) => ({
            seg,
            origOrder,
            dur: raw[seg.endIdx].t - raw[seg.startIdx].t,
            dist: raw[seg.endIdx].d - raw[seg.startIdx].d,
          }))
          .sort((a, b) => {
            if (b.dur !== a.dur) return b.dur - a.dur;
            if (b.dist !== a.dist) return b.dist - a.dist;
            return a.origOrder - b.origOrder;
          })
          .slice(0, MAX_RUNS)
          .sort((a, b) => a.origOrder - b.origOrder)
          .map((item) => item.seg)
      : merged;
  const runs: DetectedRun[] = [];

  bounded.forEach((seg, idx) => {
    const slice = raw.slice(seg.startIdx, seg.endIdx + 1);
    const first = slice[0];
    const last = slice[slice.length - 1];
    const durationSec = Math.max(0.1, last.t - first.t);
    const distanceM = Math.max(0, last.d - first.d);

    let maxPointSpeedMs = 0;
    let peakPointSpeedPt = first;
    let speedSum = 0;
    let powerSum = 0;
    let maxPowerW = 0;
    let maxCadenceSpm = 0;
    let hrSum = 0;
    let hrCount = 0;
    let maxHrBpm = 0;

    // Time-weighted accumulators (matching FoilMotion's pump count / power integration)
    let integratedDurSec = 0;
    let totalPumps = 0;
    let cadActiveDurSec = 0;
    let totalEnergyJ = 0;
    let hrWeightedSum = 0;
    let hrWeightedDurSec = 0;

    for (let k = 0; k < slice.length; k++) {
      const p = slice[k];
      speedSum += p.s;
      if (p.s > maxPointSpeedMs) {
        maxPointSpeedMs = p.s;
        peakPointSpeedPt = p;
      }
      powerSum += p.p;
      if (p.p > maxPowerW) maxPowerW = p.p;
      if (p.c > maxCadenceSpm) maxCadenceSpm = p.c;
      if (p.h > 0) {
        hrSum += p.h;
        hrCount++;
        if (p.h > maxHrBpm) maxHrBpm = p.h;
      }

      if (k > 0) {
        const dt = p.t - slice[k - 1].t;
        if (dt > 0 && dt <= GAP_BREAK_SEC) {
          integratedDurSec += dt;
          totalEnergyJ += ((p.p + slice[k - 1].p) / 2) * dt;
          if (p.c > 0) {
            totalPumps += (p.c / 60) * dt;
            cadActiveDurSec += dt;
          }
          if (p.h > 0) {
            hrWeightedSum += p.h * dt;
            hrWeightedDurSec += dt;
          }
        }
      }
    }

    const effectiveDurSec = integratedDurSec > 0 ? integratedDurSec : durationSec;
    const avgCadenceSpm = totalPumps > 0 ? (totalPumps / effectiveDurSec) * 60 : 0;
    const cadActiveRatio = cadActiveDurSec / effectiveDurSec;
    const avgPowerW =
      integratedDurSec > 0 ? totalEnergyJ / integratedDurSec : powerSum / slice.length;
    const avgHrBpm =
      hrWeightedDurSec > 0 ? hrWeightedSum / hrWeightedDurSec : hrCount ? hrSum / hrCount : 0;
    const glideMetersPerPump = totalPumps >= 1 ? distanceM / totalPumps : 0;

    // 5-second rolling max speed (matches FoilMotion's Max 5s); fallback to peak point speed for <5s attempts
    const rolling5s = computeMaxRollingSpeedMs(slice, 5.0);
    const maxSpeedMs = rolling5s.maxSpeedMs > 0 ? rolling5s.maxSpeedMs : maxPointSpeedMs;
    const peakPt = rolling5s.peakPt ?? peakPointSpeedPt;

    // Estimate stall / minimum sustained flight speed (10th percentile of middle 70%)
    const midStart = Math.floor(slice.length * 0.15);
    const midEnd = Math.max(midStart + 1, Math.floor(slice.length * 0.85));
    const midSpeeds = slice
      .slice(midStart, midEnd)
      .map((p) => p.s)
      .sort((a, b) => a - b);
    const minFlightSpeedMs = midSpeeds[Math.floor(midSpeeds.length * 0.1)] ?? 0;

    // HR drift: avg HR of final third minus avg HR of first third
    const third = Math.max(1, Math.floor(slice.length / 3));
    const firstHrs = slice.slice(0, third).filter((p) => p.h > 0);
    const lastHrs = slice.slice(slice.length - third).filter((p) => p.h > 0);
    const firstHrAvg = firstHrs.length
      ? firstHrs.reduce((a, b) => a + b.h, 0) / firstHrs.length
      : 0;
    const lastHrAvg = lastHrs.length
      ? lastHrs.reduce((a, b) => a + b.h, 0) / lastHrs.length
      : 0;
    const hrDriftBpm = firstHrs.length && lastHrs.length ? lastHrAvg - firstHrAvg : 0;

    const avgSpeedMs = durationSec > 0 ? distanceM / durationSec : speedSum / slice.length;
    const cadOk = !sessionHasCadence || (cadActiveRatio >= 0.3 && avgCadenceSpm >= 40);
    const isFlight = durationSec >= 10.0 && distanceM >= 25.0 && maxPointSpeedMs >= 3.2 && cadOk;
    const runNumber = idx + 1;

    for (let k = seg.startIdx; k <= seg.endIdx; k++) {
      pointRunIdx[k] = runNumber;
    }

    runs.push({
      index: runNumber,
      isFlight,
      startTimeIso: first.timeIso,
      startElapsedSec: round(first.t, 1),
      endElapsedSec: round(last.t, 1),
      durationSec: round(durationSec, 1),
      distanceM: round(distanceM, 1),
      maxSpeedMs: round(maxSpeedMs, 2),
      avgSpeedMs: round(avgSpeedMs, 2),
      minFlightSpeedMs: round(minFlightSpeedMs, 2),
      avgCadenceSpm: round(avgCadenceSpm, 1),
      maxCadenceSpm: Math.round(maxCadenceSpm),
      avgPowerW: Math.round(avgPowerW),
      maxPowerW: Math.round(maxPowerW),
      avgHrBpm: Math.round(avgHrBpm),
      maxHrBpm: Math.round(maxHrBpm),
      hrDriftBpm: round(hrDriftBpm, 1),
      glideMetersPerPump: round(glideMetersPerPump, 2),
      startLat: round(first.lat, 6),
      startLng: round(first.lng, 6),
      endLat: round(last.lat, 6),
      endLng: round(last.lng, 6),
      peakSpeedLat: round(peakPt.lat, 6),
      peakSpeedLng: round(peakPt.lng, 6),
    });
  });

  return { runs, pointRunIdx };
}

const MAX_TRACK_POINTS = 4500;

function downsampleTrack(
  raw: RawPoint[],
  pointRunIdx: number[],
  runs: DetectedRun[],
  maxPoints = MAX_TRACK_POINTS,
): { track: TrackPoint[]; truncationWarning?: string } {
  const n = raw.length;
  if (n === 0) return { track: [] };

  // Group point indices by run index (r > 0), and track rest indices separately
  const byRun = new Map<number, number[]>();
  const restIndices: number[] = [];
  let totalActivePts = 0;
  for (let i = 0; i < n; i++) {
    const r = pointRunIdx[i];
    if (r > 0) {
      let arr = byRun.get(r);
      if (!arr) {
        arr = [];
        byRun.set(r, arr);
      }
      arr.push(i);
      totalActivePts++;
    } else {
      restIndices.push(i);
    }
  }

  const selected = new Set<number>();
  let truncationWarning: string | undefined;

  if (totalActivePts <= maxPoints) {
    // All active run points fit within the limit: keep 100% of them
    for (const arr of byRun.values()) {
      for (const i of arr) selected.add(i);
    }
    const restBudget = maxPoints - selected.size;
    if (restBudget > 0 && restIndices.length > 0) {
      if (restIndices.length <= restBudget) {
        restIndices.forEach((i) => selected.add(i));
      } else if (restBudget === 1) {
        selected.add(restIndices[0]);
      } else {
        const step = (restIndices.length - 1) / (restBudget - 1);
        for (let k = 0; k < restBudget; k++) {
          selected.add(restIndices[Math.round(k * step)]);
        }
      }
    }
  } else {
    // Active run points exceed maxPoints: prioritize runs by longest duration first
    const orderedRuns = [...runs].sort((a, b) => b.durationSec - a.durationSec);
    const longestRun = orderedRuns[0];
    const longestIndices = longestRun ? byRun.get(longestRun.index) ?? [] : [];

    if (longestIndices.length > maxPoints) {
      // Single longest run alone exceeds the limit: keep from the start of that run
      for (let k = 0; k < maxPoints; k++) {
        selected.add(longestIndices[k]);
      }
      truncationWarning = `最長ランが上限（${maxPoints.toLocaleString()}点）を超えたため、先頭から${maxPoints.toLocaleString()}点のみ残し、残りは切り捨てました。`;
    } else {
      let keptRuns = 0;
      for (const r of orderedRuns) {
        const arr = byRun.get(r.index);
        if (!arr || arr.length === 0) continue;
        if (selected.size + arr.length <= maxPoints) {
          for (const i of arr) selected.add(i);
          keptRuns++;
        }
      }
      truncationWarning = `データ量が上限（${maxPoints.toLocaleString()}点）を超えたため、最長時間を含むランを優先して残し、残りのデータを切り捨てました（保持: ${keptRuns}/${runs.length}本）。`;
    }
  }

  const sorted = Array.from(selected).sort((a, b) => a - b).slice(0, maxPoints);
  const track = sorted.map((i) => {
    const p = raw[i];
    return {
      t: round(p.t, 1),
      lat: round(p.lat, 6),
      lng: round(p.lng, 6),
      d: round(p.d, 1),
      s: round(p.s, 2),
      c: Math.round(p.c),
      p: Math.round(p.p),
      h: Math.round(p.h),
      e: round(p.e, 1),
      r: pointRunIdx[i],
    };
  });
  return { track, truncationWarning };
}

function smoothRawGps(
  raw: RawPoint[],
  hasExplicitDist: boolean[],
  hasExplicitSpeed: boolean[],
): void {
  const n = raw.length;
  if (n < 3) return;

  const GAP_SEC = 3.0;
  const SIGMA_SEC = 0.75;
  const WINDOW_SEC = 2.0;
  const twoSigmaSq = 2 * SIGMA_SEC * SIGMA_SEC;

  // 1. Split into contiguous segments at GPS gaps so rest jumps are never smoothed across
  const segments: Array<[number, number]> = [];
  let segStart = 0;
  for (let i = 1; i < n; i++) {
    if (raw[i].t - raw[i - 1].t > GAP_SEC) {
      segments.push([segStart, i - 1]);
      segStart = i;
    }
  }
  segments.push([segStart, n - 1]);

  // 2. Spike removal (cold-start jumps and single-point GPS glitches) per segment
  for (const [start, end] of segments) {
    const len = end - start + 1;
    if (len < 3) continue;

    const isSpike = new Array<boolean>(n).fill(false);
    for (let i = start; i <= end; i++) {
      const prevIdx = i > start ? i - 1 : -1;
      const nextIdx = i < end ? i + 1 : -1;

      if (prevIdx >= 0 && nextIdx >= 0) {
        const dPrev = haversineMeters(raw[prevIdx].lat, raw[prevIdx].lng, raw[i].lat, raw[i].lng);
        const dNext = haversineMeters(raw[i].lat, raw[i].lng, raw[nextIdx].lat, raw[nextIdx].lng);
        const dSpan = haversineMeters(raw[prevIdx].lat, raw[prevIdx].lng, raw[nextIdx].lat, raw[nextIdx].lng);
        const dtPrev = Math.max(0.1, raw[i].t - raw[prevIdx].t);
        const dtNext = Math.max(0.1, raw[nextIdx].t - raw[i].t);
        const vPrev = dPrev / dtPrev;
        const vNext = dNext / dtNext;
        const repSpeed = hasExplicitSpeed[i] ? raw[i].s : Math.min(vPrev, vNext);
        const speedLimit = hasExplicitSpeed[i] ? Math.max(8.5, repSpeed * 1.8 + 2.5) : 10.0;

        // Flag if point jumps away and snaps back, or exceeds physical speed limit on both sides
        const roundTripSpike = dPrev + dNext > Math.max(8.0, dSpan * 2.8);
        const bothFast = vPrev > speedLimit && vNext > speedLimit;
        if (roundTripSpike || bothFast) {
          isSpike[i] = true;
        }
      }
    }

    // Also flag leading/trailing cold-start jumps relative to the first/last clean neighbor
    if (end - start >= 2) {
      const firstCheckMax = Math.min(end - 1, start + 5);
      for (let i = start; i <= firstCheckMax; i++) {
        if (isSpike[i]) continue;
        const dNext = haversineMeters(raw[i].lat, raw[i].lng, raw[i + 1].lat, raw[i + 1].lng);
        const dtNext = Math.max(0.1, raw[i + 1].t - raw[i].t);
        const vNext = dNext / dtNext;
        const limit = hasExplicitSpeed[i] ? Math.max(6.0, raw[i].s * 1.8 + 2.5) : 9.0;
        if (vNext > limit) {
          isSpike[i] = true;
        } else {
          break;
        }
      }
    }

    // Replace flagged spikes by linear interpolation between nearest clean neighbors in segment
    for (let i = start; i <= end; i++) {
      if (!isSpike[i]) continue;
      let left = i - 1;
      while (left >= start && isSpike[left]) left--;
      let right = i + 1;
      while (right <= end && isSpike[right]) right++;

      if (left >= start && right <= end) {
        const spanT = Math.max(0.001, raw[right].t - raw[left].t);
        const frac = (raw[i].t - raw[left].t) / spanT;
        raw[i].lat = raw[left].lat + (raw[right].lat - raw[left].lat) * frac;
        raw[i].lng = raw[left].lng + (raw[right].lng - raw[left].lng) * frac;
      } else if (right <= end) {
        raw[i].lat = raw[right].lat;
        raw[i].lng = raw[right].lng;
      } else if (left >= start) {
        raw[i].lat = raw[left].lat;
        raw[i].lng = raw[left].lng;
      }
    }
  }

  // 3. Light time-based Gaussian coordinate smoothing (preserves segment endpoints)
  const outLat = new Float64Array(n);
  const outLng = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    outLat[i] = raw[i].lat;
    outLng[i] = raw[i].lng;
  }

  for (const [start, end] of segments) {
    if (end - start < 2) continue;
    for (let i = start + 1; i < end; i++) {
      const ti = raw[i].t;
      let wSum = 0;
      let latSum = 0;
      let lngSum = 0;
      for (let j = i; j >= start && ti - raw[j].t <= WINDOW_SEC; j--) {
        const dt = raw[j].t - ti;
        const w = Math.exp(-(dt * dt) / twoSigmaSq);
        wSum += w;
        latSum += raw[j].lat * w;
        lngSum += raw[j].lng * w;
      }
      for (let j = i + 1; j <= end && raw[j].t - ti <= WINDOW_SEC; j++) {
        const dt = raw[j].t - ti;
        const w = Math.exp(-(dt * dt) / twoSigmaSq);
        wSum += w;
        latSum += raw[j].lat * w;
        lngSum += raw[j].lng * w;
      }
      if (wSum > 0) {
        outLat[i] = latSum / wSum;
        outLng[i] = lngSum / wSum;
      }
    }
  }

  for (let i = 0; i < n; i++) {
    raw[i].lat = outLat[i];
    raw[i].lng = outLng[i];
  }

  // 4. Recompute distance (and speed fallback only if not explicitly provided by GPX).
  // When <distance> is absent but Doppler <speed> is present, integrate <speed>
  // trapezoidally so distance matches watch/FoilMotion without over-smoothing coordinates.
  let cumDist = hasExplicitDist[0] ? raw[0].d : 0;
  for (let i = 1; i < n; i++) {
    const rawDt = raw[i].t - raw[i - 1].t;
    const dt = Math.max(0.1, rawDt);
    const stepDist = haversineMeters(raw[i - 1].lat, raw[i - 1].lng, raw[i].lat, raw[i].lng);
    if (!hasExplicitDist[i]) {
      if (hasExplicitSpeed[i] && hasExplicitSpeed[i - 1]) {
        if (rawDt > 0 && rawDt <= GAP_SEC) {
          cumDist += Math.max(0, ((raw[i - 1].s + raw[i].s) / 2) * rawDt);
        }
      } else {
        cumDist += stepDist;
      }
      raw[i].d = cumDist;
    } else {
      cumDist = raw[i].d;
    }
    if (!hasExplicitSpeed[i]) {
      raw[i].s = Math.min(20, stepDist / dt);
    }
  }
}

export function parsePumpfoilGpx(xmlText: string, fileName: string): PumpfoilSession {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('GPXファイルのXML解析に失敗しました。有効なGPXファイルを選択してください。');
  }

  const gpxRoot = doc.getElementsByTagName('gpx')[0] ?? null;
  const gpxCreator = gpxRoot?.getAttribute('creator') || '';
  const metadata = doc.getElementsByTagName('metadata')[0] ?? null;
  const trk = doc.getElementsByTagName('trk')[0] ?? null;
  const metaName = findDirectTextByLocalName(metadata, 'name');
  const trkName = findDirectTextByLocalName(trk, 'name');
  const deviceMeta =
    findChildTextByLocalName(metadata, ['device']) ||
    findDirectTextByLocalName(trk, 'src') ||
    'GPS Device';
  const metaTime = findDirectTextByLocalName(metadata, 'time');

  // FoilMotion exports are already resampled & smoothed; skip extra smoothing
  const isFoilMotion =
    /foilmotion/i.test(gpxCreator) || /foilmotion/i.test(deviceMeta);

  const trkpts = Array.from(doc.getElementsByTagName('trkpt'));
  if (trkpts.length < 2) {
    throw new Error('GPXファイル内に有効なトラックポイントが見つかりませんでした。');
  }

  const raw: RawPoint[] = [];
  const hasExplicitDist: boolean[] = [];
  const hasExplicitSpeed: boolean[] = [];
  let startTimeMs = 0;
  let cumulativeDist = 0;

  for (let i = 0; i < trkpts.length; i++) {
    const pt = trkpts[i];
    const lat = Number(pt.getAttribute('lat'));
    const lng = Number(pt.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const timeIso = findDirectTextByLocalName(pt, 'time') || '';
    const parsedTime = timeIso ? Date.parse(timeIso) : NaN;
    const timeMs = Number.isFinite(parsedTime) ? parsedTime : startTimeMs + i * 1000;
    if (raw.length === 0) startTimeMs = timeMs;

    const eleStr = findDirectTextByLocalName(pt, 'ele');
    const ele = eleStr ? Number(eleStr) : 0;

    const ext = pt.getElementsByTagName('extensions')[0] ?? null;
    const distStr = findChildTextByLocalName(ext, ['distance', 'dist']);
    const speedStr = findChildTextByLocalName(ext, ['speed']);
    const cadStr = findChildTextByLocalName(ext, ['cad', 'cadence']);
    const powerStr = findChildTextByLocalName(ext, ['power', 'watts']);
    const hrStr = findChildTextByLocalName(ext, ['hr', 'heartrate']);

    const explicitDist = distStr != null && Number.isFinite(Number(distStr));
    const explicitSpeed = speedStr != null && Number.isFinite(Number(speedStr));
    let d = explicitDist ? Number(distStr) : NaN;
    let s = explicitSpeed ? Number(speedStr) : NaN;

    if (raw.length > 0) {
      const prev = raw[raw.length - 1];
      const stepDist = haversineMeters(prev.lat, prev.lng, lat, lng);
      const dt = Math.max(0.1, (timeMs - prev.timeMs) / 1000);
      if (Number.isNaN(d)) {
        cumulativeDist += stepDist;
        d = cumulativeDist;
      } else {
        cumulativeDist = d;
      }
      if (Number.isNaN(s)) {
        s = Math.min(20, stepDist / dt);
      }
    } else {
      d = Number.isNaN(d) ? 0 : d;
      s = Number.isNaN(s) ? 0 : s;
      cumulativeDist = d;
    }

    hasExplicitDist.push(explicitDist);
    hasExplicitSpeed.push(explicitSpeed);
    raw.push({
      timeMs,
      timeIso: timeIso || new Date(timeMs).toISOString(),
      t: Math.max(0, (timeMs - startTimeMs) / 1000),
      lat,
      lng,
      d,
      s: Math.max(0, s),
      c: cadStr != null && Number.isFinite(Number(cadStr)) ? Math.max(0, Number(cadStr)) : 0,
      p: powerStr != null && Number.isFinite(Number(powerStr)) ? Math.max(0, Number(powerStr)) : 0,
      h: hrStr != null && Number.isFinite(Number(hrStr)) ? Math.max(0, Number(hrStr)) : 0,
      e: Number.isFinite(ele) ? ele : 0,
    });
  }

  if (raw.length < 2) {
    throw new Error('有効なGPS座標を含むポイントが不足しています。');
  }

  if (!isFoilMotion) {
    smoothRawGps(raw, hasExplicitDist, hasExplicitSpeed);
  }

  const { runs, pointRunIdx } = detectRuns(raw);
  const { track, truncationWarning } = downsampleTrack(raw, pointRunIdx, runs, MAX_TRACK_POINTS);

  const flights = runs.filter((r) => r.isFlight);
  const effectiveRuns = flights.length > 0 ? flights : runs;

  const totalDurationSec = round(raw[raw.length - 1].t, 1);
  const totalDistanceM = round(raw[raw.length - 1].d, 1);
  const activeFlightDurationSec = round(
    effectiveRuns.reduce((sum, r) => sum + r.durationSec, 0),
    1,
  );
  const activeFlightDistanceM = round(
    effectiveRuns.reduce((sum, r) => sum + r.distanceM, 0),
    1,
  );

  const longestRunSec = effectiveRuns.reduce((m, r) => Math.max(m, r.durationSec), 0);
  const longestRunDistanceM = effectiveRuns.reduce((m, r) => Math.max(m, r.distanceM), 0);
  const rawRolling5s = computeMaxRollingSpeedMs(raw, 5.0).maxSpeedMs;
  const maxSpeedMs = round(
    effectiveRuns.length > 0
      ? effectiveRuns.reduce((m, r) => Math.max(m, r.maxSpeedMs), 0)
      : rawRolling5s > 0
        ? rawRolling5s
        : raw.reduce((m, p) => Math.max(m, p.s), 0),
    2,
  );
  const maxPowerW = Math.round(
    effectiveRuns.length > 0
      ? effectiveRuns.reduce((m, r) => Math.max(m, r.maxPowerW), 0)
      : raw.reduce((m, p) => Math.max(m, p.p), 0),
  );

  const hrPoints = raw.filter((p) => p.h > 0);
  const hrRuns = effectiveRuns.filter((r) => r.avgHrBpm > 0);
  const hrRunDur = hrRuns.reduce((s, r) => s + r.durationSec, 0);
  const avgHrBpm = Math.round(
    hrRunDur > 0
      ? hrRuns.reduce((s, r) => s + r.avgHrBpm * r.durationSec, 0) / hrRunDur
      : hrPoints.length
        ? hrPoints.reduce((s, p) => s + p.h, 0) / hrPoints.length
        : 0,
  );
  const maxHrBpm = Math.round(
    hrRuns.length > 0
      ? hrRuns.reduce((m, r) => Math.max(m, r.maxHrBpm), 0)
      : hrPoints.reduce((m, p) => Math.max(m, p.h), 0),
  );

  const weightedDur = effectiveRuns.reduce((s, r) => s + r.durationSec, 0) || 1;
  const avgFlightSpeedMs = round(
    activeFlightDurationSec > 0 ? activeFlightDistanceM / activeFlightDurationSec : 0,
    2,
  );
  const cadRuns = effectiveRuns.filter((r) => r.avgCadenceSpm > 0);
  const cadDur = cadRuns.reduce((s, r) => s + r.durationSec, 0) || 1;
  const avgFlightCadenceSpm = round(
    cadRuns.reduce((s, r) => s + r.avgCadenceSpm * r.durationSec, 0) / cadDur,
    1,
  );
  const avgFlightPowerW = Math.round(
    effectiveRuns.reduce((s, r) => s + r.avgPowerW * r.durationSec, 0) / weightedDur,
  );
  const totalFlightPumps = effectiveRuns.reduce(
    (sum, r) => sum + (r.avgCadenceSpm * r.durationSec) / 60,
    0,
  );
  const avgGlideMetersPerPump = round(
    totalFlightPumps >= 1 ? activeFlightDistanceM / totalFlightPumps : 0,
    2,
  );

  const centerLat = round(
    track.reduce((s, p) => s + p.lat, 0) / track.length,
    6,
  );
  const centerLng = round(
    track.reduce((s, p) => s + p.lng, 0) / track.length,
    6,
  );

  const summary: SessionSummary = {
    totalDurationSec,
    totalDistanceM,
    activeFlightDurationSec,
    activeFlightDistanceM,
    runCount: flights.length,
    attemptCount: runs.length,
    longestRunSec: round(longestRunSec, 1),
    longestRunDistanceM: round(longestRunDistanceM, 1),
    maxSpeedMs,
    avgFlightSpeedMs,
    avgFlightCadenceSpm,
    avgFlightPowerW,
    maxPowerW,
    avgHrBpm,
    maxHrBpm,
    avgGlideMetersPerPump,
    centerLat,
    centerLng,
  };

  const nowIso = new Date().toISOString();
  const startedAt = metaTime || raw[0].timeIso || nowIso;
  const cleanFileName = fileName.slice(0, 160);
  const title = (metaName || trkName || cleanFileName.replace(/\.gpx$/i, '')).slice(0, 120);

  return {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ownerId: '',
    title,
    startedAt: startedAt.slice(0, 40),
    fileName: cleanFileName,
    device: deviceMeta.slice(0, 160),
    spot: '',
    startType: 'dock',
    gearSetupId: '',
    frontWing: '',
    stabilizer: '',
    mast: '',
    board: '',
    conditions: '',
    notes: '',
    summary,
    runs,
    track,
    createdAt: nowIso,
    updatedAt: nowIso,
    isLocalPreview: true,
    ...(truncationWarning ? { truncationWarning } : {}),
  };
}
