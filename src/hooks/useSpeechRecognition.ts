import { useCallback, useEffect, useRef, useState } from 'react';

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function formatSpeechError(code: string): string | null {
  if (code === 'no-speech' || code === 'aborted') return null;
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return 'Accès au micro refusé. Autorisez le microphone dans les paramètres du navigateur.';
  }
  if (code === 'audio-capture') {
    return 'Aucun microphone détecté sur cet appareil.';
  }
  if (code === 'network') {
    return 'Connexion internet requise pour la reconnaissance vocale du navigateur.';
  }
  return `Erreur de reconnaissance vocale (${code}).`;
}

export function useSpeechRecognition(lang: string) {
  const isSupported = getSpeechRecognitionCtor() !== null;

  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const shouldListenRef = useRef(false);
  const resultOffsetRef = useRef(0);
    const lastResultsLengthRef = useRef(0);
  const committedPrefixRef = useRef('');
  const latestFinalRef = useRef('');
  const latestInterimRef = useRef('');
  const startSessionRef = useRef<(targetLang: string) => void>(() => {});
  const restartTimerRef = useRef<number | null>(null);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const resetTranscript = useCallback(() => {
    resultOffsetRef.current = lastResultsLengthRef.current;
    committedPrefixRef.current = '';
    latestFinalRef.current = '';
    latestInterimRef.current = '';
    setTranscript('');
    setInterimTranscript('');
  }, []);

  const stopListening = useCallback(() => {
    shouldListenRef.current = false;
    clearRestartTimer();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {
        // Ignore if already stopped
      }
    }
    setIsListening(false);
  }, [clearRestartTimer]);

  const startSession = useCallback(
    (targetLang: string) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setError(
          'Reconnaissance vocale non prise en charge (utilisez Chrome, Edge ou Safari).',
        );
        return;
      }

      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = targetLang;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        resultOffsetRef.current = 0;
        lastResultsLengthRef.current = 0;
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        lastResultsLengthRef.current = event.results.length;
        let finalSegment = '';
        let interimSegment = '';

        for (let i = resultOffsetRef.current; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalSegment += `${text} `;
          } else {
            interimSegment += `${text} `;
          }
        }

        const combinedFinal = `${committedPrefixRef.current} ${finalSegment}`.trim();
        latestFinalRef.current = combinedFinal;
        latestInterimRef.current = interimSegment.trim();
        setTranscript(combinedFinal);
        setInterimTranscript(interimSegment.trim());
      };

      recognition.onerror = (event) => {
        const message = formatSpeechError(event.error);
        if (message) {
          setError(message);
          shouldListenRef.current = false;
          setIsListening(false);
        }
      };

      recognition.onend = () => {
        if (shouldListenRef.current) {
          // On garde aussi le texte encore provisoire pour ne pas perdre de mots au redémarrage
          committedPrefixRef.current =
            `${latestFinalRef.current} ${latestInterimRef.current}`.trim();
          latestInterimRef.current = '';
          clearRestartTimer();
          restartTimerRef.current = window.setTimeout(() => {
            if (shouldListenRef.current) {
              startSessionRef.current(targetLang);
            }
          }, 250);
        } else {
          setIsListening(false);
        }
      };

      try {
        recognition.start();
      } catch {
        shouldListenRef.current = false;
        setIsListening(false);
        setError("Impossible de démarrer la reconnaissance vocale.");
      }
    },
    [clearRestartTimer],
  );

  useEffect(() => {
    startSessionRef.current = startSession;
  }, [startSession]);

  const startListening = useCallback(() => {
    if (!isSupported) {
      setError(
        'Reconnaissance vocale non prise en charge (utilisez Chrome, Edge ou Safari).',
      );
      return;
    }
    stopListening();
    setError(null);
    committedPrefixRef.current = '';
    latestFinalRef.current = '';
    latestInterimRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    shouldListenRef.current = true;
    startSession(lang);
  }, [isSupported, lang, startSession, stopListening]);

  useEffect(() => {
    if (shouldListenRef.current) {
      stopListening();
      shouldListenRef.current = true;
      startSession(lang);
    }
  }, [lang, startSession, stopListening]);

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  return {
    isSupported,
    isListening,
    transcript,
    interimTranscript,
    error,
    startListening,
    stopListening,
    resetTranscript,
  };
}