# FansClube personal bots and webhook protocol

## Architecture

Each bot is a Rocket.Chat bot user with a separate owner record. Ownership belongs to the account that created the bot, not to a workspace or channel. A bot can be installed in channels where its owner has permission to add members. Leaving a workspace does not transfer or remove ownership.

The legacy integration remains unchanged and can be compared during migration.

## Server-side management methods

These DDP methods are registered by `apps/meteor/server/methods/fansclubeBots.ts`:

- `fansclubeBots.create(name, username)`: creates a bot identity with role/type `bot`, stores the current user as owner, and generates an undisclosed random password.
- `fansclubeBots.listMine()`: returns only bots owned by the current user. It never returns webhook URLs.
- `fansclubeBots.configureWebhook(botUserId, webhookUrl, webhookSecret)`: only the owner can configure the bot's HTTPS webhook and its independent HMAC secret.
- `fansclubeBots.setEnabled(botUserId, enabled)`: only the owner can enable or disable the configured integration.
- `fansclubeBots.attachToRoom(botUserId, roomId)`: only the owner can attach the bot, and must be a member with `add-user-to-joined-room` permission in the target channel/group.
- `fansclubeBots.detachFromRoom(botUserId, roomId)`: only the owner can detach the bot.
- `fansclubeBots.removeWebhook(botUserId)`: removes the URL and disables delivery; bot ownership and channel membership are retained.

Registry collection: `rocketchat_fansclube_bot_registry`. The webhook URL and HMAC secret are stored server-side and are not returned by the list method or exposed as client settings.

## Webhook URL validation

The configured URL must:
- use HTTPS;
- contain no embedded username/password or URL fragment;
- be no longer than 2048 characters;
- pass Rocket.Chat's existing SSRF destination validation when configured and again before delivery.

Redirects are rejected during delivery. The receiver URL is individually configured per bot; no global provider URL or fixed Automatizze hostname is compiled into the Rocket.Chat client or server adapter.

## Event delivery

The adapter observes Rocket.Chat's `afterSaveMessage` callback. It forwards a human message only to enabled bot records:
- installed in that public/private channel; or
- participating in that one-to-one direct conversation.

It checks that the bot account is active, has the bot role/type, and is still a member of the room. Bot-authored messages are excluded to prevent loops. A human message in a channel can be delivered to each enabled bot explicitly installed in that channel.

## HTTP request

Method: `POST`

Headers:
- `Content-Type: application/json`
- `X-FansClube-Protocol: fansclube.events.v1`
- `X-FansClube-Event-Id: <unique-hex-id>`
- `X-FansClube-Timestamp: <unix-seconds>`
- `X-FansClube-Signature: sha256=<hex-hmac>`

The HMAC key is the random per-bot webhook secret supplied to configureWebhook. It is never returned by listMine and is not the public URL. The provider stores the same secret in its private server configuration. Signature input is:

```
HMAC-SHA256(webhook_secret, timestamp + "." + raw_request_body)
```

The receiver must read the raw body, reject timestamps outside a five-minute replay window, compare HMAC values in constant time, and persist `event_id` idempotently before processing. The current PHP receiver verifies the signature and timestamp; durable event-ID deduplication remains pending.

## Event body

```json
{
  "protocol": "fansclube.events.v1",
  "event_id": "unique-hex-id",
  "event_type": "message.received",
  "occurred_at": "ISO-8601",
  "source": "rocket.chat",
  "workspace": { "url": "https://chat.example" },
  "bot": {
    "user_id": "bot-user-id",
    "username": "bot-name",
    "owner_user_id": "owner-account-id"
  },
  "conversation": {
    "room_id": "room-id",
    "room_type": "c",
    "room_name": "channel-name",
    "thread_id": null
  },
  "message": {
    "id": "message-id",
    "text": "message text",
    "created_at": "ISO-8601"
  },
  "sender": { "user_id": "user-id", "username": "user-name" }
}
```

## Synchronous reply format

The webhook may return JSON:

```json
{
  "messages": [
    { "text": "Reply shown in the channel as the bot" }
  ]
}
```

A single `{"text":"..."}` response is also accepted. The adapter accepts at most five text messages, each up to 4000 characters, and a response body up to 64 KiB. Replies are posted using the bot identity through Rocket.Chat's normal message pipeline. The current adapter renders text messages only; rich interactive attachments are not yet translated into native Rocket.Chat UI components.

## Current limitations / not yet verified

- Delivery is asynchronous best-effort with an 8-second timeout. A durable outbox, retries, and replay/de-duplication on the Rocket.Chat side are not implemented yet.
- The webhook URL is stored in the Rocket.Chat MongoDB registry; deployment security and database access controls remain essential.
- The existing Rocket.Chat SSRF helper is used, but DNS rebinding resistance at the network transport layer has not been proven.
- The server methods are implemented; a client settings screen for bot creation, webhook entry, and channel attachment has not yet been added.
- The native event contract and PHP receiver have been connected in isolated branches, but no end-to-end runtime test has been run.
- The PHP receiver currently converts plan/payment cards into readable text and command strings; native interactive attachment/button rendering is still pending.
- The existing commercial/User Bot implementation has not been removed or modified.


## Interactive webhook replies

The webhook response supports native Rocket.Chat message attachments and action buttons. A reply message may include `msg` and `attachments`; supported safe fields include title/text, HTTPS image/video/link URLs, and button actions. Button actions use `msg_processing_type: sendMessage` and may send any short message/payload defined by the bot owner. The `!fc <bot-id> ...` command convention is specific to the Automatizze bot 394, not a platform-level restriction.

The Rocket.Chat adapter validates and bounds the response before calling the normal `sendMessage` pipeline. It preserves attachments instead of flattening buttons and media into plain text. The Automatizze PHP receiver scopes its generated `!fc` action commands to the commercial bot ID, so two Automatizze bots installed in the same room do not process each other's button actions. Other webhook providers define their own action payloads and command conventions.

The reference commercial flow is copied from the Android `FansClubeBotPresentation.tsx` implementation: presentation/media, plans, conditional payment-method selection, PIX generation and verification, support, language, and country. The card screen remains the same as the current Android implementation: it displays that card payment is not available yet. This does not implement a card processor.

The webhook remains generic: external bot owners define their own response sequence and actions. FansClube only transports incoming events and renders the native Rocket.Chat messages/attachments/buttons.
