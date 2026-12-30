import { createSceneId, type GuideNote, type PitchGuide } from './storage';

export type VoiceRangeId = 'auto' | 'low' | 'high';

export const VOICE_RANGES: {
  id: VoiceRangeId;
  label: string;
  minFreq: number;
  maxFreq: number;
}[] = [
  { id: 'auto', label: 'Tessiture : Auto', minFreq: 85, maxFreq: 900 },
  { id: 'low', label: 'Hommes / Graves', minFreq: 75, maxFreq: 420 },
  { id: 'high', label: 'Femmes / Sopranes', minFreq: 160, maxFreq: 1050 },
];

export interface YinOptions {
  minFreq?: number;
  maxFreq?: number;
  minRms?: number;
  yinThreshold?: number;
}

export function detectPitchYIN(
  buffer: Float32Array,
  sampleRate: number,
  options: YinOptions = {},
): number | null {
  const minFreq = options.minFreq ?? 75;
  const maxFreq = options.maxFreq ?? 1100;
  const minRms = options.minRms ?? 0.015;
  const yinThreshold = options.yinThreshold ?? 0.15;

  let rmsSum = 0;
  for (let i = 0; i < buffer.length; i++) {
    rmsSum += buffer[i] * buffer[i];
  }
  const rms = Math.sqrt(rmsSum / buffer.length);
  if (rms < minRms) return null;

  const halfSize = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(halfSize - 1, Math.floor(sampleRate / minFreq));
  if (maxTau <= minTau) return null;

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < halfSize; j++) {
      const delta = buffer[j] - buffer[j + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmnd[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmnd[tau] < yinThreshold) {
      while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) {
        tau += 1;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) return null;

  let betterTau = tauEstimate;
  if (tauEstimate > minTau && tauEstimate < maxTau) {
    const s0 = cmnd[tauEstimate - 1];
    const s1 = cmnd[tauEstimate];
    const s2 = cmnd[tauEstimate + 1];
    const denom = 2 * (s0 - 2 * s1 + s2);
    if (denom > 1e-12) {
      const shift = Math.max(-0.5, Math.min(0.5, (s0 - s2) / denom));
      betterTau = tauEstimate + shift;
    }
  }

  const frequency = sampleRate / betterTau;
  if (!Number.isFinite(frequency) || frequency < minFreq || frequency > maxFreq) {
    return null;
  }
  return frequency;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function highPassFilter(input: Float32Array, sampleRate: number, cutoffHz = 70): Float32Array {
  const out = new Float32Array(input.length);
  if (input.length === 0) return out;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);
  out[0] = input[0];
  for (let i = 1; i < input.length; i++) {
    out[i] = alpha * (out[i - 1] + input[i] - input[i - 1]);
  }
  return out;
}

function stripExtension(name: string): string {
  const cleaned = name.replace(/\.[^.]+$/, '').trim();
  return cleaned || 'Guide vocal';
}

export async function extractPitchGuideFromAudio(
  file: File,
  options: { label?: string; range?: VoiceRangeId } = {},
): Promise<PitchGuide> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("L'analyse audio n'est pas prise en charge par ce navigateur.");
  }

  const rangeSpec =
    VOICE_RANGES.find((r) => r.id === (options.range ?? 'auto')) ?? VOICE_RANGES[0];

  const ctx = new AudioCtx();
  let audioBuffer: AudioBuffer;
  try {
    const arrayBuffer = await file.arrayBuffer();
    audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    throw new Error(
      `Impossible de décoder « ${file.name} ». Utilisez un fichier audio MP3, MPEG, M4A ou WAV standard.`,
    );
  } finally {
    ctx.close().catch(() => {});
  }

  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const channels = audioBuffer.numberOfChannels;

  const mono = new Float32Array(length);
  for (let ch = 0; ch < channels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] / channels;
    }
  }

  const filtered = highPassFilter(mono, sampleRate, 70);
  const hopSec = 0.025;
  const hopSize = Math.max(1, Math.round(sampleRate * hopSec));
  const windowSize = sampleRate > 50000 ? 4096 : 2048;

  const rawMidi: (number | null)[] = [];
  for (let offset = 0; offset + windowSize <= filtered.length; offset += hopSize) {
    const frame = filtered.subarray(offset, offset + windowSize);
    const freq = detectPitchYIN(frame, sampleRate, {
      minFreq: rangeSpec.minFreq,
      maxFreq: rangeSpec.maxFreq,
      minRms: 0.018,
      yinThreshold: 0.12,
    });
    rawMidi.push(freq !== null ? 69 + 12 * Math.log2(freq / 440) : null);
  }

  // Filtre médian (5 fenêtres, >= 3 voisées) : élimine claps et pics isolés
  const smoothed: (number | null)[] = rawMidi.map((_, idx) => {
    const neighbors: number[] = [];
    for (let k = Math.max(0, idx - 2); k <= Math.min(rawMidi.length - 1, idx + 2); k++) {
      const val = rawMidi[k];
      if (val !== null) neighbors.push(val);
    }
    return neighbors.length >= 3 ? median(neighbors) : null;
  });

  // Regroupement en notes stables (>= 90 ms)
  const rawNotes: GuideNote[] = [];
  let segStart = -1;
  let segValues: number[] = [];

  const flushSegment = (endIndex: number) => {
    if (segStart === -1 || segValues.length === 0) return;
    const start = segStart * hopSec;
    const end = endIndex * hopSec;
    if (end - start >= 0.09) {
      rawNotes.push({
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
        midi: Math.round(median(segValues)),
      });
    }
    segStart = -1;
    segValues = [];
  };

  for (let i = 0; i < smoothed.length; i++) {
    const val = smoothed[i];
    if (val === null) {
      flushSegment(i);
      continue;
    }
    if (segStart === -1) {
      segStart = i;
      segValues = [val];
      continue;
    }
    const refMidi = median(segValues);
    if (Math.abs(val - refMidi) <= 0.65) {
      segValues.push(val);
    } else {
      flushSegment(i);
      segStart = i;
      segValues = [val];
    }
  }
  flushSegment(smoothed.length);

  // Fusionne deux fragments identiques séparés par une micro-coupure (< 60 ms)
  const notes: GuideNote[] = [];
  for (const note of rawNotes) {
    const prev = notes[notes.length - 1];
    if (prev && prev.midi === note.midi && note.start - prev.end <= 0.06) {
      prev.end = note.end;
    } else {
      notes.push({ ...note });
    }
  }

  if (notes.length === 0) {
    throw new Error(
      'Aucune mélodie vocale claire détectée dans ce fichier. Essayez une autre tessiture ou une piste plus isolée.',
    );
  }

  const label = options.label?.trim() || stripExtension(file.name);

  return {
    id: createSceneId(),
    label,
    sourceName: file.name,
    offsetSec: 0,
    transposeSemitones: 0,
    notes,
  };
}

export function findActiveGuideNote(
  notes: GuideNote[],
  time: number,
): GuideNote | null {
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (time >= note.start && time <= note.end) return note;
    if (note.start > time) break;
  }
  return null;
}

export function foldMidiToTarget(sungMidi: number, referenceMidi: number): number {
  const diff = ((((sungMidi - referenceMidi) % 12) + 18) % 12) - 6;
  return referenceMidi + diff;
}

export function comparePitchToTarget(
  sungMidi: number,
  targetMidi: number,
  ignoreOctave: boolean,
): { diffCents: number; verdict: 'in-tune' | 'close' | 'off' } {
  const effectiveSung = ignoreOctave
    ? foldMidiToTarget(sungMidi, targetMidi)
    : sungMidi;
  const diffCents = Math.round((effectiveSung - targetMidi) * 100);
  const abs = Math.abs(diffCents);
  const verdict = abs <= 35 ? 'in-tune' : abs <= 75 ? 'close' : 'off';
  return { diffCents, verdict };
}