import { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { ChevronDown, ChevronUp, Pause, Play, Repeat, SkipBack, X } from 'lucide-react';
import { SongBookmarks } from './SongBookmarks.tsx';
import type { SongBookmark } from '../utils/storage';

interface PboPlayerProps {
  audioFile: File;
  onRemove?: () => void;
  bookmarks: SongBookmark[];
  onAddBookmark: (bookmark: Omit<SongBookmark, 'id'>) => void;
  onDeleteBookmark: (id: string) => void;
  onTimeUpdate?: (time: number, isPlaying: boolean) => void;
  seekRequest?: { time: number; id: number } | null;
  /** Commande lecture/pause depuis le bouton du bas de DialogueStudio */
  playbackRequest?: { action: 'play' | 'pause'; id: number } | null;
}

const SPEED_OPTIONS = [0.6, 0.75, 0.85, 1, 1.15];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function PboPlayer({
  audioFile,
  onRemove,
  bookmarks,
  onAddBookmark,
  onDeleteBookmark,
  onTimeUpdate,
  seekRequest,
  playbackRequest,
}: PboPlayerProps) {
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [isCompact, setIsCompact] = useState(false);

  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  const loopEnabledRef = useRef(false);
  const lastSeekIdRef = useRef(0);
  const lastPlaybackIdRef = useRef(0);

  useEffect(() => {
    loopARef.current = loopA;
    loopBRef.current = loopB;
    loopEnabledRef.current = loopEnabled;
  }, [loopA, loopB, loopEnabled]);

  useEffect(() => {
    if (!playbackRequest || playbackRequest.id === lastPlaybackIdRef.current) {
      return;
    }
    lastPlaybackIdRef.current = playbackRequest.id;
    if (playbackRequest.action === 'pause') {
      wsRef.current?.pause();
    } else if (isReady) {
      wsRef.current?.play()?.catch(() => {});
    }
  }, [playbackRequest, isReady]);

  useEffect(() => {
    onTimeUpdate?.(currentTime, isPlaying);
  }, [currentTime, isPlaying, onTimeUpdate]);

  useEffect(() => {
    if (
      !seekRequest ||
      seekRequest.id === lastSeekIdRef.current ||
      !isReady ||
      !wsRef.current
    ) {
      return;
    }
    lastSeekIdRef.current = seekRequest.id;
    const target = Math.max(0, Math.min(duration, seekRequest.time));
    wsRef.current.setTime(target);
    setCurrentTime(target);
  }, [seekRequest, isReady, duration]);

  useEffect(() => {
    if (!waveformRef.current) return;

    let cancelled = false;
    setIsReady(false);
    setIsPlaying(false);
    setAudioError(null);

    const url = URL.createObjectURL(audioFile);
    const ws = WaveSurfer.create({
      container: waveformRef.current,
      waveColor: '#64748b',
      progressColor: '#3b82f6',
      cursorColor: '#f8fafc',
      height: 76,
      normalize: true,
    });

    wsRef.current = ws;

    const handleDecodeFailure = () => {
      if (cancelled) return;
      setIsReady(false);
      setIsPlaying(false);
      setAudioError(
        "Ce navigateur (notamment iPhone/Safari) ne parvient pas à lire ce fichier. Essayez un fichier MP3, M4A ou WAV standard.",
      );
    };

    ws.on('ready', (trackDuration) => {
      if (cancelled) return;
      setDuration(trackDuration);
      setCurrentTime(0);
      setAudioError(null);
      setIsReady(true);
      ws.setPlaybackRate(1, true);
    });

    ws.on('error', handleDecodeFailure);
    ws.on('play', () => setIsPlaying(true));
    ws.on('pause', () => setIsPlaying(false));

    ws.on('timeupdate', (time) => {
      setCurrentTime(time);
      const a = loopARef.current;
      const b = loopBRef.current;
      if (
        ws.isPlaying() &&
        loopEnabledRef.current &&
        a !== null &&
        b !== null &&
        b > a &&
        time >= b
      ) {
        ws.setTime(a);
      }
    });

    ws.on('finish', () => {
      const a = loopARef.current;
      const b = loopBRef.current;
      if (loopEnabledRef.current && a !== null && b !== null && b > a) {
        ws.setTime(a);
        ws.play();
      } else {
        setIsPlaying(false);
      }
    });

    ws.load(url).catch(handleDecodeFailure);

    return () => {
      cancelled = true;
      ws.destroy();
      wsRef.current = null;
      URL.revokeObjectURL(url);
    };
  }, [audioFile]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT') {
        return;
      }
      if (e.code === 'Space' && isReady) {
        e.preventDefault();
        wsRef.current?.playPause();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReady]);

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    wsRef.current?.setPlaybackRate(rate, true);
  };

  const handleSetA = () => {
    const t = wsRef.current?.getCurrentTime() ?? 0;
    setLoopA(t);
    if (loopB !== null && t >= loopB) {
      setLoopB(null);
      setLoopEnabled(false);
    }
  };

  const handleSetB = () => {
    const t = wsRef.current?.getCurrentTime() ?? 0;
    if (loopA !== null && t < loopA) {
      setLoopB(loopA);
      setLoopA(t);
      setLoopEnabled(true);
      return;
    }
    setLoopB(t);
    if (loopA !== null && t > loopA) {
      setLoopEnabled(true);
    }
  };

  const handleClearLoop = () => {
    setLoopA(null);
    setLoopB(null);
    setLoopEnabled(false);
  };

  const handleRestart = () => {
    const ws = wsRef.current;
    if (!ws) return;
    ws.setTime(loopEnabled && loopA !== null ? loopA : 0);
  };

  const handleJump = (deltaSeconds: number) => {
    const ws = wsRef.current;
    if (!ws || !isReady) return;
    const next = Math.max(
      0,
      Math.min(duration, ws.getCurrentTime() + deltaSeconds),
    );
    ws.setTime(next);
  };

  const handleJumpToBookmark = (bookmark: SongBookmark) => {
    const ws = wsRef.current;
    if (!ws || !isReady) return;

    if (bookmark.end !== undefined && bookmark.end > bookmark.start) {
      setLoopA(bookmark.start);
      setLoopB(bookmark.end);
      setLoopEnabled(true);
    } else {
      setLoopEnabled(false);
    }

    const target = Math.max(0, Math.min(duration, bookmark.start));
    ws.setTime(target);
    setCurrentTime(target);
  };

  const hasValidLoop = loopA !== null && loopB !== null && loopB > loopA;
  const loopLeftPercent =
    hasValidLoop && duration > 0 && loopA !== null
      ? (loopA / duration) * 100
      : 0;
  const loopWidthPercent =
    hasValidLoop && duration > 0 && loopA !== null && loopB !== null
      ? ((loopB - loopA) / duration) * 100
      : 0;

  return (
    <section className={`pbo-dock ${isCompact ? 'is-compact' : ''}`}>
      <div className="pbo-header">
        <span className="pbo-title">{audioFile.name}</span>
        <span className="pbo-time">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setIsCompact((prev) => !prev)}
          title={isCompact ? 'Afficher la forme d’onde' : 'Mode compact'}
        >
          {isCompact ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
        {onRemove && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onRemove}
            title="Retirer la piste PBO"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div className={`waveform-wrap ${isCompact ? 'is-collapsed' : ''}`}>
        <div ref={waveformRef} className="waveform-box" />
        {hasValidLoop && (
          <div className="loop-track">
            <div
              className={`loop-bar ${loopEnabled ? 'active' : ''}`}
              style={{
                left: `${loopLeftPercent}%`,
                width: `${loopWidthPercent}%`,
              }}
            />
          </div>
        )}
      </div>

      {audioError && <p className="yt-error">{audioError}</p>}

      <div className="pbo-controls">
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!isReady}
            onClick={handleRestart}
            title="Début (ou point A)"
          >
            <SkipBack size={18} />
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!isReady}
            onClick={() => handleJump(-5)}
          >
            -5 s
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!isReady}
            onClick={() => wsRef.current?.playPause()}
          >
            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
            {isPlaying ? 'Pause' : 'Lecture'}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!isReady}
            onClick={() => handleJump(5)}
          >
            +5 s
          </button>
        </div>

        <div className="btn-row">
          <button
            type="button"
            className="btn"
            disabled={!isReady}
            onClick={handleSetA}
          >
            A {loopA !== null ? `(${formatTime(loopA)})` : ''}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!isReady}
            onClick={handleSetB}
          >
            B {loopB !== null ? `(${formatTime(loopB)})` : ''}
          </button>
          <button
            type="button"
            className={`btn ${loopEnabled ? 'btn-active' : 'btn-ghost'}`}
            disabled={!hasValidLoop}
            onClick={() => setLoopEnabled((prev) => !prev)}
          >
            <Repeat size={16} /> {loopEnabled ? 'ON' : 'OFF'}
          </button>
          {(loopA !== null || loopB !== null) && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleClearLoop}
            >
              Effacer
            </button>
          )}
        </div>

        <div className="segmented">
          {SPEED_OPTIONS.map((rate) => (
            <button
              key={rate}
              type="button"
              className={`seg-btn ${playbackRate === rate ? 'active' : ''}`}
              disabled={!isReady}
              onClick={() => handleSpeedChange(rate)}
            >
              {rate === 1 ? '1.0x' : `${rate}x`}
            </button>
          ))}
        </div>
      </div>
      <SongBookmarks
        bookmarks={bookmarks}
        isReady={isReady}
        currentTime={currentTime}
        loopA={loopA}
        loopB={loopB}
        onJumpTo={handleJumpToBookmark}
        onAddBookmark={onAddBookmark}
        onDeleteBookmark={onDeleteBookmark}
      />
    </section>
  );
}