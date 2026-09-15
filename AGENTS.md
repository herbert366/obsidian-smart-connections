# AGENTS.md

Guia operacional curto para este plugin do Obsidian.

## Invariantes

- Preserve as autoridades existentes para busca, selecao e escrita de frontmatter; nao crie fluxos paralelos sem necessidade.
- Ao alterar o artefato carregado, incremente `manifest.json` e mantenha `package.json` e `package-lock.json` sincronizados.
- Mantenha artefatos temporarios e saidas regeneraveis fora do commit.

## Validacao

- Rode `npm test` e `npm run build` antes de concluir mudancas de codigo.
- Para mudancas visiveis no plugin, recarregue o plugin e as abas afetadas no Obsidian antes do smoke test.

## Deploy local

- O build gera os artefatos em `dist/`, mas o Obsidian ativo usa `F:\Herbert\Obsidian\Mind\.obsidian\plugins\smart-connections`.
- Depois de `npm run build`, promova `dist/main.js`, `dist/manifest.json` e `dist/styles.css` para esse diretorio antes de recarregar o plugin.
- Apos promover os arquivos, recarregue o plugin Smart Connections e as abas afetadas no Obsidian.
