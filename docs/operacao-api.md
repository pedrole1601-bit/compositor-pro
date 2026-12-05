# Contrato de operação para o front-end

O aplicativo Electron usa a mesma origem para a interface da Operação e o servidor. No Windows, o endereço padrão é `http://127.0.0.1:47926`. Use caminhos relativos nas requisições da interface. O servidor restringe os endpoints de roteiro ao computador do operador.

| Método | Caminho | Resposta |
| --- | --- | --- |
| GET | `/api/roteiro/verificacao` | `{ missing, sceneItems, scenes, assets, bytes, needsSetup }`. `missing` contém dependências impeditivas com `itemId`, `title`, `file` e `reason` (`missing`, `invalid` ou `scene`). `scenes` e `assets` são as quantidades válidas e únicas. `needsSetup` contém `title` e `detail` para configuração no destino. |
| GET | `/api/roteiro/pacote` | Download ZIP `.cpro`. Dispare o download por link para permitir streaming sem alocar o pacote inteiro na interface. |
| POST | `/api/roteiro/pacote` | Aceita `multipart/form-data` com um único campo `file` e o cabeçalho `x-roteiro-revisao` com `ShowState.revision`. Responde `{ items, scenes, images, videos }`. |

Trate `409` como ação necessária do operador. Pode indicar saída visível, revisão desatualizada, importação em andamento ou dependência ausente na exportação. `422` indica pacote inválido ou incompatível, `413` indica o limite de tamanho do upload e `507` espaço insuficiente. Erros retornam `error` quando há uma mensagem para exibir. Depois de importar, a interface recebe o novo roteiro pelo WebSocket `/show-live`.

O estado do perfil `operator` inclui `resume`, uma posição opcional para selecionar na prévia, e `recoveredLibrary`, que informa a leitura da cópia anterior. Selecionar na prévia é uma ação local de interface. Um `cue` explícito publica no telão. O estado de palco e o controle remoto seguem o roteiro ao vivo e recebem somente seu escopo de dados.

## Biblioteca da Operação

`GET /api/biblioteca` lista `{ entries }` em acesso local. Cada entrada traz `kind` (`scene`, `video` ou `block`), `id`, `title` e `detail` quando aplicável. Vídeos trazem `url`. Blocos trazem resumos ordenados `items: [{ title, kind, slideCount }]`. Os valores opcionais `preset: true` e `format: 'pdf'` identificam modelos integrados e PDFs.

- `GET /api/biblioteca/blocos/:id/:index?slide=0` devolve `{ item }` com o slide solicitado para a prévia local. Os índices começam em zero.

- `GET /api/biblioteca/blocos/:id/:index?slide=0` devolve `{ item }` com um único slide para a prévia local. Índices começam em zero. Uma referência indisponível retorna `409`.
- `library-block-save` recebe `{ title, ids, revision }` e devolve `{ libraryBlockSaved: { id } }`. O servidor salva cópias dos itens selecionados na ordem do roteiro. `library-block-delete` recebe `{ id }` de um bloco salvo e devolve `{ libraryBlockDeleted: { id } }`. Cópias já inseridas continuam no roteiro.
- `library-add` recebe `{ kind, id, afterId, revision }`. Use `afterId: null` para inserir no fim. O servidor verifica a revisão e todos os recursos do lote antes de salvar. Após confirmar com `{ libraryAdded: { id, ids, count } }`, envia o roteiro atualizado. O `id` principal corresponde ao primeiro item inserido. A saída ao vivo só muda com comando de apresentação.
- `library-undo` recebe `{ id }` do primeiro item e responde `{ libraryUndone: true }`. Desfaz a inserção mais recente daquela conexão se a revisão ainda corresponde ao roteiro e as cópias estão fora do ar.
- `POST /api/biblioteca/pdf` recebe o cabeçalho `x-compositor-tool: pdf-slides` e um formulário com `title` e até 40 campos `pages` em JPEG. A interface renderiza o PDF localmente para gerar essas páginas. A resposta `201` traz `{ id, pages }` de um bloco inserível. O item do bloco tem `kind: 'cena'`, `look.background: 'paginas'` e o campo `image` em cada slide. O catálogo é local. O pacote `.cpro` inclui as páginas usadas pelo roteiro.
- `GET /api/biblioteca/powerpoint` responde `{ available }` para o LibreOffice local. `POST` no mesmo caminho exige `x-compositor-tool: powerpoint`, mesma origem e acesso local. Recebe um `.pptx` de até 80 MB no campo `file` e devolve PDF. A interface converte as páginas desse PDF pelo mesmo fluxo da Biblioteca. A conversão recusa objetos ativos e mídia externa.

## Estilos de fundo

- `GET /api/fundos` responde `{ presets }`. Cada estilo contém `id`, `title` e `recipe`. O catálogo local aceita até 200 estilos.
- `POST /api/fundos` salva uma cópia de `{ title, recipe }` e responde `201 { preset }`. `PUT /api/fundos/:id` atualiza o fundo mantendo o ID e responde `{ preset }`. `DELETE /api/fundos/:id` remove uma entrada e responde `{ deleted: true }`. As mutações exigem `x-compositor-tool: background-presets`, acesso local e mesma origem.
- `recipe` inclui `background`, `color`, `speed`, `shade` e os campos opcionais `accentColor`, `intensity`, `vignette`, `grain`, `seed`, `patternScale` (50–200) e `patternAngle` (−180–180). Aplicar a receita a um item incorpora seus valores ao visual do roteiro, que segue no pacote `.cpro`. O catálogo de estilos pessoais permanece local.
- `recipe.layers` guarda de uma a seis camadas da base para o topo. Cada camada tem ID, nome, fonte, visibilidade, opacidade, mistura, transformação e movimento. Imagens JPG/PNG/WebP e vídeos MP4/WebM usam o caminho da Biblioteca local. O pacote de evento inclui as mídias das camadas do roteiro e remapeia os endereços ao importar.

## Comandos de saída ao vivo

- `backdrop-show` aceita `{ kind: 'style' | 'video', id, shade?, speed? }` e responde `{ backdropSaved: true }`. Para `style`, pode receber `recipe` e `title`. O campo `recipe.background` identifica o mesmo modelo gerado de `id`. A camada altera apenas o fundo de itens textuais e aparece em `state.liveBackdrop` na Operação, projeção e espelho. `backdrop-clear` restaura o fundo original. Preto, troca de projeto e publicação de item visual limpam a camada.
- `output-lock` recebe `{ locked: boolean }`. Enquanto `state.outputLocked` está ativo, o servidor suspende avanço por batida e bloqueia comandos que alteram a projeção, preservando o comando Preto. Preparação, prévia e recados de palco continuam disponíveis.
- `auto-start` recebe `{ seconds, repeat }` para avançar os slides do item ao vivo. `state.autoAdvance` no operador traz `{ seconds, repeat, nextAt }` ou `null`. `auto-stop` encerra. A trava, Preto, avanço manual e troca de item também encerram a sequência. Avanço por batida e por tempo usam uma modalidade por vez.

## Recados de palco

O operador envia `stage-message` com `{ text, target }`. Use `target: null` para todos os perfis ou o ID de um retorno configurado. `stage-message-clear` retira o recado. O servidor confirma ambos com `{ stageMessageSaved: true }`. O operador e os retornos elegíveis recebem `state.stageMessage`. A projeção, o espelho e o celular omitem o recado. Em rede, cada URL de palco usa um token vinculado ao perfil. O recado fica na sessão e desaparece ao reabrir o aplicativo.

## Portabilidade

O `.cpro` é um ZIP. O `manifest.json` usa `schema: "compositor-pro-rundown"`, `version: 2`, `library` com o roteiro, `scenes` com somente as cenas vinculadas e `media` com entradas `{name, size, sha256}`. Os arquivos ficam em `media/<name>`. A versão 1 continua importável. O limite é de 2 GiB, com até 300 mídias e manifesto de até 1 MiB. A checagem identifica ausência e cabeçalho inválido. O ensaio no destino confirma a reprodução e o enquadramento físico.

Cada cena mantém sua resolução de origem. Imagens e vídeos locais de cenas são copiados e seus vínculos são atualizados no destino. Em caso de colisão, uma cena que difere ganha ID próprio. O roteiro importado passa a usar esse ID. O catálogo e o roteiro são recuperados juntos se a gravação for interrompida. Câmeras, endereços externos e cenas legadas sem ID exigem conferência. Os perfis de tela são do computador de destino.

## Cenas no roteiro

- `Look.sceneId` é opcional e identifica a cena usada quando `background` vale `cena`. Roteiros antigos sem ID nesse modo continuam seguindo a cena ativa do editor legado. O catálogo mantém os IDs após reiniciar.
- `GET /api/compositor/scenes` lista o catálogo. `GET /api/compositor/scene-preview/:id` devolve `{ scene, resolution }` em acesso local. Para o telão, operador e projeção recebem `ShowState.sceneSource` apontando para a versão publicada. Ao editar camadas ou salvar o vínculo, a versão publicada continua em exibição até o próximo comando de apresentação relevante.
- Um item de `kind: 'cena'` pode ter um slide com texto vazio, para usar só o visual. O título do item continua disponível no roteiro e nas telas de operação.
- O Editor abre no contexto `item`, `slide` e `cena`. Ao voltar à Operação, `item` e `slide` restauram a seleção e `cena` carrega na prévia uma cena recém-criada. Editar no modo contextual salva o catálogo local e não ativa a saída legada.

## Ferramentas do telão

- `GET /espelho` é a janela visual e muda para incorporação pelo próprio aplicativo. O role WebSocket `mirror` tem leitura local e recebe o visual publicado, inclusive `sceneSource`, `videoStartedAt` e `overlay`. A camada `telao` e seu tipo antigo `holyrics` usam o espelho. A renderização interna omite essas camadas em cenas abertas pelo espelho.
- `POST /api/ferramentas/qr` recebe JSON `{ value }` e o cabeçalho `x-compositor-tool: qr`. Retorna `{ png }` como uma URL de dados PNG. O texto é codificado localmente e aceita até 512 bytes UTF-8.
- No WebSocket, o operador publica `overlay-show` com `{ overlay: { type, title, body, position, seconds, value? } }`. Avisos usam `notice` com `lower`, `upper` ou `center`. QR usa `qr` com `right` ou `center` e inclui `value`. Use `seconds: 0` para retirar manualmente ou um inteiro de 5 a 180 segundos. `overlay-clear` retira só a sobreposição.
- `overlay-show` também aceita `timer` com `timerMode: 'countdown' | 'stopwatch' | 'clock'`, `running`, `elapsedMs` e `seconds` para a duração da contagem. O servidor fornece `startedAt`. `score` usa `teamA`, `teamB`, `scoreA` e `scoreB`, de 0 a 999 pontos. `testscreen` usa `position: 'center'`. Tempo, placar e teste de tela permanecem até retirar, substituir ou apagar o telão.
- Operador e projeção recebem `ShowState.overlay`. Retorno de palco e celular recebem seus estados habituais. Ocultar letra preserva a sobreposição. Apagar o telão a encerra. A prévia da ferramenta é local e nunca é enviada automaticamente.
- `GET /api/ferramentas/conversor` informa `{ available }`. `POST /api/ferramentas/conversor/:preset` recebe `multipart/form-data` com `file` e o cabeçalho `x-compositor-tool: convert`. Presets `mp4-1080`, `mp4-720`, `webm-720`, `png` e `jpg`. Retorna `{ url, nome, tipo, tamanho }` para uma cópia nova na biblioteca local. O limite de entrada é 512 MiB. A operação usa um processo local de FFmpeg e aceita um trabalho de cada vez.
