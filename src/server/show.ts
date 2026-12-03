import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { adjacent, backgrounds, defaultScreens, demo, effects, kinds, markedSlide } from '../shared/show.js';
import type { Cursor, ScreenSettings, ShowItem, ShowState, Transport } from '../shared/show.js';

export function isLocal(req: IncomingMessage): boolean {
  const ip = req.socket.remoteAddress;
  return (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '');
}

export function parseLibrary(value: unknown): ShowItem[] {
  if (!Array.isArray(value) || value.length > 150) throw new Error('O roteiro comporta até 150 itens.');
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || !/^[\w-]{1,80}$/.test(item.id) || typeof item.id !== 'string' || ids.has(item.id) ||
        typeof item.title !== 'string' || !item.title.trim() || item.title.length > 120 ||
        !Object.hasOwn(kinds, item.kind) || typeof item.reference !== 'string' || item.reference.length > 120 ||
        !inRange(item.bpm, 30, 250) || !Array.isArray(item.slides) || !item.slides.length || item.slides.length > 100) {
      throw new Error('Confira o título, o BPM (30–250) e os blocos de texto de cada item.');
    }
    ids.add(item.id);
    const look = item.look;
    if (!look || !Object.hasOwn(backgrounds, look.background) || !Object.hasOwn(effects, look.effect) ||
        typeof look.color !== 'string' || !/^#[\da-f]{6}$/i.test(look.color) || !inRange(look.speed, 0.25, 3) ||
        !inRange(look.shade, 0, 85) || !inRange(look.size, 60, 140) || !inRange(look.duration, 100, 2000) ||
        typeof look.video !== 'string' || (look.video !== '' && !/^\/uploads\/[\w.-]{1,220}\.(mp4|webm)$/i.test(look.video)) ||
        (look.background === 'video' && !look.video)) {
      throw new Error('Confira o visual e escolha um vídeo MP4 ou WebM quando esse fundo estiver selecionado.');
    }
    let lastBeat = 0;
    for (const slide of item.slides) {
      if (!slide || typeof slide.text !== 'string' || !slide.text.trim() || slide.text.length > 700 ||
          typeof slide.label !== 'string' || slide.label.length > 60) {
        throw new Error('Use até 700 caracteres por bloco de texto.');
      }
      if (slide.beat === null) continue;
      if (!Number.isInteger(slide.beat) || slide.beat <= lastBeat || slide.beat > 10000) {
        throw new Error('As marcações precisam ser batidas inteiras crescentes, de 1 a 10000.');
      }
      lastBeat = slide.beat;
    }
  }
  if (JSON.stringify(value).length > 500000) throw new Error('O roteiro ficou grande demais.');
  return value;
}

function inRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && value >= min && value <= max;
}

function parseScreens(value: ScreenSettings): ScreenSettings {
  const validMonitor = (value: unknown) => typeof value === 'string' && /^(?:auto|window|-?\d{1,18})$/.test(value);
  const projection = value?.projection;
  if (!projection || !validMonitor(projection.monitor) || typeof projection.fullscreen !== 'boolean' ||
      !['letterbox', 'fill'].includes(projection.fit) || !Array.isArray(value.stages) || value.stages.length > 12) {
    throw new Error('Configuração de telas inválida.');
  }
  const ids = new Set<string>();
  for (const stage of value.stages) {
    if (!stage || typeof stage.id !== 'string' || !/^[\w-]{1,80}$/.test(stage.id) || ids.has(stage.id) ||
        typeof stage.name !== 'string' || !stage.name.trim() || stage.name.length > 80 || !validMonitor(stage.monitor) ||
        typeof stage.fullscreen !== 'boolean' || typeof stage.clock !== 'boolean' || typeof stage.tempo !== 'boolean' ||
        !['stack', 'columns', 'current'].includes(stage.layout) || !inRange(stage.size, 60, 170)) {
      throw new Error('Confira os nomes, monitores e layouts dos retornos.');
    }
    ids.add(stage.id);
  }
  return value;
}

type Role = 'operator' | 'projection' | 'remote' | 'stage';
type Display = ShowState['display'];

export function setupShow(app: Express, server: Server, publicPath: string, dataPath: string, port: number): void {
  const file = path.join(dataPath, 'roteiro.json');
  const screenFile = path.join(dataPath, 'telas.json');
  function load<T>(filename: string, defaults: T, parse: (value: any) => T): T {
    try { return parse(JSON.parse(readFileSync(filename, 'utf8'))); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaults;
      throw new Error(`Não foi possível ler os dados salvos em ${filename}.`, { cause: error });
    }
  }
  function store(filename: string, value: object): void {
    mkdirSync(dataPath, { recursive: true });
    writeFileSync(`${filename}.tmp`, JSON.stringify(value));
    renameSync(`${filename}.tmp`, filename);
  }
  let library = load(file, demo, parseLibrary);
  let screens = { ...load(screenFile, defaultScreens, parseScreens), revision: 0 };
  let revision = 0;
  let live: Cursor | null = null;
  let display: Display = 'black';
  let transport: Transport | null = null;
  let keys: { remote: string; stage: string } | null = null;
  const sockets = new Map<WebSocket, { role: Role; local: boolean; profile?: string }>();
  const ws = new WebSocketServer({ noServer: true, maxPayload: 2_000_000 });
  const pages = { '/apresentar': 'operator', '/projecao': 'projection', '/controle': 'remote', '/palco': 'stage' } as const;
  const render = (role: Role) => path.join(publicPath, 'src/show', `${role}.html`);
  app.get(Object.keys(pages), (req, res) => {
    const role = pages[req.path.toLowerCase().replace(/\/$/, '') as keyof typeof pages];
    if (!isLocal(req) && (!keys || (role !== 'remote' && role !== 'stage'))) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
      .set('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'").sendFile(render(role));
  });

  const pairedLinks = async () => {
    const addresses = Object.values(networkInterfaces()).flat().flatMap(info =>
      info?.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.') ? [info.address] : []);
    const links = await Promise.all(addresses.map(async address => {
      const base = `http://${address}:${port}`;
      const remote = `${base}/controle#${keys!.remote}`;
      const stage = `${base}/palco#${keys!.stage}`;
      return { address, remote, stage, qr: await QRCode.toDataURL(remote, { margin: 2, width: 192 }) };
    }));
    return { links, enabled: !!keys };
  };

  // Match the browser origin, and require a scoped fragment token for LAN clients.
  server.on('upgrade', (req, socket, head) => {
    if (req.url === '/legacy-live') return;
    if (req.url !== '/show-live' || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) ||
        ws.clients.size >= 64) return socket.destroy();
    ws.handleUpgrade(req, socket, head, client => ws.emit('connection', client, req));
  });

  function itemAt(cursor: Cursor | null): ShowItem | null {
    return library.find(item => item.id === cursor?.id) ?? null;
  }

  function send(client: WebSocket, data: object): void {
    if (client.readyState !== WebSocket.OPEN) return;
    if (client.bufferedAmount > 2_000_000) return client.terminate();
    client.send(JSON.stringify(data));
  }

  function snapshot(role: Role, profile?: string): ShowState {
    const following = live ? adjacent(library, live, 1) : library[0] && { id: library[0].id, index: 0 };
    const followingItem = itemAt(following);
    return {
      library: role === 'operator' ? library : [], revision, live, display, transport, item: itemAt(live),
      screens: { ...screens, stages: role === 'operator' ? screens.stages : role === 'stage' ? screens.stages.filter(stage => stage.id === profile) : [] },
      next: following && followingItem ? { title: followingItem.title, slide: followingItem.slides[following.index] } : null,
    };
  }

  function publish(): void {
    for (const [client, { role, profile }] of sockets) send(client, { state: snapshot(role, profile) });
  }

  function seek(beat: number): boolean {
    const item = itemAt(live);
    if (!live || !item) return false;
    const index = markedSlide(item.slides, beat);
    if (index < 0 || index === live.index) return false;
    live = { id: live.id, index };
    return true;
  }

  const timer = setInterval(() => {
    const item = itemAt(live);
    if (transport?.source === 'clock' && item && seek(1 + (Date.now() - transport.startedAt) * item.bpm / 60000)) publish();
  }, 40);
  timer.unref();
  server.once('close', () => {
    clearInterval(timer);
    for (const client of ws.clients) client.terminate();
    ws.close();
  });

  ws.on('connection', (client: WebSocket, req: IncomingMessage) => {
    client.on('error', () => client.terminate());
    const unauthenticated = setTimeout(() => client.close(1008, 'Pareamento necessário'), 4000);
    client.on('close', () => { clearTimeout(unauthenticated); sockets.delete(client); });
    client.on('message', async raw => {
      try {
        const msg = JSON.parse(raw.toString());
        const role = sockets.get(client)?.role;
        if (!role) {
          const requested = msg.role as Role;
          const local = isLocal(req);
          const allowed = (local && (requested === 'operator' || requested === 'projection' || requested === 'stage')) ||
            (requested === 'remote' || requested === 'stage') && keys && msg.key === keys[requested];
          if (!allowed) return client.close(1008, 'Pareamento inválido');
          clearTimeout(unauthenticated);
          const profile = typeof msg.profile === 'string' ? msg.profile || 'principal' : 'principal';
          sockets.set(client, { role: requested, local, profile });
          send(client, { state: snapshot(requested, profile) });
          return;
        }
        if (role !== 'operator' && role !== 'remote') return;
        switch (msg.action) {
          case 'step': {
            if (msg.step !== -1 && msg.step !== 1) return;
            const next = live ? adjacent(library, live, msg.step) : library[0] && { id: library[0].id, index: 0 };
            if (!next) return;
            live = next;
            transport = null;
            break;
          }
          case 'display':
            if (msg.mode !== 'text' && msg.mode !== 'background' && msg.mode !== 'black') return;
            display = msg.mode;
            break;
          default:
            if (role !== 'operator') return;
            switch (msg.action) {
              case 'cue': {
                const item = itemAt(msg.cursor);
                const index = msg.cursor?.index;
                if (!item || !Number.isInteger(index) || !item.slides[index]) return;
                live = { id: item.id, index };
                transport = null;
                display = 'text';
                break;
              }
              case 'save': {
                if (msg.revision !== revision) throw new Error('O roteiro mudou em outra janela. Reabra o editor para atualizar.');
                const saved = parseLibrary(msg.library);
                store(file, saved);
                library = saved;
                revision += 1;
                transport = null;
                if (!itemAt(live)?.slides[live!.index]) live = null;
                send(client, { saved: true });
                break;
              }
              case 'screens': {
                if (msg.screens?.revision !== screens.revision) throw new Error('As telas mudaram em outra janela. Reabra as configurações.');
                const candidate = parseScreens(msg.screens);
                const saved = { projection: candidate.projection, stages: candidate.stages, revision: screens.revision + 1 };
                store(screenFile, saved);
                screens = saved;
                publish();
                send(client, { screensSaved: true });
                return;
              }
              case 'transport': {
                if (msg.source !== 'clock' && msg.source !== 'midi' && msg.source !== null) return;
                if (msg.source && !itemAt(live)?.slides.some(slide => slide.beat !== null)) {
                  throw new Error('Coloque um item no ar e marque as batidas dos blocos.');
                }
                transport = msg.source ? { source: msg.source, startedAt: Date.now(), beat: 1 } : null;
                if (transport) { seek(1); display = 'text'; }
                break;
              }
              case 'pulse':
                if (transport?.source !== 'midi' || !inRange(msg.beat, 1, 10000)) return;
                transport.beat = msg.beat;
                seek(msg.beat);
                break;
              case 'pair':
                if (msg.enable === false) {
                  keys = null;
                  for (const [peer, access] of sockets) {
                    if (access.role === 'remote' || (access.role === 'stage' && !access.local)) peer.close(1008, 'Pareamento encerrado');
                  }
                } else {
                  keys ??= { remote: randomBytes(24).toString('base64url'), stage: randomBytes(24).toString('base64url') };
                }
                send(client, keys ? await pairedLinks() : { links: [], enabled: false });
                return;
              default:
                return;
            }
        }
        publish();
      } catch (error) {
        if (sockets.get(client)?.role === 'operator') send(client, { error: error instanceof Error ? error.message : 'Comando inválido.' });
      }
    });
  });
}
