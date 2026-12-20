import { createHash, randomBytes } from "node:crypto";
import type { Database } from "../db.js";

export const sessionCookieName = "__Host-bb_session";

function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export async function createSession(db: Database, ttlMinutes: number): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const { rows } = await db.query<{ expires_at: Date }>(
    "insert into sessions (token_hash, expires_at) values ($1, now() + make_interval(mins => $2)) returning expires_at",
    [hashToken(token), ttlMinutes],
  );
  return { token, expiresAt: rows[0]!.expires_at };
}

export async function isValidSession(db: Database, token: string | undefined): Promise<boolean> {
  if (!token || token.length > 128) return false;
  const { rowCount } = await db.query("select 1 from sessions where token_hash = $1 and expires_at > now()", [
    hashToken(token),
  ]);
  return (rowCount ?? 0) > 0;
}

export async function deleteSession(db: Database, token: string | undefined): Promise<void> {
  if (!token) return;
  await db.query("delete from sessions where token_hash = $1", [hashToken(token)]);
}

export async function deleteExpiredSessions(db: Database): Promise<void> {
  await db.query("delete from sessions where expires_at <= now()");
}
