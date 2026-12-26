import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';

export function Previously({ id, summary, dismiss }: { id: string; summary: string; dismiss: () => void }) {
  const controls = useRef<HTMLDivElement>(null);
  useOverlayLayer(dismiss, { onKey: event => {
    const items = Array.from(controls.current?.querySelectorAll<HTMLElement>('button,a') ?? []);
    const index = items.findIndex(item => item === document.activeElement);
    if (event.key === 'Enter' && index < 0) {
      event.preventDefault();
      dismiss();
    } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      const delta = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
      items[(index + delta + items.length) % items.length]?.focus();
    }
  } });
  return (
    <div role="dialog" aria-label="Previously" className="absolute inset-0 z-[65] grid place-items-center rounded-3xl bg-slate-950/75 p-3">
      <div className="max-h-full max-w-xl overflow-auto rounded-3xl border border-amber-500/40 bg-slate-900 p-6 shadow-xl">
        <h2 className="text-3xl font-black text-amber-300">Previously</h2>
        <p className="my-4 max-h-[30dvh] overflow-auto text-lg leading-relaxed">{summary}</p>
        <div ref={controls} className="flex flex-wrap items-center gap-3">
          <button autoFocus onClick={dismiss} className="rounded-xl bg-amber-500 px-6 py-3 font-black text-slate-950">Play</button>
          <Link className="p-2 underline" to={`/session/${id}/recap?view=tldr`}>Read the recap</Link>
          <Link className="p-2 underline" to={`/session/${id}/recap?view=movie`}>Watch the movie</Link>
        </div>
      </div>
    </div>
  );
}
