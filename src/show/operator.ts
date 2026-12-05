import './show.css';
import './studio.css';
import './quick-find.css';
import { defaultLook, defaultScreens, kinds } from '../shared/show.js';
import type { Cursor, ShowItem, ShowState, Slide } from '../shared/show.js';
import { connect, element } from './connection.js';
import type { Message, PairLink } from './connection.js';
import { composition } from './composition.js';
import { openProjection, screenControls } from './screens.js';
import { createStudio } from './studio.js';
import { setupToolbox } from './toolbox.js';
import { setupScenes } from './scenes.js';
import { setupLibrary } from './library.js';
import { setupStageMessage } from './stage-message.js';
import { setupLiveBackdrops } from './live-backdrops.js';
import { setupBackgroundBuilder } from './background-builder.js';
import { setupQuickFind } from './quick-find.js';
import { setupAutoAdvance } from './auto-advance.js';

const editor = element<HTMLDialogElement>('editor');
const form = element<HTMLFormElement>('editor-form');
const pairDialog = element<HTMLDialogElement>('pair-dialog');
const search = element<HTMLInputElement>('search');
const selectAddress = element<HTMLSelectElement>('addresses');
const qr = element<HTMLImageElement>('qr');
const importFile = element<HTMLInputElement>('import-file');
const textFile = element<HTMLInputElement>('text-file');
const midiButton = element<HTMLButtonElement>('midi');
const clockButton = element<HTMLButtonElement>('clock');
const stageMessageButton = element<HTMLButtonElement>('stage-message-open');
const liveBackdropsButton = element<HTMLButtonElement>('live-backdrops-open');
const outputLockButton = element<HTMLButtonElement>('output-lock');
const undoButton = element<HTMLButtonElement>('library-undo');
const midiDevice = element<HTMLSelectElement>('midi-device');
const saveButton = element<HTMLButtonElement>('save');
const modes = [...document.querySelectorAll<HTMLButtonElement>('[data-mode]')];
const steps = [...document.querySelectorAll<HTMLButtonElement>('[data-step]')];
const buttons = ['add', 'pair', 'take', 'edit', 'clock', 'midi', 'backup', 'restore', 'screens', 'library-open', 'stage-message-open'].map(element<HTMLButtonElement>);
const drawPreview = composition(element('preview'), 'Selecione um slide');
const drawLive = composition(element('live'), 'Aguardando apresentação');
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;

let state: ShowState = { library: [], screens: defaultScreens, revision: 0, live: null, display: 'black', transport: null, item: null, next: null, take: 0 };
let selection: Cursor | null = null;
let editorRevision = 0;
let editorId = '';
let pendingSelection: Cursor | null = null;
let saving = false;
let online = false;
let links: PairLink[] = [];
const stageRequests = new Set<(link?: PairLink) => void>();
let noticeTimeout: number;
let rundownKey = '';
let slidesKey = '';
let midiAccess: MIDIAccess | undefined;
let midiInput: MIDIInput | undefined;
let ticks = 0;
let previewTake = 0;
let recoveryAnnounced = false;
const sceneReturn = new URLSearchParams(location.search);
let returning = sceneReturn.has('item') && sceneReturn.has('slide');
let openScenesAfterSave = false;
let insertedFromLibrary: Message['libraryAdded'];
let undoInsertion: { id: string; ids: string[]; revision: number } | null = null;
let undoPending = false;

const send = connect('operator', message => {
  if (message.libraryAdded) {
    insertedFromLibrary = message.libraryAdded;
    libraryPanel.saved('library-add');
  }
  if (message.libraryBlockSaved) libraryPanel.saved('library-block-save', message.libraryBlockSaved.id);
  if (message.libraryBlockDeleted) libraryPanel.saved('library-block-delete');
  if (message.stageMessageSaved) stageMessagePanel.saved();
  if (message.backdropSaved) { liveBackdropsPanel.saved(); backgroundBuilder.saved(); }
  if (message.libraryUndone) {
    undoInsertion = null;
    undoPending = false;
    notice('Inserção desfeita.');
  }
  if (message.saved) {
    saving = false;
    if (pendingSelection) selection = pendingSelection;
    pendingSelection = null;
    if (editor.open) editor.close();
    notice('Roteiro salvo.');
  }
  if (message.error) {
    undoPending = false;
    undoButton.disabled = false;
    saving = false;
    pendingSelection = null;
    openScenesAfterSave = false;
    saveButton.disabled = false;
    if (element<HTMLDialogElement>('screens-dialog').open) screens.error(message.error);
    else if (editor.open) element('editor-error').textContent = message.error;
    else if (!libraryPanel.error(message.error) && !stageMessagePanel.error(message.error) && !backgroundBuilder.error(message.error) && !liveBackdropsPanel.error(message.error) &&
      !autoAdvancePanel.error(message.error) && !toolbox.error(message.error) && !studio.error(message.error)) notice(message.error);
  }
  if (message.visualSaved) studio.saved(message.visualSaved.id, message.visualSaved.look);
  if (message.state) {
    state = message.state;
    const added = state.library.find(item => item.id === insertedFromLibrary?.id);
    const addedCount = insertedFromLibrary?.count ?? 1;
    if (added) {
      if (insertedFromLibrary) undoInsertion = { id: added.id, ids: insertedFromLibrary.ids, revision: state.revision };
      insertedFromLibrary = undefined;
      selection = { id: added.id, index: 0 };
      search.value = '';
    }
    if (returning) {
      returning = false;
      const item = state.library.find(entry => entry.id === sceneReturn.get('item'));
      const newScene = sceneReturn.get('cena');
      studio.restore();
      if (item) selection = { id: item.id, index: Number(sceneReturn.get('slide')) };
      for (const name of ['item', 'slide', 'cena']) sceneReturn.delete(name);
      const query = sceneReturn.toString();
      // Keep the context out of future reloads after restoring it once.
      history.replaceState(null, '', location.pathname + (query ? `?${query}` : ''));
      render();
      if (item && newScene && /^[\w-]{1,80}$/.test(newScene)) studio.useScene(newScene);
      if (item) element('scenes').focus();
      else notice('O item selecionado já não está no roteiro.');
    }
    if (state.recoveredLibrary && !recoveryAnnounced) {
      recoveryAnnounced = true;
      notice('O roteiro anterior foi recuperado. Confira o conteúdo antes de projetar.');
    }
    render();
    if (added) {
      element('rundown').querySelector<HTMLButtonElement>(`[data-id="${CSS.escape(added.id)}"]`)?.focus();
      notice(addedCount > 1 ? `${addedCount} itens adicionados. O primeiro está na prévia.` : 'Item adicionado ao roteiro e selecionado na prévia.');
    }
    if (openScenesAfterSave && !saving) {
      openScenesAfterSave = false;
      scenes.open();
    }
  }
  if (message.screensSaved) screens.saved();
  if (message.links) {
    links = message.links;
    selectAddress.replaceChildren(...links.map(({ address }, index) => new Option(address, String(index))));
    element('pair-status').textContent = message.enabled && !links.length ? 'Nenhum endereço Wi-Fi ou Ethernet disponível.' : '';
    element<HTMLButtonElement>('unpair').disabled = !message.enabled;
    updatePair();
    const currentLink = links[Number(selectAddress.value)] ?? links[0];
    for (const resolve of stageRequests) resolve(currentLink);
    stageRequests.clear();
  }
}, connected => {
  online = connected;
  const status = element('connection');
  status.textContent = connected ? 'Local e conectado' : 'Conexão interrompida';
  status.classList.toggle('online', connected);
  if (!connected && saving) {
    saving = false;
    pendingSelection = null;
    openScenesAfterSave = false;
    if (editor.open) element('editor-error').textContent = 'Conexão interrompida. Confira o roteiro ao reconectar.';
  }
  if (!connected && element<HTMLDialogElement>('screens-dialog').open) screens.error('Conexão interrompida.');
  if (!connected) {
    links = [];
    undoInsertion = null;
    undoPending = false;
    studio.error('Conexão interrompida. Confira o visual ao reconectar.');
    drawLive.resetTransition();
  }
  render();
});
const studio = createStudio(send, render, () => state.revision, () => scenes.open());
const toolbox = setupToolbox(send, url => studio.useVideo(url));
const scenes = setupScenes(studio.useScene, studio.save, studio.stash, render);
const libraryPanel = setupLibrary(send, title => confirm('Remover bloco da Biblioteca?', `O bloco “${title}” será retirado da Biblioteca. As cópias que estão no roteiro continuam disponíveis.`));
element('library-open').onclick = libraryPanel.open;
const stageMessagePanel = setupStageMessage(send);
stageMessageButton.onclick = stageMessagePanel.open;
const backgroundBuilder = setupBackgroundBuilder(() => ({ state, online }), studio.useBackground, send, confirm);
const liveBackdropsPanel = setupLiveBackdrops(send, confirm, preset => backgroundBuilder.open({ mode: 'live', preset }));
liveBackdropsButton.onclick = () => liveBackdropsPanel.open();
element('create-backdrop').onclick = () => backgroundBuilder.open({ mode: 'studio', look: studio.currentLook() });
const autoAdvancePanel = setupAutoAdvance(send);
element('auto-advance-open').addEventListener('click', () => autoAdvancePanel.update(state, online));
outputLockButton.onclick = () => send('output-lock', { locked: !state.outputLocked });
const quickFind = setupQuickFind(() => state.library, (id, index) => {
  selectItem(id, index);
  element('slides').querySelector<HTMLButtonElement>(`[data-index="${index}"]`)?.focus();
});
element('quick-find-open').onclick = quickFind.open;
undoButton.onclick = () => {
  if (!undoInsertion || undoPending || !send('library-undo', { id: undoInsertion.id })) return;
  undoPending = true;
  undoButton.disabled = true;
};
void scenes.load();

const screens = screenControls(() => state.screens, send, id => {
  const current = links[Number(selectAddress.value)] ?? links[0];
  if (current && Object.hasOwn(current.stages, id)) return Promise.resolve(current.stages[id]);
  if (!send('pair')) return Promise.resolve(undefined);
  return new Promise(resolve => {
    const finish = (link?: PairLink) => resolve(link && Object.hasOwn(link.stages, id) ? link.stages[id] : undefined);
    stageRequests.add(finish);
    setTimeout(() => { if (stageRequests.delete(finish)) resolve(undefined); }, 3000);
  });
});

function notice(message: string): void {
  const node = element('notice');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(noticeTimeout);
  noticeTimeout = window.setTimeout(() => { node.hidden = true; }, 3600);
}

function selectItem(id: string, index = 0): void {
  selection = { id, index };
  render();
}

function render(replay = false): void {
  let item = state.library.find(item => item.id === selection?.id);
  if (!item) {
    item = state.library[0];
    selection = item ? { id: item.id, index: 0 } : null;
  } else if (!item.slides[selection!.index]) {
    selection = { id: item.id, index: 0 };
  }
  const listSignature = JSON.stringify([state.revision, state.library.map(item => item.id), search.value, selection?.id, state.live?.id]);
  if (rundownKey !== listSignature) {
    rundownKey = listSignature;
    const filter = search.value.toLocaleLowerCase().trim();
    const items = state.library.filter(item => `${item.title} ${item.reference} ${item.look.background === 'paginas' ? 'PDF' : kinds[item.kind]}`.toLocaleLowerCase().includes(filter));
    const list = element('rundown');
    const focused = (document.activeElement as HTMLElement)?.dataset.id;
    list.replaceChildren(...items.map(item => {
      const button = document.createElement('button');
      button.className = 'rundown-item';
      button.dataset.kind = item.kind;
      button.dataset.id = item.id;
      button.setAttribute('aria-pressed', String(selection?.id === item.id));
      button.classList.toggle('is-live', state.live?.id === item.id);
      const marker = document.createElement('span');
      marker.className = 'marker';
      marker.textContent = { letra: '♪', passagem: '§', aviso: '∙', cena: '▣' }[item.kind];
      marker.setAttribute('aria-hidden', 'true');
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = item.title;
      const subtitle = document.createElement('small');
      subtitle.textContent = item.look.background === 'paginas' ? 'Apresentação PDF' : kinds[item.kind];
      copy.append(title, subtitle);
      button.append(marker, copy);
      button.onclick = () => selectItem(item.id);
      return button;
    }));
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = filter ? 'Nenhum item encontrado.' : 'Adicione um item ao roteiro.';
      list.append(empty);
    }
    if (focused) list.querySelector<HTMLButtonElement>(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  const slideSignature = JSON.stringify([item?.id, item?.slides]);
  const container = element('slides');
  if (slidesKey !== slideSignature) {
    slidesKey = slideSignature;
    const focused = (document.activeElement as HTMLElement)?.dataset.index;
    container.replaceChildren(...(item?.slides ?? []).map((slide, index) => {
      const button = document.createElement('button');
      button.className = 'slide-card';
      button.dataset.index = String(index);
      const label = document.createElement('span');
      label.className = 'slide-label';
      label.textContent = `${slide.label || `Slide ${index + 1}`}${slide.beat === null ? '' : ` · Batida ${slide.beat}`}`;
      const copy = document.createElement('span');
      copy.className = 'slide-copy';
      copy.textContent = slide.text || 'Visual da cena';
      if (slide.image) {
        const image = document.createElement('img');
        image.className = 'slide-thumbnail';
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.src = slide.image;
        button.append(label, image);
      } else button.append(label, copy);
      button.onclick = () => selectItem(item!.id, index);
      button.ondblclick = () => studio.take({ id: item!.id, index });
      return button;
    }));
    if (focused !== undefined) container.querySelector<HTMLButtonElement>(`[data-index="${focused}"]`)?.focus({ preventScroll: true });
  }
  for (const button of container.querySelectorAll<HTMLButtonElement>('.slide-card')) {
    const index = Number(button.dataset.index);
    button.setAttribute('aria-pressed', String(selection?.index === index));
    button.classList.toggle('is-live', state.live?.id === item?.id && state.live?.index === index);
  }
  element('item-kind').textContent = item ? kinds[item.kind] : 'Slides';
  element('item-title').textContent = item?.title ?? 'Escolha um item';
  element('slide-count').textContent = item ? `${item.slides.length} ${item.slides.length === 1 ? 'slide' : 'slides'}` : '';
  element('preview-name').textContent = item?.title ?? '';
  element('live-name').textContent = state.item?.title ?? '';
  element('live').closest<HTMLElement>('.monitor')!.dataset.display = state.display;
  if (replay) previewTake += 1;
  const preview = studio.show(item ?? null, online);
  drawPreview(preview, selection, 'text', previewTake);
  drawLive(state.item, state.live, state.display, state.take, true, state.sceneSource ?? null,
    { silent: true, videoStartedAt: state.videoStartedAt, liveBackdrop: state.liveBackdrop });
  const changingScene = !!item && studio.hasDraft() && (preview?.look.background === 'cena' || item.look.background === 'cena');
  scenes.update(preview, selection, online, changingScene);
  const pageDeck = item?.look.background === 'paginas';
  element<HTMLButtonElement>('scenes').disabled ||= pageDeck;
  element<HTMLButtonElement>('jump-visual').disabled = pageDeck;
  toolbox.update(state, online);
  libraryPanel.update(online, { items: state.library, anchor: item ?? null, revision: state.revision });
  stageMessagePanel.update(online, state.screens, state.stageMessage ?? null);
  liveBackdropsPanel.update(online, state);
  backgroundBuilder.update();
  autoAdvancePanel.update(state, online);
  liveBackdropsButton.toggleAttribute('data-active', !!state.liveBackdrop);
  const backdropLabel = state.liveBackdrop ? 'Fundos ao vivo · ativo' : 'Fundos ao vivo';
  if (liveBackdropsButton.textContent !== backdropLabel) liveBackdropsButton.textContent = backdropLabel;
  const messageLabel = state.stageMessage ? 'Recado de palco · ativo' : 'Recado de palco';
  if (stageMessageButton.textContent !== messageLabel) stageMessageButton.textContent = messageLabel;
  if (undoInsertion?.revision !== state.revision) undoInsertion = null;
  undoButton.hidden = !online || !undoInsertion || !!(state.live && undoInsertion.ids.includes(state.live.id));
  undoButton.disabled = undoPending;

  for (const button of [...buttons, ...modes, ...steps]) button.disabled = !online;
  const locked = !!state.outputLocked;
  outputLockButton.setAttribute('aria-pressed', String(locked));
  outputLockButton.disabled = !online;
  const lockLabel = locked ? 'Destravar telão' : 'Travar telão';
  if (outputLockButton.textContent !== lockLabel) outputLockButton.textContent = lockLabel;
  if (locked) {
    for (const control of [...steps, ...modes.filter(mode => mode.dataset.mode !== 'black')]) control.disabled = true;
  }
  element<HTMLButtonElement>('take').disabled ||= !selection || locked;
  element<HTMLButtonElement>('edit').disabled ||= !selection;
  element('edit').textContent = item?.kind === 'cena' ? 'Editar item' : 'Editar texto';
  clockButton.disabled ||= !state.item || locked;
  element('resume-show').hidden = !online || !state.resume || (state.resume.id === selection?.id && state.resume.index === selection.index);
  if (state.transport?.source === 'clock') clockButton.textContent = 'Parar BPM';
  else clockButton.textContent = 'Iniciar BPM';
  element('transport-state').textContent = state.transport ? (state.transport.source === 'clock' ? `Relógio · ${state.item?.bpm} BPM` : `MIDI · Batida ${state.transport.beat}`) : 'Manual';
  for (const mode of modes) mode.setAttribute('aria-pressed', String(mode.dataset.mode === state.display));
  saveButton.disabled = saving || !online;
  element<HTMLButtonElement>('backup-text').disabled = !state.library.length;
}

function options(name: string, labels: Record<string, string>): void {
  const select = form.elements.namedItem(name) as HTMLSelectElement;
  select.replaceChildren(...Object.entries(labels).map(([value, label]) => new Option(label, value)));
}

function draft(): ShowItem {
  const original = state.library.find(item => item.id === editorId);
  if (original?.look.background === 'paginas') return { ...original, title: field('title').value.trim() };
  const kind = field('kind').value as ShowItem['kind'];
  const rawBeats = field('beats').value.split(',');
  const slides: Slide[] = kind === 'cena' ? [{ label: '', text: '', beat: null }] : field('text').value.trim().split(/\n[\t ]*\n+/).filter(Boolean).map((block, index) => {
    const labeled = /^\[([^\]\n]+)\][\t ]*\n/.exec(block);
    return { label: labeled?.[1].trim() ?? '', text: block.slice(labeled?.[0].length ?? 0).trim(), beat: rawBeats[index]?.trim() ? Number(rawBeats[index]) : null };
  });
  const look = original?.look ?? (kind === 'cena' ? { ...defaultLook, background: 'preto' as const, shade: 0 } : defaultLook);
  return { id: editorId, title: field('title').value.trim(), kind, reference: kind === 'cena' ? '' : field('reference').value.trim(), bpm: Number(field('bpm').value), slides, look };
}

function kindFields(): void {
  const visual = field('kind').value === 'cena';
  const pages = state.library.find(item => item.id === editorId)?.look.background === 'paginas';
  element('item-reference').hidden = element('item-text-fields').hidden = visual;
  element('item-kind-fields').hidden = pages;
  element('scene-item-help').hidden = !visual || pages;
  element('pdf-item-help').hidden = !pages;
  field('text').required = !visual;
  field('bpm').disabled = visual;
}

function openEditor(item?: ShowItem): void {
  editorId = item?.id ?? crypto.randomUUID();
  editorRevision = state.revision;
  form.reset();
  element('editor-title').textContent = item?.kind === 'cena' ? 'Editar item' : item ? 'Editar texto' : 'Novo item';
  element('editor-error').textContent = '';
  const index = state.library.findIndex(entry => entry.id === editorId);
  element('remove').hidden = !item;
  element('duplicate').hidden = !item;
  element<HTMLButtonElement>('move-up').hidden = index <= 0;
  element<HTMLButtonElement>('move-down').hidden = index < 0 || index >= state.library.length - 1;
  field('title').value = item?.title ?? '';
  field('kind').value = item?.kind ?? 'letra';
  field('reference').value = item?.reference ?? '';
  field('bpm').value = String(item?.bpm ?? 84);
  field('text').value = item?.slides.map(slide => (slide.label ? `[${slide.label}]\n` : '') + slide.text).join('\n\n') ?? '';
  field('beats').value = item?.slides.map(slide => slide.beat ?? '').join(', ') ?? '';
  kindFields();
  form.querySelector('details')!.open = false;
  editor.showModal();
}

function persist(library: ShowItem[], revision: number, next: Cursor | null = null): void {
  if (saving) return;
  if (!send('save', { library, revision })) return notice('Reconecte para salvar o roteiro.');
  pendingSelection = next;
  saving = true;
  saveButton.disabled = true;
}

function confirm(title: string, message: string): Promise<boolean> {
  const modal = element<HTMLDialogElement>('confirm-dialog');
  element('confirm-title').textContent = title;
  element('confirm-message').textContent = message;
  modal.returnValue = 'cancel';
  modal.showModal();
  return new Promise(resolve => modal.addEventListener('close', () => resolve(modal.returnValue === 'confirm'), { once: true }));
}

options('kind', kinds);
field('kind').onchange = kindFields;
search.oninput = () => render();
element('add').onclick = () => openEditor();
element('edit').onclick = () => openEditor(state.library.find(item => item.id === selection?.id));
element('take').onclick = () => studio.take(selection);
element('screen').onclick = () => openProjection(state.screens.projection);
for (const button of modes) button.onclick = () => send('display', { mode: button.dataset.mode });
for (const button of steps) button.onclick = () => send('step', { step: Number(button.dataset.step) });
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
  button.onclick = () => element<HTMLDialogElement>(button.dataset.close!).close();
}
clockButton.onclick = () => send('transport', { source: state.transport?.source === 'clock' ? null : 'clock' });
form.onsubmit = event => {
  event.preventDefault();
  const item = draft();
  const index = state.library.findIndex(entry => entry.id === item.id);
  const next = [...state.library];
  if (index === -1) next.push(item);
  else next[index] = item;
  persist(next, editorRevision, { id: item.id, index: selection?.id === item.id ? selection.index : 0 });
  if (saving && item.kind === 'cena' && index === -1) openScenesAfterSave = true;
};
function move(direction: -1 | 1): void {
  const index = state.library.findIndex(item => item.id === editorId);
  const next = [...state.library];
  if (index < 0 || !next[index + direction]) return;
  [next[index], next[index + direction]] = [next[index + direction], next[index]];
  persist(next, editorRevision);
}
element('move-up').onclick = () => move(-1);
element('move-down').onclick = () => move(1);
element('duplicate').onclick = () => {
  const index = state.library.findIndex(item => item.id === editorId);
  if (index < 0 || !form.reportValidity()) return;
  const item = draft();
  const copy = { ...item, id: crypto.randomUUID(), title: `${item.title.slice(0, 112)} (cópia)` };
  const library = [...state.library];
  library.splice(index + 1, 0, copy);
  persist(library, editorRevision, { id: copy.id, index: 0 });
};
element('read-text').onclick = () => textFile.click();
textFile.onchange = async () => {
  const file = textFile.files?.[0];
  textFile.value = '';
  if (!file) return;
  const owner = editorId;
  const previous = field('text').value;
  const status = element('editor-error');
  status.textContent = '';
  try {
    if (file.size > 290_000) throw new Error('Escolha um arquivo .txt de até 290 KB.');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).replace(/\r\n?/g, '\n').trim();
    if (!text || text.includes('\0')) throw new Error('Escolha um arquivo de texto UTF-8 com conteúdo.');
    if (!editor.open || editorId !== owner || field('text').value !== previous || field('kind').value === 'cena') return;
    if (previous.trim() && !await confirm('Trocar texto dos slides?', 'O arquivo vai substituir o texto da edição atual. O roteiro muda ao salvar.')) return;
    if (!editor.open || editorId !== owner) return;
    field('text').value = text;
    field('beats').value = '';
    if (!field('title').value.trim()) field('title').value = file.name.replace(/\.txt$/i, '').slice(0, 120);
    field('text').focus();
  } catch (error) {
    if (editor.open && editorId === owner) status.textContent = error instanceof TypeError ? 'Escolha um arquivo de texto UTF-8.' : String((error as Error).message);
  }
};
element('remove').onclick = async () => {
  if (await confirm('Excluir item?', 'O item e seus slides serão removidos do roteiro.')) {
    persist(state.library.filter(item => item.id !== editorId), editorRevision);
  }
};

element('resume-show').onclick = () => {
  if (state.resume) {
    selectItem(state.resume.id, state.resume.index);
    element('take').focus();
  }
};

const prepareDialog = element<HTMLDialogElement>('prepare-dialog');
const archiveButton = element<HTMLButtonElement>('backup-package');
const detailList = element('prepare-details');
element('backup').onclick = async () => {
  const status = element('prepare-status');
  archiveButton.disabled = true;
  detailList.replaceChildren();
  detailList.hidden = true;
  status.textContent = 'Conferindo os arquivos…';
  prepareDialog.showModal();
  try {
    const response = await fetch('/api/roteiro/verificacao');
    if (!response.ok) throw new Error();
    const report: { missing: { title: string; file: string; reason: 'missing' | 'invalid' | 'scene' }[]; needsSetup: { title: string; detail: string }[]; scenes: number; assets: number; bytes: number } = await response.json();
    status.textContent = !state.library.length ? 'Adicione itens ao roteiro.' : report.missing.length ? 'Resolva as pendências antes de exportar.' : 'Pacote pronto para exportar.';
    const details = report.missing.map(entry => `${entry.title} · ${{ scene: 'Cena ausente', invalid: 'Mídia inválida', missing: 'Mídia ausente' }[entry.reason]} (${entry.file})`);
    if (state.library.length) {
      const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      const size = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(report.bytes / 1024 ** 2);
      details.push([count(state.library.length, 'item', 'itens'), count(report.scenes, 'cena', 'cenas'), count(report.assets, 'mídia local', 'mídias locais'), `${size} MB de mídia`].join(' · '));
    }
    details.push(...report.needsSetup.map(entry => `${entry.title} · ${entry.detail}`));
    for (const detail of details) { const row = document.createElement('li'); row.textContent = detail; detailList.append(row); }
    detailList.hidden = details.length === 0;
    archiveButton.disabled = !state.library.length || report.missing.length > 0;
  } catch { status.textContent = 'Não foi possível verificar o roteiro.'; }
};
archiveButton.onclick = () => {
  const link = document.createElement('a');
  link.href = '/api/roteiro/pacote';
  link.download = 'Compositor-Pro-evento.cpro';
  link.click();
};

function downloadText(content: string, type: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
element('backup-json').onclick = () => downloadText(JSON.stringify({ version: 1, library: state.library }, null, 2), 'application/json', 'Compositor-Pro-roteiro.json');
element('backup-text').onclick = () => {
  const text = state.library.map((item, i) => {
    const title = `${i + 1}. ${item.title} (${kinds[item.kind]})`;
    return [title, item.reference, ...item.slides.map(slide => [slide.label, slide.text].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n');
  }).join('\n\n' + '─'.repeat(24) + '\n\n');
  downloadText(text, 'text/plain;charset=utf-8', 'Compositor-Pro-roteiro.txt');
};
element('restore').onclick = () => importFile.click();
importFile.onchange = async () => {
  const project = importFile.files?.[0];
  importFile.value = '';
  if (!project) return;
  const revision = state.revision;
  if (/\.(cpro|zip)$/i.test(project.name)) {
    if (state.display !== 'black') return notice('Apague o telão com Esc antes de importar o pacote.');
    if (!await confirm('Importar evento?', 'O pacote substitui o roteiro e adiciona suas cenas e mídias. O roteiro anterior fica disponível para recuperação.')) return;
    const restore = element<HTMLButtonElement>('restore');
    const body = new FormData();
    body.append('file', project);
    restore.disabled = true;
    notice('Verificando e importando o pacote…');
    try {
      const response = await fetch('/api/roteiro/pacote', { method: 'POST', headers: { 'x-roteiro-revisao': String(revision) }, body });
      const result = await response.json();
      notice(response.ok ? 'Evento importado. Confira a prévia antes de colocar no ar.' : result.error ?? 'Falha ao importar o pacote.');
    } catch { notice('A conexão falhou enquanto o pacote era importado.'); }
    finally { restore.disabled = !online; }
    return;
  }
  try {
    if (project.size > 2_000_000) throw new Error();
    const data = JSON.parse(await project.text());
    if (data.version !== 1 || !Array.isArray(data.library)) throw new Error();
    if (await confirm('Substituir roteiro?', 'O roteiro importado vai substituir os itens atuais. Vídeos continuam na biblioteca local.')) persist(data.library, revision);
  } catch { notice('Escolha um roteiro JSON exportado pelo Compositor Pro.'); }
};

function updatePair() {
  const link = links[Number(selectAddress.value)];
  qr.hidden = !link;
  if (link) qr.src = link.qr;
  element<HTMLButtonElement>('copy-remote').disabled = !link;
  element<HTMLButtonElement>('copy-stage').disabled = !primaryStageLink(link);
}
element('pair').onclick = () => {
  element('pair-status').textContent = 'Preparando pareamento…';
  pairDialog.showModal();
  send('pair');
};
selectAddress.onchange = updatePair;
element('unpair').onclick = () => { send('pair', { enable: false }); pairDialog.close(); };
async function copy(key: 'remote' | 'stage') {
  const current = links[Number(selectAddress.value)];
  const link = key === 'remote' ? current?.remote : primaryStageLink(current);
  if (!link) return;
  try { await navigator.clipboard.writeText(link); element('pair-status').textContent = 'Link copiado.'; }
  catch { element('pair-status').textContent = link; }
}
function primaryStageLink(link?: PairLink): string | undefined {
  const id = state.screens.stages[0]?.id;
  return link && id && Object.hasOwn(link.stages, id) ? link.stages[id] : undefined;
}
element('copy-remote').onclick = () => void copy('remote');
element('copy-stage').onclick = () => void copy('stage');

function receiveMidi(event: MIDIMessageEvent) {
  if (state.outputLocked) return;
  switch (event.data?.[0]) {
    case 0xfa: ticks = 0; send('transport', { source: 'midi' }); break;
    case 0xfc: if (state.transport?.source === 'midi') send('transport', { source: null }); break;
    case 0xf8:
      if (state.transport?.source === 'midi' && ++ticks % 24 === 0) send('pulse', { beat: 1 + ticks / 24 });
      break;
    default:
      if (((event.data?.[0] ?? 0) & 0xf0) === 0x90 && event.data?.[2]) {
        if (event.data[1] === 60) send('step', { step: 1 });
        if (event.data[1] === 61) send('step', { step: -1 });
      }
  }
}
function connectInput() {
  if (midiInput) midiInput.onmidimessage = null;
  midiInput = midiAccess?.inputs.get(midiDevice.value);
  if (midiInput) midiInput.onmidimessage = receiveMidi;
}
function updateInputs() {
  const selected = midiDevice.value;
  const devices = [...(midiAccess?.inputs.values() ?? [])];
  midiDevice.replaceChildren(...devices.map(device => new Option(device.name ?? 'Entrada MIDI', device.id)));
  if (devices.some(device => device.id === selected)) midiDevice.value = selected;
  element('midi-field').hidden = !devices.length;
  connectInput();
}
midiDevice.onchange = () => { if (state.transport?.source === 'midi') send('transport', { source: null }); connectInput(); };
midiButton.onclick = async () => {
  if (midiAccess) {
    if (state.transport?.source === 'midi') send('transport', { source: null });
    midiAccess.onstatechange = null;
    midiAccess = undefined;
    midiButton.textContent = 'Conectar MIDI';
    updateInputs();
    return;
  }
  try {
    midiAccess = await navigator.requestMIDIAccess({ sysex: false });
    midiAccess.onstatechange = () => {
      updateInputs();
      if (!midiInput && state.transport?.source === 'midi') send('transport', { source: null });
    };
    updateInputs();
    midiButton.textContent = 'Desconectar MIDI';
    notice(midiInput ? 'MIDI conectado. Use Start no dispositivo ou as notas 60 e 61.' : 'Conecte um dispositivo MIDI ao computador.');
  } catch { notice('Acesso a MIDI indisponível neste dispositivo.'); }
};

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || document.querySelector('dialog[open]')) return;
  const target = event.target as HTMLElement;
  const takeShortcut = event.key === 'Enter' && (event.ctrlKey || event.metaKey);
  if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); quickFind.open(); return; }
  if (takeShortcut) { event.preventDefault(); if (!state.outputLocked) studio.take(selection); return; }
  if (event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape') { event.preventDefault(); send('display', { mode: 'black' }); return; }
  if (target?.closest('input:not([type="range"]):not([type="color"]),textarea,select,[contenteditable]')) return;
  if (state.outputLocked) return;
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    if (target?.closest('input')) return;
    event.preventDefault();
    send('step', { step: event.key === 'ArrowRight' ? 1 : -1 });
  } else if (event.key.toLowerCase() === 'l') {
    event.preventDefault();
    send('toggle-text');
  } else if (event.key === 'Enter' && (!target?.closest('button,a') || target.closest('.slide-card,.rundown-item'))) {
    event.preventDefault();
    studio.take(selection);
  }
});
render();
