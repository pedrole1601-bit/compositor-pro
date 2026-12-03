import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

test('valida texto, mídia e ordem das batidas antes de gravar', () => {
  const library = structuredClone(demo);
  assert.deepEqual(parseLibrary(library), library);
  library[0].slides[1].beat = 1;
  assert.throws(() => parseLibrary(library), /marcações/);
  library[0].slides[1].beat = 9;
  library[0].look = { ...library[0].look, background: 'video', video: '/uploads/../arquivo.mp4' };
  assert.throws(() => parseLibrary(library), /vídeo/);
});

test('sincroniza projeção e dois retornos e restringe os comandos por função', async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'compositor-show-'));
  const app = express();
  const server = createServer(app);
  const clients: WebSocket[] = [];
  setupShow(app, server, temp, temp, 47926);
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
      await projection.wait(message => message.state?.display === 'background');
      const closed = once(remote.socket, 'close');
      operator.send('pair', { enable: false });
      assert.equal((await closed)[0], 1008);
      assert.equal(stageA.socket.readyState, WebSocket.OPEN);
    }
  } finally {
    for (const client of clients) client.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(temp, { recursive: true, force: true });
  }
});
