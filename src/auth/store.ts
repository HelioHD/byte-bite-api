import { randomBytes } from "node:crypto";
import type { WebAuthnCredential } from "@simplewebauthn/server";
import type pg from "pg";
import type { Database } from "../db.js";

type Queryable = Database | pg.PoolClient;
type ChallengePurpose = "registration" | "authentication";

const challengeTtlSeconds = 300;

export type StoredCredential = WebAuthnCredential & { webauthnUserId: string };

export async function hasAnyCredential(db: Queryable): Promise<boolean> {
  const { rowCount } = await db.query("select 1 from webauthn_credentials limit 1");
  return (rowCount ?? 0) > 0;
}

export async function insertCredential(
  db: Queryable,
  credential: StoredCredential & { deviceType: string; backedUp: boolean },
): Promise<void> {
  await db.query(
    `insert into webauthn_credentials (id, webauthn_user_id, public_key, counter, transports, device_type, backed_up)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      credential.id,
      credential.webauthnUserId,
      Buffer.from(credential.publicKey),
      credential.counter,
      credential.transports ?? [],
      credential.deviceType,
      credential.backedUp,
    ],
  );
}

export async function findCredential(db: Queryable, id: string): Promise<StoredCredential | undefined> {
  const { rows } = await db.query<{
    id: string;
    webauthn_user_id: string;
    public_key: Buffer;
    counter: string;
    transports: string[];
  }>("select id, webauthn_user_id, public_key, counter, transports from webauthn_credentials where id = $1", [id]);
  const row = rows[0];
  if (!row) return undefined;
  return {
    id: row.id,
    webauthnUserId: row.webauthn_user_id,
    publicKey: new Uint8Array(row.public_key),
    counter: Number(row.counter),
    transports: row.transports,
  };
}

export async function updateCredentialUsage(db: Queryable, id: string, counter: number): Promise<void> {
  await db.query("update webauthn_credentials set counter = $2, last_used_at = now() where id = $1", [id, counter]);
}

export async function saveChallenge(
  db: Queryable,
  purpose: ChallengePurpose,
  challenge: string,
  webauthnUserId?: string,
): Promise<string> {
  const id = randomBytes(24).toString("base64url");
  await db.query("delete from webauthn_challenges where expires_at <= now()");
  await db.query(
    `insert into webauthn_challenges (id, challenge, purpose, webauthn_user_id, expires_at)
     values ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
    [id, challenge, purpose, webauthnUserId ?? null, challengeTtlSeconds],
  );
  return id;
}

export async function consumeChallenge(
  db: Queryable,
  id: string | undefined,
  purpose: ChallengePurpose,
): Promise<{ challenge: string; webauthnUserId: string | null } | undefined> {
  if (!id || id.length > 64) return undefined;
  const { rows } = await db.query<{ challenge: string; webauthn_user_id: string | null }>(
    `delete from webauthn_challenges where id = $1 and purpose = $2 and expires_at > now()
     returning challenge, webauthn_user_id`,
    [id, purpose],
  );
  const row = rows[0];
  return row ? { challenge: row.challenge, webauthnUserId: row.webauthn_user_id } : undefined;
}

export { challengeTtlSeconds };
