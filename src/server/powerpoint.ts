import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Express, Request } from 'express';
import multer from 'multer';
import yauzl from 'yauzl';

const MAX_UPLOAD = 80 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const MAX_UNCOMPRESSED = 512 * 1024 * 1024;
const MAX_ENTRY = 128 * 1024 * 1024;
const MAX_PDF = MAX_UPLOAD;
const TIMEOUT_MS = 45_000;
const routePath = '/api/biblioteca/powerpoint';

class InvalidPackage extends Error {}
class ConversionFailure extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

function requestAllowed(req: Request, isLocal: (req: IncomingMessage) => boolean): boolean {
  return isLocal(req) && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`);
}

function sofficeCandidates(): string[] {
  const candidates = [process.env.COMPOSITOR_SOFFICE];
  if (process.platform === 'win32') candidates.push(
    'C:/Program Files/LibreOffice/program/soffice.com',
    'C:/Program Files (x86)/LibreOffice/program/soffice.com',
    path.join(process.env.ProgramFiles || 'C:/Program Files', 'LibreOffice/program/soffice.com'),
    'soffice.com', 'soffice.exe',
  );
  else if (process.platform === 'darwin') candidates.push('/Applications/LibreOffice.app/Contents/MacOS/soffice', 'soffice');
  else candidates.push('/usr/bin/soffice', '/usr/local/bin/soffice', 'soffice');
  return [...new Set(candidates.filter((item): item is string => !!item))];
}

async function findSoffice(): Promise<string | undefined> {
  for (const candidate of sofficeCandidates()) {
    const locations = path.isAbsolute(candidate) ? [candidate] :
      (process.env.PATH ?? '').split(path.delimiter).map(dir => dir.trim().replace(/^"|"$/g, '')).filter(dir => path.isAbsolute(dir))
        .map(dir => path.join(dir, candidate));
    for (const location of locations) {
      try {
        await access(location, constants.X_OK);
        if ((await stat(location)).isFile()) return location;
      } catch { /* try the next known location */ }
    }
  }
  return undefined;
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (!child.pid) { child.kill('SIGKILL'); return; }
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'taskkill.exe');
    const killer = spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
    killer.on('error', () => child.kill());
    killer.unref();
  } else child.kill('SIGKILL');
}

function runSoffice(binary: string, args: string[], timeoutMs: number, cancelled: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try { child = spawn(binary, args, { windowsHide: true, shell: false, stdio: 'ignore' }); }
    catch { reject(new ConversionFailure('LibreOffice não iniciou.')); return; }
    let settled = false;
    let stopping: Error | undefined;
    let stopDeadline: NodeJS.Timeout | undefined;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearInterval(cancelPoll);
      clearTimeout(timer);
      clearTimeout(stopDeadline);
      error ? reject(error) : resolve();
    };
    const stop = (message: string) => {
      if (stopping) return;
      stopping = new ConversionFailure(message);
      killTree(child);
      stopDeadline = setTimeout(() => finish(stopping), 3500);
    };
    const timer = setTimeout(() => stop('A conversão excedeu o tempo limite.'), timeoutMs);
    const cancelPoll = setInterval(() => {
      if (cancelled()) stop('Conversão cancelada.');
    }, 100);
    child.once('error', () => finish(new ConversionFailure('LibreOffice não está disponível.')));
    child.once('close', code => finish(stopping ?? (code === 0 ? undefined : new ConversionFailure('LibreOffice não conseguiu converter esta apresentação.'))));
  });
}

function checkRelationships(xml: string): void {
  const relationshipTags = [...xml.matchAll(/<(?:[\w.-]+:)?Relationship\b([^<>]*)>/gi)];
  const modeCount = [...xml.matchAll(/\bTargetMode\s*=/gi)].length;
  const parsedCount = relationshipTags.filter(match => /\bTargetMode\s*=\s*["'](?:Internal|External)["']/i.test(match[1])).length;
  if (modeCount !== parsedCount) throw new InvalidPackage('Relacionamentos externos inválidos.');
  for (const match of relationshipTags) {
    const attrs = match[1];
    const type = attrs.match(/\bType\s*=\s*["']([^"']*)["']/i)?.[1] ?? '';
    const target = attrs.match(/\bTarget\s*=\s*["']([^"']*)["']/i)?.[1] ?? '';
    if (!/\bTargetMode\s*=\s*["']External["']/i.test(attrs)) {
      let internal = false;
      try {
        const decoded = decodeURIComponent(target).trim();
        internal = !!decoded && !/[\\:\u0000-\u001f]/.test(decoded) && !decoded.startsWith('//');
      } catch { /* invalid target */ }
      if (!internal) throw new InvalidPackage('A apresentação contém uma referência interna inválida.');
      continue;
    }
    // Office hyperlinks are inert during PDF export; every other external relationship could trigger a fetch.
    if (!['http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
      'http://purl.oclc.org/ooxml/officeDocument/relationships/hyperlink'].includes(type) ||
      !/^(https:\/\/|mailto:)[^\s]+$/i.test(target.trim())) {
      throw new InvalidPackage('A apresentação contém uma referência externa não permitida.');
    }
  }
}

async function validatePackage(filePath: string, cancelled: () => boolean): Promise<void> {
  const zip = await yauzl.openPromise(filePath, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true });
  let count = 0;
  let total = 0;
  let actualTotal = 0;
  const names = new Set<string>();
  let hasTypes = false;
  let hasPresentation = false;
  try {
    for await (const entry of zip.eachEntry()) {
      if (cancelled()) throw new ConversionFailure('Conversão cancelada.');
      count++;
      const name = entry.fileName;
      const symlink = (entry.externalFileAttributes >>> 16 & 0o170000) === 0o120000;
      if (count > MAX_ENTRIES || !name || name.startsWith('/') || /[:\\\u0000-\u001f]/.test(name) ||
          name.split('/').some(part => part === '..') || symlink) throw new InvalidPackage('Estrutura ZIP inválida.');
      const lower = name.toLowerCase();
      if (names.has(lower)) throw new InvalidPackage('O arquivo contém caminhos duplicados.');
      names.add(lower);
      if (entry.isEncrypted() || entry.uncompressedSize > MAX_ENTRY) throw new InvalidPackage('O arquivo contém uma parte excessiva ou protegida.');
      total += entry.uncompressedSize;
      if (total > MAX_UNCOMPRESSED || entry.uncompressedSize > 1024 * 1024 && entry.uncompressedSize / Math.max(1, entry.compressedSize) > 250) throw new InvalidPackage('O arquivo excede os limites de descompactação.');
      if (/(?:^|\/)(?:embeddings|activex)\//i.test(name) || /(?:vbaProject|\.ole$)/i.test(name) || /^ppt\/.*\.bin$/i.test(name)) throw new InvalidPackage('Macros e objetos incorporados não são aceitos.');
      if (name === '[Content_Types].xml') hasTypes = true;
      if (name === 'ppt/presentation.xml') hasPresentation = true;
      if (name.endsWith('/')) continue;
      const isXml = name === '[Content_Types].xml' || lower.endsWith('.rels');
      const stream = await new Promise<Readable>((resolve, reject) => zip.openReadStream(entry, (err, value) => err ? reject(err) : resolve(value)));
      const xml = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let actualEntry = 0;
        stream.on('data', (chunk: Buffer) => {
          actualEntry += chunk.length;
          actualTotal += chunk.length;
          if (cancelled() || actualEntry > MAX_ENTRY || actualTotal > MAX_UNCOMPRESSED || isXml && actualEntry > 2 * 1024 * 1024) {
            stream.destroy(new InvalidPackage('Conteúdo descompactado excede os limites.'));
            return;
          }
          if (isXml) chunks.push(chunk);
        });
        stream.once('error', reject);
        stream.once('end', () => {
          try { resolve(isXml ? new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) : ''); }
          catch { reject(new InvalidPackage('Metadados XML precisam usar UTF-8.')); }
        });
      });
      if (isXml) {
        if (/\u0000|<!DOCTYPE|<!ENTITY/i.test(xml) || /<\?xml[^>]+encoding\s*=\s*["'](?!utf-8["'])/i.test(xml)) {
          throw new InvalidPackage('Metadados XML inválidos.');
        }
        if (/vbaProject|macroEnabled|oleObject|application\/vnd\.ms-office\.activeX/i.test(xml)) throw new InvalidPackage('Macros e objetos incorporados não são aceitos.');
        if (lower.endsWith('.rels')) checkRelationships(xml);
      }
    }
  } catch (error) {
    zip.close();
    if (error instanceof InvalidPackage) throw error;
    throw new InvalidPackage('Não foi possível validar o pacote PPTX.');
  }
  if (!hasTypes || !hasPresentation) throw new InvalidPackage('O arquivo não é uma apresentação PPTX válida.');
}

export function setupPowerpoint(app: Express, dataPath: string, isLocal: (req: IncomingMessage) => boolean): void {
  const stagingDir = path.resolve(dataPath, 'upload-staging');
  let active: symbol | null = null;
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, _file, callback) => callback(null, (req as Request & { pptTemp?: string }).pptTemp ?? stagingDir),
      filename: (_req, _file, callback) => callback(null, `source-${randomUUID()}.pptx`),
    }),
    limits: { fileSize: MAX_UPLOAD, files: 1, fields: 0, parts: 1 },
  }).single('file');

  app.get(routePath, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!requestAllowed(req, isLocal)) return res.sendStatus(404);
    return res.json({ available: !!await findSoffice() });
  });

  app.post(routePath, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!requestAllowed(req, isLocal) || req.get('x-compositor-tool') !== 'powerpoint') return res.sendStatus(403);
    if (active) return res.status(409).json({ error: 'Já há uma apresentação sendo convertida.' });
    const job = Symbol();
    active = job;
    const release = () => { if (active === job) active = null; };
    void (async () => {
      let tempDir: string | undefined;
      let failed: ConversionFailure | undefined;
      let childCancelled = false;
      const cancel = () => { childCancelled = true; };
      req.once('aborted', cancel);
      res.once('close', () => { if (!res.writableEnded) cancel(); });
      try {
        await mkdir(stagingDir, { recursive: true });
        tempDir = await mkdtemp(path.join(stagingDir, 'pptx-'));
        (req as Request & { pptTemp?: string }).pptTemp = tempDir;
        await mkdir(path.join(tempDir, 'profile', 'user'), { recursive: true });
        const registry = `<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema"><oor:item oor:path="/org.openoffice.Office.Common/Security/Scripting"><oor:prop oor:name="MacroSecurityLevel" oor:op="fuse" oor:type="xs:int"><oor:value>3</oor:value></oor:prop></oor:item></oor:items>`;
        await writeFile(path.join(tempDir, 'profile', 'user', 'registrymodifications.xcu'), registry, 'utf8');
        if (childCancelled || req.aborted || res.destroyed) return;
        await new Promise<void>((resolve, reject) => upload(req, res, error => {
          if (error) {
            const tooLarge = typeof error.code === 'string' && error.code.startsWith('LIMIT_');
            return reject(new ConversionFailure(tooLarge ? 'O PPTX deve ter até 80 MB.' : 'Envie um único arquivo PPTX.', tooLarge ? 413 : 400));
          }
          resolve();
        }));
        if (childCancelled || res.destroyed) return;
        const file = req.file;
        if (!file || path.extname(file.originalname).toLowerCase() !== '.pptx') throw new ConversionFailure('Envie um arquivo .pptx.');
        try { await validatePackage(file.path, () => childCancelled || res.destroyed); }
        catch (error) {
          if (childCancelled || res.destroyed) return;
          throw new ConversionFailure(error instanceof InvalidPackage ? error.message : 'Não foi possível validar o PPTX.');
        }
        const binary = await findSoffice();
        if (!binary) throw new ConversionFailure('LibreOffice não está disponível neste computador. Use a importação de PDF ou instale o LibreOffice.', 503);
        const profileUri = pathToFileURL(path.join(tempDir, 'profile')).href;
        if (childCancelled || res.destroyed) return;
        await runSoffice(binary, ['--headless', '--nologo', '--nodefault', '--nofirststartwizard', `-env:UserInstallation=${profileUri}`, '--convert-to', 'pdf:impress_pdf_Export', '--outdir', tempDir, file.path], TIMEOUT_MS, () => childCancelled || res.destroyed);
        if (childCancelled || res.destroyed) return;
        const pdfPath = path.join(tempDir, `${path.basename(file.path, '.pptx')}.pdf`);
        const pdfStat = await stat(pdfPath).catch(() => undefined);
        if (!pdfStat?.isFile() || pdfStat.size < 8 || pdfStat.size > MAX_PDF) {
          throw new ConversionFailure('O PDF convertido está vazio ou excede 80 MB.');
        }
        const header = Buffer.alloc(5);
        const fileHandle = await open(pdfPath);
        try { await fileHandle.read(header, 0, header.length, 0); }
        finally { await fileHandle.close(); }
        if (header.toString('ascii') !== '%PDF-') throw new ConversionFailure('LibreOffice não gerou um PDF válido.');
        release();
        res.type('application/pdf').set('Content-Length', String(pdfStat.size));
        await pipeline(createReadStream(pdfPath), res);
      } catch (error) {
        failed = error instanceof ConversionFailure ? error : new ConversionFailure('Não foi possível converter a apresentação.', 500);
      } finally {
        req.off('aborted', cancel);
        if (tempDir && path.dirname(tempDir) === stagingDir) {
          await rm(tempDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => undefined);
        }
        release();
        if (failed && !childCancelled && !res.destroyed && !res.headersSent) res.status(failed.status).json({ error: failed.message });
      }
    })();
  });
}
