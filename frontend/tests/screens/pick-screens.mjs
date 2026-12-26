// Which screens to take pictures of, from a pull request's changed files.
//
//   node tests/screens/pick-screens.mjs [<file with one changed path per line>]
//
// Reads the paths from stdin without a file, and the pull request body from PR_BODY.
// A "Screens: home, play" line in the body adds known ids, "Screens: none" picks none.
// Prints one id per line.
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import process from 'node:process';
import { SCREENS } from './screens.ts';

export const MAX_SCREENS = 8;

// The ids on the body's "Screens:" line. HTML comments are skipped: the pull request
// template explains the line in one.
const requestedIds = body => {
  const line = body.replace(/<!--[\s\S]*?-->/g, '').match(/^[ \t]*Screens:(.*)$/im);
  return line ? line[1].split(/[\s,]+/).filter(Boolean).map(id => id.toLowerCase()) : [];
};

export const pickScreens = (paths, body = '') => {
  const requested = requestedIds(body);
  if (requested.length === 1 && requested[0] === 'none') {
    return { ids: [], dropped: 0 };
  }
  const ids = SCREENS
    .filter(screen => requested.includes(screen.id) || screen.paths.some(glob => paths.some(path => matchesGlob(path, glob))))
    .map(screen => screen.id);
  return { ids: ids.slice(0, MAX_SCREENS), dropped: Math.max(0, ids.length - MAX_SCREENS) };
};

if (import.meta.main) {
  const paths = readFileSync(process.argv[2] ?? 0, 'utf8').split('\n').filter(Boolean);
  const { ids, dropped } = pickScreens(paths, process.env.PR_BODY);
  if (dropped > 0) {
    console.error(`${dropped} more screens match: only the first ${MAX_SCREENS} are captured.`);
  }
  console.log(ids.join('\n'));
}
