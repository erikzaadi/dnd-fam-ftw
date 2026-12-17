import { useState } from 'react';
import type { ReactNode } from 'react';
import { imgSrc } from '../../lib/api';

// Layout pieces shared by the step-by-step wizards (first-run settings, campaign wizard).

export const StepButton = ({
  active,
  title,
  description,
  onClick,
  children,
}: {
  active: boolean;
  title: string;
  description: string;
  onClick: () => void;
  children?: ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={`min-h-[92px] rounded-2xl border-2 px-4 py-3 text-left transition-all ${active ? 'border-amber-500 bg-amber-600/15 text-white' : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:border-slate-500'}`}
  >
    {children}
    <span className="block text-sm font-black uppercase tracking-widest text-amber-300">{title}</span>
    <span className="mt-1 block text-sm leading-snug">{description}</span>
  </button>
);

// Progress dots: one per step, the current one bright, done ones dim. Each dot jumps to its step.
// Dots shrink to fit, so ten steps still fit a phone.
export const WizardProgress = ({
  labels,
  current,
  onSelect,
}: {
  labels: string[];
  current: number;
  onSelect: (index: number) => void;
}) => (
  <div className="flex min-w-0 flex-1 gap-1">
    {labels.map((label, index) => (
      <button
        key={label}
        type="button"
        onClick={() => onSelect(index)}
        className={`h-2.5 min-w-0 max-w-10 flex-1 rounded-full transition-colors ${index === current ? 'bg-amber-500' : index < current ? 'bg-amber-800' : 'bg-slate-800'}`}
        aria-label={`Go to ${label}`}
        aria-current={index === current ? 'step' : undefined}
      />
    ))}
  </div>
);

// A bundled picture that falls back to the DM placeholder when it fails to load (for
// pictures that are generated and committed separately).
export const WizardPicture = ({ src, className }: { src: string; className: string }) => {
  const [current, setCurrent] = useState(imgSrc(src));
  const fallback = imgSrc('/images/dm_thinking.webp');
  return (
    <img
      src={current}
      onError={() => {
        if (current !== fallback) {
          setCurrent(fallback);
        }
      }}
      alt=""
      className={className}
    />
  );
};
