import { useMemo, useState } from 'react';
import { Activity, Square } from 'lucide-react';
import { usePitchDetector } from '../hooks/usePitchDetector';

interface PitchMonitorProps {
  hasMusic: boolean;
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
const PAD_LEFT = 40;
const PAD_RIGHT = 10;
const PAD_TOP = 14;
const PAD_BOTTOM = 14;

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
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTES_FR[noteIndex]}${octave}`;
}

export function PitchMonitor({ hasMusic }: PitchMonitorProps) {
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

  const pitchInScale = pitch
    ? isNoteInScale(pitch.noteIndex, scaleRoot, scaleMode)
    : true;

  const needlePercent = pitch
    ? Math.max(0, Math.min(100, ((pitch.cents + 50) / 100) * 100))
    : 50;

  const statusText = !pitch
    ? 'Chantez une note tenue…'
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

    let minMidi = 57; // La3
    let maxMidi = 69; // La4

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

  const scaleLabel =
    scaleRoot !== null
      ? `${NOTES_FR[scaleRoot]} ${scaleMode === 'major' ? 'majeur' : 'mineur'}`
      : null;

  return (
    <section className="pitch-panel">
      <div className="recorder-header">
        <div className="recorder-title-group">
          <strong>Contrôle de justesse (Accordeur vocal)</strong>
          <span className="muted">
            {hasMusic
              ? 'Utilisez des écouteurs pour que le micro capte uniquement votre voix.'
              : 'Affiche la note chantée, sa courbe de stabilité et sa tonalité.'}
          </span>
        </div>

        <div className="btn-row">
          <select
            className="voice-lang-select"
            value={scaleRoot === null ? '' : String(scaleRoot)}
            onChange={(e) =>
              setScaleRoot(e.target.value === '' ? null : Number(e.target.value))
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

      {error && <p className="yt-error">{error}</p>}

      {isListening && (
        <>
          <div className="pitch-readout">
            <div className="pitch-note-box">
              <span
                className={`pitch-note-main ${
                  pitch
                    ? pitchInScale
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
                {pitch && scaleLabel && (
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
        </>
      )}
    </section>
  );
}