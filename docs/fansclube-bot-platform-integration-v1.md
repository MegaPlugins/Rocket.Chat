# FansClube — Bot Platform Integration API v1

Status: architecture and external integration contract draft, implemented incrementally in branch `fansclube-sky-webhook-renderer`.
Target: Rocket.Chat 7.0.4.
This document is provider-neutral. It does not define a fixed bot, product, payment provider, or administrative panel.

## 1. Product boundary and independence

FansClube is the messaging platform. It owns messaging identities, rooms/channels, message delivery, bot execution identity, native integrations, permissions, event delivery, and presentation of supported message components.

An external provider is any independently operated service that integrates with FansClube. Examples include the Automatizze, a merchant's own backend, or a third-party developer's service. No provider is mandatory.

The Rocket.Chat server and the Android client must not contain provider-specific URLs, credentials, branding, payment rules, or business logic. The client consumes the public FansClube message/presentation contract and does not need to know which provider produced a message.

The example bot called "Sky Grifo 2026" is only a sample application used for functional comparison and acceptance testing. It is not a reserved bot, built-in feature, product name, or special code path.

## 2. Responsibilities

### FansClube / Rocket.Chat server

- Owns user and bot identities.
- Owns rooms, channels, messages, and membership.
- Owns native Incoming and Outgoing Integrations and their secrets.
- Authenticates external requests and validates integration ownership.
- Delivers message events to the configured provider endpoint.
- Publishes valid provider responses using the authorized integration/bot identity.
- Maintains native integration history, retry/replay behavior, and operational status where supported by Rocket.Chat.

### External provider

- Owns its own application, business rules, catalog, product data, pricing, payment provider, and transaction state.
- Receives authenticated FansClube events.
- Validates the event, user, bot, channel, action, and idempotency key before executing business operations.
- Returns a message payload conforming to the public FansClube presentation contract.
- Sends later notifications through its configured Incoming Integration endpoint.
- Does not require the FansClube Android app to contain provider credentials or endpoints.

### FansClube client

- Renders supported native message content, attachments, media, and actions.
- Sends user actions as messages/commands in the current room.
- Does not contain business-specific bot logic.
- Does not identify, authenticate against, or depend on a particular external provider.

## 3. Native integration model

Prefer Rocket.Chat's native `integrations` and `integration_history` collections and native Incoming/Outgoing Integration lifecycle. Do not create a parallel bot/webhook registry when the native integration records can represent the same configuration.

### Outgoing Integration

An Outgoing Integration subscribes to a selected event (initially `sendMessage`) in one or more explicitly authorized rooms/channels and sends the event to the provider's configured HTTPS endpoint.

The native event payload includes fields such as:

- `token`: secret associated with the Outgoing Integration;
- `channel_id`, `channel_name`;
- `message_id`, `timestamp`, `text`;
- `user_id`, `user_name`;
- `siteUrl`.

The exact payload must be treated according to the Rocket.Chat 7.0.4 implementation and documented API version. Providers must not trust user-supplied identifiers, prices, or action contents without server-side validation.

The native Outgoing Integration's `token` field is a shared integration secret in the JSON event body, not an HMAC request signature. Providers must compare it securely against the configured secret and use HTTPS. The Incoming Integration URL contains its own bearer secret in the path. These two secrets are independent. Native retries/replay can redeliver an event, so providers must deduplicate using stable event identifiers (for example, the Rocket.Chat message ID together with the integration secret identity) and enforce business-operation idempotency.

### Incoming Integration

An Incoming Integration accepts provider-originated notifications and publishes a message through the integration's configured Rocket.Chat identity. Use it for asynchronous events such as payment status changes, order updates, ticket updates, or other application notifications.

### Native API operations verified in the source tree

The Rocket.Chat 7.0.4 REST API includes these integration operations:

- `integrations.create`
- `integrations.list`
- `integrations.get`
- `integrations.update`
- `integrations.remove`
- `integrations.history`

The corresponding REST routes are under `/api/v1/`. Authentication and permissions are required. The exact request validators and required fields are defined by the versioned Rocket.Chat REST typings and implementation; integrators must use the API documentation matching the deployed FansClube server version.

Other relevant native operations include user lookup/creation APIs, but bot-account provisioning and credential issuance must be designed and security-reviewed separately. Do not assume that any arbitrary Personal Access Token is a bot-scoped credential.

## 4. Provider-neutral presentation contract

The first presentation contract is named `fansclube.bot.ui.v1`. It describes content returned by any provider; it is not a Sky-specific or commerce-specific protocol.

Example response body:

```json
{
  "protocol": "fansclube.bot.ui.v1",
  "message": {
    "text": "Choose an option",
    "attachments": [
      {
        "title": "Available options",
        "text": "Select the item you want",
        "actions": [
          {
            "type": "button",
            "text": "Option A",
            "msg": "opaque-action-reference"
          }
        ]
      }
    ]
  }
}
```

Rules:

- `protocol` must be `fansclube.bot.ui.v1`.
- `message.text` is plain text.
- `message.attachments` uses the supported Rocket.Chat attachment structure.
- In v1, button actions use `type: "button"`, `text`, and `msg`.
- The `msg` value is an opaque, short-lived action reference generated by the provider. It must not contain credentials, authoritative prices, payment secrets, or unnecessary personal data.
- The client sends the button's `msg` value as a message in the current room; the provider receives the resulting message event through the Outgoing Integration.
- Providers must validate the action reference against the authenticated event, expected user, bot, room, expiry, and operation before executing it.
- Only fields and components supported by the deployed client renderer may be used. Additional rich UI components require a versioned contract and corresponding client implementation; providers must not assume arbitrary HTML or arbitrary React components can be rendered.
- Attachment URL fields such as `author_icon`, `thumb_url`, and `image_url` are retained only when they use HTTPS. Attachment count, text lengths, action count, and button fields are bounded by the server-side protocol scripts.
- The contract is generic: a provider may present products, catalog entries, support options, tickets, subscriptions, information, or other permitted application experiences.

## 5. Asynchronous events and idempotency

Operations that cannot safely finish inside the Outgoing Integration request should return an immediate, non-final state and complete through a later Incoming Integration notification.

Examples include payment processing, order fulfillment, ticket status changes, and long-running external workflows.

Providers must:

- Assign an idempotency key to every state-changing action.
- Reject expired or replayed action references.
- Validate the originating integration secret and expected source.
- Bind each action to the expected user, bot, and room.
- Avoid treating a message event as proof of payment or fulfillment.
- Publish a final state only after confirmation from the authoritative business system.
- Make repeated delivery safe; native retry/replay can cause the same event to be delivered more than once.

## 6. Ownership, credentials, and permissions

The integration owner, bot identity, and messaging user are distinct concepts.

- The integration creator must be allowed to manage only integrations they own.
- The configured bot identity must be independently verified as controlled/authorized for that integration.
- A user must not be able to create an integration that impersonates another user's bot.
- User-owned integrations must be restricted to rooms/channels the owner is authorized to configure; workspace-wide scopes remain privileged.
- No general administrator role should be granted merely to enable a user to configure their own bot.
- Secrets must be generated, stored, rotated, and revoked server-side. Do not expose integration secrets or provider credentials to the Android client.
- Authentication for a provider-to-FansClube callback must be independent from the credential used by a bot account to authenticate to Rocket.Chat.

Rocket.Chat's native own-integration permissions filter records by `_createdBy._id`. This branch adds a separate server-managed bot-owner relation and checks that the authenticated bot credential matches the integration's configured `username`; the permission is assigned to the bot role, not to ordinary human users. This code still requires targeted tests before being treated as validated.

## 7. Public third-party integration model

A third-party developer should be able to integrate without using the Automatizze or any other first-party panel:

1. Read the versioned FansClube API and event contract.
2. Create or obtain an authorized bot identity through the documented FansClube bot provisioning/authentication flow.
3. Register an Outgoing Integration for the rooms/events they are authorized to use.
4. Receive and validate event payloads at their own HTTPS endpoint.
5. Return `fansclube.bot.ui.v1` responses.
6. Register an Incoming Integration for asynchronous notifications.
7. Handle idempotency, retries, replay, and secret rotation.

The final public guide must provide exact bot provisioning, credential issuance, webhook creation, request signatures/secrets, and response examples after those flows have been implemented and tested. Do not publish speculative endpoint names or claim these steps are available before implementation.

## 8. Automated administration panel as one optional provider

The Automatizze may add a platform selector to its existing bot configuration form (for example, Telegram or FansClube) and reuse shared catalog, product, plan, and payment administration where the business semantics are common.

The selected platform adapter is responsible for platform-specific authentication, identity validation, webhook provisioning, event translation, and response formatting.

The shared commercial engine must not depend on Telegram or FansClube internals. Likewise, FansClube must not depend on Automatizze classes, endpoints, credentials, or its panel.

This document does not change or remove existing Telegram integrations or commercial endpoints.

## 9. Bot provisioning and credential lifecycle

The branch now contains server-side provisioning endpoints. They use Rocket.Chat user identities and native login-token storage; they do not create a parallel bot registry.

### Owner-authenticated provisioning

All owner endpoints use normal Rocket.Chat REST authentication (`X-Auth-Token` and `X-User-Id`) for the human owner. Bot credentials cannot create subordinate bot identities:

- `POST /api/v1/fansclube.bots.create`
  - Body: `{ "username": "my_store_bot", "name": "My Store" }`
  - Creates a Rocket.Chat account with the native `bot` role.
  - Writes the server-managed `fansclubeBotOwnerId` relation on that bot identity.
  - Issues a random login credential and returns it once as `accessToken`.
  - The response is marked `Cache-Control: no-store`.
- `GET /api/v1/fansclube.bots.list`
  - Lists only bot identities owned by the authenticated user.
  - Never returns previously issued credentials.
- `POST /api/v1/fansclube.bots.joinChannel`
  - Body: `{ "botId": "...", "channel": "#vale-presente" }`
  - Invites only a bot owned by the authenticated user and only when the owner is already a member of the selected channel. Rocket.Chat's native room permissions still decide whether the owner may invite members.
- `POST /api/v1/fansclube.bots.rotateCredential`
  - Body: `{ "botId": "..." }`
  - Verifies ownership, invalidates all existing login tokens for that dedicated bot account, and returns a replacement credential once.
- `POST /api/v1/fansclube.bots.revokeCredential`
  - Body: `{ "botId": "..." }`
  - Invalidates all login credentials for that bot identity.
  - This does not revoke Incoming Webhook URLs or Outgoing Integration secrets; those are separate native integration credentials and must be removed through the native integration API when they also need revocation.

The `fansclubeBotOwnerId` property is server-managed and is not accepted from user-supplied request bodies. It is not included in the normal public user profile projection.

### Bot-authenticated integration provisioning

The returned bot credential authenticates as that bot account using standard Rocket.Chat REST authentication. The bot role receives only the native `manage-own-incoming-integrations` and `manage-own-outgoing-integrations` permissions for its own integration records; it does not receive administrator permissions.

- `POST /api/v1/fansclube.bots.createIntegrationPair`
  - Authenticate using the bot's `accessToken` and `X-User-Id`.
  - Body: `{ "name": "Store assistant", "channel": "#vale-presente", "providerUrl": "https://provider.example/webhooks/fansclube" }`
  - Requires the bot to be a member of the selected channel. Public channels may be joined by the native join helper; private channels require the bot to be invited first.
  - Creates one native Incoming Integration and one native Outgoing Integration, both owned by the bot identity.
  - The Outgoing Integration subscribes to `sendMessage`, uses the configured public HTTPS provider endpoint, and enables native retries. The provider endpoint ignores unrelated messages; optionally configure a trigger word in the native integration settings to reduce webhook traffic.
  - The Outgoing response script accepts only `fansclube.bot.ui.v1` and converts `message.text` / `message.attachments` into a native Rocket.Chat message.
  - The Incoming Integration script also accepts only `fansclube.bot.ui.v1` and rejects malformed or empty message envelopes.
  - Bot-authored/integration-authored messages are excluded from the outgoing request script to prevent webhook feedback loops.
  - Returns the Incoming Webhook URL and the Outgoing Integration secret in the creation response, with `Cache-Control: no-store`. Store both securely. The bot-list endpoint never returns webhook secrets; the bot's own native integration-management APIs remain the authorized way to inspect/manage its integration records.

### Integration ownership enforcement

The native integration creator is the bot account authenticated by the provider. The configured `username` must match that exact bot account, and the server checks that it has a server-managed owner relation. This prevents a bot credential from creating or updating an integration that publishes as another user's bot.

The own-integration permissions are assigned to the Rocket.Chat `bot` role, not to all regular human users. The ownership assertion rejects ordinary or legacy bot accounts that do not have the server-managed FansClube owner relation. Workspace-wide scopes remain unavailable to own integrations.

For Outgoing Integrations created with the own-integration permission, provider endpoints must use HTTPS, may not contain embedded URL credentials or nonstandard ports, and are checked by Rocket.Chat's existing SSRF URL validator. The pair-provisioning endpoint applies the same rule.


## 10. Current implementation status and next engineering gates

Implemented in the current Rocket.Chat branch (code changes committed; not yet built or run):

- Provider-neutral direction and `fansclube.bot.ui.v1` response contract.
- Native integration routes and ownership filtering.
- Server-managed bot owner relation on the Rocket.Chat user model.
- Owner-authenticated bot creation, listing, credential rotation, and credential revocation endpoints.
- Owner-authorized invitation of an owned bot to a channel using native room permissions.
- Bot-authenticated creation of a native Incoming/Outgoing pair.
- Bot ownership assertion on Incoming create/update and Outgoing create/update.
- Own integration permissions assigned to the bot role, with a startup permission migration for existing workspaces.
- Restriction of own Outgoing Integrations to specific joined channels, not workspace-wide scopes.
- HTTPS and SSRF validation for own Outgoing Integration destinations.
- Provider response script for the generic UI protocol and suppression of bot-message feedback loops.
- Existing end-to-end test source for rejecting workspace-wide own-integration scope.

Not yet implemented or proven:

- Private-channel invitation still depends on the owner's native room role/permission; no permission bypass is added.
- A provider-facing sample server and signed request/replay verification beyond the native Outgoing token field.
- Dedicated tests for bot provisioning, ownership spoofing, credential rotation/revocation, pair rollback, and protocol rendering.
- End-to-end delivery and response tests using an independently hosted provider.
- Build, runtime, deployment, or production behavior.

No build, test, runtime deployment, or homologation has been executed as part of these changes. The code is not yet declared validated.

## 11. Reference implementation paths

Rocket.Chat:

- `apps/meteor/app/integrations/server/lib/triggerHandler.js`
- `apps/meteor/app/integrations/server/lib/ScriptEngine.ts`
- `apps/meteor/app/integrations/server/lib/validateOutgoingIntegration.ts`
- `apps/meteor/app/api/server/v1/integrations.ts`
- `apps/meteor/app/lib/server/functions/processWebhookMessage.ts`
- `apps/meteor/server/models/Integrations.ts` (verify actual model path for the checked-out revision)

FansClube Android client:

- `app/containers/message/components/Attachments/AttachedActions.tsx`
- `app/containers/message/components/Attachments/utils.ts`

The Sky Grifo 2026 implementation may be used as a sample acceptance scenario only. It must not become a hard-coded dependency of the protocol, Rocket.Chat server, or client.
