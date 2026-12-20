import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { challengeCookieName } from "../src/auth/routes.js";
import { sessionCookieName } from "../src/auth/sessions.js";
import { createTestContext, testOrigin, testSetupToken, type TestContext } from "./support/app.js";
import { SoftAuthenticator } from "./support/softAuthenticator.js";

let context: TestContext;
let app: FastifyInstance;

beforeAll(async () => {
  context = await createTestContext();
});

afterAll(async () => {
  await context.stop();
});

beforeEach(async () => {
  await context.reset();
  app = await context.buildTestApp();
  return () => app.close();
});

function cookieValue(response: LightMyRequestResponse, name: string): string | undefined {
  return response.cookies.find((cookie) => cookie.name === name)?.value || undefined;
}

async function post(url: string, payload?: object, cookies: Record<string, string> = {}) {
  return app.inject({ method: "POST", url, payload, cookies, headers: { origin: testOrigin } });
}

async function register(authenticator: SoftAuthenticator) {
  const options = await post("/auth/register/options", { setupToken: testSetupToken });
  expect(options.statusCode).toBe(200);
  const challengeId = cookieValue(options, challengeCookieName)!;
  return post(
    "/auth/register/verify",
    { setupToken: testSetupToken, response: authenticator.createCredential(options.json()) },
    { [challengeCookieName]: challengeId },
  );
}

async function login(authenticator: SoftAuthenticator, assertionOptions?: { userVerified?: boolean }) {
  const options = await post("/auth/login/options");
  expect(options.statusCode).toBe(200);
  const challengeId = cookieValue(options, challengeCookieName)!;
  const assertion = authenticator.getAssertion(options.json(), assertionOptions);
  const response = await post("/auth/login/verify", { response: assertion }, { [challengeCookieName]: challengeId });
  return { response, assertion, challengeId };
}

describe("passkey registration bootstrap", () => {
  it("issues hardened registration options only with the setup token", async () => {
    expect((await post("/auth/register/options", { setupToken: "wrong-token" })).statusCode).toBe(403);
    expect((await post("/auth/register/options", {})).statusCode).toBe(400);

    const response = await post("/auth/register/options", { setupToken: testSetupToken });
    expect(response.statusCode).toBe(200);
    const options = response.json();
    expect(options.rp).toEqual({ id: "localhost", name: context.config.webauthnRpName });
    expect(options.challenge).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(options.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });
    expect(options.attestation).toBe("none");

    const challengeCookie = response.cookies.find((cookie) => cookie.name === challengeCookieName)!;
    expect(challengeCookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict", path: "/" });
  });

  it("rejects registration when no setup token is configured", async () => {
    await app.close();
    const { buildApp } = await import("../src/app.js");
    const { LocalPhotoStorage } = await import("../src/photos/storage.js");
    app = await buildApp({
      config: { ...context.config, adminSetupToken: undefined },
      db: context.db,
      photoStorage: new LocalPhotoStorage(context.config.photoDir, "/photos"),
      logger: false,
    });
    expect((await post("/auth/register/options", { setupToken: testSetupToken })).statusCode).toBe(403);
  });

  it("registers the first passkey and closes registration afterwards", async () => {
    const response = await register(new SoftAuthenticator(testOrigin));
    expect(response.statusCode).toBe(201);
    const { rows } = await context.db.query("select id, counter, transports from webauthn_credentials");
    expect(rows).toHaveLength(1);
    expect(rows[0].transports).toEqual(["internal"]);

    expect((await post("/auth/register/options", { setupToken: testSetupToken })).statusCode).toBe(403);
  });

  it("does not let a second ceremony that started before the first finished register another key", async () => {
    const first = new SoftAuthenticator(testOrigin);
    const second = new SoftAuthenticator(testOrigin);
    const firstOptions = await post("/auth/register/options", { setupToken: testSetupToken });
    const secondOptions = await post("/auth/register/options", { setupToken: testSetupToken });

    const firstResult = await post(
      "/auth/register/verify",
      { setupToken: testSetupToken, response: first.createCredential(firstOptions.json()) },
      { [challengeCookieName]: cookieValue(firstOptions, challengeCookieName)! },
    );
    const secondResult = await post(
      "/auth/register/verify",
      { setupToken: testSetupToken, response: second.createCredential(secondOptions.json()) },
      { [challengeCookieName]: cookieValue(secondOptions, challengeCookieName)! },
    );
    expect(firstResult.statusCode).toBe(201);
    expect(secondResult.statusCode).toBe(403);
    expect((await context.db.query("select 1 from webauthn_credentials")).rowCount).toBe(1);
  });

  it("rejects a registration response bound to another origin", async () => {
    const response = await register(new SoftAuthenticator("https://evil.example.com"));
    expect(response.statusCode).toBe(400);
    expect((await context.db.query("select 1 from webauthn_credentials")).rowCount).toBe(0);
  });

  it("rejects verify without the challenge cookie", async () => {
    const authenticator = new SoftAuthenticator(testOrigin);
    const options = await post("/auth/register/options", { setupToken: testSetupToken });
    const response = await post("/auth/register/verify", {
      setupToken: testSetupToken,
      response: authenticator.createCredential(options.json()),
    });
    expect(response.statusCode).toBe(400);
  });
});

describe("passkey login", () => {
  it("logs in with the registered passkey and issues a hardened session cookie", async () => {
    const authenticator = new SoftAuthenticator(testOrigin);
    await register(authenticator);

    const { response } = await login(authenticator);
    expect(response.statusCode).toBe(200);
    const sessionCookie = response.cookies.find((cookie) => cookie.name === sessionCookieName)!;
    expect(sessionCookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict", path: "/" });

    const reviews = await app.inject({ method: "GET", url: "/reviews", cookies: { [sessionCookieName]: sessionCookie.value } });
    expect(reviews.statusCode).toBe(200);

    const { rows } = await context.db.query("select counter, last_used_at from webauthn_credentials");
    expect(Number(rows[0].counter)).toBe(1);
    expect(rows[0].last_used_at).not.toBeNull();

    const stored = await context.db.query("select token_hash from sessions");
    expect(stored.rows[0].token_hash.toString("base64url")).not.toBe(sessionCookie.value);
  });

  it("rejects a replayed assertion", async () => {
    const authenticator = new SoftAuthenticator(testOrigin);
    await register(authenticator);
    const { assertion, challengeId } = await login(authenticator);

    const replay = await post("/auth/login/verify", { response: assertion }, { [challengeCookieName]: challengeId });
    expect(replay.statusCode).toBe(400);
  });

  it("rejects an assertion without user verification", async () => {
    const authenticator = new SoftAuthenticator(testOrigin);
    await register(authenticator);
    const { response } = await login(authenticator, { userVerified: false });
    expect(response.statusCode).toBe(401);
  });

  it("rejects an unknown credential", async () => {
    await register(new SoftAuthenticator(testOrigin));
    const stranger = new SoftAuthenticator(testOrigin);
    const { response } = await login(stranger);
    expect(response.statusCode).toBe(401);
  });

  it("rejects a cloned authenticator whose counter went backwards", async () => {
    const authenticator = new SoftAuthenticator(testOrigin);
    await register(authenticator);
    authenticator.counter = 5;
    expect((await login(authenticator)).response.statusCode).toBe(200);
    authenticator.counter = 2;
    expect((await login(authenticator)).response.statusCode).toBe(401);
  });

  it("logs out and invalidates the session server-side", async () => {
    const authenticator = new SoftAuthenticator(testOrigin);
    await register(authenticator);
    const { response } = await login(authenticator);
    const token = cookieValue(response, sessionCookieName)!;

    const logout = await post("/auth/logout", undefined, { [sessionCookieName]: token });
    expect(logout.statusCode).toBe(204);
    const after = await app.inject({ method: "GET", url: "/reviews", cookies: { [sessionCookieName]: token } });
    expect(after.statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/auth/session", cookies: { [sessionCookieName]: token } })).json()).toEqual({
      authenticated: false,
    });
  });
});

describe("rate limiting", () => {
  it("throttles auth routes after 10 requests per minute", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      statuses.push((await post("/auth/login/options")).statusCode);
    }
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});
