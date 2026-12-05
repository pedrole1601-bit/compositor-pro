import type { Generated, Look } from './show.js';

export type BackgroundRecipe = Pick<Look, 'color' | 'accentColor' | 'intensity' | 'vignette' | 'grain' | 'speed' | 'shade' | 'seed' | 'patternScale' | 'patternAngle'> & { background: Generated };
export interface BackgroundPreset { id: string; title: string; recipe: BackgroundRecipe }
