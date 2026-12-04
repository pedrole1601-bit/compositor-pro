import { randomBytes } from 'node:crypto';
import { linkSync, mkdirSync, rmSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Express } from 'express';
import multer from 'multer';
import { defaultLook } from '../shared/show.js';
import type { ShowItem } from '../shared/show.js';
import { isValidPageImage } from './rundown-package.js';

export function setupPdfSlides(app: Express, dataPath: string, isLocal: (request: IncomingMessage) => boolean,
  saveDeck: (title: string, item: ShowItem) => string) {
  const staging = path.join(dataPath, 'upload-staging');
  const uploads = path.join(dataPath, 'uploads');
  mkdirSync(staging, { recursive: true });
  const receive = multer({
    storage: multer.diskStorage({
      destination: staging,
      filename: (_request, _file, callback) => callback(null, `pagina-${randomBytes(16).toString('hex')}.jpg`),
    }),
    limits: { files: 40, fileSize: 2 * 1024 ** 2, fields: 1, fieldSize: 512, parts: 42 },
  }).array('pages', 40);
  let importing = false;

  app.post('/api/biblioteca/pdf', (req, res) => {
    if (!isLocal(req)) return res.sendStatus(404);
    if (req.get('x-compositor-tool') !== 'pdf-slides' || req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return res.sendStatus(403);
    if (importing) return res.status(409).json({ error: 'Já há um PDF sendo importado.' });
    importing = true;
    receive(req, res, error => {
      const pages = Array.isArray(req.files) ? req.files : [];
      const placed: string[] = [];
      let committed = false;
      try {
        if (res.destroyed) return;
        if (error) {
          if (typeof error.code === 'string' && error.code.startsWith('LIMIT_')) return res.status(413).json({ error: 'Use até 40 páginas de até 2 MB cada.' });
          throw error;
        }
        const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
        if (!title || title.length > 80 || !pages.length || pages.some(page => page.mimetype !== 'image/jpeg' || !isValidPageImage(page.path))) {
          return res.status(422).json({ error: 'Não foi possível importar as páginas deste PDF.' });
        }
        mkdirSync(uploads, { recursive: true });
        const slides = pages.map((page, index) => {
          const destination = path.join(uploads, page.filename);
          linkSync(page.path, destination);
          placed.push(destination);
          return { label: `Página ${index + 1}`, text: '', beat: null, image: `/uploads/${page.filename}` };
        });
        const id = saveDeck(title, {
          id: randomBytes(12).toString('hex'), kind: 'cena', title, slides, reference: '', bpm: 80,
          look: { ...defaultLook, background: 'paginas', shade: 0, effect: 'corte' },
        });
        committed = true;
        return res.status(201).json({ id, pages: slides.length });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        return res.status(code === 'ENOSPC' ? 507 : code ? 500 : 422).json({
          error: code === 'ENOSPC' ? 'Espaço insuficiente para importar as páginas.' : code ? 'Não foi possível gravar as páginas.' :
            error instanceof Error ? error.message : 'Não foi possível importar as páginas.',
        });
      } finally {
        importing = false;
        for (const candidate of [...pages.map(page => page.path), ...(committed ? [] : placed)]) {
          try { rmSync(candidate, { force: true }); } catch { /* leave the existing library intact */ }
        }
      }
    });
  });
}
