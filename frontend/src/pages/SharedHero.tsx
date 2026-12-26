import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { SiteHeader } from '../components/SiteHeader';
import { imgSrc } from '../lib/api';
import { fetchSharedHero, type SharedHeroResult } from '../lib/heroShare';
import { useNoIndex } from '../hooks/useNoIndex';
import { PlayButton } from './sharedPage';
import { TraitWhenLine } from '../components/TraitWhenLine';

// Public, signed-out card for a shared hero (/hero/:token).
export const SharedHero = () => {
  const { token } = useParams<{ token: string }>();
  const [result, setResult] = useState<SharedHeroResult | null>(null);
  useNoIndex();

  useEffect(() => {
    let cancelled = false;
    void fetchSharedHero(token ?? '').then(r => {
      if (!cancelled) {
        setResult(r);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (result?.status === 'ok') {
      document.title = `${result.hero.name} | AI DM`;
    }
  }, [result]);

  return (
    <div className="min-h-dvh bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col">
      <SiteHeader />
      <main className="flex-1 px-4 md:px-6 py-6">
        {!result && (
          <p className="text-center text-amber-400 text-2xl font-display font-black italic animate-pulse" aria-label="Loading">🐉</p>
        )}

        {result && result.status !== 'ok' && (
          <div className="max-w-xl mx-auto space-y-5 text-center" data-testid="hero-not-shared">
            <h1 className="text-3xl md:text-4xl font-display font-black text-amber-500 italic tracking-tighter">
              {result.status === 'not_shared' ? "This hero isn't shared anymore" : "This hero couldn't be loaded"}
            </h1>
            <p className="text-slate-400">
              {result.status === 'not_shared'
                ? 'The party may have stopped sharing it, or the link has a typo.'
                : 'Check your connection and try again in a moment.'}
            </p>
            <PlayButton />
          </div>
        )}

        {result?.status === 'ok' && (
          <article className="max-w-md mx-auto space-y-6" data-testid="shared-hero">
            <div className="rounded-[32px] border border-amber-600/40 bg-slate-900/80 p-6 space-y-5 text-center shadow-2xl">
              <p className="text-xs font-black uppercase tracking-[0.3em] text-slate-500">A shared hero</p>
              {result.hero.avatarUrl && (
                <img
                  src={imgSrc(result.hero.avatarUrl)}
                  alt={`Portrait of ${result.hero.name}`}
                  className="mx-auto w-48 h-48 md:w-64 md:h-64 rounded-[28px] object-cover border-2 border-amber-500/50"
                />
              )}
              <div className="space-y-1">
                <h1 className="text-4xl md:text-5xl font-display font-black text-amber-400 italic tracking-tighter">{result.hero.name}</h1>
                <p className="text-lg font-black text-slate-200">{result.hero.class}</p>
                {result.hero.quirk && <p className="text-sm text-slate-400 italic">"{result.hero.quirk}"</p>}
                <p className="text-sm font-black uppercase tracking-widest text-amber-500/80">{result.hero.levelLabel}</p>
              </div>
              {result.hero.traits && (
                <div className="text-left" data-testid="hero-traits">
                  <h2 className="text-xs font-black uppercase tracking-widest text-slate-600 mb-3">Traits</h2>
                  <ul className="space-y-2">
                    {result.hero.traits.map(trait => (
                      <li key={trait.name} className="p-3 rounded-2xl border border-slate-800 bg-slate-950/40">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-black text-amber-300">{trait.name}</span>
                          {trait.support && (
                            <span className="px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-950/60 text-[10px] font-black uppercase tracking-widest text-emerald-200">Helps the party</span>
                          )}
                        </div>
                        {trait.description && <p className="text-xs text-slate-400 mt-1">{trait.description}</p>}
                        <TraitWhenLine text={trait.whenItWorks} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-sm text-slate-400">
                A hero of <span className="font-black text-slate-200">{result.hero.adventureTitle}</span>
              </p>
            </div>
            <PlayButton />
          </article>
        )}
      </main>
    </div>
  );
};
