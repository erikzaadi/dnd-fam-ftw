import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { SiteHeader } from '../components/SiteHeader';
import { FullscreenImage } from '../components/FullscreenImage';
import { imgSrc } from '../lib/api';
import { fetchSharedStory, type SharedStoryResult } from '../lib/storyShare';
import { useNoIndex } from '../hooks/useNoIndex';
import { PlayButton } from './sharedPage';

// Public, signed-out page for a shared adventure (/story/:token).
export const SharedStory = () => {
  const { token } = useParams<{ token: string }>();
  const [result, setResult] = useState<SharedStoryResult | null>(null);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  useNoIndex();

  useEffect(() => {
    let cancelled = false;
    void fetchSharedStory(token ?? '').then(r => {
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
      document.title = `${result.story.title} | AI DM`;
    }
  }, [result]);

  return (
    <div className="min-h-dvh bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col">
      {fullscreenUrl && <FullscreenImage url={fullscreenUrl} onClose={() => setFullscreenUrl(null)} />}
      <SiteHeader />
      <main className="flex-1 px-4 md:px-6 py-6">
        {!result && (
          <p className="text-center text-amber-400 text-2xl font-display font-black italic animate-pulse" aria-label="Loading">🐉</p>
        )}

        {result && result.status !== 'ok' && (
          <div className="max-w-xl mx-auto space-y-5 text-center" data-testid="story-not-shared">
            <h1 className="text-3xl md:text-4xl font-display font-black text-amber-500 italic tracking-tighter">
              {result.status === 'not_shared' ? "This story isn't shared anymore" : "This story couldn't be loaded"}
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
          <article className="max-w-3xl mx-auto space-y-8" data-testid="shared-story">
            <header className="space-y-4 text-center">
              <p className="text-xs font-black uppercase tracking-[0.3em] text-slate-500">
                {result.story.status === 'in_progress' ? 'Still being played' : result.story.status === 'fallen' ? 'The party fell' : 'A shared adventure'}
              </p>
              <h1 className="text-4xl md:text-5xl font-display font-black text-amber-400 italic tracking-tighter">{result.story.title}</h1>
              {result.story.heroes.length > 0 && (
                <ul className="flex flex-wrap justify-center gap-2" aria-label="Heroes">
                  {result.story.heroes.map((hero, index) => (
                    <li key={`${hero.name}-${index}`} className="flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900 py-1 pl-1 pr-3 text-xs font-black text-slate-300">
                      {hero.avatarUrl && (
                        <img src={imgSrc(hero.avatarUrl)} alt="" className="h-8 w-8 rounded-full object-cover border border-amber-600/40" />
                      )}
                      <span>{hero.name}</span>
                      <span className="font-normal text-slate-500">{hero.class}</span>
                    </li>
                  ))}
                </ul>
              )}
            </header>

            {result.story.status !== 'ended' && result.story.recap && (
              <section className="rounded-[24px] border border-amber-600/30 bg-amber-600/5 p-5 space-y-2">
                <h2 className="text-sm font-black uppercase tracking-widest text-amber-400">The story so far</h2>
                <p className="font-narrative text-lg md:text-xl leading-relaxed text-slate-100">{result.story.recap}</p>
              </section>
            )}

            <ol className="space-y-6">
              {result.story.turns.map((turn, index) => (
                <li key={index} className="space-y-3">
                  {turn.imageUrl && (
                    <img
                      src={imgSrc(turn.imageUrl)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      onClick={() => setFullscreenUrl(imgSrc(turn.imageUrl))}
                      className="w-full rounded-[24px] border border-slate-800 object-cover cursor-zoom-in"
                    />
                  )}
                  <p className="font-narrative text-lg md:text-xl leading-relaxed text-slate-200">{turn.narration}</p>
                </li>
              ))}
            </ol>

            {result.story.status === 'ended' && result.story.epilogue && (
              <section className="rounded-[24px] border border-amber-600/30 bg-amber-600/5 p-5 space-y-2">
                <h2 className="text-sm font-black uppercase tracking-widest text-amber-400">The End</h2>
                <p className="font-narrative text-lg md:text-xl leading-relaxed text-slate-100">{result.story.epilogue}</p>
              </section>
            )}

            <PlayButton />
          </article>
        )}
      </main>
    </div>
  );
};
