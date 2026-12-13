import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

Object.assign(process.env, {
  DB_PATH: ':memory:',
  OTP_SECRET: 'test-secret-test-secret-test-secret',
  GATEWAY: 'console',
  SEND_INTERVAL_MS: '5',
  QUEUE_POLL_MS: '5',
  DEFAULT_COUNTRY_CODE: '216',
  ALLOWED_COUNTRY_CODES: '216',
  WEBHOOK_TOKEN: 'hook-token',
  ADMIN_TOKEN: 'admin-token-admin-token-admin',
});

const { createApp } = await import('../src/app.js');
const { createClient } = await import('../src/clients.js');
const { createConsoleGateway } = await import('../src/gateway/console.js');
const { startWorker } = await import('../src/queue.js');

const gateway = createConsoleGateway({ silent: true });
const quiet = { info() {}, warn() {}, error() {} };
let server, base, key, worker;

before(async () => {
  worker = startWorker(gateway, { log: quiet });
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  key = createClient('Test Shop', 'TestShop').apiKey;
});
after(() => {
  worker.stop();
  server.close();
});

const call = async (method, path, body, apiKey = key) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const waitFor = async (fn) => {
  for (let i = 0; i < 200; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timeout');
};

test('rejects missing / wrong API key', async () => {
  assert.equal((await call('POST', '/v1/otp/send', { phone: '+21620000000' }, null)).status, 401);
  assert.equal((await call('POST', '/v1/otp/send', { phone: '+21620000000' }, 'sk_wrong')).status, 401);
});

test('validates phone and country allowlist', async () => {
  assert.equal((await call('POST', '/v1/otp/send', { phone: 'abc' })).body.error, 'invalid_phone');
  assert.equal((await call('POST', '/v1/otp/send', { phone: '+33612345678' })).body.error, 'country_not_allowed');
});

test('OTP full flow: send, wrong code, right code, no reuse, cooldown', async () => {
  const sent = await call('POST', '/v1/otp/send', { phone: '20 123 456' }); // local format -> +21620123456
  assert.equal(sent.status, 202);

  const sms = await waitFor(() => gateway.outbox.find((m) => m.phone === '+21620123456'));
  assert.match(sms.text, /^TestShop: your verification code is \d{6}\./);
  const code = sms.text.match(/\d{6}/)[0];
  const wrong = code === '000000' ? '111111' : '000000';

  const bad = await call('POST', '/v1/otp/verify', { phone: '+21620123456', code: wrong });
  assert.deepEqual(bad.body, { valid: false, reason: 'invalid_code', attemptsLeft: 4 });

  const good = await call('POST', '/v1/otp/verify', { phone: '+21620123456', code });
  assert.deepEqual(good.body, { valid: true });

  const reuse = await call('POST', '/v1/otp/verify', { phone: '+21620123456', code });
  assert.equal(reuse.body.valid, false);

  const again = await call('POST', '/v1/otp/send', { phone: '+21620123456' });
  assert.equal(again.status, 429);
  assert.equal(again.body.error, 'otp_cooldown');

  const msg = await call('GET', `/v1/messages/${sent.body.messageId}`);
  assert.equal(msg.body.status, 'sent');
});

test('OTP locks after too many wrong attempts', async () => {
  await call('POST', '/v1/otp/send', { phone: '+21620999999' });
  let last;
  const sms = await waitFor(() => gateway.outbox.find((m) => m.phone === '+21620999999'));
  const real = sms.text.match(/\d{6}/)[0];
  const wrongCodes = ['111111', '222222', '333333', '444444', '555555', '666666'].filter((c) => c !== real);
  for (const code of wrongCodes.slice(0, 5)) await call('POST', '/v1/otp/verify', { phone: '+21620999999', code });
  last = await call('POST', '/v1/otp/verify', { phone: '+21620999999', code: real }); // even the right code is now refused
  assert.equal(last.body.reason, 'too_many_attempts');
});

test('order status notifications via template and raw text', async () => {
  const t = await call('POST', '/v1/notify', { phone: '+21620555555', template: 'order_shipped', data: { orderId: 'A1042' } });
  assert.equal(t.status, 202);
  const sms = await waitFor(() => gateway.outbox.find((m) => m.phone === '+21620555555'));
  assert.equal(sms.text, 'TestShop: order #A1042 has shipped and is on its way.');

  assert.equal((await call('POST', '/v1/notify', { phone: '+21620555555', template: 'nope' })).body.error, 'unknown_template');
  assert.equal((await call('POST', '/v1/notify', { phone: '+21620555555', template: 'order_shipped' })).body.error, 'missing_template_var');
  assert.equal((await call('POST', '/v1/notify', { phone: '+21620555555', text: 'Hello!' })).status, 202);
});

test('delivery webhook updates message status', async () => {
  const { body } = await call('POST', '/v1/notify', { phone: '+21620777777', text: 'Hi' });
  const sms = await waitFor(() => gateway.outbox.find((m) => m.phone === '+21620777777'));
  assert.equal((await call('POST', '/webhooks/gateway/wrong', {}, null)).status, 404);
  await call('POST', '/webhooks/gateway/hook-token', { event: 'sms:delivered', payload: { messageId: sms.gatewayId } }, null);
  assert.equal((await call('GET', `/v1/messages/${body.messageId}`)).body.status, 'delivered');
});

test('admin endpoints create and disable website keys', async () => {
  const admin = (method, path, body, token = 'admin-token-admin-token-admin') =>
    fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

  assert.equal((await admin('GET', '/admin/clients', null, 'wrong')).status, 401);
  const created = await admin('POST', '/admin/clients', { name: 'Shop 2', senderName: 'Shop2' });
  assert.equal(created.status, 201);
  assert.match(created.body.apiKey, /^sk_/);
  assert.equal((await call('GET', '/v1/templates', null, created.body.apiKey)).status, 200);

  await admin('POST', `/admin/clients/${created.body.id}/disable`);
  assert.equal((await call('GET', '/v1/templates', null, created.body.apiKey)).status, 401);
});

test('admin can change sender name and per-website templates', async () => {
  const admin = (method, path, body) =>
    fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: 'Bearer admin-token-admin-token-admin' },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

  const shop = await admin('POST', '/admin/clients', { name: 'Kyoto', senderName: 'Kyoto' });
  const id = shop.body.id;
  const kyoto = (method, path, body) => call(method, path, body, shop.body.apiKey);

  assert.equal((await admin('PATCH', `/admin/clients/${id}`, { senderName: 'Kyoto Sushi' })).body.sender_name, 'Kyoto Sushi');

  // Override a default template, add a new one
  assert.equal((await admin('PUT', `/admin/clients/${id}/templates/order_confirmed`, { text: '{{app}} : commande #{{orderId}} confirmée.' })).status, 200);
  assert.equal((await admin('PUT', `/admin/clients/${id}/templates/order_ready`, { text: '{{app}}: #{{orderId}} is ready for pickup.' })).status, 200);
  // Validation
  assert.equal((await admin('PUT', `/admin/clients/${id}/templates/otp`, { text: 'no code here' })).body.error, 'invalid_template');
  assert.equal((await admin('PUT', `/admin/clients/${id}/templates/otp`, { text: '{{code}} {{orderId}}' })).body.error, 'invalid_template');
  assert.equal((await admin('PUT', `/admin/clients/${id}/templates/Bad-Name`, { text: 'x' })).body.error, 'invalid_template_name');
  assert.equal((await admin('PUT', `/admin/clients/${id}/templates/otp`, { text: 'Code {{app}}: {{code}}' })).status, 200);

  await kyoto('POST', '/v1/notify', { phone: '+21620111111', template: 'order_confirmed', data: { orderId: '7' } });
  await kyoto('POST', '/v1/notify', { phone: '+21620111112', template: 'order_ready', data: { orderId: '8' } });
  await kyoto('POST', '/v1/otp/send', { phone: '+21620111113' });
  assert.equal((await waitFor(() => gateway.outbox.find((m) => m.phone === '+21620111111'))).text, 'Kyoto Sushi : commande #7 confirmée.');
  assert.equal((await waitFor(() => gateway.outbox.find((m) => m.phone === '+21620111112'))).text, 'Kyoto Sushi: #8 is ready for pickup.');
  assert.match((await waitFor(() => gateway.outbox.find((m) => m.phone === '+21620111113'))).text, /^Code Kyoto Sushi: \d{6}$/);

  // Other websites keep the default wording
  const tpl = (await call('GET', '/v1/templates')).body;
  assert.equal(tpl.order_confirmed.custom, false);
  assert.equal(tpl.order_ready, undefined);

  // New key: old one stops working, templates are kept
  const rotated = await admin('POST', `/admin/clients/${id}/new-key`);
  assert.match(rotated.body.apiKey, /^sk_/);
  assert.equal((await kyoto('GET', '/v1/templates')).status, 401);
  assert.equal((await call('GET', '/v1/templates', null, rotated.body.apiKey)).body.order_ready.custom, true);
  const kyoto2 = (method, path, body) => call(method, path, body, rotated.body.apiKey);

  // Reverting goes back to the default
  assert.equal((await admin('DELETE', `/admin/clients/${id}/templates/order_confirmed`)).status, 200);
  assert.equal((await kyoto2('GET', '/v1/templates')).body.order_confirmed.custom, false);
});
