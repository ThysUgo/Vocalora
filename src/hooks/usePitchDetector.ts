import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Lightweight YIN pitch detector used locally by this hook.
 * Keeping the implementation here avoids failing builds when the optional
 * shared pitch-analysis utility is absent or is resolved with the wrong path.
 */
function detectPitchYIN(buffer: Float32Array, sampleRate: number): number | null {
  const rms = Math.sqrt(buffer.reduce((sum, value) => sum + value * value, 0) / buffer.length);
  if (rms < 0.01) return null;

  const minLag = Math.floor(sampleRate / 1000);
  const maxLag = Math.floor(sampleRate / 50);
  const yinBuffer = new Float32Array(maxLag);

  for (let lag = 1; lag < maxLag; lag += 1) {
    let difference = 0;
    for (let i = 0; i < buffer.length - maxLag; i += 1) {
      const delta = buffer[i] - buffer[i + lag];
      difference += delta * delta;
    }
    yinBuffer[lag] = difference;
  }

  let runningSum = 0;
  for (let lag = 1; lag < maxLag; lag += 1) {
    runningSum += yinBuffer[lag];
    yinBuffer[lag] = runningSum === 0 ? 1 : yinBuffer[lag] * lag / runningSum;
  }

  let bestLag = -1;
  for (let lag = minLag; lag < maxLag; lag += 1) {
    if (yinBuffer[lag] < 0.15) {
      bestLag = lag;
      while (lag + 1 < maxLag && yinBuffer[lag + 1] < yinBuffer[lag]) {
        lag += 1;
      }
      bestLag = lag;
      break;
    }
  }

  if (bestLag < 0) return null;

  const left = yinBuffer[bestLag - 1] ?? yinBuffer[bestLag];
  const center = yinBuffer[bestLag];
  const right = yinBuffer[bestLag + 1] ?? yinBuffer[bestLag];
  const denominator = left - 2 * center + right;
  const correction = denominator === 0 ? 0 : (right - left) / (2 * denominator);

  return sampleRate / (bestLag + Math.max(-1, Math.min(1, correction)));
}

export interface PitchReading {
  frequency: number;
  noteFr: string;
  noteIntl: string;
  octave: number;
  noteIndex: number;
  midiFloat: number;
  cents: number;
  status: 'flat' | 'in-tune' | 'sharp';
}

const NOTES_FR = [
  'Do',
  'Do#',
  'Ré',
  'Ré#',
  'Mi',
  'Fa',
  'Fa#',
  'Sol',
  'Sol#',
  'La',
  'La#',
  'Si',
];

const NOTES_INTL = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
];

const IN_TUNE_CENTS = 15;
const UPDATE_INTERVAL_MS = 50;
const HOLD_DURATION_MS = 350;
const CURVE_SLOTS = 80;

function frequencyToPitch(frequency: number): PitchReading {
  const midiFloat = 69 + 12 * Math.log2(frequency / 440);
  const midi = Math.round(midiFloat);
  const cents = Math.max(-50, Math.min(50, Math.round((midiFloat - midi) * 100)));
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const status: PitchReading['status'] =
    Math.abs(cents) <= IN_TUNE_CENTS
      ? 'in-tune'
      : cents < 0
        ? 'flat'
        : 'sharp';

  return {
    frequency,
    noteFr: NOTES_FR[noteIndex],
    noteIntl: NOTES_INTL[noteIndex],
    octave,
    noteIndex,
    midiFloat,
    cents,
    status,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function formatMicError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return 'Accès au micro refusé. Autorisez le microphone dans les paramètres du navigateur.';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'Aucun microphone détecté sur cet appareil.';
    }
    if (err.name === 'NotReadableError') {
      return 'Le microphone est déjà utilisé par une autre application.';
    }
  }
  return "Impossible d'activer l'analyse de justesse.";
}

export function usePitchDetector() {
  const isSupported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'mediaDevices' in navigator &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    (typeof AudioContext !== 'undefined' ||
      typeof (window as unknown as { webkitAudioContext?: unknown })
        .webkitAudioContext !== 'undefined');

  const [isListening, setIsListening] = useState(false);
  const [pitch, setPitch] = useState<PitchReading | null>(null);
  const [curve, setCurve] = useState<(PitchReading | null)[]>([]);
  const [error, setError] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const historyRef = useRef<number[]>([]);
  const lastHeardAtRef = useRef<number>(0);
  const lastUiUpdateRef = useRef<number>(0);
  const curveRef = useRef<(PitchReading | null)[]>([]);
  const startingRef = useRef(false);

  const stopListening = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    historyRef.current = [];
    curveRef.current = [];
    startingRef.current = false;
    setIsListening(false);
    setPitch(null);
    setCurve([]);
  }, []);

  const startListening = useCallback(async () => {
    if (!isSupported) {
      setError("L'analyse audio n'est pas prise en charge par ce navigateur.");
      return;
    }
    if (audioCtxRef.current || startingRef.current) return;

    startingRef.current = true;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      audioCtxRef.current = ctx;
      historyRef.current = [];
      lastHeardAtRef.current = 0;
      lastUiUpdateRef.current = 0;
      setIsListening(true);

      const buffer = new Float32Array(analyser.fftSize);

      const pushCurve = (point: PitchReading | null) => {
        const prev = curveRef.current;
        if (point === null && !prev.some((p) => p !== null)) return;
        const next = [...prev, point];
        if (next.length > CURVE_SLOTS) next.shift();
        curveRef.current = next;
        setCurve(next);
      };

      const tick = (now: number) => {
        if (!audioCtxRef.current) return;
        if (now - lastUiUpdateRef.current >= UPDATE_INTERVAL_MS) {
          lastUiUpdateRef.current = now;
          analyser.getFloatTimeDomainData(buffer);
          const detected = detectPitchYIN(buffer, ctx.sampleRate);

          if (detected !== null) {
            lastHeardAtRef.current = now;
            const history = historyRef.current;
            history.push(detected);
            if (history.length > 5) history.shift();
            const reading = frequencyToPitch(median(history));
            setPitch(reading);
            pushCurve(reading);
          } else if (now - lastHeardAtRef.current > HOLD_DURATION_MS) {
            historyRef.current = [];
            setPitch(null);
            pushCurve(null);
          }
        }
        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    } catch (err) {
      stopListening();
      setError(formatMicError(err));
    }
  }, [isSupported, stopListening]);

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  return {
    isSupported,
    isListening,
    pitch,
    curve,
    error,
    startListening,
    stopListening,
  };
}