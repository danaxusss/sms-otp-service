# SMS OTP Service

A small self-hosted API for **verification codes (OTP)** and **order-status SMS**.
It sends through an **Android phone with a SIM card**, using the free
[SMS Gateway for Android](https://sms-gate.app) app.

Your websites call this API. It queues the messages and sends them through the phone one at a time.

## 1. Set up the phone

1. Use a spare Android phone with a SIM that has a cheap or unlimited SMS bundle.
2. Install **SMS Gateway for Android** (Play Store or GitHub releases) and grant SMS permission.
3. Pick a mode:
   - **Local server**: the API server and the phone are on the same Wi-Fi (e.g. a home PC or mini PC).
     URL: `http://<phone-ip>:8080`
   - **Cloud server**: the API runs on a VPS or web host. A free relay forwards messages to the phone.
     URL: `https://api.sms-gate.app/3rdparty/v1`
     (Message text passes through their relay. If that's a problem, they also offer a self-hosted private server.)
4. Copy the username and password the app shows.
5. In Android settings, turn off battery optimization for the app and keep the phone charging.
   Also set a send rate limit in the app.

## 2. Run the service

```bash
npm install
cp .env.example .env      # fill in OTP_SECRET, GATEWAY=android, GATEWAY_URL/USERNAME/PASSWORD
npm run clients -- create "My Shop" "MyShop"   # prints the API key for that website (shown once)
npm start
```

Use `GATEWAY=console` to test without a phone: messages print to the terminal.
For production, run it with PM2 or systemd behind HTTPS (nginx or Caddy), and set `TRUST_PROXY=1`.

Set `ALLOWED_COUNTRY_CODES` (e.g. `216`). It stops anyone from making your SIM text foreign numbers.

## 3. API

Website developers: see [docs/INTEGRATION.md](docs/INTEGRATION.md).

Every request needs the header `x-api-key: sk_...`.
**Call it only from your website's backend.** Never put the key in browser JavaScript.

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/v1/otp/send` | `{ "phone": "+21620123456", "purpose": "login", "ip": "<end-user IP>" }` | `202 { messageId, expiresIn }` |
| POST | `/v1/otp/verify` | `{ "phone": "+21620123456", "code": "123456", "purpose": "login" }` | `{ valid: true }` or `{ valid: false, reason }` |
| POST | `/v1/notify` | `{ "phone": "...", "template": "order_shipped", "data": { "orderId": "1042" } }` or `{ "phone": "...", "text": "..." }` | `202 { messageId }` |
| GET | `/v1/messages/:id` | – | `status`: queued / sending / sent / delivered / failed |
| GET | `/v1/templates` | – | Available templates |
| GET | `/health` | – | `{ ok, queued }` |

`purpose` and `ip` are optional. Local numbers like `20 123 456` work if `DEFAULT_COUNTRY_CODE` is set.

Example from a website backend (Node):

```js
const sms = (path, body) => fetch(`https://sms.yourdomain.com/v1${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': process.env.SMS_API_KEY },
  body: JSON.stringify(body),
}).then((r) => r.json());

await sms('/otp/send', { phone, ip: req.ip });
const { valid } = await sms('/otp/verify', { phone, code });
await sms('/notify', { phone, template: 'order_shipped', data: { orderId: order.id } });
```

PHP (WooCommerce or similar) works the same way, with `wp_remote_post` or curl.

Edit the message wording and add templates in `src/templates.js`.

## Built-in protections

- Codes are stored only as HMAC hashes and expire (default 5 min). Only the newest code is valid, and each code works once.
- Max 5 wrong attempts per code. Resend cooldown of 60s. Max 5 codes per phone and 10 per end-user IP per hour.
- Per-website rate limit and API keys stored as hashes. Disable a key with `npm run clients -- disable <id>`.
- The queue sends one SMS every `SEND_INTERVAL_MS` (default 3s) so the carrier is less likely to flag the SIM.
  OTPs jump ahead of order updates. Failed sends retry with backoff, and an OTP that expires while queued is never sent.
- OTP text is wiped from the database once sent. Old records are cleaned up automatically.

## Deploying on a VPS

See [deploy/README.md](deploy/README.md) (Docker + Traefik, no shell needed). Set `ADMIN_TOKEN` and you can also
manage website API keys over HTTPS: `POST /admin/clients`, `GET /admin/clients`, `POST /admin/clients/:id/disable`.

## Delivery reports (optional)

Set `PUBLIC_URL` (HTTPS, reachable from the phone) and a random `WEBHOOK_TOKEN`, then run:

```bash
npm run register-webhooks
```

(The service also registers them by itself at startup when both are set.)

The phone will then report `sent`, `delivered` and `failed` back to the service. You can see them in `/v1/messages/:id`.

## Tests

```bash
npm test
```

## Limits to know

- One SIM handles roughly hundreds of SMS a day. Carriers may block SIMs that send bulk or marketing texts,
  so only send transactional messages to customers who agreed to receive them.
- The phone must stay online. Watch `/health`: a growing `queued` count means the phone is offline.
- To scale later, add another adapter in `src/gateway/` (e.g. Telnyx, Plivo or a local provider) and switch `GATEWAY`. The websites don't change.
