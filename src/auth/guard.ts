import type { FastifyReply, FastifyRequest } from "fastify";
import type { Database } from "../db.js";
import { isValidSession, sessionCookieName } from "./sessions.js";

export function requireAdmin(db: Database) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(await isValidSession(db, request.cookies[sessionCookieName]))) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  };
}
