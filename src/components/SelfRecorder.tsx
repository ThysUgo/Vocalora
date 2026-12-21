import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  Clock,
  Download,
  ExternalLink,
  Mic,
  Play,
  Save,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAudioRecorder } from '../hooks/useAudioRecorder';
import {
  createSceneId,
  loadRecordingAudio,
  type SavedRecording,
} from '../utils/storage';

interface SelfRecorderProps {
  hasMusic: boolean;
  audioTime: number;
  audioFileName?: string;
  youtubeUrl: string;
  youtubeVideoId: string | null;
  recordings: SavedRecording[];
  onAddRecording: (
    recording: SavedRecording,
    blob: Blob,
  ) => void | boolean | Promise<void | boolean>;
  onDeleteRecording: (recordingId: string) => void;
  onSeekAudio: (time: number) => void;
}

function formatSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function getFileExtension(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'm4a';
  if (mimeType.includes('ogg')) return 'ogg';
  return 'webm';
}

function formatShortDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}
function readAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    let settled = false;

    const finish = (secs: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(secs) && secs > 0 ? secs : 0);
    };

    const timeoutId = window.setTimeout(() => finish(0), 2000);
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(0);
    audio.src = url;
  });
}

export function SelfRecorder({
  hasMusic,
  audioTime,
  audioFileName,
  youtubeUrl,
  youtubeVideoId,
  recordings,
  onAddRecording,
  onDeleteRecording,
  onSeekAudio,
}: SelfRecorderProps) {
  const {
    isSupported,
    isRecording,
    elapsed,
    take,
    error,
    startRecording,
    stopRecording,
    clearTake,
  } = useAudioRecorder();

  const [label, setLabel] = useState('');
  const [takeStartTime, setTakeStartTime] = useState<number | undefined>(
    undefined,
  );
  const [loadedUrls, setLoadedUrls] = useState<Record<string, string>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const urlsRef = useRef<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    urlsRef.current = loadedUrls;
  }, [loadedUrls]);

  useEffect(() => {
    return () => {
      Object.values(urlsRef.current).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const resolvedYoutubeUrl = youtubeVideoId
    ? /^https?:\/\//i.test(youtubeUrl.trim())
      ? youtubeUrl.trim()
      : `https://www.youtube.com/watch?v=${youtubeVideoId}`
    : undefined;

  const handleStart = async () => {
    const startedTime = hasMusic ? Math.round(audioTime * 10) / 10 : undefined;
    const ok = await startRecording();
    if (ok) {
      setTakeStartTime(startedTime);
    }
  };

  const triggerDownload = (blob: Blob, nameBase: string, mimeType: string) => {
    const ext = getFileExtension(mimeType);
    const safeName =
      nameBase
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-|-$/g, '') || 'prise-singora';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeName}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveTake = async () => {
    if (!take) return;
    const defaultLabel =
      takeStartTime !== undefined
        ? `Prise à ${formatSeconds(takeStartTime)}`
        : `Prise ${recordings.length + 1}`;
    const newRecording: SavedRecording = {
      id: createSceneId(),
      label: label.trim() || defaultLabel,
      createdAt: Date.now(),
      duration: Math.round(take.duration * 10) / 10,
      startTime: takeStartTime,
      youtubeUrl: resolvedYoutubeUrl,
      audioFileName: !resolvedYoutubeUrl ? audioFileName : undefined,
      mimeType: take.mimeType,
    };
    const saved = await onAddRecording(newRecording, take.blob);
    if (saved === false) return; // on garde la prise en mémoire
    setLabel('');
    setTakeStartTime(undefined);
    clearTake();
  };
  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLoadError(null);
    const duration = await readAudioDuration(file);
    const cleanName = file.name.replace(/\.[^.]+$/, '').trim();
    const newRecording: SavedRecording = {
      id: createSceneId(),
      label: cleanName || `Prise importée ${recordings.length + 1}`,
      createdAt: Date.now(),
      duration: Math.round(duration * 10) / 10,
      startTime:
        hasMusic && audioTime > 0
          ? Math.round(audioTime * 10) / 10
          : undefined,
      youtubeUrl: resolvedYoutubeUrl,
      audioFileName: !resolvedYoutubeUrl ? audioFileName : undefined,
      mimeType: file.type || 'audio/webm',
    };

    const saved = await onAddRecording(newRecording, file);
    if (saved === false) return;
    const previewUrl = URL.createObjectURL(file);
    setLoadedUrls((prev) => ({ ...prev, [newRecording.id]: previewUrl }));
  };

  const handleLoadSaved = async (rec: SavedRecording) => {
    if (loadedUrls[rec.id]) return;
    setLoadingId(rec.id);
    setLoadError(null);
    try {
      const blob = await loadRecordingAudio(rec.id);
      if (!blob) {
        setLoadError('Fichier audio introuvable dans le stockage local.');
        return;
      }
      const url = URL.createObjectURL(blob);
      setLoadedUrls((prev) => ({ ...prev, [rec.id]: url }));
    } catch {
      setLoadError("Impossible de charger l'enregistrement.");
    } finally {
      setLoadingId(null);
    }
  };

  const handleDownloadSaved = async (rec: SavedRecording) => {
    try {
      const blob = await loadRecordingAudio(rec.id);
      if (!blob) {
        setLoadError('Fichier audio introuvable pour le téléchargement.');
        return;
      }
      triggerDownload(blob, rec.label, rec.mimeType);
    } catch {
      setLoadError('Téléchargement impossible.');
    }
  };

  const handleDeleteSaved = (recId: string) => {
    const existingUrl = loadedUrls[recId];
    if (existingUrl) {
      URL.revokeObjectURL(existingUrl);
      setLoadedUrls((prev) => {
        const next = { ...prev };
        delete next[recId];
        return next;
      });
    }
    onDeleteRecording(recId);
  };

  return (
    <section className="recorder-panel">
      <div className="recorder-header">
        <div className="recorder-title-group">
          <strong>Auto-enregistrement</strong>
          <span className="muted">
            {isRecording
              ? `Enregistrement en cours… ${formatSeconds(elapsed)}`
              : hasMusic
                ? 'Enregistrez votre voix (avec écouteurs pour isoler votre voix).'
                : 'Enregistrez-vous et réécoutez votre prise.'}
          </span>
        </div>
        <div className="btn-row">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.webm,.m4a,.ogg,.mp3,.wav"
            onChange={handleImportFile}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            className="btn btn-ghost recorder-main-btn"
            disabled={isRecording}
            onClick={() => fileInputRef.current?.click()}
            title="Importer une prise audio depuis votre appareil"
          >
            <Upload size={16} /> Importer une prise
          </button>

          {isSupported ? (
            <button
              type="button"
              className={`btn recorder-main-btn ${
                isRecording ? 'is-recording' : 'btn-primary'
              }`}
              onClick={isRecording ? stopRecording : handleStart}
            >
              {isRecording ? (
                <>
                  <Square size={16} /> Arrêter ({formatSeconds(elapsed)})
                </>
              ) : (
                <>
                  <Mic size={16} /> Enregistrer
                </>
              )}
            </button>
          ) : (
            <span className="muted">
              Micro non pris en charge par ce navigateur.
            </span>
          )}
        </div>

        {isSupported ? (
          <button
            type="button"
            className={`btn recorder-main-btn ${
              isRecording ? 'is-recording' : 'btn-primary'
            }`}
            onClick={isRecording ? stopRecording : handleStart}
          >
            {isRecording ? (
              <>
                <Square size={16} /> Arrêter ({formatSeconds(elapsed)})
              </>
            ) : (
              <>
                <Mic size={16} /> Enregistrer
              </>
            )}
          </button>
        ) : (
          <span className="muted">Micro non pris en charge par ce navigateur.</span>
        )}
      </div>

      {error && <p className="yt-error">{error}</p>}
      {loadError && <p className="yt-error">{loadError}</p>}

      {take && !isRecording && (
        <div className="recorder-draft">
          <div className="recorder-draft-meta">
            <strong>Nouvelle prise ({formatSeconds(take.duration)})</strong>
            {takeStartTime !== undefined && (
              <span className="recorder-meta-pill">
                <Clock size={14} /> Départ {formatSeconds(takeStartTime)}
              </span>
            )}
            {resolvedYoutubeUrl && (
              <span className="recorder-meta-pill">Lien YouTube associé</span>
            )}
            {!resolvedYoutubeUrl && audioFileName && (
              <span className="recorder-meta-pill">{audioFileName}</span>
            )}
          </div>

          <audio controls src={take.url} className="recorder-audio" />

          <div className="recorder-draft-actions">
            <input
              type="text"
              className="recorder-label-input"
              placeholder="Nom de la prise (optionnel)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary recorder-action-btn"
              onClick={handleSaveTake}
            >
              <Save size={16} /> Sauvegarder
            </button>
            <button
              type="button"
              className="btn btn-ghost recorder-action-btn"
              onClick={() =>
                triggerDownload(
                  take.blob,
                  label || 'prise-singora',
                  take.mimeType,
                )
              }
              title="Télécharger cette prise"
            >
              <Download size={16} /> Télécharger
            </button>
            <button
              type="button"
              className="btn btn-ghost recorder-action-btn"
              onClick={() => {
                setLabel('');
                setTakeStartTime(undefined);
                clearTake();
              }}
              title="Supprimer cette prise non sauvegardée"
            >
              <Trash2 size={16} /> Effacer
            </button>
          </div>
        </div>
      )}

      {recordings.length > 0 && (
        <div className="recorder-saved-list">
          <span className="muted">
            Prises sauvegardées ({recordings.length})
          </span>
          {recordings.map((rec) => {
            const loadedUrl = loadedUrls[rec.id];
            return (
              <div key={rec.id} className="recorder-saved-item">
                <div className="recorder-saved-top">
                  <div className="recorder-saved-info">
                    <strong>{rec.label}</strong>
                    <span className="muted">
                      {rec.duration > 0
                        ? `${formatSeconds(rec.duration)} • `
                        : ''}
                      {formatShortDate(rec.createdAt)}
                    </span>
                    <span className="muted">
                      {formatSeconds(rec.duration)} •{' '}
                      {formatShortDate(rec.createdAt)}
                    </span>
                  </div>

                  <div className="recorder-saved-actions">
                    {rec.startTime !== undefined && hasMusic && (
                      <button
                        type="button"
                        className="line-time-badge recorder-time-btn"
                        onClick={() => onSeekAudio(rec.startTime!)}
                        title="Aller à ce timecode dans la musique"
                      >
                        <Clock size={14} /> {formatSeconds(rec.startTime)}
                      </button>
                    )}
                    {rec.startTime !== undefined && !hasMusic && (
                      <span className="recorder-meta-pill">
                        <Clock size={14} /> {formatSeconds(rec.startTime)}
                      </span>
                    )}
                    {rec.youtubeUrl && (
                      <a
                        href={rec.youtubeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-ghost recorder-action-btn"
                        title="Ouvrir la vidéo YouTube associée"
                      >
                        <ExternalLink size={15} /> YouTube
                      </a>
                    )}
                    {!rec.youtubeUrl && rec.audioFileName && (
                      <span className="recorder-meta-pill">
                        {rec.audioFileName}
                      </span>
                    )}
                    {!loadedUrl && (
                      <button
                        type="button"
                        className="btn btn-ghost recorder-action-btn"
                        disabled={loadingId === rec.id}
                        onClick={() => handleLoadSaved(rec)}
                      >
                        <Play size={15} />{' '}
                        {loadingId === rec.id ? 'Chargement…' : 'Écouter'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost recorder-action-btn"
                      onClick={() => handleDownloadSaved(rec)}
                      title="Télécharger cette prise"
                    >
                      <Download size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost recorder-action-btn"
                      onClick={() => handleDeleteSaved(rec.id)}
                      title="Supprimer définitivement cette prise"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {loadedUrl && (
                  <audio controls src={loadedUrl} className="recorder-audio" />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}