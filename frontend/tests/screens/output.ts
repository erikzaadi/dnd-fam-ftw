import path from 'node:path';

export const OUT_DIR = path.resolve(process.env.SCREENS_OUT ?? '/tmp/dnd-screens');
// Pictures of the code before the change, from an earlier run. Unset: take pictures only.
export const BASELINE_DIR = process.env.SCREENS_BASELINE && path.resolve(process.env.SCREENS_BASELINE);
