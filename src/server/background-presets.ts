import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync, mkdirSync, statSync, rmSync, lstatSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Express, Request } from 'express';
import { generated } from '../shared/show.js';
import type { Generated } from '../shared/show.js';
import type { BackgroundPreset, BackgroundRecipe } from '../shared/background-presets.js';
import type { BackgroundLayer } from '../shared/background-presets.js';

const toolHeader = 'background-presets';
const isRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
export function parseBackgroundRecipe(value: unknown): BackgroundRecipe {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Receita de fundo inválida.');
  const v = value as Record<string, unknown>;
  const allowed = new Set(['background', 'color', 'accentColor', 'intensity', 'vignette', 'grain', 'speed', 'shade', 'seed', 'patternScale', 'patternAngle', 'layers']);
  if (Object.keys(v).some(key => !allowed.has(key)) || typeof v.background !== 'string' || !Object.hasOwn(generated, v.background) ||
      typeof v.color !== 'string' || !/^#[\da-f]{6}$/i.test(v.color) || !isRange(v.speed, 0.25, 3) || !isRange(v.shade, 0, 85) ||
      (v.accentColor !== undefined && (typeof v.accentColor !== 'string' || !/^#[\da-f]{6}$/i.test(v.accentColor))) ||
      (v.intensity !== undefined && !isRange(v.intensity, 10, 100)) || (v.vignette !== undefined && !isRange(v.vignette, 0, 100)) ||
      (v.grain !== undefined && !isRange(v.grain, 0, 100)) || (v.seed !== undefined && (!Number.isInteger(v.seed) || !isRange(v.seed, 0, 999))) ||
      (v.patternScale !== undefined && !isRange(v.patternScale, 50, 200)) || (v.patternAngle !== undefined && !isRange(v.patternAngle, -180, 180))) {
    throw new Error('Confira os campos e limites da receita de fundo.');
  }
  if (v.layers !== undefined) parseBackgroundLayers(v.layers);
  return v as BackgroundRecipe;
}

const layerKinds = ['color', 'gradient', 'pattern', 'image', 'video'] as const;
const blends = ['normal', 'screen', 'multiply', 'overlay', 'lighten', 'plus-lighter'] as const;
const motions = ['none', 'drift', 'pulse', 'rotate'] as const;
const layerKeys = new Set(['id', 'name', 'kind', 'visible', 'opacity', 'blend', 'x', 'y', 'scale', 'rotation', 'speed', 'motion', 'blur', 'color', 'accentColor', 'pattern', 'media', 'seed']);
export function parseBackgroundLayers(value: unknown): BackgroundLayer[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) throw new Error('Use de 1 a 6 camadas de fundo.');
  const ids = new Set<string>();
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Camada de fundo inválida.');
    const layer = raw as Record<string, unknown>;
    if (Object.keys(layer).some(key => !layerKeys.has(key)) || typeof layer.id !== 'string' || !/^[\w-]{1,80}$/.test(layer.id) || ids.has(layer.id) ||
        typeof layer.name !== 'string' || !layer.name.trim() || layer.name.length > 80 || !layerKinds.includes(layer.kind as typeof layerKinds[number]) ||
        typeof layer.visible !== 'boolean' || !isRange(layer.opacity, 0, 100) || !blends.includes(layer.blend as typeof blends[number]) ||
        !isRange(layer.x, -100, 100) || !isRange(layer.y, -100, 100) || !isRange(layer.scale, 10, 300) ||
        !isRange(layer.rotation, -180, 180) || !isRange(layer.speed, 0, 3) || !motions.includes(layer.motion as typeof motions[number]) ||
        !isRange(layer.blur, 0, 40) || typeof layer.color !== 'string' || !/^#[\da-f]{6}$/i.test(layer.color) ||
        typeof layer.accentColor !== 'string' || !/^#[\da-f]{6}$/i.test(layer.accentColor) || typeof layer.pattern !== 'string' || !Object.hasOwn(generated, layer.pattern) ||
        typeof layer.media !== 'string' || !Number.isInteger(layer.seed) || !isRange(layer.seed, 0, 999)) throw new Error('Confira os campos e limites da camada de fundo.');
    ids.add(layer.id);
    const media = layer.media as string;
    if (layer.kind === 'image' ? !/^\/uploads\/[\w.-]{1,220}\.(?:jpg|jpeg|png|webp)$/i.test(media) :
        layer.kind === 'video' ? !/^\/uploads\/[\w.-]{1,220}\.(?:mp4|webm)$/i.test(media) : media !== '') throw new Error('A mídia da camada deve ser local e compatível com seu tipo.');
    return layer as unknown as BackgroundLayer;
  });
}
function parsePresets(value: unknown): BackgroundPreset[] {
  if (!Array.isArray(value) || value.length > 200) throw new Error('Catálogo de fundos inválido.');
  const ids = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^[\w-]{1,80}$/.test(item.id) || ids.has(item.id) ||
        typeof item.title !== 'string' || !item.title.trim() || item.title.length > 80) throw new Error('Preset de fundo inválido.');
    ids.add(item.id);
    return { id: item.id, title: item.title.trim(), recipe: parseBackgroundRecipe(item.recipe) };
  });
}
export function setupBackgroundPresetRoutes(app: Express, dataPath: string, isLocal: (req: Request) => boolean): void {
  const file = path.join(dataPath, 'fundos.json');
  const validateMedia = (presets: BackgroundPreset[]) => {
    for (const preset of presets) for (const layer of preset.recipe.layers ?? []) if (layer.media) {
      const name = layer.media.slice('/uploads/'.length);
      const target = path.resolve(dataPath, 'uploads', name);
      if (path.dirname(target) !== path.resolve(dataPath, 'uploads')) throw new Error('Caminho de mídia inválido.');
      try { const st = lstatSync(target); if (!st.isFile() || st.isSymbolicLink()) throw new Error('Mídia da camada indisponível.'); }
      catch { throw new Error('Mídia da camada indisponível.'); }
    }
  };
  const read = (): BackgroundPreset[] => {
    try {
      if (statSync(file).size > 2_500_000) throw new Error('Catálogo de fundos excede o limite.');
      return parsePresets(JSON.parse(readFileSync(file, 'utf8')));
    }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  };
  const write = (presets: BackgroundPreset[]) => {
    mkdirSync(dataPath, { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(presets), { flag: 'wx', flush: true });
    try { renameSync(temp, file); }
    catch (error) {
      try { rmSync(temp, { force: true }); } catch { /* keep the original write error */ }
      throw error;
    }
  };
  app.use('/api/fundos', (req, res, next) => {
    if (!isLocal(req)) return res.sendStatus(404);
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return res.sendStatus(403);
    if (req.method !== 'GET' && req.headers['x-compositor-tool'] !== toolHeader) return res.sendStatus(403);
    if ((req.method === 'POST' || req.method === 'PUT') && !req.is('application/json')) return res.sendStatus(415);
    res.set('Cache-Control', 'no-store'); next();
  });
  app.get('/api/fundos', (_req, res, next) => { try { res.json({ presets: read() }); } catch (e) { next(e); } });
  const save = (replace: boolean) => (req: Request, res: import('express').Response) => {
    try {
      if (!req.body || typeof req.body.title !== 'string' || !req.body.title.trim() || req.body.title.length > 80 || JSON.stringify(req.body).length > 12000) throw new Error('Confira o título do preset e o tamanho da receita.');
      const presets = read();
      const id = replace ? String(req.params.id) : randomUUID();
      const index = presets.findIndex(preset => preset.id === id);
      if (replace && index < 0) return res.sendStatus(404);
      if (!replace && presets.length >= 200) throw new Error('O catálogo comporta até 200 fundos.');
      const preset: BackgroundPreset = { id, title: req.body.title.trim(), recipe: parseBackgroundRecipe(req.body.recipe) };
      validateMedia([preset]);
      if (replace) presets[index] = preset; else presets.push(preset);
      write(presets); res.status(replace ? 200 : 201).json({ preset });
    } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : 'Não foi possível salvar o fundo.' }); }
  };
  app.post('/api/fundos', express.json({ limit: '12kb' }), save(false));
  app.put('/api/fundos/:id', express.json({ limit: '12kb' }), save(true));
  app.delete('/api/fundos/:id', (req, res) => {
    try {
      const presets = read(); const next = presets.filter(p => p.id !== req.params.id);
      if (next.length === presets.length) return res.sendStatus(404);
      write(next); res.json({ deleted: true });
    } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : 'Não foi possível remover o fundo.' }); }
  });
}
export function validStyleId(value: unknown): value is Generated { return typeof value === 'string' && Object.hasOwn(generated, value); }
