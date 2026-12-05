import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { WebSocket } from 'ws';
import yazl from 'yazl';
import { setupShow } from '../src/server/show.js';
import { demo } from '../src/shared/show.js';
import { commitEventImport, recoverEventImport } from '../src/server/event-transaction.js';
import { writeFileSync } from 'node:fs';
import type { ShowState } from '../src/shared/show.js';

test('recupera roteiro, cópia anterior e cenas quando a gravação do evento falha ou é interrompida', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'compositor-evento-'));
  const rundown = path.join(folder, 'roteiro.json');
  const scenes = path.join(folder, 'compositor-scenes.json');
  const previous = `${rundown}.anterior`;
  const journal = path.join(folder, 'importacao-pacote-pendente.json');
  try {
    await writeFile(rundown, 'roteiro anterior');
    await writeFile(scenes, 'cenas anteriores');
    assert.throws(() => commitEventImport(folder, () => {
      writeFileSync(previous, 'cópia da importação');
      writeFileSync(scenes, 'cenas parcialmente importadas');
      throw new Error('Falha simulada');
    }), /Falha simulada/);
    assert.equal(await readFile(rundown, 'utf8'), 'roteiro anterior');
    assert.equal(await readFile(scenes, 'utf8'), 'cenas anteriores');
    await assert.rejects(readFile(previous), { code: 'ENOENT' });

    await writeFile(journal, JSON.stringify(['roteiro anterior', null, 'cenas anteriores']));
    await writeFile(rundown, 'roteiro parcialmente importado');
    recoverEventImport(folder);
    assert.equal(await readFile(rundown, 'utf8'), 'roteiro anterior');
    await assert.rejects(readFile(journal), { code: 'ENOENT' });
  } finally { await rm(folder, { recursive: true, force: true }); }
});

async function launch(data: string) {
  const app = express();
  const server = createServer(app);
  const service = setupShow(app, server, data, data, 0);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const clients = new Set<WebSocket>();
  return {
    base,
    service,
    close: async () => {
      for (const client of clients) client.terminate();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
    connect: async (role = 'operator') => {
      const socket = new WebSocket(base.replace('http:', 'ws:') + '/show-live');
      clients.add(socket);
      const messages: ShowState[] = [];
      socket.on('message', bytes => {
        const { state } = JSON.parse(bytes.toString());
        if (state) messages.push(state);
      });
      await once(socket, 'open');
      socket.send(JSON.stringify({ role }));
      return {
        send: (action: string, body: object) => socket.send(JSON.stringify({ action, ...body })),
        wait: async (match: (state: ShowState) => boolean = () => true) => {
          const ends = Date.now() + 2000;
          while (Date.now() < ends) {
            const found = messages.findLast(match);
            if (found) return found;
            await delay(10);
          }
          assert.fail('Estado esperado não chegou.');
        },
      };
    },
  };
}

test('importa um manifesto .cpro v1 sem catálogo', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'compositor-v1-'));
  const app = await launch(folder);
  try {
    const oldLibrary = [{ ...demo[0], title: 'Evento de versão anterior' }];
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify({ schema: 'compositor-pro-rundown', version: 1, library: oldLibrary, media: [] })), 'manifest.json');
    zip.end();
    const chunks: Buffer[] = [];
    for await (const chunk of zip.outputStream) chunks.push(Buffer.from(chunk));
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(Buffer.concat(chunks))]), 'antigo.cpro');
    const response = await fetch(`${app.base}/api/roteiro/pacote`, { method: 'POST', headers: { 'x-roteiro-revisao': '0' }, body: form });
    assert.equal(response.status, 200);
    const restored = await (await app.connect()).wait();
    assert.equal(restored.library[0].title, oldLibrary[0].title);
    assert.equal(restored.display, 'black');
  } finally {
    await app.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test('transporta deck de duas páginas e remapeia imagens no destino', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'compositor-pages-'));
  const original = path.join(dir, 'original');
  const target = path.join(dir, 'target');
  const uploads = path.join(original, 'uploads');
  await mkdir(uploads, { recursive: true });
  const first = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0, 0, 0, 0]);
  const second = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 2, 0, 0, 0, 0]);
  await writeFile(path.join(uploads, 'page-1.jpg'), first);
  await writeFile(path.join(uploads, 'page-2.jpg'), second);
  const deck = {
    ...structuredClone(demo[0]), id: 'deck-duas-paginas', title: 'Apresentação importada', kind: 'cena' as const,
    look: { ...demo[0].look, background: 'paginas' as const },
    slides: [
      { label: 'Página 1', text: '', beat: null, image: '/uploads/page-1.jpg' },
      { label: 'Página 2', text: '', beat: null, image: '/uploads/page-2.jpg' },
    ],
  };
  await writeFile(path.join(original, 'roteiro.json'), JSON.stringify([deck]));
  const source = await launch(original);
  const copy = await launch(target);
  try {
    const verification = await fetch(`${source.base}/api/roteiro/verificacao`).then(res => res.json());
    assert.deepEqual(verification.missing, []);
    assert.equal(verification.assets, 2);
    const archive = await fetch(`${source.base}/api/roteiro/pacote`);
    assert.equal(archive.status, 200);
    const buffer = await archive.arrayBuffer();
    const operator = await copy.connect();
    const body = new FormData();
    body.append('file', new Blob([buffer]), 'apresentacao.cpro');
    const importedResponse = await fetch(`${copy.base}/api/roteiro/pacote`, {
      method: 'POST', headers: { 'x-roteiro-revisao': '0' }, body,
    });
    assert.equal(importedResponse.status, 200);
    const imported = await operator.wait(state => state.revision === 1);
    assert.equal(imported.library[0].slides.length, 2);
    const remapped = imported.library[0].slides.map(slide => slide.image!);
    assert.ok(remapped.every(reference => /^\/uploads\/pacote-[a-f0-9]{64}\.jpg$/i.test(reference)));
    assert.notEqual(remapped[0], remapped[1]);
    assert.deepEqual(await readFile(path.join(target, 'uploads', path.basename(remapped[0]))), first);
    assert.deepEqual(await readFile(path.join(target, 'uploads', path.basename(remapped[1]))), second);
  } finally {
    await Promise.all([source.close(), copy.close()]);
    await rm(dir, { recursive: true, force: true });
  }
});

test('transporta roteiro com vídeo para um perfil limpo e preserva a outra saída durante falhas', { timeout: 20000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'compositor-package-'));
  const original = path.join(dir, 'original');
  const target = path.join(dir, 'target');
  const uploads = path.join(original, 'uploads');
  await mkdir(uploads, { recursive: true });
  const video = Buffer.alloc(256 * 1024, 0x19);
  video.write('ftyp', 4); // Cabeçalho sintético para verificar o streaming, não a decodificação.
  await writeFile(path.join(uploads, 'culto.mp4'), video);
  const library = structuredClone(demo);
  library[0].bpm = 122;
  library[0].look = { ...library[0].look, background: 'aurora', video: '', layers: [{ id: 'moving', name: 'Vídeo de fundo', kind: 'video', visible: true, opacity: 85, blend: 'screen', x: 0, y: 0, scale: 100, rotation: 0, speed: 1, motion: 'none', blur: 0, color: '#112233', accentColor: '#445566', pattern: 'aurora', media: '/uploads/culto.mp4', seed: 8 }] };
  library[1].look.background = 'cena';
  await writeFile(path.join(original, 'roteiro.json'), JSON.stringify(library));
  const source = await launch(original);
  const copy = await launch(target);
  try {
    const summary = await fetch(`${source.base}/api/roteiro/verificacao`).then(res => res.json());
    assert.deepEqual(summary.missing, []);
    assert.equal(summary.sceneItems[0].itemId, library[1].id);
    assert.equal(summary.bytes, video.length);
    const zip = await fetch(`${source.base}/api/roteiro/pacote`);
    assert.equal(zip.status, 200);
    const file = await zip.arrayBuffer();
    const operator = await copy.connect();
    const importFile = (revision: number, buffer = file) => {
      const body = new FormData();
      body.append('file', new Blob([buffer]), 'culto.cpro');
      return fetch(`${copy.base}/api/roteiro/pacote`, { method: 'POST', headers: { 'x-roteiro-revisao': String(revision) }, body });
    };
    assert.equal((await importFile(2)).status, 409);
    assert.equal((await importFile(0, file.slice(0, -11))).status, 422);
    assert.equal((await operator.wait()).library[0].bpm, demo[0].bpm);
    const blocked = path.join(target, 'roteiro.json.tmp');
    await mkdir(blocked);
    assert.equal((await importFile(0)).status, 500);
    assert.deepEqual(await readdir(path.join(target, 'uploads')), []);
    await rm(blocked, { recursive: true });
    assert.equal((await importFile(0)).status, 200);
    const imported = await operator.wait(state => state.revision === 1);
    assert.equal(imported.display, 'black');
    assert.deepEqual(imported.library.map(item => item.title), library.map(item => item.title));
    assert.equal(imported.library[0].bpm, 122);
    const media = path.basename(imported.library[0].look.layers![0].media);
    assert.equal(imported.library[0].look.layers?.[0].media, `/uploads/${media}`);
    assert.deepEqual(await readFile(path.join(target, 'uploads', media)), video);
    assert.equal(copy.service.isMediaUsed(media.toUpperCase()), true);
    assert.equal((await importFile(1)).status, 200);
    await operator.wait(state => state.revision === 2);
    assert.deepEqual(await readdir(path.join(target, 'uploads')), [media]);
    operator.send('cue', { cursor: { id: library[0].id, index: 1 } });
    await operator.wait(state => state.display === 'text');
    assert.equal((await importFile(2)).status, 409);
    assert.equal((await fetch(`${copy.base}/api/roteiro/verificacao`, { headers: { Origin: 'https://example.test' } })).status, 403);
    await writeFile(path.join(uploads, 'culto.mp4'), 'arquivo inválido');
    const invalidMedia = await fetch(`${source.base}/api/roteiro/verificacao`).then(res => res.json());
    assert.equal(invalidMedia.missing[0].reason, 'invalid');
    assert.equal((await fetch(`${source.base}/api/roteiro/pacote`)).status, 409);
  } finally {
    await Promise.all([source.close(), copy.close()]);
  }

  const reopened = await launch(target);
  try {
    const restore = await (await reopened.connect()).wait();
    assert.equal(restore.display, 'black');
    assert.equal(restore.live, null);
    assert.deepEqual(restore.resume, { id: library[0].id, index: 1 });
    assert.equal((await (await reopened.connect('projection')).wait()).resume, undefined);
  } finally { await reopened.close(); }

  await writeFile(path.join(target, 'roteiro.json'), '{');
  const recovered = await launch(target);
  try {
    const previous = await (await recovered.connect()).wait();
    assert.equal(previous.recoveredLibrary, true);
    assert.equal(previous.library[0].bpm, 122);
    assert.equal(previous.display, 'black');
  } finally {
    await recovered.close();
    await rm(dir, { recursive: true, force: true });
  }
});
