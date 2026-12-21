import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Mic,
  RotateCcw,
  SkipForward,
  Square,
  Volume2,
} from 'lucide-react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import type { ScriptLine } from '../types/script';

interface VoiceRehearsalProps {
  currentLine: ScriptLine | undefined;
  isUserLine: boolean;
  hasNextLine: boolean;
  hasMusic: boolean;
  ttsSupported: boolean;
  partnerVoiceURI?: string;
  onAdvanceLine: () => void;
}

const MATCH_THRESHOLD = 0.7;
const ADVANCE_DELAY_MS = 700;
const PARTNER_PAUSE_MS = 400;
const MIC_RESUME_DELAY_MS = 250;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function isCloseWord(expected: string, spoken: string): boolean {
  if (expected === spoken) return true;
  if (expected.length >= 4 && spoken.length >= 4) {
    const stripEnd = (w: string) => w.replace(/[esx]+$/, '');
    if (stripEnd(expected) === stripEnd(spoken)) return true;
  }
  if (expected.length < 5 || Math.abs(expected.length - spoken.length) > 1) {
    return false;
  }
  let i = 0;
  let j = 0;
  let diffs = 0;
  while (i < expected.length && j < spoken.length) {
    if (expected[i] === spoken[j]) {
      i += 1;
      j += 1;
    } else {
      diffs += 1;
      if (diffs > 1) return false;
      if (expected.length > spoken.length) {
        i += 1;
      } else if (spoken.length > expected.length) {
        j += 1;
      } else {
        i += 1;
        j += 1;
      }
    }
  }
  return diffs + (expected.length - i) + (spoken.length - j) <= 1;
}

function evaluateLineMatch(expectedText: string, spokenText: string) {
  const expectedWords = tokenize(expectedText);
  const spokenWords = tokenize(spokenText);

  if (expectedWords.length === 0) {
    return { matched: 0, total: 0, ratio: 0, isComplete: false };
  }

  const used = new Array<boolean>(spokenWords.length).fill(false);
  let matched = 0;

  for (const exp of expectedWords) {
    const idx = spokenWords.findIndex(
      (sp, sIdx) => !used[sIdx] && isCloseWord(exp, sp),
    );
    if (idx !== -1) {
      used[idx] = true;
      matched += 1;
    }
  }

  const required = Math.max(
    1,
    Math.round(expectedWords.length * MATCH_THRESHOLD),
  );
  return {
    matched,
    total: expectedWords.length,
    ratio: matched / expectedWords.length,
    isComplete: matched >= required,
  };
}

export function VoiceRehearsal({
  currentLine,
  isUserLine,
  hasNextLine,
  hasMusic,
  ttsSupported,
  partnerVoiceURI,
  onAdvanceLine,
}: VoiceRehearsalProps) {
  const [lang, setLang] = useState<'fr-FR' | 'en-US'>('fr-FR');
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [autoReadPartner, setAutoReadPartner] = useState(true);
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [isSpeakingPartner, setIsSpeakingPartner] = useState(false);
  const [justValidated, setJustValidated] = useState(false);
  const [sceneFinished, setSceneFinished] = useState(false);

  const {
    isSupported,
    isListening,
    transcript,
    interimTranscript,
    error,
    startListening,
    stopListening,
    resetTranscript,
  } = useSpeechRecognition(lang);

  const validatedLineIdRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const onAdvanceLineRef = useRef(onAdvanceLine);
  const hasNextLineRef = useRef(hasNextLine);
  const isListeningRef = useRef(isListening);

  useEffect(() => {
    onAdvanceLineRef.current = onAdvanceLine;
  }, [onAdvanceLine]);

  useEffect(() => {
    hasNextLineRef.current = hasNextLine;
  }, [hasNextLine]);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  const currentLineId = currentLine?.id ?? null;
  const currentLineText = currentLine?.text ?? '';
  const spokenFull = `${transcript} ${interimTranscript}`.trim();

  const match = useMemo(() => {
    if (!currentLine || !isUserLine || !spokenFull) {
      return { matched: 0, total: 0, ratio: 0, isComplete: false };
    }
        return evaluateLineMatch(currentLine.text, spokenFull);
  }, [currentLine, isUserLine, spokenFull]);

  // Nouvelle réplique : on réinitialise l'état pendant le rendu (pas dans un effet)
  const [trackedLineId, setTrackedLineId] = useState(currentLineId);
  if (trackedLineId !== currentLineId) {
    setTrackedLineId(currentLineId);
    setJustValidated(false);
  }

  // Erreur micro ou fin de scène : la session s'arrête
  if (isSessionActive && (error || currentLineId === null)) {
    setIsSessionActive(false);
  }

  useEffect(() => {
    validatedLineIdRef.current = null;
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    resetTranscript();
    }, [currentLineId, resetTranscript]);

  useEffect(() => {
    if (currentLineId === null) {
      stopListening();
      return;
    }

    if (!isSessionActive) return;

    let cancelled = false;
    let delayTimer: number | null = null;

    if (isUserLine) {
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      // isSpeakingPartner repasse à false dans le cleanup de la réplique partenaire

      if (!isListeningRef.current) {
        delayTimer = window.setTimeout(() => {
          if (!cancelled) {
            startListening();
          }
        }, MIC_RESUME_DELAY_MS);
      }

      return () => {
        cancelled = true;
        if (delayTimer !== null) window.clearTimeout(delayTimer);
      };
    }

    // Réplique partenaire : couper le micro pour éviter que le TTS ne soit transcrit
    stopListening();

    if (
      !autoReadPartner ||
      !ttsSupported ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      return () => {
        cancelled = true;
      };
    }

    const textToSpeak = currentLineText.trim();
    if (!textToSpeak) {
      delayTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (hasNextLineRef.current) {
          onAdvanceLineRef.current();
        } else {
          setIsSessionActive(false);
          setSceneFinished(true);
        }
      }, PARTNER_PAUSE_MS);

      return () => {
        cancelled = true;
        if (delayTimer !== null) window.clearTimeout(delayTimer);
      };
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.lang = lang;

    if (partnerVoiceURI) {
      const matchedVoice = window.speechSynthesis
        .getVoices()
        .find((v) => v.voiceURI === partnerVoiceURI);
      if (matchedVoice) {
        utterance.voice = matchedVoice;
        if (matchedVoice.lang) utterance.lang = matchedVoice.lang;
      }
    }

    utterance.onstart = () => {
      if (!cancelled) setIsSpeakingPartner(true);
    };

    utterance.onend = () => {
      if (cancelled) return;
      setIsSpeakingPartner(false);
      delayTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (hasNextLineRef.current) {
          onAdvanceLineRef.current();
        } else {
          setIsSessionActive(false);
          setSceneFinished(true);
        }
      }, PARTNER_PAUSE_MS);
    };

    utterance.onerror = () => {
      if (!cancelled) setIsSpeakingPartner(false);
    };

    setIsSpeakingPartner(true);
    window.speechSynthesis.speak(utterance);

    return () => {
      cancelled = true;
      if (delayTimer !== null) window.clearTimeout(delayTimer);
      utterance.onstart = null;
      utterance.onend = null;      if (!cancelled) setIsSpeakingPartner(false);
    };

    // isSpeakingPartner passe à true dans utterance.onstart
    window.speechSynthesis.speak(utterance);

    return () => {
      utterance.onerror = null;
      window.speechSynthesis.cancel();
      setIsSpeakingPartner(false);
    };
  }, [
    isSessionActive,
    currentLineId,
    currentLineText,
    isUserLine,
    autoReadPartner,
    ttsSupported,
    lang,
    partnerVoiceURI,
    startListening,
    stopListening,
  ]);

  useEffect(() => {
    if (
      !isSessionActive ||
      !isListening ||
      currentLineId === null ||
      !isUserLine ||
      !match.isComplete ||
      validatedLineIdRef.current === currentLineId
    ) {
      return;
    }

    validatedLineIdRef.current = currentLineId;
    setJustValidated(true);

    if (autoAdvance) {
      advanceTimerRef.current = window.setTimeout(() => {
        if (hasNextLineRef.current) {
          onAdvanceLineRef.current();
        } else {
          stopListening();
          setIsSessionActive(false);
          setSceneFinished(true);
        }
      }, ADVANCE_DELAY_MS);
    }
  }, [
    isSessionActive,
    isListening,
    currentLineId,
    isUserLine,
    match.isComplete,
    autoAdvance,
    stopListening,
  ]);

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current);
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleStartSession = () => {
    setSceneFinished(false);
    setJustValidated(false);
    validatedLineIdRef.current = null;

    // Amorçage silencieux sur geste utilisateur pour débloquer le TTS sur mobile
    if (
      ttsSupported &&
      autoReadPartner &&
      isUserLine &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      try {
        window.speechSynthesis.cancel();
        const primer = new SpeechSynthesisUtterance('');
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      } catch {
        // Ignorer si le navigateur bloque l'amorçage silencieux
      }
    }

    setIsSessionActive(true);
  };

  const handleStopSession = () => {
    setIsSessionActive(false);
    setJustValidated(false);
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    stopListening();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeakingPartner(false);
  };

  const progressPercent = Math.min(100, Math.round(match.ratio * 100));

  return (
    <section className="voice-panel">
      <div className="recorder-header">
        <div className="recorder-title-group">
          <strong>Reconnaissance vocale (Mains libres)</strong>
          <span className="muted">
            {hasMusic
              ? 'Idéal pour les dialogues parlés sans musique (nécessite internet sur Chrome/Edge/Safari).'
              : 'Singora lit les répliques partenaires et écoute les vôtres automatiquement.'}
          </span>
        </div>

        <div className="btn-row">
          <select
            className="voice-lang-select"
            value={lang}
            onChange={(e) => setLang(e.target.value as 'fr-FR' | 'en-US')}
            aria-label="Langue de reconnaissance vocale"
          >
            <option value="fr-FR">Français</option>
            <option value="en-US">English</option>
          </select>

          {ttsSupported && (
            <label className="voice-toggle">
              <input
                type="checkbox"
                checked={autoReadPartner}
                onChange={(e) => setAutoReadPartner(e.target.checked)}
              />
              <span>Lire partenaire</span>
            </label>
          )}

          <label className="voice-toggle">
            <input
              type="checkbox"
              checked={autoAdvance}
              onChange={(e) => setAutoAdvance(e.target.checked)}
            />
            <span>Avance auto</span>
          </label>

          {isSupported ? (
            <button
              type="button"
              className={`btn recorder-main-btn ${
                isSessionActive ? 'is-recording' : 'btn-primary'
              }`}
              onClick={isSessionActive ? handleStopSession : handleStartSession}
            >
              {isSessionActive ? (
                <>
                  <Square size={16} /> Arrêter
                </>
              ) : (
                <>
                  <Mic size={16} /> Démarrer
                </>
              )}
            </button>
          ) : (
            <span className="muted">
              Non pris en charge sur ce navigateur (utilisez Chrome, Edge ou Safari).
            </span>
          )}
        </div>
      </div>

      {error && <p className="yt-error">{error}</p>}

      {sceneFinished && !isSessionActive && (
        <div className="voice-live-box">
          <span className="voice-badge is-validated">
            <Check size={15} /> Scène terminée !
          </span>
        </div>
      )}

      {isSessionActive && (
        <div className="voice-live-box">
          {!currentLine ? (
            <span className="muted">Aucune réplique active à vérifier.</span>
          ) : !isUserLine ? (
            <div className="voice-status-row">
              {isSpeakingPartner ? (
                <span className="voice-badge is-speaking">
                  <Volume2 size={15} /> {currentLine.character} parle…
                </span>
              ) : (
                <span className="muted">
                  Réplique partenaire ({currentLine.character}) — micro en pause.
                </span>
              )}
              {hasNextLine && (
                <button
                  type="button"
                  className="btn btn-ghost recorder-action-btn"
                  onClick={() => {
                    if (
                      typeof window !== 'undefined' &&
                      'speechSynthesis' in window
                    ) {
                      window.speechSynthesis.cancel();
                    }
                    setIsSpeakingPartner(false);
                    onAdvanceLine();
                  }}
                >
                  <SkipForward size={16} /> Passer
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="voice-status-row">
                <span
                  className={`voice-badge ${justValidated ? 'is-validated' : ''}`}
                >
                  {justValidated ? (
                    <>
                      <Check size={15} /> Réplique validée !
                    </>
                  ) : !isListening ? (
                    'Activation du micro…'
                  ) : match.total > 0 ? (
                    `${match.matched} / ${match.total} mots (${progressPercent} %)`
                  ) : (
                    'À vous — parlez…'
                  )}
                </span>

                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-ghost recorder-action-btn"
                    onClick={() => {
                      validatedLineIdRef.current = null;
                      setJustValidated(false);
                      resetTranscript();
                    }}
                    title="Réinitialiser l'écoute pour cette réplique"
                  >
                    <RotateCcw size={15} /> Effacer
                  </button>
                  {hasNextLine && (
                    <button
                      type="button"
                      className="btn btn-ghost recorder-action-btn"
                      onClick={onAdvanceLine}
                    >
                      <SkipForward size={15} /> Suivant
                    </button>
                  )}
                </div>
              </div>

              <div className="voice-progress-track" aria-hidden="true">
                <div
                  className={`voice-progress-fill ${
                    justValidated ? 'is-validated' : ''
                  }`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              <p className="voice-transcript">
                {spokenFull ? (
                  <>
                    <span>{transcript}</span>
                    {interimTranscript && (
                      <span className="muted">
                        {transcript ? ' ' : ''}
                        {interimTranscript}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="muted">
                    Votre voix s&apos;affichera ici en direct…
                  </span>
                )}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}