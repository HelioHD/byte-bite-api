import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { withTransaction, type Database } from "../db.js";
import { createSession, deleteSession, isValidSession, sessionCookieName } from "./sessions.js";
import {
  challengeTtlSeconds,
  consumeChallenge,
  findCredential,
  hasAnyCredential,
  insertCredential,
  saveChallenge,
  updateCredentialUsage,
} from "./store.js";

export const challengeCookieName = "__Host-bb_challenge";

const registrationLockId = 7_242_002;
const authRateLimit = { rateLimit: { max: 10, timeWindow: "1 minute" } };

const base64url = z.string().min(1).max(4096).regex(/^[A-Za-z0-9_-]+$/);

const setupTokenBody = z.strictObject({ setupToken: z.string().min(1).max(256) });

const registrationVerifyBody = z.strictObject({
  setupToken: z.string().min(1).max(256),
  response: z.looseObject({
    id: base64url,
    rawId: base64url,
    type: z.literal("public-key"),
    response: z.looseObject({
      clientDataJSON: base64url,
      attestationObject: base64url.max(16384),
      transports: z.array(z.string().max(32)).max(10).optional(),
    }),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  }),
});

const authenticationVerifyBody = z.strictObject({
  response: z.looseObject({
    id: base64url,
    rawId: base64url,
    type: z.literal("public-key"),
    response: z.looseObject({
      clientDataJSON: base64url,
      authenticatorData: base64url,
      signature: base64url,
      userHandle: base64url.optional(),
    }),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  }),
});

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function isSetupTokenValid(expected: string | undefined, provided: string): boolean {
  if (!expected) return false;
  return timingSafeEqual(sha256(expected), sha256(provided));
}

const cookieBase = { httpOnly: true, secure: true, sameSite: "strict", path: "/" } as const;

function setChallengeCookie(reply: FastifyReply, id: string): void {
  reply.setCookie(challengeCookieName, id, { ...cookieBase, maxAge: challengeTtlSeconds });
}

function clearChallengeCookie(reply: FastifyReply): void {
  reply.clearCookie(challengeCookieName, cookieBase);
}

export async function authRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Database }) {
  const rejectRegistration = (reply: FastifyReply) =>
    reply.code(403).send({ error: "registration_closed" });

  app.post("/auth/register/options", { config: authRateLimit }, async (request, reply) => {
    const { setupToken } = setupTokenBody.parse(request.body);
    if ((await hasAnyCredential(db)) || !isSetupTokenValid(config.adminSetupToken, setupToken)) {
      return rejectRegistration(reply);
    }

    const webauthnUserId = randomBytes(32);
    const options = await generateRegistrationOptions({
      rpName: config.webauthnRpName,
      rpID: config.webauthnRpId,
      userName: "admin",
      userDisplayName: "Byte Bite admin",
      userID: webauthnUserId,
      attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      timeout: challengeTtlSeconds * 1000,
    });
    setChallengeCookie(reply, await saveChallenge(db, "registration", options.challenge, options.user.id));
    return options;
  });

  app.post("/auth/register/verify", { config: authRateLimit }, async (request, reply) => {
    const body = registrationVerifyBody.parse(request.body);
    const stored = await consumeChallenge(db, request.cookies[challengeCookieName], "registration");
    clearChallengeCookie(reply);
    if (!isSetupTokenValid(config.adminSetupToken, body.setupToken)) return rejectRegistration(reply);
    if (!stored?.webauthnUserId) return reply.code(400).send({ error: "challenge_expired" });

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response as RegistrationResponseJSON,
        expectedChallenge: stored.challenge,
        expectedOrigin: config.webauthnOrigin,
        expectedRPID: config.webauthnRpId,
        requireUserVerification: true,
      });
    } catch (error) {
      request.log.warn({ err: error }, "registration verification failed");
      return reply.code(400).send({ error: "verification_failed" });
    }
    if (!verification.verified) return reply.code(400).send({ error: "verification_failed" });

    const info = verification.registrationInfo;
    const registered = await withTransaction(db, async (client) => {
      await client.query("select pg_advisory_xact_lock($1)", [registrationLockId]);
      if (await hasAnyCredential(client)) return false;
      await insertCredential(client, {
        ...info.credential,
        webauthnUserId: stored.webauthnUserId!,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
      });
      return true;
    });
    if (!registered) return rejectRegistration(reply);
    return reply.code(201).send({ registered: true });
  });

  app.post("/auth/login/options", { config: authRateLimit }, async (_request, reply) => {
    const options = await generateAuthenticationOptions({
      rpID: config.webauthnRpId,
      userVerification: "required",
      timeout: challengeTtlSeconds * 1000,
    });
    setChallengeCookie(reply, await saveChallenge(db, "authentication", options.challenge));
    return options;
  });

  app.post("/auth/login/verify", { config: authRateLimit }, async (request, reply) => {
    const { response } = authenticationVerifyBody.parse(request.body);
    const stored = await consumeChallenge(db, request.cookies[challengeCookieName], "authentication");
    clearChallengeCookie(reply);
    if (!stored) return reply.code(400).send({ error: "challenge_expired" });

    const credential = await findCredential(db, response.id);
    const userHandle = response.response.userHandle;
    if (!credential || (userHandle !== undefined && userHandle !== credential.webauthnUserId)) {
      return reply.code(401).send({ error: "authentication_failed" });
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: response as AuthenticationResponseJSON,
        expectedChallenge: stored.challenge,
        expectedOrigin: config.webauthnOrigin,
        expectedRPID: config.webauthnRpId,
        credential,
        requireUserVerification: true,
      });
    } catch (error) {
      request.log.warn({ err: error }, "authentication verification failed");
      return reply.code(401).send({ error: "authentication_failed" });
    }
    if (!verification.verified) return reply.code(401).send({ error: "authentication_failed" });

    await updateCredentialUsage(db, credential.id, verification.authenticationInfo.newCounter);
    const session = await createSession(db, config.sessionTtlMinutes);
    reply.setCookie(sessionCookieName, session.token, { ...cookieBase, expires: session.expiresAt });
    return { authenticated: true, expiresAt: session.expiresAt.toISOString() };
  });

  app.post("/auth/logout", async (request, reply) => {
    await deleteSession(db, request.cookies[sessionCookieName]);
    reply.clearCookie(sessionCookieName, cookieBase);
    return reply.code(204).send();
  });

  app.get("/auth/session", async (request) => ({
    authenticated: await isValidSession(db, request.cookies[sessionCookieName]),
  }));
}
