export type MaskLevel = 'none' | 'half' | 'initials' | 'full';

export interface ScriptLine {
  id: number;
  character: string;
  text: string;
  stageDirection?: string;
  isDifficult: boolean;
  startTime?: number;
}