import {
  SYMBOL_IDS,
  type LineAnnotations,
  type ScriptLine,
} from '../types/script';
import {
  createSceneId,
  type GuideNote,
  type PitchGuide,
  type SceneItem,
  type SongBookmark,
} from './storage';

const BACKUP_FORMAT_VERSION = 1;

interface ExportedScene {
  title: string;
  rawText: string;
  lines: ScriptLine[];
  userRoles: string[];
  youtubeUrl: string;
  bookmarks: SongBookmark[];
  pitchGuides?: PitchGuide[];
}

interface SingoraBackupFile {
  app: 'singora';
  version: number;
  exportedAt: number;
  scenes: ExportedScene[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeAnnotations(raw: unknown): LineAnnotations | undefined {
  if (!isRecord(raw)) return undefined;
  const result: LineAnnotations = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!/^\d+$/.test(key) || !Array.isArray(value)) continue;
    const ids = SYMBOL_IDS.filter((id) => value.includes(id));
    if (ids.length > 0) result[key] = ids;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function sanitizeLine(raw: unknown, fallbackId: number): ScriptLine | null {
  if (!isRecord(raw)) return null;
  const character = typeof raw.character === 'string' ? raw.character : '';
  const text = typeof raw.text === 'string' ? raw.text : '';
  if (!character && !text) return null;

  const id =
    typeof raw.id === 'number' && Number.isFinite(raw.id) ? raw.id : fallbackId;
  const isDifficult = Boolean(raw.isDifficult);
  const startTime =
    typeof raw.startTime === 'number' &&
    Number.isFinite(raw.startTime) &&
    raw.startTime >= 0
      ? raw.startTime
      : undefined;

  const line: ScriptLine = { id, character, text, isDifficult };
  if (startTime !== undefined) line.startTime = startTime;
  if (typeof raw.mine === 'boolean') line.mine = raw.mine;
  const annotations = sanitizeAnnotations(raw.annotations);
  if (annotations) line.annotations = annotations;
  return line;
}

function sanitizeBookmark(raw: unknown): SongBookmark | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.start !== 'number' ||
    !Number.isFinite(raw.start) ||
    raw.start < 0
  ) {
    return null;
  }
  const label =
    typeof raw.label === 'string' && raw.label.trim()
      ? raw.label.trim()
      : 'Repère';
  const end =
    typeof raw.end === 'number' &&
    Number.isFinite(raw.end) &&
    raw.end > raw.start
      ? raw.end
      : undefined;

  return end !== undefined
    ? { id: createSceneId(), label, start: raw.start, end }
    : { id: createSceneId(), label, start: raw.start };
}

function sanitizeGuideNote(raw: unknown): GuideNote | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.start !== 'number' ||
    typeof raw.end !== 'number' ||
    typeof raw.midi !== 'number' ||
    !Number.isFinite(raw.start) ||
    !Number.isFinite(raw.end) ||
    !Number.isFinite(raw.midi) ||
    raw.start < 0 ||
    raw.end <= raw.start
  ) {
    return null;
  }
  return {
    start: Math.round(raw.start * 100) / 100,
    end: Math.round(raw.end * 100) / 100,
    midi: Math.round(raw.midi),
  };
}

function sanitizePitchGuide(raw: unknown, index: number): PitchGuide | null {
  if (!isRecord(raw) || !Array.isArray(raw.notes)) return null;
  const notes = raw.notes
    .map((n) => sanitizeGuideNote(n))
    .filter((n): n is GuideNote => n !== null);
  if (notes.length === 0) return null;

  const label =
    typeof raw.label === 'string' && raw.label.trim()
      ? raw.label.trim()
      : `Guide ${index + 1}`;
  const sourceName =
    typeof raw.sourceName === 'string' ? raw.sourceName : '';
  const offsetSec =
    typeof raw.offsetSec === 'number' && Number.isFinite(raw.offsetSec)
      ? Math.round(raw.offsetSec * 100) / 100
      : 0;
  const transposeSemitones =
    typeof raw.transposeSemitones === 'number' &&
    Number.isFinite(raw.transposeSemitones)
      ? Math.max(-12, Math.min(12, Math.round(raw.transposeSemitones)))
      : 0;

  return {
    id: createSceneId(),
    label,
    sourceName,
    offsetSec,
    transposeSemitones,
    notes,
  };
}

function sanitizeScene(raw: unknown, index: number): SceneItem | null {
  if (!isRecord(raw)) return null;

  const title =
    typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim()
      : `Scène importée ${index + 1}`;
  const rawText = typeof raw.rawText === 'string' ? raw.rawText : '';
  const youtubeUrl = typeof raw.youtubeUrl === 'string' ? raw.youtubeUrl : '';

  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((item, idx) => sanitizeLine(item, idx + 1))
        .filter((line): line is ScriptLine => line !== null)
    : [];

  const userRoles = Array.isArray(raw.userRoles)
    ? raw.userRoles.filter((r): r is string => typeof r === 'string')
    : [];

  const bookmarks = Array.isArray(raw.bookmarks)
    ? raw.bookmarks
        .map((b) => sanitizeBookmark(b))
        .filter((b): b is SongBookmark => b !== null)
    : [];

  const pitchGuides = Array.isArray(raw.pitchGuides)
    ? raw.pitchGuides
        .map((g, idx) => sanitizePitchGuide(g, idx))
        .filter((g): g is PitchGuide => g !== null)
    : [];

  return {
    id: createSceneId(),
    title,
    rawText,
    lines,
    userRoles,
    youtubeUrl,
    hasAudio: false,
    bookmarks,
    ...(pitchGuides.length > 0 ? { pitchGuides } : {}),
    recordings: [],
    updatedAt: Date.now(),
  };
}

function buildFileName(prefix: string): string {
  const date = new Date().toISOString().slice(0, 10);
  const safePrefix =
    prefix
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'singora-scenes';
  return `${safePrefix}-${date}.json`;
}

export function exportScenesToJson(
  scenes: SceneItem[],
  filePrefix = 'singora-backup',
): void {
  if (scenes.length === 0) return;

  const payload: SingoraBackupFile = {
    app: 'singora',
    version: BACKUP_FORMAT_VERSION,
    exportedAt: Date.now(),
    scenes: scenes.map((scene) => ({
      title: scene.title,
      rawText: scene.rawText,
      lines: scene.lines,
      userRoles: scene.userRoles,
      youtubeUrl: scene.youtubeUrl,
      bookmarks: scene.bookmarks ?? [],
      ...(scene.pitchGuides && scene.pitchGuides.length > 0
        ? { pitchGuides: scene.pitchGuides }
        : {}),
    })),
  };

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildFileName(filePrefix);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function parseScenesBackup(jsonText: string): SceneItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Fichier JSON invalide ou corrompu.');
  }

  let rawScenes: unknown[];
  if (isRecord(parsed) && Array.isArray(parsed.scenes)) {
    rawScenes = parsed.scenes;
  } else if (Array.isArray(parsed)) {
    rawScenes = parsed;
  } else if (isRecord(parsed) && typeof parsed.rawText === 'string') {
    rawScenes = [parsed];
  } else {
    throw new Error(
      'Format non reconnu : ce fichier ne contient pas de sauvegarde Singora.',
    );
  }

  const imported = rawScenes
    .map((item, idx) => sanitizeScene(item, idx))
    .filter((scene): scene is SceneItem => scene !== null);

  if (imported.length === 0) {
    throw new Error('Aucune scène valide trouvée dans ce fichier.');
  }

  return imported;
}