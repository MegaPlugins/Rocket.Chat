# FansClube Sky — integração comercial nativa (v1)

Status: primeira etapa de implementação na branch `fansclube-sky-webhook-renderer`.
Base: Rocket.Chat 7.0.4 + implementação experimental preservada em `fansclube-webhook-bot-integration`.

## Decisão de implementação

O fluxo comercial do Sky deve usar as integrações nativas do Rocket.Chat:

- Outgoing Integration (`sendMessage`) entrega mensagens e cliques em botões ao endpoint do provedor.
- O script nativo `process_outgoing_response` transforma a resposta JSON em uma mensagem Rocket.Chat.
- Incoming Integration recebe notificações posteriores do provedor (por exemplo, confirmação de pagamento).
- A identidade de publicação é a conta de bot configurada na integração.
- O histórico, retry, replay e autenticação das integrações continuam sendo responsabilidade do Rocket.Chat.

Não usar `rocketchat_fansclube_bot_registry.webhookUrl` como novo armazenamento de webhook. A branch experimental permanece preservada para comparação; esta especificação descreve o caminho de migração para as coleções nativas `integrations` e `integration_history`.

## Capacidades do cliente Android já existentes

No HEAD auditado de `fansclube-android-package`:

- `app/containers/message/components/Attachments/AttachedActions.tsx` renderiza `attachment.actions`.
- Uma ação `{ type: "button", text, msg }` chama `onAnswerButtonPress(msg, false)`, enviando o comando como mensagem no canal atual.
- `app/containers/message/components/Attachments/utils.ts` identifica attachments com ações e mídia.
- `processWebhookMessage` do Rocket.Chat aceita `text`, `attachments`, `channel` e `bot`.

Assim, a primeira versão do interpretador pode usar attachments e ações nativas, sem criar uma tela de bot separada. O componente comercial antigo do Android permanece como referência e não deve ser removido nesta etapa.

## Propriedade e permissões — bloqueio de segurança identificado

O Rocket.Chat já implementa `manage-own-incoming-integrations` e `manage-own-outgoing-integrations`, com filtragem por `_createdBy._id` em consulta, edição, exclusão, histórico e replay. Na versão-base, essas permissões são atribuídas somente a administradores.

**Não conceder ainda essas permissões ao papel `user`.** A camada nativa valida quem criou a integração, mas não valida que o usuário proprietário da integração é também o proprietário da conta bot indicada em `username`. Sem esse vínculo, um usuário poderia criar uma integração própria usando a identidade de bot de outra pessoa. A habilitação para usuários comuns fica bloqueada até existir uma verificação de propriedade de bot aplicada no servidor e coberta por testes.

Também foi endurecida a validação nativa para que integrações próprias não possam escutar `all_public_channels`, `all_private_groups` ou `all_direct_messages`; essas abrangências permanecem exclusivas de quem possui `manage-outgoing-integrations` geral. A permissão própria fica limitada a canais dos quais o criador participa.

## Contrato de saída do provedor

O endpoint chamado pelo Outgoing Integration responde JSON com:

```json
{
  "protocol": "fansclube.sky.ui.v1",
  "message": {
    "text": "Escolha uma opção",
    "attachments": [
      {
        "color": "#1766B1",
        "title": "Plano mensal",
        "text": "Acesso pelo período contratado",
        "actions": [
          {
            "type": "button",
            "text": "Selecionar plano",
            "msg": "FCBOT1.<token-de-acao-opaco>"
          }
        ]
      }
    ]
  }
}
```

Regras do contrato:

- `protocol` deve ser exatamente `fansclube.sky.ui.v1`.
- `message.text` é texto simples.
- `message.attachments` é uma lista limitada de attachments compatíveis com `IAttachment`.
- Botões usam `type: "button"`, `text` e `msg`.
- `msg` é um comando opaco, de curta duração, vinculado pelo provedor ao bot, usuário, canal e ação. Não colocar credenciais, preço autoritativo ou dados pessoais no comando.
- URLs de ação, quando necessárias, devem ser HTTPS e originadas de configuração confiável do provedor.
- O servidor do provedor deve validar o token da integração, o usuário, o bot e o canal antes de executar qualquer operação comercial.
- O endpoint deve responder dentro do timeout da integração. Operações demoradas devem retornar estado intermediário e concluir por Incoming Integration.

## Script nativo de resposta

Configurar este script no Outgoing Integration. O script roda no sandbox nativo do Rocket.Chat e converte a resposta do provedor em mensagem publicada pela identidade definida na integração.

```javascript
class Script {
  process_outgoing_response({ response }) {
    if (!response || response.status_code < 200 || response.status_code >= 300) {
      return false;
    }

    let payload;
    try {
      payload = JSON.parse(response.content || "");
    } catch (_error) {
      return false;
    }

    if (!payload || payload.protocol !== "fansclube.sky.ui.v1") {
      return false;
    }

    const candidate = payload.message;
    if (!candidate || typeof candidate !== "object") {
      return false;
    }

    const text = typeof candidate.text === "string" ? candidate.text.slice(0, 4000) : "";
    const source = Array.isArray(candidate.attachments) ? candidate.attachments.slice(0, 8) : [];
    const attachments = [];

    for (const item of source) {
      if (!item || typeof item !== "object") continue;

      const attachment = {};
      for (const key of ["color", "title", "text", "author_name", "author_icon", "thumb_url", "image_url"]) {
        if (typeof item[key] === "string") attachment[key] = item[key].slice(0, 2000);
      }

      if (Array.isArray(item.actions)) {
        attachment.actions = item.actions.slice(0, 8).filter((action) =>
          action &&
          action.type === "button" &&
          typeof action.text === "string" &&
          action.text.length > 0 &&
          action.text.length <= 120 &&
          typeof action.msg === "string" &&
          action.msg.length > 0 &&
          action.msg.length <= 512
        ).map((action) => ({
          type: "button",
          text: action.text,
          msg: action.msg
        }));
      }

      if (text || attachment.text || attachment.title || attachment.actions?.length) {
        attachments.push(attachment);
      }
    }

    if (!text && attachments.length === 0) return false;

    return {
      content: {
        text,
        attachments
      }
    };
  }
}
```

O script é uma camada de apresentação, não uma autorização comercial. O provedor continua responsável por validar cada comando e cada transação.

## Eventos de entrada

Para evento `sendMessage`, o Rocket.Chat envia ao endpoint os campos nativos, incluindo:

- `token`: segredo da integração Outgoing;
- `channel_id` e `channel_name`;
- `message_id`, `timestamp` e `text`;
- `user_id` e `user_name`;
- `siteUrl`.

O provedor não deve confiar em campos de identidade ou preço sem validar a origem e a relação bot/usuário/canal no servidor.

## Notificações posteriores

Para confirmações posteriores (PIX aprovado, falha, expiração ou ativação), o provedor envia uma requisição autenticada para a URL do Incoming Integration correspondente. O payload pode usar o mesmo formato `message` com `text` e `attachments`; o Rocket.Chat publica usando o usuário definido na integração.

## Critérios de homologação do clone Sky

1. Abrir apresentação dentro do canal atual.
2. Carregar a mesma lista de planos, país/moeda e idioma do Sky atual.
3. Selecionar plano e apresentar os métodos de pagamento habilitados.
4. Gerar PIX sem duplicar cobrança em cliques repetidos.
5. Apresentar QR Code e código copia-e-cola.
6. Consultar status e apresentar aprovação somente após confirmação autoritativa.
7. Receber notificação posterior via Incoming Integration.
8. Confirmar que o bot publica com sua própria identidade.
9. Confirmar isolamento entre usuários, bots e canais.
10. Comparar visual e comportamento com o componente Android atual antes de remover qualquer código antigo.

## Arquivos de referência auditados

- Rocket.Chat: `apps/meteor/app/integrations/server/lib/triggerHandler.js`
- Rocket.Chat: `apps/meteor/app/integrations/server/lib/ScriptEngine.ts`
- Rocket.Chat: `apps/meteor/app/lib/server/functions/processWebhookMessage.ts`
- Android: `app/containers/message/components/Attachments/AttachedActions.tsx`
- Android: `app/containers/message/components/Attachments/utils.ts`
- Android: `app/views/RoomView/components/RoomViewContent/FansClubeBotPresentation.tsx`
- Android: `app/containers/message/components/Layout/FansClubePayment.tsx`
- Automatizze: `api/ApresentacaoBotFansClube.api.php`
- Automatizze: `api/ListarPlanosUserBotFansClube.api.php`
- Automatizze: `api/GerarPixUserBotFansClube.api.php`
- Automatizze: `api/VerificarPixUserBotFansClube.api.php`

Nenhum endpoint financeiro existente deve ser removido ou alterado como parte desta primeira etapa.
