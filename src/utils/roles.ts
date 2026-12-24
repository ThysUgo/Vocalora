import type { ScriptLine } from '../types/script';

/**
 * Une réplique est « à moi » si l'utilisateur l'a marquée explicitement (bouton Moi),
 * sinon si son personnage fait partie de ses rôles.
 */
export function isMineLine(line: ScriptLine, userRoles: string[]): boolean {
  return line.mine ?? userRoles.includes(line.character);
}
