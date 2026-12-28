import type { ScriptLine } from '../types/script';

/** Découpe "MARIE + PAUL" en ["MARIE", "PAUL"] sans doublons. */
export function splitSingers(character: string): string[] {
  const parts = character
    .split('+')
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

/** Reformate ["MARIE", "PAUL"] en "MARIE + PAUL". */
export function joinSingers(singers: string[]): string {
  return Array.from(
    new Set(singers.map((s) => s.trim().toUpperCase()).filter(Boolean)),
  ).join(' + ');
}

/** Vrai si au moins un chanteur de la ligne fait partie des rôles de l'utilisateur. */
export function isMineByRole(line: ScriptLine, userRoles: string[]): boolean {
  return splitSingers(line.character).some((singer) =>
    userRoles.includes(singer),
  );
}

/**
 * Une réplique est « à moi » si l'utilisateur l'a marquée explicitement (bouton Moi),
 * sinon si au moins un de ses chanteurs fait partie de ses rôles.
 */
export function isMineLine(line: ScriptLine, userRoles: string[]): boolean {
  return line.mine ?? isMineByRole(line, userRoles);
}