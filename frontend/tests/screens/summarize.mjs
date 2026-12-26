// What a compare run found, as changes.json and pictures to show.
//
//   node tests/screens/summarize.mjs <SCREENS_OUT folder> <SCREENS_BASELINE folder>
//
// Writes <SCREENS_OUT>/changes/: changes.json, and for each screen that is changed or new
// <id>.<phone|wide>[.crop].<before|after|diff>.png.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { stripVTControlCharacters } from 'node:util';

const firstLine = message => stripVTControlCharacters(message ?? 'The run stopped').split('\n')[0].slice(0, 200);

const testsIn = suite => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(testsIn)];

// One entry per screen and size. The pictures are of the crop when that is what changed.
export const summarize = (report, manifest, baselineFiles) => {
  const titles = new Map(manifest.screens.map(({ id, title }) => [id, title]));
  return testsIn(report).map(spec => {
    const [id, size] = spec.title.split(' ');
    const result = spec.tests[0]?.results.at(-1);
    const entry = { id, title: titles.get(id) ?? id, size };
    const names = [`${id}.${size}.crop`, `${id}.${size}`];
    const taken = manifest.screens.find(screen => screen.id === id)?.files ?? [];
    const diffOf = name => result?.attachments.find(attachment => attachment.name === `${name}-diff.png`)?.path;
    // A size change can come without a diff picture; the two pictures still show it.
    const changed = names.find(name => result?.attachments.some(attachment => attachment.name === `${name}-actual.png`));
    const pictures = (name, kinds) => Object.fromEntries(kinds.map(kind => [kind, `${name}.${kind}.png`]));
    // Around a crop, the whole page after the change.
    const fullPage = name => name.endsWith('.crop') ? { full: `${id}.${size}.after.png` } : {};

    // The full picture comes first, so with it on disk the only failures left are differences.
    if (!changed && result?.status !== 'passed') {
      return { ...entry, status: 'failed', error: firstLine(result?.error?.message) };
    }
    if (changed) {
      return {
        ...entry,
        status: 'changed',
        ...pictures(changed, diffOf(changed) ? ['before', 'after', 'diff'] : ['before', 'after']),
        ...fullPage(changed),
        diffPath: diffOf(changed),
      };
    }
    if (!baselineFiles.includes(`${id}.${size}.png`)) {
      const shown = names.find(name => taken.includes(`${name}.png`));
      return { ...entry, status: 'new', ...pictures(shown, ['after']), ...fullPage(shown) };
    }
    return { ...entry, status: 'same' };
  });
};

if (import.meta.main) {
  const [outDir, baselineDir] = process.argv.slice(2);
  const read = name => JSON.parse(readFileSync(path.join(outDir, name), 'utf8'));
  const changesDir = path.join(outDir, 'changes');
  rmSync(changesDir, { recursive: true, force: true });
  mkdirSync(changesDir);
  const screens = summarize(read('report.json'), read('manifest.json'), readdirSync(baselineDir)).map(({ diffPath, ...screen }) => {
    const copy = (from, kind) => screen[kind] && copyFileSync(from, path.join(changesDir, screen[kind]));
    copy(path.join(baselineDir, `${screen.before}`.replace('.before', '')), 'before');
    copy(path.join(outDir, `${screen.after}`.replace('.after', '')), 'after');
    copy(path.join(outDir, `${screen.full}`.replace('.after', '')), 'full');
    copy(diffPath, 'diff');
    console.log(`${screen.status.padEnd(8)}${screen.id} ${screen.size}${screen.error ? `: ${screen.error}` : ''}`);
    return screen;
  });
  writeFileSync(path.join(changesDir, 'changes.json'), `${JSON.stringify({ screens }, null, 2)}\n`);
}
