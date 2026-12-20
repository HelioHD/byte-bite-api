import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import { requireAdmin } from "./auth/guard.js";
import { authRoutes } from "./auth/routes.js";
import type { Config } from "./config.js";
import type { Database } from "./db.js";
import { photoRoutes } from "./photos/routes.js";
import type { PhotoStorage } from "./photos/storage.js";
import { reviewRoutes } from "./reviews/routes.js";

export type AppDependencies = {
  config: Config;
  db: Database;
  photoStorage: PhotoStorage;
  logger?: FastifyServerOptions["logger"];
};

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

export async function buildApp({ config, db, photoStorage, logger = true }: AppDependencies) {
  const app = Fastify({
    logger,
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: "validation_failed",
        issues: error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
      });
    }
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, "unhandled error");
      return reply.code(500).send({ error: "internal_error" });
    }
    return reply.code(statusCode).send({ error: (error as { code?: string }).code ?? "request_error" });
  });

  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (!safeMethods.has(request.method) && origin !== undefined && origin !== config.webauthnOrigin) {
      return reply.code(403).send({ error: "origin_not_allowed" });
    }
  });

  app.addHook("onSend", async (_request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
  });

  app.removeContentTypeParser("text/plain");

  await app.register(rateLimit, { max: 300, timeWindow: "1 minute" });
  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: config.photoMaxBytes, files: 1, fields: 0, parts: 1, headerPairs: 50 },
  });

  const adminGuard = requireAdmin(db);

  app.get("/health", async () => {
    await db.query("select 1");
    return { ok: true };
  });

  await app.register(authRoutes, { config, db });
  await app.register(reviewRoutes, { config, db, requireAdmin: adminGuard });
  await app.register(photoRoutes, { storage: photoStorage, requireAdmin: adminGuard });

  return app;
}
