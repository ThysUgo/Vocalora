import {
  ArrowDownRight,
  ArrowUpRight,
  Eye,
  Footprints,
  Heart,
  Hourglass,
  Pause,
  Volume1,
  Volume2,
  Wind,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { SymbolId } from '../types/script';

export interface AnnotationSymbol {
  id: SymbolId;
  label: string;
  short: string;
  color: string;
  icon: LucideIcon;
}

export const ANNOTATION_SYMBOLS: AnnotationSymbol[] = [
  { id: 'breath', label: 'Respirer', short: 'Respirer', color: '#38bdf8', icon: Wind },
  { id: 'pause', label: 'Pause', short: 'Pause', color: '#fbbf24', icon: Pause },
  { id: 'up', label: 'Monter la voix', short: 'Monter', color: '#4ade80', icon: ArrowUpRight },
  { id: 'down', label: 'Descendre la voix', short: 'Descendre', color: '#f87171', icon: ArrowDownRight },
  { id: 'loud', label: 'Plus fort', short: 'Plus fort', color: '#fb923c', icon: Volume2 },
  { id: 'soft', label: 'Plus doux', short: 'Plus doux', color: '#a78bfa', icon: Volume1 },
  { id: 'hold', label: 'Tenir la note', short: 'Tenir', color: '#2dd4bf', icon: Hourglass },
  { id: 'accent', label: 'Accentuer', short: 'Accent', color: '#facc15', icon: Zap },
  { id: 'look', label: 'Regarder le partenaire', short: 'Regard', color: '#f472b6', icon: Eye },
  { id: 'move', label: 'Geste ou déplacement', short: 'Geste', color: '#60a5fa', icon: Footprints },
  { id: 'emotion', label: 'Émotion', short: 'Émotion', color: '#fb7185', icon: Heart },
];

export const SYMBOL_BY_ID = Object.fromEntries(
  ANNOTATION_SYMBOLS.map((symbol) => [symbol.id, symbol]),
) as Record<SymbolId, AnnotationSymbol>;
