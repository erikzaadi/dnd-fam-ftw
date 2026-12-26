import type { Character } from '../types';
import { imgSrc } from '../lib/api';
import { Modal } from './Modal';
import { TraitWhenLine } from './TraitWhenLine';
import { levelLabel } from '@dnd-fam-ftw/shared';

interface CharacterImportModalProps {
  characters: Character[];
  onImport: (char: Character) => Promise<void>;
  onClose: () => void;
  loading: boolean;
}

export const CharacterImportModal = ({ characters, onImport, onClose, loading }: CharacterImportModalProps) => (
  <Modal>
    <div className="bg-slate-900 p-10 rounded-[40px] border-2 border-slate-700 shadow-2xl max-w-4xl w-full max-h-[80vh] overflow-y-auto relative">
      <h2 className="text-3xl font-black text-white mb-8">{loading ? 'Importing hero...' : 'Import Hero'}</h2>
      {!loading && <button onClick={onClose} className="absolute top-6 right-6 text-slate-500 hover:text-white text-2xl">✕</button>}

      {loading ? (
        <div className="flex flex-col items-center justify-center py-16 gap-4">
          <div className="text-5xl animate-bounce">⚙</div>
          <p className="text-amber-500 font-black uppercase tracking-widest animate-pulse">Summoning hero...</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
          {characters.map(char => (
            <button
              key={char.id}
              onClick={() => onImport(char)}
              className="flex flex-col items-center p-6 bg-slate-800 rounded-3xl hover:border-amber-500 border-2 border-transparent transition-all"
            >
              <img loading="lazy" decoding="async" src={imgSrc(char.avatarUrl)} className="w-24 h-24 rounded-2xl object-cover mb-4" alt={char.name} />
              <h3 className="font-bold text-lg">{char.name}</h3>
              <p className="text-xs text-slate-400 uppercase tracking-widest">{char.species} {char.class}</p>
              <p className="text-xs font-black text-amber-400 mt-1" data-testid="import-hero-level">{levelLabel(char.level ?? 1)}</p>
              <p className="text-[10px] text-amber-600 mt-2 italic">from {char.sessionName}</p>
              {char.traits && char.traits.length > 0 && (
                <ul className="mt-3 w-full space-y-2 text-left" data-testid="import-hero-traits">
                  {char.traits.map(trait => (
                    <li key={trait.name} className="p-2 rounded-xl border border-slate-700 bg-slate-900/60">
                      <span className="text-xs font-black text-amber-300">{trait.name}</span>
                      <TraitWhenLine trait={trait} heroName={char.name} />
                    </li>
                  ))}
                </ul>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  </Modal>
);
