import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

// executeServerCommand('shot', name): a picture of the page for somebody to look at afterwards, with SHOTS=<folder>.
// Without it, nothing happens.
export const pictures = {
  name: 'pictures',
  async executeCommand({ command, payload, session }) {
    if (command !== 'shot') return undefined;
    if (!process.env.SHOTS) return true;
    await mkdir(process.env.SHOTS, { recursive: true });
    await session.browser.getPage(session.id).screenshot({ path: join(process.env.SHOTS, `${payload}-${session.browser.name.toLowerCase()}.png`) });
    return true;
  },
};
