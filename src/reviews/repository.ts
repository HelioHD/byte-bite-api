import type pg from "pg";
import type { Database } from "../db.js";
import type { Review, ReviewInput } from "./schema.js";

type Queryable = Database | pg.PoolClient;

type RestaurantRow = {
  id: string;
  name: string;
  category: string;
  neighborhood: string;
  status: "visited" | "wishlist";
  rating: string | null;
  description: string;
  review: string | null;
  image_url: string;
  map_logo_url: string | null;
  lat: number;
  lng: number;
  google_maps_url: string;
  waze_url: string;
};

const columns =
  "id, name, category, neighborhood, status, rating, description, review, image_url, map_logo_url, lat, lng, google_maps_url, waze_url";

export function toReview(row: RestaurantRow): Review {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    neighborhood: row.neighborhood,
    status: row.status,
    ...(row.rating === null ? {} : { rating: Number(row.rating) }),
    description: row.description,
    ...(row.review === null ? {} : { review: row.review }),
    imageUrl: row.image_url,
    mapLogoUrl: row.map_logo_url ?? row.image_url,
    coordinates: { lat: row.lat, lng: row.lng },
    googleMapsUrl: row.google_maps_url,
    wazeUrl: row.waze_url,
  };
}

function defaultGoogleMapsUrl({ lat, lng }: ReviewInput["coordinates"]): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

function defaultWazeUrl({ lat, lng }: ReviewInput["coordinates"]): string {
  return `https://www.waze.com/ul?ll=${lat},${lng}&navigate=yes`;
}

function toParams(input: ReviewInput): unknown[] {
  const visited = input.status === "visited";
  return [
    input.name,
    input.category,
    input.neighborhood,
    input.status,
    visited ? input.rating : null,
    input.description,
    visited ? input.review : null,
    input.imageUrl,
    input.mapLogoUrl ?? null,
    input.coordinates.lat,
    input.coordinates.lng,
    input.googleMapsUrl ?? defaultGoogleMapsUrl(input.coordinates),
    input.wazeUrl ?? defaultWazeUrl(input.coordinates),
  ];
}

export async function listReviews(db: Queryable): Promise<Review[]> {
  const { rows } = await db.query<RestaurantRow>(`select ${columns} from restaurants order by position, id`);
  return rows.map(toReview);
}

export async function findReview(db: Queryable, id: string): Promise<Review | undefined> {
  const { rows } = await db.query<RestaurantRow>(`select ${columns} from restaurants where id = $1`, [id]);
  return rows[0] ? toReview(rows[0]) : undefined;
}

export async function reviewIdExists(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query("select 1 from restaurants where id = $1", [id]);
  return (rowCount ?? 0) > 0;
}

export async function insertReview(db: Queryable, id: string, input: ReviewInput, position?: number): Promise<Review> {
  const { rows } = await db.query<RestaurantRow>(
    `insert into restaurants (id, position, name, category, neighborhood, status, rating, description, review,
       image_url, map_logo_url, lat, lng, google_maps_url, waze_url)
     values ($1, coalesce($2, (select coalesce(max(position), -1) + 1 from restaurants)),
       $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     returning ${columns}`,
    [id, position ?? null, ...toParams(input)],
  );
  return toReview(rows[0]!);
}

export async function updateReview(db: Queryable, id: string, input: ReviewInput): Promise<Review | undefined> {
  const { rows } = await db.query<RestaurantRow>(
    `update restaurants set name = $2, category = $3, neighborhood = $4, status = $5, rating = $6, description = $7,
       review = $8, image_url = $9, map_logo_url = $10, lat = $11, lng = $12, google_maps_url = $13, waze_url = $14,
       updated_at = now()
     where id = $1
     returning ${columns}`,
    [id, ...toParams(input)],
  );
  return rows[0] ? toReview(rows[0]) : undefined;
}

export async function deleteReview(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query("delete from restaurants where id = $1", [id]);
  return (rowCount ?? 0) > 0;
}

export async function countReviews(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ count: string }>("select count(*) from restaurants");
  return Number(rows[0]!.count);
}
