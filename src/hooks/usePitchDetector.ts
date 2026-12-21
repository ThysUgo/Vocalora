import { useCallback, useEffect, useRef, useState } from 'react';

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

const MIN_FREQ = 75;
const MAX_FREQ = 1100;
const MIN_RMS = 0.015;
const YIN_THRESHOLD = 0.15;
const IN_TUNE_CENTS = 15;
const UPDATE_INTERVAL_MS = 50;
const HOLD_DURATION_MS = 350;
const CURVE_SLOTS = 80;

function detectPitchYIN(buffer: Float32Array, sampleRate: number): number | null {
  let rmsSum = 0;
  for (let i = 0; i < buffer.length; i++) {
    rmsSum += buffer[i] * buffer[i];
  }
  const rms = Math.sqrt(rmsSum / buffer.length);
  if (rms < MIN_RMS) return null;

  const halfSize = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / MAX_FREQ));
  const maxTau = Math.min(halfSize - 1, Math.floor(sampleRate / MIN_FREQ));
  if (maxTau <= minTau) return null;

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < halfSize; j++) {
      const delta = buffer[j] - buffer[j + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmnd[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmnd[tau] < YIN_THRESHOLD) {
      while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) {
        tau += 1;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) return null;

  let betterTau = tauEstimate;
  if (tauEstimate > minTau && tauEstimate < maxTau) {
    const s0 = cmnd[tauEstimate - 1];
    const s1 = cmnd[tauEstimate];
    const s2 = cmnd[tauEstimate + 1];
    const denom = 2 * (s0 - 2 * s1 + s2);
    if (denom > 1e-12) {
      const shift = Math.max(-0.5, Math.min(0.5, (s0 - s2) / denom));
      betterTau = tauEstimate + shift;
    }
  }

  const frequency = sampleRate / betterTau;
  if (!Number.isFinite(frequency) || frequency < MIN_FREQ || frequency > MAX_FREQ) {
    return null;
  }
  return frequency;
}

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
      // Flux gardé tout de suite : stopListening() le coupe si la suite échoue.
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