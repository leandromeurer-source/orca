# Onça — Plano e Spec

Aprovado pelo dono em 26/12/2026 a partir das telas simuladas (identidade, tela principal, atividade, terminal,
arquivadas e Abrir trabalho).

## Objetivo

Deixar o app mais amigável para quem não programa: marca nova (Onça), menu da esquerda simples com conversas
avulsas, projetos e trabalhos, arquivamento de conversas, painel da direita com contexto, compactação, custo e
"manter ligado", e uma visão de atividade e terminal explicada em português.

## Decisões

- **Marca**: a Onça inteira em poucos traços (marca Salto) vira o logo; tema claro em papel areia e tema escuro em tinta/azul-noite com
  verde-água como cor de ação. Nome visível "Onça" no lugar de "Orca" nos pontos principais.
- **Conversas**: o mecanismo de threads existente passa a ser a lista de conversas. "Concluídas" vira
  "Arquivadas". Arquivar usa o registro `done/archived` já existente; nenhum dado novo é criado.
- **Conversas avulsas**: seção de threads ligada por padrão e no topo; o "Início" vira "Conversas avulsas".
- **Projetos**: "Abrir trabalho" usa o fluxo existente de criação de worktree. O checkout principal (`main`) fica
  oculto por padrão.
- **Painel da direita**: nova aba "Conversa" com Contexto + Compactar (dispara `/compact` no transporte
  estruturado da conversa), Custo estimado (soma dos tokens dos turnos do diário × tabela de preços
  compartilhada; sem preço, mostra "—") e Manter ligado (liga/desliga o `computerAwakeMode` existente).
  As ferramentas de programador ficam nas demais abas.
- **Atividade e Terminal**: a atividade mostra os passos da conversa com cores por estado e explicação em
  português; o terminal ganha uma faixa "Agora" e legenda de estados sem alterar o conteúdo do shell.
- **Fronteira**: tudo é renderer; nenhum segredo, IPC novo ou decisão de servidor. Custo é informativo e
  marcado como estimativa. Permissões e dados continuam no processo principal.

## Spec (critérios de aceite)

1. **Identidade**
   - O logo do app é a marca Salto da Onça; o nome visível na barra de título e na abertura é "Onça".
   - Tema escuro usa fundo `#070B10`, painéis `#0E1722`, texto `#F2EDE3`, ação `#5FE0CB`; tema claro usa papel
     areia e verde-água escuro para contraste. Texto e ações continuam legíveis nos dois temas.
2. **Menu da esquerda**
   - "Conversas avulsas" aparece no topo e vem ligada por padrão.
   - Projetos abaixo, com botão visível "Abrir trabalho" por projeto, que abre o fluxo existente de trabalho.
   - O checkout principal (main) não aparece na lista de trabalhos.
   - Cada conversa tem "Arquivar conversa"; o botão "Conversas arquivadas" abre a lista completa com busca,
     "Reabrir" e "Apagar". Reabrir devolve a conversa à lista; nada é apagado ao arquivar.
3. **Painel direito "Conversa"**
   - Aba própria com cartões: Contexto (barra e percentual), botão "Compactar conversa", Custo estimado em
     US$ e equivalente em R$ quando houver preço, e chave "Manter ligado" que reflete e altera o estado real.
   - Sem conversa ativa, mostra um estado vazio explicando que a conversa aberta aparece ali.
   - Compactar só aparece quando a conversa aceita comando; se falhar, mostra o erro sem esconder.
4. **Atividade**
   - Lista os passos da conversa (comandos, leitura, edição, erro, permissão) em português, com as cores de
     estado: azul (lendo/pensando), lilás (rodando comando), verde (feito), areia quente (precisa de você),
     brasa (erro). Comando original visível.
5. **Terminal**
   - Faixa "Agora" com o que está rodando em português e barra de estado com cores; o conteúdo do terminal
     não muda.
6. **Provas**
   - Fixtures e capturas das telas; testes automatizados apenas do cálculo de custo e da seleção/filtro de
     conversas arquivadas; `pnpm check:changed` verde antes de empurrar; guardião sem achado.

## Fora do escopo desta entrega

- Renomear pacote, binário, URL ou ID do app (continua `orca` por compatibilidade de atualização).
- Traduzir todos os textos do app para português; apenas as telas e fluxos acima.
- Explicar comandos arbitrários com IA: as explicações vêm de um catálogo por tipo de comando e do estado do
  turno; quando não há explicação conhecida, mostra o comando original.
