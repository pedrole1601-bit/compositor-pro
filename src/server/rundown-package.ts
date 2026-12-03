import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable, Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import yauzl from 'yauzl';
import type { ShowItem } from '../shared/show.js';
import { validateMagicBytes } from './validators.js';

const SCHEMA = 'compositor-pro-rundown';
const VERSION = 1;
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_ENTRIES = 151; // manifest + até 150 vídeos
const VIDEO_REF = /^\/uploads\/([\w.-]{1,220}\.(?:mp4|webm))$/i;
const VIDEO_NAME = /^[\w.-]{1,220}\.(?:mp4|webm)$/i;
const MANIFEST = 'manifest.json';
const MAX_MANIFEST = 1024 ** 2;

type MediaInspection = {
  missing: { itemId: string; title: string; file: string; reason: 'missing' | 'invalid' }[];
  sceneItems: { itemId: string; title: string }[];
  bytes: number;
};
type PackageMedia = { name: string; size: number; sha256: string };
type PackageManifest = { schema: typeof SCHEMA; version: number; library: ShowItem[]; media: PackageMedia[] };
type StagedMedia = { name: string; file: string; sha256: string };

function fail(message: string): never { throw new Error(message); }
function videoName(item: ShowItem): string | null {
  if (item.look?.background !== 'video' || !item.look.video) return null;
  const match = VIDEO_REF.exec(item.look.video);
  if (!match) fail('Referência de vídeo inválida.');
  return match[1];
}
function regularFile(dir: string, name: string): { file: string; size: number } | null {
  const file = path.resolve(dir, name);
  if (path.dirname(file) !== path.resolve(dir)) return null;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink()) return null;
    return { file, size: st.size };
  } catch { return null; }
}

function validVideo(file: string): boolean {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const header = Buffer.alloc(16);
      const length = fs.readSync(fd, header, 0, header.length, 0);
      const result = validateMagicBytes(header.subarray(0, length));
      return result.mime === (path.extname(file).toLowerCase() === '.mp4' ? 'video/mp4' : 'video/webm');
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

export function inspectMedia(library: ShowItem[], uploadsDir: string): MediaInspection {
  const result: MediaInspection = { missing: [], sceneItems: [], bytes: 0 };
  const seen = new Set<string>();
  for (const item of library) {
    if (item.look?.background === 'cena') result.sceneItems.push({ itemId: item.id, title: item.title });
    if (item.look?.background !== 'video' || !item.look.video) continue;
    const match = VIDEO_REF.exec(item.look.video);
    if (!match) {
      result.missing.push({ itemId: item.id, title: item.title, file: item.look.video, reason: 'invalid' });
      continue;
    }
    const name = match[1];
    const file = regularFile(uploadsDir, name);
    if (!file || !validVideo(file.file) || !safeZipEntry(name)) {
      result.missing.push({ itemId: item.id, title: item.title, file: name, reason: file ? 'invalid' : 'missing' });
      continue;
    }
    if (!seen.has(name.toLowerCase())) { result.bytes += file.size; seen.add(name.toLowerCase()); }
  }
  return result;
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function hashAndCount() {
  const hash = createHash('sha256');
  let size = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
      size += chunk.length;
      if (size > MAX_BYTES) return callback(new Error('Pacote excede o limite de 2 GiB.'));
      hash.update(chunk); callback(null, chunk);
    },
  });
  return { stream, digest: () => hash.digest('hex'), size: () => size };
}

export async function exportRundown(library: ShowItem[], uploadsDir: string): Promise<NodeJS.ReadableStream> {
  const byName = new Map<string, { name: string; file: string; size: number; sha256: string }>();
  const exported = library.map(item => ({ ...item, look: { ...item.look } }));
  for (const item of exported) {
    const name = videoName(item);
    if (!name) continue;
    if (!safeZipEntry(name)) fail(`Nome de vídeo inválido: ${name}`);
    const key = name.toLowerCase();
    let entry = byName.get(key);
    if (!entry) {
      const local = regularFile(uploadsDir, name);
      if (!local) fail(`Mídia ausente ou inválida: ${name}`);
      entry = { name, ...local, sha256: '' };
      byName.set(key, entry);
    }
    item.look.video = `/uploads/${entry.name}`;
  }
  if (byName.size + 1 > MAX_ENTRIES) fail('O roteiro excede o limite de arquivos.');
  let total = 0;
  for (const media of byName.values()) {
    total += media.size;
    if (total > MAX_BYTES) fail('O roteiro excede o limite de 2 GiB.');
    if (!validVideo(media.file)) fail(`Vídeo inválido: ${media.name}`);
    media.sha256 = await hashFile(media.file);
  }
  const manifest: PackageManifest = {
    schema: SCHEMA, version: VERSION, library: exported,
    media: [...byName.values()].map(({ name, size, sha256 }) => ({ name, size, sha256 })),
  };
  const payload = Buffer.from(JSON.stringify(manifest), 'utf8');
  if (payload.length > MAX_MANIFEST || total + payload.length + MAX_ENTRIES * 1024 > MAX_BYTES) fail('O roteiro excede o limite de 2 GiB.');
  const zip = new yazl.ZipFile();
  const output = zip.outputStream as Readable;
  zip.on('error', error => output.destroy(error));
  zip.addBuffer(payload, MANIFEST, { compress: false });
  for (const media of byName.values()) zip.addFile(media.file, `media/${media.name}`, { compress: false });
  zip.end();
  return output;
}

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true }, (err, zip) => {
    if (err || !zip) reject(new Error('Pacote ZIP inválido.'));
    else resolve(zip);
  }));
}
function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Buffer> {
  return new Promise((resolve, reject) => zip.openReadStream(entry, (err, stream) => {
    if (err || !stream) return reject(new Error('Não foi possível ler o pacote.'));
    const chunks: Buffer[] = []; let length = 0;
    stream.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > MAX_MANIFEST) { stream.destroy(new Error('Manifesto muito grande.')); return; }
      chunks.push(chunk);
    });
    stream.on('error', reject); stream.on('end', () => resolve(Buffer.concat(chunks)));
  }));
}
function safeZipEntry(name: string): boolean {
  if (!name || name.includes('\\') || name.startsWith('/') || /^[a-z]:/i.test(name) || name.includes('\0')) return false;
  const parts = name.split('/');
  return parts.every(part => {
    const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part);
    return part && part !== '.' && part !== '..' && !device && !/[. ]$/.test(part) && !/[<>:"|?*]/.test(part);
  });
}

export async function stageRundown(
  zipPath: string,
  stagingDir: string,
  parseLibrary: (value: unknown) => ShowItem[],
): Promise<{ library: ShowItem[]; media: StagedMedia[] }> {
  const packagePath = path.join(stagingDir, 'package.zip');
  if (path.resolve(zipPath) !== path.resolve(packagePath)) fail('O pacote deve se chamar package.zip na pasta temporária.');
  const archiveStat = fs.lstatSync(packagePath);
  if (!archiveStat.isFile() || archiveStat.isSymbolicLink() || archiveStat.size > MAX_BYTES) fail('Arquivo ZIP inválido ou acima de 2 GiB.');
  const zip = await openZip(packagePath);
  const entries = new Map<string, yauzl.Entry>();
  const folded = new Set<string>();
  let count = 0; let declaredTotal = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('error', () => reject(new Error('Pacote ZIP inválido.')));
      zip.on('entry', (entry: yauzl.Entry) => {
        count++;
        const key = entry.fileName.toLowerCase();
        const mode = (entry.externalFileAttributes >>> 16) & 0xffff;
        const type = mode & 0o170000;
        if (count > MAX_ENTRIES || !safeZipEntry(entry.fileName) || entry.fileName.endsWith('/') || (type && type !== 0o100000) || folded.has(key)) {
          reject(new Error('Pacote contém caminho, link ou nome duplicado.')); return;
        }
        folded.add(key); entries.set(entry.fileName, entry);
        declaredTotal += entry.uncompressedSize;
        if (declaredTotal > MAX_BYTES || entry.uncompressedSize > MAX_BYTES || (entry.compressedSize === 0 && entry.uncompressedSize > 0) ||
          (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > 200)) {
          reject(new Error('Pacote excede os limites de tamanho.')); return;
        }
        zip.readEntry();
      });
      zip.on('end', resolve); zip.readEntry();
    });
  } catch (error) { zip.close(); throw error; }

  const manifestEntry = entries.get(MANIFEST);
  if (!manifestEntry || manifestEntry.uncompressedSize > MAX_MANIFEST) { zip.close(); fail('Manifesto ausente ou grande demais.'); }
  let raw: unknown;
  try { raw = JSON.parse((await readEntry(zip, manifestEntry)).toString('utf8')); }
  catch { zip.close(); fail('Manifesto inválido.'); }
  if (!raw || typeof raw !== 'object') { zip.close(); fail('Manifesto inválido.'); }
  const candidate = raw as Partial<PackageManifest>;
  if (candidate.schema !== SCHEMA || candidate.version !== VERSION || !Array.isArray(candidate.media)) { zip.close(); fail('Versão do pacote incompatível.'); }
  let library: ShowItem[];
  try { library = parseLibrary(candidate.library); }
  catch { zip.close(); fail('Roteiro inválido.'); }
  if (!Array.isArray(library) || !Array.isArray(candidate.library)) { zip.close(); fail('Roteiro inválido.'); }
  if (candidate.media.length + 1 > MAX_ENTRIES) { zip.close(); fail('O pacote excede o limite de arquivos.'); }

  const expected = new Map<string, PackageMedia>();
  for (const media of candidate.media) {
    if (!media || !VIDEO_NAME.test(media.name) || !Number.isSafeInteger(media.size) || media.size < 0 || !/^[a-f0-9]{64}$/i.test(media.sha256)) {
      zip.close(); fail('Lista de mídias inválida.');
    }
    const key = media.name.toLowerCase();
    if (expected.has(key)) { zip.close(); fail('Mídia duplicada no manifesto.'); }
    expected.set(key, media);
  }
  const referenced = new Set<string>();
  for (const item of library) { const name = videoName(item); if (name) referenced.add(name.toLowerCase()); }
  if (expected.size !== referenced.size || [...expected.keys()].some(name => !referenced.has(name))) { zip.close(); fail('O manifesto e o roteiro não têm os mesmos vídeos.'); }
  for (const name of expected.keys()) if (!entries.has(`media/${expected.get(name)!.name}`)) { zip.close(); fail('Mídia ausente no pacote.'); }
  if ([...entries.keys()].some(name => name !== MANIFEST && !name.startsWith('media/'))) { zip.close(); fail('O pacote contém arquivos inesperados.'); }
  if ([...entries.keys()].filter(name => name.startsWith('media/')).length !== expected.size) { zip.close(); fail('O pacote contém mídias inesperadas.'); }

  const mediaDir = path.join(stagingDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const staged: StagedMedia[] = [];
  try {
    for (const definition of expected.values()) {
      const entry = entries.get(`media/${definition.name}`)!;
      if (entry.uncompressedSize !== definition.size) fail(`Tamanho divergente: ${definition.name}`);
      const output = path.join(mediaDir, definition.name);
      const check = hashAndCount();
      const source = await new Promise<NodeJS.ReadableStream>((resolve, reject) => zip.openReadStream(entry, (err, stream) => err || !stream ? reject(new Error('Não foi possível ler a mídia.')) : resolve(stream)));
      await pipeline(source, check.stream, fs.createWriteStream(output, { flags: 'wx' }));
      const sha256 = check.digest();
      if (check.size() !== definition.size || sha256.toLowerCase() !== definition.sha256.toLowerCase()) fail(`Integridade inválida: ${definition.name}`);
      if (!validVideo(output)) fail(`Vídeo inválido: ${definition.name}`);
      staged.push({ name: definition.name, file: output, sha256 });
    }
  } finally { zip.close(); }
  return { library, media: staged };
}
