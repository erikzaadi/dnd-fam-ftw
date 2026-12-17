import { Link } from 'react-router-dom';

// The way into the game from a shared story or hero page.
export const PlayButton = () => (
  <Link
    to="/login"
    className="block w-full py-3 bg-amber-500 hover:bg-amber-400 rounded-[20px] font-black uppercase italic tracking-tighter text-slate-950 text-center transition-colors"
  >
    Play your own adventure
  </Link>
);
