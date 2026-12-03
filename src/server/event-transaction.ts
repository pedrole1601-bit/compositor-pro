import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const files = ['roteiro.json', 'roteiro.json.anterior', 'compositor-scenes.json'] as const;
const backup = 'importacao-pacote-pendente.json';

function readOptional(file: string): string | null {
  try { return readFileSync(file, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function replace(file: string, text: string): void {
  const pending = `${file}.importacao.tmp`;
  writeFileSync(pending, text, { flush: true });
  renameSync(pending, file);
}

export function recoverEventImport(dataPath: string): void {
  const file = path.join(dataPath, backup);
  const text = readOptional(file);
  if (text === null) return;
  const previous: unknown = JSON.parse(text);
  if (!Array.isArray(previous) || previous.length !== files.length || previous.some(value => value !== null && typeof value !== 'string')) {
    throw new Error('A cópia de recuperação da importação está inválida.');
  }
  files.forEach((name, i) => {
    const destination = path.join(dataPath, name);
    if (previous[i] === null) rmSync(destination, { force: true });
    else replace(destination, previous[i]);
  });
  rmSync(file);
}

export function commitEventImport<T>(dataPath: string, save: () => T): T {
  mkdirSync(dataPath, { recursive: true });
  const file = path.join(dataPath, backup);
  if (readOptional(file) !== null) throw new Error('Reabra o aplicativo para recuperar a importação anterior.');
  replace(file, JSON.stringify(files.map(name => readOptional(path.join(dataPath, name)))));
  try {
    const result = save();
    rmSync(file);
    return result;
  } catch (error) {
    recoverEventImport(dataPath);
    throw error;
  }
}
