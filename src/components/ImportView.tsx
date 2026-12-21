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

interface ImportViewProps {
  rawText: string;
  onRawTextChange: (text: string) => void;
  userRoles: string[];
  onToggleRole: (character: string) => void;
  onStartRehearsal: (lines: ScriptLine[]) => void;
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

  const handleAudioChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (file) onAudioFileChange(file);
    e.target.value = '';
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
      <header className="page-header">
        <h1>Répétiteur Comédie Musicale</h1>
        <p className="subtitle">
          Collez votre scène au format <code>PERSONNAGE : Réplique (didascalie)</code>
        </p>
      </header>

      <section className="card">
        <div className="card-header">
          <label htmlFor="script-input" className="label">
            Texte de la scène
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
            1. Choisissez votre rôle ({lines.length} répliques détectées)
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
          <span className="label">2. Piste audio PBO (optionnel)</span>
          <label className="btn btn-ghost file-btn">
            <Upload size={16} />
            {audioFile ? 'Changer de fichier' : 'Importer MP3 / WAV'}
            <input
              type="file"
              accept="audio/*"
              onChange={handleAudioChange}
              hidden
            />
          </label>
        </div>

        {audioFile ? (
          <div className="audio-picked">
            <Music size={18} />
            <span>{audioFile.name}</span>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onAudioFileChange(null)}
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
                Optionnel : importez un MP3/WAV ou collez un lien YouTube pour répéter avec la musique.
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