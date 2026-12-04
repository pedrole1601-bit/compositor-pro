import './library.css';
import { kinds } from '../shared/show.js';
import type { ShowItem } from '../shared/show.js';
import { blockFormMarkup, setupBlockForm } from './library-block-form.js';
import { uploadVideo } from './media-upload.js';
import { composition } from './composition.js';

type BlockItem = { title: string; kind: ShowItem['kind']; slideCount: number };
type EntrySummary = { id: string; title: string; detail?: string };
type BlockEntry = EntrySummary & { kind: 'block'; items: BlockItem[]; preset?: boolean; format?: 'pdf' };
type LibraryEntry = BlockEntry | (EntrySummary & { kind: 'scene' | 'video' });
type Command = 'library-add' | 'library-block-save' | 'library-block-delete';
type LibraryContext = { items: ShowItem[]; anchor: ShowItem | null; revision: number };

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

export function setupLibrary(send: (command: Command, data: object) => boolean, confirmRemoval: (title: string) => Promise<boolean>) {
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="library-dialog" class="library-dialog" aria-labelledby="library-title">
      <header class="dialog-head"><h2 id="library-title">Biblioteca</h2><button id="library-close" type="button" class="icon-button" aria-label="Fechar biblioteca">×</button></header>
      <div id="library-browse">
      <section class="library-controls" aria-label="Buscar e filtrar biblioteca">
        <label class="sr-only" for="library-search">Buscar por nome ou detalhe</label><input id="library-search" type="search" placeholder="Buscar por nome ou detalhe…" autocomplete="off">
        <div class="segments library-filters" role="group" aria-label="Filtrar biblioteca"><button type="button" data-library-filter="all" aria-pressed="true">Tudo</button><button type="button" data-library-filter="block" aria-pressed="false">Blocos</button><button type="button" data-library-filter="scene" aria-pressed="false">Cenas</button><button type="button" data-library-filter="video" aria-pressed="false">Vídeos</button></div>
        <div class="library-tools">
          <button id="library-new-block" type="button">Salvar bloco do roteiro</button>
          <button id="library-upload" type="button">Importar vídeo</button>
          <button id="library-import-pdf" type="button">Importar PDF</button>
          <button id="library-import-powerpoint" type="button" title="Importa os slides estáticos usando o LibreOffice local">Importar PowerPoint</button>
          <input id="library-upload-file" type="file" accept="video/mp4,video/webm,.mp4,.webm" hidden>
          <input id="library-pdf-file" type="file" accept="application/pdf,.pdf" hidden>
          <input id="library-powerpoint-file" type="file" accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation" hidden>
        </div>
      </section>
      <div class="library-content">
        <section class="library-results" aria-label="Itens da biblioteca"><p id="library-status" class="library-status" role="status">Carregando a biblioteca…</p><div id="library-list"></div></section>
        <section class="library-preview-wrap" aria-label="Prévia do item selecionado">
          <div class="toolbox-preview-title">Prévia local</div>
          <div id="library-block-visual" class="library-block-visual" hidden>
            <div id="library-block-composition" class="composition" role="img" aria-label="Visual do slide"></div>
            <span id="library-block-preview-status" role="status" hidden></span>
          </div>
          <div id="library-preview-navigation" class="library-preview-navigation" hidden>
            <button id="library-preview-back" type="button" aria-label="Ver slide anterior">←</button>
            <span id="library-preview-position" role="status"></span>
            <button id="library-preview-forward" type="button" aria-label="Ver próximo slide">→</button>
          </div>
          <div id="library-preview" class="library-preview" aria-live="polite"><span>Selecione um item para ver a prévia.</span></div>
          <p id="library-preview-label" class="library-preview-label"></p>
        </section>
      </div>
      <footer class="dialog-actions"><span id="library-anchor" class="library-anchor"></span><div class="spacer"></div><button id="library-retry" type="button" hidden>Tentar novamente</button><button id="library-delete" type="button" class="danger" hidden>Remover bloco</button><button id="library-add" type="button" class="primary" disabled>Adicionar ao roteiro</button></footer>
      </div>
      ${blockFormMarkup}
      <div class="library-feedback">
        <p id="library-add-status" class="library-add-status" role="status" aria-live="polite"></p>
        <button id="library-cancel-pdf" type="button" hidden>Cancelar importação</button>
      </div>
    </dialog>`);

  const dialog = document.getElementById('library-dialog') as HTMLDialogElement;
  const search = document.getElementById('library-search') as HTMLInputElement;
  const list = document.getElementById('library-list')!;
  const status = document.getElementById('library-status')!;
  const preview = document.getElementById('library-preview')!;
  const previewLabel = document.getElementById('library-preview-label')!;
  const addButton = document.getElementById('library-add') as HTMLButtonElement;
  const retry = document.getElementById('library-retry') as HTMLButtonElement;
  const addStatus = document.getElementById('library-add-status')!;
  const anchor = document.getElementById('library-anchor')!;
  const browse = document.getElementById('library-browse')!;
  const newBlock = document.querySelector<HTMLButtonElement>('#library-new-block')!;
  const deleteBlock = document.querySelector<HTMLButtonElement>('#library-delete')!;
  const upload = document.querySelector<HTMLButtonElement>('#library-upload')!;
  const file = document.querySelector<HTMLInputElement>('#library-upload-file')!;
  const pdfButton = document.querySelector<HTMLButtonElement>('#library-import-pdf')!;
  const pdfFile = document.querySelector<HTMLInputElement>('#library-pdf-file')!;
  const powerpointButton = document.querySelector<HTMLButtonElement>('#library-import-powerpoint')!;
  const powerpointFile = document.querySelector<HTMLInputElement>('#library-powerpoint-file')!;
  const cancelPdf = document.querySelector<HTMLButtonElement>('#library-cancel-pdf')!;
  const blockVisual = document.getElementById('library-block-visual')!;
  const blockComposition = document.getElementById('library-block-composition')!;
  const blockPreviewStatus = document.getElementById('library-block-preview-status')!;
  const drawBlockSlide = composition(blockComposition);
  const navigation = document.getElementById('library-preview-navigation')!;
  const previewPosition = document.getElementById('library-preview-position')!;
  const previewBack = document.querySelector<HTMLButtonElement>('#library-preview-back')!;
  const previewForward = document.querySelector<HTMLButtonElement>('#library-preview-forward')!;
  const filters = [...dialog.querySelectorAll<HTMLButtonElement>('[data-library-filter]')];
  let context: LibraryContext = { items: [], anchor: null, revision: 0 };
  let entries: LibraryEntry[] = [];
  let selected: LibraryEntry | null = null;
  let filter: 'all' | LibraryEntry['kind'] = 'all';
  let online = false;
  let loading = false;
  let pending: Command | null = null;
  let uploading = false;
  let pdfImport: AbortController | null = null;
  let pdfSaving = false;
  let mediaValid = false;
  let requestId = 0;
  let blockRequestId = 0;
  let blockPosition: { entry: BlockEntry; itemIndex: number; slideIndex: number } | null = null;
  const unavailableSlides = new Set<string>();
  const blockForm = setupBlockForm((title, ids, revision) =>
    run('library-block-save', { title, ids, revision }, 'Salvando bloco…'), () => {
    browseBlockForm(false);
    setStatus('');
    newBlock.focus();
  });

  function setStatus(message: string, error = false) {
    addStatus.textContent = message;
    addStatus.toggleAttribute('data-error', error);
  }

  function browseBlockForm(editing: boolean) {
    browse.hidden = editing;
    if (editing) {
      clearPreview();
      blockForm.open(context.items, context.anchor?.id ?? null, context.revision);
    } else {
      blockForm.close();
      refresh();
    }
    refreshActions();
  }

  function run(command: Command, data: object, message: string) {
    if (!online || pending) return;
    if (!send(command, data)) {
      setStatus('Conexão indisponível. Reconecte e tente novamente.', true);
      return;
    }
    pending = command;
    setStatus(message);
    refreshActions();
  }

  function filtered(): LibraryEntry[] {
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    return entries.filter(entry => {
      if (filter !== 'all' && entry.kind !== filter) return false;
      const itemTitles = entry.kind === 'block' ? entry.items.map(item => item.title).join(' ') : '';
      const haystack = normalize(`${entry.title} ${entry.detail ?? ''} ${itemTitles}`);
      return terms.every(term => haystack.includes(term));
    });
  }
  function refreshActions() {
    addButton.disabled = !online || !selected || !mediaValid || unavailableSlides.size > 0 || !!pending || loading;
    addButton.textContent = selected?.kind === 'block' ? `Adicionar ${selected.items.length} ${selected.items.length === 1 ? 'item' : 'itens'}` : 'Adicionar ao roteiro';
    newBlock.disabled = !online || !context.items.length || !!pending || uploading || loading;
    deleteBlock.hidden = selected?.kind !== 'block' || !!selected.preset;
    deleteBlock.disabled = !online || !!pending;
    upload.disabled = !online || uploading || !!pending || loading;
    pdfButton.disabled = upload.disabled;
    powerpointButton.disabled = upload.disabled;
    cancelPdf.hidden = !pdfImport || pdfSaving;
    blockForm.enable(online && !pending && blockForm.revision === context.revision);
  }
  function clearPreview() {
    requestId += 1;
    clearBlockPreview();
    selected = null;
    mediaValid = false;
    previewLabel.textContent = '';
    preview.hidden = false;
    showEmptyPreview('Selecione um item para ver a prévia.');
  }
  function clearBlockPreview() {
    blockRequestId += 1;
    blockPosition = null;
    unavailableSlides.clear();
    navigation.hidden = true;
    if (blockVisual.hidden) return;
    drawBlockSlide(null, null, 'black');
    blockVisual.hidden = true;
  }
  function refresh() {
    const matches = filtered();
    if (selected && !matches.includes(selected)) clearPreview();
    list.replaceChildren(...matches.map(entry => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'library-entry';
      button.setAttribute('aria-pressed', String(selected === entry));
      const title = document.createElement('strong'); title.textContent = entry.title;
      const meta = document.createElement('small');
      const kind = entry.kind === 'block' ? (entry.format === 'pdf' ? 'Apresentação' : entry.preset ? 'Modelo pronto' : 'Bloco salvo') : entry.kind === 'scene' ? 'Cena' : 'Vídeo';
      meta.textContent = entry.detail ? `${kind} · ${entry.detail}` : kind;
      button.append(title, meta);
      button.onclick = () => {
        selected = entry;
        if (!pending && !uploading) setStatus('');
        for (const row of list.querySelectorAll('button')) row.setAttribute('aria-pressed', String(row === button));
        void previewEntry(entry);
      };
      return button;
    }));
    if (!loading && entries.length && !matches.length) status.textContent = 'Nenhum item corresponde à busca. Tente outros termos ou filtros.';
    else if (!loading && entries.length) status.textContent = `${matches.length} ${matches.length === 1 ? 'item encontrado' : 'itens encontrados'}.`;
    refreshActions();
  }
  function showEmptyPreview(message: string) { preview.replaceChildren(); const span = document.createElement('span'); span.textContent = message; preview.append(span); }
  async function previewEntry(entry: LibraryEntry) {
    const current = ++requestId;
    clearBlockPreview();
    mediaValid = false; addButton.disabled = true;
    preview.replaceChildren(); previewLabel.textContent = entry.title;
    preview.hidden = entry.kind === 'block' && entry.format === 'pdf';
    if (entry.kind === 'block') {
      const sequence = document.createElement('ol');
      sequence.className = 'library-block-sequence';
      entry.items.forEach((item, index) => {
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(index === 0));
        const title = document.createElement('strong');
        title.textContent = item.title;
        const detail = document.createElement('small');
        detail.textContent = `${kinds[item.kind]} · ${item.slideCount} ${item.slideCount === 1 ? 'slide' : 'slides'}`;
        button.append(title, detail);
        button.onclick = () => {
          for (const step of sequence.querySelectorAll('button')) step.setAttribute('aria-pressed', String(step === button));
          void previewBlockSlide(entry, index, 0);
        };
        row.append(button);
        sequence.append(row);
      });
      preview.append(sequence);
      mediaValid = entry.items.length > 0;
      previewLabel.textContent = entry.format === 'pdf' ? entry.title : `${entry.title} · Ordem de inserção`;
      if (entry.items[0]) void previewBlockSlide(entry, 0, 0);
    } else if (entry.kind === 'scene') {
      showEmptyPreview('Conferindo a cena local…');
      try {
        const sceneSource = `/api/compositor/scene-preview/${encodeURIComponent(entry.id)}`;
        const response = await fetch(sceneSource, { cache: 'no-store' });
        if (!response.ok) throw new Error();
        if (current !== requestId) return;
        preview.replaceChildren();
        const iframe = document.createElement('iframe');
        iframe.src = `/?${new URLSearchParams({ 'render-scene': sceneSource, silent: '1' })}`;
        iframe.title = `Prévia da cena ${entry.title}`;
        preview.append(iframe); mediaValid = true;
      } catch {
        if (current !== requestId) return;
        showEmptyPreview('Cena indisponível na biblioteca local.'); previewLabel.textContent = `${entry.title} · prévia indisponível`;
      }
    } else {
      const url = localMediaUrl(entry);
      if (!url) { showEmptyPreview('Vídeo indisponível.'); previewLabel.textContent = entry.title; return; }
      const video = document.createElement('video'); video.src = url; video.controls = true; video.muted = true; video.playsInline = true; video.preload = 'metadata';
      const loading = document.createElement('span'); loading.className = 'library-preview-loading'; loading.textContent = 'Carregando prévia do vídeo…';
      video.onloadedmetadata = () => { if (current !== requestId) return; mediaValid = true; loading.remove(); refreshActions(); };
      video.onerror = () => { if (current !== requestId) return; mediaValid = false; showEmptyPreview('Vídeo indisponível.'); refreshActions(); };
      preview.replaceChildren(video, loading);
    }
    refreshActions();
  }
  async function previewBlockSlide(entry: BlockEntry, itemIndex: number, slideIndex: number) {
    const item = entry.items[itemIndex];
    if (!item || slideIndex < 0 || slideIndex >= item.slideCount) return;
    const request = ++blockRequestId;
    blockPosition = { entry, itemIndex, slideIndex };
    navigation.hidden = item.slideCount === 1;
    const unit = entry.format === 'pdf' ? 'Página' : 'Slide';
    previewPosition.textContent = `${unit} ${slideIndex + 1} de ${item.slideCount}`;
    previewBack.disabled = slideIndex === 0;
    previewForward.disabled = slideIndex === item.slideCount - 1;
    blockVisual.hidden = false;
    drawBlockSlide(null, null, 'black');
    blockComposition.setAttribute('aria-label', `${unit} ${slideIndex + 1} de ${item.title}`);
    blockPreviewStatus.textContent = 'Carregando slide…';
    blockPreviewStatus.hidden = false;
    const slideKey = `${itemIndex}:${slideIndex}`;
    try {
      const response = await fetch(`/api/biblioteca/blocos/${encodeURIComponent(entry.id)}/${itemIndex}?slide=${slideIndex}`, { cache: 'no-store' });
      if (request !== blockRequestId) return;
      if (response.status === 409 || response.status === 404) {
        unavailableSlides.add(slideKey);
        retry.hidden = false;
        refreshActions();
      }
      if (!response.ok) throw new Error(response.status === 409 ? 'A mídia deste item está indisponível.' : 'Prévia indisponível.');
      const { item } = await response.json() as { item: ShowItem };
      if (request !== blockRequestId) return;
      drawBlockSlide(item, { id: item.id, index: 0 }, 'text', request, true, undefined, { silent: true });
      blockPreviewStatus.hidden = true;
      unavailableSlides.delete(slideKey);
      refreshActions();
    } catch (error) {
      if (request !== blockRequestId) return;
      blockPreviewStatus.textContent = error instanceof Error ? error.message : 'Prévia indisponível.';
    }
  }
  previewBack.onclick = () => { if (blockPosition) void previewBlockSlide(blockPosition.entry, blockPosition.itemIndex, blockPosition.slideIndex - 1); };
  previewForward.onclick = () => { if (blockPosition) void previewBlockSlide(blockPosition.entry, blockPosition.itemIndex, blockPosition.slideIndex + 1); };
  function localMediaUrl(entry: LibraryEntry): string | null {
    return /^[\w.-]{1,220}\.(?:mp4|webm)$/i.test(entry.id) ? `/uploads/${entry.id}` : null;
  }
  async function load(focus?: { kind: LibraryEntry['kind']; id: string }) {
    if (loading) return;
    loading = true; entries = []; clearPreview(); retry.hidden = true; status.textContent = 'Carregando a biblioteca…'; refresh();
    try {
      const response = await fetch('/api/biblioteca', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      const result = await response.json() as { entries?: LibraryEntry[]; error?: string };
      if (!Array.isArray(result.entries)) throw new Error();
      entries = result.entries.filter(entry => (entry.kind === 'scene' || entry.kind === 'video' || entry.kind === 'block' && Array.isArray(entry.items)) &&
        typeof entry.id === 'string' && typeof entry.title === 'string');
      selected = null; mediaValid = false;
      if (result.error) setStatus(result.error, true);
      status.textContent = entries.length ? '' : 'A biblioteca local está vazia.';
    } catch { entries = []; selected = null; status.textContent = 'Não foi possível carregar a biblioteca local.'; retry.hidden = false; }
    finally {
      loading = false;
      refresh();
      const match = focus && filtered().findIndex(entry => entry.kind === focus.kind && entry.id === focus.id);
      if (match !== undefined && match >= 0 && dialog.open && !browse.hidden) {
        const row = list.querySelectorAll('button').item(match);
        row.click();
        row.focus();
      }
    }
  }

  document.getElementById('library-close')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!pdfSaving) pdfImport?.abort();
    clearPreview();
    browseBlockForm(false);
  });
  retry.onclick = () => void load(selected ?? undefined);
  search.oninput = refresh;
  function selectFilter(value: typeof filter) {
    filter = value;
    for (const tab of filters) tab.setAttribute('aria-pressed', String(tab.dataset.libraryFilter === value));
    refresh();
  }
  for (const button of filters) button.onclick = () => selectFilter(button.dataset.libraryFilter as typeof filter);
  newBlock.onclick = () => { setStatus(''); browseBlockForm(true); };
  deleteBlock.onclick = async () => {
    const entry = selected;
    if (entry?.kind !== 'block' || entry.preset || pending || !await confirmRemoval(entry.title)) return;
    run('library-block-delete', { id: entry.id }, 'Removendo bloco…');
  };
  upload.onclick = () => file.click();
  pdfButton.onclick = () => pdfFile.click();
  powerpointButton.onclick = () => powerpointFile.click();
  cancelPdf.onclick = () => { if (!pdfSaving) pdfImport?.abort(); };
  file.onchange = async () => {
    const media = file.files?.[0];
    file.value = '';
    if (!media || uploading) return;
    uploading = true;
    refreshActions();
    setStatus('Importando vídeo para a Biblioteca…');
    try {
      const { url } = await uploadVideo(media);
      if (!dialog.open) return;
      search.value = '';
      selectFilter('video');
      await load({ kind: 'video', id: url.split('/').pop()! });
      setStatus('Vídeo importado. Confira a prévia e adicione ao roteiro quando quiser.');
    } catch (error) {
      if (dialog.open) setStatus(error instanceof Error ? error.message : 'Falha ao importar o vídeo.', true);
    } finally { uploading = false; refreshActions(); }
  };
  async function uploadPresentation(field: HTMLInputElement, powerpoint = false) {
    const input = field.files?.[0];
    field.value = '';
    if (!input || uploading) return;
    const controller = new AbortController();
    pdfImport = controller;
    uploading = true;
    refreshActions();
    const kind = powerpoint ? 'PowerPoint' : 'PDF';
    setStatus(powerpoint ? 'Convertendo os slides com o LibreOffice local…' : 'Abrindo o PDF local…');
    try {
      const { importPdf, powerpointAsPdf } = await import('./pdf-import.js');
      const document = powerpoint ? await powerpointAsPdf(input, controller.signal) : input;
      const { id, pages } = await importPdf(document, (message, saving = false) => {
        pdfSaving = saving;
        setStatus(message);
        refreshActions();
      }, controller.signal);
      if (!dialog.open) return;
      search.value = '';
      selectFilter('block');
      await load({ kind: 'block', id });
      setStatus(`${kind} importado. ${pages === 1 ? '1 página disponível' : `${pages} páginas disponíveis`} para inserir no roteiro.`);
    } catch (error) {
      if (!dialog.open) return;
      if (controller.signal.aborted) setStatus('Importação cancelada. Reabra a Biblioteca para conferir o catálogo.');
      else setStatus(error instanceof Error ? error.message : 'Não foi possível importar a apresentação.', true);
    } finally {
      pdfImport = null;
      pdfSaving = false;
      uploading = false;
      refreshActions();
    }
  }
  pdfFile.onchange = () => void uploadPresentation(pdfFile);
  powerpointFile.onchange = () => void uploadPresentation(powerpointFile, true);
  addButton.onclick = () => {
    if (addButton.disabled || !selected) return;
    run('library-add', { kind: selected.kind, id: selected.id, afterId: context.anchor?.id ?? null, revision: context.revision },
      `Adicionando “${selected.title}” ao roteiro…`);
  };
  const api = {
    open() {
      if (dialog.open) return;
      setStatus(''); dialog.showModal(); search.focus(); void load();
    },
    update(isOnline: boolean, next: LibraryContext) {
      online = isOnline;
      context = next;
      const title = context.anchor?.title;
      anchor.textContent = title ? `Será inserido após “${title}”.` : 'Será inserido no fim do roteiro.';
      if (pending && !online) { pending = null; setStatus('Conexão interrompida antes da confirmação. Confira a Biblioteca e o roteiro ao reconectar.', true); }
      else if (online && browse.hidden && blockForm.revision !== context.revision) {
        setStatus('O roteiro mudou em outra janela. Volte e abra o formulário com a versão atual.', true);
      }
      refreshActions();
    },
    saved(command: Command, id?: string) {
      if (pending !== command) return;
      pending = null;
      if (!dialog.open) return;
      if (command === 'library-add') { dialog.close(); return; }
      browseBlockForm(false);
      search.value = '';
      selectFilter('block');
      search.focus();
      void load(id ? { kind: 'block', id } : undefined).then(() => {
        if (dialog.open) setStatus(command === 'library-block-save' ? 'Bloco salvo na Biblioteca.' : 'Bloco removido da Biblioteca.');
      });
    },
    error(message: string) {
      if (!pending) return false;
      retry.hidden = pending === 'library-block-save';
      pending = null; setStatus(message, true); refreshActions(); return true;
    },
  };
  return api;
}
