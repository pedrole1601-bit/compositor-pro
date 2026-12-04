import './live-backdrops.css';
import { composition } from './composition.js';
import { defaultLook, generated } from '../shared/show.js';
import type { LiveBackdrop, Look, ShowState } from '../shared/show.js';

interface VideoEntry { id: string; title: string; url: string; kind: 'video' }
interface LibraryResponse { entries?: Array<VideoEntry | { id: string; kind: string }> }
export function setupLiveBackdrops(send: (action: string, values?: object) => boolean) {
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="live-backdrops-dialog" class="live-backdrops" aria-labelledby="live-backdrops-title">
      <header class="live-backdrops-head">
        <h2 id="live-backdrops-title">Fundos ao vivo</h2>
        <button type="button" class="icon-button" data-backdrop-close aria-label="Fechar fundos ao vivo">×</button>
      </header>
      <section class="live-backdrops-active" aria-live="polite">
        <span class="live-backdrops-active-dot" aria-hidden="true"></span><div><strong id="live-backdrops-active-title">Fundo do roteiro</strong><small id="live-backdrops-active-detail" hidden></small></div>
        <button id="live-backdrops-restore" type="button" class="live-backdrops-restore" hidden>Restaurar fundo do roteiro</button>
      </section>
      <div class="live-backdrops-layout">
        <section class="live-backdrops-browser" aria-label="Escolher fundo">
          <nav class="live-backdrops-tabs" aria-label="Tipo de fundo">
            <button type="button" data-backdrop-tab="generated" aria-pressed="true">Gerados</button>
            <button type="button" data-backdrop-tab="videos" aria-pressed="false">Vídeos locais</button>
          </nav>
          <p id="live-backdrops-help" class="live-backdrops-help">A letra e as sobreposições permanecem no telão ao trocar o fundo.</p>
          <div id="live-backdrops-list" class="live-backdrops-list" role="listbox" aria-label="Fundos disponíveis"></div>
          <p id="live-backdrops-empty" class="live-backdrops-empty" hidden></p>
        </section>
        <section class="live-backdrops-preview-panel" aria-label="Prévia do fundo escolhido">
          <div class="live-backdrops-preview-heading"><strong>Prévia</strong><span id="live-backdrops-preview-name">Selecione um fundo</span></div>
          <div class="live-backdrops-monitor"><div id="live-backdrops-preview" class="composition"></div></div>
          <div class="live-backdrops-adjustments" aria-label="Ajustes da prévia">
            <label for="live-backdrops-shade">Escurecer <output id="live-backdrops-shade-value" for="live-backdrops-shade">30</output>
              <input id="live-backdrops-shade" type="range" min="0" max="85" step="1" value="30">
            </label>
            <label for="live-backdrops-speed">Velocidade <output id="live-backdrops-speed-value" for="live-backdrops-speed">1×</output>
              <input id="live-backdrops-speed" type="range" min="0.25" max="3" step="0.25" value="1">
            </label>
          </div>
        </section>
      </div>
      <p id="live-backdrops-status" class="live-backdrops-status" role="status" aria-live="polite"></p>
      <footer class="live-backdrops-actions">
        <span id="live-backdrops-guidance" class="live-backdrops-guidance">Inicie um item de texto para liberar a aplicação do fundo.</span>
        <button type="button" data-backdrop-close>Fechar</button>
        <button id="live-backdrops-apply" type="button" class="primary" disabled>Usar no telão</button>
      </footer>
    </dialog>`);

  const dialog = document.getElementById('live-backdrops-dialog') as HTMLDialogElement;
  const list = document.getElementById('live-backdrops-list')!;
  const preview = composition(document.getElementById('live-backdrops-preview')!);
  const apply = document.getElementById('live-backdrops-apply') as HTMLButtonElement;
  const restore = document.getElementById('live-backdrops-restore') as HTMLButtonElement;
  const status = document.getElementById('live-backdrops-status')!;
  const empty = document.getElementById('live-backdrops-empty')!;
  const guidance = document.getElementById('live-backdrops-guidance')!;
  const detail = document.getElementById('live-backdrops-active-detail')!;
  const help = document.getElementById('live-backdrops-help')!;
  const shadeInput = document.getElementById('live-backdrops-shade') as HTMLInputElement;
  const speedInput = document.getElementById('live-backdrops-speed') as HTMLInputElement;
  let online = false;
  let state: ShowState | null = null;
  let active: LiveBackdrop | null = null;
  let selected: LiveBackdrop | null = null;
  let tab: 'generated' | 'videos' = 'generated';
  let videos: VideoEntry[] = [];
  let loading = false;
  let pending = false;

  const outputLocked = () => !!state?.outputLocked;
  const eligible = () => !!online && !!state && !outputLocked() && state.display !== 'black' && !!state.item && state.item.kind !== 'cena';
  const selectionKey = (choice: LiveBackdrop) => `${choice.kind}:${choice.id}`;

  function updateAdjustmentValues() {
    if (!selected) return;
    selected = { ...selected, look: { ...selected.look, shade: Number(shadeInput.value), speed: Number(speedInput.value) } };
    document.getElementById('live-backdrops-shade-value')!.textContent = shadeInput.value;
    document.getElementById('live-backdrops-speed-value')!.textContent = `${Number(speedInput.value).toLocaleString('pt-BR')}×`;
    renderPreview();
  }

  function syncAdjustmentInputs(choice: LiveBackdrop | null) {
    const shade = choice?.look.shade ?? defaultLook.shade;
    const speed = choice?.look.speed ?? defaultLook.speed;
    shadeInput.value = String(shade);
    speedInput.value = String(speed);
    document.getElementById('live-backdrops-shade-value')!.textContent = String(shade);
    document.getElementById('live-backdrops-speed-value')!.textContent = `${Number(speed).toLocaleString('pt-BR')}×`;
  }

  function renderPreview() {
    if (!dialog.open || !selected) {
      preview(null, null, 'black', state?.take, false);
      return;
    }
    const item = state?.item ?? {
      id: 'live-backdrop-preview', title: 'Prévia de fundo', kind: 'letra' as const, reference: '', bpm: 0,
      slides: [{ label: '', text: '', beat: null }], look: defaultLook,
    };
    const cursor = state?.live?.id === item.id ? state.live : { id: item.id, index: 0 };
    const display = state?.display === 'text' && state.item ? 'text' : 'background';
    preview(item, cursor, display, state?.take, false, undefined, { silent: true, liveBackdrop: selected });
  }

  function renderActive() {
    document.getElementById('live-backdrops-active-title')!.textContent = active?.title ?? 'Fundo do roteiro';
    detail.textContent = active?.kind === 'video' ? 'Vídeo em loop no telão' : 'Fundo gerado no telão';
    detail.hidden = !active;
    restore.hidden = !active;
  }

  function setStatus(message: string, tone: 'info' | 'success' | 'error' = 'info') {
    status.textContent = message;
    status.dataset.tone = tone;
  }

  function renderList() {
    const choices: LiveBackdrop[] = tab === 'generated'
      ? Object.entries(generated).map(([id, value]) => {
        const accentColor = 'accentColor' in value ? value.accentColor : undefined;
        return {
          kind: 'style' as const, id, title: value.name,
          look: { ...defaultLook, background: id as Look['background'], color: value.color, seed: value.seed, ...(accentColor ? { accentColor } : {}) },
          startedAt: Date.now(),
        };
      })
      : videos.map(video => ({
        kind: 'video', id: video.id, title: video.title,
        look: { ...defaultLook, background: 'video', video: video.url, shade: 30, effect: 'corte' },
        startedAt: Date.now(),
      }));
    list.replaceChildren();
    empty.hidden = choices.length > 0;
    empty.textContent = loading ? 'Carregando vídeos locais…' : tab === 'videos' ? 'Nenhum vídeo local na Biblioteca.' : 'Nenhum fundo disponível.';
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `live-backdrop-card${choice.kind === 'style' ? ' is-generated' : ' is-video'}`;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(!!selected && selectionKey(selected) === selectionKey(choice)));
      button.setAttribute('aria-label', choice.kind === 'video' ? `${choice.title}, vídeo local` : choice.title);
      button.dataset.id = choice.id;
      button.dataset.kind = choice.kind;
      if (choice.kind === 'style') {
        button.dataset.preset = choice.id;
        button.style.setProperty('--swatch', choice.look.color);
      }
      const swatch = document.createElement('span');
      swatch.className = 'live-backdrop-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'live-backdrop-label';
      label.textContent = choice.title;
      button.append(swatch, label);
      button.addEventListener('click', () => {
        const current = active?.kind === choice.kind && active.id === choice.id ? active : choice;
        selected = { ...current, startedAt: Date.now() };
        syncAdjustmentInputs(selected);
        document.getElementById('live-backdrops-preview-name')!.textContent = choice.title;
        list.querySelectorAll<HTMLButtonElement>('.live-backdrop-card').forEach(card => {
          card.setAttribute('aria-selected', String(card.dataset.id === choice.id && card.dataset.kind === choice.kind));
        });
        renderPreview();
        renderEligibility();
        setStatus('');
      });
      list.append(button);
    }
  }

  async function loadVideos() {
    if (loading) return;
    loading = true;
    renderList();
    try {
      const response = await fetch('/api/biblioteca', { cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível carregar a Biblioteca de vídeos.');
      const data = await response.json() as LibraryResponse;
      videos = (data.entries ?? []).filter((entry): entry is VideoEntry => entry.kind === 'video' && 'url' in entry)
        .map(video => ({ ...video, title: video.title || video.id }));
      loading = false;
      renderList();
    } catch (error) {
      loading = false;
      videos = [];
      renderList();
      if (dialog.open && tab === 'videos') setStatus(error instanceof Error ? error.message : 'Falha ao consultar a Biblioteca.', 'error');
    }
  }

  function setTab(next: 'generated' | 'videos') {
    tab = next;
    help.textContent = next === 'videos' ? 'Os vídeos de fundo tocam em loop sem áudio.' : 'A letra e as sobreposições permanecem no telão ao trocar o fundo.';
    document.querySelectorAll<HTMLButtonElement>('[data-backdrop-tab]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.backdropTab === next));
    });
    selected = null;
    syncAdjustmentInputs(null);
    document.getElementById('live-backdrops-preview-name')!.textContent = 'Selecione um fundo';
    apply.disabled = true;
    setStatus('');
    renderList();
    renderPreview();
    if (next === 'videos') void loadVideos();
  }

  document.querySelectorAll<HTMLButtonElement>('[data-backdrop-close]').forEach(button => button.addEventListener('click', () => dialog.close()));
  document.querySelectorAll<HTMLButtonElement>('[data-backdrop-tab]').forEach(button => button.addEventListener('click', () => setTab(button.dataset.backdropTab as 'generated' | 'videos')));
  shadeInput.addEventListener('input', updateAdjustmentValues);
  speedInput.addEventListener('input', updateAdjustmentValues);
  dialog.addEventListener('close', renderPreview);
  restore.addEventListener('click', () => {
    if (!eligible() || pending) return;
    if (!send('backdrop-clear')) return setStatus('Sem conexão com a saída. Tente novamente.', 'error');
    pending = true;
    renderEligibility();
    setStatus('Solicitando restauração do fundo do roteiro…');
  });
  apply.addEventListener('click', () => {
    if (!selected || !eligible() || pending) return;
    if (!send('backdrop-show', { kind: selected.kind, id: selected.id, shade: selected.look.shade, speed: selected.look.speed })) {
      return setStatus('Sem conexão com a saída. Tente novamente.', 'error');
    }
    pending = true;
    renderEligibility();
    setStatus(`Solicitando “${selected.title}” no telão…`);
  });

  function renderEligibility() {
    apply.disabled = !selected || !eligible() || pending;
    restore.disabled = !active || !eligible() || pending;
    shadeInput.disabled = speedInput.disabled = !selected;
    const itemIsText = !!state?.item && state.item.kind !== 'cena';
    guidance.textContent = !online ? 'Conecte-se à saída para aplicar fundos.'
      : outputLocked() ? 'Destrave o telão para mudar o fundo.'
      : !itemIsText ? 'Inicie uma letra, passagem ou aviso para liberar a aplicação.'
        : state?.display === 'black' ? 'Acenda a saída com um item de texto para liberar a aplicação.'
          : 'Ajuste na prévia e confirme para colocar no telão.';
  }

  renderList();
  renderActive();
  return {
    open() {
      if (!dialog.open) dialog.showModal();
      setStatus('');
      renderEligibility();
      renderActive();
      renderPreview();
      if (tab === 'videos') void loadVideos();
    },
    update(nextOnline: boolean, nextState: ShowState) {
      online = nextOnline;
      if (!online && pending) {
        pending = false;
        setStatus('Conexão interrompida. Confira o telão ao reconectar.', 'error');
      }
      state = nextState;
      active = nextState.liveBackdrop ?? null;
      if (!selected && active) {
        selected = active;
        syncAdjustmentInputs(selected);
        document.getElementById('live-backdrops-preview-name')!.textContent = active.title;
        renderList();
      }
      renderEligibility();
      renderActive();
      renderPreview();
    },
    error(message: string) {
      if (!pending) return false;
      pending = false;
      renderEligibility();
      if (dialog.open) setStatus(message, 'error');
      return dialog.open;
    },
    saved() {
      pending = false;
      renderEligibility();
      setStatus('Fundo ao vivo atualizado.', 'success');
    },
  };
}
