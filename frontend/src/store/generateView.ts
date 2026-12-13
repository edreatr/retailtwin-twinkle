import { create } from 'zustand';

/**
 * Which half of the Generate page the workflow bar opened: making a layout (brief and search) or comparing the result
 * with the current layout. Both live on the 'generate' stage; the bar shows them as two tabs.
 */
export const useGenerateView = create<{ view: 'make' | 'compare'; canCompare: boolean; decided: boolean }>(() => ({ view: 'make', canCompare: false, decided: false }));
export const setGenerateView = (view: 'make' | 'compare') => useGenerateView.setState({ view });
