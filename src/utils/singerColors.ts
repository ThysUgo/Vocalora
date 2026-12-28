import type { CSSProperties } from 'react';

export interface SingerColor {
  accent: string;
  rgb: string;
}

const SINGER_PALETTE: SingerColor[] = [
  { accent: '#818cf8', rgb: '99, 102, 241' }, // Indigo
  { accent: '#34d399', rgb: '16, 185, 129' }, // Émeraude
  { accent: '#fbbf24', rgb: '245, 158, 11' }, // Ambre
  { accent: '#f472b6', rgb: '236, 72, 153' }, // Rose
  { accent: '#38bdf8', rgb: '14, 165, 233' }, // Cyan
  { accent: '#c084fc', rgb: '168, 85, 247' }, // Violet
  { accent: '#fb923c', rgb: '249, 115, 22' }, // Corail
  { accent: '#a3e635', rgb: '132, 204, 22' }, // Lime
];

const STRIPE_WIDTH_PX = 26;
const BAR_BAND_PX = 14;

export function buildSingerColorMap(
  singers: string[],
): Map<string, SingerColor> {
  const map = new Map<string, SingerColor>();
  for (const singer of singers) {
    if (!map.has(singer)) {
      map.set(singer, SINGER_PALETTE[map.size % SINGER_PALETTE.length]);
    }
  }
  return map;
}

export function getSingerColor(
  map: Map<string, SingerColor>,
  singer: string,
): SingerColor {
  return map.get(singer) ?? SINGER_PALETTE[0];
}

function buildDiagonalStripes(colors: SingerColor[], alpha: number): string {
  const stops = colors.map(
    (c, idx) =>
      `rgba(${c.rgb}, ${alpha}) ${idx * STRIPE_WIDTH_PX}px ${(idx + 1) * STRIPE_WIDTH_PX}px`,
  );
  return `repeating-linear-gradient(-45deg, ${stops.join(', ')})`;
}

function buildVerticalBands(colors: SingerColor[]): string {
  const stops = colors.map(
    (c, idx) =>
      `${c.accent} ${idx * BAR_BAND_PX}px ${(idx + 1) * BAR_BAND_PX}px`,
  );
  return `repeating-linear-gradient(180deg, ${stops.join(', ')})`;
}

export function buildSingerCardStyle(colors: SingerColor[]): CSSProperties {
  const safeColors = colors.length > 0 ? colors : [SINGER_PALETTE[0]];
  const primary = safeColors[0];

  if (safeColors.length === 1) {
    return {
      '--singer-accent': primary.accent,
      '--singer-bar': primary.accent,
      '--singer-bg-image': `linear-gradient(0deg, rgba(${primary.rgb}, 0.16), rgba(${primary.rgb}, 0.16))`,
      '--singer-active-bg-image': `linear-gradient(0deg, rgba(${primary.rgb}, 0.32), rgba(${primary.rgb}, 0.32))`,
    } as CSSProperties;
  }

  return {
    '--singer-accent': primary.accent,
    '--singer-bar': buildVerticalBands(safeColors),
    '--singer-bg-image': buildDiagonalStripes(safeColors, 0.21),
    '--singer-active-bg-image': buildDiagonalStripes(safeColors, 0.36),
  } as CSSProperties;
}