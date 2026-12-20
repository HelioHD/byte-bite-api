# byte-bite-api

[Leia em português](README-pt-BR.md)

Admin API for [Byte Bite](https://github.com/HelioHD/byte-bite), my restaurant-review site. I use it to
write reviews from my phone instead of hand-editing a data file. Reviews live in Postgres. The public site
never calls this API: it reads a static `reviews.json` that this API generates with `POST /export`. If the
API is down, the site stays up.

Status: phase 2 of the roadmap (API + local Postgres). Deploying to Oracle Cloud with Terraform, committing
`reviews.json` to the site repo and the mobile admin UI are later phases.

```
admin (passkey) ──HTTPS──> byte-bite-api (Fastify) ──> Postgres
                                  │
                                  └── POST /export ──> reviews.json ──> byte-bite site (static build)
```

## Running locally

Requirements: Node 22.9+ and either Docker (for Postgres) or any Postgres 15+ you can reach.

```bash
npm install
cp .env.example .env          # set POSTGRES_PASSWORD, DATABASE_URL and ADMIN_SETUP_TOKEN
docker compose up -d postgres # Postgres on 127.0.0.1:5432 only
npm run migrate               # apply SQL migrations
npm run seed                  # import ../byte-bite/src/data/reviews.json (refuses to run twice)
npm run dev                   # API on http://127.0.0.1:3000
```

Full stack in containers (API + Postgres):

```bash
docker compose up -d --build
docker compose exec api node dist/cli/seed.js
```

The compose file mounts `../byte-bite/src/data` (override with `BYTE_BITE_DATA_DIR`) at `/app/export`, so
the seed reads the site's `reviews.json` and `POST /export` writes it back in place. Use a URL-safe
`POSTGRES_PASSWORD`, because it is interpolated into `DATABASE_URL`.

### Tests

```bash
npm test          # vitest
npm run typecheck
```

Tests run against a real Postgres engine. Without configuration they start
[PGlite](https://pglite.dev) (Postgres compiled to WebAssembly) in-process and expose it over the Postgres
wire protocol, so the same `pg` driver and SQL are exercised with no Docker. To run them against a real
server, set `TEST_DATABASE_URL` to a superuser URL (each test file creates and drops its own database):

```bash
TEST_DATABASE_URL=postgres://bytebite:secret@127.0.0.1:5432/postgres npm test
```

The passkey ceremony is tested end to end with a software authenticator (`test/support/softAuthenticator.ts`)
that builds real P-256 credentials, `none` attestations and signed assertions. Logging in from a real
browser and device is still a manual check.

## Endpoints

All request bodies are validated with zod. Unknown fields are rejected. Admin routes need the session cookie.

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | public | Liveness plus a database ping |
| POST | `/auth/register/options` | setup token | WebAuthn registration options. Only works while no passkey exists |
| POST | `/auth/register/verify` | setup token | Verifies the attestation and stores the passkey. Registration then closes for good |
| POST | `/auth/login/options` | public | WebAuthn authentication options (discoverable credential, user verification required) |
| POST | `/auth/login/verify` | public | Verifies the assertion and sets the session cookie |
| POST | `/auth/logout` | cookie | Deletes the session server-side and clears the cookie |
| GET | `/auth/session` | public | `{ "authenticated": boolean }` |
| GET | `/reviews` | admin | All entries in site order |
| POST | `/reviews` | admin | Creates an entry. `id` is optional (a slug of the name is used) |
| PUT | `/reviews/:id` | admin | Replaces an entry |
| DELETE | `/reviews/:id` | admin | Deletes an entry |
| POST | `/photos` | admin | `multipart/form-data` with one file. Returns `{ key, url, contentType, bytes }` |
| GET | `/photos/:key` | public | Serves a stored photo (local storage only) |
| POST | `/export` | admin | Regenerates `reviews.json` at `EXPORT_PATH` |

A review has the same shape the site consumes. `status` is `visited` (needs `rating` 0–5 with one decimal,
plus `review`) or `wishlist` (has neither). `googleMapsUrl` and `wazeUrl` are optional on input. When they are
missing, the API builds them from the coordinates. Every URL must be `https://`, or a plain site path for
images.

### Admin bootstrap

1. Generate a token: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` and put it
   in `ADMIN_SETUP_TOKEN`.
2. From the admin UI (served from `WEBAUTHN_ORIGIN`), call `/auth/register/options` with `{ "setupToken": "…" }`,
   pass the result to `navigator.credentials.create()` (for example via `@simplewebauthn/browser`) and send the
   result to `/auth/register/verify` along with the token.
3. Remove `ADMIN_SETUP_TOKEN`. Registration is already closed because a credential exists, and with no token it
   is disabled entirely.

## Security model

**Assets:** the review data, the ability to publish to the public site (through `reviews.json`), and the host's
disk (photo uploads).

**Actors:** one admin. Everyone else is anonymous. There are no user accounts, so there is no signup, password
reset or account enumeration to attack.

**Authentication surface**
- Passkeys only, no passwords. User verification is required (biometrics or device PIN), the origin and RP ID are
  checked, and the signature counter is stored so a cloned authenticator whose counter goes backwards is rejected.
- Registration is a one-time bootstrap. It needs a 32+ character setup token (compared in constant time) and
  works only while the credential table is empty. The final insert runs under an advisory lock, so two racing
  ceremonies cannot both register.
- Challenges are stored server-side, expire after 5 minutes and are deleted when used, so a replayed response fails.
  The browser holds only an opaque challenge id, in an `HttpOnly; Secure; SameSite=Strict` `__Host-` cookie.
- Sessions use a random 256-bit token in an `HttpOnly; Secure; SameSite=Strict` `__Host-` cookie. Only its SHA-256
  hash is stored, so a database leak gives no usable session. The TTL is absolute (60 minutes by default) and
  logout deletes the session server-side.
- Auth routes are limited to 10 requests per minute per IP, everything else to 300. Behind Caddy, set
  `TRUST_PROXY=true` so the client IP is used.
- CSRF: `SameSite=Strict`, plus state-changing requests that carry an `Origin` other than `WEBAUTHN_ORIGIN` get a 403.
  Only JSON and multipart bodies are parsed.

**File upload**
- The type comes from magic bytes only (JPEG, PNG, WebP). The client's filename and `Content-Type` are ignored, so
  SVG, HTML and polyglot-by-extension uploads get a 415.
- The size limit is enforced while streaming (`PHOTO_MAX_BYTES`, 413). One file per request, no extra fields.
- Files get a random UUID name chosen by the server. The serving route only accepts keys that match that exact
  pattern, so no user input ever reaches a filesystem path.
- Photos are served with a fixed `Content-Type`, `nosniff` and a sandboxing CSP.
- Storage sits behind a `PhotoStorage` interface (`save(data, type)`), so phase 3 can swap the local directory for
  OCI Object Storage.

**Data and infrastructure**
- All SQL is parameterised. Constraints in the database mirror the zod rules (status/rating consistency, slug ids,
  coordinate ranges).
- Every URL in a review must be `https:`, which blocks `javascript:` links from reaching the public site.
- Containers: the API runs as the non-root `node` user with a read-only root filesystem, `no-new-privileges` and
  every capability dropped. Postgres is published on `127.0.0.1` only and in production stays on the Docker network.

**Known gaps:** photo EXIF metadata is not stripped yet (phone photos can carry GPS and device data). Rate limiting
is in-memory, which is fine for one instance. There is no second backup passkey, so losing the device means
re-bootstrapping by deleting the credential row by hand.

## Why this architecture

| Choice | Why | Alternatives |
|---|---|---|
| **Fastify** | Small, fast, solid TypeScript types, plugin encapsulation that makes "every route in this plugin needs admin" a single hook, and first-party plugins for cookies, multipart and rate limiting | Express (weaker typing, more glue code), Nest (too much framework for one admin) |
| **pg** | The standard Postgres driver. Plain parameterised SQL keeps the schema visible and easy to review | An ORM, which would add a layer to learn and audit for a single table |
| **zod** | One schema gives both runtime validation and TS types. Strict objects reject unknown fields and discriminated unions express the visited/wishlist rules | JSON Schema plus separately written types |
| **@simplewebauthn/server** | Well-maintained, focused WebAuthn implementation (attestation, assertion, counters) that does not try to own sessions or storage | Writing CBOR/COSE verification by hand, which is too easy to get wrong |
| **@fastify/cookie, @fastify/multipart, @fastify/rate-limit** | Official Fastify plugins. Multipart enforces size and part limits while streaming | Hand-rolled parsing |
| **Own migration runner** (`src/migrate.ts`, ~30 lines) | Plain `.sql` files applied in order in a single transaction under an advisory lock, with no extra dependency. Enough for a one-table app | node-pg-migrate or Knex, which add more than this project needs |
| **Sessions in Postgres** | Logout and expiry take effect on the server, and the DB stores only hashes. No extra service | JWTs (hard to revoke), Redis (another container) |
| **Vitest + PGlite** | Tests run against a real Postgres engine with no Docker, and `TEST_DATABASE_URL` switches them to a real server | pg-mem (an emulator, not Postgres) |
| **tsx** | Runs TypeScript directly in dev and for the CLI scripts | ts-node |
| **Static `reviews.json` for the public site** | The site is a static build and keeps working if the API is down | Having the site call the API at runtime |
| **node:24-alpine, postgres:19-alpine** | Official multi-arch images, so the same Dockerfile builds on x86 and on Ampere A1 (arm64) | |

Cost: everything here is free and open source. The deployment targets (Oracle Always Free, DuckDNS,
Let's Encrypt, GHCR, Vercel) are free tiers.
