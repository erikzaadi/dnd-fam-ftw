import { useRef, useState, type ReactNode } from 'react';

export function MobileActionsSheet({ children, tutorial, onClose }: { tutorial: boolean; children: ReactNode; onClose: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const startY = useRef<number | null>(null);
  const dragged = useRef(false);

  return (
    <section
      aria-label="Turn actions"
      data-testid="actions-sheet"
      className={`fixed inset-x-0 bottom-0 z-[85] flex flex-col bg-slate-950 px-3 pb-[max(.75rem,env(safe-area-inset-bottom))] xl:hidden motion-safe:transition-[height] motion-safe:duration-200 ${tutorial ? '' : 'motion-safe:starting:h-0'} ${expanded ? 'h-dvh' : 'h-[60dvh] rounded-t-3xl border-t border-slate-700'}`}
    >
      <div className="relative flex shrink-0 items-center justify-end py-2">
        <button
          type="button"
          aria-label={expanded ? 'Collapse actions' : 'Expand actions'}
          aria-expanded={expanded}
          className="absolute left-1/2 flex h-11 w-24 -translate-x-1/2 touch-none items-center justify-center cursor-ns-resize"
          onPointerDown={event => {
            event.currentTarget.setPointerCapture(event.pointerId);
            startY.current = event.clientY;
            dragged.current = false;
          }}
          onPointerCancel={() => {
            startY.current = null;
          }}
          onPointerUp={event => {
            if (startY.current === null) {
              return;
            }
            const delta = event.clientY - startY.current;
            startY.current = null;
            dragged.current = Math.abs(delta) > 24;
            if (delta > 24) {
              onClose();
            } else if (delta < -24) {
              setExpanded(true);
            }
          }}
          onClick={event => {
            if (!dragged.current || event.detail === 0) {
              setExpanded(value => !value);
            }
          }}
        >
          <span className="h-1.5 w-14 rounded-full bg-slate-400" />
        </button>
        <button type="button" onClick={onClose} className="rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300">
          Hide actions
        </button>
      </div>
      {children}
    </section>
  );
}
