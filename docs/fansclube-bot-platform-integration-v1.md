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

The current Rocket.Chat own-integration permissions filter integrations by their `_createdBy._id`, but the stock implementation does not by itself prove that the creator controls the integration's configured `username` bot identity. Therefore, do not grant own-integration permissions to ordinary users until the bot-ownership binding is enforced server-side and covered by tests.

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

## 9. Current implementation status and next engineering gates

Implemented in the current Rocket.Chat branch:

- Provider-neutral direction is recorded in this contract.
- Native integration routes and ownership filtering have been identified in source.
- User-owned Outgoing Integrations are prevented from subscribing to workspace-wide scopes in `validateOutgoingIntegration`.
- A targeted end-to-end test was added for rejection of `all_public_channels` when using own-integration permissions.

Not yet implemented or proven:

- Server-side binding between the owner and the configured bot identity.
- Safe bot account provisioning and bot-scoped credential issuance.
- Enabling ordinary users to manage their own Incoming/Outgoing Integrations.
- Automated creation and rotation of the Incoming/Outgoing pair.
- Complete request authentication/signature contract for external providers.
- End-to-end delivery and response tests using an independently hosted provider.
- Full public developer documentation with exact tested request/response examples.
- Rich UI components beyond the client renderer's already-supported native message/attachment/action capabilities.

No claim of successful build, runtime deployment, or end-to-end test is made by this document.

## 10. Reference implementation paths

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
