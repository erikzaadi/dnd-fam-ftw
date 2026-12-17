import { expect, it } from 'vitest';
import { imgSrc, publicAssetUrl } from './api';

it.each(['default_scene', 'intervention_dragon', 'sanctuary_light', 'onboarding/preview',
  'onboarding/avatar_brom', 'onboarding/scene_inn'])('resolves saved %s artwork', name => {
  expect(imgSrc(`/images/${name}.png`)).toBe(publicAssetUrl(`/images/${name}.webp`));
});

it('preserves external and unrelated PNGs', () => {
  const external = 'https://example.com/images/default_scene.png';
  expect(imgSrc(external)).toBe(external);
  expect(imgSrc('/images/custom.png')).toBe(publicAssetUrl('/images/custom.png'));
});
