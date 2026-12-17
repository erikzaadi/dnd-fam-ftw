import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SiteHeader } from '../components/SiteHeader';
import { imgSrc } from '../lib/api';

export const NotFound = () => {
  const navigate = useNavigate();
  // The picture is generated separately; hide it until it exists.
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <div className="h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col overflow-hidden">
      <SiteHeader />
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-6 min-h-0">
        <div className="max-w-xl mx-auto space-y-5 text-center">
          {!imageFailed && (
            <img
              src={imgSrc('/images/not_found.webp')}
              onError={() => setImageFailed(true)}
              alt="A puzzled goblin holding a map upside down at a crossroads"
              className="w-full rounded-[32px] border-2 border-slate-800 shadow-2xl"
            />
          )}
          <h1 className="text-4xl md:text-5xl font-display font-black text-amber-500 italic tracking-tighter">This page doesn't exist</h1>
          <p className="text-slate-400">Even the goblin's map can't find it. The path may have moved, or the address has a typo.</p>
          <button
            onClick={() => navigate('/')}
            className="w-full py-3 bg-amber-500 hover:bg-amber-400 rounded-[20px] font-black uppercase italic tracking-tighter text-slate-950 transition-colors cursor-pointer"
          >
            Back to your adventures
          </button>
        </div>
      </div>
    </div>
  );
};
