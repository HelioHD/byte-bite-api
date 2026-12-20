import { buildApp } from "./app.js";
import { deleteExpiredSessions } from "./auth/sessions.js";
import { loadConfig } from "./config.js";
import { createDatabase } from "./db.js";
import { runMigrations } from "./migrate.js";
import { LocalPhotoStorage } from "./photos/storage.js";

const config = loadConfig();
const db = createDatabase(config.databaseUrl);
await runMigrations(db);

const app = await buildApp({
  config,
  db,
  photoStorage: new LocalPhotoStorage(config.photoDir, config.photoPublicBaseUrl),
});

const cleanupTimer = setInterval(() => {
  deleteExpiredSessions(db).catch((error) => app.log.error({ err: error }, "session cleanup failed"));
}, 15 * 60 * 1000);
cleanupTimer.unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
}

await app.listen({ host: config.host, port: config.port });
