/** Nearest colored-square emoji for a hex color (text labels cannot be tinted). */
export function colorSquareEmoji(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '🔳';
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (max < 0.2) return '⬛';
  if (d < 0.12) return max > 0.8 ? '⬜' : '⬛';
  let h: number;
  if (max === r) h = ((g - b) / d + 6) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 20 || h >= 340) return '🟥';
  if (h < 45) return max < 0.6 ? '🟫' : '🟧';
  if (h < 70) return '🟨';
  if (h < 170) return '🟩';
  if (h < 260) return '🟦';
  return '🟪';
}
