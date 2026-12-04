import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { WebSocket } from 'ws';
import { parseLibrary, setupShow } from '../src/server/show.js';
import { defaultScreens, demo } from '../src/shared/show.js';
import type { Scene } from '../src/shared/types.js';

test('valida texto, mídia e ordem das batidas antes de gravar', () => {
  const library = structuredClone(demo);
  assert.deepEqual(parseLibrary(library), library);
  library[0].slides[1].beat = 1;
  assert.throws(() => parseLibrary(library), /marcações/);
  library[0].slides[1].beat = 9;
  library[0].look = { ...library[0].look, background: 'video', video: '/uploads/../arquivo.mp4' };
  assert.throws(() => parseLibrary(library), /vídeo/i);
  library[0].look = { ...demo[0].look, background: 'agua', seed: 1000 };
  assert.throws(() => parseLibrary(library), /visual/);
  library[0].look.seed = 82;
  assert.equal(parseLibrary(library)[0].look.background, 'agua');
});

test('sincroniza projeção e dois retornos e restringe os comandos por função', async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'compositor-show-'));
  const app = express();
  const server = createServer(app);
  const clients: WebSocket[] = [];
  const scene: Scene = { id: 'abertura', nome: 'Abertura', frames: [] };
  setupShow(app, server, temp, temp, 47926, {
    list: () => [scene], get: id => id === scene.id ? scene : null,
    resolution: () => ({ width: 1920, height: 1080 }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/show-live`;

  async function connect(role: string, extra = {}, options?: WebSocket.ClientOptions) {
    const socket = new WebSocket(url, options);
    clients.push(socket);
    const messages: any[] = [];
    socket.on('message', raw => { messages.push(JSON.parse(raw.toString())); });
    await once(socket, 'open');
    socket.send(JSON.stringify({ role, ...extra }));
    return {
      socket,
      send: (action: string, body = {}) => socket.send(JSON.stringify({ action, ...body })),
      wait: async (predicate: (message: any) => boolean) => {
        const deadline = Date.now() + 2500;
        while (Date.now() < deadline) {
          const found = messages.find(predicate);
          if (found !== undefined) return found;
          await delay(15);
        }
        assert.fail(`Mensagem não recebida para ${role}`);
      },
    };
  }

  try {
    const operator = await connect('operator');
    const projection = await connect('projection');
    await operator.wait(message => message.state?.display === 'black');
    const screens = {
      ...structuredClone(defaultScreens),
      stages: [{ ...defaultScreens.stages[0], layout: 'current' }, { ...defaultScreens.stages[0], id: 'musicos', layout: 'columns', clock: false }],
    };
    operator.send('screens', { screens });
    await operator.wait(message => message.screensSaved);
    assert.equal(JSON.parse(readFileSync(path.join(temp, 'telas.json'), 'utf8')).stages.length, 2);
    const stageA = await connect('stage', { profile: 'principal' });
    const stageB = await connect('stage', { profile: 'musicos' });
    await stageA.wait(message => message.state?.screens.stages[0].layout === 'current');
    await stageB.wait(message => message.state?.screens.stages[0].layout === 'columns');
    const fakeLAN = { headers: { Host: '192.0.2.10:47926' } };
    const denied = await connect('operator', {}, fakeLAN);
    const [code] = await once(denied.socket, 'close');
    assert.equal(code, 1008);

    const library = structuredClone(demo);
    library[0].bpm = 250;
    library[0].slides[1].beat = 2;
    operator.send('save', { library, revision: 0 });
    await operator.wait(message => message.saved);
    assert.equal(JSON.parse(readFileSync(path.join(temp, 'roteiro.json'), 'utf8'))[0].bpm, 250);
    operator.send('save', { library, revision: 0 });
    await operator.wait(message => message.error?.includes('outra janela'));
    operator.send('cue', { cursor: { id: demo[0].id, index: 0 } });
    await projection.wait(message => message.state?.live?.index === 0);
    const tuned = { ...library[0].look, background: 'prisma', effect: 'subir', stagger: 125, seed: 19 };
    operator.send('visual', { id: demo[0].id, look: tuned, revision: 1 });
    await operator.wait(message => message.visualSaved?.look.background === 'prisma');
    const stillLive = await projection.wait(message => message.state?.revision === 2);
    assert.equal(stillLive.state.item.look.background, library[0].look.background);
    operator.send('cue', { cursor: { id: demo[0].id, index: 0 } });
    await projection.wait(message => message.state?.item?.look.background === 'prisma' && message.state?.take === 2);
    operator.send('toggle-text');
    await projection.wait(message => message.state?.display === 'background' && message.state?.take === 2);
    projection.send('display', { mode: 'black' });
    await operator.wait(message => message.state?.display === 'black' && message.state?.take === 2);
    operator.send('toggle-text');
    operator.send('cue', { cursor: { id: demo[0].id, index: 0 } });
    await stageA.wait(message => message.state?.display === 'text' && message.state?.take === 3);
    operator.send('transport', { source: 'clock' });
    await Promise.all([projection, stageA, stageB].map(client => client.wait(message => message.state?.live?.index === 1)));
    stageB.send('display', { mode: 'black' });
    operator.send('transport', { source: 'midi' });
    await projection.wait(message => message.state?.transport?.source === 'midi' && message.state?.display === 'text');
    operator.send('pulse', { beat: 17 });
    await projection.wait(message => message.state?.live?.index === 2);

    operator.send('pair');
    const paired = await operator.wait(message => message.enabled);
    if (paired.links.length) {
      const key = new URL(paired.links[0].remote).hash.slice(1);
      const remote = await connect('remote', { key }, fakeLAN);
      await remote.wait(message => message.state);
      remote.send('display', { mode: 'background' });
      await projection.wait(message => message.state?.display === 'background' && message.state?.live?.index === 2);
      const closed = once(remote.socket, 'close');
      operator.send('pair', { enable: false });
      assert.equal((await closed)[0], 1008);
      assert.equal(stageA.socket.readyState, WebSocket.OPEN);
    }

    library.push({ id: 'evento', title: 'Abertura do evento', kind: 'cena', reference: '', bpm: 100,
      slides: [{ label: '', text: '', beat: null }],
      look: { ...library[0].look, background: 'cena', sceneId: scene.id },
    });
    operator.send('save', { library, revision: 2 });
    await operator.wait(message => message.state?.revision === 3);
    operator.send('cue', { cursor: { id: 'evento', index: 0 } });
    const { state: published } = await projection.wait(message => message.state?.take === 4);
    assert.match(published.sceneSource, /^\/api\/compositor\/scene-program\//);
    assert.equal((await stageA.wait(message => message.state?.take === 4)).state.sceneSource, undefined);
    const http = url.replace(/^ws:/, 'http:').replace('/show-live', '');
    const getScene = async (route: string) => {
      const response = await fetch(http + route);
      assert.equal(response.status, 200);
      return (await response.json()).scene.nome;
    };
    scene.nome = 'Abertura atualizada';
    assert.equal(await getScene('/api/compositor/scene-preview/abertura'), 'Abertura atualizada');
    assert.equal(await getScene(published.sceneSource), 'Abertura');
    operator.send('cue', { cursor: { id: 'evento', index: 0 }, look: { ...library[2].look, sceneId: 'ausente' }, revision: 3 });
    await operator.wait(message => message.error?.includes('ausente'));
    assert.equal(await getScene(published.sceneSource), 'Abertura');
    assert.equal(JSON.parse(readFileSync(path.join(temp, 'roteiro.json'), 'utf8'))[2].look.sceneId, scene.id);
    operator.send('cue', { cursor: { id: 'evento', index: 0 } });
    const republished = await projection.wait(message => message.state?.take === 5);
    assert.equal(await getScene(republished.state.sceneSource), 'Abertura atualizada');

    const uploads = path.join(temp, 'uploads');
    mkdirSync(uploads, { recursive: true });
    const video = Buffer.alloc(32);
    video.write('ftyp', 4);
    writeFileSync(path.join(uploads, 'abertura.mp4'), video);
    writeFileSync(path.join(uploads, 'apenas-texto.mp4'), 'sem cabeçalho de vídeo');
    const catalog = await fetch(`${http}/api/biblioteca`);
    assert.equal(catalog.status, 200);
    const { entries } = await catalog.json();
    assert.ok(entries.some((entry: any) => entry.id === scene.id && entry.kind === 'scene'));
    assert.ok(entries.some((entry: any) => entry.id === 'abertura.mp4' && entry.kind === 'video'));
    assert.equal((await fetch(`${http}/api/biblioteca`, { headers: { Origin: 'https://example.test' } })).status, 403);

    operator.send('library-add', { kind: 'scene', id: scene.id, afterId: demo[0].id, revision: 3 });
    const inserted = await operator.wait(message => message.libraryAdded);
    const newState = (await operator.wait(message => message.state?.revision === 4)).state;
    assert.equal(newState.library[1].id, inserted.libraryAdded.id);
    assert.equal(newState.library[1].look.sceneId, scene.id);
    const unchangedProgram = (await projection.wait(message => message.state?.revision === 4)).state;
    assert.equal(unchangedProgram.take, 5);
    assert.deepEqual(unchangedProgram.live, republished.state.live);
    assert.equal(unchangedProgram.sceneSource, republished.state.sceneSource);

    rmSync(path.join(uploads, 'abertura.mp4'));
    operator.send('library-add', { kind: 'video', id: 'abertura.mp4', afterId: null, revision: 4 });
    await operator.wait(message => typeof message.error === 'string' && /vídeo|mídia/i.test(message.error));
    const savedLibrary = JSON.parse(readFileSync(path.join(temp, 'roteiro.json'), 'utf8'));
    assert.equal(savedLibrary.length, newState.library.length);
    assert.equal(savedLibrary[1].id, inserted.libraryAdded.id);
  } finally {
    for (const client of clients) client.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(temp, { recursive: true, force: true });
  }
});
