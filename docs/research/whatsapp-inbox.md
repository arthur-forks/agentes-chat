# What a host must give an app for it to be a WhatsApp inbox (Cloud API)

Read on 2026-12-10. Sources: Meta's developer documentation (the Markdown copies Meta serves beside each page, listed
in its index at <https://developers.facebook.com/documentation/business-messaging/whatsapp/llms.txt>), one Meta sample
app on GitHub, and this repository's source. Repository paths are relative to the repository root.

In the links below, `WA/` stands for `https://developers.facebook.com/documentation/business-messaging/whatsapp/`.

A note on names: since 2026-09-23 Meta's documentation calls the WhatsApp Business Account (WABA) a **Messaging
account** (same id, holds templates, billing and webhook subscriptions) and adds a **WhatsApp account (WAAC)** that
holds the phone number. Existing `waba_id` values, endpoints and tokens keep working
([WA/account-model-evolution](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)).
This file says "WABA" where the API path still does.

## Summary

- Everything a customer writes arrives **only** by webhook, and Meta offers no API to fetch past webhook data, so the
  receiving side must store what it gets ([WA/webhooks/create-webhook-endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), "POST requests › Validation").
- The webhook endpoint must answer a `GET` by echoing `hub.challenge` after comparing `hub.verify_token`, and answer
  every `POST` with HTTP 200; any other status counts as a failed delivery and is retried for up to 7 days, which
  produces duplicates. Webhooks can arrive late and out of order.
- `POST`s carry `X-Hub-Signature-256: sha256=<hex>`, an HMAC-SHA256 of the post body keyed with the **Meta app's App
  Secret** (one secret per Meta app, not per business or phone number).
- One callback URL is set on the Meta app; an alternate URL can be set per Messaging account (WABA) or per business
  phone number for `messages` and a few other fields.
- Sending is `POST https://graph.facebook.com/<version>/<phone-number-id>/messages` with a bearer token. Free-form
  replies are accepted only within 24 hours of the customer's last message or call; after that only an approved
  template can be sent (error `131047` otherwise).
- Inbound media arrives as a media id (and a URL); the URL lives 5 minutes, needs the bearer token to download, and the
  id from a webhook is usable for 7 days. Files can be up to 100 MB.
- Since 2026-10-01 free-form replies ("service" messages) are charged per delivered message after the first 1,000 per
  phone number per month, and are not delivered past that free tier without a payment method on the Messaging account.
- The repository has no Cloud API inbox: it has a send-only WhatsApp connector through Composio, a proposed plugin
  that links one agent's computer to a person's own WhatsApp with an unofficial command-line program, and a public
  webhook for routines that answers 202 (never a `GET` challenge), caps bodies at 256 KB and hands calls to a model
  run, not to app code.

## 1. Inbound webhook

### Verification handshake (GET)

- Whenever the Callback URL or Verify token is set or edited in the App Dashboard, Meta sends
  `GET <callback>?hub.mode=subscribe&hub.challenge=<random string>&hub.verify_token=<string you chose>`
  ([WA/webhooks/create-webhook-endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), "GET requests").
- The endpoint compares `hub.verify_token` with the string it stored. If it matches it answers HTTP `200` with the
  `hub.challenge` value; anything else leaves the endpoint unverified and no webhooks are sent (same section,
  "Response").
- The verify token is a string of the developer's own choosing, typed into the dashboard (same section, "Request
  parameters").
- The server needs a valid TLS certificate; self-signed certificates are not supported (same page, "TLS/SSL").
- Meta's test endpoint sample answers the challenge with `res.status(200).send(challenge)` and a mismatch with 403
  ([WA/webhooks/set-up-whatsapp-echo-bot](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/set-up-whatsapp-echo-bot)).

### Signature on POSTs

- Request shape: `POST <callback>`, `Content-Type: application/json`, `X-Hub-Signature-256: sha256=<hash>`,
  `Content-Length` ([WA/webhooks/create-webhook-endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), "POST requests › Request syntax"). No delivery-id header is documented there.
- The hash is an "HMAC-SHA256 hash, calculated using the post body payload and your app secret as the secret key";
  the receiver computes the same and compares it with the header value after `sha256=` (same section, "Validation").
- The secret is the **Meta app's App Secret** from the app's basic settings (same section). The page says nothing of a
  per-WABA or per-number signing secret.
- Meta's WhatsApp sample app computes the HMAC over the raw request buffer before JSON parsing
  (`createHmac("sha256", config.appSecret).update(buf)` inside body-parser's `verify` hook:
  <https://github.com/fbsamples/whatsapp-business-jaspers-market/blob/main/app.js>, function `verifyRequestSignature`).
- Meta's Messenger Platform webhooks page (same header, same scheme) adds: "we generate the signature using an escaped
  unicode version of the payload, with lowercase hex digits. If you just calculate against the decoded bytes, you will
  end up with a different signature" (<https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks>, "Validate Payloads"). The WhatsApp page does not repeat this note.
- mTLS is available as an alternative to IP allow-lists (Meta's IP addresses change); it is enabled per Meta app, not
  per Messaging account or phone number
  ([WA/webhooks/create-webhook-endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), "mTLS"; [WA/webhooks/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), "IP addresses").

### Event shapes that matter for an inbox

All arrive under field `messages`, in the envelope
`{ object: "whatsapp_business_account", entry: [{ id: <WABA id>, changes: [{ field: "messages", value: {...} }] }] }`,
where `value.metadata.phone_number_id` names the business number
([WA/webhooks/reference/messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages)).

- **Incoming message**: `value.messages[]` with `id` (`wamid...`), `timestamp` (Unix seconds), `type`, and an object
  named after the type; `value.contacts[]` with `profile.name`, `wa_id`, `user_id` (same page, "Incoming messages").
  Meta lists a reference per type: text, image, audio, video, document, sticker, location, contacts, reaction,
  interactive, button, order, system, unsupported, plus edit and revoke
  ([index](https://developers.facebook.com/documentation/business-messaging/whatsapp/llms.txt), "Webhooks").
- **Who the customer is**: the documentation says to identify users by the business-scoped user id (`user_id`,
  `from_user_id`); `wa_id` and `from` (the phone number) "may be omitted" when the user has adopted a username
  ([WA/webhooks/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview); [WA/webhooks/reference/messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages), "User identifiers").
- **Media message** (image shown; the others follow the pattern): `image: { caption, mime_type, sha256, id, url }`;
  a forwarded message adds `context.forwarded` or `context.frequently_forwarded`; one that came from an ad adds
  `referral` ([WA/webhooks/reference/messages/image](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/image)).
- **Reaction**: `type: "reaction"`, `reaction: { message_id, emoji }`; removing a reaction sends the same webhook
  without `emoji`; only for business messages of the last 30 days
  ([WA/webhooks/reference/messages/reaction](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/reaction)).
- **Status of an outgoing message**: `value.statuses[]` with `id` (the `wamid` the send call returned), `status`
  (`sent`, `delivered`, `read`, `played` for voice, `failed`), `timestamp`, `recipient_id` / `recipient_user_id`,
  optional `pricing` (`billable`, `pricing_model`, `type`, `category`, `subtype`), optional `conversation`, and on
  failure `errors[]` with `code`, `title`, `message`, `error_data.details`. A `delivered` webhook is skipped when the
  message was read at once. Failed statuses omit `contacts`
  ([WA/webhooks/reference/messages/status](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status)).
- **Errors** appear in three places: `value.errors` (system, app or account level, for example `130429` rate limit),
  `value.messages[].errors` with `type: "unsupported"` (codes `131051` unsupported type, `131060` message currently
  unavailable), and `value.statuses[].errors`
  ([WA/webhooks/reference/messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages), "Errors"; [.../messages/errors](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/errors); [.../messages/unsupported](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/unsupported)).
- **System**: `user_changed_number` and `user_changed_user_id`, without a `contacts` array
  ([.../messages/system](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/system)).
- **Edit and revoke** of a customer's message are sent only for numbers shared with the WhatsApp Business app
  ([.../messages/edit](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/edit), [.../messages/revoke](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/revoke)).
- A customer's file over 100 MB produces a webhook with error `131052` instead of the file
  ([WA/business-phone-numbers/media](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media), "Media message download constraints").
- Other fields an inbox may subscribe to on the same callback: `message_template_status_update` (template approved,
  rejected, paused), `account_update` (violations, offboarding), `phone_number_quality_update`
  ([WA/webhooks/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), "Fields").

### Answering, retries, duplicates, order, size

- A valid `POST` is answered with HTTP 200
  ([WA/webhooks/create-webhook-endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), "POST requests › Response").
- "If a webhook request to your endpoint receives an HTTP status code other than 200, or if the webhook cannot be
  delivered for another reason, Meta retries delivery with decreasing frequency until the request succeeds, for up to
  7 days." Retries go to every app subscribed on the Messaging account and "can result in duplicate webhook
  notifications" ([WA/webhooks/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), "Webhook delivery failure"). The endpoint page says the first retry is immediate and that "your server should handle deduplication" (create-webhook-endpoint, "Batching").
- Speed: the pages read state no timeout. The throughput page asks that webhook servers keep "median latency not to
  exceed 250ms" and "less than 1% latency exceeds 1s", handle concurrent deliveries, and be sized for 3x outgoing plus
  1x incoming message volume ([WA/throughput](https://developers.facebook.com/documentation/business-messaging/whatsapp/throughput), "Webhooks").
- Batching: one `POST` may carry up to 1,000 updates, and batching is not guaranteed (create-webhook-endpoint,
  "Batching").
- Payload size: up to 3 MB ([WA/webhooks/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), "Payload size").
- Order: "Webhooks can be delayed or arrive out of order." `timestamp` is the event's time with one-second
  resolution, so it does not order two events of the same second. For statuses, keep the one furthest along
  `sent → delivered → read → played`, never move back, and never replace `failed` with a late `sent` (same page,
  "Webhook timestamps and delivery order").
- "There are no APIs for fetching historical webhook data, so capture and store webhook payloads accordingly"
  (create-webhook-endpoint, "POST requests › Validation").
- The app must be in Live mode for some webhooks to be sent
  ([WA/webhooks/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), "Troubleshooting").

### One URL per Meta app, with overrides

- The default callback URL and verify token are set on the Meta app (App Dashboard, or the Application Subscriptions
  API with an app token and object `whatsapp_business_account`) (create-webhook-endpoint, "Configure webhooks").
- The app must also be subscribed to each Messaging account it wants events from:
  `POST /<WABA_ID>/subscribed_apps`; with several accounts subscribed, all events go to the app's one callback URL
  unless overridden ([WA/solution-providers/manage-webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-webhooks)).
- Override per Messaging account: `POST /<WABA_ID>/subscribed_apps` with
  `{ "override_callback_uri": "...", "verify_token": "..." }`. Override per phone number: `POST /<PHONE_NUMBER_ID>`
  with `{ "webhook_configuration": { "override_callback_uri": "...", "verify_token": "..." } }`. The URL is at most
  200 characters. Lookup order: phone number, then Messaging account, then the app
  ([WA/webhooks/override](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/override)).
- Overrides apply to `messages`, `message_echoes`, `calls`, `smb_message_echoes`, `smb_app_state_sync`, `history`
  and a few group and account-settings fields. Template and account-level webhooks
  (`message_template_status_update`, `account_update`, ...) always go to the app's default URL (same page,
  "Supported webhook fields").

## 2. Outbound

- Host and versions: `https://graph.facebook.com/<version>/...`. The latest Graph API version is v27.0 (introduced
  2026-11-04); v21.0 is available until 2027-01-21, v22.0 until 2027-05-20
  (<https://developers.facebook.com/documentation/development/graph-api/changelog.md>). Meta's examples mark the
  version segment as optional ([WA/messages/mark-message-as-read](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/mark-message-as-read), "Request parameters").
- Credentials: a token sent as `Authorization: Bearer <token>`. A business that serves only itself uses a **system
  user access token** made in Meta Business Suite with permissions `whatsapp_business_messaging`,
  `whatsapp_business_management` (and `business_management`); the system user needs access to both the WhatsApp
  account and the Messaging account. A provider serving other businesses uses a **business integration system user
  token** per customer, obtained by exchanging the code Embedded Signup returns. Tokens are opaque and of variable
  length; user tokens from the dashboard expire within hours
  ([WA/access-tokens](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens)).
- Ids: sending and media use the **business phone number id**; templates and webhook subscriptions use the **WABA
  (Messaging account) id** ([WA/messages/send-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), "Requests"; [WA/templates/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview), "Creation"). Meta plans that from H1 2028 paths that take a phone number id must take a WhatsApp account id instead ([WA/account-model-evolution](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution), phases table).
- Send: `POST /<PHONE_NUMBER_ID>/messages` with
  `{ "messaging_product": "whatsapp", "recipient_type": "individual", "to": "<phone>", "type": "<type>", "<type>": {...} }`.
  `recipient` with a business-scoped user id replaces `to` when no phone number is known. The response
  `{ contacts: [{ input, wa_id }], messages: [{ id }] }` means accepted, not delivered; delivery comes by status
  webhook ([WA/messages/send-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), "Requests", "Responses").
- Text: `"type": "text", "text": { "body": "...", "preview_url": true }`, body up to 4,096 characters
  ([WA/messages/text-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages)).
- Media: `"type": "image", "image": { "id": "<media id>" | "link": "<public URL>", "caption": "..." }`, caption up to
  1,024 characters; documents also take `filename`
  ([WA/messages/image-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/image-messages); [WA/messages/document-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/document-messages)).
- Template: `"type": "template", "template": { "name": "...", "language": { "code": "..." }, "components": [...] }`
  ([WA/templates/utility-templates/utility-templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/utility-templates/utility-templates), "Send a utility template").
- Reaction: `"type": "reaction", "reaction": { "message_id": "<wamid>", "emoji": "..." }`; it triggers only a `sent`
  status ([WA/messages/reaction-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/reaction-messages)).
- Reply quoting a message: a `context.message_id` on the send call
  ([WA/messages/contextual-replies](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/contextual-replies)).
- Mark read: the same endpoint with
  `{ "messaging_product": "whatsapp", "status": "read", "message_id": "<wamid>" }`; within 30 days of receipt; it
  also marks earlier messages of the chat as read. Adding `"typing_indicator": { "type": "text" }` shows typing for up
  to 25 seconds ([WA/messages/mark-message-as-read](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/mark-message-as-read); [WA/typing-indicators](https://developers.facebook.com/documentation/business-messaging/whatsapp/typing-indicators)).
- Delivery order of several sends is not guaranteed to match request order; an undelivered message is retried for 30
  days by default and then dropped
  ([WA/messages/send-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), "Delivery sequence of multiple messages", "Message time-to-live").
- Phone number format: include `+` and the country code; without `+` the business number's country code is prepended
  (same page, "WhatsApp user phone number formats").

## 3. Media

- Inbound: the webhook carries a media `id` (and now a `url`). `GET /<MEDIA_ID>` returns
  `{ url, mime_type, sha256, file_size, id }`. "Media URLs expire after 5 minutes"; query the id again for a new one.
  Download is `GET <url>` with `Authorization: Bearer <token>`: "If you omit your token, the request will fail." A
  failed download answers 404: get a new URL, then try a renewed token
  ([WA/business-phone-numbers/media](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media), "Get media URL", "Download media").
- Lifetimes: media ids from webhooks expire after 7 days; ids returned by an upload after 30 days (same page, "Get
  media ID").
- Outbound upload: `POST /<PHONE_NUMBER_ID>/media` as multipart form data with `messaging_product=whatsapp` and
  `file=@...;type=<mime>`; answers `{ "id": "<media id>" }`; kept 30 days. `DELETE /<MEDIA_ID>` removes it (same page,
  "Upload media", "Delete media").
- Sending by `link` instead of an id is allowed; Meta caches the fetched asset for 10 minutes per URL
  ([WA/messages/send-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), "Media caching").
- Types and maximum sizes (media page, "Supported media types"):

  | Kind | Types | Max |
  | --- | --- | --- |
  | Audio | AAC, AMR, MP3, M4A, OGG (Opus only, mono) | 16 MB |
  | Document | TXT, XLS, XLSX, DOC, DOCX, PPT, PPTX, PDF | 100 MB |
  | Image | JPEG, PNG, static WebP (8-bit RGB/RGBA) | 5 MB |
  | Sticker | WebP | 100 KB static, 500 KB animated |
  | Video | MP4, 3GP (H.264 video, AAC audio) | 16 MB |

- A mismatched MIME type fails with `131053`; a customer's file over 100 MB arrives as error `131052` (same page).

## 4. The 24-hour window, templates, pricing

- "When a WhatsApp user messages you or calls you, a 24-hour timer called a customer service window starts. If the
  user messages or calls you again before the timer expires, the timer resets to 24 hours." While open, any free-form
  ("service") message type may be sent; "when the window closes, you can only send pre-approved template messages"
  ([WA/messages/send-messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), "Customer service windows").
- Sending free-form outside the window fails with `131047`: "More than 24 hours have passed since the recipient last
  replied to the sender number", remedy: send a template
  ([WA/support/error-codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)).
- Meta notes a known issue: "In rare cases, you may receive a message from a WhatsApp user but be unable to respond
  within the customer service window" (send-messages, same section).
- The window's state is not sent as a field of its own in the pages read: it follows from the time of the customer's
  last message. The status webhook's `conversation` object is omitted from v24.0 on except in a free entry point
  window ([WA/webhooks/reference/messages/status](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status), `<CONVERSATION_ID>`).
- Templates: created per Messaging account by API (`POST /<WABA_ID>/message_templates`) or in WhatsApp Manager, with
  a name, language, category (`authentication`, `marketing`, `utility`) and components; reviewed automatically on
  creation and edit; a decision "can take up to 24 hours"; only status `APPROVED` can be sent; statuses can later
  change to paused or disabled from quality feedback; changes arrive as `message_template_status_update` webhooks.
  Limits: 100 creations per hour, 250 templates per account for an unverified business portfolio (6,000 verified)
  ([WA/templates/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview); [WA/templates/template-review](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review)).
- Sending a template that is missing, unapproved, paused or disabled fails with `132001`, `132015` or `132016`; wrong
  parameter count with `132000` ([WA/support/error-codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)).
- Opt-in is required before messaging people
  ([WA/getting-opt-in](https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in)).
- Pricing, as far as it changes what an inbox shows or blocks
  ([WA/pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)):
  - Charges are per **delivered** business-to-user message, by category (marketing, utility, authentication, service,
    Meta Business Agent) and the recipient's country code; messages from users are never charged.
  - Free-form replies are category **service**. Since 2026-10-01 each business phone number gets 1,000 free service
    messages a month; from the 1,001st they are charged. Without a payment method on the Messaging account, service
    messages past the free tier are **not delivered** ("Free tier of monthly service messages").
  - Utility templates sent inside an open window are charged since 2026-10-01 ("Effective October 1, 2026").
  - After a customer arrives from a click-to-WhatsApp ad and the business answers within the window, a free entry
    point window of up to 7 days opens in which marketing, utility, authentication and service messages are free.
  - Each status webhook's `pricing` object says what applied: `type` `regular` (billable), `free_customer_service`
    with `subtype: "free_tier"`, or `free_entry_point`; `category` names the rate ("Pricing webhooks").
  - A payment problem on a send surfaces as error `131042`
    ([WA/support/error-codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)).

## 5. Rate, throughput and messaging limits

- Throughput: 80 messages per second per business phone number by default, inbound and outbound together; 1,000 mps
  by automatic upgrade for high-volume numbers; a number shared with the WhatsApp Business app is fixed at 20 mps.
  Past the level the API returns `130429`
  ([WA/throughput](https://developers.facebook.com/documentation/business-messaging/whatsapp/throughput)).
- Pair rate: one message every 6 seconds to the same user (about 10 a minute), with bursts of up to 45 in 6 seconds
  that borrow from later quota; past it `131056`; Meta suggests retrying after 4^X seconds
  ([WA/about-the-platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform), "Pair rate limits").
- Management calls (templates, phone numbers, `subscribed_apps`): 200 requests an hour per app per Messaging account,
  5,000 for an active account with a registered number; past it `80007` (same page, "Rate limits").
- Messaging limits ("tiers") count unique users messaged **outside** a customer service window in a moving 24 hours,
  per business portfolio: 250 for a new portfolio, then 2,000 (after business verification or 2,000 delivered
  quality template messages in 30 days), 10,000, 100,000, unlimited by automatic scaling. Replies inside a window do
  not count ([WA/messaging-limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits)).
- Registered numbers: two per new business portfolio, 20 after verification or a 2,000 limit
  ([WA/business-phone-numbers/phone-numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers), "Registered number cap").
- Number registration calls: 10 per number per 72 hours
  ([WA/business-phone-numbers/registration](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration), "Limitations").

## 6. What a business must do before any of it works

Doing it oneself ("direct developer"):

1. A Meta developer account and a Meta app created with the "Connect with customers through WhatsApp" use case, tied
   to a business portfolio. This creates a test WhatsApp account, test Messaging account and test business phone
   number ([WA/get-started](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started), steps 1–3).
2. A system user and a permanent token with the three permissions (same page, step 5).
3. A real number: add it and verify ownership by SMS or voice code in WhatsApp Manager, then **register** it by API
   (`POST /<PHONE_NUMBER_ID>/register` with `messaging_product` and a 6-digit `pin`); registration cannot be done in
   the dashboards. The number must be owned by the business, able to receive calls or SMS, and not in use with
   WhatsApp (an existing WhatsApp account on it must be deleted first, losing its history, unless the coexistence
   path of section 7 is used)
   ([WA/business-phone-numbers/registration](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration); [WA/business-phone-numbers/phone-numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers), "Registering business phone numbers"; [WA/solution-providers/migrate-existing-whatsapp-number-to-a-business-account](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/migrate-existing-whatsapp-number-to-a-business-account)).
4. A display name, verified automatically when the messaging limit rises
   ([WA/display-names](https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names)).
5. A webhook endpoint configured on the app and subscribed to `messages`, with the app in Live mode (section 1).
6. A payment method on the Messaging account (test numbers are the documented exception for templates; service
   messages past the free tier are not delivered without one) ([WA/whatsapp-business-accounts](https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts); [WA/pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).
7. Business verification is not required for a direct developer to start ("you do not need to undergo App Review or
   obtain Advanced access"), but it is one path from the 250 limit to 2,000 and raises template and number caps
   ([WA/permissions](https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions), "App Review"; [WA/messaging-limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits)).

Test resources: test accounts and numbers "have relaxed messaging limits and don't require a payment method on file in
order to send template messages"
([WA/about-the-platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform), "Test resources").

When a product serves other businesses (it is then a "partner" in Meta's terms):

- It becomes a **Tech Provider** (or a Solution Partner): its own business must be verified, and its Meta app must
  pass App Review for Advanced access to `whatsapp_business_messaging` and `whatsapp_business_management`, with two
  videos (a message sent and received, a template created). Without Advanced access, calls on accounts the app's
  business does not own return error `200`
  ([WA/solution-providers/get-started-for-tech-providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers); [WA/permissions](https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions)).
- Customers onboard through **Embedded Signup** (Facebook Login for Business plus Meta's JavaScript SDK in the
  provider's page): the customer signs in to Meta, picks or creates a portfolio and WhatsApp account, enters and
  verifies a number and a display name. The flow returns `waba_id`, `phone_number_id` and a code to the opening
  window; the provider's server then exchanges the code for that customer's business token, registers the number,
  subscribes its app to the customer's Messaging account, and (Solution Partners only) shares a credit line. A Tech
  Provider's customer must add its own payment method
  ([WA/embedded-signup/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview)).
- A sandbox account exists for testing Embedded Signup: valid 90 days, one at a time, test messages to up to 5
  recipients (same page, "Sandbox accounts").
- A business may instead share its accounts with a partner by hand in Meta Business Suite
  ([WA/whatsapp-business-accounts](https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts), "Share your account with a partner").

## 7. Alternatives a small company might use, as Meta documents them

- **WhatsApp Business app with coexistence** ("Onboard WhatsApp Business app users"): a business keeps its phone app
  and number and also connects the number to Cloud API, through a partner's Embedded Signup only (the partner must be
  a Tech Provider or Solution Partner; app version 2.24.17 or higher). Differences for a host
  ([WA/embedded-signup/onboarding-business-app-users](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)):
  - Messages the staff send from the phone app arrive as `smb_message_echoes` webhooks, to be shown in the thread;
    contacts arrive as `smb_app_state_sync`; up to 180 days of past 1:1 chats arrive as `history` webhooks (one
    webhook may describe thousands of messages; media ids only for the last 14 days), if the business agrees, and the
    sync must be started within 24 hours of onboarding and can run once.
  - Messages sent from the app are free and outside the 24-hour rule; messages sent by API follow Cloud API pricing
    and the window. A window opens only for customer messages received after onboarding.
  - Throughput is fixed at 20 mps. Group chats are not synced. Disappearing messages, view-once and live location
    are turned off; broadcast lists become read-only.
  - Edit and revoke webhooks exist only here. A customer's first message can arrive as an `unsupported` webhook with
    `131060`, to be read in the phone app.
  - The number cannot be deregistered by API; the business disconnects in the app, which sends `account_update` with
    `PARTNER_REMOVED`.
- **Solution Partners** (the companies commonly called BSPs): Meta Business Partners that provide messaging, billing
  and support to clients, extend their own credit line so the client enters no payment method, and invoice the client
  themselves. **Tech Providers** offer the same services without a credit line: Meta bills the client. A Tech
  Provider may pair with a Solution Partner in a multi-partner solution
  ([WA/solution-providers/overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview)). For a host this decides who holds the Meta app, the app secret and the callback URL: the partner's app receives the webhooks and holds each customer's business token ([WA/access-tokens](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens); [WA/solution-providers/manage-webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-webhooks)).
- Since the 2026 account model, one phone number can be shared with several partners, each with its own Messaging
  account, billing and templates
  ([WA/account-model-evolution](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)).
- Meta also documents its own **Meta Business Agent** (an AI agent answering on WhatsApp, charged per token, with
  hand-off to human agents)
  ([WA/about-the-platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform), "Meta Business Agent"; [WA/pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).

## What the repository already has

### Meta and WhatsApp connectors

- `packages/engine/src/connectors/native/` holds `meta.ts`, `meta-ads.ts`, `threads.ts`, `telegram.ts`, `tiktok.ts`,
  `x.ts`; there is no WhatsApp file. `meta.ts` is shared by Threads and Meta Ads only: it maps Graph API errors
  (code 190 to "reconnect", throttling codes to a retry time, permission codes to "refused") and wraps `fetch` with a
  60-second timeout. `meta-ads.ts` calls `https://graph.facebook.com/v27.0` (`MARKETING_API_VERSION`, lines 12–13).
- Meta's deauthorize and data-deletion callbacks exist at `POST /api/webhooks/meta/deauthorize` and
  `/data-deletion` (`apps/server/src/routes/webhooks.ts` lines 91–113). They read a form field `signed_request` and
  check it with the server's own Meta apps' secrets (`metaSignedRequest`, `packages/engine/src/connectors/native/index.ts`
  lines 278–290). This is not the `X-Hub-Signature-256` scheme and not the `hub.challenge` handshake.
- WhatsApp as a connector exists only through Composio (`packages/engine/src/connectors/presets.ts` lines 1373–1408):
  twelve actions that read phone numbers, the business profile, templates, template status and "message history", create
  a template, and send text, template, media, buttons, lists and location. The preset's comment states: "The Cloud API
  hands what customers write only to a webhook, so no action reads it: agents send, and read templates and delivery
  history. Account and phone number setup stays out." `docs/adr/0107-composio-connectors.md` (social networks,
  2026-11-10) says the same: "WhatsApp sends but reads no incoming message".

### The WhatsApp plugin (ADR 0280, status Proposed)

- `docs/adr/0280-agent-plugins.md` and `packages/engine/src/plugins/catalog.ts` (lines 213–230): a plugin installs
  the command-line program `wacli` on **one agent's computer** and links it as a device of **a person's own
  WhatsApp** by a code scanned or typed on the phone (`packages/engine/src/plugins/scripts.ts` lines 163–183). The
  recipe is marked `notice: "unofficial"`.
- Messages are mirrored on that computer; the agent reads them with `wacli` commands and sends with `wacli send`,
  and "sending always asks a person first". The agent is taught never to message people who did not write first.
- The server re-checks a ready plugin every 6 hours and runs a sync so the link stays alive
  (`packages/engine/src/plugins/installs.ts` lines 123, 1232, 1287).
- It involves no Meta app, no Cloud API, no webhook, no templates and no 24-hour window: it is one person's account
  on one agent, not a company number shared by staff.

### The public webhook for routines (ADR 0106)

`docs/adr/0106-routines-by-webhook.md`, `packages/engine/src/routine-hooks.ts`, `apps/server/src/routes/webhooks.ts`
(`registerRoutineHooks`, lines 181–215).

- Address: `<PUBLIC_URL>/api/hooks/<token>`, one per routine, the token being the credential; only its hash is stored.
- **GET**: the address answers `GET` only when the routine's managers turned that method on (default `POST` only).
  A `GET` call is treated as an event whose data is the query string and is answered `202` with JSON
  `{ ok: true, runId }` (`webhooks.ts` line 213). It never echoes `hub.challenge` and never compares
  `hub.verify_token`.
- **Raw body**: yes. The route reads the raw bytes with a cap as it reads (`readWebhookBytes`,
  `apps/server/src/routes/webhook-body.ts`) and the signature is computed over those bytes
  (`routine-hooks.ts` lines 455–466, 516–536).
- **Signature**: optional. With a signing secret, the call must carry the HMAC-SHA256 of the raw body as
  `X-Agentes-Signature: sha256=<hex>` or `X-Hub-Signature-256: sha256=<hex>` (`SIGNATURE_HEADERS`, line 108), compared
  in constant time, or Linear's header. The secret is made by the server or pasted (8 to 512 characters without
  spaces, `PASTED_SECRET`, line 113), kept sealed per routine. So the header and algorithm match Meta's; the secret
  would be a pasted Meta app secret.
- **Answer**: `202` on acceptance (`HookAnswer`, lines 423–427). Meta counts any status other than 200 as a failed
  delivery (section 1).
- **Size**: 256 KB (`HOOK_MAX_BYTES`, line 81); larger is `413`. Meta's payloads go up to 3 MB.
- **Limits**: 60 calls a minute per routine and 300 a minute per client address and token (lines 84–86).
- **Duplicates**: dropped within 24 hours by a header (`Idempotency-Key`, `X-GitHub-Delivery`, `Linear-Delivery`,
  `webhook-id`; lines 566–575). Meta's documented request carries none of these.
- **What happens to a call**: it joins a routine run through the outbox; up to 20 calls per run, 16,000 characters of
  each body kept, shown to a model inside the outside-content envelope. No app code runs on it and nothing is written
  to an app's store. Calls are kept 30 days (last 20 per routine longer).
- A run fed by a webhook "acts for nobody" unless the routine's creator marked the address trusted (ADR 0106 addenda
  of 2026-12-02 and 2026-12-10).

### Other incoming webhooks

- `POST /api/webhooks/{provider}/{endpointId}` accepts only `github` and `sentry`
  (`packages/engine/src/webhooks.ts` line 19); GitHub's is checked with `X-Hub-Signature-256` over the raw body and a
  per-endpoint secret (line 395). Bodies up to 1,000,000 bytes (`apps/server/src/routes/webhooks.ts` line 161).
- Telegram is the nearest existing shape to an inbox's inbound side: one address per connection
  (`/api/webhooks/telegram/{connectionId}`), checked by a secret header the server gave Telegram, with updates kept
  in `telegram_updates` for 30 days and polling where the internet cannot reach the server
  (`packages/engine/src/connectors/native/telegram.ts` lines 18, 523–545; `index.ts` lines 207–246). It fires
  routines; it is a built-in connector, not something an app registers.
- A per-workspace budget for incoming webhooks exists: `WEBHOOK_LIMIT_PER_WORKSPACE`, default 1,200 a minute
  (`packages/config/src/schema.ts` line 613).
- A vendor can fetch a Drive file by a link the server signs for one hour (`GET /api/connector-media/{token}`,
  `apps/server/src/routes/webhooks.ts` lines 114–125; `packages/engine/src/connectors/native/media.ts`).

### Body limits

`apps/server/src/http/body-limit.ts`: every `/api/*` body is capped at 8 MiB (`API_BODY_BYTES`) unless its path is
listed; `/api/webhooks/` and `/api/hooks/` are in `OWN_LIMIT`, meaning each of those routes counts bytes itself (the
1,000,000-byte and 256 KB caps above). Uploads share a 128 MiB in-flight budget (`UPLOAD_BUDGET_BYTES`).

### How an inbox app's needs differ from what these give

- The routine webhook cannot be registered at Meta as it is: it does not answer the `GET` challenge, and it answers
  `POST` with 202 where Meta wants 200.
- Its 256 KB cap is below Meta's 3 MB payloads, and one Meta `POST` may batch up to 1,000 updates.
- Its duplicate check reads headers Meta does not send; an inbox has to recognise repeats from ids inside the body
  (message `id`; a status's `id` plus `status`).
- It turns each call into text for a model run. An inbox needs each message and status **stored as a record**, in
  order of its own timestamp, whether or not any agent runs, and shown to staff live.
- Its secret is per routine. Meta signs with one app secret for every business and number behind that Meta app, and
  sends everything to one URL unless an override is set per account or number.
- The Composio connector can send but cannot receive, so it cannot know when a window is open, show a conversation,
  or download a customer's file.
- The plugin reaches a different thing (a person's own account through an unofficial program on one computer) and
  none of the Cloud API's rules or events apply to it.
- Nothing in the places read downloads media from a short-lived authenticated URL into storage, tracks a per-customer
  24-hour window, lists approved templates for a person to pick, or keeps a per-message delivery status that late
  webhooks may only move forward.

## What this asks of the platform

- A public HTTPS address for the app (or per connected number) with a valid certificate, short enough to register
  (200 characters for an override).
- That address answers a `GET` by comparing a token the app chose and returning the challenge text with status 200.
- That address hands the app the **raw bytes** of each `POST` and its headers, so the app can check an HMAC-SHA256.
- A secret the app can keep and compare against (the Meta app's secret) and a second one for the verify token.
- `POST` bodies of at least 3 MB accepted on that address.
- The `POST` is answered with status 200 quickly (Meta's guidance: median 250 ms), before the work is done.
- Work that continues after the webhook has been answered: parse up to 1,000 updates, store them, fetch media.
- A store where the app keeps conversations, messages and statuses, and can refuse a repeat by the message id.
- A way to keep order by the event's own timestamp and to move a status only forward.
- Outbound HTTPS calls to `graph.facebook.com` (send, mark read, templates, media lookup, registration) with a
  bearer token kept secret from clients.
- Outbound HTTPS downloads from whatever media URL Meta returns, with the same bearer token, within 5 minutes of
  asking for the URL and within 7 days of the message.
- File storage for inbound media up to 100 MB, and a way to send a stored file out as a multipart upload (or as a
  public link Meta can fetch).
- A place to hold one account's ids and token per connected business: phone number id, WABA id, access token; for a
  shared Meta app also the app id and app secret.
- A clock per conversation: when the customer last wrote, so the page can show an expired 24-hour window and block
  free-form replies.
- A list of the account's templates with their status, refreshed by webhook or by a call, for staff to pick when the
  window is closed.
- A way to show why a send failed (error code and words from the status webhook) and whether it was charged.
- Retry with back-off on throttling errors (`130429`, `131056`, `80007`) without sending twice.
- Live updates to the people looking at the inbox when a message or status arrives.
- Something that runs on a schedule (refresh templates, re-fetch media that failed, renew a token that expired).
- A setup path a person can follow: paste ids and a token for a business's own Meta app, or sign in through Meta's
  Embedded Signup when the host's operator is a Tech Provider.
- For numbers shared with the WhatsApp Business app: taking in echoes of messages sent from the phone, contacts, and
  a history import delivered as very large webhooks.

## What could not be established

- **A response timeout.** The WhatsApp pages read give a latency standard (median 250 ms, under 1% above 1 s) and
  say non-200 answers are retried, but name no number of seconds after which a delivery counts as failed.
- **The exact bytes signed.** The WhatsApp page says "the post body payload"; Meta's sample hashes the raw buffer. The
  escaped-unicode note was found first-hand only on the Messenger Platform page. Graph API's generic webhooks page
  (<https://developers.facebook.com/docs/graph-api/webhooks/getting-started>) could not be read as raw text (it has no
  Markdown copy); a summarising fetch reported no such note there, and reported a 36-hour retry window, which differs
  from the 7 days the WhatsApp pages state. The WhatsApp pages are taken as authoritative for WhatsApp.
- **Whether an override callback URL is signed with the same app secret.** The override page is silent; the endpoint
  page names only the app secret.
- **A delivery id for duplicates.** No header is documented; which body field to deduplicate on is not stated beyond
  "your server should handle deduplication". Using the message id and status is this file's reading of the payloads.
- **Which host serves media downloads.** The documentation shows only `<MEDIA_URL>`; whether it is always
  `graph.facebook.com` or another Meta host was not established.
- **Retry schedule.** "Decreasing frequency" and "exponential backoff" for up to 7 days; no intervals are given.
- **Whether a window's open or closed state is ever sent explicitly.** Not found in the pages read.
- **Actual rates.** The rate cards are CSV, PDF and XLSX downloads and were not opened.
- **The full list of template statuses** and the template API reference were not read; statuses named here come from
  the overview and review pages.
- **Business verification's own steps and time**, and how to add a payment method, live on Meta's Business Help Center
  (facebook.com/business/help), which was not fetched.
- **The App Dashboard test number's limits** (how many recipients, which templates): the pages read say only
  "relaxed messaging limits".
- **Business-scoped user ids** were read only as they appear on the webhook and send pages; the dedicated page was not
  read in full.
- **Meta's Postman collection and OpenAPI specification** (<https://github.com/meta/openapi>) were not consulted; the
  Markdown documentation was readable directly.
- **The standalone WhatsApp Business app** (without any API) is not described on developers.facebook.com beyond the
  coexistence table; nothing is claimed about it here.
- **What Composio's WhatsApp actions really return** ("message history" in particular) is taken from the repository's
  own comments, not checked against Composio.
