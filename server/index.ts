import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.MC_PORT ?? 4327); // the task-manager successor; the legacy installation keeps 4317
const dbFile = join(process.env.MC_DATA_DIR ?? join(root, 'data'), 'mission-control.db');

// Loopback only. MC_HOST exists for containers; exposing this server to a network is not supported.
const host = process.env.MC_HOST ?? '127.0.0.1';

const { server, db, supervisor } = createApp({ dbFile, staticDir: join(root, 'dist') });
server.listen(port, host, () => {
  console.log(`CodeStar Mission Control: http://${host}:${port}`);
  console.log(`Database: ${dbFile}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    supervisor.shutdown(); // a session is not left running with nothing watching it
    server.close(() => {
      db.close();
      process.exit(0);
    });
    server.closeAllConnections();
  });
}
