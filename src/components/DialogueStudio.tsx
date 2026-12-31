import {
  type CSSProperties,
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Tag,
  Trash2,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useTTS } from '../hooks/useTTS';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  isMineByRole,
  isMineLine,
  joinSingers,
  splitSingers,
} from '../utils/roles';
import { ANNOTATION_SYMBOLS, SYMBOL_BY_ID } from '../utils/annotationSymbols';
import {
  buildSingerCardStyle,
  buildSingerColorMap,
  getSingerColor,
} from '../utils/singerColors';
import { getCueText, maskLine } from '../utils/textMasker';
import {
  SYMBOL_IDS,
  type LineAnnotations,
  type MaskLevel,
  type ScriptLine,
  type SymbolId,
} from '../types/script';
import type { PitchGuide, SavedRecording, SongBookmark } from '../utils/storage';
import { PboPlayer } from './PboPlayer';
import { PitchMonitor } from './PitchMonitor';
import { SelfRecorder } from './SelfRecorder';
import { YouTubePlayer } from './YouTubePlayer';

interface DialogueStudioProps {
  lines: ScriptLine[];
  userRoles: string[];
  audioFile: File | null;
  onRemoveAudio: () => void;
  youtubeVideoId: string | null;
  onRemoveYoutube: () => void;
  bookmarks: SongBookmark[];
  onAddBookmark: (bookmark: Omit<SongBookmark, 'id'>) => string;
  onUpdateBookmark: (
    id: string,
    updates: { label?: string; start: number; end?: number },
  ) => void;
  onDeleteBookmark: (id: string) => void;
  pitchGuides: PitchGuide[];
  onAddPitchGuide: (guide: PitchGuide) => void;
  onDeletePitchGuide: (id: string) => void;
  youtubeUrl: string;
  recordings: SavedRecording[];
  onAddRecording: (
    recording: SavedRecording,
    blob: Blob,
  ) => void | boolean | Promise<void | boolean>;
  onDeleteRecording: (recordingId: string) => void;
  onToggleDifficult: (lineId: number) => void;
  onSetLineMine: (lineId: number, mine: boolean | undefined) => void;
  onAssignSingers: (updates: { lineId: number; character: string }[]) => void;
  onToggleRole: (character: string) => void;
  onSetLineAnnotations: (
    lineId: number,
    annotations: LineAnnotations | undefined,
  ) => void;
  onSetLineTime: (lineId: number, startTime: number | undefined) => void;
  onClearLineTimes: () => void;
  onBack: () => void;
}

const MASK_OPTIONS: { value: MaskLevel; label: string }[] = [
  { value: 'none', label: 'Complet' },
  { value: 'half', label: '50 %' },
  { value: 'initials', label: 'Initiales' },
  { value: 'full', label: 'Masqué' },
];
const TTS_SPEED_OPTIONS = [0.8, 0.9, 1, 1.1, 1.2];
const UPCOMING_LEAD_SECONDS = 3;

function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function computeNextLineCharacters(
  targetLines: ScriptLine[],
  singer: string,
  mode: 'replace' | 'multi',
): { lineId: number; character: string }[] {
  if (mode === 'replace') {
    return targetLines.map((line) => ({ lineId: line.id, character: singer }));
  }

  const allHaveAndRemovable = targetLines.every((line) => {
    const current = splitSingers(line.character);
    return current.includes(singer) && current.length > 1;
  });

  return targetLines.map((line) => {
    const current = splitSingers(line.character);
    const next = allHaveAndRemovable
      ? current.filter((s) => s !== singer)
      : current.includes(singer)
        ? current
        : [...current, singer];
    return { lineId: line.id, character: joinSingers(next) };
  });
}

export function DialogueStudio({
  lines,
  userRoles,
  audioFile,
  onRemoveAudio,
  youtubeVideoId,
  onRemoveYoutube,
  bookmarks,
  onAddBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  pitchGuides,
  onAddPitchGuide,
  onDeletePitchGuide,
  youtubeUrl,
  recordings,
  onAddRecording,
  onDeleteRecording,
  onToggleDifficult,
  onSetLineMine,
  onAssignSingers,
  onToggleRole,
  onSetLineAnnotations,
  onSetLineTime,
  onClearLineTimes,
  onBack,
}: DialogueStudioProps) {
  const [maskLevel, setMaskLevel] = useState<MaskLevel>(() =>
    audioFile !== null || youtubeVideoId !== null ? 'none' : 'half',
  );
  const [cueMode, setCueMode] = useState(false);
  const [difficultOnly, setDifficultOnly] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const {
    isSupported: ttsSupported,
    isSpeaking,
    voices,
    speak,
    stop,
  } = useTTS();
  const [showTtsSettings, setShowTtsSettings] = useState(false);
  const [ttsRate, setTtsRate] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('singora-tts-rate'));
      return saved >= 0.8 && saved <= 1.2 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [charVoices, setCharVoices] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('singora-tts-voices');
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });

  const handleTtsRateChange = (rate: number) => {
    setTtsRate(rate);
    try {
      localStorage.setItem('singora-tts-rate', String(rate));
    } catch {
      // ignore storage errors
    }
  };

  const handleCharVoiceChange = (character: string, voiceURI: string) => {
    setCharVoices((prev) => {
      const next = { ...prev };
      if (voiceURI) {
        next[character] = voiceURI;
      } else {
        delete next[character];
      }
      try {
        localStorage.setItem('singora-tts-voices', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [fontScale, setFontScale] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('singora-font-scale'));
      return saved >= 0.8 && saved <= 1.8 ? saved : 1;
    } catch {
      return 1;
    }
  });

  const changeFontScale = (delta: number) => {
    setFontScale((prev) => {
      const next =
        Math.round(Math.min(1.8, Math.max(0.8, prev + delta)) * 100) / 100;
      try {
        localStorage.setItem('singora-font-scale', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [keepAwake, setKeepAwake] = useState(true);
  // Menu des options : replié par défaut sur téléphone (toujours visible sur grand écran)
  const [menuOpen, setMenuOpen] = useState(false);
  // Mode « Annoter » : on touche des mots puis on choisit un symbole à poser dessous
  const [annotateMode, setAnnotateMode] = useState(false);
  const [selection, setSelection] = useState<{
    lineId: number;
    words: number[];
  } | null>(null);
  // Mode « Chanteurs » : attribution visuelle 1 ou plusieurs chanteurs par ligne
  const [singerMode, setSingerMode] = useState(false);
  const [knownSingers, setKnownSingers] = useState<string[]>(() =>
    Array.from(new Set(lines.flatMap((l) => splitSingers(l.character)))),
  );
  const [brushSinger, setBrushSinger] = useState('');
  const [newSingerName, setNewSingerName] = useState('');
  const [paintMode, setPaintMode] = useState<'replace' | 'multi'>('replace');
  const [rangeMode, setRangeMode] = useState(false);
  const [rangeStartIndex, setRangeStartIndex] = useState<number | null>(null);

  const { isSupported: wakeLockSupported, isActive: wakeLockActive } =
    useWakeLock(keepAwake);
  const [audioTime, setAudioTime] = useState(0);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [syncMode, setSyncMode] = useState(false);
  const [karaokeFollow, setKaraokeFollow] = useState(true);
  const [showRecorder, setShowRecorder] = useState(false);
  const [showPitch, setShowPitch] = useState(false);
  const [isPitchCompact, setIsPitchCompact] = useState(false);
  const toolbarRef = useRef<HTMLElement | null>(null);
  const pitchWrapRef = useRef<HTMLDivElement | null>(null);
  const [toolbarHeight, setToolbarHeight] = useState(64);
  const [pitchHeight, setPitchHeight] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{
    time: number;
    id: number;
  } | null>(null);
  const seekIdRef = useRef(0);
  const [playbackRequest, setPlaybackRequest] = useState<{
    action: 'play' | 'pause';
    id: number;
  } | null>(null);
  const playbackIdRef = useRef(0);

  const handleAudioTimeUpdate = useCallback((time: number, playing: boolean) => {
    setAudioTime(time);
    setAudioPlaying(playing);
  }, []);

  const handleSeekAudio = (time: number) => {
    seekIdRef.current += 1;
    setSeekRequest({ time, id: seekIdRef.current });
  };

  const visibleLines = difficultOnly ? lines.filter((l) => l.isDifficult) : lines;
  const safeIndex = Math.min(activeIndex, Math.max(0, visibleLines.length - 1));
  const difficultCount = lines.filter((l) => l.isDifficult).length;
  const currentLine = visibleLines[safeIndex];
  const isCurrentUser = currentLine
    ? isMineLine(currentLine, userRoles)
    : false;
  const hasMusic = audioFile !== null || youtubeVideoId !== null;
  const syncedCount = lines.filter((l) => l.startTime !== undefined).length;

  const allSingers = Array.from(
    new Set([
      ...knownSingers,
      ...lines.flatMap((l) => splitSingers(l.character)),
    ]),
  );
  const activeBrush =
    brushSinger && allSingers.includes(brushSinger)
      ? brushSinger
      : (allSingers[0] ?? 'CHANT');
  const singerColorMap = buildSingerColorMap(allSingers);

  const handleStampLine = useCallback(
    (lineId: number, index: number) => {
      const stamped = Math.round(audioTime * 10) / 10;
      onSetLineTime(lineId, stamped);
      setActiveIndex(
        Math.min(index + 1, Math.max(0, visibleLines.length - 1)),
      );
    },
    [audioTime, onSetLineTime, visibleLines.length],
  );

  const handleStampCurrentLine = useCallback(() => {
    if (!currentLine) return;
    handleStampLine(currentLine.id, safeIndex);
  }, [currentLine, safeIndex, handleStampLine]);

  let upcomingCue: {
    lineId: number;
    remaining: number;
    progress: number;
  } | null = null;

  if (hasMusic && karaokeFollow && !syncMode && audioPlaying) {
    let nextLine: ScriptLine | null = null;
    let nextTime = Number.POSITIVE_INFINITY;
    for (const line of visibleLines) {
      const t = line.startTime;
      if (t !== undefined && t > audioTime + 0.1 && t < nextTime) {
        nextTime = t;
        nextLine = line;
      }
    }
    if (nextLine) {
      const remaining = nextTime - audioTime;
      if (remaining <= UPCOMING_LEAD_SECONDS) {
        upcomingCue = {
          lineId: nextLine.id,
          remaining,
          progress: Math.min(
            1,
            Math.max(0, 1 - remaining / UPCOMING_LEAD_SECONDS),
          ),
        };
      }
    }
  }
  let activeSweepProgress: number | null = null;
  if (
    hasMusic &&
    !syncMode &&
    !singerMode &&
    !annotateMode &&
    currentLine?.startTime !== undefined
  ) {
    let nextSyncTime: number | null = null;
    for (let i = safeIndex + 1; i < visibleLines.length; i++) {
      const t = visibleLines[i].startTime;
      if (t !== undefined && t > currentLine.startTime) {
        nextSyncTime = t;
        break;
      }
    }
    const duration =
      nextSyncTime !== null
        ? Math.max(0.5, nextSyncTime - currentLine.startTime)
        : 4;
    activeSweepProgress = Math.max(
      0,
      Math.min(1, (audioTime - currentLine.startTime) / duration),
    );
  }
  const currentVoiceURI = currentLine
    ? charVoices[currentLine.character]
    : undefined;

  const partnerCharacters = Array.from(
    new Set(
      lines
        .filter((l) => !isMineLine(l, userRoles))
        .map((l) => l.character),
    ),
  );

  // Bouton « Moi » : on ne garde un réglage propre à la bulle que s'il diffère du rôle
  const handleToggleMine = (line: ScriptLine) => {
    const nextMine = !isMineLine(line, userRoles);
    const roleDefault = isMineByRole(line, userRoles);
    onSetLineMine(line.id, nextMine === roleDefault ? undefined : nextMine);
  };

  const toggleAnnotateMode = () => {
    setAnnotateMode((prev) => !prev);
    setSingerMode(false);
    setRangeStartIndex(null);
    setSelection(null);
    setMenuOpen(false);
  };

  const toggleSingerMode = () => {
    setSingerMode((prev) => {
      const next = !prev;
      if (next && !brushSinger && allSingers.length > 0) {
        setBrushSinger(allSingers[0]);
      }
      return next;
    });
    setAnnotateMode(false);
    setSelection(null);
    setRangeStartIndex(null);
    setMenuOpen(false);
  };

  const handleAddSinger = (rawName: string) => {
    const clean = rawName
      .replace(/\+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
    if (!clean) return;
    if (!allSingers.includes(clean)) {
      setKnownSingers((prev) => [...prev, clean]);
    }
    setBrushSinger(clean);
    setRangeStartIndex(null);
    setNewSingerName('');
  };

  const handlePaintLine = (line: ScriptLine, index: number) => {
    if (!rangeMode) {
      onAssignSingers(computeNextLineCharacters([line], activeBrush, paintMode));
      setActiveIndex(index);
      return;
    }

    if (rangeStartIndex === null) {
      setRangeStartIndex(index);
      setActiveIndex(index);
      return;
    }

    const from = Math.min(rangeStartIndex, index);
    const to = Math.max(rangeStartIndex, index);
    const slice = visibleLines.slice(from, to + 1);
    onAssignSingers(computeNextLineCharacters(slice, activeBrush, paintMode));
    setRangeStartIndex(null);
    setActiveIndex(index);
  };

  const handleSelectWord = (lineId: number, lineIndex: number, word: number) => {
    setActiveIndex(lineIndex);
    setSelection((prev) => {
      if (!prev || prev.lineId !== lineId) return { lineId, words: [word] };
      const words = prev.words.includes(word)
        ? prev.words.filter((w) => w !== word)
        : [...prev.words, word];
      return words.length > 0 ? { lineId, words } : null;
    });
  };

  const selectedLine = selection
    ? lines.find((l) => l.id === selection.lineId)
    : undefined;

  const handleApplySymbol = (symbolId: SymbolId) => {
    if (!selection || !selectedLine) return;
    const next: LineAnnotations = { ...(selectedLine.annotations ?? {}) };
    const allHave = selection.words.every((w) =>
      next[String(w)]?.includes(symbolId),
    );
    for (const w of selection.words) {
      const set = new Set(next[String(w)] ?? []);
      if (allHave) set.delete(symbolId);
      else set.add(symbolId);
      const ordered = SYMBOL_IDS.filter((id) => set.has(id));
      if (ordered.length > 0) next[String(w)] = ordered;
      else delete next[String(w)];
    }
    onSetLineAnnotations(
      selectedLine.id,
      Object.keys(next).length > 0 ? next : undefined,
    );
  };

  const handleClearSymbols = () => {
    if (!selection || !selectedLine?.annotations) return;
    const next: LineAnnotations = { ...selectedLine.annotations };
    for (const w of selection.words) delete next[String(w)];
    onSetLineAnnotations(
      selectedLine.id,
      Object.keys(next).length > 0 ? next : undefined,
    );
  };

  const renderSymbols = (line: ScriptLine, wordIndex: number) => {
    const ids = line.annotations?.[String(wordIndex)];
    if (!ids || ids.length === 0) return null;
    return (
      <span className="word-symbols">
        {ids.map((id) => {
          const symbol = SYMBOL_BY_ID[id];
          const Icon = symbol.icon;
          return (
            <Icon
              key={id}
              size={18}
              strokeWidth={2.75}
              color={symbol.color}
              aria-label={symbol.label}
            />
          );
        })}
      </span>
    );
  };

  let replayTargetLine: ScriptLine | undefined;
  if (currentLine && !isCurrentUser) {
    replayTargetLine = currentLine;
  } else {
    for (let i = safeIndex - 1; i >= 0; i--) {
      if (!isMineLine(visibleLines[i], userRoles)) {
        replayTargetLine = visibleLines[i];
        break;
      }
    }
  }

  const handleReplayLine = (line: ScriptLine) => {
    const spokenText = cueMode
      ? getCueText(line.text).replace(/^…\s*/, '')
      : line.text;
    speak(spokenText, line.character, undefined, {
      rate: ttsRate,
      voiceURI: charVoices[line.character],
    });
  };
  const isPlaybackActive = (hasMusic && audioPlaying) || isSpeaking;
  const canTogglePlayback =
    isPlaybackActive ||
    hasMusic ||
    (ttsSupported && replayTargetLine !== undefined);

  const handleTogglePlayback = () => {
    if (isPlaybackActive) {
      stop();
      if (hasMusic) {
        playbackIdRef.current += 1;
        setPlaybackRequest({ action: 'pause', id: playbackIdRef.current });
      }
      return;
    }

    if (hasMusic) {
      playbackIdRef.current += 1;
      setPlaybackRequest({ action: 'play', id: playbackIdRef.current });
    } else if (ttsSupported && replayTargetLine) {
      handleReplayLine(replayTargetLine);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT'
      ) {
        return;
      }

      if (syncMode && hasMusic && e.key === 'Enter') {
        e.preventDefault();
        handleStampCurrentLine();
        return;
      }

      const isNextKey =
        e.key === 'ArrowDown' ||
        e.key === 'ArrowRight' ||
        (!hasMusic && e.code === 'Space');

      if (isNextKey) {
        e.preventDefault();
        setActiveIndex((prev) =>
          Math.min(prev + 1, Math.max(0, visibleLines.length - 1)),
        );
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveIndex((prev) => Math.max(prev - 1, 0));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visibleLines.length, hasMusic, syncMode, handleStampCurrentLine]);

  if (hasMusic && karaokeFollow && !syncMode && audioPlaying) {
    let matchedIndex = -1;
    let bestTime = -1;
    for (let i = 0; i < visibleLines.length; i++) {
      const t = visibleLines[i].startTime;
      if (t !== undefined && t <= audioTime + 0.1 && t >= bestTime) {
        bestTime = t;
        matchedIndex = i;
      }
    }
    if (matchedIndex !== -1 && matchedIndex !== safeIndex) {
      setActiveIndex(matchedIndex);
    }
  }

  useEffect(() => {
    const updateHeights = () => {
      if (toolbarRef.current) {
        setToolbarHeight(
          Math.ceil(toolbarRef.current.getBoundingClientRect().height),
        );
      }
      if (showPitch && isPitchCompact && pitchWrapRef.current) {
        setPitchHeight(
          Math.ceil(pitchWrapRef.current.getBoundingClientRect().height),
        );
      } else {
        setPitchHeight(0);
      }
    };

    updateHeights();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeights);
    if (toolbarRef.current) observer.observe(toolbarRef.current);
    if (pitchWrapRef.current) observer.observe(pitchWrapRef.current);
    return () => observer.disconnect();
  }, [showPitch, isPitchCompact]);

  const currentLineId = currentLine?.id;
  const isAutoFollowPlaying =
    audioPlaying && hasMusic && karaokeFollow && !syncMode;

  const currentLineIdRef = useRef<number | undefined>(currentLineId);
  const toolbarHeightRef = useRef(toolbarHeight);
  const pitchHeightRef = useRef(pitchHeight);
  const isPitchCompactActiveRef = useRef(showPitch && isPitchCompact);
  const isTouchingRef = useRef(false);
  const isMouseDownRef = useRef(false);
  const lastUserActivityRef = useRef(0);
  const lastAutoScrollAtRef = useRef(0);
  const lastAutoScrolledLineIdRef = useRef<number | undefined>(undefined);
  const userScrolledAwayRef = useRef(false);
  const ignoreScrollUntilRef = useRef(0);
  const prevManualLineIdRef = useRef<number | undefined>(currentLineId);

  useEffect(() => {
    currentLineIdRef.current = currentLineId;
    toolbarHeightRef.current = toolbarHeight;
    pitchHeightRef.current = pitchHeight;
    isPitchCompactActiveRef.current = showPitch && isPitchCompact;
  }, [currentLineId, toolbarHeight, pitchHeight, showPitch, isPitchCompact]);

  const scrollToLineId = useCallback((lineId: number, force: boolean) => {
    const el = document.getElementById(`line-${lineId}`);
    if (!el) return;

    const stickyPitch = isPitchCompactActiveRef.current;
    const topBound =
      toolbarHeightRef.current + (stickyPitch ? pitchHeightRef.current : 0) + 8;
    const bottomBound = window.innerHeight - 82;
    const availH = Math.max(120, bottomBound - topBound);
    const rect = el.getBoundingClientRect();

    // Lecture libre : centre la bulle active au milieu de l'écran visible.
    // Avec guide vocal réduit : place la bulle juste sous le guide (guide + actuel + suivant visibles).
    const desiredTopInViewport = stickyPitch
      ? topBound + Math.min(18, Math.max(6, Math.round(availH * 0.04)))
      : topBound + Math.max(12, Math.round((availH - rect.height) / 2));

    const delta = rect.top - desiredTopInViewport;
    const maxScrollY = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );
    const targetScrollY = Math.max(
      0,
      Math.min(maxScrollY, window.scrollY + delta),
    );

    if (!force && Math.abs(targetScrollY - window.scrollY) <= 24) {
      userScrolledAwayRef.current = false;
      return;
    }

    const now = Date.now();
    ignoreScrollUntilRef.current = now + 750;
    lastAutoScrollAtRef.current = now;
    userScrolledAwayRef.current = false;
    window.scrollTo({ top: targetScrollY, behavior: 'smooth' });
  }, []);

  // Détecte tout toucher, maintien ou défilement manuel sur l'écran
  useEffect(() => {
    const markActivity = () => {
      lastUserActivityRef.current = Date.now();
    };
    const onTouchStart = () => {
      isTouchingRef.current = true;
      markActivity();
    };
    const onTouchMove = () => {
      isTouchingRef.current = true;
      markActivity();
    };
    const onTouchEnd = (e: TouchEvent) => {
      isTouchingRef.current = e.touches.length > 0;
      markActivity();
    };
    const onMouseDown = () => {
      isMouseDownRef.current = true;
      markActivity();
    };
    const onMouseUp = () => {
      isMouseDownRef.current = false;
      markActivity();
    };
    const onWheel = () => {
      userScrolledAwayRef.current = true;
      markActivity();
    };
    const onScroll = () => {
      if (Date.now() <= ignoreScrollUntilRef.current) return;
      userScrolledAwayRef.current = true;
      markActivity();
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('mousedown', onMouseDown, { passive: true });
    window.addEventListener('mouseup', onMouseUp, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Hors lecture auto : recentre uniquement quand on change volontairement de ligne
  useEffect(() => {
    if (currentLineId === prevManualLineIdRef.current) return;
    prevManualLineIdRef.current = currentLineId;
    if (isAutoFollowPlaying || currentLineId === undefined) return;
    scrollToLineId(currentLineId, true);
  }, [currentLineId, isAutoFollowPlaying, scrollToLineId]);

  // Pendant la musique : suit la bulle active et revient 1,5 s après avoir relâché l'écran
  useEffect(() => {
    if (!isAutoFollowPlaying) return;
    lastAutoScrolledLineIdRef.current = undefined;
    const USER_IDLE_MS = 1500;
    const MIN_SCROLL_GAP_MS = 900;

    const timer = window.setInterval(() => {
      const targetId = currentLineIdRef.current;
      if (targetId === undefined) return;
      if (isTouchingRef.current || isMouseDownRef.current) return;

      const needsUpdate =
        lastAutoScrolledLineIdRef.current !== targetId ||
        userScrolledAwayRef.current;
      if (!needsUpdate) return;

      const now = Date.now();
      if (now - lastUserActivityRef.current < USER_IDLE_MS) return;
      if (now - lastAutoScrollAtRef.current < MIN_SCROLL_GAP_MS) return;

      lastAutoScrolledLineIdRef.current = targetId;
      scrollToLineId(targetId, false);
    }, 250);

    return () => window.clearInterval(timer);
  }, [isAutoFollowPlaying, scrollToLineId]);
  const currentLineText = currentLine?.text;
  const currentLineCharacter = currentLine?.character;

  useEffect(() => {
    if (
      !ttsEnabled ||
      currentLineId === undefined ||
      currentLineText === undefined ||
      currentLineCharacter === undefined
    ) {
      stop();
      return;
    }

    if (isCurrentUser) {
      stop();
      return;
    }

    const spokenText = cueMode
      ? getCueText(currentLineText).replace(/^…\s*/, '')
      : currentLineText;

    speak(
      spokenText,
      currentLineCharacter,
      () => {
        setActiveIndex((prev) =>
          prev < visibleLines.length - 1 ? prev + 1 : prev,
        );
      },
      { rate: ttsRate, voiceURI: currentVoiceURI },
    );

    return () => stop();
  }, [
    ttsEnabled,
    currentLineId,
    currentLineText,
    currentLineCharacter,
    isCurrentUser,
    cueMode,
    visibleLines.length,
    ttsRate,
    currentVoiceURI,
    speak,
    stop,
  ]);

  const handleMaskChange = (level: MaskLevel) => {
    setMaskLevel(level);
    setRevealed({});
  };

  const toggleToken = (key: string) => {
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const singerHint = rangeMode
    ? rangeStartIndex !== null
      ? `Début : ligne ${rangeStartIndex + 1} — touchez la fin (${paintMode === 'multi' ? '+ / − ' : ''}${activeBrush})`
      : `Touchez la 1re ligne du passage (${paintMode === 'multi' ? '+ / − ' : ''}${activeBrush})`
    : paintMode === 'multi'
      ? `Touchez une ligne pour ajouter ou retirer ${activeBrush}`
      : `Touchez une ligne pour l'attribuer à ${activeBrush}`;

  const isStickyPitch = showPitch && isPitchCompact;

  return (
    <div
      className={`studio-layout ${isStickyPitch ? 'has-sticky-pitch' : ''}`}
      style={
        {
          '--toolbar-h': `${toolbarHeight}px`,
          '--pitch-h': `${pitchHeight}px`,
        } as CSSProperties
      }
    >
      <header ref={toolbarRef} className="toolbar">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <ArrowLeft size={18} /> Texte
        </button>

        <button
          type="button"
          className="btn btn-ghost toolbar-menu-toggle"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-controls="toolbar-menu"
        >
          Options · {MASK_OPTIONS.find((opt) => opt.value === maskLevel)?.label}
          <ChevronDown size={16} />
        </button>

        <div
          id="toolbar-menu"
          className={`toolbar-menu ${menuOpen ? 'is-open' : ''}`}
        >
          <div className="segmented">
            {MASK_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`seg-btn ${maskLevel === opt.value ? 'active' : ''}`}
                onClick={() => handleMaskChange(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="toolbar-toggles">
            {ttsSupported && (
              <button
                type="button"
                className={`btn ${ttsEnabled ? 'btn-active' : 'btn-ghost'}`}
                onClick={() => setTtsEnabled((prev) => !prev)}
              >
                {ttsEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                {ttsEnabled
                  ? isSpeaking
                    ? 'Partenaire (parle…)'
                    : 'Partenaire actif'
                  : 'Partenaire vocal'}
              </button>
            )}
            {ttsSupported && replayTargetLine && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => handleReplayLine(replayTargetLine)}
                title="Réécouter la réplique du partenaire"
              >
                <RotateCcw size={16} /> Réécouter
              </button>
            )}
            {ttsSupported && (
              <button
                type="button"
                className={`btn ${showTtsSettings ? 'btn-active' : 'btn-ghost'}`}
                onClick={() => setShowTtsSettings((prev) => !prev)}
                title="Vitesse et voix du partenaire"
              >
                <SlidersHorizontal size={16} /> Voix
              </button>
            )}
            <button
              type="button"
              className={`btn ${cueMode ? 'btn-active' : 'btn-ghost'}`}
              onClick={() => setCueMode((prev) => !prev)}
            >
              Mode Top (Cue)
            </button>

            <button
              type="button"
              className={`btn ${difficultOnly ? 'btn-active' : 'btn-ghost'}`}
              disabled={difficultCount === 0 && !difficultOnly}
              onClick={() => {
                setDifficultOnly((prev) => !prev);
                setActiveIndex(0);
                setRangeStartIndex(null);
              }}
            >
              <Flag size={16} /> Difficiles ({difficultCount})
            </button>

            {Object.keys(revealed).length > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setRevealed({})}
                title="Remasquer les mots dévoilés"
              >
                <RotateCcw size={16} /> Remasquer
              </button>
            )}
            <div className="segmented font-size-group" title="Taille du texte">
              <button
                type="button"
                className="seg-btn"
                onClick={() => changeFontScale(-0.15)}
                disabled={fontScale <= 0.8}
              >
                A-
              </button>
              <button
                type="button"
                className="seg-btn"
                onClick={() => changeFontScale(1 - fontScale)}
                title="Réinitialiser la taille"
              >
                {Math.round(fontScale * 100)}%
              </button>
              <button
                type="button"
                className="seg-btn"
                onClick={() => changeFontScale(0.15)}
                disabled={fontScale >= 1.8}
              >
                A+
              </button>
            </div>
            {wakeLockSupported && (
              <button
                type="button"
                className={`btn ${keepAwake && wakeLockActive ? 'btn-active' : 'btn-ghost'}`}
                onClick={() => setKeepAwake((prev) => !prev)}
                title="Empêcher la mise en veille de l'écran pendant la répétition"
              >
                <Sun size={16} /> {keepAwake ? 'Écran actif' : 'Veille auto'}
              </button>
            )}
            {hasMusic && lines.length > 0 && (
              <>
                <button
                  type="button"
                  className={`btn ${karaokeFollow && syncedCount > 0 ? 'btn-active' : 'btn-ghost'}`}
                  disabled={syncedCount === 0}
                  onClick={() => setKaraokeFollow((prev) => !prev)}
                  title="Défilement automatique des paroles avec la musique"
                >
                  <Music size={16} /> Karaoké
                </button>
                <button
                  type="button"
                  className={`btn ${syncMode ? 'btn-active' : 'btn-ghost'}`}
                  onClick={() => setSyncMode((prev) => !prev)}
                  title="Synchroniser chaque ligne avec la piste audio"
                >
                  <Clock size={16} /> Synchroniser ({syncedCount}/{lines.length})
                </button>
              </>
            )}
            <button
              type="button"
              className={`btn ${showRecorder ? 'btn-active' : 'btn-ghost'}`}
              onClick={() => setShowRecorder((prev) => !prev)}
              title="S'enregistrer au micro et sauvegarder ses prises"
            >
              <Mic size={16} /> Enregistrer
              {recordings.length > 0 ? ` (${recordings.length})` : ''}
            </button>
            <button
              type="button"
              className={`btn ${annotateMode ? 'btn-active' : 'btn-ghost'}`}
              onClick={toggleAnnotateMode}
              title="Poser des symboles colorés sous des mots (respirer, monter la voix…)"
            >
              <Tag size={16} /> Annoter
            </button>
            <button
              type="button"
              className={`btn ${singerMode ? 'btn-active' : 'btn-ghost'}`}
              onClick={toggleSingerMode}
              title="Attribuer un ou plusieurs chanteurs à chaque ligne avec une couleur dédiée"
            >
              <Users size={16} /> Chanteurs
            </button>
            <button
              type="button"
              className={`btn ${showPitch ? 'btn-active' : 'btn-ghost'}`}
              onClick={() => {
                setShowPitch((prev) => {
                  const next = !prev;
                  if (!next) setIsPitchCompact(false);
                  return next;
                });
                setMenuOpen(false);
              }}
              title="Vérifier la justesse de votre voix en direct"
            >
              <Activity size={16} /> Justesse
            </button>
          </div>
        </div>
      </header>

      {ttsSupported && showTtsSettings && (
        <div className="pbo-wrapper">
          <section className="tts-settings-bar">
            <div className="tts-settings-row">
              <span className="muted">Vitesse vocale :</span>
              <div className="segmented">
                {TTS_SPEED_OPTIONS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={`seg-btn ${ttsRate === rate ? 'active' : ''}`}
                    onClick={() => handleTtsRateChange(rate)}
                  >
                    {rate === 1 ? '1.0x' : `${rate}x`}
                  </button>
                ))}
              </div>
            </div>

            {partnerCharacters.length > 0 && (
              <div className="tts-voices-grid">
                {partnerCharacters.map((char) => (
                  <label key={char} className="tts-voice-row">
                    <span className="char-badge partner">{char}</span>
                    <select
                      className="voice-select"
                      value={charVoices[char] ?? ''}
                      onChange={(e) =>
                        handleCharVoiceChange(char, e.target.value)
                      }
                    >
                      <option value="">Automatique</option>
                      {voices.map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {audioFile && (
        <div className="pbo-wrapper">
          <PboPlayer
            audioFile={audioFile}
            onRemove={onRemoveAudio}
            bookmarks={bookmarks}
            onAddBookmark={onAddBookmark}
            onUpdateBookmark={onUpdateBookmark}
            onDeleteBookmark={onDeleteBookmark}
            onTimeUpdate={handleAudioTimeUpdate}
            seekRequest={seekRequest}
            playbackRequest={playbackRequest}
          />
        </div>
      )}
      {!audioFile && youtubeVideoId && (
        <div className="pbo-wrapper">
          <YouTubePlayer
            key={youtubeVideoId}
            videoId={youtubeVideoId}
            onRemove={onRemoveYoutube}
            bookmarks={bookmarks}
            onAddBookmark={onAddBookmark}
            onUpdateBookmark={onUpdateBookmark}
            onDeleteBookmark={onDeleteBookmark}
            onTimeUpdate={handleAudioTimeUpdate}
            seekRequest={seekRequest}
            playbackRequest={playbackRequest}
          />
        </div>
      )}
      {hasMusic && syncMode && visibleLines.length > 0 && (
        <div className="pbo-wrapper">
          <section className="sync-bar">
            <div className="sync-info">
              <strong>Mode Tap-to-Sync</strong>
              <span className="muted">
                Lancez la musique (Espace), puis tapez <strong>Entrée</strong> au
                début de chaque ligne — {formatTimestamp(audioTime)}
              </span>
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleStampCurrentLine}
              >
                <Clock size={16} /> Marquer ligne {safeIndex + 1} (Entrée)
              </button>
              {syncedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Effacer tous les repères de synchronisation des paroles ?',
                      )
                    ) {
                      onClearLineTimes();
                    }
                  }}
                >
                  Tout effacer
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setSyncMode(false)}
              >
                Terminer
              </button>
            </div>
          </section>
        </div>
      )}
      {showRecorder && (
        <div className="pbo-wrapper">
          <SelfRecorder
            hasMusic={hasMusic}
            audioTime={audioTime}
            audioFileName={audioFile?.name}
            youtubeUrl={youtubeUrl}
            youtubeVideoId={youtubeVideoId}
            recordings={recordings}
            onAddRecording={onAddRecording}
            onDeleteRecording={onDeleteRecording}
            onSeekAudio={handleSeekAudio}
          />
        </div>
      )}
      {showPitch && (
        <div
          ref={pitchWrapRef}
          className={`pbo-wrapper pitch-dock-wrap ${isPitchCompact ? 'is-sticky' : ''}`}
        >
          <PitchMonitor
            hasMusic={hasMusic}
            audioFile={audioFile}
            audioTime={audioTime}
            audioPlaying={audioPlaying}
            pitchGuides={pitchGuides}
            onAddPitchGuide={onAddPitchGuide}
            onDeletePitchGuide={onDeletePitchGuide}
            isCompact={isPitchCompact}
            onToggleCompact={() => setIsPitchCompact((prev) => !prev)}
          />
        </div>
      )}

      <main
        className={`script-flow ${!singerMode && !annotateMode ? 'is-focus-mode' : ''}`}
        style={{ '--script-scale': fontScale } as CSSProperties}
      >
        {visibleLines.length === 0 ? (
          <p className="muted center">
            {lines.length === 0
              ? 'Aucune parole chargée — cliquez sur « Texte » pour en ajouter.'
              : 'Aucune réplique marquée comme difficile.'}
          </p>
        ) : (
          visibleLines.map((line, index) => {
            const isUser = isMineLine(line, userRoles);
            const isActive = index === safeIndex;
            const isPast = index < safeIndex;
            const isNext = index === safeIndex + 1;
            const isUpcoming = upcomingCue?.lineId === line.id;
            const upcomingSeconds =
              isUpcoming && upcomingCue
                ? Math.max(1, Math.ceil(upcomingCue.remaining))
                : null;
            const lineSingers = splitSingers(line.character);
            const lineColors = lineSingers.map((s) =>
              getSingerColor(singerColorMap, s),
            );
            const cardStyle = buildSingerCardStyle(lineColors);
            const isRangeStart =
              singerMode && rangeMode && rangeStartIndex === index;

            return (
              <article
                key={line.id}
                id={`line-${line.id}`}
                className={`line-card has-singer-color ${
                  isUser ? 'is-user' : 'is-partner'
                } ${isActive ? 'is-active' : ''} ${
                  isPast ? 'is-past' : ''
                } ${isNext ? 'is-next' : ''} ${
                  isUpcoming ? 'is-upcoming' : ''
                } ${singerMode ? 'is-paintable' : ''} ${
                  isRangeStart ? 'is-range-start' : ''
                }`}
                style={cardStyle}
                onClick={() => {
                  if (singerMode) {
                    handlePaintLine(line, index);
                  } else {
                    setActiveIndex(index);
                  }
                }}
              >
                {isActive && activeSweepProgress !== null && (
                  <div className="active-sweep-bg" aria-hidden="true">
                    <div
                      className="active-sweep-fill"
                      style={{ width: `${activeSweepProgress * 100}%` }}
                    />
                    <div
                      className="active-sweep-bar"
                      style={{ width: `${activeSweepProgress * 100}%` }}
                    />
                  </div>
                )}
                {isUpcoming && upcomingCue && (
                  <div className="upcoming-progress-track" aria-hidden="true">
                    <div
                      className="upcoming-progress-fill"
                      style={{ width: `${upcomingCue.progress * 100}%` }}
                    />
                  </div>
                )}
                <div className="line-header">
                  <span className="char-badge singer-badges">
                    {lineSingers.map((singer, sIdx) => {
                      const color = lineColors[sIdx];
                      return (
                        <Fragment key={singer}>
                          {sIdx > 0 && <span className="singer-plus">+</span>}
                          <span
                            className="singer-tag"
                            style={{ color: color.accent }}
                          >
                            <span
                              className="singer-dot"
                              style={{ background: color.accent }}
                              aria-hidden="true"
                            />
                            {singer}
                          </span>
                        </Fragment>
                      );
                    })}
                    {isRangeStart && (
                      <span className="range-start-pill">Début</span>
                    )}
                  </span>

                  <div className="line-actions">
                    {isUpcoming && upcomingSeconds !== null && (
                      <span className="upcoming-badge">
                        {upcomingSeconds}s
                      </span>
                    )}
                    <button
                      type="button"
                      className={`mine-btn ${isUser ? 'is-on' : ''}`}
                      aria-pressed={isUser}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleMine(line);
                      }}
                      title={
                        isUser
                          ? 'Cette réplique est à vous (toucher pour la passer en « pas moi »)'
                          : 'Marquer cette réplique comme la vôtre'
                      }
                    >
                      <User size={14} /> Moi
                    </button>
                    {hasMusic && syncMode && (
                      <button
                        type="button"
                        className={`line-sync-btn ${isActive ? 'is-current' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStampLine(line.id, index);
                        }}
                        title="Synchroniser cette ligne au moment actuel de la musique"
                      >
                        <Clock size={14} />
                        {line.startTime !== undefined ? 'Recaler' : 'Marquer'}
                      </button>
                    )}
                    {hasMusic && line.startTime !== undefined && (
                      <span className="line-time-group">
                        <button
                          type="button"
                          className="line-time-badge"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveIndex(index);
                            handleSeekAudio(line.startTime!);
                          }}
                          title="Aller à ce moment dans la musique"
                        >
                          <Clock size={14} /> {formatTimestamp(line.startTime)}
                        </button>
                        {syncMode && (
                          <button
                            type="button"
                            className="line-time-clear"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSetLineTime(line.id, undefined);
                            }}
                            title="Retirer le temps de cette ligne"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </span>
                    )}
                    {ttsSupported && !isUser && (
                      <button
                        type="button"
                        className="flag-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReplayLine(line);
                        }}
                        title="Écouter cette réplique"
                      >
                        <Volume2 size={15} />
                      </button>
                    )}
                    {(line.isDifficult || difficultOnly || annotateMode) && (
                      <button
                        type="button"
                        className={`flag-btn ${line.isDifficult ? 'flagged' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDifficult(line.id);
                        }}
                        title="Marquer comme passage difficile"
                      >
                        <Flag size={15} />
                      </button>
                    )}
                  </div>
                </div>

                {line.stageDirection && (
                  <p className="stage-direction">({line.stageDirection})</p>
                )}

                <p className="line-text">
                  {annotateMode ? (
                    line.text
                      .split(/\s+/)
                      .filter(Boolean)
                      .map((word, wordIndex) => {
                        const isSelected =
                          selection?.lineId === line.id &&
                          selection.words.includes(wordIndex);
                        return (
                          <Fragment key={`${line.id}-${wordIndex}`}>
                            <span className="word-cell">
                              <button
                                type="button"
                                className={`word-select ${isSelected ? 'is-selected' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectWord(line.id, index, wordIndex);
                                }}
                              >
                                {word}
                              </button>
                              {renderSymbols(line, wordIndex)}
                            </span>{' '}
                          </Fragment>
                        );
                      })
                  ) : singerMode ? (
                    line.text
                      .split(/\s+/)
                      .filter(Boolean)
                      .map((word, wordIndex) => (
                        <Fragment key={`${line.id}-${wordIndex}`}>
                          <span className="word-cell">
                            <span className="word">{word}</span>
                            {renderSymbols(line, wordIndex)}
                          </span>{' '}
                        </Fragment>
                      ))
                  ) : isUser ? (
                    maskLine(line.text, maskLevel).map((token, tokenIndex) => {
                      const key = `${line.id}-${tokenIndex}`;
                      const isShown = !token.isHidden || revealed[key];

                      return (
                        <Fragment key={key}>
                          <span className="word-cell">
                            {!token.isHidden ? (
                              <span className="word">{token.display}</span>
                            ) : (
                              <button
                                type="button"
                                className={`word-masked ${isShown ? 'revealed' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleToken(key);
                                }}
                              >
                                {isShown ? token.original : token.display}
                              </button>
                            )}
                            {renderSymbols(line, tokenIndex)}
                          </span>
                          {!token.isHidden && ' '}
                        </Fragment>
                      );
                    })
                  ) : cueMode ? (
                    <span>{getCueText(line.text)}</span>
                  ) : (
                    line.text
                      .split(/\s+/)
                      .filter(Boolean)
                      .map((word, wordIndex) => (
                        <Fragment key={`${line.id}-${wordIndex}`}>
                          <span className="word-cell">
                            <span className="word">{word}</span>
                            {renderSymbols(line, wordIndex)}
                          </span>{' '}
                        </Fragment>
                      ))
                  )}
                </p>
              </article>
            );
          })
        )}
      </main>

      <div className="bottom-dock">
        {annotateMode && (
          <section className="annotation-palette" aria-label="Symboles">
            <div className="annotation-palette-head">
              <span className="annotation-palette-hint">
                {selection
                  ? `${selection.words.length} mot${selection.words.length > 1 ? 's' : ''} sélectionné${selection.words.length > 1 ? 's' : ''}`
                  : 'Touchez un ou plusieurs mots du texte'}
              </span>
              <div className="annotation-palette-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={handleClearSymbols}
                  disabled={
                    !selection ||
                    !selection.words.some(
                      (w) =>
                        (selectedLine?.annotations?.[String(w)] ?? []).length >
                        0,
                    )
                  }
                >
                  <Trash2 size={16} /> Effacer
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={toggleAnnotateMode}
                >
                  <Check size={16} /> Terminé
                </button>
              </div>
            </div>
            <div className="annotation-grid">
              {ANNOTATION_SYMBOLS.map((symbol) => {
                const Icon = symbol.icon;
                const isOn =
                  !!selection &&
                  selection.words.every((w) =>
                    selectedLine?.annotations?.[String(w)]?.includes(symbol.id),
                  );
                return (
                  <button
                    key={symbol.id}
                    type="button"
                    className={`symbol-btn ${isOn ? 'is-on' : ''}`}
                    style={{ '--symbol-color': symbol.color } as CSSProperties}
                    disabled={!selection}
                    onClick={() => handleApplySymbol(symbol.id)}
                    title={symbol.label}
                    aria-pressed={isOn}
                  >
                    <Icon size={22} strokeWidth={2.75} color={symbol.color} />
                    <span>{symbol.short}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {singerMode && (
          <section className="annotation-palette" aria-label="Qui chante ?">
            <div className="annotation-palette-head">
              <span className="annotation-palette-hint">{singerHint}</span>
              <div className="annotation-palette-actions">
                <div className="segmented singer-paint-mode">
                  <button
                    type="button"
                    className={`seg-btn ${paintMode === 'replace' ? 'active' : ''}`}
                    onClick={() => {
                      setPaintMode('replace');
                      setRangeStartIndex(null);
                    }}
                    title="Remplacer le chanteur de la ligne"
                  >
                    Remplacer
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${paintMode === 'multi' ? 'active' : ''}`}
                    onClick={() => {
                      setPaintMode('multi');
                      setRangeStartIndex(null);
                    }}
                    title="Ajouter ou retirer ce chanteur sur la ligne (duo, chœur)"
                  >
                    + / − Multi
                  </button>
                </div>
                <button
                  type="button"
                  className={`btn ${rangeMode ? 'btn-active' : 'btn-ghost'}`}
                  onClick={() => {
                    setRangeMode((prev) => !prev);
                    setRangeStartIndex(null);
                  }}
                  title="Attribuer tout un passage en 2 clics (début puis fin)"
                >
                  {rangeMode ? 'Plage : ON' : 'Plage'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={toggleSingerMode}
                >
                  <Check size={16} /> Terminé
                </button>
              </div>
            </div>

            <div className="singer-palette-chips">
              {allSingers.map((singer) => {
                const color = getSingerColor(singerColorMap, singer);
                const isSelected = singer === activeBrush;
                const isMineRole = userRoles.includes(singer);
                return (
                  <button
                    key={singer}
                    type="button"
                    className={`singer-chip ${isSelected ? 'is-selected' : ''}`}
                    style={
                      {
                        '--singer-accent': color.accent,
                        '--singer-chip-bg': `rgba(${color.rgb}, 0.22)`,
                      } as CSSProperties
                    }
                    onClick={() => {
                      setBrushSinger(singer);
                      setRangeStartIndex(null);
                    }}
                  >
                    <span
                      className="singer-dot"
                      style={{ background: color.accent }}
                      aria-hidden="true"
                    />
                    <span>{singer}</span>
                    {isMineRole && <span className="vous-pill">VOUS</span>}
                  </button>
                );
              })}
              {!allSingers.includes('TOUS') && (
                <button
                  type="button"
                  className="singer-chip is-quick-add"
                  onClick={() => handleAddSinger('TOUS')}
                  title="Ajouter le groupe TOUS pour les refrains en chœur"
                >
                  <Plus size={14} /> TOUS
                </button>
              )}
            </div>

            <div className="singer-palette-tools">
              <button
                type="button"
                className={`mine-btn ${userRoles.includes(activeBrush) ? 'is-on' : ''}`}
                aria-pressed={userRoles.includes(activeBrush)}
                onClick={() => onToggleRole(activeBrush)}
                title="Indiquer si vous chantez les lignes de ce chanteur"
              >
                <User size={15} /> Je chante : {activeBrush}
              </button>

              <form
                className="singer-add-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAddSinger(newSingerName);
                }}
              >
                <input
                  type="text"
                  className="singer-add-input"
                  placeholder="Ajouter un chanteur…"
                  value={newSingerName}
                  onChange={(e) => setNewSingerName(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-ghost singer-add-btn"
                  disabled={!newSingerName.trim()}
                >
                  <Plus size={16} /> Ajouter
                </button>
              </form>
            </div>
          </section>
        )}

        <footer className="bottom-nav">
          <button
            type="button"
            className="btn btn-ghost btn-large nav-prev"
            disabled={safeIndex === 0}
            onClick={() => setActiveIndex((prev) => Math.max(prev - 1, 0))}
            aria-label="Réplique précédente"
          >
            <ChevronLeft size={20} />
            <span className="nav-label">Précédente</span>
          </button>

          <button
            type="button"
            className={`btn btn-ghost btn-large nav-playpause ${
              isPlaybackActive ? 'is-playing' : ''
            }`}
            disabled={!canTogglePlayback}
            onClick={handleTogglePlayback}
            aria-label={
              isPlaybackActive
                ? 'Mettre en pause la lecture'
                : hasMusic
                  ? 'Lancer la musique'
                  : 'Lire la réplique du partenaire'
            }
            title={
              isPlaybackActive
                ? 'Mettre en pause la lecture'
                : hasMusic
                  ? 'Lancer la musique'
                  : 'Lire la réplique du partenaire'
            }
          >
            {isPlaybackActive ? <Pause size={18} /> : <Play size={18} />}
            <span>{isPlaybackActive ? 'Pause' : 'Lecture'}</span>
          </button>

          <span className="progress-text">
            {visibleLines.length > 0
              ? `${safeIndex + 1}/${visibleLines.length}`
              : '0/0'}
          </span>

          <button
            type="button"
            className="btn btn-primary btn-large nav-next"
            disabled={safeIndex >= visibleLines.length - 1}
            onClick={() =>
              setActiveIndex((prev) =>
                Math.min(prev + 1, visibleLines.length - 1),
              )
            }
          >
            Suivante
            <span className="nav-hint">{hasMusic ? ' (→)' : ' (Espace)'}</span>
            <ChevronRight size={20} />
          </button>
        </footer>
      </div>
    </div>
  );
}