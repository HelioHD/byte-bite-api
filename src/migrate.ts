import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { withTransaction, type Database } from "./db.js";

const defaultMigrationsDir = fileURLToPath(new URL("../migrations", import.meta.url));
const migrationLockId = 7_242_001;

export async function runMigrations(db: Database, migrationsDir = defaultMigrationsDir): Promise<string[]> {
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();

  return withTransaction(db, async (client) => {
    await client.query("select pg_advisory_xact_lock($1)", [migrationLockId]);
    await client.query(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const { rows } = await client.query<{ name: string }>("select name from schema_migrations");
    const applied = new Set(rows.map((row) => row.name));
    const newlyApplied: string[] = [];

    for (const file of files) {
      if (applied.has(file)) continue;
      await client.query(await readFile(path.join(migrationsDir, file), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      newlyApplied.push(file);
    }
    return newlyApplied;
  });
}
