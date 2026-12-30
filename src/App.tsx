import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, Download, Upload } from 'lucide-react';
import {
  createSceneId,
  deleteRecordingAudio,
  loadLibrary,
  loadSceneAudio,
  saveLibrary,
  saveRecordingAudio,
  saveSceneAudio,
  type PitchGuide,
  type SavedRecording,
  type SceneItem,
  type SongBookmark,
} from './utils/storage';
import { ImportView } from './components/ImportView';
import { DialogueStudio } from './components/DialogueStudio';
import { SceneLibrary } from './components/SceneLibrary';
import { extractYouTubeId } from './utils/youtube';
import { exportScenesToJson, parseScenesBackup } from './utils/sceneBackup';
import { joinSingers, splitSingers } from './utils/roles';
import type { LineAnnotations, ScriptLine } from './types/script';

const SAMPLE_SCRIPT = `JULIEN : Tu crois vraiment qu'on peut repartir de zéro ? (il s'approche lentement)
CLAIRE : Je ne demande pas d'oublier, juste d'essayer.
JULIEN : Après tout ce qui s'est passé à Paris, tu sais très bien que ce n'est pas si simple.
CLAIRE : Alors regarde-moi et dis-moi que tu n'y crois plus. (voix ferme, sans baisser les yeux)
JULIEN : Je n'arrive pas à te le dire...
CLAIRE : C'est bien ce que je pensais. On a encore une chance ce soir.`;

const INITIAL_SCENE: SceneItem = {
  id: 'default-scene',
  title: 'Scène exemple',
  rawText: SAMPLE_SCRIPT,
  lines: [],
  userRoles: ['CLAIRE'],
  youtubeUrl: '',
  hasAudio: false,
  updatedAt: 0,
};

const STORAGE_ERROR_TEXT =
  "Sauvegarde locale impossible (espace plein ou navigation privée) : vos dernières modifications risquent d'être perdues au rechargement. Pensez à exporter vos scènes en JSON.";

export function App() {
  const [scenes, setScenes] = useState<SceneItem[]>([INITIAL_SCENE]);
  const [activeSceneId, setActiveSceneId] = useState<string>(INITIAL_SCENE.id);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [view, setView] = useState<'import' | 'dialogue'>('import');
  const [isLoaded, setIsLoaded] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  const audioLoadTokenRef = useRef(0);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const activeScene =
    scenes.find((s) => s.id === activeSceneId) ?? scenes[0] ?? INITIAL_SCENE;

  useEffect(() => {
    // Demande au navigateur de ne pas effacer les scènes, audios et repères en cas de manque de place
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadLibrary()
      .then((data) => {
        if (cancelled || !data) return;
        setScenes(data.scenes);
        setActiveSceneId(data.activeSceneId);
        setAudioFile(data.activeAudioFile);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    saveLibrary(scenes, activeSceneId).catch(() => {
      setStorageError(STORAGE_ERROR_TEXT);
    });
  }, [isLoaded, scenes, activeSceneId]);

  const loadAudioForScene = (sceneId: string) => {
    const token = ++audioLoadTokenRef.current;
    setAudioFile(null);
    loadSceneAudio(sceneId)
      .then((file) => {
        if (audioLoadTokenRef.current === token) {
          setAudioFile(file);
        }
      })
      .catch(() => {});
  };

  const updateActiveScene = (updater: (scene: SceneItem) => SceneItem) => {
    const targetId = activeScene.id;
    setScenes((prev) =>
      prev.map((scene) =>
        scene.id === targetId
          ? { ...updater(scene), updatedAt: Date.now() }
          : scene,
      ),
    );
  };

  const handleSelectScene = (id: string) => {
    if (id === activeScene.id) return;
    setActiveSceneId(id);
    loadAudioForScene(id);
  };

  const handleCreateScene = () => {
    const newScene: SceneItem = {
      id: createSceneId(),
      title: `Scène ${scenes.length + 1}`,
      rawText: '',
      lines: [],
      userRoles: [],
      youtubeUrl: '',
      hasAudio: false,
      updatedAt: Date.now(),
    };
    audioLoadTokenRef.current += 1;
    setScenes((prev) => [...prev, newScene]);
    setActiveSceneId(newScene.id);
    setAudioFile(null);
  };

  const handleDeleteScene = (id: string) => {
    const target = scenes.find((s) => s.id === id);
    if (!target || scenes.length <= 1) return;

    const confirmed = window.confirm(
      `Supprimer « ${target.title.trim() || 'Sans titre'} » ?`,
    );
    if (!confirmed) return;

    saveSceneAudio(id, null).catch(() => {});
    target.recordings?.forEach((rec) => {
      deleteRecordingAudio(rec.id).catch(() => {});
    });
    const remaining = scenes.filter((s) => s.id !== id);
    setScenes(remaining);

    if (id === activeScene.id) {
      const next = remaining[0];
      setActiveSceneId(next.id);
      loadAudioForScene(next.id);
    }
  };

  const handleRenameActiveScene = (title: string) => {
    updateActiveScene((scene) => ({ ...scene, title }));
  };

  const handleRawTextChange = (rawText: string) => {
    updateActiveScene((scene) => ({ ...scene, rawText }));
  };

  const handleToggleRole = (character: string) => {
    updateActiveScene((scene) => ({
      ...scene,
      userRoles: scene.userRoles.includes(character)
        ? scene.userRoles.filter((role) => role !== character)
        : [...scene.userRoles, character],
      // Changer un rôle remet à zéro les réglages « Moi » des lignes qui impliquent ce chanteur
      lines: scene.lines.map((line) => {
        if (
          line.mine === undefined ||
          !splitSingers(line.character).includes(character)
        ) {
          return line;
        }
        const { mine: _mine, ...rest } = line;
        void _mine;
        return rest;
      }),
    }));
  };

  const handleStartRehearsal = (parsedLines: ScriptLine[]) => {
    const difficultKeys = new Set(
      activeScene.lines
        .filter((l) => l.isDifficult)
        .map((l) => `${l.character}::${l.text}`),
    );
    const timestampQueues = new Map<string, number[]>();
    for (const l of activeScene.lines) {
      if (l.startTime !== undefined) {
        const key = `${l.character}::${l.text}`;
        const list = timestampQueues.get(key) ?? [];
        list.push(l.startTime);
        timestampQueues.set(key, list);
      }
    }
    const mineQueues = new Map<string, boolean[]>();
    for (const l of activeScene.lines) {
      if (l.mine !== undefined) {
        const key = `${l.character}::${l.text}`;
        const list = mineQueues.get(key) ?? [];
        list.push(l.mine);
        mineQueues.set(key, list);
      }
    }
    const annotationQueues = new Map<string, LineAnnotations[]>();
    for (const l of activeScene.lines) {
      if (l.annotations) {
        const key = `${l.character}::${l.text}`;
        const list = annotationQueues.get(key) ?? [];
        list.push(l.annotations);
        annotationQueues.set(key, list);
      }
    }
    const mergedLines = parsedLines.map((line) => {
      const key = `${line.character}::${line.text}`;
      const startTime = timestampQueues.get(key)?.shift();
      const mine = mineQueues.get(key)?.shift();
      const annotations = annotationQueues.get(key)?.shift();
      return {
        ...line,
        isDifficult: difficultKeys.has(key),
        startTime,
        ...(mine !== undefined ? { mine } : {}),
        ...(annotations ? { annotations } : {}),
      };
    });
    const hasMusic =
      audioFile !== null || extractYouTubeId(activeScene.youtubeUrl) !== null;
    const detectedRoles = Array.from(
      new Set(parsedLines.flatMap((l) => splitSingers(l.character))),
    );
    const hasSelectedRole = detectedRoles.some((role) =>
      activeScene.userRoles.includes(role),
    );
    const nextUserRoles =
      hasMusic && !hasSelectedRole && detectedRoles.length > 0
        ? detectedRoles
        : activeScene.userRoles;

    updateActiveScene((scene) => ({
      ...scene,
      lines: mergedLines,
      userRoles: nextUserRoles,
    }));
    setView('dialogue');
  };

  const handleToggleDifficult = (lineId: number) => {
    updateActiveScene((scene) => ({
      ...scene,
      lines: scene.lines.map((line) =>
        line.id === lineId ? { ...line, isDifficult: !line.isDifficult } : line,
      ),
    }));
  };

  const handleSetLineMine = (lineId: number, mine: boolean | undefined) => {
    updateActiveScene((scene) => ({
      ...scene,
      lines: scene.lines.map((line) => {
        if (line.id !== lineId) return line;
        if (mine === undefined) {
          const { mine: _mine, ...rest } = line;
          void _mine;
          return rest;
        }
        return { ...line, mine };
      }),
    }));
  };

  const handleAssignSingers = (
    updates: { lineId: number; character: string }[],
  ) => {
    if (updates.length === 0) return;
    const byId = new Map(
      updates
        .map(
          (u) => [u.lineId, joinSingers(splitSingers(u.character))] as const,
        )
        .filter(([, char]) => char !== ''),
    );
    if (byId.size === 0) return;

    updateActiveScene((scene) => {
      const nextLines = scene.lines.map((line) => {
        const nextChar = byId.get(line.id);
        if (!nextChar) return line;
        const { mine: _mine, ...rest } = line;
        void _mine;
        return { ...rest, character: nextChar };
      });
      const rawText = nextLines
        .map((line) => {
          const dir = line.stageDirection ? ` (${line.stageDirection})` : '';
          return `${line.character} : ${line.text}${dir}`;
        })
        .join('\n');
      return { ...scene, lines: nextLines, rawText };
    });
  };

  const handleSetLineAnnotations = (
    lineId: number,
    annotations: LineAnnotations | undefined,
  ) => {
    updateActiveScene((scene) => ({
      ...scene,
      lines: scene.lines.map((line) => {
        if (line.id !== lineId) return line;
        if (annotations === undefined) {
          const { annotations: _annotations, ...rest } = line;
          void _annotations;
          return rest;
        }
        return { ...line, annotations };
      }),
    }));
  };

  const handleSetLineTime = (lineId: number, startTime: number | undefined) => {
    updateActiveScene((scene) => ({
      ...scene,
      lines: scene.lines.map((line) =>
        line.id === lineId ? { ...line, startTime } : line,
      ),
    }));
  };

  const handleClearLineTimes = () => {
    updateActiveScene((scene) => ({
      ...scene,
      lines: scene.lines.map((line) => ({ ...line, startTime: undefined })),
    }));
  };

  const handleAudioFileChange = (file: File | null) => {
    const targetId = activeScene.id;
    audioLoadTokenRef.current += 1;
    setAudioFile(file);
    saveSceneAudio(targetId, file).catch(() => {
      setStorageError(
        "Impossible de mémoriser ce fichier audio sur l'appareil (espace plein ?). Il sera à réimporter au prochain démarrage.",
      );
    });
    updateActiveScene((scene) => ({
      ...scene,
      hasAudio: file !== null,
      audioFileName: file?.name,
      youtubeUrl: file ? '' : scene.youtubeUrl,
    }));
  };

  const handleYoutubeUrlChange = (url: string) => {
    const targetId = activeScene.id;
    const hasUrl = url.trim() !== '';
    if (hasUrl) {
      audioLoadTokenRef.current += 1;
      setAudioFile(null);
      saveSceneAudio(targetId, null).catch(() => {});
    }
    updateActiveScene((scene) => ({
      ...scene,
      youtubeUrl: url,
      hasAudio: hasUrl ? false : scene.hasAudio,
      audioFileName: hasUrl ? undefined : scene.audioFileName,
    }));
  };

  const handleAddBookmark = (bookmark: Omit<SongBookmark, 'id'>): string => {
    const nextBookmark: SongBookmark = {
      ...bookmark,
      id: createSceneId(),
    };
    updateActiveScene((scene) => ({
      ...scene,
      bookmarks: [...(scene.bookmarks ?? []), nextBookmark],
    }));
    return nextBookmark.id;
  };

  const handleUpdateBookmark = (
    bookmarkId: string,
    updates: { label?: string; start: number; end?: number },
  ) => {
    updateActiveScene((scene) => ({
      ...scene,
      bookmarks: (scene.bookmarks ?? []).map((b) => {
        if (b.id !== bookmarkId) return b;
        const next: SongBookmark = {
          id: b.id,
          label: updates.label ?? b.label,
          start: updates.start,
        };
        if (updates.end !== undefined && updates.end > updates.start) {
          next.end = updates.end;
        }
        return next;
      }),
    }));
  };

  const handleDeleteBookmark = (bookmarkId: string) => {
    updateActiveScene((scene) => ({
      ...scene,
      bookmarks: (scene.bookmarks ?? []).filter((b) => b.id !== bookmarkId),
    }));
  };

  const handleAddPitchGuide = (guide: PitchGuide) => {
    updateActiveScene((scene) => ({
      ...scene,
      pitchGuides: [...(scene.pitchGuides ?? []), guide],
    }));
  };

  const handleUpdatePitchGuide = (
    guideId: string,
    updates: Partial<Pick<PitchGuide, 'label' | 'offsetSec' | 'transposeSemitones'>>,
  ) => {
    updateActiveScene((scene) => ({
      ...scene,
      pitchGuides: (scene.pitchGuides ?? []).map((g) =>
        g.id === guideId ? { ...g, ...updates } : g,
      ),
    }));
  };

  const handleDeletePitchGuide = (guideId: string) => {
    updateActiveScene((scene) => ({
      ...scene,
      pitchGuides: (scene.pitchGuides ?? []).filter((g) => g.id !== guideId),
    }));
  };
  const handleAddRecording = async (
    recording: SavedRecording,
    blob: Blob,
  ): Promise<boolean> => {
    try {
      await saveRecordingAudio(recording.id, blob);
    } catch {
      setStorageError(
        "La prise n'a pas pu être sauvegardée (espace de stockage plein ou navigation privée). Téléchargez-la pour ne pas la perdre.",
      );
      return false;
    }
    updateActiveScene((scene) => ({
      ...scene,
      recordings: [recording, ...(scene.recordings ?? [])],
    }));
    return true;
  };

  const handleDeleteRecording = (recordingId: string) => {
    deleteRecordingAudio(recordingId).catch(() => {});
    updateActiveScene((scene) => ({
      ...scene,
      recordings: (scene.recordings ?? []).filter((r) => r.id !== recordingId),
    }));
  };

  const handleExportActiveScene = () => {
    exportScenesToJson([activeScene], activeScene.title || 'singora-scene');
    setBackupFeedback({
      kind: 'ok',
      text: `Scène « ${activeScene.title.trim() || 'Sans titre'} » exportée en JSON (sans les fichiers audio ni les prises).`,
    });
  };

  const handleExportAllScenes = () => {
    exportScenesToJson(scenes, 'singora-bibliotheque');
    setBackupFeedback({
      kind: 'ok',
      text: `${scenes.length} scène${scenes.length > 1 ? 's' : ''} exportée${scenes.length > 1 ? 's' : ''} en JSON (sans les fichiers audio ni les prises).`,
    });
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const imported = parseScenesBackup(text);
      audioLoadTokenRef.current += 1;
      setScenes((prev) => [...prev, ...imported]);
      setActiveSceneId(imported[0].id);
      setAudioFile(null);
      setBackupFeedback({
        kind: 'ok',
        text: `${imported.length} scène${imported.length > 1 ? 's' : ''} importée${imported.length > 1 ? 's' : ''} avec succès.`,
      });
    } catch (err) {
      setBackupFeedback({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : "Impossible d'importer ce fichier.",
      });
    }
  };

  const youtubeVideoId = extractYouTubeId(activeScene.youtubeUrl);

  const storageBanner = storageError ? (
    <p className="yt-error backup-feedback" role="alert">
      {storageError}{' '}
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => setStorageError(null)}
      >
        OK
      </button>
    </p>
  ) : null;

  if (view === 'dialogue') {
    return (
      <>
        {storageBanner}
        <DialogueStudio
          lines={activeScene.lines}
          userRoles={activeScene.userRoles}
          audioFile={audioFile}
          onRemoveAudio={() => handleAudioFileChange(null)}
          youtubeVideoId={youtubeVideoId}
          onRemoveYoutube={() => handleYoutubeUrlChange('')}
          bookmarks={activeScene.bookmarks ?? []}
          onAddBookmark={handleAddBookmark}
          onUpdateBookmark={handleUpdateBookmark}
          onDeleteBookmark={handleDeleteBookmark}
          pitchGuides={activeScene.pitchGuides ?? []}
          onAddPitchGuide={handleAddPitchGuide}
          onUpdatePitchGuide={handleUpdatePitchGuide}
          onDeletePitchGuide={handleDeletePitchGuide}
          youtubeUrl={activeScene.youtubeUrl}
          recordings={activeScene.recordings ?? []}
          onAddRecording={handleAddRecording}
          onDeleteRecording={handleDeleteRecording}
          onToggleDifficult={handleToggleDifficult}
          onSetLineMine={handleSetLineMine}
          onAssignSingers={handleAssignSingers}
          onToggleRole={handleToggleRole}
          onSetLineAnnotations={handleSetLineAnnotations}
          onSetLineTime={handleSetLineTime}
          onClearLineTimes={handleClearLineTimes}
          onBack={() => setView('import')}
        />
      </>
    );
  }

  return (
    <div>
      {storageBanner}
      <SceneLibrary
        scenes={scenes}
        activeSceneId={activeScene.id}
        onSelectScene={handleSelectScene}
        onCreateScene={handleCreateScene}
        onDeleteScene={handleDeleteScene}
        onRenameActiveScene={handleRenameActiveScene}
      />
      <ImportView
        rawText={activeScene.rawText}
        onRawTextChange={handleRawTextChange}
        userRoles={activeScene.userRoles}
        onToggleRole={handleToggleRole}
        audioFile={audioFile}
        onAudioFileChange={handleAudioFileChange}
        youtubeUrl={activeScene.youtubeUrl}
        onYoutubeUrlChange={handleYoutubeUrlChange}
        onStartRehearsal={handleStartRehearsal}
      />

      <div className="transfer-wrap">
        {backupFeedback && (
          <p
            className={
              backupFeedback.kind === 'error'
                ? 'yt-error backup-feedback'
                : 'backup-feedback is-ok'
            }
          >
            {backupFeedback.text}
          </p>
        )}
        <details className="transfer-card">
          <summary className="transfer-summary">
            <ArrowLeftRight size={16} />
            <span>Transfert PC ↔ téléphone</span>
            <ChevronDown size={16} className="transfer-chevron" />
          </summary>
          <div className="transfer-body">
            <p className="muted transfer-hint">
              Fichier .json : texte, rôles, repères et annotations. L'audio et
              les prises ne sont pas inclus.
            </p>
            <div className="transfer-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleExportActiveScene}
                title="Exporter la scène active"
              >
                <Download size={16} /> Cette scène
              </button>
              {scenes.length > 1 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={handleExportAllScenes}
                  title="Exporter toutes les scènes de la bibliothèque"
                >
                  <Download size={16} /> Tout ({scenes.length})
                </button>
              )}
              <input
                ref={backupInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportBackup}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => backupInputRef.current?.click()}
                title="Importer un fichier de sauvegarde (.json)"
              >
                <Upload size={16} /> Importer
              </button>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
export default App;