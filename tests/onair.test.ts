import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { WebSocket } from 'ws';
import { demo } from '../src/shared/show.js';
import type { ShowState } from '../src/shared/show.js';
import { setupShow } from '../src/server/show.js';
import { buildOverlay } from '../src/server/onair.js';

test('constrói relógio, cronômetro, placar e mira como sobreposições persistentes', async () => {
  const beforeStart = Date.now();
  const countdown = await buildOverlay({ type: 'timer', title: 'Intervalo', body: '', position: 'center', seconds: 90, timerMode: 'countdown', running: true, elapsedMs: 12500 });
  assert.equal(countdown.expiresAt, null);
  assert.ok(countdown.startedAt && countdown.startedAt >= beforeStart && countdown.startedAt <= Date.now());
  assert.equal(countdown.elapsedMs, 12500);
  const paused = await buildOverlay({ type: 'timer', title: 'Tempo', body: '', position: 'center', seconds: 300, timerMode: 'stopwatch', running: false, elapsedMs: 60000 });
  assert.equal(paused.startedAt, null);
  assert.equal(paused.running, false);
  const clock = await buildOverlay({ type: 'timer', title: 'Hora local', body: '', position: 'center', seconds: 0, timerMode: 'clock', running: true, elapsedMs: 0 });
  assert.equal(clock.timerMode, 'clock');
  const score = await buildOverlay({ type: 'score', title: '', body: '', position: 'lower', seconds: 0, teamA: 'Azul', teamB: 'Ouro', scoreA: 2, scoreB: 1 });
  assert.equal(score.scoreA, 2);
  assert.equal(score.expiresAt, null);
  const chart = await buildOverlay({ type: 'testscreen', title: 'Enquadramento', body: '', position: 'center', seconds: 0 });
  assert.equal(chart.type, 'testscreen');
  await assert.rejects(buildOverlay({ type: 'timer', title: 'Tempo', body: '', position: 'center', seconds: 300, timerMode: 'countdown', running: true, elapsedMs: -1 }));
  await assert.rejects(buildOverlay({ type: 'score', title: '', body: '', position: 'lower', seconds: 0, teamA: '', teamB: 'Ouro', scoreA: 0, scoreB: 0 }));
});

test('exibe aviso e QR independentemente da letra, limpa no blackout e expira avisos', { timeout: 15000 }, async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'compositor-onair-'));
  const app = express();
  const server = createServer(app);
  setupShow(app, server, folder, folder, 0);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const clients: WebSocket[] = [];
  async function connect(role: string) {
    const socket = new WebSocket(base.replace('http:', 'ws:') + '/show-live');
    clients.push(socket);
    let state: ShowState | undefined;
    socket.on('message', raw => { state = JSON.parse(raw.toString()).state ?? state; });
    await once(socket, 'open');
    socket.send(JSON.stringify({ role }));
    return {
      send(action: string, args = {}) { socket.send(JSON.stringify({ action, ...args })); },
      async wait(predicate: (value: ShowState) => boolean, timeout = 2200) {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) { if (state && predicate(state)) return state; await delay(20); }
        assert.fail(`O estado não chegou a ${role}.`);
      },
    };
  }
  try {
    const operator = await connect('operator');
    const projection = await connect('projection');
    const stage = await connect('stage');
    await operator.wait(value => value.display === 'black');
    operator.send('cue', { cursor: { id: demo[0].id, index: 0 } });
    await projection.wait(value => value.display === 'text');
    operator.send('overlay-show', { overlay: { type: 'notice', title: 'Participação', body: 'Em instantes', position: 'lower', seconds: 5 } });
    await projection.wait(value => value.overlay?.type === 'notice');
    operator.send('step', { step: 1 });
    await projection.wait(value => value.live?.index === 1 && value.overlay?.title === 'Participação');
    assert.equal((await stage.wait(value => value.live?.index === 1)).overlay, undefined);
    await projection.wait(value => !value.overlay, 6100);

    const qrUrl = '/api/ferramentas/qr';
    const sample = 'https://example.org/encontro';
    const qrResponse = await fetch(base + qrUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compositor-tool': 'qr' }, body: JSON.stringify({ value: sample }),
    });
    assert.equal(qrResponse.status, 200);
    assert.match((await qrResponse.json()).png, /^data:image\/png;base64,iVBOR/);
    const denied = await fetch(base + qrUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: sample }),
    });
    assert.equal(denied.status, 403);
    operator.send('overlay-show', { overlay: { type: 'qr', title: 'Inscreva-se', body: '', position: 'right', seconds: 0, value: sample } });
    await projection.wait(value => value.overlay?.type === 'qr');
    operator.send('toggle-text');
    await projection.wait(value => value.display === 'background' && value.overlay?.type === 'qr');
    operator.send('display', { mode: 'black' });
    await projection.wait(value => value.display === 'black' && !value.overlay);
    operator.send('cue', { cursor: { id: demo[0].id, index: 1 } });
    await projection.wait(value => value.display === 'text' && value.live?.index === 1 && !value.overlay);
    operator.send('overlay-show', { overlay: { type: 'notice', title: 'Último aviso', body: '', position: 'upper', seconds: 0 } });
    await projection.wait(value => value.overlay?.title === 'Último aviso');
    operator.send('overlay-clear');
    await projection.wait(value => !value.overlay && value.display === 'text' && value.live?.index === 1);
  } finally {
    clients.forEach(socket => socket.terminate());
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(folder, { recursive: true, force: true });
  }
});
