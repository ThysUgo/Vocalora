import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Music,
  RotateCcw,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { usePitchDetector } from '../hooks/usePitchDetector';
import {
  VOICE_RANGES,
  comparePitchToTarget,
  extractPitchGuideFromAudio,
  findActiveGuideNote,
  foldMidiToTarget,
  type VoiceRangeId,
} from '../utils/pitchAnalysis';
import type { PitchGuide } from '../utils/storage';

interface PitchMonitorProps {
  hasMusic: boolean;
  audioFile: File | null;
  audioTime: number;
  audioPlaying: boolean;
  pitchGuides: PitchGuide[];
  onAddPitchGuide: (guide: PitchGuide) => void;
  onDeletePitchGuide: (id: string) => void;
  isCompact: boolean;
  onToggleCompact: () => void;
}

interface TrailPoint {
  time: number;
  midi: number;
  verdict: 'in-tune' | 'close' | 'off';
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

const NOTE_BAR_COLORS: { fill: string; activeFill: string; stroke: string }[] = [
  {
    fill: 'rgba(56, 189, 248, 0.44)',
    activeFill: 'rgba(56, 189, 248, 0.88)',
    stroke: '#38bdf8',
  }, // Do - Cyan
  {
    fill: 'rgba(45, 212, 191, 0.44)',
    activeFill: 'rgba(45, 212, 191, 0.88)',
    stroke: '#2dd4bf',
  }, // Do# - Turquoise
  {
    fill: 'rgba(96, 165, 250, 0.44)',
    activeFill: 'rgba(96, 165, 250, 0.88)',
    stroke: '#60a5fa',
  }, // Ré - Bleu
  {
    fill: 'rgba(129, 140, 248, 0.44)',
    activeFill: 'rgba(129, 140, 248, 0.88)',
    stroke: '#818cf8',
  }, // Ré# - Indigo
  {
    fill: 'rgba(167, 139, 250, 0.44)',
    activeFill: 'rgba(167, 139, 250, 0.88)',
    stroke: '#a78bfa',
  }, // Mi - Violet
  {
    fill: 'rgba(192, 132, 252, 0.44)',
    activeFill: 'rgba(192, 132, 252, 0.88)',
    stroke: '#c084fc',
  }, // Fa - Pourpre
  {
    fill: 'rgba(232, 121, 249, 0.44)',
    activeFill: 'rgba(232, 121, 249, 0.88)',
    stroke: '#e879f9',
  }, // Fa# - Fuchsia
  {
    fill: 'rgba(244, 114, 182, 0.44)',
    activeFill: 'rgba(244, 114, 182, 0.88)',
    stroke: '#f472b6',
  }, // Sol - Rose
  {
    fill: 'rgba(251, 113, 133, 0.44)',
    activeFill: 'rgba(251, 113, 133, 0.88)',
    stroke: '#fb7185',
  }, // Sol# - Corail
  {
    fill: 'rgba(251, 146, 60, 0.44)',
    activeFill: 'rgba(251, 146, 60, 0.88)',
    stroke: '#fb923c',
  }, // La - Orange
  {
    fill: 'rgba(250, 204, 21, 0.44)',
    activeFill: 'rgba(250, 204, 21, 0.88)',
    stroke: '#facc15',
  }, // La# - Or
  {
    fill: 'rgba(52, 211, 153, 0.44)',
    activeFill: 'rgba(52, 211, 153, 0.88)',
    stroke: '#34d399',
  }, // Si - Menthe
];

const MAJOR_INTERVALS = new Set([0, 2, 4, 5, 7, 9, 11]);
const MINOR_INTERVALS = new Set([0, 2, 3, 5, 7, 8, 10]);

const CURVE_SLOTS = 80;
const SVG_W = 420;
const SVG_H = 148;
const KARAOKE_H = 156;
const PAD_LEFT = 40;
const PAD_RIGHT = 10;
const PAD_TOP = 12;
const PAD_BOTTOM = 12;

const WINDOW_PAST_SEC = 1.5;
const WINDOW_FUTURE_SEC = 3.5;
const ATTACK_GRACE_SEC = 0.08;

function isNoteInScale(
  noteIndex: number,
  root: number | null,
  mode: 'major' | 'minor',
): boolean {
  if (root === null) return true;
  const interval = (((noteIndex - root) % 12) + 12) % 12;
  return mode === 'major'
    ? MAJOR_INTERVALS.has(interval)
    : MINOR_INTERVALS.has(interval);
}

function midiToLabelFr(midi: number): string {
  const rounded = Math.round(midi);
  const noteIndex = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${NOTES_FR[noteIndex]}${octave}`;
}

function getNoteBarColor(midi: number) {
  const noteIndex = ((Math.round(midi) % 12) + 12) % 12;
  return NOTE_BAR_COLORS[noteIndex];
}

function verdictColor(verdict: 'in-tune' | 'close' | 'off'): string {
  if (verdict === 'in-tune') return '#22c55e';
  if (verdict === 'close') return '#f59e0b';
  return '#ef4444';
}

export function PitchMonitor({
  hasMusic,
  audioFile,
  audioTime,
  audioPlaying,
  pitchGuides,
  onAddPitchGuide,
  onDeletePitchGuide,
  isCompact,
  onToggleCompact,
}: PitchMonitorProps) {
  const {
    isSupported,
    isListening,
    pitch,
    curve,
    error,
    startListening,
    stopListening,
  } = usePitchDetector();

  const [scaleRoot, setScaleRoot] = useState<number | null>(null);
  const [scaleMode, setScaleMode] = useState<'major' | 'minor'>('minor');

  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(
    () => pitchGuides[0]?.id ?? null,
  );
  const [guideLabelInput, setGuideLabelInput] = useState('');
  const [voiceRange, setVoiceRange] = useState<VoiceRangeId>('auto');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [ignoreOctave, setIgnoreOctave] = useState(true);

  const [trail, setTrail] = useState<TrailPoint[]>([]);
  const [score, setScore] = useState<{ points: number; total: number }>({
    points: 0,
    total: 0,
  });

  const prevAudioTimeRef = useRef(audioTime);
  const lastSampleMsRef = useRef(0);

  const activeGuide =
    selectedGuideId !== null
      ? (pitchGuides.find((g) => g.id === selectedGuideId) ?? null)
      : null;

  // Plage verticale 100 % fixe pour tout le morceau (évite tout zoom/saut pendant la lecture)
  const guideBounds = useMemo(() => {
    if (!activeGuide || activeGuide.notes.length === 0) {
      return { minMidi: 55, maxMidi: 71 };
    }
    const sorted = activeGuide.notes.map((n) => n.midi).sort((a, b) => a - b);
    const trim = sorted.length >= 25 ? Math.floor(sorted.length * 0.02) : 0;
    const low = sorted[trim];
    const high = sorted[sorted.length - 1 - trim];
    const center = (low + high) / 2;
    const halfSpan = Math.max(6, (high - low) / 2 + 2);
    return {
      minMidi: Math.floor(center - halfSpan),
      maxMidi: Math.ceil(center + halfSpan),
    };
  }, [activeGuide]);

  const resetKaraokeSession = () => {
    setTrail([]);
    setScore({ points: 0, total: 0 });
  };

  // Suivi karaoké : remet à zéro au rembobinage (ex. boucle A/B) et calcule le score
  useEffect(() => {
    const prev = prevAudioTimeRef.current;
    prevAudioTimeRef.current = audioTime;

    if (!activeGuide) return;

    if (audioTime < prev - 0.8) {
      setTrail([]);
      setScore({ points: 0, total: 0 });
      return;
    }

    if (!isListening || !audioPlaying || !pitch) return;

    const now = performance.now();
    if (now - lastSampleMsRef.current < 55) return;
    lastSampleMsRef.current = now;

    const targetNote = findActiveGuideNote(activeGuide.notes, audioTime);
    const targetMidi = targetNote ? targetNote.midi : null;

    const verdict: 'in-tune' | 'close' | 'off' =
      targetMidi !== null
        ? comparePitchToTarget(pitch.midiFloat, targetMidi, ignoreOctave).verdict
        : 'close';

    const plottedMidi =
      ignoreOctave && targetMidi !== null
        ? foldMidiToTarget(pitch.midiFloat, targetMidi)
        : pitch.midiFloat;

    setTrail((prevTrail) => {
      const minKeep = audioTime - WINDOW_PAST_SEC - 0.5;
      const next = prevTrail.filter(
        (p) => p.time >= minKeep && p.time <= audioTime + 0.5,
      );
      next.push({ time: audioTime, midi: plottedMidi, verdict });
      return next.length > 180 ? next.slice(next.length - 180) : next;
    });

    if (targetNote && audioTime - targetNote.start >= ATTACK_GRACE_SEC) {
      const gain = verdict === 'in-tune' ? 1 : verdict === 'close' ? 0.5 : 0;
      setScore((prevScore) => ({
        points: prevScore.points + gain,
        total: prevScore.total + 1,
      }));
    }
  }, [activeGuide, audioTime, audioPlaying, isListening, pitch, ignoreOctave]);

  const analyzeGuideFile = async (file: File) => {
    setIsAnalyzing(true);
    setGuideError(null);
    try {
      const guide = await extractPitchGuideFromAudio(file, {
        label: guideLabelInput,
        range: voiceRange,
      });
      onAddPitchGuide(guide);
      setSelectedGuideId(guide.id);
      setGuideLabelInput('');
      resetKaraokeSession();
    } catch (err) {
      setGuideError(
        err instanceof Error
          ? err.message
          : "Impossible d'analyser ce fichier vocal.",
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleImportGuide = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;
    await analyzeGuideFile(file);
  };

  const handleUseCurrentMusic = async () => {
    if (!audioFile || isAnalyzing) return;
    await analyzeGuideFile(audioFile);
  };

  const activeTargetNote = activeGuide
    ? findActiveGuideNote(activeGuide.notes, audioTime)
    : null;
  const activeTargetMidi = activeTargetNote ? activeTargetNote.midi : null;

  const targetComparison =
    pitch && activeTargetMidi !== null
      ? comparePitchToTarget(pitch.midiFloat, activeTargetMidi, ignoreOctave)
      : null;

  const pitchInScale = pitch
    ? isNoteInScale(pitch.noteIndex, scaleRoot, scaleMode)
    : true;

  const needlePercent = pitch
    ? Math.max(0, Math.min(100, ((pitch.cents + 50) / 100) * 100))
    : 50;

  const statusText = !pitch
    ? 'Chantez une note tenue…'
    : targetComparison
      ? targetComparison.verdict === 'in-tune'
        ? `Sur la note cible (${targetComparison.diffCents >= 0 ? `+${targetComparison.diffCents}` : targetComparison.diffCents} cents)`
        : targetComparison.diffCents < 0
          ? `Trop bas vs cible (${targetComparison.diffCents} cents)`
          : `Trop haut vs cible (+${targetComparison.diffCents} cents)`
      : pitch.status === 'in-tune'
        ? `Juste (${pitch.cents >= 0 ? `+${pitch.cents}` : pitch.cents} cents)`
        : pitch.status === 'flat'
          ? `Trop bas (${pitch.cents} cents)`
          : `Trop haut (+${pitch.cents} cents)`;

  const chart = useMemo(() => {
    const plotW = SVG_W - PAD_LEFT - PAD_RIGHT;
    const plotH = SVG_H - PAD_TOP - PAD_BOTTOM;

    const validPoints = curve.filter(
      (point): point is NonNullable<typeof point> => point !== null,
    );

    let minMidi = 57;
    let maxMidi = 69;

    if (validPoints.length > 0) {
      let rawMin = validPoints[0].midiFloat;
      let rawMax = validPoints[0].midiFloat;
      for (const p of validPoints) {
        if (p.midiFloat < rawMin) rawMin = p.midiFloat;
        if (p.midiFloat > rawMax) rawMax = p.midiFloat;
      }
      const center = (rawMin + rawMax) / 2;
      const halfSpan = Math.max(3, (rawMax - rawMin) / 2 + 1);
      minMidi = Math.floor(center - halfSpan);
      maxMidi = Math.ceil(center + halfSpan);
    }

    const span = Math.max(1, maxMidi - minMidi);
    const labelStep = span > 14 ? 2 : 1;

    const xForIndex = (idx: number) => {
      const slot = CURVE_SLOTS - curve.length + idx;
      return PAD_LEFT + (slot / (CURVE_SLOTS - 1)) * plotW;
    };

    const yForMidi = (midiFloat: number) =>
      PAD_TOP + ((maxMidi - midiFloat) / span) * plotH;

    const gridLines: {
      midi: number;
      y: number;
      label: string;
      inScale: boolean;
      showLabel: boolean;
    }[] = [];

    for (let midi = minMidi; midi <= maxMidi; midi++) {
      const noteIndex = ((midi % 12) + 12) % 12;
      const inScale = isNoteInScale(noteIndex, scaleRoot, scaleMode);
      const showLabel =
        (scaleRoot === null || inScale) && (midi - minMidi) % labelStep === 0;
      gridLines.push({
        midi,
        y: yForMidi(midi),
        label: midiToLabelFr(midi),
        inScale,
        showLabel,
      });
    }

    const getPointColor = (
      noteIndex: number,
      status: 'flat' | 'in-tune' | 'sharp',
    ) => {
      if (!isNoteInScale(noteIndex, scaleRoot, scaleMode)) return '#f87171';
      return status === 'in-tune' ? '#22c55e' : '#f59e0b';
    };

    const segments: {
      key: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
    }[] = [];

    let lastDot: { x: number; y: number; color: string } | null = null;

    for (let i = 0; i < curve.length; i++) {
      const curr = curve[i];
      if (!curr) continue;
      const x2 = xForIndex(i);
      const y2 = yForMidi(curr.midiFloat);
      const color = getPointColor(curr.noteIndex, curr.status);
      lastDot = { x: x2, y: y2, color };

      const prev = i > 0 ? curve[i - 1] : null;
      if (prev) {
        segments.push({
          key: i,
          x1: xForIndex(i - 1),
          y1: yForMidi(prev.midiFloat),
          x2,
          y2,
          color,
        });
      }
    }

    return { gridLines, segments, lastDot };
  }, [curve, scaleRoot, scaleMode]);

  const karaokeChart = useMemo(() => {
    if (!activeGuide) return null;

    const plotW = SVG_W - PAD_LEFT - PAD_RIGHT;
    const plotH = KARAOKE_H - PAD_TOP - PAD_BOTTOM;
    const totalWindow = WINDOW_PAST_SEC + WINDOW_FUTURE_SEC;
    const winStart = audioTime - WINDOW_PAST_SEC;
    const winEnd = audioTime + WINDOW_FUTURE_SEC;

    const { minMidi, maxMidi } = guideBounds;
    const span = Math.max(1, maxMidi - minMidi);
    const labelStep = span > 18 ? 3 : span > 12 ? 2 : 1;

    const xForTime = (t: number) =>
      PAD_LEFT + ((t - winStart) / totalWindow) * plotW;
    const yForMidi = (midi: number) =>
      PAD_TOP + ((maxMidi - midi) / span) * plotH;
    const nowX = xForTime(audioTime);
    const barHeight = Math.max(9, Math.min(14, (plotH / span) * 0.78));

    const gridLines: {
      midi: number;
      y: number;
      label: string;
      isOctaveC: boolean;
      showLabel: boolean;
    }[] = [];
    for (let midi = minMidi; midi <= maxMidi; midi++) {
      const isOctaveC = ((midi % 12) + 12) % 12 === 0;
      gridLines.push({
        midi,
        y: yForMidi(midi),
        label: midiToLabelFr(midi),
        isOctaveC,
        showLabel: (midi - minMidi) % labelStep === 0,
      });
    }

    const visibleNotes = activeGuide.notes.filter(
      (n) => n.end >= winStart && n.start <= winEnd,
    );

    const bars = visibleNotes.map((note, idx) => {
      const x1 = Math.max(PAD_LEFT, xForTime(note.start));
      const x2 = Math.min(SVG_W - PAD_RIGHT, xForTime(note.end));
      const clampedMidi = Math.max(minMidi, Math.min(maxMidi, note.midi));
      const isCurrent = audioTime >= note.start && audioTime <= note.end;
      const palette = getNoteBarColor(note.midi);
      return {
        key: `${note.start}-${idx}`,
        x: x1,
        width: Math.max(4, x2 - x1),
        y: yForMidi(clampedMidi) - barHeight / 2,
        height: barHeight,
        fill: isCurrent ? palette.activeFill : palette.fill,
        stroke: isCurrent ? '#ffffff' : palette.stroke,
        isCurrent,
      };
    });

    const trailSegments: {
      key: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
    }[] = [];
    let liveDot: { x: number; y: number; color: string } | null = null;

    for (let i = 0; i < trail.length; i++) {
      const curr = trail[i];
      if (curr.time < winStart || curr.time > winEnd) continue;
      const x2 = xForTime(curr.time);
      const y2 = Math.max(
        PAD_TOP,
        Math.min(KARAOKE_H - PAD_BOTTOM, yForMidi(curr.midi)),
      );
      const color = verdictColor(curr.verdict);
      liveDot = { x: x2, y: y2, color };

      const prev = i > 0 ? trail[i - 1] : null;
      if (
        prev &&
        prev.time >= winStart &&
        curr.time - prev.time > 0 &&
        curr.time - prev.time <= 0.28
      ) {
        trailSegments.push({
          key: i,
          x1: xForTime(prev.time),
          y1: Math.max(
            PAD_TOP,
            Math.min(KARAOKE_H - PAD_BOTTOM, yForMidi(prev.midi)),
          ),
          x2,
          y2,
          color,
        });
      }
    }

    return { gridLines, bars, nowX, trailSegments, liveDot };
  }, [activeGuide, guideBounds, audioTime, trail]);

  const scaleLabel =
    scaleRoot !== null
      ? `${NOTES_FR[scaleRoot]} ${scaleMode === 'major' ? 'majeur' : 'mineur'}`
      : null;

  const scorePercent =
    score.total > 0 ? Math.round((score.points / score.total) * 100) : null;

  const scoreClass =
    scorePercent === null
      ? ''
      : scorePercent >= 75
        ? 'is-good'
        : scorePercent >= 50
          ? 'is-mid'
          : 'is-low';

  const renderKaraokeBoard = () => {
    if (!karaokeChart) return null;
    return (
      <div className="pitch-curve-box karaoke-board-box">
        <svg
          className="pitch-curve-svg karaoke-svg"
          viewBox={`0 0 ${SVG_W} ${KARAOKE_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Guide karaoké et courbe de votre voix"
        >
          {karaokeChart.gridLines.map((line) => (
            <g key={line.midi}>
              <line
                x1={PAD_LEFT}
                y1={line.y}
                x2={SVG_W - PAD_RIGHT}
                y2={line.y}
                stroke={
                  line.isOctaveC
                    ? 'rgba(148, 163, 184, 0.34)'
                    : 'rgba(148, 163, 184, 0.14)'
                }
                strokeWidth={line.isOctaveC ? 1.2 : 1}
              />
              {line.showLabel && (
                <text
                  x={PAD_LEFT - 6}
                  y={line.y + 3}
                  textAnchor="end"
                  fill={
                    line.isOctaveC
                      ? 'rgba(226, 232, 240, 0.92)'
                      : 'rgba(148, 163, 184, 0.8)'
                  }
                  fontSize="10"
                >
                  {line.label}
                </text>
              )}
            </g>
          ))}

          {karaokeChart.bars.map((bar) => (
            <rect
              key={bar.key}
              x={bar.x}
              y={bar.y}
              width={bar.width}
              height={bar.height}
              rx={4}
              fill={bar.fill}
              stroke={bar.stroke}
              strokeWidth={bar.isCurrent ? 1.8 : 1.1}
            />
          ))}

          <line
            x1={karaokeChart.nowX}
            y1={PAD_TOP}
            x2={karaokeChart.nowX}
            y2={KARAOKE_H - PAD_BOTTOM}
            stroke="rgba(248, 250, 252, 0.82)"
            strokeWidth={1.6}
            strokeDasharray="4 3"
          />

          {karaokeChart.trailSegments.map((seg) => (
            <g key={seg.key}>
              <line
                x1={seg.x1}
                y1={seg.y1}
                x2={seg.x2}
                y2={seg.y2}
                stroke="rgba(15, 23, 42, 0.85)"
                strokeWidth={5.2}
                strokeLinecap="round"
              />
              <line
                x1={seg.x1}
                y1={seg.y1}
                x2={seg.x2}
                y2={seg.y2}
                stroke={seg.color}
                strokeWidth={3.2}
                strokeLinecap="round"
              />
            </g>
          ))}

          {karaokeChart.liveDot && (
            <circle
              cx={karaokeChart.liveDot.x}
              cy={karaokeChart.liveDot.y}
              r={4.8}
              fill={karaokeChart.liveDot.color}
              stroke="#0f172a"
              strokeWidth={1.6}
            />
          )}
        </svg>
      </div>
    );
  };

  const renderFreeBoard = () => (
    <div className="pitch-curve-box">
      {!isCompact && (
        <div className="pitch-curve-header">
          <span className="muted">
            {isListening
              ? 'Courbe de hauteur (4 s)'
              : 'Activez le micro pour afficher votre courbe'}
          </span>
          {scaleLabel && <span className="muted">Repères : {scaleLabel}</span>}
        </div>
      )}
      <svg
        className="pitch-curve-svg"
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        role="img"
        aria-label="Courbe de hauteur vocale en temps réel"
      >
        {chart.gridLines.map((line) => (
          <g key={line.midi}>
            <line
              x1={PAD_LEFT}
              y1={line.y}
              x2={SVG_W - PAD_RIGHT}
              y2={line.y}
              stroke={
                line.inScale
                  ? 'rgba(148, 163, 184, 0.28)'
                  : 'rgba(148, 163, 184, 0.1)'
              }
              strokeDasharray={line.inScale ? undefined : '3 4'}
              strokeWidth={1}
            />
            {line.showLabel && (
              <text
                x={PAD_LEFT - 6}
                y={line.y + 3}
                textAnchor="end"
                fill="rgba(148, 163, 184, 0.85)"
                fontSize="10"
              >
                {line.label}
              </text>
            )}
          </g>
        ))}

        {chart.segments.map((seg) => (
          <line
            key={seg.key}
            x1={seg.x1}
            y1={seg.y1}
            x2={seg.x2}
            y2={seg.y2}
            stroke={seg.color}
            strokeWidth={2.8}
            strokeLinecap="round"
          />
        ))}

        {chart.lastDot && (
          <circle
            cx={chart.lastDot.x}
            cy={chart.lastDot.y}
            r={4.2}
            fill={chart.lastDot.color}
          />
        )}
      </svg>
    </div>
  );

  if (isCompact) {
    return (
      <section className="pitch-panel is-compact">
        <div className="pitch-compact-bar">
          <div className="pitch-compact-info">
            <strong className="pitch-compact-title">
              {activeGuide ? activeGuide.label : 'Accordeur'}
            </strong>
            {activeGuide && (
              <span className={`karaoke-score-pill is-compact ${scoreClass}`}>
                {scorePercent !== null ? `${scorePercent} %` : '—'}
              </span>
            )}
          </div>

          <div className="pitch-compact-actions">
            {isSupported && (
              <button
                type="button"
                className={`btn guide-mini-btn ${
                  isListening ? 'btn-active' : 'btn-primary'
                }`}
                onClick={isListening ? stopListening : startListening}
              >
                {isListening ? <Square size={14} /> : <Activity size={14} />}
                {isListening ? 'Stop' : 'Micro'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost guide-mini-btn"
              onClick={onToggleCompact}
              aria-expanded={false}
              title="Afficher les réglages de justesse"
            >
              Options <ChevronDown size={15} />
            </button>
          </div>
        </div>

        {error && <p className="yt-error">{error}</p>}
        {activeGuide ? renderKaraokeBoard() : renderFreeBoard()}
      </section>
    );
  }

  return (
    <section className="pitch-panel">
      <div className="recorder-header">
        <div className="recorder-title-group">
          <strong>
            {activeGuide
              ? `Justesse Karaoké · ${activeGuide.label}`
              : 'Contrôle de justesse (Accordeur vocal)'}
          </strong>
          <span className="muted">
            {hasMusic
              ? 'Utilisez des écouteurs pour que le micro capte uniquement votre voix.'
              : 'Ajoutez une piste PBO ou YouTube pour synchroniser le mode karaoké.'}
          </span>
        </div>

        <div className="btn-row">
          {!activeGuide && (
            <>
              <select
                className="voice-lang-select"
                value={scaleRoot === null ? '' : String(scaleRoot)}
                onChange={(e) =>
                  setScaleRoot(
                    e.target.value === '' ? null : Number(e.target.value),
                  )
                }
                aria-label="Tonalité de la chanson"
              >
                <option value="">Gamme : Chromatique</option>
                {NOTES_FR.map((note, idx) => (
                  <option key={note} value={idx}>
                    Tonalité : {note}
                  </option>
                ))}
              </select>

              {scaleRoot !== null && (
                <select
                  className="voice-lang-select"
                  value={scaleMode}
                  onChange={(e) =>
                    setScaleMode(e.target.value as 'major' | 'minor')
                  }
                  aria-label="Mode de la gamme"
                >
                  <option value="minor">Mineur</option>
                  <option value="major">Majeur</option>
                </select>
              )}
            </>
          )}

          {isSupported ? (
            <button
              type="button"
              className={`btn recorder-main-btn ${
                isListening ? 'btn-active' : 'btn-primary'
              }`}
              onClick={isListening ? stopListening : startListening}
            >
              {isListening ? (
                <>
                  <Square size={16} /> Arrêter
                </>
              ) : (
                <>
                  <Activity size={16} /> Activer le micro
                </>
              )}
            </button>
          ) : (
            <span className="muted">
              Analyse audio non prise en charge par ce navigateur.
            </span>
          )}

          <button
            type="button"
            className="btn btn-ghost"
            onClick={onToggleCompact}
            aria-expanded={true}
            title="Replier le menu et garder le tableau de notes visible"
          >
            Réduire <ChevronUp size={16} />
          </button>
        </div>
      </div>

      {/* Barre des guides vocaux (Sopranes, Hommes, Femmes…) */}
      <div className="guide-bar">
        <div className="guide-chips-row">
          <button
            type="button"
            className={`guide-chip-btn ${activeGuide === null ? 'is-selected' : ''}`}
            onClick={() => {
              setSelectedGuideId(null);
              resetKaraokeSession();
            }}
          >
            Accordeur libre
          </button>

          {pitchGuides.map((guide) => {
            const isSelected = activeGuide?.id === guide.id;
            return (
              <div
                key={guide.id}
                className={`loop-chip ${isSelected ? 'is-selected' : ''}`}
              >
                <button
                  type="button"
                  className="loop-chip-select"
                  onClick={() => {
                    setSelectedGuideId(guide.id);
                    resetKaraokeSession();
                  }}
                >
                  <span className="loop-chip-label">{guide.label}</span>
                  <span className="muted guide-note-count">
                    {guide.notes.length} notes
                  </span>
                </button>
                <button
                  type="button"
                  className="loop-chip-delete"
                  onClick={() => {
                    if (selectedGuideId === guide.id) {
                      const remaining = pitchGuides.filter(
                        (g) => g.id !== guide.id,
                      );
                      setSelectedGuideId(remaining[0]?.id ?? null);
                      resetKaraokeSession();
                    }
                    onDeletePitchGuide(guide.id);
                  }}
                  title={`Supprimer le guide ${guide.label}`}
                  aria-label={`Supprimer le guide ${guide.label}`}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>

        <div className="guide-import-row">
          <input
            type="text"
            className="guide-label-input"
            placeholder="Nom de la voix (ex. Sopranes, Hommes…)"
            value={guideLabelInput}
            onChange={(e) => setGuideLabelInput(e.target.value)}
            disabled={isAnalyzing}
          />
          <select
            className="voice-lang-select guide-range-select"
            value={voiceRange}
            onChange={(e) => setVoiceRange(e.target.value as VoiceRangeId)}
            disabled={isAnalyzing}
            aria-label="Tessiture de la voix témoin"
          >
            {VOICE_RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <label className="btn btn-ghost file-btn guide-upload-btn">
            <Upload size={15} />
            {isAnalyzing ? 'Analyse en cours…' : '+ Guide vocal (MP3)'}
            <input
              type="file"
              className="sr-only"
              onChange={handleImportGuide}
              disabled={isAnalyzing}
            />
          </label>
          <button
            type="button"
            className="btn btn-ghost guide-upload-btn"
            disabled={!audioFile || isAnalyzing}
            onClick={handleUseCurrentMusic}
            title={
              audioFile
                ? `Extraire le guide vocal depuis « ${audioFile.name} »`
                : 'Importez un fichier audio dans la scène pour utiliser cette option'
            }
          >
            <Music size={15} /> Même musique
          </button>
        </div>

        {guideError && <p className="yt-error">{guideError}</p>}
      </div>

      {activeGuide && karaokeChart && (
        <div className="karaoke-section">
          <div className="karaoke-controls-row">
            <div className="octave-option-group">
              <button
                type="button"
                className={`btn guide-mini-btn ${ignoreOctave ? 'btn-active' : 'btn-ghost'}`}
                onClick={() => setIgnoreOctave((prev) => !prev)}
                aria-pressed={ignoreOctave}
              >
                Octave libre : {ignoreOctave ? 'ON' : 'OFF'}
              </button>
              <span className="muted octave-hint">
                Octave libre convient si la musique n'est pas spécifiquement
                pour homme ou femme.
              </span>
            </div>

            <div className="btn-row">
              <span className={`karaoke-score-pill ${scoreClass}`}>
                Justesse : {scorePercent !== null ? `${scorePercent} %` : '—'}
              </span>
              {score.total > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost guide-mini-btn"
                  onClick={resetKaraokeSession}
                  title="Remettre le score à zéro"
                >
                  <RotateCcw size={14} />
                </button>
              )}
            </div>
          </div>

          {renderKaraokeBoard()}
        </div>
      )}

      {error && <p className="yt-error">{error}</p>}

      {isListening && (
        <>
          <div className="pitch-readout">
            <div className="pitch-note-box">
              <span
                className={`pitch-note-main ${
                  pitch
                    ? targetComparison
                      ? targetComparison.verdict === 'in-tune'
                        ? 'is-in-tune'
                        : targetComparison.verdict === 'close'
                          ? 'is-flat'
                          : 'is-out-of-scale'
                      : pitchInScale
                        ? `is-${pitch.status}`
                        : 'is-out-of-scale'
                    : ''
                }`}
              >
                {pitch ? `${pitch.noteFr}${pitch.octave}` : '—'}
              </span>
              <span className="muted pitch-note-sub">
                {pitch
                  ? `${pitch.noteIntl}${pitch.octave} • ${Math.round(pitch.frequency)} Hz`
                  : 'En attente de son'}
              </span>
            </div>

            <div className="pitch-meter">
              <div className="pitch-gauge-labels">
                <span>♭ Bas</span>
                <span>Juste</span>
                <span>Haut ♯</span>
              </div>

              <div className="pitch-gauge-track">
                <div className="pitch-gauge-center-zone" />
                <div className="pitch-gauge-center-line" />
                {pitch && (
                  <div
                    className={`pitch-gauge-needle is-${pitch.status}`}
                    style={{ left: `${needlePercent}%` }}
                  />
                )}
              </div>

              <div className="pitch-status-row">
                <span
                  className={`pitch-status-pill ${pitch ? `is-${pitch.status}` : ''}`}
                >
                  {statusText}
                </span>
                {!activeGuide && pitch && scaleLabel && (
                  <span
                    className={`pitch-status-pill ${
                      pitchInScale ? 'is-in-tune' : 'is-out-of-scale'
                    }`}
                  >
                    {pitchInScale
                      ? `Dans la gamme (${scaleLabel})`
                      : `Hors gamme (${scaleLabel})`}
                  </span>
                )}
              </div>
            </div>
          </div>

          {!activeGuide && renderFreeBoard()}
        </>
      )}
    </section>
  );
}