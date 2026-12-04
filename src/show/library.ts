import './library.css';

export type LibraryEntry = { kind: 'scene' | 'video'; id: string; title: string; detail?: string; url?: string };
export type LibraryAdd = (entry: { kind: 'scene' | 'video'; id: string }) => boolean;

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

export function setupLibrary(add: LibraryAdd) {
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="library-dialog" class="library-dialog" aria-labelledby="library-title">
      <header class="dialog-head"><h2 id="library-title">Biblioteca</h2><button id="library-close" type="button" class="icon-button" aria-label="Fechar biblioteca">×</button></header>
      <section class="library-controls" aria-label="Buscar e filtrar biblioteca">
        <label class="sr-only" for="library-search">Buscar por nome ou detalhe</label><input id="library-search" type="search" placeholder="Buscar por nome ou detalhe…" autocomplete="off">
        <div class="segments library-filters" role="group" aria-label="Filtrar biblioteca"><button type="button" data-library-filter="all" aria-pressed="true">Tudo</button><button type="button" data-library-filter="scene" aria-pressed="false">Cenas</button><button type="button" data-library-filter="video" aria-pressed="false">Vídeos</button></div>
      </section>
      <div class="library-content">
        <section class="library-results" aria-label="Itens da biblioteca"><p id="library-status" class="library-status" role="status">Carregando a biblioteca…</p><div id="library-list"></div></section>
        <section class="library-preview-wrap" aria-label="Prévia do item selecionado"><div class="toolbox-preview-title">Prévia local</div><div id="library-preview" class="library-preview" aria-live="polite"><span>Selecione um item para ver a prévia.</span></div><p id="library-preview-label" class="library-preview-label"></p></section>
      </div>
      <p id="library-add-status" class="library-add-status" role="status" aria-live="polite"></p>
      <footer class="dialog-actions"><span id="library-anchor" class="library-anchor"></span><div class="spacer"></div><button id="library-retry" type="button" hidden>Tentar novamente</button><button id="library-add" type="button" class="primary" disabled>Adicionar ao roteiro</button></footer>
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
  let entries: LibraryEntry[] = [];
  let selected: LibraryEntry | null = null;
  let filter: 'all' | 'scene' | 'video' = 'all';
  let online = false;
  let loading = false;
  let waiting = false;
  let mediaValid = false;
  let requestId = 0;

  function filtered(): LibraryEntry[] {
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    return entries.filter(entry => (filter === 'all' || entry.kind === filter) && terms.every(term => normalize(`${entry.title} ${entry.detail ?? ''}`).includes(term)));
  }
  function refreshActions() {
    addButton.disabled = !online || !selected || !mediaValid || waiting || loading;
  }
  function clearPreview() {
    requestId += 1;
    selected = null;
    mediaValid = false;
    previewLabel.textContent = '';
    showEmptyPreview('Selecione um item para ver a prévia.');
  }
  function refresh() {
    const matches = filtered();
    if (selected && !matches.includes(selected)) clearPreview();
    list.replaceChildren(...matches.map(entry => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'library-entry';
      button.setAttribute('aria-pressed', String(selected === entry));
      const title = document.createElement('strong'); title.textContent = entry.title;
      const meta = document.createElement('small'); meta.textContent = `${entry.kind === 'scene' ? 'Cena' : 'Vídeo'}${entry.detail ? ` · ${entry.detail}` : ''}`;
      button.append(title, meta);
      button.onclick = () => {
        selected = entry;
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
    mediaValid = false; addButton.disabled = true;
    preview.replaceChildren(); previewLabel.textContent = entry.title;
    if (entry.kind === 'scene') {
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
  function localMediaUrl(entry: LibraryEntry): string | null {
    return /^[\w.-]{1,220}\.(?:mp4|webm)$/i.test(entry.id) ? `/uploads/${entry.id}` : null;
  }
  async function load() {
    if (loading) return;
    loading = true; entries = []; clearPreview(); retry.hidden = true; status.textContent = 'Carregando a biblioteca…'; refresh();
    try {
      const response = await fetch('/api/biblioteca', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      const result = await response.json() as { entries?: LibraryEntry[] };
      if (!Array.isArray(result.entries)) throw new Error();
      entries = result.entries.filter(entry => (entry.kind === 'scene' || entry.kind === 'video') && typeof entry.id === 'string' && typeof entry.title === 'string');
      selected = null; mediaValid = false;
      status.textContent = entries.length ? '' : 'A biblioteca local está vazia.';
    } catch { entries = []; selected = null; status.textContent = 'Não foi possível carregar a biblioteca local.'; retry.hidden = false; }
    finally { loading = false; refresh(); }
  }

  document.getElementById('library-close')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', clearPreview);
  retry.onclick = () => void load();
  search.oninput = refresh;
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-library-filter]')) button.onclick = () => {
    filter = button.dataset.libraryFilter as typeof filter;
    for (const tab of dialog.querySelectorAll<HTMLButtonElement>('[data-library-filter]')) tab.setAttribute('aria-pressed', String(tab === button));
    refresh();
  };
  addButton.onclick = () => {
    if (!selected || !mediaValid || !online || waiting) return;
    if (!add({ kind: selected.kind, id: selected.id })) { addStatus.textContent = 'Conexão indisponível. Reconecte e tente adicionar novamente.'; return; }
    waiting = true; addStatus.textContent = `Adicionando “${selected.title}” ao roteiro…`;
    addButton.disabled = true;
  };
  const api = {
    open() {
      if (dialog.open) return;
      addStatus.textContent = ''; dialog.showModal(); search.focus(); void load();
    },
    update(isOnline: boolean, title: string | null) {
      online = isOnline;
      anchor.textContent = title ? `Será inserido após “${title}”.` : 'Será inserido no fim do roteiro.';
      if (waiting && !online) { waiting = false; addStatus.textContent = 'Conexão interrompida antes da confirmação. Confira o roteiro ao reconectar.'; }
      refreshActions();
    },
    saved() {
      if (!waiting) return false;
      waiting = false;
      if (dialog.open) dialog.close();
      return true;
    },
    error(message: string) {
      if (!waiting) return false;
      waiting = false; addStatus.textContent = message; retry.hidden = false; refreshActions(); return true;
    },
  };
  return api;
}
