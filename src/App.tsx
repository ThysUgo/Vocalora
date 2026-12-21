import { useEffect, useRef, useState } from 'react';
import {
  createSceneId,
  loadLibrary,
  loadSceneAudio,
  saveLibrary,
  saveSceneAudio,
  type SceneItem,
  type SongBookmark,
} from './utils/storage';
import { ImportView } from './components/ImportView';
import { DialogueStudio } from './components/DialogueStudio';
import { SceneLibrary } from './components/SceneLibrary';
import { extractYouTubeId } from './components/YouTubePlayer';
import type { ScriptLine } from './types/script';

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

export function App() {
  const [scenes, setScenes] = useState<SceneItem[]>([INITIAL_SCENE]);
  const [activeSceneId, setActiveSceneId] = useState<string>(INITIAL_SCENE.id);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [view, setView] = useState<'import' | 'dialogue'>('import');
  const [isLoaded, setIsLoaded] = useState(false);

  const audioLoadTokenRef = useRef(0);

  const activeScene =
    scenes.find((s) => s.id === activeSceneId) ?? scenes[0] ?? INITIAL_SCENE;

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
    saveLibrary(scenes, activeSceneId).catch(() => {});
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
    const mergedLines = parsedLines.map((line) => {
      const key = `${line.character}::${line.text}`;
      const startTime = timestampQueues.get(key)?.shift();
      return {
        ...line,
        isDifficult: difficultKeys.has(key),
        startTime,
      };
    });
    const hasMusic =
      audioFile !== null || extractYouTubeId(activeScene.youtubeUrl) !== null;
    const detectedRoles = Array.from(
      new Set(parsedLines.map((l) => l.character)),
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
    saveSceneAudio(targetId, file).catch(() => {});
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
  const handleAddBookmark = (bookmark: Omit<SongBookmark, 'id'>) => {
    const nextBookmark: SongBookmark = {
      ...bookmark,
      id: createSceneId(),
    };
    updateActiveScene((scene) => ({
      ...scene,
      bookmarks: [...(scene.bookmarks ?? []), nextBookmark],
    }));
  };

  const handleDeleteBookmark = (bookmarkId: string) => {
    updateActiveScene((scene) => ({
      ...scene,
      bookmarks: (scene.bookmarks ?? []).filter((b) => b.id !== bookmarkId),
    }));
  };

  const youtubeVideoId = extractYouTubeId(activeScene.youtubeUrl);

  if (view === 'dialogue') {
    return (
      <DialogueStudio
        lines={activeScene.lines}
        userRoles={activeScene.userRoles}
        audioFile={audioFile}
        onRemoveAudio={() => handleAudioFileChange(null)}
        youtubeVideoId={youtubeVideoId}
        onRemoveYoutube={() => handleYoutubeUrlChange('')}
        bookmarks={activeScene.bookmarks ?? []}
        onAddBookmark={handleAddBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onToggleDifficult={handleToggleDifficult}
        onSetLineTime={handleSetLineTime}
        onClearLineTimes={handleClearLineTimes}
        onBack={() => setView('import')}
      />
    );
  }

  return (
    <div>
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
    </div>
  );
}
export default App;