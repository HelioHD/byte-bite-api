import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildApp } from "../../src/app.js";
import { createSession, sessionCookieName } from "../../src/auth/sessions.js";
import { loadConfig, type Config } from "../../src/config.js";
import { createDatabase, type Database } from "../../src/db.js";
import { runMigrations } from "../../src/migrate.js";
import { LocalPhotoStorage } from "../../src/photos/storage.js";
import { startTestDatabase, usesPglite, type TestDatabase } from "./database.js";

export const testOrigin = "http://localhost:5173";
export const testSetupToken = "test-setup-token-0123456789abcdef0123456789";

export type TestContext = {
  database: TestDatabase;
  db: Database;
  workDir: string;
  config: Config;
  buildTestApp: () => ReturnType<typeof buildApp>;
  adminCookie: () => Promise<string>;
  reset: () => Promise<void>;
  stop: () => Promise<void>;
};

export async function createTestContext(): Promise<TestContext> {
  const database = await startTestDatabase();
  const db = createDatabase(database.connectionString, usesPglite ? 1 : 5);
  await runMigrations(db);
  const workDir = await mkdtemp(path.join(tmpdir(), "byte-bite-api-"));
  const config = loadConfig({
    DATABASE_URL: database.connectionString,
    WEBAUTHN_RP_ID: "localhost",
    WEBAUTHN_ORIGIN: testOrigin,
    ADMIN_SETUP_TOKEN: testSetupToken,
    PHOTO_DIR: path.join(workDir, "photos"),
    PHOTO_MAX_BYTES: "4096",
    EXPORT_PATH: path.join(workDir, "export", "reviews.json"),
  });

  return {
    database,
    db,
    workDir,
    config,
    buildTestApp: () =>
      buildApp({
        config,
        db,
        photoStorage: new LocalPhotoStorage(config.photoDir, config.photoPublicBaseUrl),
        logger: false,
      }),
    adminCookie: async () => {
      const { token } = await createSession(db, config.sessionTtlMinutes);
      return `${sessionCookieName}=${token}`;
    },
    reset: async () => {
      await db.query("truncate restaurants, webauthn_credentials, webauthn_challenges, sessions");
      await rm(config.photoDir, { recursive: true, force: true });
    },
    stop: async () => {
      await db.end();
      await database.stop();
      await rm(workDir, { recursive: true, force: true });
    },
  };
}
