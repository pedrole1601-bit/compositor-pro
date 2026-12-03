import { defaultStage } from '../shared/show.js';
import type { ProjectionSettings, ScreenSettings, StageScreen } from '../shared/show.js';
import { element } from './connection.js';

interface Monitor { id: string; name: string }
declare global {
  interface Window { compositorDesktop?: { monitors: () => Promise<Monitor[]> } }
}

function parameters(settings: { monitor: string; fullscreen: boolean }): URLSearchParams {
  return new URLSearchParams({ monitor: settings.monitor, telaCheia: settings.fullscreen ? '1' : '0' });
}

export function openProjection(settings: ProjectionSettings): void {
  window.open(`/projecao?${parameters(settings)}`, 'compositor-projecao');
}

export function screenControls(
  settings: () => ScreenSettings,
  send: (action: string, values?: object) => boolean,
  getStageLink: () => Promise<string | undefined>,
) {
  const dialog = element<HTMLDialogElement>('screens-dialog');
  const list = element('stage-profiles');
  const template = element<HTMLTemplateElement>('stage-template');
  const projectionMonitor = element<HTMLSelectElement>('projection-monitor');
  const fit = element<HTMLSelectElement>('projection-fit');
  const full = element<HTMLInputElement>('projection-fullscreen');
  const add = element<HTMLButtonElement>('add-stage');
  const save = element<HTMLButtonElement>('save-screens');
  const status = element('screens-status');
  let monitors: Monitor[] = [];
  let revision = 0;
  let saving = false;

  function monitorOptions(select: HTMLSelectElement, chosen: string) {
    select.replaceChildren(new Option('Automático · preferir tela externa', 'auto'), new Option('Janela do operador', 'window'),
      ...monitors.map(monitor => new Option(monitor.name, monitor.id)));
    if (![...select.options].some(option => option.value === chosen)) select.add(new Option('Monitor desconectado', chosen));
    select.value = chosen;
  }

  async function refreshMonitors() {
    try {
      monitors = await (window.compositorDesktop?.monitors() ?? Promise.resolve([]));
      for (const select of [projectionMonitor, ...list.querySelectorAll<HTMLSelectElement>('[data-stage="monitor"]')]) monitorOptions(select, select.value);
    } catch { status.textContent = 'Não foi possível atualizar os monitores.'; }
  }

  function addProfile(stage: StageScreen): void {
    const card = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    card.dataset.id = stage.id;
    const monitor = card.querySelector<HTMLSelectElement>('[data-stage="monitor"]')!;
    monitorOptions(monitor, stage.monitor);
    for (const input of card.querySelectorAll<HTMLInputElement>('[data-stage]')) {
      const value = stage[input.dataset.stage as keyof StageScreen];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else input.value = String(value);
    }
    card.querySelector<HTMLButtonElement>('[data-open]')!.onclick = () => {
      const saved = settings().stages.find(entry => entry.id === stage.id);
      if (!saved) { status.textContent = 'Salve o retorno antes de abrir.'; return; }
      const query = parameters(saved);
      query.set('retorno', saved.id);
      window.open(`/palco?${query}`, `retorno-${saved.id}`);
    };
    card.querySelector<HTMLButtonElement>('[data-copy]')!.onclick = async () => {
      if (!settings().stages.some(entry => entry.id === stage.id)) { status.textContent = 'Salve o retorno antes de copiar o link.'; return; }
      status.textContent = 'Preparando link…';
      const base = await getStageLink();
      if (!base) { status.textContent = 'Nenhum endereço de rede disponível.'; return; }
      const url = new URL(base);
      url.searchParams.set('retorno', stage.id);
      try { await navigator.clipboard.writeText(url.href); status.textContent = 'Link copiado.'; }
      catch { status.textContent = url.href; }
    };
    card.querySelector<HTMLButtonElement>('[data-remove]')!.onclick = () => { card.remove(); add.disabled = false; };
    list.append(card);
    add.disabled = list.children.length >= 12;
  }

  element('screens').onclick = () => {
    const config = settings();
    revision = config.revision;
    monitorOptions(projectionMonitor, config.projection.monitor);
    fit.value = config.projection.fit;
    full.checked = config.projection.fullscreen;
    list.replaceChildren();
    config.stages.forEach(addProfile);
    add.disabled = list.children.length >= 12;
    status.removeAttribute('data-success');
    status.textContent = '';
    dialog.showModal();
    void refreshMonitors();
  };
  element('refresh-monitors').hidden = !window.compositorDesktop;
  element('refresh-monitors').onclick = () => void refreshMonitors();
  add.onclick = () => addProfile({ ...defaultStage, id: crypto.randomUUID(), name: `Retorno ${list.children.length + 1}` });
  element<HTMLFormElement>('screens-form').onsubmit = event => {
    event.preventDefault();
    if (saving) return;
    const stages = [...list.querySelectorAll<HTMLElement>('[data-id]')].map(card => {
      const profile: Record<string, string | boolean | number> = { id: card.dataset.id! };
      for (const input of card.querySelectorAll<HTMLInputElement>('[data-stage]')) {
        profile[input.dataset.stage!] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
      }
      return profile;
    });
    saving = send('screens', { screens: { revision, projection: { monitor: projectionMonitor.value, fullscreen: full.checked, fit: fit.value }, stages } });
    save.disabled = saving;
    status.removeAttribute('data-success');
    status.textContent = saving ? 'Salvando…' : 'Reconecte para salvar as telas.';
  };

  return {
    saved() {
      saving = false;
      revision = settings().revision;
      save.disabled = false;
      status.setAttribute('data-success', '');
      status.textContent = 'Configurações salvas.';
    },
    error(message: string) {
      saving = false;
      save.disabled = false;
      status.removeAttribute('data-success');
      status.textContent = message;
    },
  };
}
