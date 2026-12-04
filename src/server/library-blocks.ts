import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { defaultLook, generated, type Generated, type Look, type ShowItem } from '../shared/show.js';

export interface LibraryBlock {
  id: string;
  title: string;
  items: ShowItem[];
  preset?: true;
}

const blockItem = (id: string, title: string, kind: ShowItem['kind'], text: string, background: Generated, color: string,
  effect: Look['effect'] = 'dissolve'): ShowItem => ({
  id, title, kind, reference: '', bpm: 80,
  slides: [{ label: '', text, beat: null }],
  look: { ...defaultLook, background, color, effect, shade: 28, seed: generated[background].seed,
    accentColor: (generated[background] as { accentColor?: string }).accentColor ?? color },
});

const presets: LibraryBlock[] = [
  { id: 'preset-culto', title: 'Abertura de culto', preset: true, items: [
    blockItem('p-culto-boas-vindas', 'Boas-vindas', 'aviso', 'Sejam todos bem-vindos!\nÉ uma alegria estarmos juntos.', 'aurora', '#e6c77a', 'rastroluz'),
    blockItem('p-culto-oracao', 'Oração de abertura', 'passagem', 'Que este encontro seja de paz, comunhão e esperança.', 'nevoa', '#e5c4ae'),
  ] },
  { id: 'preset-evento', title: 'Abertura de evento', preset: true, items: [
    blockItem('p-evento-abertura', 'Abertura', 'aviso', 'Nosso evento vai começar.\nAcomode-se e aproveite!', 'bokeh', '#da9b61', 'rastroluz'),
    blockItem('p-evento-agenda', 'Programação', 'aviso', 'Confira a programação de hoje.', 'prisma', '#cdb4f4'),
  ] },
  { id: 'preset-encerramento', title: 'Encerramento e agradecimento', preset: true, items: [
    blockItem('p-encerramento-mensagem', 'Até breve', 'aviso', 'Obrigado por fazer parte deste encontro.\nAté a próxima!', 'pelicula', '#4d88b4'),
    blockItem('p-encerramento-aviso', 'Avisos finais', 'aviso', 'Tenha um ótimo retorno.\nAté breve!', 'ondas', '#a9d9f2'),
  ] },
];

function validateCatalog(value: unknown): LibraryBlock[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error('Catálogo de blocos inválido ou acima do limite.');
  const ids = new Set<string>();
  const blocks = value.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('Catálogo de blocos inválido.');
    const block = raw as LibraryBlock;
    if (typeof block.id !== 'string' || !/^block-[\da-f]{24}$/.test(block.id) || ids.has(block.id) ||
        typeof block.title !== 'string' || !block.title.trim() || block.title.length > 80 ||
        !Array.isArray(block.items) || block.items.length < 1 || block.items.length > 30 || block.preset !== undefined) {
      throw new Error('Catálogo de blocos inválido.');
    }
    ids.add(block.id);
    return { id: block.id, title: block.title, items: block.items };
  });
  if (JSON.stringify(blocks).length > 2_000_000) throw new Error('Catálogo de blocos grande demais.');
  return blocks;
}

export function createLibraryBlocks(dataPath: string, validateItems: (value: unknown) => ShowItem[]) {
  const file = path.join(dataPath, 'biblioteca-blocos.json');
  let blocks: LibraryBlock[] = [];
  let loadError: Error | null = null;
  try {
    blocks = validateCatalog(JSON.parse(readFileSync(file, 'utf8')));
    blocks = blocks.map(block => ({ ...block, items: validateItems(block.items) }));
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') loadError = new Error('Não foi possível ler o catálogo salvo de blocos.', { cause: error });
  }
  const assertAvailable = () => { if (loadError) throw loadError; };
  const persist = (next: LibraryBlock[]) => {
    assertAvailable();
    const validated = validateCatalog(next).map(block => ({ ...block, items: validateItems(block.items) }));
    mkdirSync(dataPath, { recursive: true });
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, JSON.stringify(validated), { flush: true });
    renameSync(temporary, file);
    blocks = validated;
  };
  function saveItems(title: string, items: ShowItem[]): string {
    if (blocks.length >= 100) throw new Error('A biblioteca já tem o limite de 100 blocos salvos.');
    const block: LibraryBlock = { id: `block-${randomBytes(12).toString('hex')}`, title: title.trim(), items };
    persist([...blocks, block]);
    return block.id;
  }
  return {
    list(): LibraryBlock[] { assertAvailable(); return [...presets, ...blocks]; },
    save(title: unknown, ids: unknown, library: ShowItem[]): string {
      assertAvailable();
      if (typeof title !== 'string' || !title.trim() || title.length > 80 || !Array.isArray(ids) || ids.length < 1 || ids.length > 30 ||
          ids.some(id => typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) || new Set(ids).size !== ids.length) {
        throw new Error('Informe um título e uma lista válida de até 30 itens sem duplicatas.');
      }
      const selected = new Set(ids as string[]);
      const items = library.filter(item => selected.has(item.id)).map(item => structuredClone(item));
      if (items.length !== selected.size) throw new Error('Um item selecionado não está mais no roteiro. Reabra a biblioteca e tente novamente.');
      return saveItems(title, items);
    },
    saveDeck(title: string, item: ShowItem): string { return saveItems(title, [item]); },
    delete(id: unknown): void {
      assertAvailable();
      if (typeof id !== 'string' || !/^block-[\da-f]{24}$/.test(id)) throw new Error('Identificador de bloco inválido.');
      if (!blocks.some(block => block.id === id)) throw new Error('Bloco salvo não encontrado; modelos prontos não podem ser excluídos.');
      persist(blocks.filter(block => block.id !== id));
    },
    get(id: unknown): LibraryBlock | undefined {
      assertAvailable();
      return [...presets, ...blocks].find(block => block.id === id);
    },
  };
}
