# FansClube Protocol — Rocket.Chat bot event adapter

## Status

First implementation slice for branch `fansclube-webhook-bot-integration`.
This component emits events from Rocket.Chat to the configured Automatizze protocol receiver.
It does not yet consume provider replies or create messages from inbound callbacks.

## Configuration

Set these environment variables on the Rocket.Chat container:

- `FANSCLUBE_PROTOCOL_URL`: complete HTTPS URL of the Automatizze event receiver.
- `FANSCLUBE_PROTOCOL_SECRET`: shared secret with at least 32 characters.

If either variable is absent, event delivery remains disabled. Non-HTTPS endpoints are rejected, except localhost for development. Never put the secret in the Android app, source control, or a client-visible setting.

## Event selection

The adapter observes the existing `afterSaveMessage` hook and forwards only:
- a message in a one-to-one direct-message room;
- where the other participant is a Rocket.Chat bot (role `bot` or type `bot`);
- where the sender is not itself a bot.

It intentionally excludes channels, groups, bot replies, and non-bot direct messages. This is a data-minimization boundary and prevents event loops.

## HTTP envelope

Method: `POST`

Headers:
- `Content-Type: application/json`
- `X-FansClube-Protocol: fansclube.events.v1`
- `X-FansClube-Event-Id: <unique-hex-id>`
- `X-FansClube-Timestamp: <unix-seconds>`
- `X-FansClube-Signature: sha256=<hex-hmac>`

Signature input is the exact UTF-8 request body prefixed by the timestamp and a period:

```
HMAC-SHA256(secret, timestamp + "." + raw_request_body)
```

The receiver must:
1. read the unmodified raw request body;
2. reject timestamps outside its short replay window (recommended: 5 minutes);
3. recompute the HMAC and compare signatures in constant time;
4. persist `event_id` idempotently before processing;
5. reject unsupported protocol versions and event types.

## Event body

```json
{
  "protocol": "fansclube.events.v1",
  "event_id": "unique-hex-id",
  "event_type": "message.received",
  "occurred_at": "ISO-8601",
  "source": "rocket.chat",
  "workspace": { "url": "https://chat.example" },
  "bot": { "user_id": "bot-user-id", "username": "bot-name" },
  "conversation": {
    "room_id": "direct-room-id",
    "type": "direct",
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

## Operational limits in this first slice

- HTTP timeout: 8 seconds.
- Delivery is best-effort and asynchronous; no durable outbox/retry worker has been added yet.
- Failures are logged without logging message text, credentials, or signatures.
- This adapter does not yet implement inbound provider-to-Rocket.Chat messages, conversation mapping, or response delivery.
- A receiver URL and secret are not assumed: they must be configured after the Automatizze endpoint is implemented and deployed.
