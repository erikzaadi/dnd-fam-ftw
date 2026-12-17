import { Link } from 'react-router-dom';
import { imgSrc } from '../lib/api';

const HIGHLIGHTS = [
  { icon: '✍️', text: 'Type anything: "offer the troll a sandwich" is a valid plan.' },
  { icon: '📱', text: 'Every phone and tablet at the table follows along live.' },
  { icon: '🎲', text: 'No prep, no rulebook, no DM needed: the AI runs the story and rolls the dice.' },
];

const SCREENSHOTS = [
  { src: '/images/home_banner.webp', alt: 'A party of heroes setting out on an adventure' },
  { src: '/images/onboarding/scene_inn.webp', alt: 'A story scene in a cozy fantasy inn' },
];

/** What the game is, for signed-out visitors. Sits after the sign-in card so returning players reach it first. */
export const LoginPitch = () => (
  <section aria-labelledby="login-pitch-title" className="max-w-md w-full space-y-5 text-left">
    <div>
      <h1 id="login-pitch-title" className="text-xl sm:text-2xl font-display font-black text-amber-400 italic tracking-tighter">
        AI DM: family D&amp;D night
      </h1>
      <p className="text-slate-300 text-sm mt-2">
        A family-friendly story game for short, hilarious evenings. Pick heroes, the AI Dungeon Master narrates,
        and you say what your hero tries in your own words.
      </p>
    </div>

    <ul className="space-y-2">
      {HIGHLIGHTS.map(item => (
        <li key={item.icon} className="flex gap-3 text-slate-300 text-sm">
          <span aria-hidden="true" className="flex-shrink-0">{item.icon}</span>
          <span>{item.text}</span>
        </li>
      ))}
    </ul>

    <div className="grid grid-cols-2 gap-3">
      {SCREENSHOTS.map(shot => (
        <img
          key={shot.src}
          src={imgSrc(shot.src)}
          alt={shot.alt}
          loading="lazy"
          decoding="async"
          className="w-full aspect-video object-cover rounded-2xl border-2 border-slate-800"
        />
      ))}
    </div>

    <Link
      to="/how-to-play"
      className="inline-block text-amber-400 hover:text-amber-300 font-bold text-sm underline underline-offset-2 transition-colors"
    >
      How to Play
    </Link>
  </section>
);
