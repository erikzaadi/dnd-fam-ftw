import { useEffect, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';

interface Props {
  name: string;
  actions: { label: string; run: () => void }[];
}

export function AdventureMenu({ name, actions }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    menu.current?.querySelector('button')?.focus();
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div
      ref={root}
      className="relative shrink-0"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <Tooltip content="Adventure options" portal wrapperClassName="flex">
        <button
          ref={trigger}
          aria-label={`Options for ${name}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(value => !value)}
          className="size-11 rounded-xl bg-slate-800 text-xl font-bold hover:bg-slate-700"
        >
          ⋯
        </button>
      </Tooltip>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={name}
          className="absolute right-0 top-full z-30 mt-1 w-48 rounded-2xl border border-slate-600 bg-slate-900 p-2 shadow-xl"
          onKeyDown={event => {
            const items = Array.from(event.currentTarget.querySelectorAll('button'));
            const index = items.findIndex(item => item === document.activeElement);
            if (event.key === 'Escape') {
              setOpen(false);
              trigger.current?.focus();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              const delta = event.key === 'ArrowDown' ? 1 : -1;
              items[(index + delta + items.length) % items.length].focus();
            } else {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {actions.map(({ label, run }) => (
            <button
              key={label}
              role="menuitem"
              tabIndex={-1}
              className="block w-full rounded-lg px-3 py-3 text-left font-bold hover:bg-slate-800 focus:bg-slate-700"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                run();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
