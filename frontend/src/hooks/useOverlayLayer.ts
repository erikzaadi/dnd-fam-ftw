import { useEffect, useRef } from 'react';
import { closeLayer, isTopLayer, openLayer, type LayerKind } from '../lib/layers';

interface OverlayLayerOptions {
  kind?: LayerKind;
  // False while the overlay is mounted but not showing.
  active?: boolean;
  // Extra keys for the overlay, handled only while it is the top layer (e.g. '?' or Enter).
  onKey?: (e: KeyboardEvent) => void;
}

// Registers an open overlay so Esc closes only the top one and page shortcuts pause behind dialogs.
// The overlay that handles a key marks it handled (preventDefault), so a lower overlay or the page
// can't act on the same press, even after React has already removed the closed overlay.
export const useOverlayLayer = (onEscape: (() => void) | null, { kind = 'dialog', active = true, onKey }: OverlayLayerOptions = {}): void => {
  const escapeRef = useRef(onEscape);
  const keyRef = useRef(onKey);

  useEffect(() => {
    escapeRef.current = onEscape;
    keyRef.current = onKey;
  });

  useEffect(() => {
    if (!active) {
      return;
    }
    const id = openLayer(kind);
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isTopLayer(id)) {
        return;
      }
      if (e.key === 'Escape' && escapeRef.current) {
        e.preventDefault();
        escapeRef.current();
        return;
      }
      keyRef.current?.(e);
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
      closeLayer(id);
    };
  }, [kind, active]);
};
