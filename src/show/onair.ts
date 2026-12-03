import './onair.css';
import type { OnAirOverlay } from '../shared/onair.js';

export function mountOnAir(parent: HTMLElement) {
  const layer = document.createElement('div');
  layer.className = 'onair-layer';
  layer.hidden = true;
  parent.append(layer);
  let current: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tick: ReturnType<typeof setInterval> | undefined;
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
    clearInterval(tick);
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
    if (overlay.type === 'timer') {
      const readout = document.createElement('strong');
      readout.className = 'onair-time';
      card.append(readout);
      const renderTime = () => {
        const now = Date.now();
        if (overlay.timerMode === 'clock') readout.textContent = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now);
        else {
          const elapsed = (overlay.elapsedMs ?? 0) + (overlay.running && overlay.startedAt ? Math.max(0, now - overlay.startedAt) : 0);
          const ms = overlay.timerMode === 'countdown' ? Math.max(0, (overlay.seconds ?? 0) * 1000 - elapsed) : elapsed;
          const total = Math.floor(ms / 1000);
          readout.textContent = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
        }
      };
      renderTime();
      tick = setInterval(renderTime, 250);
    }
    if (overlay.type === 'score') {
      const score = document.createElement('div');
      score.className = 'onair-score';
      for (const [name, points] of [[overlay.teamA, overlay.scoreA], [overlay.teamB, overlay.scoreB]] as const) {
        const side = document.createElement('div');
        const team = document.createElement('span'); team.textContent = name ?? '';
        const value = document.createElement('strong'); value.textContent = String(points ?? 0);
        side.append(team, value); score.append(side);
      }
      card.append(score);
    }
    if (overlay.type === 'testscreen') {
      const chart = document.createElement('div'); chart.className = 'onair-test-chart';
      chart.setAttribute('aria-label', 'Mira de enquadramento com barras de cor');
      for (const color of ['#fff', '#ff0', '#0ff', '#0f0', '#f0f', '#f00', '#00f', '#111']) {
        const bar = document.createElement('span'); bar.style.backgroundColor = color; chart.append(bar);
      }
      const cross = document.createElement('i'); cross.className = 'onair-test-cross'; chart.append(cross);
      card.append(chart);
    }
    resize.observe(layer);
    resize.observe(card);
    syncSafeArea();
    if (overlay.expiresAt !== null) timer = setTimeout(() => {
      resize.disconnect(); layer.hidden = true; unreserve();
    }, Math.max(0, overlay.expiresAt - Date.now()));
  };
}
