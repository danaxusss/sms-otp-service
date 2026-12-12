// Manage API clients (one per website).
//   npm run clients -- create "My Shop" "MyShop"   -> prints the API key (shown once)
//   npm run clients -- list
//   npm run clients -- disable 2  |  enable 2
import { createClient, listClients, setClientActive } from '../src/clients.js';

const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case 'create': {
    const [name, sender] = args;
    if (!name) {
      console.error('Usage: npm run clients -- create "<website name>" ["<name shown in SMS>"]');
      process.exit(1);
    }
    const c = createClient(name, sender || name);
    console.log(`Client #${c.id} "${c.name}" created (SMS sender name: ${c.senderName})`);
    console.log(`API key (store it now, it will not be shown again):\n\n  ${c.apiKey}\n`);
    break;
  }
  case 'list':
    console.table(listClients().map((c) => ({ ...c, created_at: new Date(c.created_at).toISOString() })));
    break;
  case 'disable':
  case 'enable':
    console.log(setClientActive(Number(args[0]), cmd === 'enable') ? 'Done' : 'Client not found');
    break;
  default:
    console.log('Commands: create <name> [senderName] | list | disable <id> | enable <id>');
}
