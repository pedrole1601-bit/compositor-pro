import './show.css';
import { connect, element } from './connection.js';
import { composition } from './composition.js';
import { mountOnAir } from './onair.js';
import { defaultStage } from '../shared/show.js';
import type { StageMessage } from '../shared/show.js';
import './stage-message.css';

const role = document.body.dataset.role!;

if (role === 'projection' || role === 'mirror') {
  const render = composition(element('projection'));
  const showOverlay = mountOnAir(element('projection'));
  let resync = true;
  const send = connect(role, ({ state }) => {
    if (state) {
      document.body.dataset.fit = state.screens.projection.fit;
      render(state.item, state.live, state.display, state.take, !resync, state.sceneSource ?? null,
        { silent: role === 'mirror', excludeTelao: role === 'mirror', videoStartedAt: state.videoStartedAt, liveBackdrop: state.liveBackdrop });
      showOverlay(state.display === 'black' ? null : state.overlay);
      resync = false;
    }
  }, online => {
    if (!online) {
      resync = true;
      render.resetTransition();
      if (role === 'mirror') { render(null, null, 'black'); showOverlay(null); }
    }
  });
  if (role === 'projection') document.addEventListener('keydown', event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') { event.preventDefault(); send('display', { mode: 'black' }); }
    if (event.key.toLowerCase() === 'l') { event.preventDefault(); send('toggle-text'); }
  });
  if (role === 'projection') document.addEventListener('dblclick', () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  });
} else {
  const controls = [...document.querySelectorAll<HTMLButtonElement>('button[data-step],button[data-mode]')];
  controls.forEach(button => { button.disabled = true; });
  const stageMessageBanner = role === 'stage' ? element<HTMLElement>('stage-message') : null;
  const stageMessageText = role === 'stage' ? element<HTMLElement>('stage-message-text') : null;
  const showStageMessage = (message: StageMessage | null | undefined, profileId: string) => {
    if (!stageMessageBanner || !stageMessageText) return;
    const visible = Boolean(message && (message.target === null || message.target === profileId));
    stageMessageText.textContent = visible ? message!.text : '';
    stageMessageBanner.hidden = !visible;
  };
  const send = connect(role, ({ state }) => {
    if (!state) return;
    element('now-title').textContent = state.item?.title ?? 'Aguardando apresentação';
    const current = state.live && state.item?.slides[state.live.index];
    element('now-text').textContent = current ? (current.image ? current.label : current.text) : '';
    element('next-title').textContent = state.next?.title ?? 'Fim do roteiro';
    element('next-text').textContent = state.next ? (state.next.slide.image ? state.next.slide.label : state.next.slide.text) : '';
    if (role === 'stage') {
      const requestedProfile = new URLSearchParams(location.search).get('retorno');
      const profile = state.screens.stages.find(stage => stage.id === requestedProfile) ?? state.screens.stages[0] ?? defaultStage;
      document.title = `${profile.name} · Compositor Pro`;
      document.querySelector('.view-header strong')!.textContent = profile.name;
      document.body.dataset.layout = profile.layout;
      document.body.style.setProperty('--stage-scale', String(profile.size / 100));
      element('time').hidden = !profile.clock;
      element('tempo').hidden = !profile.tempo;
      element('tempo').textContent = state.item ? `${state.item.bpm} BPM · ${state.transport?.source === 'midi' ? 'MIDI' : state.transport ? 'Relógio' : 'Manual'}` : '';
      showStageMessage(state.stageMessage, profile.id);
    }
    controls.forEach(button => {
      button.disabled = !!state.outputLocked && button.dataset.mode !== 'black';
      if (button.dataset.mode) button.setAttribute('aria-pressed', String(button.dataset.mode === state.display));
    });
    if (role === 'remote') element('connection').textContent = state.outputLocked ? 'Conectado · Telão travado' : 'Conectado';
  }, (online, invalid) => {
    element('connection').textContent = online ? 'Conectado' : invalid ? 'Abra um novo link no painel' : 'Reconectando';
    controls.forEach(button => { button.disabled = !online; });
    if (!online && stageMessageBanner && stageMessageText) {
      stageMessageText.textContent = '';
      stageMessageBanner.hidden = true;
    }
  });
  for (const button of controls) {
    button.addEventListener('click', () => {
      if (button.dataset.step) send('step', { step: Number(button.dataset.step) });
      if (button.dataset.mode) send('display', { mode: button.dataset.mode });
    });
  }
  if (role === 'stage') {
    const updateClock = () => { element('time').textContent = new Date().toLocaleTimeString('pt-BR'); };
    updateClock();
    setInterval(updateClock, 1000);
  }
}
