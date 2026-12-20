import type { MaskLevel } from '../types/script';

export interface MaskedToken {
  original: string;
  display: string;
  isHidden: boolean;
}

const LETTER_GROUP_REGEX = /([A-Za-zÀ-ÖØ-öø-ÿ])([A-Za-zÀ-ÖØ-öø-ÿ]+)/g;
const ALL_LETTERS_REGEX = /[A-Za-zÀ-ÖØ-öø-ÿ]/g;

export function maskLine(text: string, level: MaskLevel): MaskedToken[] {
  const words = text.split(/\s+/).filter(Boolean);

  return words.map((word, index) => {
    if (level === 'none') {
      return { original: word, display: word, isHidden: false };
    }

    if (level === 'half') {
      const shouldHide = index % 2 === 1;
      const display = shouldHide ? word.replace(ALL_LETTERS_REGEX, '•') : word;
      return { original: word, display, isHidden: display !== word };
    }

    if (level === 'initials') {
      const display = word.replace(
        LETTER_GROUP_REGEX,
        (_, first: string, rest: string) => first + '·'.repeat(rest.length),
      );
      return { original: word, display, isHidden: display !== word };
    }

    // level === 'full'
    const display = word.replace(ALL_LETTERS_REGEX, '•');
    return { original: word, display, isHidden: display !== word };
  });
}

export function getCueText(text: string, maxWords = 6): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return text;
  return `… ${words.slice(-maxWords).join(' ')}`;
}