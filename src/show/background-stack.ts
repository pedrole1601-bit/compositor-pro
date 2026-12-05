import type { BackgroundLayer, Look } from '../shared/show.js';
import { generatedBackground } from './background.js';
import { alignVideo } from './media-time.js';
import './background-stack.css';

interface LayerView {
  layer: HTMLElement;
  motion: HTMLElement;
  media: HTMLElement;
  kind: BackgroundLayer['kind'];
  source: string;
  video?: HTMLVideoElement;
  generator?: ReturnType<typeof generatedBackground>;
  startedAt?: number | null;
  active: boolean;
}

const blends: Record<BackgroundLayer['blend'], string> = {
  normal: 'normal', screen: 'screen', multiply: 'multiply', overlay: 'overlay', lighten: 'lighten', 'plus-lighter': 'plus-lighter',
};

function patternLook(layer: BackgroundLayer): Look {
  return {
    background: layer.pattern,
    color: layer.color,
    accentColor: layer.accentColor,
    speed: layer.speed,
    shade: 0,
    size: 100,
    effect: 'corte',
    duration: 0,
    video: '',
    intensity: 68,
    seed: layer.seed,
    vignette: 0,
    grain: 0,
  };
}

function createLayer(layer: BackgroundLayer): LayerView {
  const node = document.createElement('div');
  node.className = 'background-stack__layer';
  node.dataset.layerId = layer.id;
  node.setAttribute('aria-hidden', 'true');
  const motion = document.createElement('div');
  motion.className = 'background-stack__motion';
  const media = document.createElement('div');
  media.className = 'background-stack__media';
  motion.append(media);
  node.append(motion);
  return { layer: node, motion, media, kind: layer.kind, source: '', active: false };
}

function releaseContent(view: LayerView) {
  view.generator?.dispose();
  view.generator = undefined;
  if (view.video) {
    view.video.pause();
    view.video.removeAttribute('src');
    view.video.load();
    view.video = undefined;
  }
  view.media.replaceChildren();
  view.media.style.background = '';
  view.media.style.backgroundImage = '';
  view.media.style.backgroundColor = '';
}

function clearView(view: LayerView) {
  releaseContent(view);
  view.layer.remove();
}

export function backgroundStack() {
  const element = document.createElement('div');
  element.className = 'background-stack';
  element.setAttribute('aria-hidden', 'true');
  const views = new Map<string, LayerView>();
  let startedAt: number | null | undefined;

  function updateLayer(view: LayerView, layer: BackgroundLayer, visible: boolean, time: number | null | undefined) {
    const active = visible && layer.visible && layer.opacity > 0;
    const nextSource = layer.kind === 'image' || layer.kind === 'video' ? layer.media : '';
    const contentChanged = view.kind !== layer.kind || view.source !== nextSource;
    if (contentChanged) {
      releaseContent(view);
      view.kind = layer.kind;
      view.source = nextSource;
    }

    view.layer.style.opacity = String(Math.min(100, Math.max(0, layer.opacity)) / 100);
    view.layer.style.mixBlendMode = blends[layer.blend];
    view.layer.style.setProperty('--layer-x', `${layer.x}%`);
    view.layer.style.setProperty('--layer-y', `${layer.y}%`);
    view.layer.style.setProperty('--layer-scale', String(layer.scale / 100));
    view.layer.style.setProperty('--layer-rotation', `${layer.rotation}deg`);
    view.layer.style.setProperty('--layer-blur', `${Math.max(0, layer.blur)}px`);
    view.layer.style.setProperty('--layer-duration', `${22 / Math.max(.05, layer.speed || 1)}s`);
    view.layer.dataset.motion = layer.speed > 0 ? layer.motion : 'none';
    view.layer.toggleAttribute('data-paused', !active);
    view.layer.hidden = !active;
    view.active = active && layer.speed > 0;

    if (layer.kind === 'color') {
      view.media.style.backgroundColor = layer.color;
    } else if (layer.kind === 'gradient') {
      view.media.style.backgroundImage = `linear-gradient(135deg, ${layer.color}, ${layer.accentColor})`;
      view.media.style.backgroundColor = '';
    } else if (layer.kind === 'pattern') {
      if (active) {
        view.generator ??= generatedBackground();
        if (!view.generator.field.parentElement) view.media.append(view.generator.field);
      }
      view.generator?.update(patternLook(layer), active);
    } else if (layer.kind === 'image' && layer.media) {
      let image = view.media.querySelector('img');
      if (!image) {
        image = document.createElement('img');
        image.className = 'background-stack__image';
        image.alt = '';
        image.decoding = 'async';
        view.media.append(image);
      }
      if (contentChanged || image.getAttribute('src') !== layer.media) image.src = layer.media;
    } else if (layer.kind === 'video' && layer.media) {
      if (!view.video) {
        const video = document.createElement('video');
        video.className = 'background-stack__video';
        video.src = layer.media;
        video.loop = true;
        video.muted = true;
        video.defaultMuted = true;
        video.autoplay = true;
        video.playsInline = true;
        const current = view;
        video.addEventListener('loadedmetadata', () => {
          if (current.video === video) alignVideo(video, current.startedAt);
        });
        view.video = video;
        view.media.append(video);
      }
      view.video.playbackRate = Math.max(.05, layer.speed);
      if (view.startedAt !== time || contentChanged) alignVideo(view.video, time);
      view.startedAt = time;
      if (view.active && !document.hidden) {
        if (view.video.paused) void view.video.play().catch(() => {});
      }
      else view.video.pause();
    }
  }

  function update(layers: BackgroundLayer[], visible: boolean, time?: number | null) {
    const next = layers.slice(0, 6);
    const ids = new Set(next.map(layer => layer.id));
    for (const [id, view] of views) {
      if (!ids.has(id)) {
        clearView(view);
        views.delete(id);
      }
    }
    if (time !== undefined) startedAt = time;
    const nowStartedAt = time === undefined ? startedAt : time;
    element.hidden = !visible || !next.some(layer => layer.visible && layer.opacity > 0);
    next.forEach((layer, index) => {
      let view = views.get(layer.id);
      if (!view) {
        view = createLayer(layer);
        views.set(layer.id, view);
      }
      view.layer.style.zIndex = String(index);
      updateLayer(view, layer, visible, nowStartedAt);
      if (element.children[index] !== view.layer) element.insertBefore(view.layer, element.children[index] ?? null);
    });
  }

  function pause() {
    element.hidden = true;
    for (const view of views.values()) {
      view.active = false;
      view.layer.setAttribute('data-paused', '');
      view.generator?.pause();
      view.video?.pause();
    }
  }

  document.addEventListener('visibilitychange', () => {
    for (const view of views.values()) {
      if (!view.video) continue;
      if (!document.hidden && view.active && view.video.playbackRate > 0) void view.video.play().catch(() => {});
      else view.video.pause();
    }
  });

  return { element, update, pause };
}
