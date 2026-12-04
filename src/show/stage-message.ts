import './stage-message.css';
import type { ScreenSettings, StageMessage } from '../shared/show.js';

type Send = (action: string, values?: object) => boolean;

export function setupStageMessage(send: Send): {
  open(): void;
  update(online: boolean, screens: ScreenSettings, message: StageMessage | null): void;
  error(message: string): boolean;
  saved(): void;
} {
  const dialog = document.createElement('dialog');
  dialog.className = 'stage-message-dialog';
  dialog.setAttribute('aria-labelledby', 'stage-message-title');

  const header = document.createElement('header');
  header.className = 'stage-message-head';
  const title = document.createElement('h2');
  title.id = 'stage-message-title';
  title.textContent = 'Recado de palco';
  header.append(title);

  const form = document.createElement('form');
  form.className = 'stage-message-form';
  const destinationLabel = document.createElement('label');
  destinationLabel.textContent = 'Enviar para';
  const destination = document.createElement('select');
  destination.setAttribute('aria-label', 'Destino do recado');
  destinationLabel.append(destination);
  const destinationNote = document.createElement('p');
  destinationNote.id = 'stage-message-destination-note';
  destinationNote.className = 'stage-message-destination-note';
  destinationNote.textContent = 'Escolha todos os retornos ou um retorno configurado.';
  destination.setAttribute('aria-describedby', destinationNote.id);

  const textLabel = document.createElement('label');
  textLabel.textContent = 'Mensagem';
  const textarea = document.createElement('textarea');
  textarea.maxLength = 160;
  textarea.rows = 4;
  textarea.placeholder = 'Escreva um recado curto para a equipe no palco';
  textarea.setAttribute('aria-describedby', 'stage-message-count stage-message-help');
  textLabel.append(textarea);
  const help = document.createElement('p');
  help.id = 'stage-message-help';
  help.className = 'stage-message-help';
  help.textContent = 'O recado aparece apenas no retorno de palco escolhido, separado do texto da apresentação.';
  const count = document.createElement('span');
  count.id = 'stage-message-count';
  count.className = 'stage-message-count';
  count.setAttribute('aria-live', 'polite');
  const status = document.createElement('p');
  status.className = 'stage-message-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const actions = document.createElement('footer');
  actions.className = 'stage-message-actions';
  const connectionHint = document.createElement('span');
  connectionHint.className = 'stage-message-connection';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'danger';
  remove.textContent = 'Retirar recado';
  const spacer = document.createElement('span');
  spacer.className = 'stage-message-spacer';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Fechar';
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'primary';
  submit.textContent = 'Enviar recado';
  actions.append(connectionHint, remove, spacer, close, submit);
  form.append(destinationLabel, destinationNote, textLabel, count, help, status, actions);
  dialog.append(header, form);
  document.body.append(dialog);

  let online = false;
  let dirty = false;
  let savedMessage: StageMessage | null = null;
  let pending: 'save' | 'clear' | null = null;
  let pendingMessage: StageMessage | null = null;
  let destinationsSignature = '';
  let removedTarget: string | null = null;

  const updateCount = () => { count.textContent = `${textarea.value.length}/160 caracteres`; };
  const renderStatus = (message = '', success = false) => {
    status.textContent = message;
    status.dataset.success = success ? 'true' : '';
  };
  const setDraft = (message: StageMessage | null) => {
    textarea.value = message?.text ?? '';
    destination.value = message?.target ?? '';
    dirty = false;
    updateCount();
  };
  const renderControls = () => {
    const busy = pending !== null;
    destination.disabled = !online || busy;
    textarea.disabled = !online || busy;
    remove.disabled = !online || busy || !savedMessage;
    remove.hidden = !savedMessage;
    close.disabled = busy;
    submit.disabled = !online || busy || destination.value === '__removed__';
    connectionHint.textContent = online ? '' : 'Conecte o retorno à operação para enviar.';
    submit.textContent = pending === 'save' ? 'Enviando…' : 'Enviar recado';
    remove.textContent = pending === 'clear' ? 'Retirando…' : 'Retirar recado';
  };
  const populateDestinations = (screens: ScreenSettings) => {
    const signature = JSON.stringify(screens.stages.map(profile => [profile.id, profile.name]));
    if (signature === destinationsSignature) return;
    destinationsSignature = signature;
    const selected = destination.value;
    const profileIds = new Set(screens.stages.map(profile => profile.id));
    const targetRemoved = (selected && selected !== '__removed__' && !profileIds.has(selected))
      ? selected
      : selected === '__removed__' && removedTarget && !profileIds.has(removedTarget) ? removedTarget : null;
    const fragment = document.createDocumentFragment();
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'Todos os retornos';
    fragment.append(all);
    if (targetRemoved) {
      const removed = document.createElement('option');
      removed.value = '__removed__';
      removed.textContent = 'Retorno removido — escolha outro';
      fragment.append(removed);
    }
    for (const profile of screens.stages) {
      const option = document.createElement('option');
      option.value = profile.id;
      option.textContent = profile.name;
      fragment.append(option);
    }
    destination.replaceChildren(fragment);
    if (targetRemoved) {
      removedTarget = targetRemoved;
      destination.value = '__removed__';
      dirty = true;
      destinationNote.textContent = 'O retorno selecionado foi removido. Escolha outro destino antes de enviar.';
    } else if (selected === '__removed__' && removedTarget && profileIds.has(removedTarget)) {
      destination.value = removedTarget;
      removedTarget = null;
      destinationNote.textContent = 'O retorno voltou a estar disponível. Confira o destino antes de enviar.';
    } else if ([...destination.options].some(option => option.value === selected)) {
      destination.value = selected;
      removedTarget = null;
      destinationNote.textContent = 'Escolha todos os retornos ou um retorno configurado.';
    } else {
      destination.value = '';
      removedTarget = null;
    }
  };

  textarea.addEventListener('input', () => { dirty = true; updateCount(); renderStatus(); });
  destination.addEventListener('change', () => {
    dirty = true;
    if (destination.value !== '__removed__') {
      removedTarget = null;
      destinationNote.textContent = 'Escolha todos os retornos ou um retorno configurado.';
    }
    renderStatus();
    renderControls();
  });
  close.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!online || pending) return;
    const text = textarea.value.trim();
    if (!text) { renderStatus('Escreva uma mensagem antes de enviar.'); textarea.focus(); return; }
    const value: StageMessage = { text, target: destination.value || null };
    if (!send('stage-message', value)) { renderStatus('Não foi possível enviar. Verifique a conexão e tente novamente.'); return; }
    pending = 'save';
    pendingMessage = value;
    renderStatus('Enviando recado…');
    renderControls();
  });
  remove.addEventListener('click', () => {
    if (!online || pending || !savedMessage) return;
    if (!send('stage-message-clear')) { renderStatus('Não foi possível retirar. Verifique a conexão e tente novamente.'); return; }
    pending = 'clear';
    pendingMessage = null;
    renderStatus('Retirando recado…');
    renderControls();
  });

  return {
    open() {
      if (!dirty) setDraft(savedMessage);
      renderControls();
      if (!dialog.open) dialog.showModal();
      textarea.focus();
    },
    update(nextOnline, screens, message) {
      if (!nextOnline && online && pending) {
        pending = null;
        pendingMessage = null;
        renderStatus('Conexão interrompida. Confira se o recado foi atualizado antes de tentar novamente.');
      }
      online = nextOnline;
      savedMessage = message;
      populateDestinations(screens);
      if (!dirty) setDraft(savedMessage);
      renderControls();
    },
    error(message) {
      if (!pending) return false;
      pending = null;
      pendingMessage = null;
      renderStatus(message || 'Não foi possível atualizar o recado.');
      renderControls();
      return true;
    },
    saved() {
      if (!pending) return;
      if (pending === 'save') savedMessage = pendingMessage;
      else savedMessage = null;
      pending = null;
      pendingMessage = null;
      setDraft(savedMessage);
      renderStatus(savedMessage ? 'Recado enviado para o retorno selecionado.' : 'Recado retirado.', true);
      renderControls();
    },
  };
}
