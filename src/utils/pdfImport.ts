interface PdfTextItem {
  str: string;
  transform: number[];
}

function isPdfTextItem(item: unknown): item is PdfTextItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof (item as { str: unknown }).str === 'string' &&
    'transform' in item &&
    Array.isArray((item as { transform: unknown }).transform)
  );
}

const PAGE_NUMBER_RE = /^(?:page\s*)?\d+(?:\s*[/–-]\s*\d+)?$|^[-–—]\s*\d+\s*[-–—]$|^p\.\s*\d+$/i;

const STRUCTURAL_HEADER_RE =
  /^(?:ACTE|ACT|SC[EÈ]NE|SCENE|TABLEAU|COUPLET|REFRAIN|PONT|PR[EÉ]-?REFRAIN|CHORUS|VERSE|BRIDGE|INTRO|OUTRO|FIN|FINALE|PROLOGUE|[EÉ]PILOGUE|CHANT|CHANSON|PARTIE)\b/i;

const STANDALONE_CHARACTER_RE =
  /^[A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ0-9\s'’-]{1,28}$/;

function extractVisualLines(items: unknown[]): string[] {
  const positioned = items
    .filter(isPdfTextItem)
    .map((item) => ({
      text: item.str.replace(/\u00a0/g, ' '),
      x: item.transform[4] ?? 0,
      y: item.transform[5] ?? 0,
    }))
    .filter((item) => item.text.trim().length > 0);

  if (positioned.length === 0) return [];

  // Sort top-to-bottom (higher y first in PDF coordinates), then left-to-right
  positioned.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: { y: number; parts: { x: number; text: string }[] }[] = [];
  for (const item of positioned) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow.y - item.y) <= 3) {
      lastRow.parts.push({ x: item.x, text: item.text });
    } else {
      rows.push({ y: item.y, parts: [{ x: item.x, text: item.text }] });
    }
  }

  return rows
    .map((row) =>
      row.parts
        .sort((a, b) => a.x - b.x)
        .map((p) => p.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

function stripRepeatedEdgeLines(pages: string[][]): string[][] {
  if (pages.length < 3) return pages;

  const firstCounts = new Map<string, number>();
  const lastCounts = new Map<string, number>();

  for (const lines of pages) {
    if (lines.length === 0) continue;
    const first = lines[0];
    const last = lines[lines.length - 1];
    firstCounts.set(first, (firstCounts.get(first) ?? 0) + 1);
    lastCounts.set(last, (lastCounts.get(last) ?? 0) + 1);
  }

  const threshold = Math.ceil(pages.length * 0.6);

  return pages.map((lines) => {
    let start = 0;
    let end = lines.length;
    if (start < end && (firstCounts.get(lines[start]) ?? 0) >= threshold) {
      start += 1;
    }
    if (end > start && (lastCounts.get(lines[end - 1]) ?? 0) >= threshold) {
      end -= 1;
    }
    return lines.slice(start, end);
  });
}

function isStandaloneCharacter(line: string): boolean {
  if (line.includes(':') || line.includes('.') || line.includes('?') || line.includes('!')) {
    return false;
  }
  if (!STANDALONE_CHARACTER_RE.test(line)) return false;
  if (STRUCTURAL_HEADER_RE.test(line)) return false;
  return /[A-ZÀ-ÖØ-Þ]{2}/.test(line);
}

function cleanPagesIntoScript(pages: string[][]): string {
  const withoutRepeated = stripRepeatedEdgeLines(pages);
  const rawLines: string[] = [];

  for (const pageLines of withoutRepeated) {
    for (const line of pageLines) {
      if (PAGE_NUMBER_RE.test(line)) continue;
      rawLines.push(line);
    }
  }

  const formatted: string[] = [];
  let i = 0;

  while (i < rawLines.length) {
    let current = rawLines[i];

    // Rejoin hyphenated word breaks across PDF lines
    while (current.endsWith('-') && i + 1 < rawLines.length) {
      const next = rawLines[i + 1];
      if (/^[a-zà-öø-ÿ]/.test(next)) {
        current = `${current.slice(0, -1)}${next}`;
        i += 1;
      } else {
        break;
      }
    }

    // Normalize "PERSONNAGE:" spacing
    const colonMatch = current.match(/^([A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ0-9\s'’-]{1,28})\s*:\s*(.*)$/);
    if (colonMatch && !STRUCTURAL_HEADER_RE.test(colonMatch[1])) {
      const name = colonMatch[1].trim();
      const body = colonMatch[2].trim();
      formatted.push(body ? `${name} : ${body}` : `${name} :`);
      i += 1;
      continue;
    }

    // Merge standalone ALL-CAPS character name with its immediately following line
    if (
      isStandaloneCharacter(current) &&
      i + 1 < rawLines.length &&
      !isStandaloneCharacter(rawLines[i + 1]) &&
      !STRUCTURAL_HEADER_RE.test(rawLines[i + 1])
    ) {
      formatted.push(`${current.trim()} : ${rawLines[i + 1].trim()}`);
      i += 2;
      continue;
    }

    formatted.push(current);
    i += 1;
  }

  return formatted.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export interface PdfImportResult {
  text: string;
  pageCount: number;
}

export async function extractScriptFromPdf(file: File): Promise<PdfImportResult> {
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  try {
    const pdf = await loadingTask.promise;
    const pages: string[][] = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      pages.push(extractVisualLines(content.items));
    }

    const text = cleanPagesIntoScript(pages);
    if (!text) {
      throw new Error(
        "Aucun texte détecté dans ce PDF (il s'agit peut-être d'un scan en image).",
      );
    }

    return { text, pageCount: pdf.numPages };
  } finally {
    await loadingTask.destroy();
  }
}