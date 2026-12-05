import type { Generated, Look } from './show.js';

export interface BackgroundLayer {
  /** Layers are persisted in compositing order, from bottom to top. */
  id: string;
  name: string;
  kind: 'color' | 'gradient' | 'pattern' | 'image' | 'video';
  visible: boolean;
  opacity: number;
  blend: 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten' | 'plus-lighter';
  x: number;
  y: number;
  scale: number;
  rotation: number;
  speed: number;
  motion: 'none' | 'drift' | 'pulse' | 'rotate';
  blur: number;
  color: string;
  accentColor: string;
  pattern: Generated;
  media: string;
  seed: number;
}
export type BackgroundRecipe = Pick<Look, 'color' | 'accentColor' | 'intensity' | 'vignette' | 'grain' | 'speed' | 'shade' | 'seed' | 'patternScale' | 'patternAngle' | 'layers'> & { background: Generated };
export interface BackgroundPreset { id: string; title: string; recipe: BackgroundRecipe }
