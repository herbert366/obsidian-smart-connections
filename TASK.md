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
- O plugin do vault sera atualizado somente com os tres artefatos derivados depois da validacao.

## Validacao

- `npm test` (55 testes passando)
- `npm run build` (concluido)
- Comparacao dirigida com os commits do bundle local.
- Verificacao de que Chat, Lookup e adapters de embedding continuam registrados.

## Artefatos e descarte

- Fonte campeao: este worktree.
- `dist/` e artefatos de teste sao derivados; nao substituir o plugin da vault antes da validacao.
- O bundle atual da vault e referencia comportamental e nao sera editado.

## Subagentes e ownership

- Reconhecimento do bundle: somente leitura.
- Reconhecimento de melhorias v4: somente leitura.
- Reconhecimento de build/dependencias: somente leitura.
- Escritas serao atribuídas por arquivos exclusivos depois do contrato de port ser congelado.
