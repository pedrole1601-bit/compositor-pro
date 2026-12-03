import type { Cursor, ShowItem, ShowState } from '../shared/show.js';

export function composition(root: HTMLElement, placeholder = '') {
  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  const text = document.createElement('div');
  const words = document.createElement('div');
  const reference = document.createElement('div');
  words.className = 'words';
  reference.className = 'reference';
  text.append(words, reference);
  const status = document.createElement('div');
  status.className = 'composition-placeholder';
  status.textContent = placeholder;
  root.append(backdrop, text, status);
  let mediaKey = '';
  let textKey = '';
  let scale = 1;
  let video: HTMLVideoElement | undefined;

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

  return (item: ShowItem | null, cursor: Cursor | null, display: ShowState['display']) => {
    const look = item?.look;
    const slide = cursor && item?.slides[cursor.index];
    const media = look?.background === 'video' ? look.video : look?.background;
    if ((media ?? '') !== mediaKey) {
      mediaKey = media ?? '';
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); video = undefined; }
      backdrop.replaceChildren();
      if (look?.background === 'video' && look.video) {
        video = document.createElement('video');
        video.src = look.video;
        video.loop = video.muted = video.autoplay = video.playsInline = true;
        backdrop.append(video);
        void video.play().catch(() => {});
      } else if (look?.background === 'cena') {
        const frame = document.createElement('iframe');
        frame.src = '/';
        frame.title = 'Cena do compositor';
        frame.tabIndex = -1;
        frame.setAttribute('aria-hidden', 'true');
        backdrop.append(frame);
      } else if (look && look.background !== 'preto') {
        const field = document.createElement('div');
        field.className = `field ${look.background}`;
        backdrop.append(field);
      }
    }
    if (look) {
      root.style.setProperty('--tint', look.color);
      root.style.setProperty('--period', `${22 / look.speed}s`);
      root.style.setProperty('--shade', `${look.shade / 100}`);
      root.style.setProperty('--reveal', `${look.duration}ms`);
      scale = look.size / 100;
      if (video) video.playbackRate = look.speed;
    }
    root.toggleAttribute('data-black', display === 'black' && (!!item || !placeholder));
    status.hidden = !!item || !placeholder;
    const visible = !!slide && display === 'text';
    text.hidden = !visible;
    const identity = visible ? JSON.stringify([cursor, slide.text, item.kind, item.reference, look!.effect]) : '';
    if (identity !== textKey) {
      textKey = identity;
      text.className = '';
      words.replaceChildren();
      if (visible) {
        slide.text.split('\n').forEach((line, i) => {
          const row = document.createElement('span');
          row.className = 'line';
          row.style.setProperty('--delay', `${Math.min(i, 5) * 75}ms`);
          row.textContent = line;
          words.append(row);
        });
        reference.textContent = item.reference;
        reference.hidden = !item.reference;
        text.className = 'projected-text';
        if (item.kind === 'passagem') text.classList.add('passage');
        fit();
        text.classList.add(look!.effect);
      }
    }
    if (visible) fit();
  };
}
