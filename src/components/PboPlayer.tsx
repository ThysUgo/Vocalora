import { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { Pause, Play, Repeat, SkipBack, X } from 'lucide-react';

interface PboPlayerProps {
  audioFile: File;
  onRemove?: () => void;
}

const SPEED_OPTIONS = [0.6, 0.75, 0.85, 1, 1.15];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function PboPlayer({ audioFile, onRemove }: PboPlayerProps) {
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);

  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  const loopEnabledRef = useRef(false);

  useEffect(() => {
    loopARef.current = loopA;
    loopBRef.current = loopB;
    loopEnabledRef.current = loopEnabled;
  }, [loopA, loopB, loopEnabled]);

  useEffect(() => {
    if (!waveformRef.current) return;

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

    ws.on('ready', (trackDuration) => {
      setDuration(trackDuration);
      setCurrentTime(0);
      setIsReady(true);
      ws.setPlaybackRate(1, true);
    });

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

    ws.load(url);

    return () => {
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
    <section className="pbo-dock">
      <div className="pbo-header">
        <span className="pbo-title">{audioFile.name}</span>
        <span className="pbo-time">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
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

      <div className="waveform-wrap">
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
    </section>
  );
}