import { useEffect, useState } from 'react';
import { loadSession, saveAudioFile, saveTextSession } from './utils/storage';
import { ImportView } from './components/ImportView';
import { DialogueStudio } from './components/DialogueStudio';
import { extractYouTubeId } from './components/YouTubePlayer';
import type { ScriptLine } from './types/script';

const SAMPLE_SCRIPT = `JULIEN : Tu crois vraiment qu'on peut repartir de zéro ? (il s'approche lentement)
CLAIRE : Je ne demande pas d'oublier, juste d'essayer.
JULIEN : Après tout ce qui s'est passé à Paris, tu sais très bien que ce n'est pas si simple.
CLAIRE : Alors regarde-moi et dis-moi que tu n'y crois plus. (voix ferme, sans baisser les yeux)
JULIEN : Je n'arrive pas à te le dire...
CLAIRE : C'est bien ce que je pensais. On a encore une chance ce soir.`;

export default function App() {
  const [rawText, setRawText] = useState(SAMPLE_SCRIPT);
  const [lines, setLines] = useState<ScriptLine[]>([]);
  const [userRoles, setUserRoles] = useState<string[]>(['CLAIRE']);
  const [view, setView] = useState<'import' | 'dialogue'>('import');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadSession()
      .then(({ text, audioFile: savedAudio }) => {
        if (cancelled) return;
        if (text) {
          setRawText(text.rawText);
          setLines(text.lines);
          setUserRoles(text.userRoles);
          if (text.youtubeUrl) {
            setYoutubeUrl(text.youtubeUrl);
          }
        }
        if (savedAudio) {
          setAudioFile(savedAudio);
        }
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
    saveTextSession({ rawText, lines, userRoles, youtubeUrl }).catch(() => {});
  }, [isLoaded, rawText, lines, userRoles, youtubeUrl]);

  useEffect(() => {
    if (!isLoaded) return;
    saveAudioFile(audioFile).catch(() => {});
  }, [isLoaded, audioFile]);

  const handleToggleRole = (character: string) => {
    setUserRoles((prev) =>
      prev.includes(character)
        ? prev.filter((role) => role !== character)
        : [...prev, character],
    );
  };
  

  const handleStartRehearsal = (parsedLines: ScriptLine[]) => {
    const difficultKeys = new Set(
      lines
        .filter((l) => l.isDifficult)
        .map((l) => `${l.character}::${l.text}`),
    );
    setLines(
      parsedLines.map((line) => ({
        ...line,
        isDifficult: difficultKeys.has(`${line.character}::${line.text}`),
      })),
    );
    setView('dialogue');
  };

  const handleToggleDifficult = (lineId: number) => {
    setLines((prev) =>
      prev.map((line) =>
        line.id === lineId ? { ...line, isDifficult: !line.isDifficult } : line,
      ),
    );
  };

const handleAudioFileChange = (file: File | null) => {
    setAudioFile(file);
    if (file) setYoutubeUrl('');
  };

  const handleYoutubeUrlChange = (url: string) => {
    setYoutubeUrl(url);
    if (url.trim()) setAudioFile(null);
  };

  const youtubeVideoId = extractYouTubeId(youtubeUrl);

  if (view === 'dialogue') {
    return (
      <DialogueStudio
        lines={lines}
        userRoles={userRoles}
        audioFile={audioFile}
        onRemoveAudio={() => setAudioFile(null)}
        youtubeVideoId={youtubeVideoId}
        onRemoveYoutube={() => setYoutubeUrl('')}
        onToggleDifficult={handleToggleDifficult}
        onBack={() => setView('import')}
      />
    );
  }

  return (
    <ImportView
      rawText={rawText}
      onRawTextChange={setRawText}
      userRoles={userRoles}
      onToggleRole={handleToggleRole}
      audioFile={audioFile}
      onAudioFileChange={handleAudioFileChange}
      youtubeUrl={youtubeUrl}
      onYoutubeUrlChange={handleYoutubeUrlChange}
      onStartRehearsal={handleStartRehearsal}
    />
  );
}