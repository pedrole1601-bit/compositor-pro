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

`GET /api/biblioteca` lista `{ entries }` em acesso local. Cada entrada traz `kind` (`scene` ou `video`), `id`, `title`, informações de origem em `detail` quando aplicável e `url` para vídeo. O Editor e a Operação compartilham as cenas nomeadas e as mídias locais já existentes.

O comando WebSocket `library-add` recebe `{ kind, id, afterId, revision }`. Use `afterId: null` para inserir no fim. O servidor confere a revisão e a disponibilidade do recurso antes de salvar. Após confirmar com `{ libraryAdded: { id } }`, envia o roteiro atualizado. A saída ao vivo só muda com o próximo comando de apresentação.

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
