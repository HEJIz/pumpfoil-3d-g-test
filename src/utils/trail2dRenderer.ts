export interface Trail2DPoint {
  lat: number;
  lng: number;
}

export interface Trail2DSegment {
  startIdx: number;
  endIdx: number;
  color: string;
}

export interface Trail2DRipple {
  lat: number;
  lng: number;
  bornMs: number;
  color: string;
}

export interface Trail2DViewState {
  panEastM: number;
  panNorthM: number;
  zoomScale: number;
}

export interface DrawTrail2DParams {
  canvas: HTMLCanvasElement;
  coords: Trail2DPoint[];
  segments: Trail2DSegment[];
  centerLat: number;
  centerLng: number;
  spanEastM: number;
  spanNorthM: number;
  riderLat: number;
  riderLng: number;
  riderHeadingDeg: number;
  pointIdx: number;
  pumpPulseIntensity: number;
  ripples: Trail2DRipple[];
  nowMs: number;
  cameraMode: 'chase' | 'side' | 'overview' | 'orbit' | 'fixed';
  zoomFactor: number;
  topSafePx: number;
  bottomSafePx: number;
  rightSafePx: number;
  startLabel: string;
  goalLabel: string;
  riderName?: string;
  boardOutlineColor?: string;
  boardCenterColor?: string;
  userView?: Trail2DViewState;
}

function niceMetricStep(targetMeters: number): number {
  const candidates = [2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];
  for (const c of candidates) {
    if (c >= targetMeters) return c;
  }
  return 1000;
}

function hexWithAlpha(hex6: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const clean = hex6.startsWith('#') ? hex6.slice(1, 7) : hex6.slice(0, 6);
  const r = parseInt(clean.slice(0, 2), 16) || 34;
  const g = parseInt(clean.slice(2, 4), 16) || 211;
  const b = parseInt(clean.slice(4, 6), 16) || 238;
  return `rgba(${r}, ${g}, ${b}, ${clamped.toFixed(3)})`;
}

export function drawTrail2DCanvas(params: DrawTrail2DParams): void {
  const {
    canvas,
    coords,
    segments,
    centerLat,
    centerLng,
    spanEastM,
    spanNorthM,
    riderLat,
    riderLng,
    riderHeadingDeg,
    pointIdx,
    pumpPulseIntensity,
    ripples,
    nowMs,
    cameraMode,
    zoomFactor,
    topSafePx,
    bottomSafePx,
    rightSafePx,
    startLabel,
    goalLabel,
    userView,
  } = params;
  const outlineColor = params.boardOutlineColor || '#f8fafc';
  const centerColor = params.boardCenterColor || '#fb923c';

  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width));
  const cssH = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // Deep ocean chart background
  const bgGrad = ctx.createRadialGradient(
    cssW * 0.5,
    cssH * 0.45,
    Math.min(cssW, cssH) * 0.08,
    cssW * 0.5,
    cssH * 0.5,
    Math.max(cssW, cssH) * 0.78,
  );
  bgGrad.addColorStop(0, '#0b1c33');
  bgGrad.addColorStop(0.58, '#071222');
  bgGrad.addColorStop(1, '#040912');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, cssW, cssH);

  if (coords.length < 2) {
    ctx.restore();
    return;
  }

  const cosLat = Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * cosLat;

  const toMeters = (lat: number, lng: number) => ({
    e: (lng - centerLng) * mPerDegLng,
    n: (lat - centerLat) * mPerDegLat,
  });

  const leftSafePx = 20;
  const safeW = Math.max(120, cssW - leftSafePx - rightSafePx);
  const safeH = Math.max(120, cssH - topSafePx - bottomSafePx);
  const safeCenterX = leftSafePx + safeW / 2;
  const safeCenterY = topSafePx + safeH / 2;

  const riderM = toMeters(riderLat, riderLng);

  // Camera framing: chase/side/orbit follows rider; overview/fixed fits the full run
  const isFollowMode = cameraMode === 'chase' || cameraMode === 'side' || cameraMode === 'orbit';
  let viewCenterE = 0;
  let viewCenterN = 0;
  let pxPerM = 1;

  if (isFollowMode) {
    viewCenterE = riderM.e;
    viewCenterN = riderM.n;
    const baseSpanM = Math.max(36, Math.min(115, Math.max(spanEastM, spanNorthM) * 0.65));
    const viewSpanM = baseSpanM * zoomFactor;
    pxPerM = Math.min(safeW, safeH) / Math.max(18, viewSpanM);
  } else {
    const paddedEast = Math.max(24, spanEastM * 1.24 * zoomFactor);
    const paddedNorth = Math.max(24, spanNorthM * 1.24 * zoomFactor);
    pxPerM = Math.min(safeW / paddedEast, safeH / paddedNorth);
  }

  if (userView) {
    pxPerM = Math.max(0.25, Math.min(40, pxPerM * userView.zoomScale));
    viewCenterE += userView.panEastM;
    viewCenterN += userView.panNorthM;
  }

  const project = (lat: number, lng: number) => {
    const m = toMeters(lat, lng);
    return {
      x: safeCenterX + (m.e - viewCenterE) * pxPerM,
      y: safeCenterY - (m.n - viewCenterN) * pxPerM,
    };
  };

  // Subtle metric grid
  const gridStepM = niceMetricStep(72 / Math.max(0.01, pxPerM));
  const halfVisibleE = cssW / (2 * pxPerM) + gridStepM;
  const halfVisibleN = cssH / (2 * pxPerM) + gridStepM;
  const minGridE = Math.floor((viewCenterE - halfVisibleE) / gridStepM) * gridStepM;
  const maxGridE = Math.ceil((viewCenterE + halfVisibleE) / gridStepM) * gridStepM;
  const minGridN = Math.floor((viewCenterN - halfVisibleN) / gridStepM) * gridStepM;
  const maxGridN = Math.ceil((viewCenterN + halfVisibleN) / gridStepM) * gridStepM;

  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let e = minGridE; e <= maxGridE; e += gridStepM) {
    const x = safeCenterX + (e - viewCenterE) * pxPerM;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, cssH);
  }
  for (let n = minGridN; n <= maxGridN; n += gridStepM) {
    const y = safeCenterY - (n - viewCenterN) * pxPerM;
    ctx.moveTo(0, y);
    ctx.lineTo(cssW, y);
  }
  ctx.stroke();
  ctx.restore();

  // Project all coordinates once
  const projected = coords.map((p) => project(p.lat, p.lng));
  const riderXY = project(riderLat, riderLng);

  // Full run ghost track
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(projected[0].x, projected[0].y);
  for (let i = 1; i < projected.length; i++) {
    ctx.lineTo(projected[i].x, projected[i].y);
  }
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.22)';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  // Colored active trail segments up to current rider position (uses full 17-color palette)
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    if (seg.startIdx > pointIdx) break;
    const isFinalized = seg.endIdx <= pointIdx;
    const lastIdx = isFinalized ? seg.endIdx : pointIdx;
    const pts: Array<{ x: number; y: number }> = [];
    for (let k = seg.startIdx; k <= lastIdx && k < projected.length; k++) {
      pts.push(projected[k]);
    }
    if (!isFinalized) {
      pts.push(riderXY);
    }
    if (pts.length < 2) continue;

    // Outer glow
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
    ctx.strokeStyle = hexWithAlpha(seg.color, 0.32);
    ctx.lineWidth = 11;
    ctx.stroke();

    // Inner bright trail
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
    ctx.strokeStyle = seg.color;
    ctx.lineWidth = 4.5;
    ctx.stroke();

    if (!isFinalized) break;
  }
  ctx.restore();

  // Pump ripples
  if (ripples.length > 0) {
    ctx.save();
    for (const r of ripples) {
      const age = (nowMs - r.bornMs) / 900;
      if (age < 0 || age > 1) continue;
      const p = project(r.lat, r.lng);
      const radiusPx = Math.max(6, (1.4 + age * 7.5) * pxPerM);
      const alpha = (1 - age) * 0.65;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.min(46, radiusPx), 0, Math.PI * 2);
      ctx.strokeStyle = hexWithAlpha(r.color, alpha);
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Start & Finish badges
  const drawPin = (pt: { x: number; y: number }, label: string, fill: string, textColor: string) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#040912';
    ctx.stroke();

    ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 12;
    const pillH = 18;
    const px = pt.x - pillW / 2;
    const py = pt.y - pillH - 9;

    ctx.fillStyle = 'rgba(2, 6, 23, 0.82)';
    ctx.strokeStyle = hexWithAlpha(fill, 0.75);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 9);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pt.x, py + pillH / 2 + 0.5);
    ctx.restore();
  };

  drawPin(projected[0], startLabel, '#22d3ee', '#e0f2fe');
  drawPin(projected[projected.length - 1], goalLabel, '#f59e0b', '#fef3c7');

  // Oriented foilboard rider marker
  ctx.save();
  ctx.translate(riderXY.x, riderXY.y);
  ctx.rotate((riderHeadingDeg * Math.PI) / 180);

  // Subtle glow aura (pulses when pumping)
  const auraR = 16 + pumpPulseIntensity * 9;
  const auraGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, auraR);
  auraGrad.addColorStop(0, `rgba(56, 189, 248, ${(0.45 + pumpPulseIntensity * 0.35).toFixed(2)})`);
  auraGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(0, 0, auraR, 0, Math.PI * 2);
  ctx.fill();

  // Front wing silhouette (subtle cyan bar)
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-11, -1);
  ctx.lineTo(11, -1);
  ctx.stroke();

  // Board deck silhouette (pointing up = North at heading 0)
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = outlineColor;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.quadraticCurveTo(5.5, -6, 5, 8);
  ctx.quadraticCurveTo(0, 12, -5, 8);
  ctx.quadraticCurveTo(-5.5, -6, 0, -13);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Bright nose stripe
  ctx.strokeStyle = centerColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -10.5);
  ctx.lineTo(0, 7);
  ctx.stroke();
  ctx.restore();

  if (params.riderName) {
    ctx.save();
    ctx.font = '600 12px system-ui, sans-serif';
    const label = params.riderName;
    const pillW = ctx.measureText(label).width + 30;
    const pillH = 20;
    const px = riderXY.x - pillW / 2;
    const py = riderXY.y - 34;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, riderXY.x + 6, py + pillH / 2 + 0.5);
    ctx.fillStyle = outlineColor;
    ctx.fillRect(px + 7, py + 5, 10, 10);
    ctx.strokeStyle = centerColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px + 12, py + 5);
    ctx.lineTo(px + 12, py + 15);
    ctx.stroke();
    ctx.restore();
  }

  // Compact scale bar + North indicator in lower-left of safe area
  ctx.save();
  const scaleBarPx = Math.max(36, Math.min(110, gridStepM * pxPerM));
  const scaleX = 16;
  const scaleY = Math.max(topSafePx + 24, cssH - bottomSafePx - 14);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(scaleX, scaleY - 4);
  ctx.lineTo(scaleX, scaleY);
  ctx.lineTo(scaleX + scaleBarPx, scaleY);
  ctx.lineTo(scaleX + scaleBarPx, scaleY - 4);
  ctx.stroke();

  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${gridStepM} m`, scaleX + 2, scaleY - 5);

  // Small North arrow next to scale bar
  const nx = scaleX + scaleBarPx + 18;
  const ny = scaleY - 6;
  ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
  ctx.beginPath();
  ctx.moveTo(nx, ny - 8);
  ctx.lineTo(nx + 4, ny + 1);
  ctx.lineTo(nx, ny - 1.5);
  ctx.lineTo(nx - 4, ny + 1);
  ctx.closePath();
  ctx.fill();
  ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('N', nx, ny + 2);
  ctx.restore();

  ctx.restore();
}
