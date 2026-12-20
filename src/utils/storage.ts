import { del, get, set } from 'idb-keyval';
import type { ScriptLine } from '../types/script';

const TEXT_KEY = 'repetiteur-text-v1';
const AUDIO_KEY = 'repetiteur-audio-v1';

export interface SavedTextSession {
  rawText: string;
  lines: ScriptLine[];
  userRoles: string[];
  youtubeUrl?: string;
}

export async function loadSession(): Promise<{
  text: SavedTextSession | null;
  audioFile: File | null;
}> {
  const [text, audioFile] = await Promise.all([
    get<SavedTextSession>(TEXT_KEY),
    get<File>(AUDIO_KEY),
  ]);

  return {
    text: text ?? null,
    audioFile: audioFile ?? null,
  };
}

export async function saveTextSession(session: SavedTextSession): Promise<void> {
  await set(TEXT_KEY, session);
}

export async function saveAudioFile(file: File | null): Promise<void> {
  if (file) {
    await set(AUDIO_KEY, file);
  } else {
    await del(AUDIO_KEY);
  }
}