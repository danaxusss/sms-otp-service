import crypto from 'node:crypto';

/** Development gateway: prints messages instead of sending them. */
export function createConsoleGateway({ silent = false } = {}) {
  const outbox = [];
  return {
    name: 'console',
    outbox,
    async send(phone, text) {
      const gatewayId = `console_${crypto.randomUUID()}`;
      outbox.push({ phone, text, gatewayId });
      if (!silent) console.log(`[console-gateway] SMS to ${phone}: ${text}`);
      return { gatewayId };
    },
  };
}
