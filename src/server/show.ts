import { createHash, createHmac, randomBytes } from 'node:crypto';
import { accessSync, constants as fsConstants, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { adjacent, defaultLook, defaultScreens, demo, effects, generated, kinds, markedSlide, sources } from '../shared/show.js';
import type { AutoAdvance, BackgroundLayer, Cursor, Generated, LiveBackdrop, Look, ScreenSettings, ShowItem, ShowState, StageMessage, Transport } from '../shared/show.js';
import { setupRundownRoutes } from './rundown-http.js';
import { commitEventImport } from './event-transaction.js';
import { buildOverlay, setupQRTool } from './onair.js';
import type { OnAirOverlay } from '../shared/onair.js';
import { setupMediaConverter } from './media-converter.js';
import { getPageImageName, inspectMedia } from './rundown-package.js';
import { createLibraryBlocks } from './library-blocks.js';
import { setupPdfSlides } from './pdf-slides.js';
import { setupPowerpoint } from './powerpoint.js';
import { parseBackgroundLayers, parseBackgroundRecipe, setupBackgroundPresetRoutes, validStyleId } from './background-presets.js';
import type { Resolution, Scene } from '../shared/types.js';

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
    validateLook(item.look);
    const pageDeck = item.look.background === 'paginas';
    if (pageDeck && item.kind !== 'cena') throw new Error('Páginas importadas precisam estar em um item visual.');
    let lastBeat = 0;
    for (const slide of item.slides) {
      if (!slide || typeof slide.text !== 'string' || (!slide.text.trim() && item.kind !== 'cena') || slide.text.length > 700 ||
          typeof slide.label !== 'string' || slide.label.length > 60) {
        throw new Error('Use até 700 caracteres por bloco de texto.');
      }
      if (pageDeck ? !getPageImageName(slide.image) : slide.image !== undefined) throw new Error('Imagem de página inválida.');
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

function validateLook(look: Look): void {
  if (!look || (!Object.hasOwn(generated, look.background) && !Object.hasOwn(sources, look.background)) || !Object.hasOwn(effects, look.effect) ||
      typeof look.color !== 'string' || !/^#[\da-f]{6}$/i.test(look.color) || !inRange(look.speed, 0.25, 3) ||
      !inRange(look.shade, 0, 85) || !inRange(look.size, 60, 140) || !inRange(look.duration, 100, 2000) ||
      (look.intensity !== undefined && !inRange(look.intensity, 10, 100)) ||
      (look.seed !== undefined && (!Number.isInteger(look.seed) || !inRange(look.seed, 0, 999))) ||
      (look.stagger !== undefined && !inRange(look.stagger, 0, 180)) ||
      (look.accentColor !== undefined && (typeof look.accentColor !== 'string' || !/^#[\da-f]{6}$/i.test(look.accentColor))) ||
      (look.vignette !== undefined && !inRange(look.vignette, 0, 100)) ||
      (look.grain !== undefined && !inRange(look.grain, 0, 100)) ||
      (look.patternScale !== undefined && !inRange(look.patternScale, 50, 200)) ||
      (look.patternAngle !== undefined && !inRange(look.patternAngle, -180, 180)) ||
      (look.layers !== undefined && (!Object.hasOwn(generated, look.background) || (() => { try { parseBackgroundLayers(look.layers); return false; } catch { return true; } })())) ||
      (look.sceneId !== undefined && (typeof look.sceneId !== 'string' || !/^[\w-]{1,80}$/.test(look.sceneId))) ||
      typeof look.video !== 'string' || (look.video !== '' && !/^\/uploads\/[\w.-]{1,220}\.(mp4|webm)$/i.test(look.video)) ||
      (look.background === 'video' && !look.video)) {
    throw new Error('Confira os ajustes do visual. Para usar Vídeo, escolha um arquivo MP4 ou WebM.');
  }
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

type Role = 'operator' | 'projection' | 'mirror' | 'remote' | 'stage';
type Display = ShowState['display'];
const libraryVideo = /^[\w.-]{1,220}\.(?:mp4|webm)$/i;
const outputCommands = new Set(['cue', 'step', 'toggle-text', 'transport', 'pulse', 'overlay-show', 'overlay-clear', 'backdrop-show', 'backdrop-clear', 'auto-start']);
const layerVideoTimeline = (look?: Pick<Look, 'layers'>): string => JSON.stringify(look?.layers?.filter(layer => layer.kind === 'video')
  .map(({ id, media, speed }) => [id, media, speed]).sort((first, second) => String(first[0]).localeCompare(String(second[0]))) ?? []);

function videoTitle(file: string, library: ShowItem[]): string {
  const inRundown = library.find(item => item.look.background === 'video' && item.look.video === `/uploads/${file}`);
  if (/^pacote-[a-f0-9]{64}\./i.test(file) && inRundown) return inRundown.title;
  const stem = path.parse(file).name;
  const title = stem.replace(/^[a-z0-9]{17}-/i, '').replace(/_/g, ' ').trim();
  return (title || stem).slice(0, 120);
}

interface SceneCatalog {
  list(): Scene[];
  get(id: string): Scene | null;
  resolution(): Resolution;
  parse?(value: unknown): Scene[];
  persist?(scenes: Scene[]): () => void;
}

function mergeEventScenes(library: ShowItem[], incoming: Scene[], existing: Scene[], resolution: Resolution) {
  const catalog = new Map(existing.map(scene => [scene.id, scene]));
  const links = new Map<string, string>();
  const content = (scene: Scene) => JSON.stringify({ ...scene, resolucao: scene.resolucao ?? resolution });
  for (const scene of incoming) {
    const current = catalog.get(scene.id);
    let selected = scene;
    if (current && content(current) !== content(scene)) {
      const key = `pacote-${createHash('sha256').update(content(scene)).digest('hex').slice(0, 40)}`;
      selected = { ...scene, id: key, nome: `${scene.nome.slice(0, 107)} (importada)` };
      const other = catalog.get(key);
      if (other && content(other) !== content(selected)) selected.id = `pacote-${randomBytes(20).toString('hex')}`;
    }
    if (!catalog.has(selected.id)) catalog.set(selected.id, selected);
    links.set(scene.id, selected.id);
  }
  return {
    scenes: [...catalog.values()],
    library: library.map(item => {
      const sceneId = item.look.background === 'cena' && item.look.sceneId ? links.get(item.look.sceneId) : undefined;
      return sceneId ? { ...item, look: { ...item.look, sceneId } } : item;
    }),
  };
}

export function setupShow(app: Express, server: Server, publicPath: string, dataPath: string, port: number, sceneCatalog?: SceneCatalog) {
  setupBackgroundPresetRoutes(app, dataPath, isLocal);
  const file = path.join(dataPath, 'roteiro.json');
  const screenFile = path.join(dataPath, 'telas.json');
  const cueFile = path.join(dataPath, 'retomada.json');
  const previousFile = `${file}.anterior`;
  const uploadsDir = path.resolve(dataPath, 'uploads');
  function load<T>(filename: string, defaults: T, parse: (value: any) => T): T {
    try { return parse(JSON.parse(readFileSync(filename, 'utf8'))); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaults;
      throw new Error(`Não foi possível ler os dados salvos em ${filename}.`, { cause: error });
    }
  }
  function store(filename: string, value: object): void {
    mkdirSync(dataPath, { recursive: true });
    writeFileSync(`${filename}.tmp`, JSON.stringify(value), { flush: true });
    renameSync(`${filename}.tmp`, filename);
  }
  let recoveredLibrary = false;
  let library: ShowItem[];
  try {
    library = parseLibrary(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    try {
      library = parseLibrary(JSON.parse(readFileSync(previousFile, 'utf8')));
      recoveredLibrary = true;
    } catch (backupError) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || (backupError as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      library = demo;
    }
  }
  const blockCatalog = createLibraryBlocks(dataPath, parseLibrary);
  let screens = { ...load(screenFile, defaultScreens, parseScreens), revision: 0 };
  let revision = 0;
  let live: Cursor | null = null;
  let liveItem: ShowItem | null = null;
  let take = 0;
  let display: Display = 'black';
  let transport: Transport | null = null;
  let sceneProgram: { version: string; scene: Scene; resolution: Resolution; startedAt: number } | null = null;
  let videoStartedAt: number | null = null;
  let keys: { remote: string; stage: string } | null = null;
  let overlay: OnAirOverlay | null = null;
  let stageMessage: StageMessage | null = null;
  let liveBackdrop: LiveBackdrop | null = null;
  let outputLocked = false;
  let autoAdvance: AutoAdvance | null = null;
  let overlayEpoch = 0;
  let overlayTimer: ReturnType<typeof setTimeout> | undefined;
  let resume: ({ cursor: Cursor; text: string }) | null = null;
  try { resume = JSON.parse(readFileSync(cueFile, 'utf8')); } catch { }
  if (!resume || !Number.isInteger(resume.cursor?.index) || typeof resume.text !== 'string') resume = null;
  const sockets = new Map<WebSocket, { role: Role; local: boolean; profile?: string }>();
  const libraryInsertions = new WeakMap<WebSocket, { id: string; ids: Set<string>; revision: number }>();
  const ws = new WebSocketServer({ noServer: true, maxPayload: 2_000_000 });
  const pages = { '/apresentar': 'operator', '/projecao': 'projection', '/espelho': 'mirror', '/controle': 'remote', '/palco': 'stage' } as const;
  const render = (role: Role) => path.join(publicPath, 'src/show', `${role}.html`);
  app.get(Object.keys(pages), (req, res) => {
    const role = pages[req.path.toLowerCase().replace(/\/$/, '') as keyof typeof pages];
    if (role === 'mirror' ? !isLocal(req) : (!isLocal(req) && (!keys || (role !== 'remote' && role !== 'stage')))) return res.sendStatus(404);
    const framePolicy = role === 'mirror' ? "frame-ancestors 'self'" : "frame-ancestors 'none'";
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
      .set('Content-Security-Policy', `${framePolicy}; base-uri 'none'; object-src 'none'`).sendFile(render(role));
  });

  app.get('/api/compositor/scene-preview/:id', (req, res) => {
    if (!isLocal(req) || !sceneCatalog) return res.sendStatus(404);
    const scene = sceneCatalog.get(req.params.id);
    if (!scene) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store').json({ scene, resolution: scene.resolucao ?? sceneCatalog.resolution() });
  });
  app.get('/api/biblioteca', (req, res) => {
    if (!isLocal(req)) return res.sendStatus(404);
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return res.sendStatus(403);
    const scenes = (sceneCatalog?.list() ?? []).map(scene => ({
      kind: 'scene' as const, id: scene.id, title: scene.nome, detail: scene.id,
    }));
    let videos: { kind: 'video'; id: string; title: string; detail: string; url: string }[] = [];
    try {
      videos = readdirSync(uploadsDir, { withFileTypes: true })
        .filter(entry => entry.isFile() && libraryVideo.test(entry.name))
        .flatMap(entry => {
          try {
            const fullPath = path.resolve(uploadsDir, entry.name);
            if (path.dirname(fullPath) !== uploadsDir) return [];
            accessSync(fullPath, fsConstants.R_OK);
            return [{ kind: 'video' as const, id: entry.name, title: videoTitle(entry.name, library), detail: entry.name, url: `/uploads/${entry.name}` }];
          } catch { return []; }
        });
    } catch { /* uploads may not exist yet */ }
    let blocks: ReturnType<typeof blockCatalog.list> = [];
    let blockError: string | undefined;
    try { blocks = blockCatalog.list(); }
    catch (error) { blockError = error instanceof Error ? error.message : 'Não foi possível ler o catálogo de blocos.'; }
    const blockEntries = blocks.map(block => {
      const single = block.items.length === 1 && block.items[0];
      const pdf = single && single.look.background === 'paginas';
      const detail = pdf ? `${single.slides.length} ${single.slides.length === 1 ? 'página' : 'páginas'}` :
        single ? '1 item' : `${block.items.length} itens`;
      return {
        kind: 'block' as const, id: block.id, title: block.title, detail,
        items: block.items.map(item => ({ title: item.title, kind: item.kind, slideCount: item.slides.length })),
        ...(block.preset ? { preset: true as const } : {}),
        ...(pdf ? { format: 'pdf' } : {}),
      };
    });
    res.set('Cache-Control', 'no-store').json({ entries: [...scenes, ...videos, ...blockEntries], ...(blockError ? { error: blockError } : {}) });
  });
  app.get('/api/biblioteca/blocos/:id/:index', (req, res) => {
    if (!isLocal(req)) return res.sendStatus(404);
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return res.sendStatus(403);
    if (!/^\d{1,2}$/.test(req.params.index)) return res.sendStatus(404);
    try {
      const source = blockCatalog.get(req.params.id)?.items[Number(req.params.index)];
      const position = req.query.slide ?? '0';
      const slide = typeof position === 'string' && /^\d{1,2}$/.test(position) ? source?.slides[Number(position)] : undefined;
      if (!source || !slide) return res.sendStatus(404);
      const item = { ...source, slides: [slide] };
      const inspection = inspectMedia([item], uploadsDir, sceneCatalog);
      if (inspection.missing.length) return res.status(409).json({ error: 'A mídia deste item está indisponível.' });
      res.set('Cache-Control', 'no-store').json({ item });
    } catch {
      res.status(503).json({ error: 'Não foi possível abrir esta prévia.' });
    }
  });
  setupPdfSlides(app, dataPath, isLocal, blockCatalog.saveDeck);
  setupPowerpoint(app, dataPath, isLocal);
  app.get('/api/compositor/scene-program/:version', (req, res) => {
    if (!isLocal(req) || !sceneProgram || req.params.version !== sceneProgram.version) return res.sendStatus(404);
    const { scene, resolution, startedAt } = sceneProgram;
    res.set('Cache-Control', 'no-store').json({ scene, resolution, startedAt });
  });

  const stageKey = (seed: string, profile: string) => createHmac('sha256', seed).update(profile).digest('base64url');
  const pairedLinks = async () => {
    const session = keys;
    if (!session) return { links: [], enabled: false };
    const addresses = Object.values(networkInterfaces()).flat().flatMap(info =>
      info?.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.') ? [info.address] : []);
    const links = await Promise.all(addresses.map(async address => {
      const base = `http://${address}:${port}`;
      const remote = `${base}/controle#${session.remote}`;
      const stages = Object.fromEntries(screens.stages.map(({ id }) =>
        [id, `${base}/palco?retorno=${encodeURIComponent(id)}#${stageKey(session.stage, id)}`]));
      return { address, remote, stages, qr: await QRCode.toDataURL(remote, { margin: 2, width: 192 }) };
    }));
    return keys === session ? { links, enabled: true } : { links: [], enabled: false };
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

  function adjacentLive(step: -1 | 1): Cursor | null {
    if (!live || !liveItem) return library[0] ? { id: library[0].id, index: 0 } : null;
    const current = liveItem;
    return adjacent(library.map(item => item.id === current.id ? current : item), live, step);
  }

  function prepareSceneSource(item: ShowItem): typeof sceneProgram {
    if (item.look.background !== 'cena') return null;
    const id = item.look.sceneId;
    if (!id) return null;
    const scene = sceneCatalog?.get(id);
    if (!scene) throw new Error(`A cena vinculada "${id}" não existe mais.`);
    const version = randomBytes(18).toString('base64url');
    return { version, scene: structuredClone(scene), resolution: structuredClone(scene.resolucao ?? sceneCatalog!.resolution()), startedAt: Date.now() };
  }
  function verifyPage(item: ShowItem | null, index: number): void {
    if (item?.look.background !== 'paginas') return;
    const slide = item.slides[index];
    if (!slide || inspectMedia([{ ...item, slides: [slide] }], uploadsDir).missing.length) {
      throw new Error(`A página ${index + 1} de “${item.title}” está indisponível. Confira a mídia e tente novamente.`);
    }
  }

  function setLiveItem(item: ShowItem | null): void {
    autoAdvance = null;
    if (!item || item.kind === 'cena') liveBackdrop = null;
    const look = item?.look;
    const previous = liveItem?.look;
    if (look?.layers?.some(layer => layer.kind === 'video')) {
      if (videoStartedAt === null || layerVideoTimeline(look) !== layerVideoTimeline(previous)) videoStartedAt = Date.now();
    } else if (look?.background !== 'video') videoStartedAt = null;
    else {
      const now = Date.now();
      if (previous?.background !== 'video' || previous.video !== look.video || videoStartedAt === null) videoStartedAt = now;
      else if (previous.speed !== look.speed) videoStartedAt = now - (now - videoStartedAt) * previous.speed / look.speed;
    }
    liveItem = item;
  }

  function writeLibrary(saved: ShowItem[], expectedRevision: number): void {
    if (expectedRevision !== revision) throw new Error('O roteiro mudou em outra janela. Confira a versão atual.');
    const validated = parseLibrary(saved);
    store(previousFile, library);
    store(file, validated);
  }

  function acceptLibrary(saved: ShowItem[]): void {
    library = saved;
    revision += 1;
    recoveredLibrary = false;
  }

  function saveLibrary(saved: ShowItem[], expectedRevision: number): void {
    writeLibrary(saved, expectedRevision);
    acceptLibrary(saved);
  }

  function saveLook(item: ShowItem, look: Look, expectedRevision: number): ShowItem {
    const updated = { ...item, look };
    saveLibrary(library.map(entry => entry.id === item.id ? updated : entry), expectedRevision);
    return updated;
  }

  function send(client: WebSocket, data: object): void {
    if (client.readyState !== WebSocket.OPEN) return;
    if (client.bufferedAmount > 2_000_000) return client.terminate();
    client.send(JSON.stringify(data));
  }

  function snapshot(role: Role, profile?: string): ShowState {
    const following = adjacentLive(1);
    const followingItem = following?.id === liveItem?.id ? liveItem : itemAt(following);
    return {
      library: role === 'operator' ? library : [], revision, live, display, transport, item: liveItem, take,
      ...((role === 'operator' || role === 'projection' || role === 'mirror') ? { sceneSource: sceneProgram ? `/api/compositor/scene-program/${sceneProgram.version}` : null, videoStartedAt } : {}),
      screens: { ...screens, stages: role === 'operator' ? screens.stages : role === 'stage' ? screens.stages.filter(stage => stage.id === profile) : [] },
      next: following && followingItem ? { title: followingItem.title, slide: followingItem.slides[following.index] } : null,
      ...(role === 'operator' ? { recoveredLibrary, resume: !live && resume && itemAt(resume.cursor)?.slides[resume.cursor.index]?.text === resume.text ? resume.cursor : null } : {}),
      ...(role === 'operator' || role === 'projection' || role === 'mirror' ? { overlay, liveBackdrop } : {}),
      ...(role === 'stage' ? {} : { outputLocked }),
      ...(role === 'operator' ? { autoAdvance } : {}),
      ...(role === 'operator' ? { stageMessage } : role === 'stage' ? {
        stageMessage: screens.stages.some(stage => stage.id === profile) &&
          (stageMessage?.target === null || stageMessage?.target === profile) ? stageMessage : null,
      } : {}),
    };
  }

  function publish(): void {
    for (const [client, { role, profile }] of sockets) send(client, { state: snapshot(role, profile) });
  }

  function clearOverlay(): void {
    overlayEpoch += 1;
    overlay = null;
    clearTimeout(overlayTimer);
  }

  function setDisplay(mode: Display): void {
    display = mode;
    if (mode === 'black') {
      clearOverlay();
      liveBackdrop = null;
      autoAdvance = null;
    }
  }

  function rememberCue(): void {
    const text = live && liveItem?.slides[live.index]?.text;
    if (!live || typeof text !== 'string') return;
    if (resume?.cursor.id === live.id && resume.cursor.index === live.index && resume.text === text) return;
    try {
      const checkpoint = { cursor: live, text };
      store(cueFile, checkpoint);
      resume = checkpoint;
    }
    catch (error) { console.warn('[Roteiro] Não foi possível gravar a posição de retomada.', (error as NodeJS.ErrnoException).code ?? 'erro'); }
  }

  function seek(beat: number): boolean {
    const item = liveItem;
    if (!live || !item) return false;
    const index = markedSlide(item.slides, beat);
    if (index < 0 || index === live.index) return false;
    live = { id: live.id, index };
    rememberCue();
    return true;
  }

  function toggleText(): boolean {
    if (!liveItem || display === 'black') return false;
    display = display === 'text' ? 'background' : 'text';
    return true;
  }

  const timer = setInterval(() => {
    const item = liveItem;
    const now = Date.now();
    if (autoAdvance && item && live && now >= autoAdvance.nextAt) {
      const index = live.index + 1 < item.slides.length ? live.index + 1 : autoAdvance.repeat ? 0 : -1;
      if (index === -1) autoAdvance = null;
      else {
        try {
          verifyPage(item, index);
          live = { id: live.id, index };
          autoAdvance.nextAt = now + autoAdvance.seconds * 1000;
          rememberCue();
        } catch (error) {
          autoAdvance = null;
          for (const [client, access] of sockets) if (access.role === 'operator') send(client, { error: error instanceof Error ? error.message : 'O avanço automático foi encerrado.' });
        }
      }
      publish();
    } else if (transport?.source === 'clock' && item && seek(1 + (now - transport.startedAt) * item.bpm / 60000)) publish();
  }, 40);
  timer.unref();
  const heartbeat = setInterval(() => {
    for (const client of ws.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (awaitingPong.has(client)) client.terminate();
      else { awaitingPong.add(client); client.ping(); }
    }
  }, 15000);
  const awaitingPong = new WeakSet<WebSocket>();
  heartbeat.unref();
  server.once('close', () => {
    clearInterval(timer);
    clearInterval(heartbeat);
    clearOverlay();
    for (const client of ws.clients) client.terminate();
    ws.close();
  });

  ws.on('connection', (client: WebSocket, req: IncomingMessage) => {
    client.on('error', () => client.terminate());
    client.on('pong', () => awaitingPong.delete(client));
    const unauthenticated = setTimeout(() => client.close(1008, 'Pareamento necessário'), 4000);
    client.on('close', () => { clearTimeout(unauthenticated); sockets.delete(client); });
    client.on('message', async raw => {
      try {
        const msg = JSON.parse(raw.toString());
        const role = sockets.get(client)?.role;
        if (!role) {
          const requested = msg.role as Role;
          const local = isLocal(req);
          const sameOrigin = req.headers.origin === `http://${req.headers.host}`;
          const profile = typeof msg.profile === 'string' ? msg.profile || 'principal' : 'principal';
          const allowed = (local && (requested === 'operator' || requested === 'projection' || requested === 'stage')) ||
            (requested === 'mirror' && local && sameOrigin) ||
            keys && ((requested === 'remote' && msg.key === keys.remote) ||
              (requested === 'stage' && screens.stages.some(stage => stage.id === profile) && msg.key === stageKey(keys.stage, profile)));
          if (!allowed) return client.close(1008, 'Pareamento inválido');
          clearTimeout(unauthenticated);
          sockets.set(client, { role: requested, local, profile });
          send(client, { state: snapshot(requested, profile) });
          return;
        }
        if (role === 'projection') {
          if (msg.action === 'display' && msg.mode === 'black') { setDisplay('black'); publish(); }
          if (!outputLocked && msg.action === 'toggle-text' && toggleText()) publish();
          return;
        }
        if (role !== 'operator' && role !== 'remote') return;
        if (outputLocked && (outputCommands.has(msg.action) || msg.action === 'display' && msg.mode !== 'black')) {
          if (role === 'operator' && msg.action !== 'pulse') throw new Error('O telão está travado. Destrave para mudar a saída.');
          return;
        }
        switch (msg.action) {
          case 'step': {
            if (msg.step !== -1 && msg.step !== 1) return;
            const next = adjacentLive(msg.step);
            if (!next) return;
            const nextItem = next.id !== live?.id ? itemAt(next) : liveItem;
            verifyPage(nextItem, next.index);
            const nextProgram = next.id !== live?.id && nextItem ? prepareSceneSource(nextItem) : null;
            if (next.id !== live?.id) {
              setLiveItem(nextItem);
              sceneProgram = nextProgram;
            }
            live = next;
            rememberCue();
            transport = null;
            autoAdvance = null;
            break;
          }
          case 'display':
            if (msg.mode !== 'text' && msg.mode !== 'background' && msg.mode !== 'black') return;
            setDisplay(msg.mode);
            break;
          case 'toggle-text':
            if (!toggleText()) return;
            break;
          default:
            if (role !== 'operator') return;
            switch (msg.action) {
              case 'output-lock':
                if (typeof msg.locked !== 'boolean' || msg.locked === outputLocked) return;
                outputLocked = msg.locked;
                if (outputLocked) {
                  transport = null;
                  autoAdvance = null;
                  overlayEpoch += 1;
                }
                break;
              case 'auto-start':
                if (!live || !liveItem || liveItem.slides.length < 2 || display === 'black') throw new Error('Coloque um item com dois ou mais slides no ar para iniciar o avanço automático.');
                if (!Number.isInteger(msg.seconds) || !inRange(msg.seconds, 2, 180) || typeof msg.repeat !== 'boolean') throw new Error('Use de 2 a 180 segundos por slide.');
                transport = null;
                autoAdvance = { seconds: msg.seconds, repeat: msg.repeat, nextAt: Date.now() + msg.seconds * 1000 };
                break;
              case 'auto-stop':
                autoAdvance = null;
                break;
              case 'overlay-show': {
                const request = ++overlayEpoch;
                const candidate = await buildOverlay(msg.overlay);
                if (!sockets.has(client)) return;
                if (request !== overlayEpoch) throw new Error('A publicação foi cancelada por outro comando de telão.');
                overlay = candidate;
                clearTimeout(overlayTimer);
                if (display === 'black') setDisplay('background');
                if (candidate.expiresAt !== null) {
                  overlayTimer = setTimeout(() => {
                    if (overlay?.id === candidate.id) { clearOverlay(); publish(); }
                  }, Math.max(0, candidate.expiresAt - Date.now()));
                  overlayTimer.unref();
                }
                break;
              }
              case 'overlay-clear':
                clearOverlay();
                break;
              case 'backdrop-show': {
                if (!liveItem || liveItem.kind === 'cena' || display === 'black') {
                  throw new Error('Coloque uma letra, passagem ou aviso no ar para trocar o fundo ao vivo.');
                }
                const id = typeof msg.id === 'string' ? msg.id : '';
                const recipe = msg.kind === 'style' && msg.recipe !== undefined ? parseBackgroundRecipe(msg.recipe) : undefined;
                if (recipe && recipe.background !== id) throw new Error('A receita precisa usar o estilo gerado indicado.');
                if (msg.kind === 'style' && msg.title !== undefined && (typeof msg.title !== 'string' || !msg.title.trim() || msg.title.length > 80)) throw new Error('Título de fundo inválido.');
                const shade = recipe?.shade ?? msg.shade ?? defaultLook.shade;
                const speed = recipe?.speed ?? msg.speed ?? defaultLook.speed;
                if (!inRange(shade, 0, 85) || !inRange(speed, 0.25, 3)) throw new Error('Confira o escurecimento e a velocidade do fundo.');
                const frameLook = { ...defaultLook, shade, speed };
                let candidate: LiveBackdrop;
                const now = Date.now();
                const previous = liveBackdrop;
                const startedAt = previous && previous.id === id && previous.kind === msg.kind &&
                  layerVideoTimeline(previous.look) === layerVideoTimeline(recipe)
                  ? now - (now - previous.startedAt) * previous.look.speed / speed : now;
                if (msg.kind === 'style' && validStyleId(id)) {
                  const style = id as Generated;
                  const { name: builtinTitle, ...preset } = generated[style];
                  const title = (msg.title as string | undefined)?.trim() || builtinTitle;
                  candidate = { kind: 'style', id, title, startedAt, look: { ...frameLook, ...preset, ...(recipe ?? {}), background: style } };
                  if (inspectMedia([{ ...liveItem, look: candidate.look }], uploadsDir, sceneCatalog).missing.length) throw new Error('A mídia deste fundo está indisponível. O fundo atual continua no ar.');
                } else if (msg.kind === 'video' && libraryVideo.test(id)) {
                  const title = videoTitle(id, library);
                  const look: Look = { ...frameLook, background: 'video', video: `/uploads/${id}` };
                  if (inspectMedia([{ ...liveItem, look }], uploadsDir).missing.length) throw new Error('O vídeo escolhido está indisponível. O fundo atual continua no ar.');
                  candidate = { kind: 'video', id, title, look, startedAt };
                } else {
                  throw new Error('Escolha um fundo gerado ou um vídeo MP4/WebM da Biblioteca.');
                }
                liveBackdrop = candidate;
                send(client, { backdropSaved: true });
                break;
              }
              case 'backdrop-clear':
                liveBackdrop = null;
                send(client, { backdropSaved: true });
                break;
              case 'stage-message': {
                const text = typeof msg.text === 'string' ? msg.text.trim() : '';
                if (!text || text.length > 160) throw new Error('Escreva um recado de até 160 caracteres.');
                if (msg.target === null ? !screens.stages.length : !screens.stages.some(stage => stage.id === msg.target)) {
                  throw new Error('O destino não está disponível. Confira os perfis em Telas e retornos.');
                }
                stageMessage = { text, target: msg.target };
                send(client, { stageMessageSaved: true });
                break;
              }
              case 'stage-message-clear':
                stageMessage = null;
                send(client, { stageMessageSaved: true });
                break;
              case 'cue': {
                let item = itemAt(msg.cursor);
                const index = msg.cursor?.index;
                if (!item || !Number.isInteger(index) || !item.slides[index]) return;
                const candidate = msg.look !== undefined ? { ...item, look: msg.look } : item;
                verifyPage(candidate, index);
                const nextProgram = prepareSceneSource(candidate);
                if (candidate.look.layers?.some((layer: BackgroundLayer) => layer.media) && inspectMedia([candidate], uploadsDir, sceneCatalog).missing.length) throw new Error('A mídia deste item está indisponível. O telão atual continua no ar.');
                if (msg.look !== undefined) item = saveLook(item, msg.look, msg.revision);
                sceneProgram = nextProgram;
                live = { id: item.id, index };
                setLiveItem(item);
                rememberCue();
                take += 1;
                transport = null;
                display = 'text';
                if (msg.look !== undefined) send(client, { visualSaved: { id: item.id, look: item.look } });
                break;
              }
              case 'visual': {
                const item = itemAt({ id: msg.id, index: 0 });
                if (!item) return;
                const { id, look } = saveLook(item, msg.look, msg.revision);
                send(client, { visualSaved: { id, look } });
                break;
              }
              case 'save': {
                if (outputLocked && display !== 'black' && live && Array.isArray(msg.library) && !msg.library.some((item: ShowItem) => item?.id === live?.id)) {
                  throw new Error('O telão está travado. Destrave para remover o item em exibição.');
                }
                saveLibrary(msg.library, msg.revision);
                if (live && !itemAt(live)) { live = transport = sceneProgram = null; setLiveItem(null); setDisplay('black'); }
                send(client, { saved: true });
                break;
              }
              case 'library-add': {
                if (!Number.isInteger(msg.revision) || msg.revision !== revision) {
                  throw new Error('O roteiro mudou em outra janela. Reabra a biblioteca e liste os itens novamente.');
                }
                if (msg.kind !== 'scene' && msg.kind !== 'video' && msg.kind !== 'block') throw new Error('Tipo de item inválido. Reabra e liste a biblioteca.');
                const entryId = typeof msg.id === 'string' ? msg.id : '';
                let addedItems: ShowItem[];
                if (msg.kind === 'block') {
                  const block = blockCatalog.get(entryId);
                  if (!block) throw new Error('O bloco não está mais disponível. Atualize a biblioteca.');
                  addedItems = structuredClone(block.items).map(item => ({ ...item, id: randomBytes(12).toString('hex') }));
                } else if (msg.kind === 'scene') {
                  const scene = sceneCatalog?.get(entryId);
                  if (!scene) throw new Error('A cena não está mais disponível. Reabra a biblioteca e liste os itens novamente.');
                  addedItems = [{
                    id: randomBytes(12).toString('hex'), title: scene.nome, kind: 'cena', reference: '', bpm: 80,
                    slides: [{ label: '', text: '', beat: null }],
                    look: { ...defaultLook, background: 'cena', sceneId: scene.id, shade: 0 },
                  }];
                } else {
                  if (!libraryVideo.test(entryId)) throw new Error('Arquivo de vídeo inválido. Atualize a biblioteca.');
                  const fullPath = path.resolve(uploadsDir, entryId);
                  try {
                    if (path.dirname(fullPath) !== uploadsDir || !lstatSync(fullPath).isFile()) throw new Error();
                    accessSync(fullPath, fsConstants.R_OK);
                  } catch { throw new Error('O vídeo não está mais disponível ou legível. Reabra a biblioteca e liste os itens novamente.'); }
                  addedItems = [{
                    id: randomBytes(12).toString('hex'), title: videoTitle(entryId, library), kind: 'cena', reference: '', bpm: 80,
                    slides: [{ label: '', text: '', beat: null }],
                    look: { ...defaultLook, background: 'video', video: `/uploads/${entryId}`, shade: 0 },
                  }];
                }
                if (library.length + addedItems.length > 150) throw new Error('O roteiro comporta até 150 itens.');
                const media = inspectMedia(addedItems, uploadsDir, sceneCatalog);
                if (media.missing.length) {
                  const { title, file: missing } = media.missing[0];
                  throw new Error(`Mídia indisponível em “${title}” (${missing}). Nenhum item foi adicionado.`);
                }
                if (msg.afterId !== null && (typeof msg.afterId !== 'string' || !library.some(existing => existing.id === msg.afterId))) {
                  throw new Error('O ponto de inserção mudou. Reabra a biblioteca e liste os itens novamente.');
                }
                const insertion = msg.afterId === null ? library.length : library.findIndex(existing => existing.id === msg.afterId) + 1;
                const updated = [...library];
                updated.splice(insertion, 0, ...addedItems);
                saveLibrary(updated, msg.revision);
                const id = addedItems[0].id;
                const ids = addedItems.map(item => item.id);
                libraryInsertions.set(client, { id, ids: new Set(ids), revision });
                send(client, { libraryAdded: { id, ids, count: ids.length } });
                break;
              }
              case 'library-undo': {
                const added = libraryInsertions.get(client);
                if (!added || added.id !== msg.id || revision !== added.revision) {
                  throw new Error('O roteiro mudou. A inserção pode ser ajustada no próprio roteiro.');
                }
                if (live && added.ids.has(live.id)) throw new Error('Retire o item inserido do ar antes de alterar o roteiro.');
                saveLibrary(library.filter(item => !added.ids.has(item.id)), added.revision);
                libraryInsertions.delete(client);
                send(client, { libraryUndone: true });
                break;
              }
              case 'library-block-save': {
                if (!Number.isInteger(msg.revision) || msg.revision !== revision) throw new Error('O roteiro mudou em outra janela. Reabra a biblioteca e liste os itens novamente.');
                const id = blockCatalog.save(msg.title, msg.ids, library);
                send(client, { libraryBlockSaved: { id } });
                return;
              }
              case 'library-block-delete': {
                blockCatalog.delete(msg.id);
                send(client, { libraryBlockDeleted: { id: msg.id } });
                return;
              }
              case 'screens': {
                if (msg.screens?.revision !== screens.revision) throw new Error('As telas mudaram em outra janela. Reabra as configurações.');
                const candidate = parseScreens(msg.screens);
                if (outputLocked && candidate.projection.fit !== screens.projection.fit) throw new Error('Destrave o telão para trocar o enquadramento.');
                const saved = { projection: candidate.projection, stages: candidate.stages, revision: screens.revision + 1 };
                store(screenFile, saved);
                screens = saved;
                const stageIds = new Set(screens.stages.map(stage => stage.id));
                if (stageMessage && (!stageIds.size || stageMessage.target !== null && !stageIds.has(stageMessage.target))) stageMessage = null;
                for (const [peer, access] of sockets) {
                  if (access.role === 'stage' && !access.local && !stageIds.has(access.profile ?? 'principal')) peer.close(1008, 'Retorno removido');
                }
                publish();
                send(client, { screensSaved: true });
                return;
              }
              case 'transport': {
                if (msg.source !== 'clock' && msg.source !== 'midi' && msg.source !== null) return;
                if (msg.source && !liveItem?.slides.some(slide => slide.beat !== null)) {
                  throw new Error('Coloque um item no ar e marque as batidas dos blocos.');
                }
                transport = msg.source ? { source: msg.source, startedAt: Date.now(), beat: 1 } : null;
                if (transport) {
                  autoAdvance = null;
                  seek(1);
                }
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
        if (sockets.get(client)?.role === 'operator' || sockets.get(client)?.role === 'remote') {
          send(client, { error: error instanceof Error ? error.message : 'Comando inválido.' });
        }
      }
    });
  });

  setupRundownRoutes(app, dataPath, isLocal, {
    library: () => library,
    parse: parseLibrary,
    ...(sceneCatalog?.parse ? { sceneCatalog: { list: sceneCatalog.list, resolution: sceneCatalog.resolution, parse: sceneCatalog.parse } } : {}),
    canImport: expected => expected !== revision ? 'O roteiro mudou durante a importação. Tente novamente.' :
      display !== 'black' ? 'Apague o telão antes de substituir o roteiro.' : null,
    commit: (restored, expected, scenes) => {
      if (scenes?.length) {
        if (!sceneCatalog?.persist) throw new Error('O catálogo de cenas não está disponível.');
        const merged = mergeEventScenes(restored, scenes, sceneCatalog.list(), sceneCatalog.resolution());
        const applyScenes = commitEventImport(dataPath, () => {
          const accept = sceneCatalog.persist!(merged.scenes);
          writeLibrary(merged.library, expected);
          return accept;
        });
        applyScenes();
        acceptLibrary(merged.library);
      } else saveLibrary(restored, expected);
      live = transport = resume = null;
      setLiveItem(null);
      sceneProgram = null;
      stageMessage = null;
      try { store(cueFile, {}); } catch { }
      publish();
    },
  });
  setupQRTool(app, isLocal);
  setupMediaConverter(app, dataPath, isLocal);

  return {
    isMediaUsed(name: string): boolean {
      const url = `/uploads/${name.toLowerCase()}`;
      const used = (value: unknown): boolean => {
        if (typeof value === 'string') return value.toLowerCase().split(/[?#]/, 1)[0].endsWith(url);
        if (Array.isArray(value)) return value.some(used);
        if (value && typeof value === 'object') return Object.values(value).some(used);
        return false;
      };
      const usesMedia = (item: ShowItem) => item.look.video.toLowerCase() === url || item.slides.some(slide => slide.image?.toLowerCase() === url) ||
        (item.look.layers?.some(layer => layer.media.toLowerCase() === url) ?? false);
      let presetUsesMedia = false;
      try {
        const presets = JSON.parse(readFileSync(path.join(dataPath, 'fundos.json'), 'utf8')) as { recipe?: { layers?: { media?: string }[] } }[];
        presetUsesMedia = Array.isArray(presets) && presets.some(preset => preset.recipe?.layers?.some(layer => layer.media?.toLowerCase() === url));
      } catch (error) { presetUsesMedia = (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
      return library.some(usesMedia) || !!(liveItem && usesMedia(liveItem)) || liveBackdrop?.look.video.toLowerCase() === url ||
        (liveBackdrop?.look.layers?.some(layer => layer.media.toLowerCase() === url) ?? false) ||
        presetUsesMedia ||
        (() => { try { return blockCatalog.list().some(block => block.items.some(usesMedia)); } catch { return true; } })() ||
        (sceneCatalog?.list().some(scene => used(scene)) ?? false) || !!(sceneProgram && used(sceneProgram.scene));
    },
  };
}
