// Open overlays, bottom to top. A "dialog" (confirm, popup, help overlay, level-up) pauses page
// shortcuts while open; a "view" (fullscreen image) only takes part in the Esc order.
export type LayerKind = 'dialog' | 'view';

interface Layer {
  id: number;
  kind: LayerKind;
}

const layers: Layer[] = [];
let nextId = 1;

export const openLayer = (kind: LayerKind): number => {
  const id = nextId++;
  layers.push({ id, kind });
  return id;
};

export const closeLayer = (id: number): void => {
  const index = layers.findIndex(layer => layer.id === id);
  if (index !== -1) {
    layers.splice(index, 1);
  }
};

export const isTopLayer = (id: number): boolean => layers[layers.length - 1]?.id === id;

export const isDialogOpen = (): boolean => layers.some(layer => layer.kind === 'dialog');

export const isAnyLayerOpen = (): boolean => layers.length > 0;

export const resetLayersForTests = (): void => {
  layers.length = 0;
};
