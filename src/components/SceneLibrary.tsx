import { BookOpen, Music, Play, Plus, Trash2 } from 'lucide-react';
import { extractYouTubeId } from '../utils/youtube';
import type { SceneItem } from '../utils/storage';

interface SceneLibraryProps {
  scenes: SceneItem[];
  activeSceneId: string;
  onSelectScene: (id: string) => void;
  onCreateScene: () => void;
  onDeleteScene: (id: string) => void;
  onRenameActiveScene: (title: string) => void;
}

export function SceneLibrary({
  scenes,
  activeSceneId,
  onSelectScene,
  onCreateScene,
  onDeleteScene,
  onRenameActiveScene,
}: SceneLibraryProps) {
  const activeScene = scenes.find((s) => s.id === activeSceneId) ?? scenes[0];
  if (!activeScene) return null;

  return (
    <div className="library-shell">
      <section className="card library-card">
        <div className="card-header">
          <span className="label library-heading">
            <BookOpen size={17} />
            Mes scènes &amp; chansons ({scenes.length})
          </span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onCreateScene}
          >
            <Plus size={16} /> Nouvelle scène
          </button>
        </div>

        <div className="scene-list">
          {scenes.map((scene) => {
            const isActive = scene.id === activeScene.id;
            const hasYoutube = extractYouTubeId(scene.youtubeUrl) !== null;

            return (
              <div
                key={scene.id}
                className={`scene-chip ${isActive ? 'active' : ''}`}
              >
                <button
                  type="button"
                  className="scene-chip-select"
                  onClick={() => onSelectScene(scene.id)}
                >
                  <span className="scene-chip-title">
                    {scene.title.trim() || 'Sans titre'}
                  </span>
                  {scene.hasAudio && (
                    <span className="scene-badge" title="Fichier audio local">
                      <Music size={13} />
                    </span>
                  )}
                  {!scene.hasAudio && hasYoutube && (
                    <span className="scene-badge" title="Lien YouTube">
                      <Play size={13} />
                    </span>
                  )}
                </button>

                {scenes.length > 1 && (
                  <button
                    type="button"
                    className="scene-chip-delete"
                    onClick={() => onDeleteScene(scene.id)}
                    title="Supprimer cette scène"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="scene-title-row">
          <label htmlFor="active-scene-title" className="muted">
            Titre :
          </label>
          <input
            id="active-scene-title"
            type="text"
            className="url-input scene-title-input"
            value={activeScene.title}
            onChange={(e) => onRenameActiveScene(e.target.value)}
            placeholder="Ex. Acte I – Scène 3, Solo final..."
          />
        </div>
      </section>
    </div>
  );
}