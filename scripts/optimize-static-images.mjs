import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../frontend/public/images/', import.meta.url));
for (const file of await readdir(root, { recursive: true })) {
  const name = basename(file);
  // The manifest and Apple touch icon require their dedicated PNG sizes.
  if (!name.endsWith('.png') || ['icon_192.png', 'icon_512.png'].includes(name)) {
    continue;
  }
  const width = name.startsWith('icon_') ? 256 : name.startsWith('avatar_') ? 512 : 1280;
  const output = file.replace(/\.png$/, '.webp');
  const info = await sharp(join(root, file))
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toFile(join(root, output));
  console.log(`${output} ${info.width}x${info.height} ${info.size} bytes`);
}
