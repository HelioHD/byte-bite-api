import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { Config } from "../config.js";
import type { Database } from "../db.js";
import { exportReviews } from "./export.js";
import { deleteReview, insertReview, listReviews, reviewIdExists, updateReview } from "./repository.js";
import { reviewCreateSchema, reviewParamsSchema, reviewUpdateSchema, slugify } from "./schema.js";

const uniqueViolation = "23505";

export async function reviewRoutes(
  app: FastifyInstance,
  { config, db, requireAdmin }: { config: Config; db: Database; requireAdmin: preHandlerHookHandler },
) {
  app.addHook("preHandler", requireAdmin);

  app.get("/reviews", async () => listReviews(db));

  app.post("/reviews", async (request, reply) => {
    const { id: requestedId, ...input } = reviewCreateSchema.parse(request.body);
    const id = requestedId ?? slugify(input.name);
    if (!id) return reply.code(400).send({ error: "id_required" });
    if (await reviewIdExists(db, id)) return reply.code(409).send({ error: "id_taken", id });
    try {
      return reply.code(201).send(await insertReview(db, id, input));
    } catch (error) {
      if ((error as { code?: string }).code === uniqueViolation) return reply.code(409).send({ error: "id_taken", id });
      throw error;
    }
  });

  app.put("/reviews/:id", async (request, reply) => {
    const { id } = reviewParamsSchema.parse(request.params);
    const updated = await updateReview(db, id, reviewUpdateSchema.parse(request.body));
    return updated ?? reply.code(404).send({ error: "not_found" });
  });

  app.delete("/reviews/:id", async (request, reply) => {
    const { id } = reviewParamsSchema.parse(request.params);
    return (await deleteReview(db, id)) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" });
  });

  app.post("/export", async () => exportReviews(db, config.exportPath));
}
