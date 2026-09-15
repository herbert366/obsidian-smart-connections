# TASK.md

## Objetivo

Transformar o Smart Connections 3.0.80 em um fork fonte organizado que preserve Smart Chat, Smart Lookup e embeddings por API, incorpore os patches comprovados do bundle local e receba melhorias selecionadas do 4.7.2 sem adotar a reescrita v4.

## Etapas

- [x] Criar worktree e branch `custom/3.0.80` a partir do baseline 3.0.80.
- [x] Tornar as dependencias historicas instalaveis e o build reproduzivel.
- [x] Portar diversificacao, deduplicacao, stale filtering, sincronizacao, rotulos e clipboard.
- [x] Portar melhorias v4 compativeis: retarget por historico/bloco/drop e performance complementar.
- [x] Adicionar testes unitarios para os comportamentos portados.
- [x] Gerar e validar `dist/main.js`, `dist/styles.css` e `dist/manifest.json`.
- [x] Revisar o diff final e registrar riscos restantes.

## Status

Worktree criado, port compativel concluido e bundle validado. Contrato congelado:

- Preservar Smart Chat, Smart Lookup e todos os adapters de embedding do 3.0.80.
- Manter o bundle da vault apenas como referencia comportamental.
- Concentrar candidate sampling, stale filtering, deduplicacao e diversificacao em um modulo local testavel, sem editar dependencias compiladas.
- Portar retarget por historico, bloco e drop diretamente para a view v3.
- Portar `score_display` e os rotulos de tipo para o renderer v3.
- Preservar a copia rica de conteudo do bundle.
- Adiar o sistema de componentes configuraveis/footer da v4; ele depende da infraestrutura Smart Environment v3 e nao e um port isolado.

Estado atual:

- Pause/resume, historico, selecao de blocos e drag-and-drop estao integrados na view v3.
- Refresh de targets bloco reimporta a source e limpa o cache de connections.
- Payloads Smart de drag parcialmente invalidos falham fechados, sem fallback nativo.
- O plugin da vault foi atualizado com os tres artefatos derivados apos as validacoes automatizadas; o smoke visual ainda depende de uma janela Obsidian inspecionavel.

## Similarity Review

- A inbox usa o fluxo canonico `SmartSource.vec -> smart_sources.nearest` e nao cria outro sistema de embeddings ou similaridade.
- Candidatos sao mantidos incrementalmente para fontes alteradas/indexadas; o backfill inicial e pequeno e acionado pela view, nunca no startup.
- Links sao derivados dinamicamente dos outlinks resolvidos pelo Obsidian; decisoes persistem em `data.json` com chave de par ordenada por path.
- O runtime atual nao oferece ID estavel independente do path; rename migra registros e delete remove registros envolvidos.
- Clustering, ANN e reprocessamento historico completo permanecem fora do MVP.
- Eventos `create`/`modify` inicializam sources ausentes e reutilizam a fila canonica de reimportacao; refresh remove candidatos obsoletos.
- Candidatos sem `model_key` ou de modelo diferente do atual ficam fora da inbox; sources sem vetor ou `is_gone` limpam seus candidatos.
- A view tolera a corrida entre abertura e carregamento do manager.
- Bundle promovido para a vault: `3.0.89`.
- Smoke real concluido na vault `Mind`: a view exibiu pares reais com scores `0.78` e `0.75`, previews, indicacao `Not linked` e abriu `Coceiras mentais.md` pelo botao da nota.
- Alterar o controle para `>=0.80` exibiu `No pending similarity candidates`; o controle foi restaurado para `0.70` e a persistencia foi confirmada em `data.json`.

## Validacao

- `npm test` (79 testes passando)
- `npm run build` (concluido)
- Comparacao dirigida com os commits do bundle local.
- Verificacao de que Chat, Lookup e adapters de embedding continuam registrados.
- O runtime criou/carregou `similarity_review` em `data.json`; a primeira tentativa ficou bloqueada pela janela minimizada, mas a validacao foi retomada quando a vault ficou visivel.
- Validacao visual posterior: screenshot `C:\Users\Herbert\AppData\Local\Temp\opencode\mind-similarity-open-note.png`, com o plugin carregado na versao `3.0.89`, foi capturado e enviado como evidencia.
- Ainda nao foi feita classificacao de um par real, para nao registrar uma decisao sem julgamento do usuario; persistencia de decisoes permanece coberta por testes do manager, nao por uma classificacao real na vault.
- O estado real persistido contem 151 candidatos canonicos, 26 acima de `0.70`, zero chaves nao canonicas e `backfill_cursor: 3`.
- Casos reais confirmados: candidato acima do threshold, filtragem ao usar `0.80`, ausencia de duplicacao de ordem nas chaves e navegacao para a nota.
- Casos de classificacao/reload de decisao real continuam deliberadamente pendentes para nao inventar julgamento do usuario.

## Artefatos e descarte

- Fonte campeao: este worktree.
- `dist/` e artefatos de teste sao derivados; nao substituir o plugin da vault antes da validacao.
- O bundle anterior da vault foi referencia comportamental; os artefatos atuais foram promovidos somente pelo fluxo de build.

## Subagentes e ownership

- Reconhecimento do bundle: somente leitura.
- Reconhecimento de melhorias v4: somente leitura.
- Reconhecimento de build/dependencias: somente leitura.
- Escritas serao atribuídas por arquivos exclusivos depois do contrato de port ser congelado.
