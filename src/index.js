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
