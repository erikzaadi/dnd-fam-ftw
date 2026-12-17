import { useState, useEffect } from 'react';
import type { Session } from '../types';
import { apiFetch, imgSrc } from '../lib/api';
import { useTtsSettings } from '../tts/useTtsSettings';
import { narrationTtsService } from '../tts/narrationTtsService';
import { NarrationTtsButton } from './NarrationTtsButton';
import type { OpeningState } from '../lib/originView';

interface OriginViewProps {
  sessionId: string;
  session: Session;
  onEnter: () => void;
  hasTts: boolean;
  // A quick start shows the origin story while the opening turn is still being written.
  opening?: OpeningState;
}

export const OriginView = ({ sessionId, session, onEnter, hasTts, opening = 'ready' }: OriginViewProps) => {
  const [originStory, setOriginStory] = useState<string | null>(session.originStory ?? null);
  // The request ended, with or without a story.
  const [introSettled, setIntroSettled] = useState(false);
  const { settings: ttsSettings } = useTtsSettings();
  const introPending = !originStory && !introSettled && session.party.length > 0;
  const openingPending = opening === 'pending';
  const previewImageUrl = session.previewImageUrl ? imgSrc(session.previewImageUrl) : imgSrc('/images/default_scene.webp');

  useEffect(() => {
    if (originStory || !session.party.length) {
      return;
    }
    // A superseded run (StrictMode's double effect in dev, a remount) must not overwrite
    // what a later run shows. The server returns one story per session either way.
    let cancelled = false;
    const load = async () => {
      try {
        const getRes = await apiFetch(`/session/${sessionId}/origin-story`);
        const getData = await getRes.json() as { originStory: string | null };
        if (cancelled) {
          return;
        }
        if (getData.originStory) {
          setOriginStory(getData.originStory);
        } else {
          const postRes = await apiFetch(`/session/${sessionId}/origin-story`, { method: 'POST' });
          const postData = await postRes.json() as { originStory: string };
          if (!cancelled) {
            setOriginStory(postData.originStory);
          }
        }
      } catch {
        // continue without origin story
      } finally {
        if (!cancelled) {
          setIntroSettled(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [sessionId, session.party.length, originStory]);

  useEffect(() => {
    if (!originStory || !narrationTtsService.isNarrationAvailable(ttsSettings, hasTts, true)) {
      return;
    }
    narrationTtsService.speakNarration({
      text: originStory,
      settings: ttsSettings,
      hasTts,
      turnId: `origin:${sessionId}`,
      mainNarration: true,
    });
    return () => {
      narrationTtsService.stopNarration();
    };
  }, [originStory, ttsSettings, hasTts, sessionId]);

  return (
    <div className="flex-1 flex flex-col min-h-0 relative animate-in fade-in duration-500">
      <img src={previewImageUrl} alt="" className="absolute inset-0 w-full h-full object-cover opacity-30 animate-ken-burns" />
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-slate-950/30" />
      <div className="relative flex-1 overflow-y-auto overscroll-y-contain">
        <div className="min-h-full flex flex-col items-center justify-center gap-8 px-6 md:px-16 py-12">
          <h2 className="text-3xl md:text-4xl font-display font-black text-amber-500 uppercase tracking-widest text-center">How It Began</h2>
          {introPending ? (
            <p className="text-amber-500 animate-pulse font-black uppercase tracking-widest text-lg">Weaving the tale...</p>
          ) : originStory ? (
            <div className="w-full max-w-6xl flex flex-col gap-4">
              <div className="bg-slate-950/80 rounded-[24px] border border-slate-800 p-8 md:p-12">
                {originStory.split('\n\n').map((para, i) => (
                  <p key={i} className={`font-narrative text-3xl md:text-4xl text-slate-200 leading-relaxed italic${i > 0 ? ' mt-6' : ''}`}>{para}</p>
                ))}
              </div>
              <NarrationTtsButton text={originStory} ttsSettings={ttsSettings} hasTts={hasTts} turnId={`origin:${sessionId}`} className="justify-center" />
            </div>
          ) : null}
          <div className="flex flex-col items-center gap-4">
            {!session.gameOver && (
              <button
                onClick={onEnter}
                disabled={introPending || openingPending}
                aria-describedby={opening === 'ready' ? undefined : 'origin-opening-status'}
                className="px-12 py-5 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 rounded-[28px] font-black uppercase italic tracking-tighter text-2xl shadow-[0_8px_0_rgb(146,64,14)] transition-all"
              >
                Begin Adventure
              </button>
            )}
            {!session.gameOver && opening !== 'ready' && (
              <p id="origin-opening-status" aria-live="polite" className={`font-black uppercase tracking-widest text-xs text-center ${openingPending ? 'text-amber-500 animate-pulse' : 'text-red-400'}`}>
                {openingPending ? 'The opening scene is being written...' : 'The opening scene could not be written.'}
              </p>
            )}
            {session.gameOver ? (
              <button onClick={onEnter} className="text-slate-500 hover:text-slate-300 font-black uppercase text-xs tracking-widest transition-colors">
                View Chronicle
              </button>
            ) : introPending && !openingPending && (
              // Skip only does something while the intro is still being written: Begin Adventure is
              // disabled then. Once the intro is ready, Begin Adventure is the only way forward.
              // While the opening scene is still being written there is nothing to skip to.
              <button onClick={onEnter} className="text-slate-500 hover:text-slate-300 font-black uppercase text-xs tracking-widest transition-colors">
                Skip
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
