import { GatewayError } from '../errors.js';

/**
 * Adapter for "SMS Gateway for Android" (https://sms-gate.app).
 * Works in Local mode (http://<phone-ip>:8080) and Cloud mode (https://api.sms-gate.app/3rdparty/v1).
 */
export function createAndroidGateway({ url, username, password, timeoutMs }) {
  if (!url || !username || !password) {
    throw new Error('GATEWAY_URL, GATEWAY_USERNAME and GATEWAY_PASSWORD are required for GATEWAY=android');
  }
  const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

  async function request(path, body) {
    let res;
    try {
      res = await fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new GatewayError(`Gateway unreachable: ${err.message}`, { retryable: true });
    }
    const text = await res.text();
    if (!res.ok) {
      // 5xx / 429 / 408 are temporary; other 4xx (bad auth, bad payload) won't fix themselves.
      const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
      throw new GatewayError(`Gateway HTTP ${res.status}: ${text.slice(0, 200)}`, { retryable });
    }
    try { return JSON.parse(text); } catch { return {}; }
  }

  return {
    name: 'android',
    async send(phone, text) {
      const data = await request('/message', { textMessage: { text }, phoneNumbers: [phone] });
      return { gatewayId: data.id ?? null };
    },
    registerWebhook(id, event, webhookUrl) {
      return request('/webhooks', { id, url: webhookUrl, event });
    },
  };
}
