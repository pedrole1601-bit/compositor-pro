import './live-backdrops.css';
import { composition } from './composition.js';
import { element } from './connection.js';
import { defaultLook, generated } from '../shared/show.js';
import type { Generated, LiveBackdrop, Look, ShowState } from '../shared/show.js';
import type { BackgroundPreset, BackgroundRecipe } from '../shared/background-presets.js';

interface VideoEntry { id: string; title: string; url: string; kind: 'video' }
interface LibraryResponse { entries?: Array<VideoEntry | { id: string; kind: string }> }
type Tab = 'generated' | 'saved' | 'videos';
type Choice = LiveBackdrop & { presetId?: string };
const filmControls = [
  ['intensity', 'Intensidade', 10, 100, 1, 68, '%'],
  ['patternScale', 'Escala', 50, 200, 5, 100, '%'],
  ['patternAngle', 'Ângulo', -180, 180, 5, 0, '°'],
  ['vignette', 'Vinheta', 0, 100, 1, 62, '%'],
  ['grain', 'Grão', 0, 100, 1, 25, '%'],
] as const;
const palettes = [
  ['Âmbar', '#d59156', '#6b3a55'],
  ['Petróleo', '#3c9d9c', '#6083c4'],
  ['Índigo', '#7861df', '#4282bd'],
  ['Prata', '#a5b4c8', '#596e96'],
] as const;

function getRecipe(look: Look): BackgroundRecipe {
  const { background, color, accentColor, seed, speed, shade, intensity, vignette, grain, patternScale, patternAngle } = look;
  return { background: background as Generated, color, accentColor, seed, speed, shade, intensity, vignette, grain, patternScale, patternAngle };
}

function builtInChoice(id: Generated): Choice {
  const { name, ...preset } = generated[id];
  return { kind: 'style', id, title: name, look: { ...defaultLook, ...preset, background: id }, startedAt: Date.now() };
}

export function setupLiveBackdrops(
  send: (action: string, values?: object) => boolean,
  useInStudio: (recipe: BackgroundRecipe) => boolean,
  confirmRemoval: (title: string, message: string) => Promise<boolean>,
) {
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
            <button type="button" data-backdrop-tab="saved" aria-pressed="false">Meus estilos</button>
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
          <div id="live-backdrops-edit" class="backdrop-edit" hidden>
            <div class="backdrop-palettes" aria-label="Paletas de cor">
              ${palettes.map(([title, base, accent], index) => `<button type="button" data-backdrop-palette="${index}" style="--base-color:${base};--accent-color:${accent}">${title}</button>`).join('')}
            </div>
            <div class="backdrop-colors">
              <label>Cor principal <input id="backdrop-color" type="color" value="#657dff"></label>
              <label>Cor de realce <input id="backdrop-accent" type="color" value="#72b8d2"></label>
              <button type="button" id="backdrop-variation">Variar</button>
            </div>
            <details class="backdrop-finish">
              <summary>Movimento e acabamento</summary>
              <div class="live-backdrops-adjustments">
                ${filmControls.map(([key, label, min, max, step]) => `<label>${label}<output for="backdrop-${key}"></output><input id="backdrop-${key}" type="range" min="${min}" max="${max}" step="${step}"></label>`).join('')}
              </div>
            </details>
          </div>
          <div class="backdrop-preset-actions">
            <button id="backdrop-save-toggle" type="button" aria-expanded="false" aria-controls="backdrop-preset-form" hidden>Salvar estilo</button>
            <button id="backdrop-delete" type="button" class="danger" hidden>Excluir estilo</button>
          </div>
          <form id="backdrop-preset-form" class="backdrop-preset-form" hidden>
            <label>Nome do estilo <input id="backdrop-preset-title" maxlength="80" required placeholder="Ex. Abertura violeta"></label>
            <button type="submit" id="backdrop-save" class="primary">Guardar</button>
          </form>
        </section>
      </div>
      <p id="live-backdrops-status" class="live-backdrops-status" role="status" aria-live="polite"></p>
      <footer class="live-backdrops-actions">
        <span id="live-backdrops-guidance" class="live-backdrops-guidance">Inicie um item de texto para liberar a aplicação do fundo.</span>
        <button type="button" data-backdrop-close>Fechar</button>
        <button id="backdrop-stage" type="button" class="primary" hidden>Usar na prévia</button>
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
  const create = element<HTMLButtonElement>('backdrop-stage');
  const finish = element('live-backdrops-edit');
  const color = element<HTMLInputElement>('backdrop-color');
  const accentColor = element<HTMLInputElement>('backdrop-accent');
  const paletteButtons = [...dialog.querySelectorAll<HTMLButtonElement>('[data-backdrop-palette]')];
  const form = element<HTMLFormElement>('backdrop-preset-form');
  const name = element<HTMLInputElement>('backdrop-preset-title');
  const saveToggle = element<HTMLButtonElement>('backdrop-save-toggle');
  const saveButton = element<HTMLButtonElement>('backdrop-save');
  const deleteButton = element<HTMLButtonElement>('backdrop-delete');
  let online = false;
  let state: ShowState | null = null;
  let active: LiveBackdrop | null = null;
  let selected: Choice | null = null;
  let tab: Tab = 'generated';
  let presets: BackgroundPreset[] = [];
  let catalogBusy = false;
  let catalogLoading = false;
  let catalogRevision = 0;
  let studioMode = false;
  let videos: VideoEntry[] = [];
  let loading = false;
  let pending = false;

  const outputLocked = () => !!state?.outputLocked;
  const eligible = () => !!online && !!state && !outputLocked() && state.display !== 'black' && !!state.item && state.item.kind !== 'cena';
  const selectionKey = (choice: Choice) => choice.presetId ?? `${choice.kind}:${choice.id}`;

  function setSaveForm(open: boolean) {
    form.hidden = !open;
    saveToggle.setAttribute('aria-expanded', String(open));
  }

  function syncFilmControls() {
    const editable = selected?.kind === 'style';
    finish.hidden = saveToggle.hidden = !editable;
    deleteButton.hidden = !selected?.presetId;
    deleteButton.disabled = saveToggle.disabled = saveButton.disabled = catalogBusy;
    if (!editable || !selected) { setSaveForm(false); return; }
    color.value = selected.look.color;
    accentColor.value = selected.look.accentColor ?? selected.look.color;
    for (const [index, button] of paletteButtons.entries()) {
      const [, baseColor, accent] = palettes[index];
      button.setAttribute('aria-pressed', String(color.value === baseColor && accentColor.value === accent));
    }
    for (const [key, , , , , fallback, suffix] of filmControls) {
      const input = element<HTMLInputElement>(`backdrop-${key}`);
      input.value = String(selected.look[key] ?? fallback);
      finish.querySelector<HTMLOutputElement>(`output[for="${input.id}"]`)!.value = input.value + suffix;
    }
  }

  function adjustFilm(change: Partial<Look>) {
    if (selected?.kind !== 'style') return;
    selected = { ...selected, look: { ...selected.look, ...change } };
    syncFilmControls();
    renderPreview();
  }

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
    syncFilmControls();
  }

  function renderPreview() {
    if (!dialog.open || !selected) {
      preview(null, null, 'black', state?.take, false);
      return;
    }
    const liveText = state?.item && state.item.kind !== 'cena' ? state.item : null;
    const item = liveText ?? {
      id: 'live-backdrop-preview', title: 'Prévia de fundo', kind: 'letra' as const, reference: '', bpm: 0,
      slides: [{ label: '', text: '', beat: null }], look: defaultLook,
    };
    const cursor = state?.live?.id === item.id ? state.live : { id: item.id, index: 0 };
    const display = state?.display === 'text' && liveText ? 'text' : 'background';
    preview(item, cursor, display, state?.take, false, undefined, { silent: true, liveBackdrop: selected });
  }

  function renderActive() {
    document.getElementById('live-backdrops-active-title')!.textContent = active?.title ?? 'Fundo do roteiro';
    detail.textContent = active?.kind === 'video' ? 'Vídeo em loop no telão' : 'Fundo gerado no telão';
    detail.hidden = !active;
    restore.hidden = !active || studioMode;
  }

  function setStatus(message: string, tone: 'info' | 'success' | 'error' = 'info') {
    status.textContent = message;
    status.dataset.tone = tone;
  }

  function renderList() {
    const choices: Choice[] = tab === 'generated'
      ? (Object.keys(generated) as Generated[]).map(builtInChoice)
      : tab === 'saved' ? presets.map(preset => ({
        kind: 'style', id: preset.recipe.background, presetId: preset.id, title: preset.title,
        look: { ...defaultLook, ...preset.recipe }, startedAt: Date.now(),
      })) : videos.map(video => ({
        kind: 'video', id: video.id, title: video.title,
        look: { ...defaultLook, background: 'video', video: video.url, shade: 30, effect: 'corte' },
        startedAt: Date.now(),
      }));
    list.replaceChildren();
    empty.hidden = choices.length > 0;
    empty.textContent = tab === 'saved' ? catalogLoading ? 'Carregando estilos…' : 'Crie um fundo em Gerados e salve seu estilo.'
      : loading ? 'Carregando vídeos locais…' : 'Nenhum vídeo local na Biblioteca.';
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `live-backdrop-card${choice.kind === 'style' ? ' is-generated' : ' is-video'}`;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(!!selected && selectionKey(selected) === selectionKey(choice)));
      button.setAttribute('aria-label', choice.kind === 'video' ? `${choice.title}, vídeo local` : choice.title);
      button.dataset.id = choice.id;
      button.dataset.kind = choice.kind;
      button.dataset.key = selectionKey(choice);
      if (choice.kind === 'style') {
        button.dataset.preset = choice.id;
        button.style.setProperty('--swatch', choice.look.color);
        button.style.setProperty('--swatch-accent', choice.look.accentColor ?? choice.look.color);
      }
      const swatch = document.createElement('span');
      swatch.className = 'live-backdrop-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'live-backdrop-label';
      label.textContent = choice.title;
      button.append(swatch, label);
      button.addEventListener('click', () => {
        const current = active?.kind === choice.kind && active.id === choice.id && active.title === choice.title && !choice.presetId ? active : choice;
        selected = { ...current, startedAt: Date.now() };
        setSaveForm(false);
        syncAdjustmentInputs(selected);
        document.getElementById('live-backdrops-preview-name')!.textContent = choice.title;
        list.querySelectorAll<HTMLButtonElement>('.live-backdrop-card').forEach(card => {
          card.setAttribute('aria-selected', String(card.dataset.key === selectionKey(choice)));
        });
        renderPreview();
        renderEligibility();
        setStatus('');
      });
      list.append(button);
    }
  }

  async function loadPresets() {
    if (catalogLoading) return;
    catalogLoading = true;
    const revision = catalogRevision;
    renderList();
    try {
      const response = await fetch('/api/fundos', { cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível abrir seus estilos.');
      const data = await response.json() as { presets: BackgroundPreset[] };
      if (revision === catalogRevision) presets = data.presets;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Não foi possível abrir seus estilos.', 'error');
    } finally {
      catalogLoading = false;
      if (tab === 'saved') renderList();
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

  function setTab(next: Tab) {
    tab = next;
    help.textContent = next === 'videos' ? 'Os vídeos de fundo tocam em loop sem áudio.' : 'A letra e as sobreposições permanecem no telão ao trocar o fundo.';
    document.querySelectorAll<HTMLButtonElement>('[data-backdrop-tab]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.backdropTab === next));
    });
    selected = null;
    setSaveForm(false);
    syncAdjustmentInputs(null);
    document.getElementById('live-backdrops-preview-name')!.textContent = 'Selecione um fundo';
    apply.disabled = true;
    setStatus('');
    renderList();
    renderPreview();
    if (next === 'videos') void loadVideos();
    if (next === 'saved') void loadPresets();
  }

  document.querySelectorAll<HTMLButtonElement>('[data-backdrop-close]').forEach(button => button.addEventListener('click', () => dialog.close()));
  document.querySelectorAll<HTMLButtonElement>('[data-backdrop-tab]').forEach(button => button.addEventListener('click', () => setTab(button.dataset.backdropTab as Tab)));
  shadeInput.addEventListener('input', updateAdjustmentValues);
  speedInput.addEventListener('input', updateAdjustmentValues);
  color.addEventListener('input', () => adjustFilm({ color: color.value }));
  accentColor.addEventListener('input', () => adjustFilm({ accentColor: accentColor.value }));
  paletteButtons.forEach((button, index) => {
    button.onclick = () => {
      const [, primary, secondary] = palettes[index];
      adjustFilm({ color: primary, accentColor: secondary });
    };
  });
  element('backdrop-variation').addEventListener('click', () => {
    if (!selected) return;
    const seed = selected.look.seed ?? 0;
    adjustFilm({ seed: (seed + 1 + Math.floor(Math.random() * 999)) % 1000 });
  });
  for (const [key] of filmControls) {
    const input = element<HTMLInputElement>(`backdrop-${key}`);
    input.oninput = () => adjustFilm({ [key]: input.valueAsNumber });
  }
  saveToggle.onclick = () => {
    setSaveForm(form.hidden);
    if (!form.hidden) { name.value = ''; name.focus(); }
  };
  const catalogHeaders = { 'x-compositor-tool': 'background-presets' };
  form.onsubmit = async event => {
    event.preventDefault();
    if (selected?.kind !== 'style' || catalogBusy) return;
    const title = name.value.trim();
    if (!title) { name.focus(); return setStatus('Digite um nome para o estilo.', 'error'); }
    const choice = selected;
    let saved = false;
    catalogBusy = true;
    syncFilmControls();
    try {
      const response = await fetch('/api/fundos', {
        method: 'POST', headers: { ...catalogHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, recipe: getRecipe(choice.look) }),
      });
      const result = await response.json().catch(() => ({})) as { preset?: BackgroundPreset; error?: string };
      if (!response.ok || !result.preset) throw new Error(result.error ?? 'Não foi possível guardar o estilo.');
      catalogRevision++;
      presets = [...presets, result.preset];
      if (selected === choice) setSaveForm(false);
      if (tab === 'saved') renderList();
      setStatus(`“${result.preset.title}” está em Meus estilos.`, 'success');
      saved = true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Não foi possível guardar o estilo.', 'error');
    } finally {
      catalogBusy = false;
      syncFilmControls();
      if (saved && dialog.open && selected === choice) saveToggle.focus();
    }
  };
  deleteButton.onclick = async () => {
    const choice = selected;
    if (!choice?.presetId || catalogBusy || !await confirmRemoval('Excluir estilo?', `“${choice.title}” será retirado de Meus estilos.`)) return;
    catalogBusy = true;
    syncFilmControls();
    try {
      const response = await fetch(`/api/fundos/${encodeURIComponent(choice.presetId)}`, { method: 'DELETE', headers: catalogHeaders });
      if (!response.ok) throw new Error('Não foi possível excluir o estilo.');
      catalogRevision++;
      presets = presets.filter(preset => preset.id !== choice.presetId);
      if (selected === choice) {
        selected = null;
        syncAdjustmentInputs(null);
        element('live-backdrops-preview-name').textContent = 'Selecione um fundo';
        renderPreview();
        renderEligibility();
      }
      renderList();
      setStatus('Estilo excluído.', 'success');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Não foi possível excluir o estilo.', 'error');
    } finally { catalogBusy = false; syncFilmControls(); }
  };
  create.onclick = () => {
    if (selected?.kind === 'style' && useInStudio(getRecipe(selected.look))) dialog.close();
    else setStatus('Escolha um item com visual editável para usar este fundo.', 'error');
  };
  dialog.addEventListener('close', renderPreview);
  restore.addEventListener('click', () => {
    if (studioMode || !eligible() || pending) return;
    if (!send('backdrop-clear')) return setStatus('Sem conexão com a saída. Tente novamente.', 'error');
    pending = true;
    renderEligibility();
    setStatus('Solicitando restauração do fundo do roteiro…');
  });
  apply.addEventListener('click', () => {
    if (studioMode || !selected || !eligible() || pending) return;
    const recipe = selected.kind === 'style' ? getRecipe(selected.look) : undefined;
    if (!send('backdrop-show', { kind: selected.kind, id: selected.id, shade: selected.look.shade, speed: selected.look.speed, ...(recipe ? { title: selected.title, recipe } : {}) })) {
      return setStatus('Sem conexão com a saída. Tente novamente.', 'error');
    }
    pending = true;
    renderEligibility();
    setStatus(`Solicitando “${selected.title}” no telão…`);
  });

  function renderEligibility() {
    apply.hidden = studioMode;
    create.hidden = !studioMode;
    create.disabled = selected?.kind !== 'style';
    apply.disabled = !selected || !eligible() || pending;
    restore.disabled = !active || !eligible() || pending;
    shadeInput.disabled = speedInput.disabled = !selected;
    const itemIsText = !!state?.item && state.item.kind !== 'cena';
    guidance.textContent = studioMode ? 'Use o fundo na prévia do item e salve o visual pelo Estúdio.'
      : !online ? 'Conecte-se à saída para aplicar fundos.'
      : outputLocked() ? 'Destrave o telão para mudar o fundo.'
      : !itemIsText ? 'Inicie uma letra, passagem ou aviso para liberar a aplicação.'
        : state?.display === 'black' ? 'Acenda a saída com um item de texto para liberar a aplicação.'
          : 'Ajuste na prévia e confirme para colocar no telão.';
  }

  renderList();
  renderActive();
  return {
    open(fromStudio = false, base?: Look) {
      studioMode = fromStudio;
      element('live-backdrops-title').textContent = fromStudio ? 'Criador de fundos' : 'Fundos ao vivo';
      if (!dialog.open) dialog.showModal();
      if (fromStudio) {
        setTab('generated');
        if (base && Object.hasOwn(generated, base.background)) {
          selected = builtInChoice(base.background as Generated);
          selected.look = { ...selected.look, ...getRecipe(base) };
        } else selected = builtInChoice('seda');
        syncAdjustmentInputs(selected);
        element('live-backdrops-preview-name').textContent = selected.title;
        renderList();
      }
      setStatus('');
      renderEligibility();
      renderActive();
      renderPreview();
      if (tab === 'videos') void loadVideos();
      if (tab === 'saved') void loadPresets();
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
