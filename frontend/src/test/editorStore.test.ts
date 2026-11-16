import { describe, expect, it } from 'vitest';
import { useEditor } from '../store/editorStore';

describe('editorStore defaults (PLAN-2D-r2 §3.4)', () => {
  it('hides the reference underlay so imports show the layout only', () => {
    expect(useEditor.getState().layers.underlay).toBe(false);
  });
});
