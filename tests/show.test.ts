import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { WebSocket } from 'ws';
import { parseLibrary, setupShow } from '../src/server/show.js';
import { createLibraryBlocks } from '../src/server/library-blocks.js';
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

test('catálogo de blocos reabre cópias na ordem do roteiro e protege dados ilegíveis', () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'compositor-blocks-'));
  try {
    const source = structuredClone(demo);
    const catalog = createLibraryBlocks(temp, parseLibrary);
    assert.equal(catalog.list().filter(block => block.preset).length, 3);
    assert.throws(() => catalog.save('Duplicado', [source[0].id, source[0].id], source), /duplicatas/i);
    assert.throws(() => catalog.save('Ausente', ['sumiu'], source), /não está mais/i);
    const blockId = catalog.save('Culto da manhã', [source[1].id, source[0].id], source);
    source[0].slides[0].text = 'Texto alterado';
    const reopened = createLibraryBlocks(temp, parseLibrary);
    assert.deepEqual(reopened.get(blockId)?.items, demo);
    assert.throws(() => reopened.delete('preset-culto'), /inválido/i);
    reopened.delete(blockId);
    assert.equal(createLibraryBlocks(temp, parseLibrary).get(blockId), undefined);
    const filename = path.join(temp, 'biblioteca-blocos.json');
    writeFileSync(filename, '<dados interrompidos>');
    const corrupt = createLibraryBlocks(temp, parseLibrary);
    assert.throws(() => corrupt.save('Outro bloco', [source[0].id], source), /não foi possível ler/i);
    assert.equal(readFileSync(filename, 'utf8'), '<dados interrompidos>');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('recebe páginas de PDF em lote e preserva o catálogo se o lote for inválido', async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'compositor-pdf-'));
  const app = express();
  const server = createServer(app);
  const show = setupShow(app, server, temp, temp, 47926);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/biblioteca`;
  try {
    const makeForm = (valid: boolean) => {
      const data = new FormData();
      data.append('title', 'Palestra de teste');
      for (const page of [[255, 216, 255, 224, 0, 16, 74, 70], valid ? [255, 216, 255, 225, 0, 16, 74, 70] : [0, 0, 0]]) {
        data.append('pages', new Blob([new Uint8Array(page)], { type: 'image/jpeg' }), 'page.jpg');
      }
      return data;
    };
    const request = (valid: boolean, headers: Record<string, string> = {}) => fetch(`${url}/pdf`, {
      method: 'POST', headers: { 'x-compositor-tool': 'pdf-slides', ...headers }, body: makeForm(valid),
    });
    assert.equal((await request(true, { Origin: 'https://example.test' })).status, 403);
    assert.equal((await request(false)).status, 422);
    assert.deepEqual(readdirSync(path.join(temp, 'upload-staging')), []);
    const valid = await request(true);
    assert.equal(valid.status, 201);
    const { id, pages } = await valid.json();
    assert.equal(pages, 2);
    const { item } = await (await fetch(`${url}/blocos/${id}/0?slide=1`)).json();
    assert.equal(item.slides[0].label, 'Página 2');
    assert.equal(item.look.background, 'paginas');
    const secondPage = item.slides[0].image.split('/').pop();
    assert.ok(show.isMediaUsed(secondPage));
    assert.equal(readdirSync(path.join(temp, 'uploads')).length, 2);
    assert.deepEqual(readdirSync(path.join(temp, 'upload-staging')), []);
    rmSync(path.join(temp, 'uploads', secondPage));
    assert.equal((await fetch(`${url}/blocos/${id}/0?slide=1`)).status, 409);
    assert.equal((await fetch(`${url}/blocos/${id}/0?slide=0`)).status, 200);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(temp, { recursive: true, force: true });
  }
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
      messages,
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
    operator.send('stage-message', { text: 'Palestrante entra no próximo slide.', target: 'musicos' });
    const cueToStageB = await stageB.wait(message => message.state?.stageMessage?.target === 'musicos');
    assert.equal(cueToStageB.state.live.index, 2);
    assert.equal(cueToStageB.state.stageMessage.text, 'Palestrante entra no próximo slide.');
    const lateStageA = await connect('stage', { profile: 'principal' });
    assert.equal((await lateStageA.wait(message => message.state)).state.stageMessage, null);
    const lateProjection = await connect('projection');
    assert.equal((await lateProjection.wait(message => message.state)).state.stageMessage, undefined);
    const invalidStage = await connect('stage', { profile: 'nao-cadastrado' });
    assert.equal((await invalidStage.wait(message => message.state)).state.stageMessage, null);
    stageB.send('stage-message', { text: 'Comando indevido', target: null });
    operator.send('stage-message', { text: 'Texto longo'.repeat(20), target: null });
    await operator.wait(message => message.error?.includes('160 caracteres'));
    operator.send('stage-message', { text: 'Destinatário ausente', target: 'nao-cadastrado' });
    await operator.wait(message => message.error?.includes('destino'));
    assert.equal(stageA.messages.some(message => message.state?.stageMessage), false);
    operator.send('stage-message', { text: 'Faltam cinco minutos.', target: null });
    await Promise.all([stageA, stageB].map(client => client.wait(message => message.state?.stageMessage?.text === 'Faltam cinco minutos.')));
    const beforeClear = stageB.messages.length;
    operator.send('stage-message-clear');
    await stageB.wait(message => stageB.messages.indexOf(message) >= beforeClear && message.state?.stageMessage === null);
    assert.ok(projection.messages.every(message => message.state?.stageMessage === undefined));

    operator.send('pair');
    const paired = await operator.wait(message => message.enabled);
    if (paired.links.length) {
      const key = new URL(paired.links[0].remote).hash.slice(1);
      const remote = await connect('remote', { key }, fakeLAN);
      await remote.wait(message => message.state);
      const stageLink = new URL(paired.links[0].stages.musicos);
      assert.equal(stageLink.searchParams.get('retorno'), 'musicos');
      const stageKey = stageLink.hash.slice(1);
      const authorizedStage = await connect('stage', { key: stageKey, profile: 'musicos' }, fakeLAN);
      await authorizedStage.wait(message => message.state?.screens.stages[0].id === 'musicos');
      const mismatchedStage = await connect('stage', { key: stageKey, profile: 'principal' }, fakeLAN);
      assert.equal((await once(mismatchedStage.socket, 'close'))[0], 1008);
      remote.send('display', { mode: 'background' });
      await projection.wait(message => message.state?.display === 'background' && message.state?.live?.index === 2);
      const closed = once(remote.socket, 'close');
      const stageClosed = once(authorizedStage.socket, 'close');
      operator.send('pair', { enable: false });
      assert.equal((await closed)[0], 1008);
      assert.equal((await stageClosed)[0], 1008);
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

    const model = entries.find((entry: any) => entry.id === 'preset-evento');
    assert.equal(model.preset, true);
    const previewURL = `${http}/api/biblioteca/blocos/preset-evento/1`;
    const { item: modelPreview } = await (await fetch(previewURL)).json();
    assert.equal(modelPreview.title, model.items[1].title);
    assert.equal(modelPreview.slides.length, 1);
    assert.equal((await fetch(previewURL, { headers: { Origin: 'https://example.test' } })).status, 403);
    assert.equal((await fetch(`${http}/api/biblioteca/blocos/preset-evento/-1`)).status, 404);
    operator.send('library-block-save', { title: 'Bloco do congresso', ids: [newState.library[2].id, newState.library[0].id], revision: 4 });
    const { id: block } = (await operator.wait(message => message.libraryBlockSaved)).libraryBlockSaved;
    const blockEntry = (await (await fetch(`${http}/api/biblioteca`)).json()).entries.find((entry: any) => entry.id === block);
    assert.deepEqual(blockEntry.items.map((item: any) => item.title), [newState.library[0].title, newState.library[2].title]);
    operator.send('library-add', { kind: 'block', id: block, afterId: newState.library[0].id, revision: 4 });
    const blockAdded = (await operator.wait(message => message.libraryAdded?.count === 2)).libraryAdded;
    const withBlock = (await operator.wait(message => message.state?.revision === 5)).state;
    assert.deepEqual(withBlock.library.slice(1, 3).map((item: any) => item.title), blockEntry.items.map((item: any) => item.title));
    assert.equal(withBlock.library[1].id, blockAdded.id);
    assert.notEqual(withBlock.library[2].id, withBlock.library[4].id);
    assert.equal(withBlock.take, 5);
    assert.deepEqual(withBlock.live, republished.state.live);
    operator.send('library-block-delete', { id: block });
    await operator.wait(message => message.libraryBlockDeleted?.id === block);
    assert.equal((await fetch(`${http}/api/biblioteca/blocos/${block}/0`)).status, 404);
    assert.deepEqual(JSON.parse(readFileSync(path.join(temp, 'roteiro.json'), 'utf8')), withBlock.library);
    operator.send('library-undo', { id: blockAdded.id });
    await operator.wait(message => message.libraryUndone);
    const undone = (await operator.wait(message => message.state?.revision === 6)).state;
    assert.deepEqual(undone.library, newState.library);
    assert.equal(undone.take, republished.state.take);
    assert.equal(undone.sceneSource, republished.state.sceneSource);

    operator.send('library-add', { kind: 'block', id: 'preset-culto', afterId: null, revision: 6 });
    const lastAdded = (await operator.wait(message => message.libraryAdded?.count === 2 && message.libraryAdded.id !== blockAdded.id)).libraryAdded;
    operator.send('cue', { cursor: { id: lastAdded.id, index: 0 } });
    await projection.wait(message => message.state?.live?.id === lastAdded.id);
    operator.send('library-undo', { id: lastAdded.id });
    await operator.wait(message => message.error?.includes('inserido do ar'));
    assert.equal(JSON.parse(readFileSync(path.join(temp, 'roteiro.json'), 'utf8')).length, newState.library.length + 2);

    writeFileSync(path.join(uploads, 'abertura.mp4'), video);
    operator.send('backdrop-show', { kind: 'style', id: 'bokeh' });
    const withBackdrop = (await projection.wait(message => message.state?.liveBackdrop?.id === 'bokeh')).state;
    assert.equal(withBackdrop.live.id, lastAdded.id);
    assert.notEqual(withBackdrop.item.look.background, 'bokeh');
    assert.ok(stageA.messages.every(message => !message.state?.liveBackdrop));
    operator.send('backdrop-show', { kind: 'video', id: 'abertura.mp4' });
    const onVideo = (await projection.wait(message => message.state?.liveBackdrop?.kind === 'video')).state;
    assert.equal(onVideo.take, withBackdrop.take);
    assert.equal(onVideo.liveBackdrop.look.video, '/uploads/abertura.mp4');
    operator.send('backdrop-show', { kind: 'video', id: 'somente-arquivo-ausente.mp4' });
    await operator.wait(message => message.error?.includes('fundo atual continua'));

    operator.send('output-lock', { locked: true });
    const locked = (await projection.wait(message => message.state?.outputLocked)).state;
    assert.equal(locked.liveBackdrop?.id, 'abertura.mp4');
    assert.deepEqual(locked.live, onVideo.live);
    operator.send('cue', { cursor: { id: demo[0].id, index: 0 } });
    await operator.wait(message => message.error?.includes('Destrave para mudar a saída'));
    operator.send('save', { library: undone.library, revision: 7 });
    await operator.wait(message => message.error?.includes('remover o item em exibição'));
    projection.send('display', { mode: 'black' });
    const emergency = (await projection.wait(message => message.state?.display === 'black' && message.state?.outputLocked)).state;
    assert.equal(emergency.liveBackdrop, null);
    assert.deepEqual(emergency.live, locked.live);

    operator.send('output-lock', { locked: false });
    operator.send('cue', { cursor: { id: demo[0].id, index: 2 } });
    await projection.wait(message => message.state?.take > locked.take && message.state.live?.id === demo[0].id);
    operator.send('auto-start', { seconds: 2, repeat: true });
    const auto = (await operator.wait(message => message.state?.autoAdvance?.repeat === true)).state;
    assert.equal(auto.live.index, 2);
    const repeat = (await operator.wait(message => message.state?.autoAdvance?.repeat && message.state.live.index === 0)).state;
    assert.equal(repeat.take, auto.take);
    operator.send('step', { step: 1 });
    const manual = (await operator.wait(message => message.state?.take === auto.take && message.state.live?.index === 1 &&
      message.state.autoAdvance === null)).state;
    assert.equal(manual.live.id, demo[0].id);
  } finally {
    for (const client of clients) client.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(temp, { recursive: true, force: true });
  }
});
