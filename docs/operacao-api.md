# Contrato de operação para o front-end

O aplicativo Electron usa a mesma origem para a interface da Operação e o servidor. No Windows, o endereço padrão é `http://127.0.0.1:47926`. Use caminhos relativos nas requisições da interface. O servidor restringe os endpoints de roteiro ao computador do operador.

| Método | Caminho | Resposta |
| --- | --- | --- |
| GET | `/api/roteiro/verificacao` | `{ missing, sceneItems, bytes }`. Cada ocorrência de `missing` traz `itemId`, `title`, `file` e `reason` (`missing` ou `invalid`). Cada `sceneItems` traz `itemId` e `title`. `bytes` soma os vídeos válidos e usados, contando cada arquivo uma vez. |
| GET | `/api/roteiro/pacote` | Download ZIP `.cpro`. Dispare o download por link para permitir streaming sem alocar o pacote inteiro na interface. |
| POST | `/api/roteiro/pacote` | Aceita um `multipart/form-data` com um único campo `file` e o cabeçalho `x-roteiro-revisao` com `ShowState.revision`. Responde `{ items, videos }`. |

Trate `409` como ação necessária do operador. Pode indicar saída visível, revisão desatualizada, importação em andamento ou vídeo ausente na exportação. `422` indica pacote inválido ou incompatível, `413` indica o limite de tamanho do upload e `507` espaço insuficiente. Erros retornam `error` quando há uma mensagem para exibir. Depois de importar, a interface recebe o novo roteiro pelo WebSocket `/show-live`.

O estado do perfil `operator` inclui `resume`, uma posição opcional para selecionar na prévia, e `recoveredLibrary`, que informa a leitura da cópia anterior. Selecionar na prévia é uma ação local de interface. Um `cue` explícito publica no telão. O estado de palco e o controle remoto seguem o roteiro ao vivo e recebem somente seu escopo de dados.

## Portabilidade

O `.cpro` é um ZIP. O `manifest.json` usa `schema: "compositor-pro-rundown"`, `version: 1`, `library` com a lista ordenada e `media` com entradas `{name, size, sha256}`. Os vídeos ficam em `media/<name>`. A importação valida as referências e a integridade de cada arquivo antes de trocar o roteiro. O limite é de 2 GiB, com até 150 vídeos e um manifesto de até 1 MiB. Os vídeos de mesmo conteúdo e extensão podem compartilhar o arquivo no destino. A checagem prévia identifica ausência e cabeçalho inválido e o teste de reprodução confirma se o computador decodifica o vídeo.

O pacote transporta roteiro, texto, efeitos, fundos procedurais e os vídeos referenciados. Já as cenas do editor e os perfis de tela são configurações locais. Para uma interface sem mudanças visuais grandes, mantenha a verificação, a exportação e a explicação sobre cenas na mesma ação do roteiro.
