# Onça local neste Mac

O Onça instalado é uma build local do Orca com as mudanças de marca/idioma do Onça:

- App: `/Applications/Onça.app` (bundle `com.stablyai.orca.onca`, `CFBundleName` continua `Orca` para as chaves do cofre).
- Perfil separado: `~/Library/Application Support/onca`; o perfil oficial `.../orca` não é tocado.
- Branch: `leandromeurer-source/onca-brand-design`; o worktree atual fica em `~/orca/workspaces/orca/pencilfish`.
- Atualizador automático: LaunchAgent `com.stably.onca.updater`, a cada 30 min. Script em
  `~/Library/Application Support/onca/onca-updater/update-onca.mjs`. Quando o `/Applications/Orca.app` fica
  mais novo, ele busca a tag `vX.Y.Z` no upstream, tenta mesclar na branch do Onça, compila e troca o app;
  se houver conflito, não mexe no Onça instalado e avisa. Log em
  `~/Library/Application Support/onca/onca-updater/update.log`.

## Reconstruir e instalar

Feche o Onça e rode, neste worktree:

```bash
bash config/scripts/onca-local/build-and-install-mac.sh
```

Isso instala dependências, roda `build:desktop`, `build:native`, gera o pacote arm64, aplica o nome/bundle/perfil
do Onça e assina ad-hoc. Se o Onça estiver aberto, o passo de instalação recusa e não troca o app.

## Pedir mudanças usando o Onça

No Onça, abra o projeto **orca**, entre no worktree da branch `leandromeurer-source/onca-brand-design`
(expanda as worktrees ocultas do projeto se precisar) e peça a mudança na conversa. O agente deve:

1. Editar somente o worktree do Onça; nunca o perfil oficial `.../orca`.
2. Rodar os checks do `AGENTS.md` e o guardião.
3. Para atualizar o app instalado, fechar o Onça e rodar o comando acima (ou compilar primeiro e instalar depois).

## Atualizações do Orca

O atualizador só troca o Onça quando o trabalho está limpo e o app está fechado. Em conflito de código ou falha
de build, o app instalado continua funcionando e o log/pendência fica em `~/Library/Application Support/onca/onca-updater/`.
Se o aviso aparecer, peça a um agente para resolver o conflito e rodar o build/instalação.
