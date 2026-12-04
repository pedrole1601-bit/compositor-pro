/// <reference types="vite/client" />
import { AnnotationMode, getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;
const assets = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/assets/pdf/';
const megabyte = 1024 ** 2;

export async function powerpointAsPdf(file: File, signal: AbortSignal): Promise<File> {
  if (!/\.pptx$/i.test(file.name) || file.size > 80 * megabyte) throw new Error('Escolha um arquivo .pptx de até 80 MB.');
  const body = new FormData();
  body.append('file', file);
  const response = await fetch('/api/biblioteca/powerpoint', {
    method: 'POST', body, signal, headers: { 'x-compositor-tool': 'powerpoint' },
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error ?? 'Não foi possível converter o PowerPoint. Experimente exportar para PDF.');
  }
  const pdf = await response.blob();
  return new File([pdf], file.name.replace(/\.pptx$/i, '.pdf'), { type: 'application/pdf' });
}

export async function importPdf(file: File, progress: (message: string, saving?: boolean) => void, signal: AbortSignal): Promise<{ id: string; pages: number }> {
  if (!/\.pdf$/i.test(file.name) || file.size > 80 * megabyte) throw new Error('Escolha um PDF de até 80 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const loading = getDocument({
    data: bytes, enableXfa: false, stopAtErrors: true,
    cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/`,
    iccUrl: `${assets}iccs/`, wasmUrl: `${assets}wasm/`,
    maxImageSize: 32_000_000, canvasMaxAreaInBytes: 32 * megabyte,
  });
  const canvas = document.createElement('canvas');
  let cleanup: Promise<void> | undefined;
  const stop = () => cleanup ??= loading.destroy().catch(() => {});
  const onAbort = () => { void stop(); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const pdf = await loading.promise;
    if (!pdf.numPages || pdf.numPages > 40) throw new Error('Use um PDF com até 40 páginas.');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Não foi possível preparar as imagens das páginas.');
    const body = new FormData();
    const title = file.name.replace(/\.pdf$/i, '').trim().slice(0, 80) || 'Apresentação importada';
    body.append('title', title);
    for (let index = 1; index <= pdf.numPages; index += 1) {
      signal.throwIfAborted();
      progress(`Preparando página ${index} de ${pdf.numPages}…`);
      const page = await pdf.getPage(index);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(1920 / size.width, 1080 / size.height) });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const render = page.render({ canvas, canvasContext: context, viewport, annotationMode: AnnotationMode.DISABLE, background: '#fff' });
      await render.promise;
      let image = await jpeg(canvas, .94);
      if (image.size > 2 * megabyte) image = await jpeg(canvas, .84);
      if (image.size > 2 * megabyte) throw new Error(`A página ${index} ficou grande demais.`);
      body.append('pages', image, `pagina-${index}.jpg`);
      page.cleanup();
    }
    signal.throwIfAborted();
    progress('Salvando a apresentação na Biblioteca…', true);
    const response = await fetch('/api/biblioteca/pdf', { method: 'POST', body, signal, headers: { 'x-compositor-tool': 'pdf-slides' } });
    const result = await response.json();
    if (!response.ok || typeof result.id !== 'string') throw new Error(result.error ?? 'Não foi possível salvar as páginas.');
    return result;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && /PasswordException/.test(error.name)) throw new Error('Abra uma cópia do PDF sem senha e tente novamente.');
    if (error instanceof Error && /PDFException|ResponseException/.test(error.name)) throw new Error('O PDF está danificado ou não pôde ser lido.');
    throw error;
  } finally {
    signal.removeEventListener('abort', onAbort);
    canvas.width = canvas.height = 0;
    await stop();
  }
}

function jpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Não foi possível gerar a imagem da página.'));
  }, 'image/jpeg', quality));
}
