import { kinds } from '../shared/show.js';
import type { ShowItem } from '../shared/show.js';

export const blockFormMarkup = `
  <form id="library-block-form" class="library-block-form" aria-labelledby="library-block-heading" hidden>
    <div>
      <h3 id="library-block-heading">Salvar bloco do roteiro</h3>
      <p>Marque os itens que deseja reutilizar. O bloco guarda a ordem, os textos e os ajustes visuais.</p>
    </div>
    <label class="library-block-name">Nome do bloco
      <input name="title" required maxlength="80" placeholder="Ex.: Abertura do congresso" autocomplete="off">
    </label>
    <fieldset>
      <legend>Itens do roteiro</legend>
      <div id="library-block-choices" class="library-block-choices"></div>
    </fieldset>
    <footer class="library-block-actions">
      <span id="library-block-count" class="library-anchor" role="status"></span>
      <button id="library-block-back" type="button">Voltar</button>
      <button id="library-block-submit" class="primary" type="submit" disabled>Salvar bloco</button>
    </footer>
  </form>`;

export function setupBlockForm(onSave: (title: string, ids: string[], revision: number) => void, onBack: () => void) {
  const form = document.querySelector<HTMLFormElement>('#library-block-form')!;
  const title = form.elements.namedItem('title') as HTMLInputElement;
  const choices = document.querySelector('#library-block-choices')!;
  const count = document.querySelector('#library-block-count')!;
  const submit = document.querySelector<HTMLButtonElement>('#library-block-submit')!;
  const back = document.querySelector<HTMLButtonElement>('#library-block-back')!;
  let revision = 0;
  let available = false;

  const selected = () => Array.from(choices.querySelectorAll<HTMLInputElement>('input:checked'), input => input.value);
  function refresh() {
    const total = selected().length;
    const message = total > 30 ? 'Marque até 30 itens por bloco.' : total === 1 ? '1 item marcado' : `${total} itens marcados`;
    if (count.textContent !== message) count.textContent = message;
    submit.disabled = !available || !title.value.trim() || total === 0 || total > 30;
  }
  form.oninput = refresh;
  form.onsubmit = event => {
    event.preventDefault();
    if (!submit.disabled) onSave(title.value.trim(), selected(), revision);
  };
  back.onclick = onBack;

  return {
    open(items: ShowItem[], afterId: string | null, version: number) {
      form.reset();
      revision = version;
      choices.replaceChildren(...items.map(item => {
        const row = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = item.id;
        input.checked = item.id === afterId;
        const text = document.createElement('span');
        text.textContent = item.title;
        const kind = document.createElement('small');
        kind.textContent = kinds[item.kind];
        text.append(kind);
        row.append(input, text);
        return row;
      }));
      form.hidden = false;
      refresh();
      title.focus();
    },
    close() { form.hidden = true; },
    enable(value: boolean) {
      available = value;
      if (!form.hidden) refresh();
    },
    get revision() { return revision; },
  };
}
