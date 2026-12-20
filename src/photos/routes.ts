import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import { z } from "zod";
import { contentTypeByExtension, detectImageType } from "./imageType.js";
import { LocalPhotoStorage, photoKeyPattern, type PhotoStorage } from "./storage.js";

const photoParams = z.strictObject({ key: z.string().regex(photoKeyPattern) });

export async function photoRoutes(
  app: FastifyInstance,
  { storage, requireAdmin }: { storage: PhotoStorage; requireAdmin: preHandlerHookHandler },
) {
  app.post("/photos", { preHandler: requireAdmin }, async (request, reply) => {
    if (!request.isMultipart()) return reply.code(415).send({ error: "multipart_required" });
    const file = await request.file();
    if (!file) return reply.code(400).send({ error: "photo_missing" });

    const data = await file.toBuffer();
    const type = detectImageType(data);
    if (!type) return reply.code(415).send({ error: "unsupported_image_type" });

    const stored = await storage.save(data, type);
    return reply.code(201).send({ ...stored, contentType: type.contentType, bytes: data.length });
  });

  if (storage instanceof LocalPhotoStorage) {
    app.get("/photos/:key", async (request, reply) => {
      const parsed = photoParams.safeParse(request.params);
      const data = parsed.success ? await storage.read(parsed.data.key) : undefined;
      if (!parsed.success || !data) return reply.code(404).send({ error: "not_found" });
      const extension = parsed.data.key.split(".").pop() as keyof typeof contentTypeByExtension;
      return reply
        .header("content-type", contentTypeByExtension[extension])
        .header("cache-control", "public, max-age=31536000, immutable")
        .header("content-security-policy", "default-src 'none'; sandbox")
        .send(data);
    });
  }
}
