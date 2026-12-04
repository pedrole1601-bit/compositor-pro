import { element } from './connection.js';
import type { ShowState } from '../shared/show.js';

export function setupAutoAdvance(send: (action: string, values?: object) => boolean) {
  const button = element<HTMLButtonElement>('auto-advance-open');
  const dialog = element<HTMLDialogElement>('auto-advance-dialog');
  const form = element<HTMLFormElement>('auto-advance-form');
  const title = element('auto-advance-item');
  const status = element('auto-advance-status');
  const start = element<HTMLButtonElement>('auto-advance-start');
  const seconds = element<HTMLInputElement>('auto-advance-seconds');
  const repeat = element<HTMLInputElement>('auto-advance-repeat');
  let state: ShowState | null = null;
  let online = false;
  let pending = false;

  const eligible = () => !!online && !!state?.live && !!state.item && state.item.slides.length >= 2 &&
    state.display !== 'black' && !state.outputLocked;

  button.onclick = () => {
    if (state?.autoAdvance) {
      send('auto-stop');
      return;
    }
    status.textContent = '';
    dialog.showModal();
    seconds.focus();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!eligible() || pending || !form.reportValidity()) return;
    pending = send('auto-start', { seconds: seconds.valueAsNumber, repeat: repeat.checked });
    start.disabled = pending;
    status.textContent = pending ? 'Iniciando…' : 'Conexão interrompida.';
  };
  return {
    update(next: ShowState, connected: boolean) {
      state = next;
      online = connected;
      if (pending && next.autoAdvance) {
        pending = false;
        if (dialog.open) dialog.close();
      }
      if (pending && !connected) {
        pending = false;
        status.textContent = 'Conexão interrompida. Confira a saída ao reconectar.';
      }
      const current = next.autoAdvance;
      const label = current ? `Parar avanço · ${current.seconds} s` : 'Avanço automático';
      if (button.textContent !== label) button.textContent = label;
      button.toggleAttribute('data-active', !!current);
      button.disabled = !connected;
      if (!dialog.open) return;
      title.textContent = next.outputLocked ? 'Destrave o telão para iniciar.'
        : eligible() ? `${next.item!.title} · ${next.item!.slides.length} slides`
        : 'Coloque um item com pelo menos dois slides no ar.';
      start.disabled = pending || !eligible();
    },
    error(message: string) {
      if (!pending) return false;
      pending = false;
      start.disabled = !eligible();
      status.textContent = message;
      return true;
    },
  };
}
