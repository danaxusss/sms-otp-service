import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { createGateway } from './gateway/index.js';
import { startWorker } from './queue.js';

const gateway = createGateway();
const worker = startWorker(gateway);
const server = createApp().listen(config.port, () => {
  console.log(`SMS/OTP service on http://localhost:${config.port} (gateway: ${gateway.name})`);
});

// Delivery reports: tell the phone where to send sent/delivered/failed events.
if (gateway.registerWebhook && config.publicUrl && config.webhookToken) {
  const url = `${config.publicUrl}/webhooks/gateway/${config.webhookToken}`;
  for (const event of ['sms:sent', 'sms:delivered', 'sms:failed']) {
    gateway
      .registerWebhook(`otp-service-${event.replace(':', '-')}`, event, url)
      .then(() => console.log(`Delivery reports: registered ${event}`))
      .catch((err) => console.warn(`Delivery reports: could not register ${event}: ${err.message}`));
  }
}

function shutdown() {
  console.log('Shutting down...');
  worker.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
