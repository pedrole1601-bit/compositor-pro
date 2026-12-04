import './toolbox.css';
import { element } from './connection.js';
import { mountOnAir } from './onair.js';
import { composition } from './composition.js';
import type { OnAirOverlay, OverlayDraft } from '../shared/onair.js';
import type { ShowState } from '../shared/show.js';

export function setupToolbox(send: (action: string, values?: object) => boolean, useVideo: (url: string) => boolean) {
  element('screen').insertAdjacentHTML('beforebegin', '<button id="toolbox-open" type="button">Ferramentas</button>');
  const liveView = mountOnAir(element('live'));
  element('live-title').closest('.monitor')!.querySelector('.monitor-actions')!.insertAdjacentHTML('beforeend',
    '<button type="button" id="toolbox-quick-clear" class="air-clear" hidden>Retirar sobreposição</button>');

  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="toolbox-dialog" class="toolbox" aria-labelledby="toolbox-heading">
      <header class="dialog-head"><h2 id="toolbox-heading">Ferramentas</h2><button id="toolbox-close" class="icon-button" aria-label="Fechar ferramentas">×</button></header>
      <nav class="toolbox-tabs" aria-label="Ferramentas do compositor">
        <button type="button" data-tool="notice" aria-pressed="true">Aviso no telão</button>
        <button type="button" data-tool="qr" aria-pressed="false">Código QR</button>
        <button type="button" data-tool="timer" aria-pressed="false">Tempo</button>
        <button type="button" data-tool="score" aria-pressed="false">Placar</button>
        <button type="button" data-tool="testscreen" aria-pressed="false">Teste de tela</button>
        <button type="button" data-tool="convert" aria-pressed="false">Converter mídia</button>
      </nav>
      <section id="toolbox-overlay" class="toolbox-content">
        <div class="toolbox-fields">
          <div id="toolbox-event-controls" hidden>
            <label>Modo<select id="toolbox-timer-mode"><option value="countdown">Contagem regressiva</option><option value="stopwatch">Cronômetro crescente</option><option value="clock">Relógio local</option></select></label>
            <label id="toolbox-timer-duration-label">Duração (minutos)<input id="toolbox-timer-minutes" type="number" min="1" max="1440" value="5"></label>
            <div id="toolbox-timer-actions" class="toolbox-actions"><button type="button" id="toolbox-timer-toggle">Iniciar</button><button type="button" id="toolbox-timer-reset">Zerar</button></div>
            <div id="toolbox-score-controls" hidden><div class="fields"><label>Equipe 1<input id="toolbox-team-a" maxlength="32" value="Equipe 1"></label><label>Equipe 2<input id="toolbox-team-b" maxlength="32" value="Equipe 2"></label></div><div class="fields"><label>Pontos 1<input id="toolbox-score-a" type="number" min="0" max="999" value="0"></label><label>Pontos 2<input id="toolbox-score-b" type="number" min="0" max="999" value="0"></label></div><div class="toolbox-actions"><button type="button" data-score="a" data-step="-1">− E1</button><button type="button" data-score="a" data-step="1">+ E1</button><button type="button" data-score="b" data-step="-1">− E2</button><button type="button" data-score="b" data-step="1">+ E2</button></div></div>
            <p id="toolbox-test-help" hidden>A mira e as barras ajudam a conferir cortes, cores e alinhamento.</p>
          </div>
          <label>Título<input id="toolbox-title" maxlength="64" placeholder="Ex. Encontro de jovens"></label>
          <label id="toolbox-body-label">Texto do aviso</label><textarea id="toolbox-body" aria-labelledby="toolbox-body-label" rows="3" maxlength="200"></textarea>
          <div id="toolbox-qr-controls" hidden><label>Link ou texto<input id="toolbox-value" maxlength="512" placeholder="https://"></label><div class="toolbox-actions"><button id="toolbox-generate" type="button">Gerar QR</button><a id="toolbox-qr-download" class="button" download="Compositor-Pro-QR.png" hidden>Baixar PNG</a></div></div>
          <div id="toolbox-standard-fields" class="fields">
            <label>Posição<select id="toolbox-position"></select></label>
            <label>Duração<select id="toolbox-duration"><option value="0">Até retirar</option><option value="5">5 segundos</option><option value="15">15 segundos</option><option value="30">30 segundos</option><option value="60">1 minuto</option><option value="120">2 minutos</option></select></label>
          </div>
        </div>
        <div class="toolbox-preview"><div class="toolbox-preview-title">Prévia do telão</div><div class="toolbox-monitor"><div id="toolbox-preview-layer" class="composition"></div></div></div>
      </section>
      <section id="toolbox-converter" class="toolbox-converter" hidden>
        <form id="toolbox-convert-form" class="toolbox-fields">
          <label>Arquivo de origem<input type="file" id="toolbox-file" required accept="video/*,image/*,.mkv,.mov,.avi,.webm,.mp4,.png,.jpg,.jpeg,.gif,.webp"></label>
          <label>Formato de saída<select id="toolbox-format"><option value="mp4-1080">MP4 · até 1080p</option><option value="mp4-720">MP4 · até 720p</option><option value="webm-720">WebM · até 720p</option><option value="png">PNG</option><option value="jpg">JPEG</option></select></label>
          <div class="toolbox-actions"><button id="toolbox-run" class="primary" type="submit" disabled>Converter</button><button id="toolbox-cancel" type="button" hidden>Cancelar</button></div>
          <div id="toolbox-result" class="toolbox-actions" hidden><a id="toolbox-download" class="button" download>Baixar arquivo</a><button id="toolbox-use" type="button" hidden>Usar como fundo da prévia</button></div>
        </form>
      </section>
      <p id="toolbox-status" class="hint toolbox-status" role="status" aria-live="polite"></p>
      <footer id="toolbox-live-actions" class="dialog-actions"><button id="toolbox-clear" type="button" disabled>Retirar do telão</button><div class="spacer"></div><button id="toolbox-publish" class="primary" type="button" disabled>Colocar sobreposição no ar</button></footer>
    </dialog>`);

  const dialog = element<HTMLDialogElement>('toolbox-dialog');
  const base = composition(element('toolbox-preview-layer'));
  const preview = mountOnAir(element('toolbox-preview-layer'));
  const status = element('toolbox-status');
  const title = element<HTMLInputElement>('toolbox-title');
  const body = element<HTMLTextAreaElement>('toolbox-body');
  const value = element<HTMLInputElement>('toolbox-value');
  const position = element<HTMLSelectElement>('toolbox-position');
  const duration = element<HTMLSelectElement>('toolbox-duration');
  const show = element<HTMLButtonElement>('toolbox-publish');
  const fastClear = element<HTMLButtonElement>('toolbox-quick-clear');
  const clear = element<HTMLButtonElement>('toolbox-clear');
  const qrDownload = element<HTMLAnchorElement>('toolbox-qr-download');
  const run = element<HTMLButtonElement>('toolbox-run');
  const cancel = element<HTMLButtonElement>('toolbox-cancel');
  let mode: 'notice' | 'qr' | 'timer' | 'score' | 'testscreen' | 'convert' = 'notice';
  let active: OnAirOverlay | null = null;
  let generatedQR: { value: string; png: string } | null = null;
  let seq = 0;
  let previewKey = '';
  let state: ShowState | undefined;
  let waiting = false;
  let online = false;
  let converterReady = false;
  let conversion: AbortController | null = null;
  let loadedEventId: string | null = null;
  const drafts = new Map<'notice' | 'qr', OverlayDraft>();
  const timerMode = element<HTMLSelectElement>('toolbox-timer-mode');
  const timerMinutes = element<HTMLInputElement>('toolbox-timer-minutes');
  const scoreA = element<HTMLInputElement>('toolbox-score-a');
  const scoreB = element<HTMLInputElement>('toolbox-score-b');
  let timerRunning = false;
  let timerElapsedMs = 0;
  let timerStartedAt: number | null = null;

  const draft = (): OverlayDraft => {
    const pos = (position.value || 'lower') as 'lower' | 'upper' | 'center' | 'right';
    if (mode === 'timer') return { type: 'timer', title: title.value.trim() || 'Tempo', body: '', position: pos === 'right' ? 'center' : pos, seconds: Math.min(86400, Math.max(1, Math.round(Number(timerMinutes.value) * 60) || 300)), timerMode: timerMode.value as 'countdown' | 'stopwatch' | 'clock', running: timerRunning, elapsedMs: timerElapsedMs + (timerRunning && timerStartedAt ? Date.now() - timerStartedAt : 0) };
    if (mode === 'score') return { type: 'score', title: title.value.trim(), body: '', position: pos === 'right' ? 'center' : pos, seconds: 0, teamA: element<HTMLInputElement>('toolbox-team-a').value.trim(), teamB: element<HTMLInputElement>('toolbox-team-b').value.trim(), scoreA: Number(scoreA.value), scoreB: Number(scoreB.value) };
    if (mode === 'testscreen') return { type: 'testscreen', title: title.value.trim(), body: '', position: 'center', seconds: 0 };
    return { type: mode === 'qr' ? 'qr' : 'notice', title: title.value.trim(), body: body.value.trim(), value: value.value.trim(), position: pos, seconds: Number(duration.value) };
  };

  function refresh() {
    const item = draft();
    const png = item.type === 'qr' && generatedQR && generatedQR.value === item.value ? generatedQR.png : undefined;
    qrDownload.hidden = !png;
    if (png) qrDownload.href = png;
    const valid = item.type === 'qr' ? !!png : item.type === 'score' ? !!item.teamA && !!item.teamB : item.type === 'notice' ? !!(item.title || item.body) : true;
    const canPublish = online && !state?.outputLocked;
    show.disabled = !canPublish || waiting || !valid;
    clear.disabled = !canPublish || !active;
    fastClear.disabled = !canPublish;
    run.disabled = !converterReady || conversion !== null;
    const showing = dialog.open && mode !== 'convert';
    base(showing ? state?.item ?? null : null, showing ? state?.live ?? null : null,
      showing && state?.display === 'text' ? 'text' : 'background', state?.take, true,
      state?.sceneSource ?? null, { silent: true, videoStartedAt: state?.videoStartedAt, liveBackdrop: state?.liveBackdrop });
    const key = showing && valid ? JSON.stringify([item, png]) : '';
    if (key !== previewKey) {
      previewKey = key;
      preview(key ? { ...item, id: `preview-${++seq}`, expiresAt: null, png } : null);
    }
  }

  async function checkConverter() {
    status.textContent = 'Verificando o FFmpeg…';
    try {
      const response = await fetch('/api/ferramentas/conversor');
      converterReady = response.ok && (await response.json()).available === true;
    } catch { converterReady = false; }
    if (mode === 'convert' && !conversion) status.textContent = converterReady ? '' : 'O conversor precisa do FFmpeg disponível neste computador.';
    refresh();
  }

  function tab(next: typeof mode) {
    if (next === mode && position.options.length) return;
    if ((mode === 'notice' || mode === 'qr') && position.options.length) drafts.set(mode, draft() as Extract<OverlayDraft, { type: 'notice' | 'qr' }>);
    mode = next;
    element('toolbox-converter').hidden = next !== 'convert';
    element('toolbox-overlay').hidden = next === 'convert';
    element('toolbox-live-actions').hidden = next === 'convert';
    element('toolbox-qr-controls').hidden = next !== 'qr';
    element('toolbox-event-controls').hidden = !['timer', 'score', 'testscreen'].includes(next);
    element('toolbox-standard-fields').hidden = ['timer', 'score', 'testscreen'].includes(next);
    element('toolbox-timer-actions').hidden = next !== 'timer' || timerMode.value === 'clock';
    element('toolbox-timer-duration-label').hidden = next !== 'timer' || timerMode.value !== 'countdown';
    element('toolbox-score-controls').hidden = next !== 'score';
    element('toolbox-test-help').hidden = next !== 'testscreen';
    element('toolbox-body-label').textContent = next === 'qr' ? 'Legenda opcional' : 'Texto do aviso';
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-tool]')) button.setAttribute('aria-pressed', String(button.dataset.tool === next));
    position.replaceChildren(...(next === 'qr' ? [new Option('Canto inferior direito', 'right'), new Option('Centro', 'center')] :
      [new Option('Faixa inferior', 'lower'), new Option('Faixa superior', 'upper'), new Option('Centro', 'center')]));
    if (next !== 'convert') {
      const saved = next === 'notice' || next === 'qr' ? drafts.get(next) : undefined;
      title.value = saved?.title ?? '';
      body.value = saved?.body ?? '';
      if (next === 'qr') value.value = saved?.type === 'qr' ? saved.value ?? '' : '';
      duration.value = String(saved?.seconds ?? 0);
      if (saved) position.value = saved.position;
    }
    const liveEvent = state?.overlay;
    if (next === 'timer' && liveEvent?.type === 'timer' && liveEvent.id !== loadedEventId) {
      loadedEventId = liveEvent.id;
        title.value = liveEvent.title;
        timerMode.value = liveEvent.timerMode ?? 'countdown';
        timerMinutes.value = String(Math.max(1, Math.round((liveEvent.seconds ?? 300) / 60)));
        timerElapsedMs = (liveEvent.elapsedMs ?? 0) + (liveEvent.running && liveEvent.startedAt ? Math.max(0, Date.now() - liveEvent.startedAt) : 0);
        timerRunning = !!liveEvent.running;
        timerStartedAt = timerRunning ? Date.now() : null;
        element('toolbox-timer-toggle').textContent = timerRunning ? 'Pausar' : 'Retomar';
    } else if (next === 'score' && liveEvent?.type === 'score' && liveEvent.id !== loadedEventId) {
        loadedEventId = liveEvent.id;
        title.value = liveEvent.title;
        element<HTMLInputElement>('toolbox-team-a').value = liveEvent.teamA ?? 'Equipe 1';
        element<HTMLInputElement>('toolbox-team-b').value = liveEvent.teamB ?? 'Equipe 2';
        scoreA.value = String(liveEvent.scoreA ?? 0); scoreB.value = String(liveEvent.scoreB ?? 0);
    }
    status.textContent = next === 'convert' && conversion ? 'Convertendo mídia…' : '';
    if (next === 'convert' && !conversion) void checkConverter();
    refresh();
  }

  element('toolbox-open').onclick = () => { dialog.showModal(); refresh(); };
  element('toolbox-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { base(null, null, 'black'); previewKey = ''; preview(null); });
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-tool]')) button.onclick = () => tab(button.dataset.tool as typeof mode);
  [title, body, value, duration, position, timerMode, timerMinutes, scoreA, scoreB, element('toolbox-team-a'), element('toolbox-team-b')].forEach(field => field.addEventListener('input', refresh));
  timerMode.onchange = () => {
    element('toolbox-timer-duration-label').hidden = timerMode.value !== 'countdown';
    element('toolbox-timer-actions').hidden = timerMode.value === 'clock';
    refresh();
  };
  const publishEventDraft = () => {
    waiting = send('overlay-show', { overlay: draft() });
    status.textContent = waiting ? 'Atualizando sobreposição no telão…' : 'Conexão indisponível.';
    refresh();
  };
  element('toolbox-timer-toggle').onclick = () => {
    if (timerRunning) {
      timerElapsedMs += timerStartedAt ? Date.now() - timerStartedAt : 0;
      timerStartedAt = null; timerRunning = false;
      element('toolbox-timer-toggle').textContent = 'Retomar';
    } else {
      timerStartedAt = Date.now(); timerRunning = true;
      element('toolbox-timer-toggle').textContent = 'Pausar';
    }
    refresh();
    if (active?.type === 'timer') publishEventDraft();
  };
  element('toolbox-timer-reset').onclick = () => { timerElapsedMs = 0; timerStartedAt = timerRunning ? Date.now() : null; refresh(); if (active?.type === 'timer') publishEventDraft(); };
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-score]')) button.onclick = () => {
    const input = button.dataset.score === 'a' ? scoreA : scoreB;
    input.value = String(Math.max(0, Math.min(999, Number(input.value) + Number(button.dataset.step)))); refresh();
    if (active?.type === 'score') publishEventDraft();
  };
  setInterval(() => { if (dialog.open && mode === 'timer') refresh(); }, 1000);
  element('toolbox-generate').onclick = async () => {
    const input = value.value.trim();
    const button = element<HTMLButtonElement>('toolbox-generate');
    button.disabled = true;
    status.textContent = 'Gerando QR…';
    try {
      const response = await fetch('/api/ferramentas/qr', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compositor-tool': 'qr' }, body: JSON.stringify({ value: input }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Não foi possível gerar o QR.');
      generatedQR = { value: input, png: result.png };
      if (mode === 'qr') status.textContent = 'QR pronto para baixar ou projetar.';
    } catch (error) { status.textContent = error instanceof Error ? error.message : 'Não foi possível gerar o QR.'; }
    finally { button.disabled = false; refresh(); }
  };
  show.onclick = publishEventDraft;
  clear.onclick = fastClear.onclick = () => { send('overlay-clear'); };

  cancel.onclick = () => conversion?.abort();
  element<HTMLFormElement>('toolbox-convert-form').onsubmit = async event => {
    event.preventDefault();
    const file = element<HTMLInputElement>('toolbox-file').files?.[0];
    const preset = element<HTMLSelectElement>('toolbox-format').value;
    if (!file || conversion) return;
    const job = new AbortController();
    conversion = job;
    cancel.hidden = false;
    element('toolbox-result').hidden = true;
    status.textContent = 'Convertendo mídia…';
    refresh();
    const payload = new FormData();
    payload.append('file', file);
    try {
      const response = await fetch(`/api/ferramentas/conversor/${preset}`, {
        method: 'POST', headers: { 'x-compositor-tool': 'convert' }, body: payload, signal: job.signal,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Não foi possível converter o arquivo.');
      const download = element<HTMLAnchorElement>('toolbox-download');
      download.href = result.url;
      download.download = result.nome;
      const use = element('toolbox-use');
      use.hidden = typeof result.tipo !== 'string' || !result.tipo.startsWith('video/');
      use.onclick = () => {
        if (useVideo(result.url)) dialog.close();
        else status.textContent = 'Selecione um item do roteiro para usar o vídeo na prévia.';
      };
      element('toolbox-result').hidden = false;
      if (mode === 'convert') status.textContent = 'Cópia convertida na biblioteca.';
    } catch (error) {
      if (mode === 'convert') status.textContent = job.signal.aborted ? 'Conversão cancelada.' : error instanceof Error ? error.message : 'Erro na conversão.';
    } finally { conversion = null; cancel.hidden = true; refresh(); }
  };

  tab('notice');
  return {
    update(next: ShowState, connected: boolean) {
      state = next;
      const overlay = next.display !== 'black' ? next.overlay ?? null : null;
      online = connected;
      if (waiting && overlay && overlay.id !== active?.id) {
        waiting = false;
        status.textContent = 'Sobreposição no ar.';
      }
      if (!connected) waiting = false;
      if (!overlay && active && mode !== 'convert') status.textContent = 'Sobreposição retirada.';
      active = overlay;
      fastClear.hidden = !overlay;
      fastClear.disabled = !connected || !!next.outputLocked;
      liveView(overlay);
      if (dialog.open) refresh();
    },
    error(message: string) {
      if (!waiting) return false;
      waiting = false;
      status.textContent = message;
      refresh();
      return true;
    },
  };
}
