import { expect, it } from 'vitest';
import { buildSampleProject } from '../domain/sample';

// fixtures/generate.py reads this JSON. Regenerate with `npx vitest run -u`, then rerun generate.py.
it('fixtures/store_24x16/store.json matches the sample store', async () => {
  const fp = buildSampleProject().floorPlan;
  const store = {
    widthM: fp.widthM,
    depthM: fp.depthM,
    objects: fp.objects.map(({ kind, name, x, y, rotation, width, depth, height }) => ({ kind, name, x, y, rotation, width, depth, height })),
    zones: fp.zones.map(({ name, categoryId, x, y, width, depth }) => ({ name, categoryId, x, y, width, depth })),
  };
  await expect(JSON.stringify(store, null, 1) + '\n').toMatchFileSnapshot('../../../fixtures/store_24x16/store.json');
});
