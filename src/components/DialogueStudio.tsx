import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Flag,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTTS } from '../hooks/useTTS';
import { getCueText, maskLine } from '../utils/textMasker';
import type { MaskLevel, ScriptLine } from '../types/script';
import { PboPlayer } from './PboPlayer';
import { YouTubePlayer } from './YouTubePlayer';

interface DialogueStudioProps {
  lines: ScriptLine[];
  userRoles: string[];
  audioFile: File | null;
  onRemoveAudio: () => void;
  youtubeVideoId: string | null;
  onRemoveYoutube: () => void;
  onToggleDifficult: (lineId: number) => void;
  onBack: () => void;
}

const MASK_OPTIONS: { value: MaskLevel; label: string }[] = [
  { value: 'none', label: 'Complet' },
  { value: 'half', label: '50 %' },
  { value: 'initials', label: 'Initiales' },
  { value: 'full', label: 'Masqué' },
];

export function DialogueStudio({
  lines,
  userRoles,
  audioFile,
  onRemoveAudio,
  youtubeVideoId,
  onRemoveYoutube,
  onToggleDifficult,
  onBack,
}: DialogueStudioProps) {
  const [maskLevel, setMaskLevel] = useState<MaskLevel>('half');
  const [cueMode, setCueMode] = useState(false);
  const [difficultOnly, setDifficultOnly] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const { isSupported: ttsSupported, isSpeaking, speak, stop } = useTTS();

  const visibleLines = difficultOnly ? lines.filter((l) => l.isDifficult) : lines;
  const safeIndex = Math.min(activeIndex, Math.max(0, visibleLines.length - 1));
  const difficultCount = lines.filter((l) => l.isDifficult).length;
  const currentLine = visibleLines[safeIndex];
  const isCurrentUser = currentLine
    ? userRoles.includes(currentLine.character)
    : false;
  const hasMusic = audioFile !== null || youtubeVideoId !== null;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isNextKey =
        e.key === 'ArrowDown' ||
        e.key === 'ArrowRight' ||
        (!hasMusic && e.code === 'Space');

      if (isNextKey) {
        e.preventDefault();
        setActiveIndex((prev) =>
          Math.min(prev + 1, Math.max(0, visibleLines.length - 1)),
        );
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveIndex((prev) => Math.max(prev - 1, 0));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visibleLines.length, hasMusic]);

  useEffect(() => {
    const current = visibleLines[safeIndex];
    if (!current) return;
    document
      .getElementById(`line-${current.id}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [safeIndex, visibleLines]);
  useEffect(() => {
    if (!ttsEnabled || !currentLine) {
      stop();
      return;
    }

    if (isCurrentUser) {
      stop();
      return;
    }

    const spokenText = cueMode
      ? getCueText(currentLine.text).replace(/^…\s*/, '')
      : currentLine.text;

    speak(spokenText, currentLine.character, () => {
      setActiveIndex((prev) =>
        prev < visibleLines.length - 1 ? prev + 1 : prev,
      );
    });

    return () => stop();
  }, [
    ttsEnabled,
    currentLine?.id,
    currentLine?.text,
    currentLine?.character,
    isCurrentUser,
    cueMode,
    visibleLines.length,
    speak,
    stop,
  ]);

  const handleMaskChange = (level: MaskLevel) => {
    setMaskLevel(level);
    setRevealed({});
  };

  const toggleToken = (key: string) => {
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="studio-layout">
      <header className="toolbar">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <ArrowLeft size={18} /> Texte
        </button>

        <div className="segmented">
          {MASK_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`seg-btn ${maskLevel === opt.value ? 'active' : ''}`}
              onClick={() => handleMaskChange(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="toolbar-toggles">
            {ttsSupported && (
            <button
              type="button"
              className={`btn ${ttsEnabled ? 'btn-active' : 'btn-ghost'}`}
              onClick={() => setTtsEnabled((prev) => !prev)}
            >
              {ttsEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
              {ttsEnabled
                ? isSpeaking
                  ? 'Partenaire (parle…)'
                  : 'Partenaire actif'
                : 'Partenaire vocal'}
            </button>
          )}
          <button
            type="button"
            className={`btn ${cueMode ? 'btn-active' : 'btn-ghost'}`}
            onClick={() => setCueMode((prev) => !prev)}
          >
            Mode Top (Cue)
          </button>

          <button
            type="button"
            className={`btn ${difficultOnly ? 'btn-active' : 'btn-ghost'}`}
            disabled={difficultCount === 0 && !difficultOnly}
            onClick={() => {
              setDifficultOnly((prev) => !prev);
              setActiveIndex(0);
            }}
          >
            <Flag size={16} /> Difficiles ({difficultCount})
          </button>

          {Object.keys(revealed).length > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setRevealed({})}
              title="Remasquer les mots dévoilés"
            >
              <RotateCcw size={16} /> Remasquer
            </button>
          )}
        </div>
      </header>
      

      {audioFile && (
        <div className="pbo-wrapper">
          <PboPlayer audioFile={audioFile} onRemove={onRemoveAudio} />
        </div>
      )}
      {!audioFile && youtubeVideoId && (
        <div className="pbo-wrapper">
          <YouTubePlayer videoId={youtubeVideoId} onRemove={onRemoveYoutube} />
        </div>
      )}

      <main className="script-flow">
        {visibleLines.length === 0 ? (
          <p className="muted center">
            {lines.length === 0
              ? 'Aucune parole chargée — cliquez sur « Texte » pour en ajouter.'
              : 'Aucune réplique marquée comme difficile.'}
          </p>
        ) : (
          visibleLines.map((line, index) => {
            const isUser = userRoles.includes(line.character);
            const isActive = index === safeIndex;

            return (
              <article
                key={line.id}
                id={`line-${line.id}`}
                className={`line-card ${isUser ? 'is-user' : 'is-partner'} ${
                  isActive ? 'is-active' : ''
                }`}
                onClick={() => setActiveIndex(index)}
              >
                <div className="line-header">
                  <span className={`char-badge ${isUser ? 'user' : 'partner'}`}>
                    {line.character} {isUser ? '• VOUS' : ''}
                  </span>

                  <button
                    type="button"
                    className={`flag-btn ${line.isDifficult ? 'flagged' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleDifficult(line.id);
                    }}
                    title="Marquer comme passage difficile"
                  >
                    <Flag size={16} />
                  </button>
                </div>

                {line.stageDirection && (
                  <p className="stage-direction">({line.stageDirection})</p>
                )}

                <p className="line-text">
                  {isUser ? (
                    maskLine(line.text, maskLevel).map((token, tokenIndex) => {
                      const key = `${line.id}-${tokenIndex}`;
                      const isShown = !token.isHidden || revealed[key];

                      if (!token.isHidden) {
                        return (
                          <span key={key} className="word">
                            {token.display}{' '}
                          </span>
                        );
                      }

                      return (
                        <button
                          key={key}
                          type="button"
                          className={`word-masked ${isShown ? 'revealed' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleToken(key);
                          }}
                        >
                          {isShown ? token.original : token.display}
                        </button>
                      );
                    })
                  ) : (
                    <span>{cueMode ? getCueText(line.text) : line.text}</span>
                  )}
                </p>
              </article>
            );
          })
        )}
      </main>

      <footer className="bottom-nav">
        <button
          type="button"
          className="btn btn-ghost btn-large"
          disabled={safeIndex === 0}
          onClick={() => setActiveIndex((prev) => Math.max(prev - 1, 0))}
        >
          <ChevronLeft size={20} /> Précédente
        </button>

        <span className="progress-text">
          {visibleLines.length > 0 ? `${safeIndex + 1} /${visibleLines.length}` : '0 / 0'}
        </span>

        <button
          type="button"
          className="btn btn-primary btn-large"
          disabled={safeIndex >= visibleLines.length - 1}
          onClick={() =>
            setActiveIndex((prev) => Math.min(prev + 1, visibleLines.length - 1))
          }
        >
          {hasMusic ? 'Suivante (→)' : 'Suivante (Espace)'}{' '}
          <ChevronRight size={20} />
        </button>
      </footer>
    </div>
  );
}