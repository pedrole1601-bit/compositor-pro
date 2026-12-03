import './show.css';
import { backgrounds, defaultLook, defaultScreens, effects, kinds } from '../shared/show.js';
import type { Cursor, Look, ShowItem, ShowState, Slide } from '../shared/show.js';
import { connect, element } from './connection.js';
import type { PairLink } from './connection.js';
import { composition } from './composition.js';
import { openProjection, screenControls } from './screens.js';

const editor = element<HTMLDialogElement>('editor');
const form = element<HTMLFormElement>('editor-form');
const pairDialog = element<HTMLDialogElement>('pair-dialog');
const search = element<HTMLInputElement>('search');
const selectAddress = element<HTMLSelectElement>('addresses');
const qr = element<HTMLImageElement>('qr');
const file = element<HTMLInputElement>('video-file');
const importFile = element<HTMLInputElement>('import-file');
const midiButton = element<HTMLButtonElement>('midi');
const clockButton = element<HTMLButtonElement>('clock');
const midiDevice = element<HTMLSelectElement>('midi-device');
const saveButton = element<HTMLButtonElement>('save');
const modes = [...document.querySelectorAll<HTMLButtonElement>('[data-mode]')];
const steps = [...document.querySelectorAll<HTMLButtonElement>('[data-step]')];
const buttons = ['add', 'pair', 'take', 'edit', 'clock', 'midi', 'backup', 'restore', 'screens'].map(element<HTMLButtonElement>);
const drawPreview = composition(element('preview'), 'Selecione um slide');
const drawLive = composition(element('live'), 'Aguardando apresentação');
const drawLook = composition(element('look-preview'), 'Prévia do visual');
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;

let state: ShowState = { library: [], screens: defaultScreens, revision: 0, live: null, display: 'black', transport: null, item: null, next: null };
let selection: Cursor | null = null;
let editorRevision = 0;
let editorId = '';
let pendingSelection: Cursor | null = null;
let saving = false;
let online = false;
let links: PairLink[] = [];
let stageRequests: ((url?: string) => void)[] = [];
let noticeTimeout: number;
let rundownKey = '';
let slidesKey = '';
let midiAccess: MIDIAccess | undefined;
let midiInput: MIDIInput | undefined;
let ticks = 0;

const send = connect('operator', message => {
  if (message.saved) {
    saving = false;
    if (pendingSelection) selection = pendingSelection;
    pendingSelection = null;
    if (editor.open) editor.close();
    notice('Roteiro salvo.');
  }
  if (message.error) {
    saving = false;
    pendingSelection = null;
    saveButton.disabled = false;
    if (element<HTMLDialogElement>('screens-dialog').open) screens.error(message.error);
    else if (editor.open) element('editor-error').textContent = message.error;
    else notice(message.error);
  }
  if (message.state) {
    state = message.state;
    render();
  }
  if (message.screensSaved) screens.saved();
  if (message.links) {
    links = message.links;
    selectAddress.replaceChildren(...links.map(({ address }, index) => new Option(address, String(index))));
    element('pair-status').textContent = message.enabled && !links.length ? 'Nenhum endereço Wi-Fi ou Ethernet disponível.' : '';
    element<HTMLButtonElement>('unpair').disabled = !message.enabled;
    updatePair();
    for (const resolve of stageRequests.splice(0)) resolve((links[Number(selectAddress.value)] ?? links[0])?.stage);
  }
}, connected => {
  online = connected;
  const status = element('connection');
  status.textContent = connected ? 'Local e conectado' : 'Conexão interrompida';
  status.classList.toggle('online', connected);
  if (!connected && saving) {
    saving = false;
    pendingSelection = null;
    if (editor.open) element('editor-error').textContent = 'Conexão interrompida. Confira o roteiro ao reconectar.';
  }
  if (!connected && element<HTMLDialogElement>('screens-dialog').open) screens.error('Conexão interrompida.');
  render();
});

const screens = screenControls(() => state.screens, send, () => {
  const current = links[Number(selectAddress.value)] ?? links[0];
  if (current) return Promise.resolve(current.stage);
  if (!send('pair')) return Promise.resolve(undefined);
  return new Promise(resolve => {
    stageRequests.push(resolve);
    setTimeout(() => resolve(undefined), 3000);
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

function render(): void {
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
    const items = state.library.filter(item => `${item.title} ${item.reference} ${kinds[item.kind]}`.toLocaleLowerCase().includes(filter));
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
      marker.textContent = { letra: '♪', passagem: '§', aviso: '∙' }[item.kind];
      marker.setAttribute('aria-hidden', 'true');
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = item.title;
      const subtitle = document.createElement('small');
      subtitle.textContent = kinds[item.kind];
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

  const slideSignature = JSON.stringify([state.revision, selection, state.live, item?.slides]);
  if (slidesKey !== slideSignature) {
    slidesKey = slideSignature;
    const container = element('slides');
    const focused = (document.activeElement as HTMLElement)?.dataset.index;
    container.replaceChildren(...(item?.slides ?? []).map((slide, index) => {
      const button = document.createElement('button');
      button.className = 'slide-card';
      button.dataset.index = String(index);
      button.setAttribute('aria-pressed', String(selection?.index === index));
      button.classList.toggle('is-live', state.live?.id === item?.id && state.live?.index === index);
      const label = document.createElement('span');
      label.className = 'slide-label';
      label.textContent = `${slide.label || `Slide ${index + 1}`}${slide.beat === null ? '' : ` · Batida ${slide.beat}`}`;
      const copy = document.createElement('span');
      copy.className = 'slide-copy';
      copy.textContent = slide.text;
      button.append(label, copy);
      button.onclick = () => selectItem(item!.id, index);
      button.ondblclick = () => send('cue', { cursor: { id: item!.id, index } });
      return button;
    }));
    if (focused !== undefined) container.querySelector<HTMLButtonElement>(`[data-index="${focused}"]`)?.focus({ preventScroll: true });
  }
  element('item-kind').textContent = item ? kinds[item.kind] : 'Slides';
  element('item-title').textContent = item?.title ?? 'Escolha um item';
  element('slide-count').textContent = item ? `${item.slides.length} ${item.slides.length === 1 ? 'slide' : 'slides'}` : '';
  element('preview-name').textContent = item?.title ?? '';
  element('live-name').textContent = state.item?.title ?? '';
  drawPreview(item ?? null, selection, 'text');
  drawLive(state.item, state.live, state.display);

  for (const button of [...buttons, ...modes, ...steps]) button.disabled = !online;
  element<HTMLButtonElement>('take').disabled ||= !selection;
  element<HTMLButtonElement>('edit').disabled ||= !selection;
  clockButton.disabled ||= !state.item;
  if (state.transport?.source === 'clock') clockButton.textContent = 'Parar BPM';
  else clockButton.textContent = 'Iniciar BPM';
  element('transport-state').textContent = state.transport ? (state.transport.source === 'clock' ? `Relógio · ${state.item?.bpm} BPM` : `MIDI · Batida ${state.transport.beat}`) : 'Manual';
  for (const mode of modes) mode.setAttribute('aria-pressed', String(mode.dataset.mode === state.display));
  saveButton.disabled = saving || !online;
}

function options(name: string, labels: Record<string, string>): void {
  const select = form.elements.namedItem(name) as HTMLSelectElement;
  select.replaceChildren(...Object.entries(labels).map(([value, label]) => new Option(label, value)));
}

function draft(): ShowItem {
  const rawBeats = field('beats').value.split(',');
  const slides: Slide[] = field('text').value.trim().split(/\n[\t ]*\n+/).filter(Boolean).map((block, index) => {
    const labeled = /^\[([^\]\n]+)\][\t ]*\n/.exec(block);
    return { label: labeled?.[1].trim() ?? '', text: block.slice(labeled?.[0].length ?? 0).trim(), beat: rawBeats[index]?.trim() ? Number(rawBeats[index]) : null };
  });
  const look: Look = {
    background: field('background').value as Look['background'], effect: field('effect').value as Look['effect'],
    color: field('color').value, shade: Number(field('shade').value), speed: Number(field('speed').value),
    size: Number(field('size').value), duration: Number(field('duration').value), video: field('video').value,
  };
  return { id: editorId, title: field('title').value.trim(), kind: field('kind').value as ShowItem['kind'], reference: field('reference').value.trim(), bpm: Number(field('bpm').value), slides, look };
}

function updateLook() {
  const item = draft();
  if (!item.slides.length) item.slides = [{ label: '', text: 'Sua projeção', beat: null }];
  element('video-fields').hidden = item.look.background !== 'video';
  const suffixes = { 'look-speed': '×', 'look-shade': '%', 'look-size': '%', 'look-duration': ' ms' };
  for (const output of form.querySelectorAll('output')) {
    const id = output.htmlFor.value as keyof typeof suffixes;
    output.value = element<HTMLInputElement>(id).value + suffixes[id];
  }
  drawLook(item, { id: item.id, index: 0 }, 'text');
}

function mediaHeaders(): HeadersInit {
  return { 'x-auth-pin': new URLSearchParams(location.search).get('pin') ?? '1234' };
}

async function loadVideos(selected: string) {
  options('video', { '': 'Escolher vídeo', ...(selected ? { [selected]: selected.split('/').pop()! } : {}) });
  field('video').value = selected;
  try {
    const response = await fetch('/api/midias', { headers: mediaHeaders() });
    if (!response.ok) throw new Error();
    const media: { nome: string; url: string }[] = await response.json();
    if (!editor.open) return;
    const value = field('video').value;
    const videos = media.filter(entry => /\.(mp4|webm)$/i.test(entry.nome));
    options('video', { '': 'Escolher vídeo', ...(value ? { [value]: value.split('/').pop()! } : {}), ...Object.fromEntries(videos.map(entry => [entry.url, entry.nome])) });
    field('video').value = value;
    updateLook();
  } catch {
    element('upload-status').textContent = 'Não foi possível carregar a biblioteca de vídeos.';
  }
}

function openEditor(item?: ShowItem): void {
  editorId = item?.id ?? crypto.randomUUID();
  editorRevision = state.revision;
  form.reset();
  element('editor-title').textContent = item ? 'Editar item' : 'Novo item';
  element('editor-error').textContent = '';
  element('upload-status').textContent = '';
  const index = state.library.findIndex(entry => entry.id === editorId);
  element('remove').hidden = !item;
  element<HTMLButtonElement>('move-up').hidden = index <= 0;
  element<HTMLButtonElement>('move-down').hidden = index < 0 || index >= state.library.length - 1;
  field('title').value = item?.title ?? '';
  field('kind').value = item?.kind ?? 'letra';
  field('reference').value = item?.reference ?? '';
  field('bpm').value = String(item?.bpm ?? 84);
  field('text').value = item?.slides.map(slide => (slide.label ? `[${slide.label}]\n` : '') + slide.text).join('\n\n') ?? '';
  field('beats').value = item?.slides.map(slide => slide.beat ?? '').join(', ') ?? '';
  const look = item?.look ?? defaultLook;
  for (const [name, value] of Object.entries(look)) if (name !== 'video') field(name).value = String(value);
  editor.showModal();
  void loadVideos(look.video);
  updateLook();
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

options('background', backgrounds);
options('effect', effects);
options('kind', kinds);
search.oninput = render;
element('add').onclick = () => openEditor();
element('edit').onclick = () => openEditor(state.library.find(item => item.id === selection?.id));
element('take').onclick = () => send('cue', { cursor: selection });
element('screen').onclick = () => openProjection(state.screens.projection);
for (const button of modes) button.onclick = () => send('display', { mode: button.dataset.mode });
for (const button of steps) button.onclick = () => send('step', { step: Number(button.dataset.step) });
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
  button.onclick = () => element<HTMLDialogElement>(button.dataset.close!).close();
}
clockButton.onclick = () => send('transport', { source: state.transport?.source === 'clock' ? null : 'clock' });
form.oninput = updateLook;
form.onsubmit = event => {
  event.preventDefault();
  const item = draft();
  const index = state.library.findIndex(entry => entry.id === item.id);
  const next = [...state.library];
  if (index === -1) next.push(item);
  else next[index] = item;
  persist(next, editorRevision, { id: item.id, index: selection?.id === item.id ? selection.index : 0 });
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
element('remove').onclick = async () => {
  if (await confirm('Excluir item?', 'O item e seus slides serão removidos do roteiro.')) {
    persist(state.library.filter(item => item.id !== editorId), editorRevision);
  }
};
editor.addEventListener('close', () => drawLook(null, null, 'black'));

file.onchange = async () => {
  const media = file.files?.[0];
  const status = element('upload-status');
  if (!media) return;
  if (!/\.(mp4|webm)$/i.test(media.name)) { status.textContent = 'Escolha um vídeo MP4 ou WebM.'; return; }
  status.textContent = 'Enviando vídeo…';
  file.disabled = true;
  try {
    const body = new FormData();
    body.append('file', media);
    const response = await fetch('/api/upload', { method: 'POST', body, headers: mediaHeaders() });
    const result = await response.json();
    if (!response.ok || !result.tipo?.startsWith('video/')) throw new Error(result.error ?? 'O arquivo não é um vídeo compatível.');
    if (editor.open) await loadVideos(result.url);
    status.textContent = 'Vídeo disponível na biblioteca.';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Falha ao enviar o vídeo.';
  } finally { file.disabled = false; file.value = ''; }
};

element('backup').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, library: state.library }, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Compositor-Pro-roteiro.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
element('restore').onclick = () => importFile.click();
importFile.onchange = async () => {
  const project = importFile.files?.[0];
  importFile.value = '';
  if (!project) return;
  const revision = state.revision;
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
  for (const id of ['copy-remote', 'copy-stage']) element<HTMLButtonElement>(id).disabled = !link;
}
element('pair').onclick = () => {
  element('pair-status').textContent = 'Preparando pareamento…';
  pairDialog.showModal();
  send('pair');
};
selectAddress.onchange = updatePair;
element('unpair').onclick = () => { send('pair', { enable: false }); pairDialog.close(); };
async function copy(key: 'remote' | 'stage') {
  const link = links[Number(selectAddress.value)]?.[key];
  if (!link) return;
  try { await navigator.clipboard.writeText(link); element('pair-status').textContent = 'Link copiado.'; }
  catch { element('pair-status').textContent = link; }
}
element('copy-remote').onclick = () => void copy('remote');
element('copy-stage').onclick = () => void copy('stage');

function receiveMidi(event: MIDIMessageEvent) {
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
  if (event.defaultPrevented || event.repeat || event.altKey || event.metaKey || event.ctrlKey || document.querySelector('dialog[open]')) return;
  if ((event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    event.preventDefault();
    send('step', { step: event.key === 'ArrowRight' ? 1 : -1 });
  } else if (event.key === 'Enter' && !(event.target as HTMLElement)?.closest('button,a')) send('cue', { cursor: selection });
});
render();
