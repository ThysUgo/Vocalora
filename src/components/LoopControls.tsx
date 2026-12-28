import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Check, Plus, Repeat, X } from 'lucide-react';
import type { SongBookmark } from '../utils/storage';

export interface LoopUpdate {
  label?: string;
  start: number;
  end?: number;
}

interface LoopControlsProps {
  loops: SongBookmark[];
  selectedLoopId: string | null;
  onSelectLoop: (id: string | null) => void;
  loopEnabled: boolean;
  onToggleLoopEnabled: (enabled: boolean) => void;
  isReady: boolean;
  duration: number;
  getCurrentTime: () => number;
  onSeekTo: (time: number) => void;
  onAddLoop: (loop: Omit<SongBookmark, 'id'>) => string;
  onUpdateLoop: (id: string, updates: LoopUpdate) => void;
  onDeleteLoop: (id: string) => void;
}

const LONG_PRESS_MS = 450;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function parseTimecode(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;

  const minSecMatch = cleaned.match(/^(\d+)\s*m\s*(\d+(?:\.\d+)?)?\s*s?$/i);
  if (minSecMatch) {
    const mins = Number(minSecMatch[1]);
    const secs = minSecMatch[2] ? Number(minSecMatch[2]) : 0;
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs < 0) {
      return null;
    }
    return mins * 60 + secs;
  }

  if (cleaned.includes(':')) {
    const parts = cleaned.split(':').map((p) => p.trim());
    if (parts.length < 2 || parts.length > 3 || parts.some((p) => p === '')) {
      return null;
    }
    const nums = parts.map(Number);
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (nums.length === 2) {
      return nums[0] * 60 + nums[1];
    }
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }

  const seconds = Number(cleaned);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return seconds;
}

function getLoopNumber(loop: SongBookmark, index: number): number {
  const match = loop.label.trim().match(/^boucle\s+(\d+)$/i);
  return match ? Number(match[1]) : index + 1;
}

function getNextLoopNumber(loops: SongBookmark[]): number {
  let max = 0;
  for (let i = 0; i < loops.length; i++) {
    const num = getLoopNumber(loops[i], i);
    if (num > max) max = num;
  }
  return max + 1;
}

export function LoopControls({
  loops,
  selectedLoopId,
  onSelectLoop,
  loopEnabled,
  onToggleLoopEnabled,
  isReady,
  duration,
  getCurrentTime,
  onSeekTo,
  onAddLoop,
  onUpdateLoop,
  onDeleteLoop,
}: LoopControlsProps) {
  const [editingPoint, setEditingPoint] = useState<'A' | 'B' | null>(null);
  const [timeInput, setTimeInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const activeIndex =
    selectedLoopId !== null
      ? loops.findIndex((loop) => loop.id === selectedLoopId)
      : -1;
  const activeLoop = activeIndex >= 0 ? loops[activeIndex] : null;
  const activeNumber = activeLoop
    ? getLoopNumber(activeLoop, activeIndex)
    : getNextLoopNumber(loops);

  const loopA = activeLoop?.start ?? null;
  const loopB = activeLoop?.end ?? null;
  const hasValidLoop = loopA !== null && loopB !== null && loopB > loopA;

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => () => clearLongPress(), []);

  const closeEditor = () => {
    setEditingPoint(null);
    setTimeInput('');
    setInputError(null);
  };

  const clampTime = (seconds: number): number =>
    duration > 0
      ? Math.max(0, Math.min(duration, seconds))
      : Math.max(0, seconds);

  const applyPointTime = (
    point: 'A' | 'B',
    rawSeconds: number,
  ): string | null => {
    const t = Math.round(clampTime(rawSeconds) * 10) / 10;

    if (!activeLoop) {
      const label = `Boucle ${activeNumber}`;
      if (point === 'A') {
        const id = onAddLoop({ label, start: t });
        onSelectLoop(id);
        onToggleLoopEnabled(false);
        return null;
      }
      if (t > 0) {
        const id = onAddLoop({ label, start: 0, end: t });
        onSelectLoop(id);
        onToggleLoopEnabled(true);
      } else {
        const id = onAddLoop({ label, start: 0 });
        onSelectLoop(id);
        onToggleLoopEnabled(false);
      }
      return null;
    }

    if (point === 'A') {
      if (activeLoop.end !== undefined && t < activeLoop.end) {
        onUpdateLoop(activeLoop.id, { start: t, end: activeLoop.end });
      } else {
        onUpdateLoop(activeLoop.id, { start: t, end: undefined });
        onToggleLoopEnabled(false);
      }
      return null;
    }

    if (t === activeLoop.start) {
      return `Le point B${activeNumber} doit être différent de A${activeNumber} (${formatTime(activeLoop.start)}).`;
    }
    if (t < activeLoop.start) {
      onUpdateLoop(activeLoop.id, { start: t, end: activeLoop.start });
      onToggleLoopEnabled(true);
      return null;
    }
    onUpdateLoop(activeLoop.id, { start: activeLoop.start, end: t });
    onToggleLoopEnabled(true);
    return null;
  };

  const openTimecodeEditor = (point: 'A' | 'B') => {
    const initial =
      point === 'A'
        ? (loopA ?? getCurrentTime())
        : (loopB ?? getCurrentTime());
    setEditingPoint(point);
    setTimeInput(formatTime(initial));
    setInputError(null);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(15);
    }
  };

  const handlePointDown = (point: 'A' | 'B') => {
    if (!isReady) return;
    longPressTriggeredRef.current = false;
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      longPressTimerRef.current = null;
      openTimecodeEditor(point);
    }, LONG_PRESS_MS);
  };

  const handlePointClick = (point: 'A' | 'B') => {
    clearLongPress();
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (!isReady) return;
    closeEditor();
    applyPointTime(point, getCurrentTime());
  };

  const handleEditorSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!editingPoint) return;

    const parsed = parseTimecode(timeInput);
    if (parsed === null) {
      setInputError('Format attendu : m:ss (ex. 1:25) ou secondes (ex. 85).');
      return;
    }

    const err = applyPointTime(editingPoint, parsed);
    if (err) {
      setInputError(err);
      return;
    }
    closeEditor();
  };

  const handleSelectSavedLoop = (loop: SongBookmark) => {
    closeEditor();
    onSelectLoop(loop.id);
    onSeekTo(loop.start);
    onToggleLoopEnabled(loop.end !== undefined && loop.end > loop.start);
  };

  const handleNewLoopSlot = () => {
    closeEditor();
    onSelectLoop(null);
    onToggleLoopEnabled(false);
  };

  const handleDeleteSavedLoop = (loopId: string) => {
    closeEditor();
    if (selectedLoopId === loopId) {
      const remaining = loops.filter((l) => l.id !== loopId);
      onSelectLoop(remaining[0]?.id ?? null);
      onToggleLoopEnabled(false);
    }
    onDeleteLoop(loopId);
  };

  return (
    <div className="loops-bar">
      <div className="loop-chips-row">
        {loops.map((loop) => {
          const isSelected = activeLoop?.id === loop.id;
          return (
            <div
              key={loop.id}
              className={`loop-chip ${isSelected ? 'is-selected' : ''}`}
            >
              <button
                type="button"
                className="loop-chip-select"
                disabled={!isReady}
                onClick={() => handleSelectSavedLoop(loop)}
                title="Aller à cette boucle"
              >
                <span className="loop-chip-label">{loop.label}</span>
                <span className="loop-chip-time">
                  {formatTime(loop.start)}
                  {loop.end !== undefined ? ` → ${formatTime(loop.end)}` : ''}
                </span>
              </button>
              <button
                type="button"
                className="loop-chip-delete"
                onClick={() => handleDeleteSavedLoop(loop.id)}
                title={`Supprimer ${loop.label}`}
                aria-label={`Supprimer ${loop.label}`}
              >
                <X size={14} />
              </button>
            </div>
          );
        })}

        {!activeLoop && loops.length > 0 && (
          <span className="loop-chip is-selected is-draft">
            <span className="loop-chip-draft-text">
              Boucle {activeNumber} (nouvelle)
            </span>
          </span>
        )}

        <button
          type="button"
          className="btn btn-ghost loop-add-btn"
          disabled={!isReady || !activeLoop}
          onClick={handleNewLoopSlot}
          title="Créer une nouvelle boucle sauvegardée"
        >
          <Plus size={15} /> Boucle
        </button>
      </div>

      <div className="loop-controls-row">
        <div className="btn-row">
          <button
            type="button"
            className="btn loop-point-btn"
            disabled={!isReady}
            onPointerDown={() => handlePointDown('A')}
            onPointerUp={clearLongPress}
            onPointerLeave={clearLongPress}
            onPointerCancel={clearLongPress}
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => handlePointClick('A')}
            title={`Clic : poser A${activeNumber} ici • Maintenir : saisir le timecode`}
          >
            A{activeNumber} {loopA !== null ? `(${formatTime(loopA)})` : ''}
          </button>

          <button
            type="button"
            className="btn loop-point-btn"
            disabled={!isReady}
            onPointerDown={() => handlePointDown('B')}
            onPointerUp={clearLongPress}
            onPointerLeave={clearLongPress}
            onPointerCancel={clearLongPress}
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => handlePointClick('B')}
            title={`Clic : poser B${activeNumber} ici • Maintenir : saisir le timecode`}
          >
            B{activeNumber} {loopB !== null ? `(${formatTime(loopB)})` : ''}
          </button>

          <button
            type="button"
            className={`btn ${loopEnabled && hasValidLoop ? 'btn-active' : 'btn-ghost'}`}
            disabled={!hasValidLoop}
            onClick={() => onToggleLoopEnabled(!loopEnabled)}
          >
            <Repeat size={16} /> {loopEnabled && hasValidLoop ? 'ON' : 'OFF'}
          </button>
        </div>

        <span className="muted loop-hint">
          Maintenir A{activeNumber} ou B{activeNumber} pour saisir un timecode
        </span>
      </div>

      {editingPoint && (
        <form className="loop-editor-form" onSubmit={handleEditorSubmit}>
          <label className="loop-editor-label" htmlFor="loop-timecode-input">
            Timecode {editingPoint}
            {activeNumber} :
          </label>
          <input
            id="loop-timecode-input"
            type="text"
            className="loop-editor-input"
            value={timeInput}
            onChange={(e) => {
              setTimeInput(e.target.value);
              setInputError(null);
            }}
            placeholder="ex. 1:25 ou 85"
            autoFocus
          />
          <button type="submit" className="btn btn-primary loop-editor-btn">
            <Check size={16} /> OK
          </button>
          <button
            type="button"
            className="btn btn-ghost loop-editor-btn"
            onClick={closeEditor}
            aria-label="Annuler la saisie"
          >
            <X size={16} />
          </button>
          {inputError && <p className="yt-error loop-editor-error">{inputError}</p>}
        </form>
      )}
    </div>
  );
}