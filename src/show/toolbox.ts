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
        <button type="button" data-tool="convert" aria-pressed="false">Converter mídia</button>
      </nav>
      <section id="toolbox-overlay" class="toolbox-content">
        <div class="toolbox-fields">
          <label>Título<input id="toolbox-title" maxlength="64" placeholder="Ex. Encontro de jovens"></label>
          <label id="toolbox-body-label">Texto do aviso</label><textarea id="toolbox-body" aria-labelledby="toolbox-body-label" rows="3" maxlength="200"></textarea>
          <div id="toolbox-qr-controls" hidden><label>Link ou texto<input id="toolbox-value" maxlength="512" placeholder="https://"></label><div class="toolbox-actions"><button id="toolbox-generate" type="button">Gerar QR</button><a id="toolbox-qr-download" class="button" download="Compositor-Pro-QR.png" hidden>Baixar PNG</a></div></div>
          <div class="fields">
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
  let mode: 'notice' | 'qr' | 'convert' = 'notice';
  let active: OnAirOverlay | null = null;
  let generatedQR: { value: string; png: string } | null = null;
  let seq = 0;
  let previewKey = '';
  let state: ShowState | undefined;
  let waiting = false;
  let online = false;
  let converterReady = false;
  let conversion: AbortController | null = null;
  const drafts = new Map<'notice' | 'qr', OverlayDraft>();

  const draft = (): OverlayDraft => ({
    type: mode === 'qr' ? 'qr' : 'notice', title: title.value.trim(), body: body.value.trim(),
    value: value.value.trim(), position: position.value as OverlayDraft['position'], seconds: Number(duration.value),
  });

  function refresh() {
    const item = draft();
    const png = item.type === 'qr' && generatedQR && generatedQR.value === item.value ? generatedQR.png : undefined;
    qrDownload.hidden = !png;
    if (png) qrDownload.href = png;
    const valid = item.type === 'qr' ? !!png : !!(item.title || item.body);
    show.disabled = !online || waiting || !valid;
    clear.disabled = !online || !active;
    fastClear.disabled = !online;
    run.disabled = !converterReady || conversion !== null;
    const showing = dialog.open && mode !== 'convert';
    base(showing ? state?.item ?? null : null, showing ? state?.live ?? null : null,
      showing && state?.display === 'text' ? 'text' : 'background', state?.take);
    const key = showing && valid ? JSON.stringify([item.type, item.title, item.body, item.position, png]) : '';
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
    if (mode !== 'convert' && position.options.length) drafts.set(mode, draft());
    mode = next;
    element('toolbox-converter').hidden = next !== 'convert';
    element('toolbox-overlay').hidden = next === 'convert';
    element('toolbox-live-actions').hidden = next === 'convert';
    element('toolbox-qr-controls').hidden = next !== 'qr';
    element('toolbox-body-label').textContent = next === 'qr' ? 'Legenda opcional' : 'Texto do aviso';
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-tool]')) button.setAttribute('aria-pressed', String(button.dataset.tool === next));
    position.replaceChildren(...(next === 'qr' ? [new Option('Canto inferior direito', 'right'), new Option('Centro', 'center')] :
      [new Option('Faixa inferior', 'lower'), new Option('Faixa superior', 'upper'), new Option('Centro', 'center')]));
    if (next !== 'convert') {
      const saved = drafts.get(next);
      title.value = saved?.title ?? '';
      body.value = saved?.body ?? '';
      if (next === 'qr') value.value = saved?.value ?? '';
      duration.value = String(saved?.seconds ?? 0);
      if (saved) position.value = saved.position;
    }
    status.textContent = next === 'convert' && conversion ? 'Convertendo mídia…' : '';
    if (next === 'convert' && !conversion) void checkConverter();
    refresh();
  }

  element('toolbox-open').onclick = () => { dialog.showModal(); refresh(); };
  element('toolbox-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { base(null, null, 'black'); previewKey = ''; preview(null); });
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-tool]')) button.onclick = () => tab(button.dataset.tool as typeof mode);
  [title, body, value, duration, position].forEach(field => field.addEventListener('input', refresh));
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
  show.onclick = () => {
    waiting = send('overlay-show', { overlay: draft() });
    status.textContent = waiting ? 'Enviando ao telão…' : 'Conexão indisponível.';
    refresh();
  };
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
