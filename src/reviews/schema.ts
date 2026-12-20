import { z } from "zod";

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sitePathPattern = /^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9]+)?$/;

const httpsUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(2048);

const imageUrl = z.union([z.string().max(512).regex(sitePathPattern), httpsUrl]);

const text = (max: number) => z.string().trim().min(1).max(max);

export const reviewIdSchema = z.string().min(1).max(80).regex(slugPattern);

export const reviewParamsSchema = z.strictObject({ id: reviewIdSchema });

const rating = z
  .number()
  .min(0)
  .max(5)
  .refine((value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9, {
    message: "rating must have at most one decimal place",
  });

const baseFields = {
  name: text(200),
  category: text(60),
  neighborhood: text(80),
  description: text(500),
  imageUrl,
  mapLogoUrl: imageUrl.optional(),
  coordinates: z.strictObject({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  googleMapsUrl: httpsUrl.optional(),
  wazeUrl: httpsUrl.optional(),
};

const visitedFields = z.strictObject({
  ...baseFields,
  status: z.literal("visited"),
  rating,
  review: text(5000),
});

const wishlistFields = z.strictObject({
  ...baseFields,
  status: z.literal("wishlist"),
});

export const reviewUpdateSchema = z.discriminatedUnion("status", [visitedFields, wishlistFields]);

export const reviewCreateSchema = z.discriminatedUnion("status", [
  visitedFields.extend({ id: reviewIdSchema.optional() }),
  wishlistFields.extend({ id: reviewIdSchema.optional() }),
]);

export type ReviewInput = z.infer<typeof reviewUpdateSchema>;
export type ReviewCreateInput = z.infer<typeof reviewCreateSchema>;

export type Review = {
  id: string;
  name: string;
  category: string;
  neighborhood: string;
  status: "visited" | "wishlist";
  rating?: number;
  description: string;
  review?: string;
  imageUrl: string;
  mapLogoUrl: string;
  coordinates: { lat: number; lng: number };
  googleMapsUrl: string;
  wazeUrl: string;
};

export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}
