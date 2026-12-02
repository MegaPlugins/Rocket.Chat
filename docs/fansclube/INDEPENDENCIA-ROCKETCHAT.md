# FansClube — Plano de independência da infraestrutura Rocket.Chat

**Base auditada:** `fansclube-historical-import-7.0.4`  
**Commit-base:** `2108c350257fb775b64914b36450b4e3d0581ab6`  
**Versão observada no servidor:** Rocket.Chat 7.0.4  
**Status:** auditoria inicial; nenhuma remoção ou alteração de banco foi executada por este documento.

## Objetivo

Operar o FansClube em infraestrutura própria, sem registro, autenticação, sincronização, telemetria, gateway ou dependência operacional dos serviços hospedados/comerciais da Rocket.Chat. Preservar mensagens, DDP/WebSocket, E2EE, threads, histórico, Android, integrações próprias e armazenamento R2.

A independência técnica não autoriza remover avisos/licenças de terceiros nem redistribuir componentes cuja licença não permita uso. Componentes Enterprise incompatíveis deverão ser substituídos por implementação própria ou por componentes Community/terceiros com licença compatível.

## Evidências do servidor (consulta somente leitura)

Banco `rocketchat`:

- `Enterprise_License`: presente.
- `Enterprise_License_Status`: presente.
- `Enterprise_License_Data`: vazio.
- `Cloud_Workspace_License`: vazio.
- `Register_Server`: `true`.
- `Cloud_Workspace_Id`, `Cloud_Workspace_Client_Id`, `Cloud_Workspace_Client_Secret`, `Cloud_Workspace_PublicKey`: presentes.
- `Cloud_Workspace_Registration_Client_Uri`, `Cloud_Url`, `Cloud_Billing_Url`: configurados.
- `Update_EnableChecker`: `true`; `Update_LatestAvailableVersion`: `9.0.0`.
- `Push_enable`: `true`; `Push_enable_gateway`: habilitado/configurado.
- FCM/APNs: campos consultados vazios.
- `Hide_System_Messages`: lista vazia.
- Usuários: 8 ativos, 0 inativos.
- `ROCKETCHAT_LICENSE`: ausente no container e nos Compose examinados.

Esses valores demonstram configuração persistida, não provam isoladamente que cada endpoint externo foi chamado recentemente.

## Pontos de código confirmados

### Registro e sincronização Cloud

- `apps/meteor/app/cloud/server/index.ts`: no startup verifica registro, pode processar `REG_TOKEN`, executa sincronização imediata e agenda sincronização a cada 12 horas.
- `apps/meteor/app/cloud/server/functions/connectWorkspace.ts`: registra cliente OAuth em `Cloud_Url/api/oauth/clients`.
- `apps/meteor/app/cloud/server/functions/getWorkspaceAccessToken.ts`: obtém/renova tokens usando serviços Cloud e persiste credenciais.
- `apps/meteor/app/cloud/server/functions/retrieveRegistrationStatus.ts`: considera Workspace registrado quando Client ID e Client Secret existem.
- `apps/meteor/app/cloud/server/functions/buildRegistrationData.ts`: prepara dados de instalação, URL, contato, assentos, organização, país/idioma, versão, estatísticas Omnichannel e dados de licença para registro/sincronização.
- `apps/meteor/app/cloud/server/functions/removeLicense.ts`: o downgrade chama endpoint remoto `/client/downgrade`; não é uma remoção puramente local.

### Licenciamento

- `ee/packages/license/src/license.ts`: implementação do LicenseManager, limites e remoção em memória.
- `ee/packages/license/src/applyLicense.ts`: `applyLicenseOrRemove` remove a licença em memória quando recebe valor vazio/inválido.
- `apps/meteor/ee/app/license/server/startup.ts`: carrega `Enterprise_License`, observa alterações, persiste status e registra sincronização Cloud ligada a eventos da licença.
- A ausência de `ROCKETCHAT_LICENSE` não remove a licença já persistida em `Enterprise_License`.

### Push

- `apps/meteor/app/push/server/push.ts`: `shouldUseGateway()` depende de gateways, `Register_Server` e consentimento Cloud. Também contém caminhos de envio nativo FCM/APNs.
- Desligar o gateway não equivale a implementar push próprio. FCM/APNs são serviços de terceiros e exigem credenciais/configuração próprias.

### Atualizações e Marketplace

- O banco indica `Update_EnableChecker=true`; ainda é necessário localizar todos os consumidores e destinos HTTP antes de alterar.
- Coleções existentes: `rocketchat_apps_persistence`, `rocketchat_apps_scheduler`, `rocketchat_oauth_apps`, `rocketchat_oauth_access_tokens`, `rocketchat_oauth_refresh_tokens`, `rocketchat_integrations`, `rocketchat_integration_history`. A existência das coleções não prova dependência Cloud; inventariar conteúdo sem expor segredos.
- Marketplace e apps precisam de auditoria separada, incluindo licença de cada app e caminho de instalação/atualização.

## Classificação e plano

1. **Remover após rastreamento de chamadas:** registro Workspace, OAuth Cloud, sincronização periódica/event-driven, telemetria e chamadas de downgrade/registro.
2. **Substituir:** verificação/distribuição de atualizações por mecanismo FansClube; gateway push por push próprio ou envio direto FCM/APNs quando configurado; Marketplace por distribuição própria de apps compatíveis.
3. **Preservar:** DDP/WebSocket, MongoDB, mensagens, E2EE, threads, arquivos, R2 e integrações próprias.
4. **Revisar licença antes de compilar/distribuir:** conteúdo sob `ee/` e `apps/meteor/ee/`.

## Licenciamento do repositório

O `LICENSE` raiz declara MIT para conteúdo fora de `ee/` e `apps/meteor/ee/`, com exceções e licenças originais de terceiros. `apps/meteor/ee/LICENSE` contém termos específicos de assinatura para uso em produção de partes Enterprise. Não remover, substituir ou contornar esses termos. Para distribuição autônoma, remover/substituir o código Enterprise restrito e validar dependências transitivas e arquivos de terceiros.

## Critérios de aceite

- Nenhuma chamada de saída para domínios/serviços Rocket.Chat Cloud, registro, estatísticas, gateway ou marketplace no caminho de execução do FansClube.
- Nenhuma tarefa cron/event listener capaz de reativar sincronização Cloud.
- Licença Enterprise restrita não incluída na distribuição final sem autorização aplicável.
- Usuários ativos acima de 50 não bloqueados por limite Starter; testes automatizados cobrindo o comportamento Community permitido.
- Mensagens, DDP/WebSocket, E2EE, threads, arquivos, R2 e isolamento entre proprietários aprovados em testes.
- Push: comportamento explícito e testado; sem fallback silencioso se o serviço próprio não estiver configurado.
- Backup e plano de reversão antes de qualquer alteração no MongoDB/produção.

## Próximas tarefas de engenharia

- [ ] Fazer busca global por domínios Cloud, endpoints, `serverFetch`, `REG_TOKEN`, scopes OAuth e chamadas de sincronização.
- [ ] Mapear imports/callers do módulo `app/cloud` para separar funções realmente usadas pelo core.
- [ ] Mapear módulos `ee` carregados em runtime e suas dependências Community.
- [ ] Auditar atualização e Marketplace (clientes e servidores).
- [ ] Auditar Push Gateway e caminhos FCM/APNs.
- [ ] Implementar remoção/desativação Cloud sem quebrar inicialização e recursos Community.
- [ ] Implementar substitutos próprios necessários.
- [ ] Executar testes e publicar somente após validação jurídica e técnica.

**Regra operacional:** não alterar MongoDB, não remover credenciais em produção e não implantar imagem até haver implementação revisada, backup e testes de regressão.


---

## Registro de execução V55 — 02/12/2026

**Branch:** `fansclube-historical-import-7.0.4`  
**Commit anterior à frente:** `6fa25a3cb1bbe417a6def7695970df09f77d3912`  
**Último commit desta rodada:** `201b756206613b693ecdc11eaac3dcf69f4992ed`

### Alterações publicadas no código Community

- `apps/meteor/app/cloud/server/index.ts`: removido o startup automático, o cron de 12 horas e o registro dos métodos DDP Cloud. O módulo agora é uma fronteira explícita que rejeita tentativas de obter token Cloud.
- `apps/meteor/server/startup/cloudRegistration.ts`: o setup local não força mais registro de Workspace.
- `apps/meteor/server/startup/coreApps.ts`: removidos Cloud Announcements e NPS hospedado; banners locais, menções e videoconferência core permanecem registrados.
- `apps/meteor/app/version-check/server/index.ts`: removida consulta automática e cron ao serviço de versões/anúncios Rocket.Chat. O canal próprio de releases FansClube ainda precisa ser implementado.
- `apps/meteor/app/push/server/push.ts`: removidos o transporte e as funções do Push Gateway Rocket.Chat. O envio nativo APNs/FCM permanece no código e só funciona quando as credenciais próprias estiverem configuradas.
- `apps/meteor/server/main.ts`: removido o bootstrap do License Manager Enterprise, do EE Broker e da federação Enterprise.
- `apps/meteor/client/main.ts`: removidos os entrypoints do Omnichannel e da interface Marketplace Rocket.Chat.
- `apps/meteor/client/importPackages.ts`: removidos os entrypoints de License UI, Livechat Enterprise e Canned Responses.

### Consequências funcionais imediatas

- Omnichannel não faz parte do produto e está fora do runtime.
- Marketplace Rocket.Chat não é mais carregado pela interface cliente.
- Apps Engine Enterprise não é inicializado pelo bootstrap EE; a distribuição/instalação própria de apps ainda não existe.
- O License Manager Enterprise e os módulos carregados pelo EE bootstrap deixam de ser inicializados. Recursos como LDAP, auditoria Enterprise, Device Management, Engagement Dashboard, recibos de leitura Enterprise, VoIP Enterprise, federação Enterprise, API Enterprise e Canned Responses ficam temporariamente indisponíveis até decisão/substituição individual.
- Login corporativo/SAML e demais integrações precisam ser verificados por seus próprios entrypoints; não presumir que foram removidos apenas por esta rodada.
- Push nativo não é equivalente a push homologado: a V54 indicou credenciais FCM/APNs vazias na consulta de produção. Não declarar notificações móveis homologadas.

### Limite jurídico e técnico ainda aberto

O código restrito continua presente no histórico e em diretórios `ee/` e `apps/meteor/ee/`; a dependência/workspace `@rocket.chat/license` também ainda precisa ser removida ou substituída por implementação independente. Esta rodada interrompeu o carregamento dos principais entrypoints Enterprise, mas **não certifica que a árvore final nem o bundle deixaram de conter todo código restrito**. Não distribuir nem implantar como versão independente antes de concluir o inventário de imports transitivos, retirar os componentes restritos e validar as licenças dos demais componentes.

### Testes e implantação

As alterações foram publicadas no GitHub, mas não houve execução de TypeScript, testes unitários, build Docker, deploy ou teste funcional nesta rodada. A imagem instalada em produção não foi alterada. O R2 e o Android permanecem conforme V54, sem homologação adicional.

### Próximas tarefas

- [ ] Remover a dependência de workspace `@rocket.chat/license` e mapear todos os imports transitivos; criar um serviço próprio de capacidades/entitlements sem copiar código EE.
- [ ] Retirar os diretórios/código EE incompatíveis da distribuição final, preservando avisos e licenças de terceiros; não fazer exclusão em massa antes de mapear dependências.
- [ ] Auditar `ee/`, `apps/meteor/ee/`, workspaces, scripts de build, importPackages e bundle para provar ausência de código Enterprise restrito.
- [ ] Fazer inventário funcional individual de LDAP, SAML, auditoria, Device Management, Engagement Dashboard, read receipts, VoIP, federação, Canned Responses e Apps Engine; classificar preservar/reimplementar/fora do escopo.
- [ ] Implementar serviço próprio de releases/atualizações FansClube.
- [ ] Desenhar catálogo/distribuição própria de Apps somente após decidir se Apps Engine será reconstruído e validar licenças dos apps.
- [ ] Revisar todos os endpoints e domínios de saída Rocket.Chat Cloud, incluindo OAuth, estatísticas, billing, telemetria e caminhos de downgrade; verificar chamadas residuais em clientes, jobs e módulos não carregados.
- [ ] Executar build CI, testes de regressão e auditoria de rede antes de qualquer deploy.


---

## Registro de execução V56 — 02/12/2026

**HEAD da branch:** `d05dda54b95c412a86913b276fbef48e347ca030`  
**Comparação com base da frente:** 85 commits à frente, 0 atrás.  
**Build/CI:** ainda não executado. Não houve deploy.

### 1. Remoção estrutural concluída no repositório

Foram removidas da árvore atual:
- raiz `ee/` e todos os seus pacotes/aplicações;
- `apps/meteor/ee/` e todos os módulos Enterprise;
- `apps/meteor/app/cloud/`;
- `apps/meteor/app/version-check/`;
- `packages/server-cloud-communication/`;
- telas de assinatura, Marketplace Rocket.Chat, painel de engajamento, painel de federação e gerenciamento de dispositivos;
- contratos/proxies internos usados exclusivamente por serviços Enterprise: licença, fila de jobs Enterprise, transcript Enterprise, device management e interfaces Enterprise de Omnichannel/federação.

A pasta `apps/meteor/app/license/client` permanece apenas como shim de compatibilidade para imports antigos, delegando a consulta ao serviço de capacidades FansClube. Não importa nem chama `@rocket.chat/license`.

### 2. Dependências e build graph

- Removidas as dependências `@rocket.chat/license`, `@rocket.chat/network-broker`, `@rocket.chat/omnichannel-services`, `@rocket.chat/pdf-worker`, `@rocket.chat/presence`, `@rocket.chat/ui-theming` e `@rocket.chat/server-cloud-communication` do workspace Meteor.
- Removidos os workspaces `ee/apps/*`, `ee/packages/*` e `apps/meteor/ee/server/services`.
- Removidos os respectivos blocos do `yarn.lock`; auditoria textual na V56 não encontrou referências a esses pacotes nem locators `workspace:ee/`.
- Removido script raiz `build:services`, tarefa Turbo do DDP streamer e modo de desenvolvimento `ms` do workspace Meteor.
- O build Docker FansClube deixou de reutilizar o artefato histórico por padrão: agora sempre compila a branch atual, executa `yarn build`, `yarn turbo run typecheck` e `yarn build:ci` antes de publicar a imagem imutável no GHCR.
- A workflow de CI foi reduzida para a distribuição Community: jobs Enterprise, imagens de microserviços EE, injeção de licença, publicação em endpoints de release Rocket.Chat e notificações upstream foram removidos.
- `docker-compose-ci.yml` agora sobe somente o monólito FansClube e Traefik; não contém NATS, licença ou containers Enterprise.

### 3. Serviço próprio de capacidades

Novos arquivos:
- `packages/core-services/src/types/IFansClubeCapabilities.ts`
- `apps/meteor/server/services/capabilities/service.ts`
- `apps/meteor/app/fansclube-capabilities/server/index.ts`
- `apps/meteor/app/fansclube-capabilities/client/index.ts`

O serviço é registrado pelo broker e exposto por DDP:
- `fansclube:getCapabilities`
- `fansclube:hasCapability`

Capacidades base do produto: chat, mensagens privadas, grupos, canais, threads, uploads, E2EE, presença, vídeo, emoji customizado, reações e busca. Capacidades opcionais são controladas pelo allowlist de ambiente `FANSCLUBE_CAPABILITIES`; nesta versão, somente `push-notifications` pode ser habilitada por esse mecanismo. Não existe validação externa, assinatura Enterprise ou limite de usuários/assentos.

As antigas rotas de consulta de módulos/licença foram substituídas pelo DDP FansClube. Hooks de compatibilidade retornam estado Community/local e não consultam endpoints de licença.

### 4. Serviço próprio de presença

Novo arquivo: `apps/meteor/server/services/presence/service.ts`.

O serviço implementa o contrato `IPresence` usando as coleções locais `UsersSessions` e `Users`, atualiza status online/away/busy/offline e publica o evento interno `presence.status`. Não possui teto de conexões/licença. O serviço é registrado no monólito e substitui o pacote Enterprise `@rocket.chat/presence`.

**Limitações ainda não homologadas:** a contagem atual de conexões é local ao processo; não há coordenação multi-instância, recuperação distribuída ou teste de carga. A arquitetura microservices foi retirada do fluxo suportado. A presença própria ainda precisa passar por TypeScript, build e testes funcionais com múltiplos dispositivos e reconexão.

### 5. Autorização e settings

- O serviço de autorização Community permanece registrado e não consulta mais o serviço de licença.
- O listener de permissões de convidado que dependia do evento de licença foi removido.
- `SettingsRegistry` ignora settings marcadas como Enterprise, impedindo que configurações Enterprise residuais sejam registradas na distribuição.
- O serviço de presença e o serviço de capacidades são registrados diretamente no monólito.

### 6. Recursos Community preservados

O bootstrap continua registrando os serviços Community de chat, Apps Engine, mensagens, salas, uploads, push nativo, vídeo, integrações e Livechat/Omnichannel Community. O código de Apps Engine permanece como runtime Community; a interface Marketplace Rocket.Chat foi removida. O catálogo/instalador FansClube ainda será reconstruído em frente própria.

Omnichannel Enterprise, Device Management, federação e serviços de microserviços Enterprise não fazem parte desta distribuição. Livechat/Omnichannel Community ainda está carregado; isso não deve ser confundido com a implementação Enterprise removida.

### 7. Validação e próximo passo

- Auditoria Git confirmou 0 arquivos nas raízes `ee/` e `apps/meteor/ee/`, 0 diretórios Cloud/version-check removidos e 0 dependências/locators Enterprise listados acima no `yarn.lock`.
- A branch está 85 commits à frente da base `6fa25a3`, sem divergência para trás.
- Não há execução de workflow associada ao último commit; o build ainda não foi disparado.
- Nenhuma imagem Docker foi publicada nesta rodada; nenhuma produção foi alterada.

**Próxima ação operacional:** executar manualmente a workflow **FansClube - Build Docker Image**, na branch `fansclube-historical-import-7.0.4`. A workflow não tem mais inputs; ela sempre compila o HEAD atual, executa typecheck e build Meteor, e somente depois publica a imagem imutável GHCR. Não reutilizar artefatos históricos. Após o build, revisar o artefato `fansclube-lockfile-diff`, corrigir qualquer incompatibilidade indicada e executar testes funcionais antes de deploy.

Ainda permanecem definições de tipo históricas relacionadas a licença/Cloud em alguns pacotes de tipos, sem runtime ativo. Elas devem ser removidas somente após a auditoria de imports/transitivos e sem quebrar contratos de terceiros.
