export type MaskLevel = 'none' | 'half' | 'initials' | 'full';

export const SYMBOL_IDS = [
  'breath',
  'pause',
  'up',
  'down',
  'loud',
  'soft',
  'hold',
  'accent',
  'look',
  'move',
  'emotion',
] as const;

export type SymbolId = (typeof SYMBOL_IDS)[number];

/** Symboles posés sous les mots d'une réplique : { "indexDuMot": ["breath", "up"] } */
export type LineAnnotations = Record<string, SymbolId[]>;

export interface ScriptLine {
  id: number;
  character: string;
  text: string;
  stageDirection?: string;
  isDifficult: boolean;
  /** Réglage « Moi / Pas moi » propre à cette bulle. Si absent, on suit le rôle du personnage. */
  mine?: boolean;
  annotations?: LineAnnotations;
  startTime?: number;
}