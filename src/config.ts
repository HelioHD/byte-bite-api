import { z } from "zod";

const configSchema = z.object({
  databaseUrl: z.string().min(1),
  host: z.string().default("127.0.0.1"),
  port: z.coerce.number().int().min(0).max(65535).default(3000),
  trustProxy: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  webauthnRpId: z.string().min(1),
  webauthnRpName: z.string().min(1).default("Byte Bite Admin"),
  webauthnOrigin: z.url(),
  adminSetupToken: z
    .string()
    .min(32, "ADMIN_SETUP_TOKEN must be at least 32 characters")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  sessionTtlMinutes: z.coerce.number().int().min(5).max(24 * 60).default(60),
  photoDir: z.string().min(1).default("./data/photos"),
  photoPublicBaseUrl: z.string().min(1).default("/photos"),
  photoMaxBytes: z.coerce.number().int().min(1024).default(5 * 1024 * 1024),
  exportPath: z.string().min(1).default("../byte-bite/src/data/reviews.json"),
  seedPath: z.string().min(1).default("../byte-bite/src/data/reviews.json"),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return configSchema.parse({
    databaseUrl: env.DATABASE_URL,
    host: env.HOST,
    port: env.PORT,
    trustProxy: env.TRUST_PROXY,
    webauthnRpId: env.WEBAUTHN_RP_ID,
    webauthnRpName: env.WEBAUTHN_RP_NAME,
    webauthnOrigin: env.WEBAUTHN_ORIGIN,
    adminSetupToken: env.ADMIN_SETUP_TOKEN,
    sessionTtlMinutes: env.SESSION_TTL_MINUTES,
    photoDir: env.PHOTO_DIR,
    photoPublicBaseUrl: env.PHOTO_PUBLIC_BASE_URL,
    photoMaxBytes: env.PHOTO_MAX_BYTES,
    exportPath: env.EXPORT_PATH,
    seedPath: env.SEED_PATH,
  });
}
