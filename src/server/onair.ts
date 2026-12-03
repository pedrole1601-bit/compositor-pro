import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Express, Request } from 'express';
import QRCode from 'qrcode';
import type { OnAirOverlay, OverlayDraft } from '../shared/onair.js';

async function makeQR(value: unknown): Promise<string> {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value.trim(), 'utf8') > 512) {
    throw new Error('Informe um link ou texto de até 512 bytes para o QR.');
  }
  return QRCode.toDataURL(value.trim(), { width: 512, margin: 4, errorCorrectionLevel: 'M' });
}

export async function buildOverlay(body: OverlayDraft): Promise<OnAirOverlay> {
  if (!body || (body.type !== 'notice' && body.type !== 'qr') || typeof body.title !== 'string' || body.title.length > 64 ||
      typeof body.body !== 'string' || body.body.length > 200 || !Number.isInteger(body.seconds) ||
      (body.seconds !== 0 && (body.seconds < 5 || body.seconds > 180))) {
    throw new Error('Revise título, texto e duração da sobreposição.');
  }
  const positions = body.type === 'qr' ? ['right', 'center'] : ['lower', 'upper', 'center'];
  if (!positions.includes(body.position)) throw new Error('Escolha uma posição válida para o telão.');
  const title = body.title.trim();
  const text = body.body.trim();
  if (body.type === 'notice' && !title && !text) throw new Error('Escreva um título ou texto para o aviso.');
  const png = body.type === 'qr' ? await makeQR(body.value) : undefined;
  return {
    id: randomUUID(), type: body.type, title, body: text, position: body.position,
    expiresAt: body.seconds ? Date.now() + body.seconds * 1000 : null, png,
  };
}

export function setupQRTool(app: Express, access: (req: Request) => boolean): void {
  app.post('/api/ferramentas/qr', (req, res, next) => {
    if (!access(req)) return res.sendStatus(404);
    if ((req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) || req.get('x-compositor-tool') !== 'qr') return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    express.json({ limit: '4kb' })(req, res, error => {
      if (error) return res.status(error.status === 413 ? 413 : 400).json({ error: 'Dados do QR inválidos ou muito grandes.' });
      next();
    });
  }, async (req, res) => {
    try { res.json({ png: await makeQR(req.body?.value) }); }
    catch (error) { res.status(422).json({ error: error instanceof Error ? error.message : 'Não foi possível gerar o QR.' }); }
  });
}
