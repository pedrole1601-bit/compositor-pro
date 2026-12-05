import { createHash } from 'node:crypto';
import { createReadStream, linkSync, lstatSync, mkdirSync } from 'node:fs';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Express, Request } from 'express';
import multer from 'multer';
import type { ShowItem } from '../shared/show.js';
import type { Scene, Resolution } from '../shared/types.js';
import { exportRundown, getPageImageName, inspectMedia, stageRundown } from './rundown-package.js';

export function setupRundownRoutes(app: Express, dataPath: string, access: (req: Request) => boolean, hooks: {
  library: () => ShowItem[];
  canImport: (revision: number) => string | null;
  commit: (library: ShowItem[], revision: number, scenes?: Scene[]) => void;
  parse: (value: unknown) => ShowItem[];
  sceneCatalog?: { list: () => Scene[]; resolution: () => Resolution; parse: (value: unknown) => Scene[] };
}): void {
  const uploads = path.join(dataPath, 'uploads');
  const incoming = path.join(dataPath, 'upload-staging');
  mkdirSync(incoming, { recursive: true });
  const receive = multer({ dest: incoming, limits: { files: 1, fields: 0, fileSize: 2 * 1024 ** 3 + 2 * 1024 ** 2 } }).single('file');
  let importing = false;

  app.use('/api/roteiro', (req, res, next) => {
    if (!access(req)) return res.sendStatus(404);
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/roteiro/verificacao', (_req, res) => res.json(inspectMedia(hooks.library(), uploads, hooks.sceneCatalog)));

  app.get('/api/roteiro/pacote', async (_req, res) => {
    const library = hooks.library();
    const { missing } = inspectMedia(library, uploads, hooks.sceneCatalog);
    if (missing.length) return res.status(409).json({ error: 'Há cenas ou mídias ausentes ou inválidas. Confira em Preparar pacote.', missing });
    if (!library.length) return res.status(409).json({ error: 'Adicione itens ao roteiro para exportar.' });
    try {
      const archive = await exportRundown(library, uploads, hooks.sceneCatalog);
      res.attachment('Compositor-Pro-evento.cpro').type('application/zip');
      await pipeline(archive, res);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) res.status(422).json({ error: error instanceof Error ? error.message : 'Não foi possível exportar o roteiro.' });
    }
  });

  app.post('/api/roteiro/pacote', (req, res) => {
    const header = req.get('x-roteiro-revisao');
    if (!header || !/^\d{1,10}$/.test(header)) return res.status(400).json({ error: 'Informe a revisão atual do roteiro.' });
    const revision = Number(header);
    const conflict = hooks.canImport(revision);
    if (conflict || importing) return res.status(409).json({ error: conflict ?? 'Já existe uma importação em andamento.' });
    importing = true;
    receive(req, res, async error => {
      const file = req.file?.path;
      const added: string[] = [];
      let directory: string | undefined;
      let committed = false;
      async function finish(status?: number, payload?: object): Promise<void> {
        const cleanup = (target: string, recursive = false) => rm(target, { force: true, recursive }).catch(() => {});
        await Promise.all([...(committed ? [] : added.map(file => cleanup(file))), ...(file ? [cleanup(file)] : []), ...(directory ? [cleanup(directory, true)] : [])]);
        importing = false;
        if (status && !res.headersSent && !res.destroyed) res.status(status).json(payload);
      }
      try {
        if (error?.code === 'LIMIT_FILE_SIZE') return await finish(413, { error: 'O pacote excede o limite de 2 GB.' });
        if (error || !file) return await finish(400, { error: 'Selecione um pacote do Compositor Pro.' });
        directory = await mkdtemp(path.join(incoming, 'roteiro-'));
        const archive = path.join(directory, 'package.zip');
        await rename(file, archive);
        const { library, media, scenes = [] } = await stageRundown(archive, directory, hooks.parse, hooks.sceneCatalog);
        mkdirSync(uploads, { recursive: true });
        const assets = [];
        for (const item of media) {
          const name = `pacote-${item.sha256}${path.extname(item.name).toLowerCase()}`;
          const destination = path.join(uploads, name);
          let existing = false;
          try {
            if (!lstatSync(destination).isFile()) throw new Error('Há um conflito na biblioteca de mídias.');
            const hash = createHash('sha256');
            for await (const chunk of createReadStream(destination)) hash.update(chunk);
            if (hash.digest('hex') !== item.sha256) throw new Error('Há uma mídia local alterada. Resolva o conflito na biblioteca antes de importar.');
            existing = true;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
          assets.push({ ...item, destination, importedName: name, existing });
        }
        if (res.destroyed) return await finish();
        const stale = hooks.canImport(revision);
        if (stale) return await finish(409, { error: stale });

        const urls = new Map<string, string>();
        const placed = new Set<string>();
        for (const asset of assets) {
          if (!placed.has(asset.destination)) {
            try { linkSync(asset.file, asset.destination); added.push(asset.destination); }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !asset.existing) throw error; }
            placed.add(asset.destination);
          }
          urls.set(`/uploads/${asset.name.toLowerCase()}`, `/uploads/${asset.importedName}`);
        }
        const restored = library.map(item => {
          const video = urls.get(item.look.video.toLowerCase());
          if (item.look.background === 'video' && !video) throw new Error('O pacote tem referências de vídeo incompletas.');
          const layers = item.look.layers?.map(layer => {
            if (!layer.media) return { ...layer };
            const media = urls.get(layer.media.toLowerCase());
            if (!media) throw new Error('O pacote tem referências de camada incompletas.');
            return { ...layer, media };
          });
          const slides = item.slides.map(slide => {
            if (slide.image === undefined) return { ...slide };
            const name = getPageImageName(slide.image);
            const image = name ? urls.get(`/uploads/${name.toLowerCase()}`) : undefined;
            if (!image) throw new Error('O pacote tem referências de páginas incompletas.');
            return { ...slide, image };
          });
          return {
            ...item,
            look: { ...item.look, video: video ?? '', ...(layers ? { layers } : {}) },
            slides,
          };
        });
        const restoredScenes = scenes.map(scene => ({ ...scene, frames: scene.frames.map(frame => {
          if ((frame.tipo !== 'imagem' && frame.tipo !== 'video') || !frame.fonte.startsWith('/uploads/')) return frame;
          const fonte = urls.get(frame.fonte.toLowerCase());
          if (!fonte) throw new Error('O pacote tem referências de cena incompletas.');
          return { ...frame, fonte };
        }) }));
        hooks.commit(restored, revision, restoredScenes);
        committed = true;
        const videos = [...placed].filter(name => /\.(?:mp4|webm)$/i.test(name)).length;
        await finish(200, { items: restored.length, videos, scenes: restoredScenes.length, images: placed.size - videos });
      } catch (error) {
        const ioError = (error as NodeJS.ErrnoException).code;
        await finish(ioError === 'ENOSPC' ? 507 : ioError ? 500 : 422, {
          error: ioError === 'ENOSPC' ? 'Espaço insuficiente para importar o roteiro.' : ioError ? 'Falha ao ler ou gravar o pacote.' : error instanceof Error ? error.message : 'Pacote inválido.',
        });
      }
    });
  });
}
