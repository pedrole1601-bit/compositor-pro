import './onair.css';
import type { OnAirOverlay } from '../shared/onair.js';

export function mountOnAir(parent: HTMLElement) {
  const layer = document.createElement('div');
  layer.className = 'onair-layer';
  layer.hidden = true;
  parent.append(layer);
  let current: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const resize = new ResizeObserver(syncSafeArea);

  function unreserve(): void {
    delete parent.dataset.airPosition;
    parent.style.removeProperty('--air-clearance');
  }

  function syncSafeArea(): void {
    const card = layer.firstElementChild as HTMLElement | null;
    const position = layer.dataset.position;
    if (!card || layer.hidden || position === 'center') { unreserve(); return; }
    const padding = getComputedStyle(layer);
    const horizontal = position === 'right';
    const inset = Number.parseFloat(horizontal ? padding.paddingRight : padding.paddingTop) || 0;
    const size = horizontal ? card.offsetWidth : card.offsetHeight;
    parent.dataset.airPosition = position;
    parent.style.setProperty('--air-clearance', `${size + inset * 1.45}px`);
  }

  return (overlay?: OnAirOverlay | null) => {
    if (overlay?.id === current) return;
    current = overlay?.id;
    clearTimeout(timer);
    resize.disconnect();
    layer.replaceChildren();
    layer.hidden = !overlay || (overlay.expiresAt !== null && overlay.expiresAt <= Date.now());
    if (!overlay || layer.hidden) { unreserve(); return; }
    layer.dataset.position = overlay.position;
    const card = document.createElement('div');
    card.className = `onair-card onair-${overlay.type}`;
    if (overlay.png) {
      const image = document.createElement('img');
      image.src = overlay.png;
      image.alt = 'Código QR projetado';
      card.append(image);
    }
    if (overlay.title || overlay.body) {
      const copy = document.createElement('div');
      copy.className = 'onair-copy';
      if (overlay.title) {
        const title = document.createElement('strong');
        title.textContent = overlay.title;
        copy.append(title);
      }
      if (overlay.body) {
        const body = document.createElement('p');
        body.textContent = overlay.body;
        copy.append(body);
      }
      card.append(copy);
    }
    layer.append(card);
    resize.observe(layer);
    resize.observe(card);
    syncSafeArea();
    if (overlay.expiresAt !== null) timer = setTimeout(() => {
      resize.disconnect(); layer.hidden = true; unreserve();
    }, Math.max(0, overlay.expiresAt - Date.now()));
  };
}
