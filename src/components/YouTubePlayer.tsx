import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Pause, Play, Repeat, SkipBack, X } from 'lucide-react';
import { SongBookmarks } from './SongBookmarks.tsx';
import type { SongBookmark } from '../utils/storage';

interface YouTubePlayerProps {
  videoId: string;
  onRemove?: () => void;
  bookmarks: SongBookmark[];
  onAddBookmark: (bookmark: Omit<SongBookmark, 'id'>) => void;
  onDeleteBookmark: (id: string) => void;
  onTimeUpdate?: (time: number, isPlaying: boolean) => void;
  seekRequest?: { time: number; id: number } | null;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setPlaybackRate: (rate: number) => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, number | string>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayerInstance;
}

interface YTWindow {
  YT?: YTNamespace;
  onYouTubeIframeAPIReady?: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25];

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeApi(): Promise<YTNamespace> {
  const win = window as unknown as YTWindow;
  if (win.YT?.Player) {
    return Promise.resolve(win.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const previousReady = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      if (win.YT) resolve(win.YT);
    };

    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;

  try {
    const normalized = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const url = new URL(normalized);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = url.pathname.slice(1).split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com'
    ) {
      const v = url.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;

      const parts = url.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') &&
        /^[A-Za-z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }

  return null;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
function getYouTubeErrorMessage(code: number): string {
  if (code === 101 || code === 150 || code === 153) {
    return "YouTube bloque la lecture intégrée de ce clip officiel. Essayez une version karaoké/instrumentale ou importez un MP3.";
  }
  if (code === 100) {
    return "Vidéo introuvable ou privée sur YouTube.";
  }
  return `Lecture YouTube interrompue (code ${code}). Essayez une autre vidéo ou un fichier MP3.`;
}

export function YouTubePlayer({
  videoId,
  onRemove,
  bookmarks,
  onAddBookmark,
  onDeleteBookmark,
  onTimeUpdate,
  seekRequest,
}: YouTubePlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [isCompact, setIsCompact] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);

  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  const loopEnabledRef = useRef(false);
  const lastSeekIdRef = useRef(0);

  useEffect(() => {
    loopARef.current = loopA;
    loopBRef.current = loopB;
    loopEnabledRef.current = loopEnabled;
  }, [loopA, loopB, loopEnabled]);
  useEffect(() => {
    onTimeUpdate?.(currentTime, isPlaying);
  }, [currentTime, isPlaying, onTimeUpdate]);

  useEffect(() => {
    if (
      !seekRequest ||
      seekRequest.id === lastSeekIdRef.current ||
      !isReady ||
      !playerRef.current
    ) {
      return;
    }
    lastSeekIdRef.current = seekRequest.id;
    const maxTime = duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
    const target = Math.max(0, Math.min(maxTime, seekRequest.time));
    playerRef.current.seekTo(target, true);
    setCurrentTime(target);
  }, [seekRequest, isReady, duration]);

  useEffect(() => {
    let cancelled = false;
    setIsReady(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPlaybackRate(1);
    setLoopA(null);
    setLoopB(null);
    setLoopEnabled(false);
    setYtError(null);

    loadYouTubeApi().then((YT) => {
      if (cancelled || !containerRef.current) return;

      const hostEl = document.createElement('div');
      containerRef.current.innerHTML = '';
      containerRef.current.appendChild(hostEl);

      playerRef.current = new YT.Player(hostEl, {
        videoId,
        width: '100%',
        height: 200,
        playerVars: {
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (event) => {
            if (cancelled) return;
            setDuration(event.target.getDuration() || 0);
            setIsReady(true);
          },
          onStateChange: (event) => {
            if (cancelled) return;
            if (event.data === 1) {
              setIsPlaying(true);
              setYtError(null);
              const dur = event.target.getDuration();
              if (dur > 0) setDuration(dur);
            } else if (event.data === 2) {
              setIsPlaying(false);
            } else if (event.data === 0) {
              const a = loopARef.current;
              const b = loopBRef.current;
              if (loopEnabledRef.current && a !== null && b !== null && b > a) {
                event.target.seekTo(a, true);
                event.target.playVideo();
              } else {
                setIsPlaying(false);
              }
            }
          },
          onError: (event) => {
            if (cancelled) return;
            setIsPlaying(false);
            setYtError(getYouTubeErrorMessage(event.data));
          },
        },
      });
    });

    return () => {
      cancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [videoId]);

  useEffect(() => {
    if (!isReady) return;
    const id = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;

      const time = player.getCurrentTime();
      if (Number.isFinite(time)) {
        setCurrentTime(time);
        const a = loopARef.current;
        const b = loopBRef.current;
        if (
          player.getPlayerState() === 1 &&
          loopEnabledRef.current &&
          a !== null &&
          b !== null &&
          b > a &&
          time >= b
        ) {
          player.seekTo(a, true);
        }
      }

      const dur = player.getDuration();
      if (dur > 0) {
        setDuration((prev) => (dur !== prev ? dur : prev));
      }
    }, 200);

    return () => window.clearInterval(id);
  }, [isReady]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT') {
        return;
      }
      if (e.code === 'Space' && isReady && playerRef.current) {
        e.preventDefault();
        if (playerRef.current.getPlayerState() === 1) {
          playerRef.current.pauseVideo();
        } else {
          playerRef.current.playVideo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReady]);

  const handlePlayPause = () => {
    const player = playerRef.current;
    if (!player || !isReady) return;
    if (isPlaying) {
      player.pauseVideo();
    } else {
      player.playVideo();
    }
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    playerRef.current?.setPlaybackRate(rate);
  };

  const handleSetA = () => {
    const t = playerRef.current?.getCurrentTime() ?? 0;
    setLoopA(t);
    if (loopB !== null && t >= loopB) {
      setLoopB(null);
      setLoopEnabled(false);
    }
  };

  const handleSetB = () => {
    const t = playerRef.current?.getCurrentTime() ?? 0;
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
    const player = playerRef.current;
    if (!player || !isReady) return;
    const target = loopEnabled && loopA !== null ? loopA : 0;
    player.seekTo(target, true);
    setCurrentTime(target);
  };

  const handleJump = (deltaSeconds: number) => {
    const player = playerRef.current;
    if (!player || !isReady) return;
    const maxTime = duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
    const next = Math.max(0, Math.min(maxTime, player.getCurrentTime() + deltaSeconds));
    player.seekTo(next, true);
    setCurrentTime(next);
  };
  const handleJumpToBookmark = (bookmark: SongBookmark) => {
    const player = playerRef.current;
    if (!player || !isReady) return;

    if (bookmark.end !== undefined && bookmark.end > bookmark.start) {
      setLoopA(bookmark.start);
      setLoopB(bookmark.end);
      setLoopEnabled(true);
    } else {
      setLoopEnabled(false);
    }

    player.seekTo(bookmark.start, true);
    setCurrentTime(bookmark.start);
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
        <span className="pbo-title">PBO YouTube</span>
        <span className="pbo-time">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setIsCompact((prev) => !prev)}
          title={isCompact ? 'Afficher la vidéo' : 'Mode compact'}
        >
          {isCompact ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
        {onRemove && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onRemove}
            title="Retirer le lien YouTube"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div className={`yt-frame-wrap ${isCompact ? 'is-collapsed' : ''}`}>
        <div ref={containerRef} />
      </div>
      {ytError && <p className="yt-error">{ytError}</p>}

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
            onClick={handlePlayPause}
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