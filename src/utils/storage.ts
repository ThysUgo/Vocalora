import { del, get, set } from 'idb-keyval';
import type { ScriptLine } from '../types/script';

const LEGACY_TEXT_KEY = 'repetiteur-text-v1';
const LEGACY_AUDIO_KEY = 'repetiteur-audio-v1';

const LIBRARY_KEY = 'singora-library-v1';
const AUDIO_KEY_PREFIX = 'singora-audio-';
const RECORDING_KEY_PREFIX = 'singora-recording-';

export interface SavedRecording {
  id: string;
  label: string;
  createdAt: number;
  duration: number;
  startTime?: number;
  youtubeUrl?: string;
  audioFileName?: string;
  mimeType: string;
}

export interface SongBookmark {
  id: string;
  label: string;
  start: number;
  end?: number;
}

export interface GuideNote {
  start: number;
  end: number;
  midi: number;
}

export interface PitchGuide {
  id: string;
  label: string;
  sourceName: string;
  offsetSec: number;
  transposeSemitones: number;
  notes: GuideNote[];
}

export interface SceneItem {
  id: string;
  title: string;
  rawText: string;
  lines: ScriptLine[];
  userRoles: string[];
  youtubeUrl: string;
  hasAudio: boolean;
  audioFileName?: string;
  bookmarks?: SongBookmark[];
  pitchGuides?: PitchGuide[];
  recordings?: SavedRecording[];
  updatedAt: number;
}

interface SavedLibrary {
  scenes: SceneItem[];
  activeSceneId: string;
}

interface LegacyTextSession {
  rawText: string;
  lines: ScriptLine[];
  userRoles: string[];
  youtubeUrl?: string;
}

function audioKey(sceneId: string): string {
  return `${AUDIO_KEY_PREFIX}${sceneId}`;
}

export function createSceneId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `scene-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function loadLibrary(): Promise<{
  scenes: SceneItem[];
  activeSceneId: string;
  activeAudioFile: File | null;
} | null> {
  const saved = await get<SavedLibrary>(LIBRARY_KEY);
  if (saved && Array.isArray(saved.scenes) && saved.scenes.length > 0) {
    const activeId = saved.scenes.some((s) => s.id === saved.activeSceneId)
      ? saved.activeSceneId
      : saved.scenes[0].id;
    const activeAudioFile = (await get<File>(audioKey(activeId))) ?? null;
    return {
      scenes: saved.scenes,
      activeSceneId: activeId,
      activeAudioFile,
    };
  }

  const [legacyText, legacyAudio] = await Promise.all([
    get<LegacyTextSession>(LEGACY_TEXT_KEY),
    get<File>(LEGACY_AUDIO_KEY),
  ]);

  if (!legacyText && !legacyAudio) {
    return null;
  }

  const id = createSceneId();
  const migratedScene: SceneItem = {
    id,
    title: 'Ma première scène',
    rawText: legacyText?.rawText ?? '',
    lines: legacyText?.lines ?? [],
    userRoles: legacyText?.userRoles ?? [],
    youtubeUrl: legacyText?.youtubeUrl ?? '',
    hasAudio: Boolean(legacyAudio),
    audioFileName: legacyAudio?.name,
    updatedAt: Date.now(),
  };

  if (legacyAudio) {
    await set(audioKey(id), legacyAudio);
  }
  await set(LIBRARY_KEY, {
    scenes: [migratedScene],
    activeSceneId: id,
  });

  return {
    scenes: [migratedScene],
    activeSceneId: id,
    activeAudioFile: legacyAudio ?? null,
  };
}

export async function saveLibrary(
  scenes: SceneItem[],
  activeSceneId: string,
): Promise<void> {
  await set(LIBRARY_KEY, { scenes, activeSceneId });
}

export async function loadSceneAudio(sceneId: string): Promise<File | null> {
  return (await get<File>(audioKey(sceneId))) ?? null;
}

export async function saveSceneAudio(
  sceneId: string,
  file: File | null,
): Promise<void> {
  if (file) {
    await set(audioKey(sceneId), file);
  } else {
    await del(audioKey(sceneId));
  }
}

function recordingKey(recordingId: string): string {
  return `${RECORDING_KEY_PREFIX}${recordingId}`;
}

export async function saveRecordingAudio(
  recordingId: string,
  blob: Blob,
): Promise<void> {
  await set(recordingKey(recordingId), blob);
}

export async function loadRecordingAudio(
  recordingId: string,
): Promise<Blob | null> {
  return (await get<Blob>(recordingKey(recordingId))) ?? null;
}

export async function deleteRecordingAudio(recordingId: string): Promise<void> {
  await del(recordingKey(recordingId));
}