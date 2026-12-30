import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, RotateCcw, Square, Upload, X } from 'lucide-react';
import { usePitchDetector } from '../hooks/usePitchDetector';
import type { PitchGuide } from '../utils/storage';

export type VoiceRangeId =
  | 'auto'
  | 'bass'
  | 'baritone'
  | 'tenor'
  | 'alto'
  | 'mezzo-soprano'
  | 'soprano';

export const VOICE_RANGES: { id: VoiceRangeId; label: string }[] = [
  { id: 'auto', label: 'Automatique' },
  { id: 'bass', label: 'Basse' },
  { id: 'baritone', label: 'Baryton' },
  { id: 'tenor', label: 'Ténor' },
  { id: 'alto', label: 'Alto' },
  { id: 'mezzo-soprano', label: 'Mezzo-soprano' },
  { id: 'soprano', label: 'Soprano' },
];

function comparePitchToTarget(
  pitchMidi: number,
  targetMidi: number,
  ignoreOctave: boolean,
): {
  verdict: 'in-tune' | 'close' | 'off';
  diffCents: number;
} {
  let diff = pitchMidi - targetMidi;
  if (ignoreOctave) diff -= 12 * Math.round(diff / 12);
  const diffCents = Math.round(diff * 100);
  const cents = Math.abs(diffCents);
  return {
    verdict: cents <= 25 ? 'in-tune' : cents <= 50 ? 'close' : 'off',
    diffCents,
  };
}

function foldMidiToTarget(pitchMidi: number, targetMidi: number): number {
  return pitchMidi - 12 * Math.round((pitchMidi - targetMidi) / 12);
}

function findActiveGuideNote(
  notes: PitchGuide['notes'],
  time: number,
): PitchGuide['notes'][number] | null {
  return notes.find((note) => time >= note.start && time <= note.end) ?? null;
}

async function extractPitchGuideFromAudio(
  file: Blob,
  options: { label: string; range: VoiceRangeId },
): Promise<PitchGuide> {
  const AudioContextClass =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextClass) {
    throw new Error('Analyse audio non prise en charge par ce navigateur.');
  }

  const context = new AudioContextClass();
  try {
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    const channel = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const frameSize = 2048;
    const hopSize = 1024;

    const frequencyAtFrame = (start: number): number | null => {
      let rms = 0;
      for (let i = 0; i < frameSize; i++) {
        const value = channel[start + i] ?? 0;
        rms += value * value;
      }
      rms = Math.sqrt(rms / frameSize);
      if (rms < 0.012) return null;

      let bestOffset = -1;
      let bestCorrelation = 0;
      for (let offset = 42; offset <= Math.min(1000, frameSize / 2); offset++) {
        let correlation = 0;
        let normA = 0;
        let normB = 0;
        for (let i = 0; i < frameSize - offset; i++) {
          const a = channel[start + i] ?? 0;
          const b = channel[start + i + offset] ?? 0;
          correlation += a * b;
          normA += a * a;
          normB += b * b;
        }
        const score = correlation / Math.sqrt(normA * normB || 1);
        if (score > bestCorrelation) {
          bestCorrelation = score;
          bestOffset = offset;
        }
      }
      if (bestOffset < 0 || bestCorrelation < 0.75) return null;
      return sampleRate / bestOffset;
    };

    const raw: { start: number; end: number; midi: number }[] = [];
    let current: { start: number; end: number; midi: number } | null = null;

    for (let start = 0; start + frameSize <= channel.length; start += hopSize) {
      const frequency = frequencyAtFrame(start);
      const time = start / sampleRate;
      const midi = frequency
        ? 69 + 12 * Math.log2(Math.max(20, frequency) / 440)
        : null;

      if (midi === null || midi < 36 || midi > 96) {
        if (current) {
          raw.push(current);
          current = null;
        }
        continue;
      }

      const rounded = Math.round(midi);
      if (current && Math.abs(current.midi - rounded) <= 1) {
        current.end = time + frameSize / sampleRate;
      } else {
        if (current) raw.push(current);
        current = { start: time, end: time + frameSize / sampleRate, midi: rounded };
      }
    }
    if (current) raw.push(current);

    const notes = raw
      .filter((note) => note.end - note.start >= 0.08)
      .map((note) => ({ ...note })) as PitchGuide['notes'];

    if (notes.length === 0) {
      throw new Error('Aucune note chantée détectée dans ce fichier.');
    }

    return {
      id: crypto.randomUUID?.() ?? `guide-${Date.now()}`,
      label: options.label.trim() || 'Guide vocal',
      offsetSec: 0,
      transposeSemitones: 0,
      notes,
    } as PitchGuide;
  } finally {
    await context.close();
  }
}

export type PitchGuideUpdate = Partial<
  Pick<PitchGuide, 'label' | 'offsetSec' | 'transposeSemitones'>
>;

interface PitchMonitorProps {
  hasMusic: boolean;
  audioTime: number;
  audioPlaying: boolean;
  pitchGuides: PitchGuide[];
  onAddPitchGuide: (guide: PitchGuide) => void;
  onUpdatePitchGuide: (id: string, updates: PitchGuideUpdate) => void;
  onDeletePitchGuide: (id: string) => void;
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

const MAJOR_INTERVALS = new Set([0, 2, 4, 5, 7, 9, 11]);
const MINOR_INTERVALS = new Set([0, 2, 3, 5, 7, 8, 10]);

const CURVE_SLOTS = 80;
const SVG_W = 420;
const SVG_H = 148;
const KARAOKE_H = 172;
const PAD_LEFT = 40;
const PAD_RIGHT = 10;
const PAD_TOP = 14;
const PAD_BOTTOM = 14;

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

function verdictColor(verdict: 'in-tune' | 'close' | 'off'): string {
  if (verdict === 'in-tune') return '#22c55e';
  if (verdict === 'close') return '#f59e0b';
  return '#f87171';
}

export function PitchMonitor({
  hasMusic,
  audioTime,
  audioPlaying,
  pitchGuides,
  onAddPitchGuide,
  onUpdatePitchGuide,
  onDeletePitchGuide,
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

  const guideTime = activeGuide ? audioTime + activeGuide.offsetSec : 0;

  const resetKaraokeSession = () => {
    setTrail([]);
    setScore({ points: 0, total: 0 });
  };

  // Suivi karaoké : remet à zéro si la musique rembobine (ex. redémarrage de boucle) et calcule le score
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

    const currentGuideTime = audioTime + activeGuide.offsetSec;
    const targetNote = findActiveGuideNote(activeGuide.notes, currentGuideTime);
    const targetMidi = targetNote
      ? targetNote.midi + activeGuide.transposeSemitones
      : null;

    const verdict: 'in-tune' | 'close' | 'off' =
      targetMidi !== null
        ? comparePitchToTarget(pitch.midiFloat, targetMidi, ignoreOctave).verdict
        : 'close';

    const plottedMidi =
      ignoreOctave && targetMidi !== null
        ? foldMidiToTarget(pitch.midiFloat, targetMidi)
        : pitch.midiFloat;

    setTrail((prevTrail) => {
      const minKeep = currentGuideTime - WINDOW_PAST_SEC - 0.5;
      const next = prevTrail.filter(
        (p) => p.time >= minKeep && p.time <= currentGuideTime + 0.5,
      );
      next.push({ time: currentGuideTime, midi: plottedMidi, verdict });
      return next.length > 180 ? next.slice(next.length - 180) : next;
    });

    if (targetNote && currentGuideTime - targetNote.start >= ATTACK_GRACE_SEC) {
      const gain = verdict === 'in-tune' ? 1 : verdict === 'close' ? 0.5 : 0;
      setScore((prevScore) => ({
        points: prevScore.points + gain,
        total: prevScore.total + 1,
      }));
    }
  }, [activeGuide, audioTime, audioPlaying, isListening, pitch, ignoreOctave]);

  const handleImportGuide = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;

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

  const activeTargetNote = activeGuide
    ? findActiveGuideNote(activeGuide.notes, guideTime)
    : null;
  const activeTargetMidi =
    activeGuide && activeTargetNote
      ? activeTargetNote.midi + activeGuide.transposeSemitones
      : null;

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
    const winStart = guideTime - WINDOW_PAST_SEC;
    const winEnd = guideTime + WINDOW_FUTURE_SEC;
    const transpose = activeGuide.transposeSemitones;

    const visibleNotes = activeGuide.notes.filter(
      (n) => n.end >= winStart && n.start <= winEnd,
    );

    const rangeSource =
      visibleNotes.length > 0 ? visibleNotes : activeGuide.notes.slice(0, 24);

    let rawMin = 57;
    let rawMax = 69;
    if (rangeSource.length > 0) {
      rawMin = rangeSource[0].midi + transpose;
      rawMax = rawMin;
      for (const n of rangeSource) {
        const m = n.midi + transpose;
        if (m < rawMin) rawMin = m;
        if (m > rawMax) rawMax = m;
      }
    }

    const center = (rawMin + rawMax) / 2;
    const halfSpan = Math.max(5, (rawMax - rawMin) / 2 + 2);
    const minMidi = Math.floor(center - halfSpan);
    const maxMidi = Math.ceil(center + halfSpan);
    const span = Math.max(1, maxMidi - minMidi);
    const labelStep = span > 14 ? 2 : 1;

    const xForTime = (t: number) =>
      PAD_LEFT + ((t - winStart) / totalWindow) * plotW;
    const yForMidi = (midi: number) =>
      PAD_TOP + ((maxMidi - midi) / span) * plotH;
    const nowX = xForTime(guideTime);
    const barHeight = Math.max(8, Math.min(16, (plotH / span) * 0.72));

    const gridLines: {
      midi: number;
      y: number;
      label: string;
      showLabel: boolean;
    }[] = [];
    for (let midi = minMidi; midi <= maxMidi; midi++) {
      gridLines.push({
        midi,
        y: yForMidi(midi),
        label: midiToLabelFr(midi),
        showLabel: (midi - minMidi) % labelStep === 0,
      });
    }

    const bars = visibleNotes.map((note, idx) => {
      const x1 = Math.max(PAD_LEFT, xForTime(note.start));
      const x2 = Math.min(SVG_W - PAD_RIGHT, xForTime(note.end));
      const midi = note.midi + transpose;
      const isCurrent = guideTime >= note.start && guideTime <= note.end;
      return {
        key: `${note.start}-${idx}`,
        x: x1,
        width: Math.max(3, x2 - x1),
        y: yForMidi(midi) - barHeight / 2,
        height: barHeight,
        label: midiToLabelFr(midi),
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
  }, [activeGuide, guideTime, trail]);

  const scaleLabel =
    scaleRoot !== null
      ? `${NOTES_FR[scaleRoot]} ${scaleMode === 'major' ? 'majeur' : 'mineur'}`
      : null;

  const scorePercent =
    score.total > 0 ? Math.round((score.points / score.total) * 100) : null;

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
        </div>

        {guideError && <p className="yt-error">{guideError}</p>}
      </div>

      {activeGuide && karaokeChart && (
        <div className="karaoke-section">
          <div className="karaoke-controls-row">
            <div className="btn-row">
              <span className="muted guide-ctrl-label">Décalage :</span>
              <button
                type="button"
                className="btn btn-ghost guide-mini-btn"
                onClick={() =>
                  onUpdatePitchGuide(activeGuide.id, {
                    offsetSec:
                      Math.round((activeGuide.offsetSec - 0.1) * 10) / 10,
                  })
                }
              >
                -0,1 s
              </button>
              <span className="guide-ctrl-val">
                {activeGuide.offsetSec >= 0
                  ? `+${activeGuide.offsetSec.toFixed(1)} s`
                  : `${activeGuide.offsetSec.toFixed(1)} s`}
              </span>
              <button
                type="button"
                className="btn btn-ghost guide-mini-btn"
                onClick={() =>
                  onUpdatePitchGuide(activeGuide.id, {
                    offsetSec:
                      Math.round((activeGuide.offsetSec + 0.1) * 10) / 10,
                  })
                }
              >
                +0,1 s
              </button>
            </div>

            <div className="btn-row">
              <span className="muted guide-ctrl-label">Transpo :</span>
              <button
                type="button"
                className="btn btn-ghost guide-mini-btn"
                disabled={activeGuide.transposeSemitones <= -12}
                onClick={() =>
                  onUpdatePitchGuide(activeGuide.id, {
                    transposeSemitones: activeGuide.transposeSemitones - 1,
                  })
                }
              >
                -1
              </button>
              <span className="guide-ctrl-val">
                {activeGuide.transposeSemitones > 0
                  ? `+${activeGuide.transposeSemitones}`
                  : activeGuide.transposeSemitones}{' '}
                st
              </span>
              <button
                type="button"
                className="btn btn-ghost guide-mini-btn"
                disabled={activeGuide.transposeSemitones >= 12}
                onClick={() =>
                  onUpdatePitchGuide(activeGuide.id, {
                    transposeSemitones: activeGuide.transposeSemitones + 1,
                  })
                }
              >
                +1
              </button>
            </div>

            <button
              type="button"
              className={`btn guide-mini-btn ${ignoreOctave ? 'btn-active' : 'btn-ghost'}`}
              onClick={() => setIgnoreOctave((prev) => !prev)}
              title="Permet de chanter à l'octave supérieure ou inférieure sans être compté faux"
            >
              Octave libre : {ignoreOctave ? 'ON' : 'OFF'}
            </button>

            <div className="btn-row">
              <span
                className={`karaoke-score-pill ${
                  scorePercent === null
                    ? ''
                    : scorePercent >= 75
                      ? 'is-good'
                      : scorePercent >= 50
                        ? 'is-mid'
                        : 'is-low'
                }`}
              >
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

          <div className="pitch-curve-box">
            <div className="pitch-curve-header">
              <span className="muted">
                {activeTargetMidi !== null
                  ? `Note cible : ${midiToLabelFr(activeTargetMidi)}`
                  : hasMusic && !audioPlaying
                    ? 'Lancez la musique pour faire défiler les notes cibles'
                    : 'Silence / passage instrumental'}
              </span>
              <span className="muted">
                {isListening ? 'Micro actif' : 'Activez le micro pour noter'}
              </span>
            </div>

            <svg
              className="pitch-curve-svg karaoke-svg"
              viewBox={`0 0 ${SVG_W} ${KARAOKE_H}`}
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
                    stroke="rgba(148, 163, 184, 0.16)"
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

              {karaokeChart.bars.map((bar) => (
                <g key={bar.key}>
                  <rect
                    x={bar.x}
                    y={bar.y}
                    width={bar.width}
                    height={bar.height}
                    rx={4}
                    fill={
                      bar.isCurrent
                        ? 'rgba(59, 130, 246, 0.55)'
                        : 'rgba(99, 102, 241, 0.28)'
                    }
                    stroke={bar.isCurrent ? '#93c5fd' : '#818cf8'}
                    strokeWidth={bar.isCurrent ? 1.6 : 1}
                  />
                  {bar.width >= 26 && (
                    <text
                      x={bar.x + 5}
                      y={bar.y + bar.height / 2 + 3}
                      fill="#e2e8f0"
                      fontSize="9"
                      fontWeight="600"
                    >
                      {bar.label}
                    </text>
                  )}
                </g>
              ))}

              <line
                x1={karaokeChart.nowX}
                y1={PAD_TOP}
                x2={karaokeChart.nowX}
                y2={KARAOKE_H - PAD_BOTTOM}
                stroke="rgba(248, 250, 252, 0.75)"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />

              {karaokeChart.trailSegments.map((seg) => (
                <line
                  key={seg.key}
                  x1={seg.x1}
                  y1={seg.y1}
                  x2={seg.x2}
                  y2={seg.y2}
                  stroke={seg.color}
                  strokeWidth={3}
                  strokeLinecap="round"
                />
              ))}

              {karaokeChart.liveDot && (
                <circle
                  cx={karaokeChart.liveDot.x}
                  cy={karaokeChart.liveDot.y}
                  r={4.5}
                  fill={karaokeChart.liveDot.color}
                />
              )}
            </svg>
          </div>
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

          {!activeGuide && (
            <div className="pitch-curve-box">
              <div className="pitch-curve-header">
                <span className="muted">Courbe de hauteur (4 s)</span>
                {scaleLabel && (
                  <span className="muted">Repères : {scaleLabel}</span>
                )}
              </div>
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
          )}
        </>
      )}
    </section>
  );
}