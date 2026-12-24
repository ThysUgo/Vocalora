export type MaskLevel = 'none' | 'half' | 'initials' | 'full';

export interface ScriptLine {
  id: number;
  character: string;
  text: string;
  stageDirection?: string;
  isDifficult: boolean;
  /** Réglage « Moi / Pas moi » propre à cette bulle. Si absent, on suit le rôle du personnage. */
  mine?: boolean;
  startTime?: number;
}