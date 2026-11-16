import { expect, it } from 'vitest';
import { buildSampleProject } from '../domain/sample';

// The sample store must render exactly as before the import work: same geometry, same zones, same paths.
it('sample floor plan geometry is unchanged', () => {
  const fp = buildSampleProject().floorPlan;
  const objects = fp.objects.map(({ id: _id, ...rest }) => rest);
  expect({ ...fp, objects }).toMatchSnapshot();
});
