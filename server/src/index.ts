import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const STRICT_HOST = '127.0.0.1';
const DEFAULT_PORT = 4180;

export function resolveLoopbackHost(requestedHost?: string): string {
  const host = (requestedHost ?? STRICT_HOST).trim();
  if (host !== '127.0.0.1') {
    throw new Error(
      `Security invariant violation: Psmile IG CF Drop Bot binds STRICTLY to 127.0.0.1 (rejected HOST="${host}")`,
    );
  }
  return STRICT_HOST;
}

async function main(): Promise<void> {
  const host = resolveLoopbackHost(process.env.HOST);
  const rawPort = Number(process.env.PORT ?? DEFAULT_PORT);
  const port =
    Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535
      ? rawPort
      : DEFAULT_PORT;

  const built = await buildApp({ logger: false });

  const shutdown = async (signal: string) => {
    console.log(`\n[psmile-server] Received ${signal}, shutting down cleanly...`);
    await built.app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await built.app.listen({ host, port });
  console.log(
    `[psmile-server] Psmile IG CF Drop Bot cockpit ready at http://${host}:${port}`,
  );
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    const entryPath = fs.realpathSync(path.resolve(entry));
    return selfPath === entryPath;
  } catch {
    return (
      entry.endsWith('/src/index.ts') ||
      entry.endsWith('/dist/index.js') ||
      entry.endsWith('\\src\\index.ts') ||
      entry.endsWith('\\dist\\index.js')
    );
  }
}

if (isExecutedDirectly()) {
  main().catch((err) => {
    console.error('[psmile-server] Fatal startup error:', err);
    process.exit(1);
  });
}
