import type { BackgroundLayer } from './background-presets.js';

export const effects = {
  corte: 'Corte', dissolve: 'Dissolver', revelar: 'Revelar linhas', foco: 'Entrar em foco',
  subir: 'Subir', cortina: 'Cortina', expandir: 'Expandir', crossfade: 'Crossfade', rastroluz: 'Rastro de luz',
};
export const generated = {
  aurora: { name: 'Aurora', color: '#657dff', seed: 12 },
  nevoa: { name: 'Névoa', color: '#ca8159', seed: 26 },
  ondas: { name: 'Ondas de luz', color: '#4d94f0', seed: 39 },
  poeira: { name: 'Poeira de luz', color: '#e1ae65', seed: 43 },
  horizonte: { name: 'Horizonte', color: '#e88e60', seed: 57 },
  prisma: { name: 'Prisma', color: '#ad70ed', seed: 62 },
  agua: { name: 'Água', color: '#50b8be', seed: 76 },
  brasas: { name: 'Brasas', color: '#f0764f', seed: 88 },
  nebulosa: { name: 'Nebulosa', color: '#72b8d2', accentColor: '#d8a0dc', seed: 103 },
  feixes: { name: 'Feixes de luz', color: '#f0c77a', accentColor: '#d5e6ff', seed: 117 },
  bokeh: { name: 'Bokeh dourado', color: '#da9b61', accentColor: '#7160ae', seed: 198 },
  pelicula: { name: 'Luz anamórfica', color: '#4d88b4', accentColor: '#db946f', seed: 314 },
  seda: { name: 'Seda líquida', color: '#7357cc', accentColor: '#304fae', seed: 367 },
  vitral: { name: 'Vitral prismático', color: '#54b6d7', accentColor: '#865aea', seed: 425 },
  eclipse: { name: 'Eclipse âmbar', color: '#e3a753', accentColor: '#b64a45', seed: 482 },
  constelacao: { name: 'Constelação', color: '#409d9c', accentColor: '#7b8ae4', seed: 553 },
};
export const sources = { video: 'Vídeo', cena: 'Cena do compositor', preto: 'Preto', paginas: 'Páginas importadas' };
export type Generated = keyof typeof generated;
export type { BackgroundLayer } from './background-presets.js';
export const kinds = { letra: 'Letra', passagem: 'Passagem', aviso: 'Aviso', cena: 'Cena' };

export interface Slide {
  label: string;
  text: string;
  beat: number | null;
  image?: string;
}

export interface Look {
  background: Generated | keyof typeof sources;
  color: string;
  speed: number;
  shade: number;
  size: number;
  effect: keyof typeof effects;
  duration: number;
  video: string;
  intensity?: number;
  seed?: number;
  stagger?: number;
  accentColor?: string;
  vignette?: number;
  grain?: number;
  patternScale?: number;
  patternAngle?: number;
  sceneId?: string;
  layers?: BackgroundLayer[];
}

export interface ShowItem {
  id: string;
  title: string;
  kind: keyof typeof kinds;
  reference: string;
  bpm: number;
  slides: Slide[];
  look: Look;
}

export interface Cursor { id: string; index: number }
export interface Transport { source: 'clock' | 'midi'; startedAt: number; beat: number }
export interface StageMessage { text: string; target: string | null }
export interface LiveBackdrop { kind: 'style' | 'video'; id: string; title: string; look: Look; startedAt: number }
export interface AutoAdvance { seconds: number; repeat: boolean; nextAt: number }
export interface ProjectionSettings { monitor: string; fullscreen: boolean; fit: 'letterbox' | 'fill' }
export interface StageScreen {
  id: string;
  name: string;
  monitor: string;
  fullscreen: boolean;
  layout: 'stack' | 'columns' | 'current';
  clock: boolean;
  tempo: boolean;
  size: number;
}
export interface ScreenSettings { projection: ProjectionSettings; stages: StageScreen[]; revision: number }
export const defaultStage: StageScreen = {
  id: 'principal', name: 'Retorno principal', monitor: 'window', fullscreen: false,
  layout: 'stack', clock: true, tempo: true, size: 100,
};
export const defaultScreens: ScreenSettings = {
  projection: { monitor: 'auto', fullscreen: true, fit: 'letterbox' }, stages: [defaultStage], revision: 0,
};
export interface ShowState {
  library: ShowItem[];
  screens: ScreenSettings;
  revision: number;
  live: Cursor | null;
  display: 'text' | 'background' | 'black';
  transport: Transport | null;
  item: ShowItem | null;
  next: { title: string; slide: Slide } | null;
  take: number;
  resume?: Cursor | null;
  recoveredLibrary?: boolean;
  overlay?: import('./onair.js').OnAirOverlay | null;
  sceneSource?: string | null;
  videoStartedAt?: number | null;
  stageMessage?: StageMessage | null;
  liveBackdrop?: LiveBackdrop | null;
  outputLocked?: boolean;
  autoAdvance?: AutoAdvance | null;
}

export const defaultLook: Look = {
  background: 'aurora', color: '#7187f5', speed: 1, shade: 30, size: 100,
  effect: 'revelar', duration: 740, video: '',
};

export const demo: ShowItem[] = [
  {
    id: 'exemplo-louvor', title: 'Canto de esperança', kind: 'letra', reference: '', bpm: 84,
    look: { ...defaultLook }, slides: [
      { label: 'Verso 1', text: 'Quando a manhã se abre\nRenovamos nossa voz', beat: 1 },
      { label: 'Refrão', text: 'A esperança nos reúne\nUma só canção em nós', beat: 9 },
      { label: 'Ponte', text: 'Em cada passo de fé\nA tua luz nos conduz', beat: 17 },
    ],
  },
  {
    id: 'exemplo-passagem', title: 'Salmo 46', kind: 'passagem', reference: 'Salmo 46:10', bpm: 80,
    look: { ...defaultLook, background: 'nevoa', color: '#d98d64', effect: 'foco' },
    slides: [{ label: '', text: 'Aquietai-vos e sabei\nque eu sou Deus.', beat: null }],
  },
];

export function markedSlide(slides: Slide[], beat: number): number {
  return slides.findLastIndex(slide => slide.beat !== null && slide.beat <= beat);
}

export function adjacent(library: ShowItem[], cursor: Cursor, step: -1 | 1): Cursor | null {
  const position = library.findIndex(item => item.id === cursor.id);
  const current = library[position];
  if (!current) return null;
  const index = cursor.index + step;
  if (index >= 0 && index < current.slides.length) return { id: current.id, index };
  const next = library[position + step];
  return next ? { id: next.id, index: step === 1 ? 0 : next.slides.length - 1 } : null;
}
