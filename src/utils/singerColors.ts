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

const STORAGE_KEY = 'singora-singer-colors';
const STRIPE_WIDTH_PX = 26;
const BAR_BAND_PX = 14;

function loadStoredColors(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const clean: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (
        typeof val === 'number' &&
        Number.isInteger(val) &&
        val >= 0 &&
        val < SINGER_PALETTE.length
      ) {
        clean[key] = val;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function saveStoredColors(store: Record<string, number>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

const storedColorIndex: Record<string, number> = loadStoredColors();

function hashSinger(name: string): number {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % SINGER_PALETTE.length;
}

export function buildSingerColorMap(
  singers: string[],
): Map<string, SingerColor> {
  const uniqueSingers = Array.from(new Set(singers)).sort((a, b) =>
    a.localeCompare(b),
  );
  const map = new Map<string, SingerColor>();
  const usedInScene = new Set<number>();
  const unassigned: string[] = [];

  // 1. Réutilise les couleurs déjà mémorisées (indépendant de l'ordre des lignes)
  for (const singer of uniqueSingers) {
    const saved = storedColorIndex[singer];
    if (saved !== undefined && !usedInScene.has(saved)) {
      usedInScene.add(saved);
      map.set(singer, SINGER_PALETTE[saved]);
    } else {
      unassigned.push(singer);
    }
  }

  // 2. Attribue une couleur fixe et disponible aux nouveaux chanteurs
  let changed = false;
  for (const singer of unassigned) {
    const start = hashSinger(singer);
    let chosen = start;
    for (let offset = 0; offset < SINGER_PALETTE.length; offset++) {
      const candidate = (start + offset) % SINGER_PALETTE.length;
      if (!usedInScene.has(candidate)) {
        chosen = candidate;
        break;
      }
    }
    usedInScene.add(chosen);
    map.set(singer, SINGER_PALETTE[chosen]);
    if (storedColorIndex[singer] === undefined) {
      storedColorIndex[singer] = chosen;
      changed = true;
    }
  }

  if (changed) {
    saveStoredColors(storedColorIndex);
  }

  return map;
}

export function getSingerColor(
  map: Map<string, SingerColor>,
  singer: string,
): SingerColor {
  return map.get(singer) ?? SINGER_PALETTE[hashSinger(singer)];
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