// Tells the Android gateway app to report sent/delivered/failed status back to this service.
// Needs GATEWAY=android, PUBLIC_URL (HTTPS, reachable from the phone) and WEBHOOK_TOKEN in .env.
import { config } from '../src/config.js';
import { createGateway } from '../src/gateway/index.js';

if (config.gateway !== 'android') throw new Error('Set GATEWAY=android first');
if (!config.publicUrl || !config.webhookToken) throw new Error('Set PUBLIC_URL and WEBHOOK_TOKEN in .env');

const gateway = createGateway();
const url = `${config.publicUrl}/webhooks/gateway/${config.webhookToken}`;
for (const event of ['sms:sent', 'sms:delivered', 'sms:failed']) {
  await gateway.registerWebhook(`otp-service-${event.replace(':', '-')}`, event, url);
  console.log(`Registered ${event}`);
}
