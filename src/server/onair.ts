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
  if (!body || !['notice', 'qr', 'timer', 'score', 'testscreen'].includes(body.type) || typeof body.title !== 'string' || body.title.length > 64 ||
      typeof body.body !== 'string' || body.body.length > 200 || !Number.isInteger(body.seconds) ||
      ((body.type === 'notice' || body.type === 'qr') && body.seconds !== 0 && (body.seconds < 5 || body.seconds > 180)) ||
      ((body.type === 'score' || body.type === 'testscreen') && body.seconds !== 0)) {
    throw new Error('Revise título, texto e duração da sobreposição.');
  }
  const positions = body.type === 'qr' ? ['right', 'center'] : ['lower', 'upper', 'center'];
  if (!positions.includes(body.position)) throw new Error('Escolha uma posição válida para o telão.');
  const title = body.title.trim();
  const text = body.body.trim();
  if (body.type === 'notice' && !title && !text) throw new Error('Escreva um título ou texto para o aviso.');
  if (body.type === 'timer') {
    if (!['countdown', 'stopwatch', 'clock'].includes(body.timerMode) || typeof body.running !== 'boolean' ||
        !Number.isFinite(body.elapsedMs) || body.elapsedMs < 0 || body.elapsedMs > 7 * 24 * 60 * 60 * 1000 ||
        (body.timerMode === 'countdown' && (!Number.isInteger(body.seconds) || body.seconds < 1 || body.seconds > 86400))) {
      throw new Error('Revise o modo e o valor do cronômetro.');
    }
  }
  if (body.type === 'score' && (typeof body.teamA !== 'string' || !body.teamA.trim() || body.teamA.length > 32 ||
      typeof body.teamB !== 'string' || !body.teamB.trim() || body.teamB.length > 32 ||
      !Number.isInteger(body.scoreA) || body.scoreA < 0 || body.scoreA > 999 || !Number.isInteger(body.scoreB) || body.scoreB < 0 || body.scoreB > 999)) {
    throw new Error('Revise os nomes e a pontuação (0 a 999).');
  }
  const png = body.type === 'qr' ? await makeQR(body.value) : undefined;
  return {
    id: randomUUID(), type: body.type, title, body: text, position: body.position,
    expiresAt: body.type === 'notice' || body.type === 'qr' ? (body.seconds ? Date.now() + body.seconds * 1000 : null) : null, png,
    ...(body.type === 'timer' ? { timerMode: body.timerMode, running: body.running, startedAt: body.running ? Date.now() : null, elapsedMs: body.elapsedMs, seconds: body.seconds } : {}),
    ...(body.type === 'score' ? { teamA: body.teamA.trim(), teamB: body.teamB.trim(), scoreA: body.scoreA, scoreB: body.scoreB } : {}),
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
