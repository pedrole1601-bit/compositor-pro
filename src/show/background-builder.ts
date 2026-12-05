import './background-builder.css';
import { composition } from './composition.js';
import { uploadImage, uploadVideo } from './media-upload.js';
import { defaultLook, generated } from '../shared/show.js';
import type { Look, ShowItem, ShowState } from '../shared/show.js';
import type { BackgroundLayer, BackgroundPreset, BackgroundRecipe } from '../shared/background-presets.js';

const sources = { color: 'Cor sólida', gradient: 'Gradiente', pattern: 'Gerador animado', image: 'Imagem', video: 'Vídeo' } as const;
const blends = { normal: 'Normal', screen: 'Tela', 'plus-lighter': 'Adicionar luz', multiply: 'Multiplicar', overlay: 'Sobrepor', lighten: 'Clarear' } as const;
const motions = { none: 'Parado', drift: 'Deriva', pulse: 'Pulsação', rotate: 'Rotação contínua' } as const;
const ranges = [
  ['opacity', 'Opacidade', 0, 100, 1, '%'], ['x', 'Posição X', -100, 100, 1, '%'],
  ['y', 'Posição Y', -100, 100, 1, '%'], ['scale', 'Escala', 10, 300, 1, '%'],
  ['rotation', 'Ângulo', -180, 180, 1, '°'], ['speed', 'Velocidade', 0, 3, 0.05, '×'],
  ['blur', 'Desfoque', 0, 40, 1, ' px'],
] as const;
const layerLimit = 6;
const headers = { 'x-compositor-tool': 'background-presets', 'Content-Type': 'application/json' };
const localMediaHeaders = { 'x-auth-pin': new URLSearchParams(location.search).get('pin') ?? '1234' };
const mediaFormats = { image: /\.(?:jpe?g|png|webp)$/i, video: /\.(?:mp4|webm)$/i };
const options = (entries: Record<string, string>) => Object.entries(entries)
  .map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
const range = ([id, label, min, max, step]: typeof ranges[number]) =>
  `<label>${label} <output for="builder-${id}"></output><input id="builder-${id}" type="range" min="${min}" max="${max}" step="${step}"></label>`;

interface MediaEntry { nome: string; url: string }
interface OpenOptions { mode: 'studio' | 'live'; look?: Look; preset?: BackgroundPreset }
interface Draft { layers: BackgroundLayer[]; shade: number }

export function setupBackgroundBuilder(
  getState: () => { state: ShowState; online: boolean },
  useInStudio: (recipe: BackgroundRecipe) => boolean,
  send: (action: string, values?: object) => boolean,
  confirmDiscard: (title: string, message: string) => Promise<boolean>,
) {
  const dialog = document.createElement('dialog');
  dialog.id = 'background-builder';
  dialog.className = 'background-builder';
  dialog.setAttribute('aria-labelledby', 'background-builder-title');
  dialog.innerHTML = `
    <header class="builder-header">
      <h2 id="background-builder-title">Construtor de fundos</h2>
      <div class="builder-header-actions"><button id="builder-new" type="button">Novo fundo</button>
        <label class="sr-only" for="builder-library">Abrir fundo salvo</label><select id="builder-library"><option value="">Abrir fundo salvo…</option></select>
        <button class="icon-button" id="builder-close" type="button" aria-label="Fechar construtor">×</button>
      </div>
    </header>
    <div class="builder-workspace">
      <section class="builder-layers" aria-labelledby="builder-layers-title">
        <div class="builder-section-title"><h3 id="builder-layers-title">Camadas</h3><span id="builder-count"></span></div>
        <div class="builder-add">
          <label class="sr-only" for="builder-kind">Fonte da nova camada</label><select id="builder-kind">${options(sources)}</select>
          <button id="builder-add" type="button">+ Camada</button>
        </div>
        <div id="builder-layer-list" class="builder-layer-list" role="group" aria-label="Camadas do topo para a base"></div>
        <div class="builder-order" aria-label="Ordem e histórico">
          <button id="builder-up" type="button" title="Mover camada acima">↑ Subir</button>
          <button id="builder-down" type="button" title="Mover camada abaixo">↓ Descer</button>
          <button id="builder-undo" type="button">Desfazer</button>
          <button id="builder-redo" type="button">Refazer</button>
        </div>
      </section>
      <section class="builder-stage" aria-labelledby="builder-stage-title">
        <div class="builder-section-title"><h3 id="builder-stage-title">Prévia</h3>
          <label class="builder-toggle"><input id="builder-preview-text" type="checkbox" checked> Mostrar letra</label>
        </div>
        <div class="builder-monitor">
          <div id="builder-preview" class="composition"></div>
          <p id="builder-empty">Adicione uma camada para começar.</p>
        </div>
        <div class="builder-stage-tools">
          <label>Escurecimento geral <output for="builder-shade">0%</output>
            <input id="builder-shade" type="range" min="0" max="85" value="0">
          </label>
          <span id="builder-solo-note" hidden>Solo só na prévia</span>
        </div>
      </section>
      <section class="builder-inspector" aria-labelledby="builder-inspector-title">
        <div class="builder-section-title"><h3 id="builder-inspector-title">Propriedades</h3><span id="builder-source-label"></span></div>
        <p id="builder-inspector-empty">Selecione uma camada para editar.</p>
        <fieldset id="builder-controls" hidden>
          <label>Nome da camada<input id="builder-layer-name" maxlength="48"></label>
          <label id="builder-pattern-field">Padrão<select id="builder-pattern">${options(Object.fromEntries(Object.entries(generated).map(([id, item]) => [id, item.name])))}</select></label>
          <div id="builder-colors" class="builder-colors">
            <label>Cor de base<input id="builder-color" type="color"></label>
            <label id="builder-accent-field">Cor de realce<input id="builder-accentColor" type="color"></label>
            <button id="builder-vary" type="button" hidden>Variar padrão</button>
          </div>
          <div id="builder-media-field" class="builder-media" hidden>
            <label>Mídia local<select id="builder-media"></select></label>
            <button id="builder-upload" type="button">Importar mídia</button><input id="builder-file" type="file" hidden>
          </div>
          <div class="builder-properties">
            ${range(ranges[0])}<label>Mistura<select id="builder-blend">${options(blends)}</select></label>
          </div>
          <details open>
            <summary>Transformar</summary>
            <div class="builder-properties">${ranges.slice(1, 5).map(range).join('')}</div>
          </details>
          <details>
            <summary>Movimento e efeito</summary>
            <div class="builder-properties">
              <label>Movimento<select id="builder-motion">${options(motions)}</select></label>
              ${ranges.slice(5).map(range).join('')}
            </div>
          </details>
          <div class="builder-inspector-actions">
            <button id="builder-solo" type="button" aria-pressed="false">Solo</button>
            <button id="builder-duplicate" type="button">Duplicar</button>
            <button id="builder-remove" type="button" class="danger">Remover</button>
          </div>
        </fieldset>
      </section>
    </div>
    <footer class="builder-footer">
      <p id="builder-status" role="status"></p>
      <div class="builder-save">
        <label class="sr-only" for="builder-title-input">Nome do fundo</label>
        <input id="builder-title-input" maxlength="80" placeholder="Nome do fundo">
        <button id="builder-save-copy" type="button" hidden>Salvar cópia</button>
        <button id="builder-save" type="button">Salvar fundo</button>
        <button id="builder-apply" type="button" class="primary">Usar na prévia</button>
      </div>
    </footer>`;
  document.body.append(dialog);
  const el = <T extends HTMLElement = HTMLElement>(id: string): T => dialog.querySelector<T>('#builder-' + id)!;
  const button = (id: string) => el<HTMLButtonElement>(id);
  const input = (id: string) => el<HTMLInputElement>(id);
  const select = (id: string) => el<HTMLSelectElement>(id);
  const preview = composition(el('preview'));
  const emptyDraft = (): Draft => ({ layers: [], shade: 0 });
  let draft = emptyDraft();
  let history: Draft[] = [];
  let future: Draft[] = [];
  let lastChange = '';
  let selectedId = '';
  let soloId = '';
  let draggedId = '';
  let mode: OpenOptions['mode'] = 'studio';
  let currentId = '';
  let savedSignature = JSON.stringify(['', draft]);
  let presets: BackgroundPreset[] = [];
  let media: MediaEntry[] = [];
  let uploading = false;
  let saving = false;
  let publishing = false;
  let catalogLoad = 0;

  const makeLayer = (kind: BackgroundLayer['kind']): BackgroundLayer => ({
    id: crypto.randomUUID(), kind, name: sources[kind], visible: true,
    color: kind === 'color' ? '#17233b' : '#5264bd', accentColor: '#42295f', pattern: 'seda', media: '',
    opacity: 100, blend: 'normal', x: 0, y: 0, scale: 100, rotation: 0,
    speed: 1, motion: kind === 'gradient' ? 'drift' : 'none', blur: 0, seed: 367,
  });
  const selected = () => draft.layers.find(layer => layer.id === selectedId);
  const recipe = (): BackgroundRecipe => ({ background: 'aurora', color: defaultLook.color, shade: draft.shade, speed: 1, layers: draft.layers });
  const signature = () => JSON.stringify([input('title-input').value.trim(), draft]);
  const ready = () => draft.layers.length > 0 && draft.layers.every(layer => layer.kind !== 'image' && layer.kind !== 'video' || !!layer.media);
  const liveEligible = () => {
    const { state, online } = getState();
    return online && !state.outputLocked && state.display !== 'black' && !!state.item && state.item.kind !== 'cena';
  };
  function status(message = '', tone: 'info' | 'error' | 'success' = 'info') {
    el('status').textContent = message;
    el('status').dataset.tone = tone;
  }

  function drawPreview() {
    if (!dialog.open || !draft.layers.length) {
      preview(null, null, 'black', 0, false);
      el('empty').hidden = !!draft.layers.length;
      return;
    }
    const { state } = getState();
    const look = { ...defaultLook, ...recipe() };
    if (soloId) look.layers = draft.layers.map(layer => ({ ...layer, visible: layer.id === soloId }));
    const cue = state.item && state.item.kind !== 'cena' && state.live ? state.item.slides[state.live.index] : null;
    const item: ShowItem = {
      id: 'builder-preview', title: 'Prévia', kind: 'letra', reference: '', bpm: 80, look,
      slides: [{ beat: null, label: '', text: cue?.text || 'Texto de exemplo' }],
    };
    preview(item, { id: item.id, index: 0 }, input('preview-text').checked ? 'text' : 'background', 0, false);
    el('empty').hidden = true;
  }

  function syncActions() {
    const layer = selected();
    const index = draft.layers.findIndex(value => value.id === selectedId);
    el('count').textContent = `${draft.layers.length}/${layerLimit}`;
    el('solo-note').hidden = !soloId;
    button('up').disabled = !layer || index >= draft.layers.length - 1;
    button('down').disabled = !layer || index <= 0;
    button('undo').disabled = !history.length;
    button('redo').disabled = !future.length;
    button('add').disabled = draft.layers.length >= layerLimit;
    button('duplicate').disabled = button('add').disabled;
    button('upload').disabled = uploading;
    button('save').disabled = !ready() || saving || uploading || !input('title-input').value.trim();
    button('save-copy').hidden = !currentId;
    button('save-copy').disabled = button('save').disabled;
    button('new').disabled = saving;
    select('library').disabled = saving;
    button('apply').disabled = !ready() || uploading || publishing || (mode === 'live' && !liveEligible());
    button('apply').textContent = mode === 'live' ? 'Usar no telão' : 'Usar na prévia';
    button('apply').title = !ready() ? 'Adicione camadas e escolha as mídias necessárias.'
      : mode === 'live' && !liveEligible() ? 'Coloque um item de texto no ar e destrave o telão.' : '';
  }

  function selectLayer(id: string) {
    selectedId = id;
    lastChange = '';
    renderList();
    renderInspector();
    syncActions();
  }

  function renderList() {
    el('layer-list').replaceChildren(...[...draft.layers].reverse().map(layer => {
      const row = document.createElement('div');
      row.className = 'builder-layer';
      row.dataset.layerId = layer.id;
      row.draggable = true;
      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'builder-layer-select';
      label.setAttribute('aria-pressed', String(layer.id === selectedId));
      label.title = layer.name;
      const caption = document.createElement('span');
      caption.textContent = layer.name;
      const type = document.createElement('small');
      type.textContent = sources[layer.kind];
      type.hidden = type.textContent === layer.name;
      label.append(caption, type);
      label.onclick = () => {
        selectLayer(layer.id);
        el('layer-list').querySelector<HTMLButtonElement>('[data-layer-id="' + CSS.escape(layer.id) + '"] .builder-layer-select')?.focus();
      };
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'builder-eye';
      eye.textContent = layer.visible ? 'Visível' : 'Oculta';
      eye.setAttribute('aria-label', (layer.visible ? 'Ocultar ' : 'Mostrar ') + layer.name);
      eye.onclick = () => {
        editLayer(layer.id, { visible: !layer.visible }, '');
        el('layer-list').querySelector<HTMLButtonElement>('[data-layer-id="' + CSS.escape(layer.id) + '"] .builder-eye')?.focus();
      };
      row.append(label, eye);
      row.ondragstart = event => {
        draggedId = layer.id;
        event.dataTransfer?.setData('text/plain', layer.id);
      };
      row.ondragend = () => { draggedId = ''; };
      row.ondragover = event => { if (draggedId && draggedId !== layer.id) event.preventDefault(); };
      row.ondrop = event => {
        if (!draggedId) return;
        event.preventDefault();
        moveLayer(draggedId, draft.layers.findIndex(value => value.id === layer.id));
        draggedId = '';
      };
      return row;
    }));
  }

  function renderInspector() {
    const layer = selected();
    el('controls').hidden = !layer;
    el('inspector-empty').hidden = !!layer;
    el('source-label').textContent = layer ? sources[layer.kind] : '';
    if (!layer) return;
    const fileKind = layer.kind === 'image' || layer.kind === 'video' ? layer.kind : null;
    el('media-field').hidden = !fileKind;
    el('colors').hidden = !!fileKind;
    el('pattern-field').hidden = button('vary').hidden = layer.kind !== 'pattern';
    el('accent-field').hidden = layer.kind === 'color';
    input('layer-name').value = layer.name;
    input('color').value = layer.color;
    input('accentColor').value = layer.accentColor;
    select('pattern').value = layer.pattern;
    select('blend').value = layer.blend;
    select('motion').value = layer.motion;
    for (const [key, , , , , suffix] of ranges) {
      input(key).value = String(layer[key]);
      dialog.querySelector<HTMLOutputElement>(`output[for="builder-${key}"]`)!.value = layer[key] + suffix;
    }
    if (fileKind) {
      const available = media.filter(entry => mediaFormats[fileKind].test(entry.url));
      select('media').replaceChildren(new Option('Escolher arquivo…', ''),
        ...available.map(entry => new Option(entry.nome, entry.url)));
      if (layer.media && !available.some(entry => entry.url === layer.media)) {
        select('media').add(new Option(layer.media.split('/').pop(), layer.media));
      }
      select('media').value = layer.media;
    }
    button('solo').setAttribute('aria-pressed', String(soloId === layer.id));
  }

  function renderAll() {
    if (!selected()) selectedId = draft.layers.at(-1)?.id ?? '';
    if (!draft.layers.some(layer => layer.id === soloId)) soloId = '';
    renderList();
    renderInspector();
    input('shade').value = String(draft.shade);
    dialog.querySelector<HTMLOutputElement>('output[for="builder-shade"]')!.value = draft.shade + '%';
    syncActions();
    drawPreview();
  }

  function commit(next: Draft, key = '', refresh = true) {
    if (!key || key !== lastChange) history = [...history.slice(-39), draft];
    future = [];
    lastChange = key;
    draft = next;
    if (refresh) renderAll();
    else { syncActions(); drawPreview(); }
  }

  function editLayer(id: string, change: Partial<BackgroundLayer>, key: string, refresh = true) {
    if (!draft.layers.some(layer => layer.id === id)) return;
    commit({ ...draft, layers: draft.layers.map(layer => layer.id === id ? { ...layer, ...change } : layer) }, key, refresh);
  }
  function moveLayer(id: string, target: number) {
    const layers = [...draft.layers];
    const index = layers.findIndex(layer => layer.id === id);
    if (index < 0 || index === target || target < 0 || target >= layers.length) return;
    const [layer] = layers.splice(index, 1);
    layers.splice(target, 0, layer);
    commit({ ...draft, layers });
  }
  function undo(reverse = false) {
    const from = reverse ? future : history;
    const to = reverse ? history : future;
    const previous = from.pop();
    if (!previous) return;
    to.push(draft);
    draft = previous;
    lastChange = '';
    renderAll();
  }
  function reset(preset?: BackgroundPreset, look?: Look) {
    currentId = preset?.id ?? '';
    const origin = preset?.recipe ?? look;
    draft = { layers: (origin?.layers ?? []).map(layer => ({ ...layer })), shade: origin?.layers ? origin.shade : 0 };
    input('title-input').value = preset?.title ?? '';
    savedSignature = signature();
    selectedId = soloId = lastChange = '';
    history = [];
    future = [];
    select('library').value = currentId;
    status();
    renderAll();
  }
  const confirmReset = () => signature() === savedSignature ||
    confirmDiscard('Descartar alterações?', 'A composição atual tem alterações sem salvar.');

  async function loadCatalog() {
    const version = ++catalogLoad;
    try {
      const response = await fetch('/api/fundos', { cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível abrir os fundos salvos.');
      const result = await response.json() as { presets: BackgroundPreset[] };
      if (version !== catalogLoad) return;
      presets = result.presets;
      select('library').replaceChildren(new Option('Abrir fundo salvo…', ''),
        ...presets.filter(preset => preset.recipe.layers).map(preset => new Option(preset.title, preset.id)));
      select('library').value = currentId;
    } catch (error) { if (dialog.open) status((error as Error).message, 'error'); }
  }
  async function loadMedia() {
    try {
      const response = await fetch('/api/midias', { headers: localMediaHeaders });
      if (!response.ok) throw new Error('Não foi possível abrir as mídias locais.');
      media = (await response.json() as MediaEntry[]).filter(entry => typeof entry.url === 'string' && entry.url.startsWith('/uploads/'));
      const active = selected();
      if (dialog.open && (active?.kind === 'image' || active?.kind === 'video')) renderInspector();
    } catch (error) { if (dialog.open) status((error as Error).message, 'error'); }
  }

  button('new').onclick = async () => { if (await confirmReset()) reset(); };
  button('close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { preview(null, null, 'black', 0, false); publishing = false; });
  button('add').onclick = () => {
    if (draft.layers.length >= layerLimit) return;
    const layer = makeLayer(select('kind').value as BackgroundLayer['kind']);
    selectedId = layer.id;
    commit({ ...draft, layers: [...draft.layers, layer] });
    if (layer.kind === 'image' || layer.kind === 'video') select('media').focus();
    else input('layer-name').focus();
  };
  button('up').onclick = () => moveLayer(selectedId, draft.layers.findIndex(layer => layer.id === selectedId) + 1);
  button('down').onclick = () => moveLayer(selectedId, draft.layers.findIndex(layer => layer.id === selectedId) - 1);
  button('undo').onclick = () => undo();
  button('redo').onclick = () => undo(true);
  button('remove').onclick = () => {
    const remaining = draft.layers.filter(layer => layer.id !== selectedId);
    commit({ ...draft, layers: remaining });
    if (!selected()) button('add').focus();
  };
  button('duplicate').onclick = () => {
    const layer = selected();
    if (!layer || draft.layers.length >= layerLimit) return;
    const copy = { ...layer, id: crypto.randomUUID(), name: layer.name.slice(0, 41) + ' cópia' };
    const index = draft.layers.indexOf(layer) + 1;
    selectedId = copy.id;
    commit({ ...draft, layers: [...draft.layers.slice(0, index), copy, ...draft.layers.slice(index)] });
  };
  button('solo').onclick = () => {
    soloId = soloId === selectedId ? '' : selectedId;
    renderInspector();
    syncActions();
    drawPreview();
  };
  button('vary').onclick = () => {
    const layer = selected();
    if (layer) editLayer(layer.id, { seed: (layer.seed + 1 + Math.floor(Math.random() * 999)) % 1000 }, '');
  };
  select('library').onchange = async () => {
    const choice = presets.find(preset => preset.id === select('library').value);
    if (choice && await confirmReset()) reset(choice);
    else select('library').value = currentId;
  };
  input('title-input').oninput = syncActions;
  input('preview-text').onchange = drawPreview;
  input('shade').oninput = () => {
    const shade = input('shade').valueAsNumber;
    dialog.querySelector<HTMLOutputElement>('output[for="builder-shade"]')!.value = shade + '%';
    commit({ ...draft, shade }, 'shade', false);
  };
  input('layer-name').onchange = () => {
    const layer = selected();
    if (layer) editLayer(layer.id, { name: input('layer-name').value.trim() || sources[layer.kind] }, '');
  };
  for (const key of ['color', 'accentColor'] as const) {
    input(key).oninput = () => editLayer(selectedId, { [key]: input(key).value }, key, false);
  }
  for (const key of ['pattern', 'blend', 'motion', 'media'] as const) {
    select(key).onchange = () => {
      const value = select(key).value;
      if (key === 'pattern') {
        const pattern = value as BackgroundLayer['pattern'];
        const model = generated[pattern];
        editLayer(selectedId, { pattern, color: model.color, accentColor: 'accentColor' in model ? model.accentColor : model.color, seed: model.seed }, '');
      } else editLayer(selectedId, { [key]: value }, '');
    };
  }
  for (const [key, , , , , suffix] of ranges) {
    input(key).oninput = () => {
      const value = input(key).valueAsNumber;
      dialog.querySelector<HTMLOutputElement>(`output[for="builder-${key}"]`)!.value = value + suffix;
      editLayer(selectedId, { [key]: value }, key, false);
    };
  }
  dialog.addEventListener('change', () => { lastChange = ''; });
  dialog.addEventListener('keydown', event => {
    if (event.key.toLowerCase() !== 'z' || (!event.ctrlKey && !event.metaKey) || (event.target instanceof HTMLInputElement && event.target.type === 'text')) return;
    event.preventDefault();
    undo(event.shiftKey);
  });

  const file = input('file');
  button('upload').onclick = () => {
    file.accept = selected()?.kind === 'image' ? '.jpg,.jpeg,.png,.webp' : '.mp4,.webm';
    file.click();
  };
  file.onchange = async () => {
    const layer = selected();
    const asset = file.files?.[0];
    file.value = '';
    if (!layer || !asset || uploading) return;
    uploading = true;
    syncActions();
    status('Importando mídia…');
    try {
      const result = await (layer.kind === 'image' ? uploadImage(asset) : uploadVideo(asset));
      await loadMedia();
      editLayer(layer.id, { media: result.url }, '');
      status('Mídia importada.', 'success');
    } catch (error) { status((error as Error).message, 'error'); }
    finally { uploading = false; syncActions(); }
  };
  async function save(asCopy: boolean) {
    let title = input('title-input').value.trim();
    if (!ready() || !title || saving) return;
    const savedTitle = presets.find(preset => preset.id === currentId)?.title;
    if (asCopy && title === savedTitle) {
      title = title.slice(0, 72) + ' (cópia)';
      input('title-input').value = title;
    }
    const target = asCopy ? '' : currentId;
    saving = true;
    syncActions();
    const sentSignature = signature();
    try {
      const response = await fetch('/api/fundos' + (target ? '/' + encodeURIComponent(target) : ''), {
        method: target ? 'PUT' : 'POST', headers, body: JSON.stringify({ title, recipe: recipe() }),
      });
      const result = await response.json().catch(() => ({})) as { preset?: BackgroundPreset; error?: string };
      if (!response.ok || !result.preset) throw new Error(result.error ?? 'Não foi possível salvar o fundo.');
      currentId = result.preset.id;
      savedSignature = sentSignature;
      void loadCatalog();
      status('Fundo salvo.', 'success');
    } catch (error) { status((error as Error).message, 'error'); }
    finally { saving = false; syncActions(); }
  }
  button('save').onclick = () => void save(false);
  button('save-copy').onclick = () => void save(true);
  button('apply').onclick = () => {
    if (!ready()) return;
    if (mode === 'studio') {
      if (useInStudio(recipe())) dialog.close();
      else status('Escolha um item com visual editável.', 'error');
      return;
    }
    if (!liveEligible() || publishing) return;
    const sent = send('backdrop-show', { kind: 'style', id: 'aurora', title: input('title-input').value.trim() || 'Fundo construído', recipe: recipe() });
    if (!sent) { status('Sem conexão com o telão.', 'error'); return; }
    publishing = true;
    syncActions();
    status('Aplicando ao telão…');
  };
  return {
    async open(open: OpenOptions) {
      if (dialog.open || saving) return;
      if ((open.preset || open.look?.layers) && !(await confirmReset())) return;
      mode = open.mode;
      if (open.preset || open.look?.layers || !draft.layers.length || signature() === savedSignature) reset(open.preset, open.look);
      dialog.showModal();
      renderAll();
      void loadCatalog();
      void loadMedia();
    },
    update() {
      if (!dialog.open) return;
      if (publishing && !getState().online) {
        publishing = false;
        status('Conexão interrompida. Confira o telão.', 'error');
      }
      syncActions();
      drawPreview();
    },
    saved() {
      if (!publishing) return;
      publishing = false;
      syncActions();
      status('Fundo aplicado ao telão.', 'success');
    },
    error(message: string) {
      if (!publishing) return false;
      publishing = false;
      syncActions();
      status(message, 'error');
      return true;
    },
  };
}
