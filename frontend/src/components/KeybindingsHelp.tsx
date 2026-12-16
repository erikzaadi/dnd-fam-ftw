import { useOverlayLayer } from '../hooks/useOverlayLayer';

export interface Keybinding {
  key: string;
  action: string;
}

export interface KeybindingSection {
  // Shown above the section's rows; leave out for a single plain list.
  title?: string;
  bindings: Keybinding[];
}

interface KeybindingsHelpProps {
  sections: KeybindingSection[];
  onClose: () => void;
}

export const KeybindingsHelp = ({ sections, onClose }: KeybindingsHelpProps) => {
  useOverlayLayer(onClose, {
    onKey: e => {
      if (e.key === '?') {
        e.preventDefault();
        onClose();
      }
    },
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Keyboard shortcuts"
        className="bg-slate-900 border border-slate-700 rounded-2xl p-6 shadow-2xl min-w-64 max-w-lg max-h-[85dvh] overflow-y-auto animate-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        <h3 className="text-amber-400 font-black uppercase tracking-widest text-sm mb-4">Keyboard Shortcuts</h3>
        <div className="flex flex-col gap-4">
          {sections.map((section, sectionIndex) => (
            <section key={section.title ?? sectionIndex} className="flex flex-col gap-2">
              {section.title && (
                <h4 className="text-slate-500 text-[10px] font-black uppercase tracking-widest">{section.title}</h4>
              )}
              {section.bindings.map(({ key, action }) => (
                <div key={`${key} ${action}`} className="flex items-center gap-6 justify-between">
                  <kbd className="px-2 py-0.5 bg-slate-800 border border-slate-600 rounded text-xs font-mono text-slate-200 shrink-0">{key}</kbd>
                  <span className="text-slate-400 text-sm text-right">{action}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <p className="text-slate-600 text-xs mt-5 text-center">press ? or Esc to close</p>
      </div>
    </div>
  );
};
