import type { ShowItem } from '../shared/show.js';

export interface QuickFindHit {
  item: ShowItem;
  index: number;
  label: string;
  excerpt: string;
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
}

function excerpt(value: string, query: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length <= 150) return text;
  const terms = query.split(/\s+/).filter(Boolean);
  const normalized = normalize(text);
  const positions = terms.map(term => normalized.indexOf(term)).filter(index => index >= 0);
  const start = Math.max(0, (positions.length ? Math.min(...positions) - 48 : 0));
  const end = Math.min(text.length, start + 142);
  return `${start ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/** Searches only the supplied rundown; every term must match its metadata or slide text. */
export function findQuickFindMatches(items: ShowItem[], query: string, limit = 25): QuickFindHit[] {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits: QuickFindHit[] = [];
  for (const item of items) {
    const metadata = normalize([item.title, item.reference, item.kind].join(' '));
    for (let index = 0; index < item.slides.length; index += 1) {
      const slide = item.slides[index];
      const words = normalize([slide.label, slide.text].join(' '));
      if (terms.every(term => metadata.includes(term) || words.includes(term)) &&
          (index === 0 || terms.some(term => words.includes(term)))) {
        hits.push({
          item,
          index,
          label: [item.title, item.reference, slide.label || `Slide ${index + 1}`].filter(Boolean).join(' · '),
          excerpt: excerpt(slide.text, normalize(query)),
        });
        if (hits.length >= Math.max(1, limit)) return hits;
      }
    }
  }
  return hits;
}

export function setupQuickFind(
  getItems: () => ShowItem[],
  select: (id: string, index: number) => void,
): { open(): void } {
  const dialog = document.createElement('dialog');
  dialog.className = 'quick-find-dialog';
  dialog.setAttribute('aria-labelledby', 'quick-find-title');
  dialog.innerHTML = `
    <header class="quick-find-head">
      <div><h2 id="quick-find-title">Buscar conteúdo</h2><p>Somente no roteiro atual</p></div>
      <button type="button" class="icon-button" data-quick-find-close aria-label="Fechar busca">×</button>
    </header>
    <div class="quick-find-search"><label class="sr-only" for="quick-find-input">Buscar título, referência ou texto</label>
      <input id="quick-find-input" type="search" autocomplete="off" placeholder="Título, referência ou palavras da letra…">
    </div>
    <p class="quick-find-status" role="status" aria-live="polite"></p>
    <div class="quick-find-results" role="listbox" aria-label="Resultados da busca"></div>
    <footer class="quick-find-foot"><span>↑ ↓ navegar</span><span>Enter prévia</span><span>Esc cancelar</span></footer>`;
  document.body.append(dialog);

  const input = dialog.querySelector<HTMLInputElement>('#quick-find-input')!;
  const results = dialog.querySelector<HTMLDivElement>('.quick-find-results')!;
  const status = dialog.querySelector<HTMLParagraphElement>('.quick-find-status')!;
  let hits: QuickFindHit[] = [];
  let active = -1;
  let returnFocus: HTMLElement | null = null;

  const render = () => {
    hits = findQuickFindMatches(getItems(), input.value);
    active = hits.length ? 0 : -1;
    results.replaceChildren();
    for (const [position, hit] of hits.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quick-find-hit';
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(position === active));
      button.dataset.index = String(position);
      const title = document.createElement('strong');
      title.textContent = hit.label;
      const copy = document.createElement('span');
      copy.textContent = hit.excerpt || 'Slide sem texto';
      button.append(title, copy);
      button.addEventListener('focus', () => setActive(position, false));
      button.addEventListener('click', () => choose(position));
      results.append(button);
    }
    status.textContent = input.value.trim()
      ? hits.length ? `${hits.length}${hits.length === 25 ? '+' : ''} resultado${hits.length === 1 ? '' : 's'}` : 'Nenhum conteúdo encontrado.'
      : 'Digite para buscar no roteiro atual.';
  };

  const setActive = (position: number, moveFocus: boolean) => {
    if (!hits.length) return;
    active = (position + hits.length) % hits.length;
    [...results.querySelectorAll<HTMLButtonElement>('.quick-find-hit')].forEach((button, index) => {
      button.setAttribute('aria-selected', String(index === active));
    });
    if (moveFocus) results.querySelector<HTMLButtonElement>(`[data-index="${active}"]`)?.focus();
  };

  const choose = (position: number) => {
    const hit = hits[position];
    if (!hit) return;
    dialog.close('selected');
    select(hit.item.id, hit.index);
  };

  input.addEventListener('input', render);
  dialog.querySelector('[data-quick-find-close]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.target instanceof Element && event.target.closest('[data-quick-find-close]')) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setActive(event.target === input ? (direction === 1 ? 0 : hits.length - 1) : active + direction, true);
    } else if (event.key === 'Enter' && hits.length) {
      event.preventDefault();
      choose(active < 0 ? 0 : active);
    }
  });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'selected') returnFocus?.focus();
  });

  return {
    open() {
      if (dialog.open) return;
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.returnValue = '';
      input.value = '';
      render();
      dialog.showModal();
      input.focus();
    },
  };
}
