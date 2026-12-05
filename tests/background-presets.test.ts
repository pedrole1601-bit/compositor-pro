import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import express from 'express';
import { setupBackgroundPresetRoutes } from '../src/server/background-presets.js';
import { isLocal, parseLibrary } from '../src/server/show.js';
import type { BackgroundPreset, BackgroundRecipe } from '../src/shared/background-presets.js';
import { demo } from '../src/shared/show.js';

test('salva receitas de fundo, valida parâmetros e exige confirmação de origem para alterações', async () => {
  const data = mkdtempSync(path.join(tmpdir(), 'compositor-backgrounds-'));
  const app = express();
  setupBackgroundPresetRoutes(app, data, isLocal);
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/fundos`;
  const toolHeader = { 'x-compositor-tool': 'background-presets' };
  const recipe: BackgroundRecipe = { background: 'vitral', color: '#3399dd', accentColor: '#aa4433', speed: 1.5, shade: 55, seed: 99, patternScale: 125, patternAngle: -30 };
  const layer = { id: 'base', name: 'Base', kind: 'gradient' as const, visible: true, opacity: 100, blend: 'normal' as const, x: 0, y: 0, scale: 100, rotation: 0, speed: 1, motion: 'none' as const, blur: 0, color: '#112233', accentColor: '#445566', pattern: 'aurora' as const, media: '', seed: 7 };
  const save = (candidate: object, extra?: Record<string, string>) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...toolHeader, ...extra },
    body: JSON.stringify({ title: 'Órbita da abertura', recipe: candidate }),
  });
  const catalog = async () => (await (await fetch(url)).json() as { presets: BackgroundPreset[] }).presets;
  try {
    assert.deepEqual(await catalog(), []);
    assert.equal((await save(recipe, { origin: 'https://example.invalid' })).status, 403);
    assert.equal((await save({ ...recipe, patternAngle: 181 })).status, 400);
    assert.equal((await save({ ...recipe, layers: [{ ...layer, opacity: 101 }] })).status, 400);
    assert.equal((await save({ ...recipe, layers: [layer, { ...layer }] })).status, 400);
    assert.equal((await save({ ...recipe, unsupported: 12 })).status, 400);
    assert.equal((await save({ ...recipe, unsupported: 'a'.repeat(13000) })).status, 413);
    const created = await save(recipe);
    assert.equal(created.status, 201);
    const { preset } = await created.json() as { preset: BackgroundPreset };
    assert.deepEqual(preset.recipe, recipe);
    assert.deepEqual(JSON.parse(readFileSync(path.join(data, 'fundos.json'), 'utf8')), [preset]);
    assert.deepEqual(await catalog(), [preset]);
    const updated = await fetch(`${url}/${preset.id}`, { method: 'PUT', headers: { 'content-type': 'application/json', ...toolHeader }, body: JSON.stringify({ title: 'Camadas', recipe: { ...recipe, layers: [layer] } }) });
    assert.equal(updated.status, 200);
    assert.deepEqual((await updated.json() as { preset: BackgroundPreset }).preset.recipe.layers, [layer]);
    assert.equal((await fetch(`${url}/missing`, { method: 'PUT', headers: { 'content-type': 'application/json', ...toolHeader }, body: JSON.stringify({ title: 'Nada', recipe }) })).status, 404);
    const deleting = url + '/' + preset.id;
    assert.equal((await fetch(deleting, { method: 'DELETE' })).status, 403);
    assert.equal((await fetch(deleting, { method: 'DELETE', headers: toolHeader })).status, 200);
    assert.deepEqual(await catalog(), []);
    assert.equal((await fetch(deleting, { method: 'DELETE', headers: toolHeader })).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    rmSync(data, { recursive: true, force: true });
  }
});

test('mantém compatibilidade com roteiro anterior e valida a escala e o ângulo de fundos salvos', () => {
  assert.deepEqual(parseLibrary(demo), demo);
  const list = structuredClone(demo);
  list[0].look = { ...list[0].look, background: 'eclipse', patternScale: 170, patternAngle: -90 };
  assert.deepEqual(parseLibrary(list), list);
  list[0].look.patternScale = 201;
  assert.throws(() => parseLibrary(list), /ajustes do visual/);
});
