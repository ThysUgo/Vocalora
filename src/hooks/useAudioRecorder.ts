import { useCallback, useEffect, useRef, useState } from 'react';

export interface RecordedTake {
  blob: Blob;
  url: string;
  duration: number;
  mimeType: string;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function formatMicError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return "Accès au micro refusé. Autorisez le microphone dans les paramètres du navigateur.";
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'Aucun microphone détecté sur cet appareil.';
    }
    if (err.name === 'NotReadableError') {
      return 'Le microphone est déjà utilisé par une autre application.';
    }
  }
  return "Impossible de démarrer l'enregistrement audio.";
}

export function useAudioRecorder() {
  const isSupported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'mediaDevices' in navigator &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined';

  const [isRecording, setIsRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [take, setTake] = useState<RecordedTake | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const takeUrlRef = useRef<string | null>(null);
  const startingRef = useRef(false);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const clearTake = useCallback(() => {
    if (takeUrlRef.current) {
      URL.revokeObjectURL(takeUrlRef.current);
      takeUrlRef.current = null;
    }
    setTake(null);
  }, []);

  const startRecording = useCallback(async (): Promise<boolean> => {
    if (!isSupported) {
            setError("L'enregistrement audio n'est pas pris en charge par ce navigateur.");
      return false;
    }
    if (startingRef.current) return false;
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      return false;
    }

    startingRef.current = true;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // On garde le flux tout de suite : si MediaRecorder échoue, le catch coupe le micro.
      streamRef.current = stream;
      const preferredMime = pickSupportedMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;
      chunksRef.current = [];
      startedAtRef.current = Date.now();
      setElapsed(0);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        stopTimer();
        releaseStream();
        const finalMime = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        const duration = Math.max(
          0.1,
          (Date.now() - startedAtRef.current) / 1000,
        );

        if (takeUrlRef.current) {
          URL.revokeObjectURL(takeUrlRef.current);
        }
        const url = URL.createObjectURL(blob);
        takeUrlRef.current = url;
        setTake({ blob, url, duration, mimeType: finalMime });
        setIsRecording(false);
      };

      recorder.onerror = () => {
        stopTimer();
        releaseStream();
        setIsRecording(false);
        setError("Erreur pendant l'enregistrement audio.");
      };

      recorder.start();
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setElapsed((Date.now() - startedAtRef.current) / 1000);
      }, 200);
      return true;
    } catch (err) {
      releaseStream();
            setIsRecording(false);
      setError(formatMicError(err));
      return false;
    } finally {
      startingRef.current = false;
    }
  }, [isSupported, releaseStream, stopTimer]);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === 'recording') {
      recorder.stop();
    }
  }, []);

  useEffect(() => {
    return () => {
      stopTimer();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.onerror = null;
        recorder.stop();
      }
      releaseStream();
      if (takeUrlRef.current) {
        URL.revokeObjectURL(takeUrlRef.current);
        takeUrlRef.current = null;
      }
    };
  }, [releaseStream, stopTimer]);

  return {
    isSupported,
    isRecording,
    elapsed,
    take,
    error,
    startRecording,
    stopRecording,
    clearTake,
  };
}