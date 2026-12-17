import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { imgSrc } from '../lib/api';
import { FullscreenImage } from './FullscreenImage';
import { useAuth } from '../contexts/AuthContext';
import { AccountMenu } from './AccountMenu';

export const SiteHeader = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const isHome = location.pathname === '/';
  const [fullscreen, setFullscreen] = useState(false);
  const { enabled, user } = useAuth();
  // Public pages (How to Play) can be open while signed out: back goes to sign-in.
  const signedOut = enabled && !user;

  return (
    <div className="relative flex-shrink-0 z-[20]">
      {enabled && user && <AccountMenu />}
      {fullscreen && <FullscreenImage url={imgSrc('/images/home_banner.webp')} onClose={() => setFullscreen(false)} />}
      <div
        className={`relative ${isHome ? 'h-40 md:h-52' : 'h-28 md:h-36'} overflow-hidden border-b border-slate-800/60 shadow-2xl cursor-zoom-in`}
        onClick={() => setFullscreen(true)}
      >
        {!isHome && (
          <button
            onClick={e => {
              e.stopPropagation(); navigate(signedOut ? '/login' : '/');
            }}
            className="absolute top-3 left-3 z-10 text-slate-300 hover:text-white bg-slate-950/60 backdrop-blur-sm rounded-full w-9 h-9 flex items-center justify-center transition-colors"
            aria-label={signedOut ? 'Back to sign in' : 'Back to home'}
          >
            ←
          </button>
        )}
        <img src={imgSrc('/images/home_banner.webp')} className="w-full h-full object-cover animate-ken-burns" alt="" />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent" />
        {isHome && (
          <div className="absolute bottom-0 left-0 right-0 flex items-end justify-center pb-4 pointer-events-none">
            <div className="flex items-end gap-2 drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]">
              <span className="font-display font-black text-amber-400 italic tracking-tighter text-5xl md:text-7xl">
                🐉 AI DM
              </span>
              <img
                src={imgSrc('/images/icon_dice.webp')}
                alt=""
                className="w-12 h-12 md:w-[4.5rem] md:h-[4.5rem] object-contain mix-blend-screen mb-0.5 ml-2.5 rounded-full animate-dice-shake"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
