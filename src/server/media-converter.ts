import type { Express, Request } from 'express';
import multer from 'multer';
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_UPLOAD = 512 * 1024 * 1024;
const MAX_OUTPUT = 1024 * 1024 * 1024;
const PRESETS = ['mp4-1080', 'mp4-720', 'webm-720', 'png', 'jpg'] as const;
type Preset = (typeof PRESETS)[number];

type InputKind = 'mov' | 'matroska' | 'avi' | 'png_pipe' | 'jpeg_pipe' | 'webp_pipe' | 'gif';
type DetectedInput = { kind: InputKind; mime: string; video: boolean };

function detectInput(buffer: Buffer): DetectedInput | undefined {
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    return { kind: 'mov', mime: 'video/mp4', video: true };
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'AVI ') {
    return { kind: 'avi', mime: 'video/x-msvideo', video: true };
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
    const header = buffer.toString('latin1', 0, Math.min(buffer.length, 4096));
    if (header.includes('webm')) return { kind: 'matroska', mime: 'video/webm', video: true };
    if (header.includes('matroska')) return { kind: 'matroska', mime: 'video/x-matroska', video: true };
    return undefined;
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { kind: 'png_pipe', mime: 'image/png', video: false };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: 'jpeg_pipe', mime: 'image/jpeg', video: false };
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { kind: 'webp_pipe', mime: 'image/webp', video: false };
  }
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6))) {
    return { kind: 'gif', mime: 'image/gif', video: false };
  }
  return undefined;
}

function presetArgs(preset: Preset): { extension: string; mime: string; args: string[]; video: boolean } {
  const scale720 = "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
  const scale1080 = "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
  switch (preset) {
    case 'mp4-1080': return { extension: 'mp4', mime: 'video/mp4', video: true, args: ['-vf', scale1080, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', '22', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'] };
    case 'mp4-720': return { extension: 'mp4', mime: 'video/mp4', video: true, args: ['-vf', scale720, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', '23', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'] };
    case 'webm-720': return { extension: 'webm', mime: 'video/webm', video: true, args: ['-vf', scale720, '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-c:a', 'libopus', '-b:a', '128k'] };
    case 'png': return { extension: 'png', mime: 'image/png', video: false, args: ['-frames:v', '1', '-an', '-c:v', 'png'] };
    case 'jpg': return { extension: 'jpg', mime: 'image/jpeg', video: false, args: ['-frames:v', '1', '-an', '-c:v', 'mjpeg', '-q:v', '2'] };
  }
}

function runVersionCheck(): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ChildProcessWithoutNullStreams;
    try { child = spawn('ffmpeg', ['-version'], { shell: false, windowsHide: true, stdio: 'pipe' }); }
    catch { resolve(false); return; }
    let settled = false;
    const done = (available: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(available);
    };
    const timer = setTimeout(() => { child.kill(); done(false); }, 2500);
    child.once('error', () => done(false));
    child.once('close', (code) => done(code === 0));
  });
}

export function setupMediaConverter(app: Express, dataPath: string, access: (req: Request) => boolean): void {
  const stagingDir = path.resolve(dataPath, 'upload-staging');
  const uploadsDir = path.resolve(dataPath, 'uploads');
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, stagingDir),
      filename: (req, _file, cb) => {
        const filename = `convert-${randomUUID()}.part`;
        (req as Request & { converterStaging?: string }).converterStaging = path.join(stagingDir, filename);
        cb(null, filename);
      },
    }),
    limits: { fileSize: MAX_UPLOAD, files: 1, fields: 0, parts: 1 },
  }).single('file');

  let availableCache: { until: number; value: boolean } | undefined;
  let checking: Promise<boolean> | undefined;
  let activeJob = false;

  app.get('/api/ferramentas/conversor', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin && (!host || origin !== `${req.protocol}://${host}`)) return res.status(403).json({ error: 'Origem inválida' });
    if (!access(req)) return res.status(403).json({ error: 'Acesso negado' });
    if (availableCache && availableCache.until > Date.now()) return res.json({ available: availableCache.value });
    checking ??= runVersionCheck().finally(() => { checking = undefined; });
    const available = await checking;
    availableCache = { value: available, until: Date.now() + 30_000 };
    return res.json({ available });
  });

  app.post('/api/ferramentas/conversor/:preset', (req, res) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin && (!host || origin !== `${req.protocol}://${host}`)) return res.status(403).json({ error: 'Origem inválida' });
    if (req.get('x-compositor-tool') !== 'convert') return res.status(403).json({ error: 'Cabeçalho da ferramenta inválido' });
    if (!access(req)) return res.status(403).json({ error: 'Acesso negado' });
    const presetName = req.params.preset;
    if (!PRESETS.includes(presetName as Preset)) return res.status(400).json({ error: 'Preset inválido' });
    if (activeJob) return res.status(429).json({ error: 'Conversor ocupado; tente novamente em instantes' });

    activeJob = true;
    let stagingFile: string | undefined;
    let outputTemp: string | undefined;
    let child: ChildProcess | undefined;
    let requestAborted = false;
    let sizeLimitHit = false;
    let processTimedOut = false;
    const clean = async () => {
      stagingFile ??= (req as Request & { converterStaging?: string }).converterStaging;
      if (stagingFile) await rm(stagingFile, { force: true }).catch(() => undefined);
      if (outputTemp) await rm(outputTemp, { force: true }).catch(() => undefined);
    };
    req.once('aborted', () => {
      requestAborted = true;
      child?.kill();
      void clean();
    });

    void (async () => {
      try {
        await mkdir(stagingDir, { recursive: true });
        await mkdir(uploadsDir, { recursive: true });
        const available = availableCache?.until && availableCache.until > Date.now()
          ? availableCache.value
          : await runVersionCheck();
        availableCache = { value: available, until: Date.now() + 30_000 };
        if (!available) {
          if (!res.headersSent) res.status(503).json({ error: 'FFmpeg não está disponível neste computador' });
          return;
        }

        await new Promise<void>((resolve, reject) => upload(req, res, (error) => error ? reject(error) : resolve()));
        stagingFile = (req.file as Express.Multer.File | undefined)?.path;
        if (!stagingFile) throw new Error('Envie um arquivo no campo file');
        if (req.file!.size > MAX_UPLOAD) throw new Error('Arquivo excede o limite de 512 MiB');
        res.once('close', () => {
          if (!res.writableEnded) {
            requestAborted = true;
            child?.kill();
            void clean();
          }
        });
        const signature = await new Promise<Buffer>((resolve, reject) => {
          const chunks: Buffer[] = [];
          let size = 0;
          const stream = createReadStream(stagingFile!, { start: 0, end: 4095 });
          stream.on('data', (chunk: Buffer | string) => {
            const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(data);
            size += data.length;
          });
          stream.once('error', reject);
          stream.once('end', () => resolve(Buffer.concat(chunks, size)));
        });
        const detected = detectInput(signature);
        if (!detected) throw new Error('Formato não suportado. Use MP4/MOV, MKV/WebM, AVI, PNG, JPEG, WebP ou GIF');
        const preset = presetArgs(presetName as Preset);
        if (preset.video && !detected.video) throw new Error('Este preset aceita apenas arquivos de vídeo');

        const id = randomUUID();
        const finalName = `convertido-${id}.${preset.extension}`;
        outputTemp = path.join(uploadsDir, `.convertido-${id}.tmp.${preset.extension}`);
        const args = [
          '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
          '-protocol_whitelist', 'file', '-format_whitelist', detected.kind,
          ...(detected.kind === 'mov' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []),
          '-f', detected.kind, '-threads', '1', '-filter_threads', '1', '-i', stagingFile,
          '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn', '-threads', '2',
          ...preset.args, '-fs', String(MAX_OUTPUT), outputTemp,
        ];
        const process = spawn('ffmpeg', args, { shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
        child = process;
        const timeout = setTimeout(() => { processTimedOut = true; child?.kill(); }, 10 * 60_000);
        const outputMonitor = setInterval(() => {
          if (!outputTemp) return;
          void stat(outputTemp).then((info) => {
            if (info.size >= MAX_OUTPUT) {
              sizeLimitHit = true;
              child?.kill();
            }
          }).catch(() => undefined);
        }, 100);
        const exitCode = await new Promise<number | null>((resolve, reject) => {
          process.once('error', reject);
          process.once('close', resolve);
        }).finally(() => { clearTimeout(timeout); clearInterval(outputMonitor); });
        if (requestAborted) return;
        if (processTimedOut) throw new Error('A conversão excedeu o tempo limite de 10 minutos');
        if (sizeLimitHit) throw new Error('A saída excedeu o limite de 1 GiB');
        if (exitCode !== 0) throw new Error('FFmpeg não conseguiu converter este arquivo');
        const info = await stat(outputTemp);
        if (!info.size || info.size >= MAX_OUTPUT) throw new Error('A saída está vazia ou excede o limite de 1 GiB');
        const outputHeader = await new Promise<Buffer>((resolve, reject) => {
          const chunks: Buffer[] = [];
          const stream = createReadStream(outputTemp!, { start: 0, end: 15 });
          stream.on('data', (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
          stream.once('error', reject);
          stream.once('end', () => resolve(Buffer.concat(chunks)));
        });
        const validOutput = preset.extension === 'mp4'
          ? outputHeader.length >= 8 && outputHeader.toString('ascii', 4, 8) === 'ftyp'
          : preset.extension === 'webm'
            ? outputHeader.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
            : preset.extension === 'png'
              ? outputHeader.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
              : outputHeader[0] === 0xff && outputHeader[1] === 0xd8 && outputHeader[2] === 0xff;
        if (!validOutput) throw new Error('A conversão não gerou um arquivo de saída válido');
        await rename(outputTemp, path.join(uploadsDir, finalName));
        outputTemp = undefined;
        res.json({ url: `/uploads/${finalName}`, nome: finalName, tipo: preset.mime, tamanho: info.size });
      } catch (error) {
        if (!res.headersSent && !requestAborted) {
          const errMsg = error instanceof Error ? error.message : '';
          const publicMessages = new Set([
            'Envie um arquivo no campo file',
            'Arquivo excede o limite de 512 MiB',
            'Formato não suportado. Use MP4/MOV, MKV/WebM, AVI, PNG, JPEG, WebP ou GIF',
            'Este preset aceita apenas arquivos de vídeo',
            'A conversão excedeu o tempo limite de 10 minutos',
            'A saída excedeu o limite de 1 GiB',
            'A saída está vazia ou excede o limite de 1 GiB',
            'A conversão não gerou um arquivo de saída válido',
            'FFmpeg não conseguiu converter este arquivo',
          ]);
          const message = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE'
            ? 'Arquivo excede o limite de 512 MiB'
            : publicMessages.has(errMsg) ? errMsg : 'Falha ao converter arquivo';
          res.status(error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: message });
        }
      } finally {
        child?.kill();
        await clean();
        activeJob = false;
      }
    })();
  });
}
