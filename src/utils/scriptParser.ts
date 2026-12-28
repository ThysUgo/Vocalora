import type { ScriptLine } from '../types/script';
import { joinSingers, splitSingers } from './roles';

// Reconnaît "CLAIRE : Bonjour", "Le Maire : Silence" et les multi-chanteurs "MARIE + PAUL : Refrain"
const SINGLE_CHARACTER_PATTERN =
  "[A-ZÀ-ÖØ-ÞŒŸ][A-ZÀ-ÖØ-ÞŒŸa-zà-öø-ÿœ0-9'-]*(?:\\s+[A-ZÀ-ÖØ-ÞŒŸa-zà-öø-ÿœ0-9'-]+){0,2}";
const CHARACTER_LINE_REGEX = new RegExp(
  `^(${SINGLE_CHARACTER_PATTERN}(?:\\s*\\+\\s*${SINGLE_CHARACTER_PATTERN})*)\\s*:\\s*(.*)$`,
);
const STAGE_DIRECTION_REGEX = /\(([^)]+)\)/g;

function extractDirections(raw: string): { spoken: string; directions: string[] } {
  const directions: string[] = [];
  const spoken = raw
    .replace(STAGE_DIRECTION_REGEX, (_, dir: string) => {
      directions.push(dir.trim());
      return '';
    })
    .replace(/\s+/g, ' ')
    .trim();

  return { spoken, directions };
}

export function parseScript(rawText: string): {
  lines: ScriptLine[];
  characters: string[];
} {
  const lines: ScriptLine[] = [];
  const characterSet = new Set<string>();
  let nextId = 1;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const match = trimmed.match(CHARACTER_LINE_REGEX);
    if (match) {
      const singers = splitSingers(match[1]);
      const character = joinSingers(singers);
      const { spoken, directions } = extractDirections(match[2].trim());

      for (const singer of singers) {
        characterSet.add(singer);
      }
      lines.push({
        id: nextId++,
        character,
        text: spoken,
        stageDirection: directions.length > 0 ? directions.join(' — ') : undefined,
        isDifficult: false,
      });
    } else if (lines.length > 0) {
      // Continuation line for the previous character
      const previous = lines[lines.length - 1];
      const { spoken, directions } = extractDirections(trimmed);
      if (spoken) {
        previous.text = previous.text ? `${previous.text} ${spoken}` : spoken;
      }
      if (directions.length > 0) {
        const extra = directions.join(' — ');
        previous.stageDirection = previous.stageDirection
          ? `${previous.stageDirection} — ${extra}`
          : extra;
      }
    }
  }
  if (lines.length === 0) {
    for (const rawLine of rawText.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const { spoken, directions } = extractDirections(trimmed);
      if (!spoken && directions.length === 0) continue;
      lines.push({
        id: nextId++,
        character: 'CHANT',
        text: spoken,
        stageDirection: directions.length > 0 ? directions.join(' — ') : undefined,
        isDifficult: false,
      });
    }
    if (lines.length > 0) {
      characterSet.add('CHANT');
    }
  }

  return {
    lines,
    characters: Array.from(characterSet),
  };
}