import { config } from '../config.js';
import { createAndroidGateway } from './android.js';
import { createConsoleGateway } from './console.js';

export function createGateway() {
  switch (config.gateway) {
    case 'android':
      return createAndroidGateway({
        url: config.gatewayUrl,
        username: config.gatewayUsername,
        password: config.gatewayPassword,
        timeoutMs: config.gatewayTimeoutMs,
      });
    case 'console':
      return createConsoleGateway();
    default:
      throw new Error(`Unknown GATEWAY "${config.gateway}" (use "android" or "console")`);
  }
}
