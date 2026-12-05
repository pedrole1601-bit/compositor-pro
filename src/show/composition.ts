import type { Cursor, LiveBackdrop, ShowItem, ShowState } from '../shared/show.js';
import { generated } from '../shared/show.js';
import { generatedBackground } from './background.js';
import { alignVideo } from './media-time.js';
import { backgroundStack } from './background-stack.js';

export function composition(root: HTMLElement, placeholder = '') {
  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  const layers = backgroundStack();
  const text = document.createElement('div');
  const words = document.createElement('div');
  const reference = document.createElement('div');
  words.className = 'words';
  reference.className = 'reference';
  text.append(words, reference);
  const status = document.createElement('div');
  status.className = 'composition-placeholder';
  status.textContent = placeholder;
  root.append(backdrop, layers.element, text, status);
  let mediaKey = '';
  let textKey = '';
  let scale = 1;
  let video: HTMLVideoElement | undefined;
  let videoStartedAt: number | null | undefined;
  let generator: ReturnType<typeof generatedBackground> | undefined;
  let outgoing: HTMLElement | null = null;
  let outgoingTimer = 0;
  let previousSlide = '';
  let previousChangeAt = 0;

  function clearOutgoing() {
    if (outgoingTimer) clearTimeout(outgoingTimer);
    outgoingTimer = 0;
    outgoing?.remove();
    outgoing = null;
  }

  function fit() {
    if (!text.clientHeight) return;
    let font = root.clientHeight * .082 * scale;
    const available = text.clientHeight;
    for (let attempts = 0; attempts < 12; attempts++) {
      text.style.fontSize = `${font}px`;
      if (text.scrollHeight <= available + 1) break;
      font *= .88;
    }
  }

  const observer = new ResizeObserver(fit);
  observer.observe(root);
  observer.observe(text);

  const render = (item: ShowItem | null, cursor: Cursor | null, display: ShowState['display'], take = 0, animate = true,
    sceneSource?: string | null, options: { silent?: boolean; excludeTelao?: boolean; videoStartedAt?: number | null; liveBackdrop?: LiveBackdrop | null } = {}) => {
    const textLook = item?.look;
    const look = options.liveBackdrop?.look ?? textLook;
    const slide = cursor && item?.slides[cursor.index];
    const stack = look?.layers;
    const hasLayers = !!stack?.length;
    const procedural = !hasLayers && look && Object.hasOwn(generated, look.background);
    const pageImageUrl = display !== 'black' && item?.kind === 'cena' && look?.background === 'paginas' &&
      typeof slide?.image === 'string' && /^\/uploads\/[\w.-]{1,220}\.jpg$/i.test(slide.image) ? slide.image : '';
    let scene = '';
    if (look?.background === 'cena' && display !== 'black') {
      if (!look.sceneId) scene = '/';
      else if (sceneSource === undefined) scene = `/api/compositor/scene-preview/${encodeURIComponent(look.sceneId)}`;
      else scene = sceneSource ?? '';
    }
    const media = hasLayers ? 'layers' : procedural ? 'generated' : look?.background === 'video' ? look.video : look?.background === 'cena' ? scene :
      look?.background === 'paginas' ? pageImageUrl : look?.background;
    videoStartedAt = options.liveBackdrop?.startedAt ?? options.videoStartedAt;
    backdrop.hidden = hasLayers;
    if (stack?.length) layers.update(stack, display !== 'black', videoStartedAt);
    else if (layers.element.children.length) layers.update([], false, videoStartedAt);
    else layers.element.hidden = true;
    if ((media ?? '') !== mediaKey) {
      mediaKey = media ?? '';
      generator?.pause();
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); video = undefined; }
      backdrop.replaceChildren();
      if (look?.background === 'video' && look.video) {
        video = document.createElement('video');
        video.src = look.video;
        video.loop = video.muted = video.autoplay = video.playsInline = true;
        const node = video;
        node.addEventListener('loadedmetadata', () => { if (video === node) alignVideo(node, videoStartedAt); }, { once: true });
        backdrop.append(video);
        if (!hasLayers) void video.play().catch(() => {});
      } else if (pageImageUrl) {
        const pageImage = document.createElement('img');
        pageImage.className = 'page-image';
        pageImage.alt = '';
        pageImage.decoding = 'async';
        pageImage.src = pageImageUrl;
        backdrop.append(pageImage);
      } else if (scene) {
        const frame = document.createElement('iframe');
        frame.src = `/?${new URLSearchParams({ ...(scene === '/' ? {} : { 'render-scene': scene }), ...(options.silent || sceneSource === undefined ? { silent: '1' } : {}), ...(options.excludeTelao ? { 'exclude-telao': '1' } : {}) })}`;
        frame.title = 'Cena do compositor';
        frame.tabIndex = -1;
        frame.setAttribute('aria-hidden', 'true');
        backdrop.append(frame);
      } else if (procedural) {
        generator ??= generatedBackground();
        backdrop.append(generator.field);
      }
    }
    if (look) {
      root.style.setProperty('--tint', look.color);
      root.style.setProperty('--period', `${22 / look.speed}s`);
      root.style.setProperty('--shade', `${look.shade / 100}`);
      if (video) {
        video.playbackRate = look.speed;
        alignVideo(video, videoStartedAt);
        if (hasLayers) video.pause();
      }
      if (procedural) generator?.update(look, display !== 'black');
    }
    if (textLook) {
      root.style.setProperty('--reveal', `${textLook.duration}ms`);
      scale = textLook.size / 100;
    }
    root.toggleAttribute('data-black', display === 'black' && (!!item || !placeholder));
    status.hidden = !!item || !placeholder;
    const visible = !!item && !!slide && !!slide.text && display === 'text';
    const slideId = visible ? JSON.stringify([cursor, slide.text, item.id]) : '';
    const slideChanged = !!slideId && !!previousSlide && slideId !== previousSlide;
    const transitionDuration = textLook?.duration ?? 740;
    const now = performance.now();
    const crossfade = textLook?.effect === 'crossfade';
    const motionAllowed = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mayCrossfade = crossfade && motionAllowed && slideChanged && visible &&
      now - previousChangeAt >= transitionDuration * 0.65;
    if (!visible) clearOutgoing();
    text.hidden = !visible;
    const identity = visible ? JSON.stringify([cursor, slide.text, item.kind, item.reference, textLook!.effect, textLook!.duration, textLook!.stagger, take]) : '';
    if (identity !== textKey) {
      const outgoingText = mayCrossfade && !text.hidden ? text.cloneNode(true) as HTMLElement : null;
      clearOutgoing();
      textKey = identity;
      text.className = '';
      words.replaceChildren();
      if (visible) {
        slide.text.split('\n').forEach((line, i) => {
          const row = document.createElement('span');
          row.className = 'line';
          row.style.setProperty('--delay', `${Math.min(i, 9) * (textLook!.stagger ?? 75)}ms`);
          row.textContent = line;
          words.append(row);
        });
        reference.textContent = item.reference;
        reference.hidden = !item.reference;
        text.className = 'projected-text';
        if (item.kind === 'passagem') text.classList.add('passage');
        fit();
        text.classList.add(textLook!.effect);
        if (crossfade && motionAllowed && (!slideChanged || mayCrossfade)) {
          text.classList.add('crossfade-in');
          text.style.setProperty('--crossfade-duration', `${transitionDuration}ms`);
        }
      }
      if (outgoingText) {
        outgoing = outgoingText;
        outgoing.classList.remove('crossfade-in');
        outgoing.classList.add('outgoing-text');
        outgoing.style.setProperty('--crossfade-duration', `${transitionDuration}ms`);
        root.append(outgoing);
        outgoingTimer = window.setTimeout(clearOutgoing, transitionDuration + 80);
      }
    }
    if (slideChanged || (!previousSlide && slideId)) previousChangeAt = now;
    if (!visible) previousSlide = '';
    else previousSlide = slideId;
    if (visible) fit();
  };
  const resetTransition = () => {
    clearOutgoing();
    text.classList.remove('crossfade-in');
    previousSlide = '';
    previousChangeAt = performance.now();
  };
  return Object.assign(render, { resetTransition });
}
