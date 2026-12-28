import { type ChangeEvent, useMemo, useState } from 'react';
import { FileText, Music, Upload, X } from 'lucide-react';
import { parseScript } from '../utils/scriptParser';
import { extractScriptFromPdf } from '../utils/pdfImport';
import type { ScriptLine } from '../types/script';
import { extractYouTubeId } from '../utils/youtube';

interface ImportViewProps {
  rawText: string;
  onRawTextChange: (text: string) => void;
  userRoles: string[];
  onToggleRole: (character: string) => void;
  audioFile: File | null;
  onAudioFileChange: (file: File | null) => void;
  youtubeUrl: string;
  onYoutubeUrlChange: (url: string) => void;
  onStartRehearsal: (lines: ScriptLine[]) => void;
}

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  mpeg: 'audio/mpeg',
  mpga: 'audio/mpeg',
  mp2: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  webm: 'audio/webm',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  opus: 'audio/opus',
  '3gp': 'audio/3gpp',
};

async function normalizeAudioFile(file: File): Promise<File> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mappedMime = AUDIO_MIME_BY_EXT[ext];
  const isAudioMime = file.type.startsWith('audio/');

  if (!isAudioMime && !mappedMime) {
    throw new Error(
      `Format non reconnu (« ${file.name} »). Choisissez un fichier audio (MP3, MPEG, M4A, WAV, AAC…).`,
    );
  }

  // Lit les octets immédiatement (fiabilise iCloud/Fichiers iOS) et corrige le type MIME (.mpeg -> audio/mpeg)
  const mime = mappedMime ?? (file.type || 'audio/mpeg');
  const buffer = await file.arrayBuffer();
  return new File([buffer], file.name, {
    type: mime,
    lastModified: file.lastModified || Date.now(),
  });
}

export function ImportView({
  rawText,
  onRawTextChange,
  userRoles,
  onToggleRole,
  audioFile,
  onAudioFileChange,
  youtubeUrl,
  onYoutubeUrlChange,
  onStartRehearsal,
}: ImportViewProps) {
  const { lines, characters } = useMemo(() => parseScript(rawText), [rawText]);
  const hasSelectedRole = characters.some((c) => userRoles.includes(c));
  const youtubeId = extractYouTubeId(youtubeUrl);
  const canStart =
    (lines.length > 0 && hasSelectedRole) ||
    audioFile !== null ||
    youtubeId !== null;

  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const handleAudioChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;

    setIsLoadingAudio(true);
    setAudioError(null);
    try {
      const normalized = await normalizeAudioFile(file);
      onAudioFileChange(normalized);
    } catch (err) {
      setAudioError(
        err instanceof Error
          ? err.message
          : "Impossible de lire ce fichier audio sur l'appareil.",
      );
    } finally {
      setIsLoadingAudio(false);
    }
  };

  const [isImportingPdf, setIsImportingPdf] = useState(false);
  const [pdfStatus, setPdfStatus] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const handlePdfChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;

    if (
      rawText.trim() !== '' &&
      !window.confirm('Remplacer le texte actuel par le contenu du PDF ?')
    ) {
      return;
    }

    setIsImportingPdf(true);
    setPdfError(null);
    setPdfStatus(null);

    try {
      const result = await extractScriptFromPdf(file);
      onRawTextChange(result.text);
      const pageLabel = result.pageCount > 1 ? 'pages' : 'page';
      setPdfStatus(
        `PDF importé : ${file.name} (${result.pageCount} ${pageLabel})`,
      );
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'Impossible de lire ce fichier PDF.',
      );
    } finally {
      setIsImportingPdf(false);
    }
  };

  return (
    <div className="container">
      <section className="card">
        <div className="card-header">
          <label htmlFor="script-input" className="label">
            1. Texte de la scène
          </label>
          <div className="btn-row">
            <label className="btn btn-ghost file-btn">
              <FileText size={16} />
              {isImportingPdf ? 'Lecture du PDF…' : 'Importer PDF'}
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={handlePdfChange}
                disabled={isImportingPdf}
                hidden
              />
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                onRawTextChange('');
                setPdfStatus(null);
                setPdfError(null);
              }}
            >
              Effacer
            </button>
          </div>
        </div>

        <p className="muted import-hint">
          Format : <code>PERSONNAGE : Réplique (didascalie)</code>
        </p>

        <textarea
          id="script-input"
          className="script-textarea"
          rows={10}
          value={rawText}
          onChange={(e) => onRawTextChange(e.target.value)}
          placeholder="CLAIRE : Bonjour ! (elle sourit)&#10;JULIEN : Bonjour Claire."
        />
        {pdfError && <p className="yt-error">{pdfError}</p>}
        {pdfStatus && <p className="yt-ready">{pdfStatus}</p>}
      </section>

      <section className="card">
        <div className="card-header">
          <span className="label">
            2. Choisissez votre rôle ({lines.length} répliques détectées)
          </span>
        </div>

        {characters.length === 0 ? (
          <p className="muted">
            Aucun personnage détecté. Utilisez le format <code>NOM : Texte</code>.
          </p>
        ) : (
          <div className="role-list">
            {characters.map((character) => {
              const isSelected = userRoles.includes(character);
              return (
                <button
                  key={character}
                  type="button"
                  className={`role-chip ${isSelected ? 'selected' : ''}`}
                  onClick={() => onToggleRole(character)}
                >
                  {character} {isSelected ? '✓' : ''}
                </button>
              );
            })}
          </div>
        )}
      </section>
      <section className="card">
        <div className="card-header">
          <span className="label">3. Piste audio (optionnel)</span>
          <label className="btn btn-ghost file-btn">
            <Upload size={16} />
            {isLoadingAudio
              ? 'Chargement…'
              : audioFile
                ? 'Changer de fichier'
                : 'Importer un fichier audio'}
            <input
              type="file"
              className="sr-only"
              onChange={handleAudioChange}
              disabled={isLoadingAudio}
            />
          </label>
        </div>

        {audioError && <p className="yt-error">{audioError}</p>}

        {audioFile ? (
          <div className="audio-picked">
            <Music size={18} />
            <span>{audioFile.name}</span>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setAudioError(null);
                onAudioFileChange(null);
              }}
              title="Retirer le fichier audio"
            >
              <X size={16} />
            </button>
          </div>
        ) : (
          <div className="youtube-picker">
            <div className="youtube-input-row">
              <input
                type="url"
                className="url-input"
                value={youtubeUrl}
                onChange={(e) => onYoutubeUrlChange(e.target.value)}
                placeholder="Ou collez un lien YouTube (https://www.youtube.com/watch?v=...)"
              />
              {youtubeUrl && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => onYoutubeUrlChange('')}
                  title="Effacer le lien YouTube"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            {youtubeUrl.trim() !== '' && !youtubeId ? (
              <p className="yt-error">
                Lien YouTube non reconnu. Collez une URL youtube.com ou youtu.be valide.
              </p>
            ) : youtubeId ? (
              <p className="yt-ready">Vidéo YouTube prête ({youtubeId})</p>
            ) : (
              <p className="muted">
                Optionnel : importez un fichier audio (MP3, MPEG, M4A, WAV) ou collez un lien YouTube.
              </p>
            )}
          </div>
        )}
      </section>

      <div className="actions-bar">
        <button
          type="button"
          className="btn btn-primary btn-large"
          disabled={!canStart}
          onClick={() => onStartRehearsal(lines)}
        >
          Commencer la répétition →
        </button>
      </div>
    </div>
  );
}