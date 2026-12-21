import { useState, type FormEvent } from 'react';
import { Bookmark, Plus, Repeat, X } from 'lucide-react';
import type { SongBookmark } from '../utils/storage';

interface SongBookmarksProps {
  bookmarks: SongBookmark[];
  isReady: boolean;
  currentTime: number;
  loopA: number | null;
  loopB: number | null;
  onJumpTo: (bookmark: SongBookmark) => void;
  onAddBookmark: (bookmark: Omit<SongBookmark, 'id'>) => void;
  onDeleteBookmark: (id: string) => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function SongBookmarks({
  bookmarks,
  isReady,
  currentTime,
  loopA,
  loopB,
  onJumpTo,
  onAddBookmark,
  onDeleteBookmark,
}: SongBookmarksProps) {
  const [label, setLabel] = useState('');

  const hasValidLoop = loopA !== null && loopB !== null && loopB > loopA;
  const sorted = [...bookmarks].sort((a, b) => a.start - b.start);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!isReady) return;

    const cleanLabel = label.trim() || `Repère ${bookmarks.length + 1}`;
    if (hasValidLoop && loopA !== null && loopB !== null) {
      onAddBookmark({ label: cleanLabel, start: loopA, end: loopB });
    } else {
      onAddBookmark({ label: cleanLabel, start: currentTime });
    }
    setLabel('');
  };

  return (
    <div className="bookmarks-bar">
      <form className="bookmarks-form" onSubmit={handleSubmit}>
        <span className="bookmarks-heading muted">
          <Bookmark size={14} /> Repères
        </span>
        <input
          type="text"
          className="bookmark-input"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Ex. Couplet 1, Refrain, Pont…"
          disabled={!isReady}
        />
        <button
          type="submit"
          className="btn btn-ghost bookmark-add-btn"
          disabled={!isReady}
          title={
            hasValidLoop
              ? 'Enregistrer la boucle A–B actuelle'
              : 'Enregistrer la position actuelle'
          }
        >
          <Plus size={15} />
          {hasValidLoop ? 'Section A–B' : 'Repère'}
        </button>
      </form>

      {sorted.length > 0 && (
        <div className="bookmark-list">
          {sorted.map((bm) => {
            const isSection = bm.end !== undefined && bm.end > bm.start;
            return (
              <div key={bm.id} className="bookmark-chip">
                <button
                  type="button"
                  className="bookmark-jump"
                  disabled={!isReady}
                  onClick={() => onJumpTo(bm)}
                  title={
                    isSection
                      ? 'Charger cette boucle A–B'
                      : 'Aller à ce repère'
                  }
                >
                  {isSection && <Repeat size={12} />}
                  <span className="bookmark-label">{bm.label}</span>
                  <span className="bookmark-time">
                    {formatTime(bm.start)}
                    {isSection && bm.end !== undefined
                      ? `–${formatTime(bm.end)}`
                      : ''}
                  </span>
                </button>
                <button
                  type="button"
                  className="bookmark-delete"
                  onClick={() => onDeleteBookmark(bm.id)}
                  title="Supprimer ce repère"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}