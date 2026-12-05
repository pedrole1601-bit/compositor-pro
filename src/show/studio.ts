import { effects, generated, sources } from '../shared/show.js';
import type { Cursor, Generated, Look, ShowItem } from '../shared/show.js';
import type { BackgroundRecipe } from '../shared/background-presets.js';
import { element } from './connection.js';
import { uploadVideo } from './media-upload.js';

const ranges = { speed: '×', shade: '%', intensity: '%', size: '%', duration: ' ms', stagger: ' ms', vignette: '%', grain: '%', patternScale: '%', patternAngle: '°' } as const;
const defaults = { intensity: 68, stagger: 75, vignette: 62, grain: 25, patternScale: 100, patternAngle: 0 };
const sameLook = (first: Look, second: Look) => JSON.stringify(first) === JSON.stringify(second);

export function createStudio(
  send: (action: string, values?: object) => boolean,
  refresh: (replay?: boolean) => void,
  revision: () => number,
  openScenes: () => void,
) {
  const panel = element('studio');
  const styles = element('styles');
  const entries = element('effects');
  const source = element<HTMLSelectElement>('background-source');
  const video = element<HTMLSelectElement>('look-video');
  const upload = element<HTMLInputElement>('video-file');
  const accent = element<HTMLInputElement>('look-accent');
  const status = element('studio-status');
  const save = element<HTMLButtonElement>('save-look');
  const reset = element<HTMLButtonElement>('reset-look');
  const inputs = [...panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-look]')];
  const drafts = new Map<string, { base: Look; look: Look }>();
  let item: ShowItem | null = null;
  let online = false;
  let activeBackground: Generated = 'aurora';
  let pending: { id: string; look: Look } | null = null;
  let media: { name: string; url: string }[] = [];
  let mediaLoaded = false;
  let mediaSignature = '';
  let additionalStatus = '';
  let currentInputs = '';

  function update(key: Partial<Look>) {
    if (!item || item.look.background === 'paginas') return;
    const draft = drafts.get(item.id) ?? { base: item.look, look: item.look };
    const look = { ...draft.look, ...key };
    if (key.background !== undefined && !key.layers) delete look.layers;
    if (look.background !== 'cena') delete look.sceneId;
    if (sameLook(look, draft.base)) drafts.delete(item.id);
    else drafts.set(item.id, { ...draft, look });
    additionalStatus = '';
    refresh();
  }

  for (const [id, preset] of Object.entries(generated)) {
    const button = document.createElement('button');
    button.className = 'style-card';
    button.dataset.preset = id;
    button.style.setProperty('--swatch', preset.color);
    button.textContent = preset.name;
    button.onclick = () => {
      activeBackground = id as Generated;
      const accentColor = (preset as { accentColor?: string }).accentColor;
      update({ background: activeBackground, color: preset.color, seed: preset.seed, ...(accentColor ? { accentColor } : {}) });
    };
    styles.append(button);
  }
  for (const [id, label] of Object.entries(effects)) {
    const button = document.createElement('button');
    button.dataset.effect = id;
    button.textContent = label;
    button.onclick = () => { update({ effect: id as Look['effect'] }); refresh(true); };
    entries.append(button);
  }
  const layersOption = new Option('Fundo em camadas', 'layers');
  layersOption.disabled = true;
  source.replaceChildren(new Option('Gerador em tempo real', 'generated'), layersOption, ...Object.entries(sources).map(([id, label]) => {
    const option = new Option(label, id);
    option.disabled = id === 'paginas';
    return option;
  }));
  source.onchange = () => {
    if (source.value === 'cena') {
      const current = item && (drafts.get(item.id)?.look ?? item.look);
      source.value = current?.layers ? 'layers' : current && Object.hasOwn(generated, current.background) ? 'generated' : current?.background ?? 'generated';
      openScenes();
      return;
    }
    const useGenerator = source.value === 'generated';
    const preset = generated[activeBackground];
    const accentColor = (preset as { accentColor?: string }).accentColor;
    update(useGenerator ? { background: activeBackground, color: preset.color, seed: preset.seed, ...(accentColor ? { accentColor } : {}) } : { background: source.value as Look['background'] });
  };
  element('variation').onclick = () => {
    if (!item) return;
    const look = drafts.get(item.id)?.look ?? item.look;
    const old = look.seed ?? generated[activeBackground].seed;
    update({ seed: (old + 1 + Math.floor(Math.random() * 999)) % 1000 });
  };
  for (const input of inputs) {
    input.oninput = () => update({ [input.dataset.look!]: input.type === 'range' ? Number(input.value) : input.value });
  }

  function tab(value: 'background' | 'text') {
    for (const name of ['background', 'text']) {
      element(`tab-${name}`).setAttribute('aria-pressed', String(name === value));
      element(`studio-${name}`).hidden = name !== value;
    }
  }
  element('tab-background').onclick = () => tab('background');
  element('tab-text').onclick = () => tab('text');
  const jump = element('jump-visual');
  jump.onclick = () => { panel.setAttribute('data-open', ''); jump.setAttribute('aria-expanded', 'true'); element('tab-background').focus(); };
  element('close-studio').onclick = () => { panel.removeAttribute('data-open'); jump.setAttribute('aria-expanded', 'false'); jump.focus(); };
  element('replay').onclick = () => refresh(true);

  const headers = { 'x-auth-pin': new URLSearchParams(location.search).get('pin') ?? '1234' };
  async function loadVideos() {
    mediaLoaded = true;
    const hint = element('upload-status');
    try {
      const response = await fetch('/api/midias', { headers });
      if (!response.ok) throw new Error();
      const list: { nome: string; url: string }[] = await response.json();
      media = list.filter(entry => /\.(mp4|webm)$/i.test(entry.nome)).map(entry => ({ name: entry.nome, url: entry.url }));
      refresh();
    } catch {
      hint.textContent = 'Não foi possível carregar os vídeos salvos.';
    }
  }

  upload.onchange = async () => {
    const file = upload.files?.[0];
    const owner = item?.id;
    if (!file || !owner) return;
    const hint = element('upload-status');
    upload.disabled = true;
    hint.textContent = 'Enviando vídeo…';
    try {
      const { url } = await uploadVideo(file);
      media = [...media, { url, name: file.name }];
      if (item?.id === owner) update({ background: 'video', video: url });
      else refresh();
      hint.textContent = 'Vídeo disponível na biblioteca.';
    } catch (error) {
      hint.textContent = error instanceof Error ? error.message : 'Falha ao enviar o vídeo.';
    } finally { upload.disabled = false; upload.value = ''; }
  };

  function prepare(action: 'cue' | 'visual', cursor?: Cursor) {
    if (!item || !online || pending) return;
    const draft = drafts.get(item.id);
    if (draft && !sameLook(draft.base, item.look)) {
      additionalStatus = 'O visual mudou em outra janela. Desfaça a prévia para carregar o atual.';
      refresh();
      return;
    }
    if (draft?.look.background === 'video' && !draft.look.video) {
      additionalStatus = 'Escolha ou envie um vídeo para continuar.';
      tab('background');
      refresh();
      return;
    }
    const sent = send(action, { id: item.id, cursor, look: draft?.look, revision: revision() });
    if (sent && draft) {
      pending = { id: item.id, look: draft.look };
      additionalStatus = '';
      refresh();
    }
  }

  save.onclick = () => prepare('visual');
  reset.onclick = () => {
    if (item) drafts.delete(item.id);
    additionalStatus = '';
    refresh();
  };

  return {
    show(current: ShowItem | null, connected: boolean): ShowItem | null {
      if (item?.id !== current?.id) additionalStatus = '';
      item = current;
      online = connected;
      const draft = item && drafts.get(item.id);
      const look = draft?.look ?? item?.look;
      element<HTMLFieldSetElement>('studio-fields').disabled = !look || look.background === 'paginas';
      save.disabled = !online || !!pending || !draft;
      reset.disabled = !draft || !!pending;
      status.textContent = additionalStatus || (pending ? 'Salvando…' : draft ? 'Na prévia · Ctrl+Enter coloca no ar' : look?.background === 'paginas' ? 'Visual definido pelas páginas do PDF.' : look ? '' : 'Escolha um item.');
      if (!look || !item) return null;
      const layered = !!look.layers;
      const procedure = !layered && Object.hasOwn(generated, look.background);
      if (procedure) activeBackground = look.background as Generated;
      const signature = JSON.stringify([item.id, look]);
      if (signature !== currentInputs) {
        currentInputs = signature;
        source.value = layered ? 'layers' : procedure ? 'generated' : look.background;
        styles.hidden = layered;
        element('create-backdrop').textContent = layered ? 'Editar camadas' : 'Construir fundo';
        element('generated-fields').hidden = !procedure;
        element('generated-advanced').hidden = !procedure;
        element('video-fields').hidden = look.background !== 'video';
        element('speed-field').hidden = !procedure && look.background !== 'video';
        element('shade-field').hidden = look.background === 'preto';
        element('duration-field').hidden = look.effect === 'corte';
        element('stagger-field').hidden = !['revelar', 'subir', 'rastroluz'].includes(look.effect);
        for (const button of styles.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.preset === look.background));
        for (const button of entries.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.effect === look.effect));
        for (const input of inputs) {
          const key = input.dataset.look as keyof Look;
          if (key === 'video' || key === 'accentColor') continue;
          const value = look[key] ?? defaults[key as keyof typeof defaults];
          input.value = String(value);
          if (input.type === 'range') panel.querySelector<HTMLOutputElement>(`output[for="${input.id}"]`)!.value = value + ranges[key as keyof typeof ranges];
        }
        accent.value = look.accentColor ?? look.color;
      }
      if (look.background === 'video') {
        if (!mediaLoaded && online) void loadVideos();
        const videoList = JSON.stringify([look.video, media]);
        if (videoList !== mediaSignature) {
          mediaSignature = videoList;
          video.replaceChildren(new Option('Escolher vídeo', ''), ...media.map(entry => new Option(entry.name, entry.url)));
          if (look.video && !media.some(entry => entry.url === look.video)) video.add(new Option(look.video.split('/').pop()!, look.video));
          video.value = look.video;
        }
      }
      return draft ? { ...item, look } : item;
    },
    useBackground(recipe: BackgroundRecipe): boolean {
      if (!item || item.look.background === 'paginas') return false;
      update(recipe);
      return true;
    },
    currentLook: () => item ? drafts.get(item.id)?.look ?? item.look : undefined,
    useVideo(url: string): boolean {
      if (!item || item.look.background === 'paginas') return false;
      update({ background: 'video', video: url });
      return true;
    },
    useScene(id: string | null): void {
      if (!item) return;
      if (id) update({ background: 'cena', sceneId: id });
      else if ((drafts.get(item.id)?.look ?? item.look).background === 'cena') {
        const fallback = item.kind === 'cena' ? 'preto' : 'aurora';
        update({ background: item.look.background === 'cena' ? fallback : item.look.background });
      }
    },
    hasDraft: () => !!item && drafts.has(item.id),
    save: () => prepare('visual'),
    stash: () => sessionStorage.setItem('compositor-scene-drafts', JSON.stringify([...drafts])),
    restore: () => {
      try {
        const saved = sessionStorage.getItem('compositor-scene-drafts');
        if (saved) for (const [id, draft] of JSON.parse(saved)) drafts.set(id, draft);
      } catch { }
      sessionStorage.removeItem('compositor-scene-drafts');
    },
    take(cursor: Cursor | null) { if (cursor) prepare('cue', cursor); },
    saved(id: string, look: Look) {
      const draft = drafts.get(id);
      if (draft && sameLook(draft.look, look)) drafts.delete(id);
      else if (draft) draft.base = look;
      if (pending?.id === id) pending = null;
      additionalStatus = 'Visual salvo.';
    },
    error(message: string) {
      if (!pending) return false;
      pending = null;
      additionalStatus = message;
      refresh();
      return true;
    },
  };
}
