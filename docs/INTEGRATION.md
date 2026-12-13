# SMS API: integration guide for website developers

This API sends **verification codes (OTP)** and **order-status SMS** to customers.

- **Base URL:** `https://sms.qodstuff.tech`
- **Auth:** header `x-api-key: <your key>`. The site owner sends you the key separately.
- **Format:** JSON in, JSON out. Always send `Content-Type: application/json`.

> **Server-side only.** Call the API from your backend (PHP, Node, etc.), never from browser JavaScript or a mobile app.
> Anyone who sees the key can send SMS from our number. Store it in an environment variable or server config, not in git.

## Phone numbers

- International format: `+212612345678`. Local Moroccan format (`0612345678`, `06 12 34 56 78`) is also accepted.
- Only Moroccan numbers (`+212`) are enabled. Others return `400 country_not_allowed`.

---

## 1. Verify a phone number (OTP)

Typical flow: the customer enters their phone, you call **send**, they type the 6-digit code from the SMS, and you call **verify**.

### Send a code

`POST /v1/otp/send`

```json
{ "phone": "+212612345678", "purpose": "signup", "ip": "196.12.34.56" }
```

| Field | Required | Notes |
|---|---|---|
| `phone` | yes | |
| `purpose` | no | Separates flows, e.g. `signup`, `login`, `checkout`. Default `verify`. Use the same value in verify. |
| `ip` | no, recommended | The **customer's** IP address. Enables abuse limits per visitor. |

Response `202`:
```json
{ "messageId": "9b145cca-...", "expiresIn": 300 }
```

### Verify the code

`POST /v1/otp/verify`

```json
{ "phone": "+212612345678", "code": "684178", "purpose": "signup" }
```

Responses (always `200`, check `valid`):
```json
{ "valid": true }
{ "valid": false, "reason": "invalid_code", "attemptsLeft": 3 }
{ "valid": false, "reason": "expired_or_not_found" }
{ "valid": false, "reason": "too_many_attempts" }
```

### Rules to reflect in the UI

- Codes have **6 digits**, expire after **5 minutes** and work **once**.
- Requesting a new code cancels the previous one.
- **Resend:** wait **60 s** between codes. Disable the resend button for 60 s. Too early returns `429 otp_cooldown` with `retryAfter` (seconds).
- Max **5 codes per phone per hour** (`429 otp_phone_limit`) and **10 per visitor IP per hour** (`429 otp_ip_limit`).
- Max **5 wrong attempts** per code. After that, the customer must request a new code.
- Suggested messages:
  - `invalid_code`: "Wrong code, X attempts left"
  - `expired_or_not_found`: "Code expired, request a new one"
  - `too_many_attempts`: "Too many attempts, request a new one"

---

## 2. Order-status SMS

`POST /v1/notify`

Either use a template:
```json
{ "phone": "+212612345678", "template": "order_confirmed", "data": { "orderId": "1042" } }
```
or send your own text (max 480 characters):
```json
{ "phone": "+212612345678", "text": "Kyoto Sushi: your order #1042 is being prepared." }
```

Response `202`: `{ "messageId": "2084b606-..." }`

Available templates (the shop name is added automatically). `GET /v1/templates` lists the wording your key uses,
including any templates the site owner added for your website (see section 4).

| Template | Needs |
|---|---|
| `order_confirmed` | `orderId` |
| `order_shipped` | `orderId` |
| `order_out_for_delivery` | `orderId` |
| `order_delivered` | `orderId` |
| `order_cancelled` | `orderId` |

When to send: on order status changes (confirmed, out for delivery, delivered, cancelled). **Don't let checkout depend on the SMS:** call it after the order is saved, with a short timeout (5 s), and ignore failures. Messages are queued and sent within seconds.

**Tip:** plain Latin text fits 160 characters per SMS. Accents, Arabic or emoji reduce that to 70, so a message may count as several SMS.

---

## 3. Delivery status (optional)

`GET /v1/messages/{messageId}`

```json
{ "id": "...", "status": "delivered", "attempts": 1, "error": null, "createdAt": 1796518286003, "updatedAt": 1796518290214 }
```

`status`: `queued` → `sending` → `sent` → `delivered`, or `failed` (see `error`).

---

## 4. Changing the wording and the shop name (site owner)

Each website has its **own shop name** (shown at the start of every SMS) and can have **its own wording**
for any template. Other websites aren't affected. Changes apply immediately: no code change and no restart.

These calls use the **admin token**, not the website's API key. Only the site owner has it: never put it in website code.
The examples are PowerShell. Replace `ID` with the website's number from the list.

```powershell
$admin = @{ Authorization = "Bearer ADMIN_TOKEN" }
$api   = "https://sms.qodstuff.tech/admin/clients"

# List websites and their numbers (id)
Invoke-RestMethod -Uri $api -Headers $admin

# Change the shop name shown in the SMS
Invoke-RestMethod -Method Patch -Uri "$api/ID" -Headers $admin -ContentType "application/json; charset=utf-8" `
  -Body '{"senderName":"Kyoto Sushi"}'

# See the current wording (custom = true means this website has its own version)
(Invoke-RestMethod -Uri "$api/ID/templates" -Headers $admin) | ConvertTo-Json

# Change a template's wording
Invoke-RestMethod -Method Put -Uri "$api/ID/templates/order_confirmed" -Headers $admin -ContentType "application/json; charset=utf-8" `
  -Body '{"text":"{{app}}: your order #{{orderId}} is confirmed and being prepared."}'

# Add a new template (the developer then uses "template": "order_ready")
Invoke-RestMethod -Method Put -Uri "$api/ID/templates/order_ready" -Headers $admin -ContentType "application/json; charset=utf-8" `
  -Body '{"text":"{{app}}: your order #{{orderId}} is ready for pickup."}'

# Lost or leaked API key: get a new one (the old key stops working, name and messages are kept)
(Invoke-RestMethod -Method Post -Uri "$api/ID/new-key" -Headers $admin).apiKey

# Go back to the default wording
Invoke-RestMethod -Method Delete -Uri "$api/ID/templates/order_confirmed" -Headers $admin
```

**Writing a template:**

- `{{app}}` is replaced by the shop name. Any other `{{name}}` is filled from the `data` the website sends,
  e.g. `{{orderId}}`. Keep the names agreed with the developer.
- The verification code template is called `otp`. It must contain `{{code}}`, and can only use `{{app}}`, `{{code}}` and `{{minutes}}`.
- Template names: lowercase letters, digits and `_` only (e.g. `order_ready`). Max 480 characters of text.
- Accents (é, à), Arabic or emoji are allowed, but they shrink one SMS from 160 to 70 characters.
  A longer message is sent as 2-3 SMS, each counting against your SIM plan.

**Example in French:**

```powershell
$fr = @{
  otp                    = "{{app}} : votre code est {{code}}. Il expire dans {{minutes}} min. Ne le partagez pas."
  order_confirmed        = "{{app}} : commande #{{orderId}} confirmee, nous la preparons."
  order_out_for_delivery = "{{app}} : commande #{{orderId}} en route, le livreur arrive bientot."
  order_delivered        = "{{app}} : commande #{{orderId}} livree. Bon appetit !"
  order_cancelled        = "{{app}} : commande #{{orderId}} annulee. Contactez-nous pour toute question."
}
foreach ($name in $fr.Keys) {
  $body = @{ text = $fr[$name] } | ConvertTo-Json
  Invoke-RestMethod -Method Put -Uri "$api/ID/templates/$name" -Headers $admin -ContentType "application/json; charset=utf-8" -Body $body
}
```

(The French example leaves out accents on purpose so each message fits in one SMS.)

---

## Errors

Errors return JSON: `{ "error": "<code>", "message": "<text>" }`.

| HTTP | `error` | Meaning |
|---|---|---|
| 400 | `invalid_phone` | Phone number not valid |
| 400 | `country_not_allowed` | Not a Moroccan number |
| 400 | `invalid_code_format` | Code must be 4–8 digits, sent as a string |
| 400 | `invalid_purpose` | `purpose`: 1–32 letters, digits, `_` or `-` |
| 400 | `unknown_template` / `missing_template_var` | Wrong template name, or missing `data` field |
| 400 | `missing_content` / `message_too_long` | `notify` needs `template` or `text`, ≤ 480 chars |
| 400 | `invalid_template` / `invalid_template_name` | Admin only: template text or name not accepted (see section 4) |
| 401 | `unauthorized` | Missing or wrong API key |
| 429 | `otp_cooldown` | Too soon. Wait `retryAfter` seconds |
| 429 | `otp_phone_limit` / `otp_ip_limit` | Hourly limit reached |
| 429 | `rate_limited` | More than 120 requests/minute for this key |
| 5xx | — | Temporary problem: show a generic error, let the user retry |

---

## Examples

### PHP (any framework)

```php
<?php
// Put the key in your server config / environment, never in the code repository.
const SMS_API = 'https://sms.qodstuff.tech';

function sms_api(string $path, array $body): array {
    $ch = curl_init(SMS_API . $path);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 5,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'x-api-key: ' . getenv('SMS_API_KEY'),
        ],
        CURLOPT_POSTFIELDS => json_encode($body),
    ]);
    $raw = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return ['status' => $status, 'body' => json_decode($raw ?: '{}', true)];
}

// Send a code
$r = sms_api('/v1/otp/send', ['phone' => $phone, 'purpose' => 'signup', 'ip' => $_SERVER['REMOTE_ADDR']]);
if ($r['status'] === 429) { /* show "wait {$r['body']['retryAfter']}s" or the limit message */ }

// Verify it
$r = sms_api('/v1/otp/verify', ['phone' => $phone, 'code' => $code, 'purpose' => 'signup']);
if (!empty($r['body']['valid'])) { /* mark phone as verified */ }

// Order update (fire and forget)
sms_api('/v1/notify', ['phone' => $phone, 'template' => 'order_confirmed', 'data' => ['orderId' => (string) $orderId]]);
```

### WordPress / WooCommerce

```php
// functions.php or a small plugin. Define SMS_API_KEY in wp-config.php:
//   define('SMS_API_KEY', '...');
add_action('woocommerce_order_status_changed', function ($order_id, $from, $to, $order) {
    $map = [
        'processing' => 'order_confirmed',
        'completed'  => 'order_delivered',
        'cancelled'  => 'order_cancelled',
    ];
    if (!isset($map[$to]) || !$order->get_billing_phone()) return;

    wp_remote_post('https://sms.qodstuff.tech/v1/notify', [
        'timeout'  => 5,
        'blocking' => false, // don't slow down the admin or checkout
        'headers'  => ['Content-Type' => 'application/json', 'x-api-key' => SMS_API_KEY],
        'body'     => wp_json_encode([
            'phone'    => $order->get_billing_phone(),
            'template' => $map[$to],
            'data'     => ['orderId' => $order->get_order_number()],
        ]),
    ]);
}, 10, 4);
```

### Node.js

```js
const sms = (path, body) =>
  fetch(`https://sms.qodstuff.tech${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.SMS_API_KEY },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

await sms('/v1/otp/send', { phone, purpose: 'login', ip: req.ip });
const { body } = await sms('/v1/otp/verify', { phone, code, purpose: 'login' });
if (body.valid) { /* ... */ }
```

## Quick test (curl)

```bash
curl -X POST https://sms.qodstuff.tech/v1/otp/send \
  -H "x-api-key: $SMS_API_KEY" -H "Content-Type: application/json" \
  -d '{"phone":"+212612345678"}'
```
