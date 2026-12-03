import type { Cursor, ShowItem } from '../shared/show.js';
import { element } from './connection.js';

export function setupScenes(
  preview: (id: string | null) => void,
  save: () => void,
  stash: () => void,
  refresh: () => void,
) {
  const dialog = element<HTMLDialogElement>('scenes-dialog');
  const select = element<HTMLSelectElement>('scene-select');
  const use = element<HTMLButtonElement>('scene-use');
  const edit = element<HTMLButtonElement>('scene-edit');
  const create = element<HTMLButtonElement>('scene-new');
  const saveLink = element<HTMLButtonElement>('scene-save');
  const editPreview = element<HTMLButtonElement>('preview-scene-edit');
  const status = element('scenes-status');
  let item: ShowItem | null = null;
  let cursor: Cursor | null = null;
  let online = false;
  let catalog: { id: string; nome: string }[] = [];
  let loaded = false;
  let loading = false;

  function updateActions() {
    const exists = catalog.some(scene => scene.id === select.value);
    use.disabled = !online || !loaded || (select.value !== '' && !exists);
    edit.disabled = !online || !exists;
    create.disabled = !online || !loaded;
  }

  async function load() {
    if (loading) return;
    loading = true;
    loaded = false;
    updateActions();
    status.textContent = 'Carregando as cenas…';
    try {
      const response = await fetch('/api/compositor/scenes', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      catalog = (await response.json()).data;
      loaded = true;
      status.textContent = catalog.length ? '' : 'Você ainda não tem cenas. Use Criar cena para começar.';
    } catch {
      status.textContent = 'Não foi possível carregar as cenas. Feche e abra novamente para tentar.';
    }
    loading = false;
    if (dialog.open) fill();
    refresh();
  }

  function fill() {
    const id = item?.look.background === 'cena' ? item.look.sceneId ?? ':legacy:' : '';
    select.replaceChildren(new Option('Sem cena', ''), ...catalog.map(scene => new Option(scene.nome, scene.id)));
    if (id && !catalog.some(scene => scene.id === id)) {
      select.add(new Option(id === ':legacy:' ? 'Cena ativa do editor' : 'Cena indisponível', id));
    }
    select.value = id;
    updateActions();
  }

  function go(id: string) {
    if (!cursor || !online) return;
    stash();
    const params = new URLSearchParams({ item: cursor.id, slide: String(cursor.index), cena: id });
    location.assign(`/painel?${params}`);
  }

  const open = () => {
    if (!item || !online) return;
    element('scenes-item').textContent = item.title;
    fill();
    dialog.showModal();
    select.focus();
    void load();
  };
  select.onchange = updateActions;
  use.onclick = () => { preview(select.value || null); dialog.close(); };
  edit.onclick = () => go(select.value);
  create.onclick = () => go('new');
  saveLink.onclick = save;
  editPreview.onclick = () => { if (item?.look.sceneId) go(item.look.sceneId); };
  element('scenes').onclick = open;

  return {
    open,
    load,
    update(current: ShowItem | null, selection: Cursor | null, connected: boolean, unsaved: boolean) {
      item = current;
      cursor = selection;
      online = connected;
      const button = element<HTMLButtonElement>('scenes');
      button.disabled = !item || !online;
      const banner = element('preview-scene');
      const name = element('preview-scene-name');
      const id = item?.look.sceneId;
      const hasScene = item?.look.background === 'cena';
      const scene = hasScene ? catalog.find(entry => entry.id === id) : undefined;
      if (hasScene) {
        name.textContent = id ? `Cena: ${scene?.nome ?? (loading ? 'carregando…' : 'indisponível')}` : 'Cena ativa do editor';
      } else {
        name.textContent = item?.kind === 'cena' ? 'Escolha uma cena para este item.' : 'Sem cena';
      }
      banner.hidden = !hasScene && item?.kind !== 'cena' && !unsaved;
      saveLink.hidden = !unsaved;
      saveLink.disabled = !online;
      editPreview.hidden = !scene;
      editPreview.disabled = !online;
      if (dialog.open) updateActions();
    },
  };
}
