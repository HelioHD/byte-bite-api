import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedReviews } from "../src/reviews/seed.js";
import { createTestContext, testOrigin, type TestContext } from "./support/app.js";
import { validVisited, validWishlist } from "./support/fixtures.js";

const seedPath = path.resolve(process.env.SEED_PATH ?? "../byte-bite/src/data/reviews.json");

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

function multipartBody(data: Buffer, filename = "photo.jpg", contentType = "image/jpeg") {
  const boundary = "----byteBiteTestBoundary";
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

function withCookie(upload: ReturnType<typeof multipartBody>, cookie: string) {
  return { payload: upload.payload, headers: { ...upload.headers, cookie } };
}

const pngBytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

describe("auth guards", () => {
  const protectedRoutes = [
    ["GET", "/reviews"],
    ["POST", "/reviews"],
    ["PUT", "/reviews/some-id"],
    ["DELETE", "/reviews/some-id"],
    ["POST", "/photos"],
    ["POST", "/export"],
  ] as const;

  it.each(protectedRoutes)("%s %s returns 401 without a session", async (method, url) => {
    const response = await app.inject({ method, url, payload: method === "GET" || method === "DELETE" ? undefined : {} });
    expect(response.statusCode).toBe(401);
  });

  it.each(protectedRoutes)("%s %s returns 401 with a forged session cookie", async (method, url) => {
    const response = await app.inject({
      method,
      url,
      cookies: { "__Host-bb_session": "forged-token-value" },
      payload: method === "GET" || method === "DELETE" ? undefined : {},
    });
    expect(response.statusCode).toBe(401);
  });

  it("rejects an expired session", async () => {
    const cookie = await context.adminCookie();
    await context.db.query("update sessions set expires_at = now() - interval '1 second'");
    const response = await app.inject({ method: "GET", url: "/reviews", headers: { cookie } });
    expect(response.statusCode).toBe(401);
  });

  it("accepts a valid session", async () => {
    const response = await app.inject({ method: "GET", url: "/reviews", headers: { cookie: await context.adminCookie() } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it("rejects state-changing requests from a foreign origin", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/reviews",
      headers: { cookie: await context.adminCookie(), origin: "https://evil.example.com" },
      payload: validVisited,
    });
    expect(response.statusCode).toBe(403);
  });

  it("does not parse CORS-simple text/plain bodies", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/reviews",
      headers: { cookie: await context.adminCookie(), "content-type": "text/plain" },
      payload: JSON.stringify(validVisited),
    });
    expect(response.statusCode).toBe(415);
  });
});

describe("reviews CRUD", () => {
  it("creates, updates, lists and deletes a review", async () => {
    const cookie = await context.adminCookie();
    const headers = { cookie, origin: testOrigin };

    const created = await app.inject({ method: "POST", url: "/reviews", headers, payload: validVisited });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ id: "cafe-teste", status: "visited", rating: 4.5, mapLogoUrl: validVisited.imageUrl });

    const duplicate = await app.inject({ method: "POST", url: "/reviews", headers, payload: validVisited });
    expect(duplicate.statusCode).toBe(409);

    const wishlist = await app.inject({ method: "POST", url: "/reviews", headers, payload: validWishlist });
    expect(wishlist.statusCode).toBe(201);
    expect(wishlist.json()).toMatchObject({
      id: "lugar-futuro",
      googleMapsUrl: "https://www.google.com/maps/search/?api=1&query=-15.8,-47.9",
      wazeUrl: "https://www.waze.com/ul?ll=-15.8,-47.9&navigate=yes",
    });
    expect(wishlist.json()).not.toHaveProperty("rating");

    const demoted = await app.inject({
      method: "PUT",
      url: "/reviews/cafe-teste",
      headers,
      payload: { ...validWishlist, name: "Café Teste" },
    });
    expect(demoted.statusCode).toBe(200);
    expect(demoted.json()).not.toHaveProperty("review");

    const listed = await app.inject({ method: "GET", url: "/reviews", headers });
    expect(listed.json().map((review: { id: string }) => review.id)).toEqual(["cafe-teste", "lugar-futuro"]);

    expect((await app.inject({ method: "DELETE", url: "/reviews/cafe-teste", headers })).statusCode).toBe(204);
    expect((await app.inject({ method: "DELETE", url: "/reviews/cafe-teste", headers })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url: "/reviews/missing", headers, payload: validWishlist })).statusCode).toBe(404);
  });

  it("returns 400 with issues for invalid input", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/reviews",
      headers: { cookie: await context.adminCookie() },
      payload: { ...validVisited, rating: 9, googleMapsUrl: "javascript:alert(1)" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("validation_failed");
    expect(response.json().issues.map((issue: { path: string }) => issue.path)).toEqual(
      expect.arrayContaining(["rating", "googleMapsUrl"]),
    );
  });

  it("rejects an invalid id in the path", async () => {
    const response = await app.inject({
      method: "DELETE",
      url: "/reviews/..%2F..%2Fetc",
      headers: { cookie: await context.adminCookie() },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe("photo upload", () => {
  it("stores a valid image under a random server-side name and serves it back", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/photos",
      ...withCookie(multipartBody(pngBytes, "../../evil.php", "application/x-php"), await context.adminCookie()),
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.key).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(body.url).toBe(`/photos/${body.key}`);
    expect(body.contentType).toBe("image/png");
    expect(await readdir(context.config.photoDir)).toEqual([body.key]);

    const served = await app.inject({ method: "GET", url: body.url });
    expect(served.statusCode).toBe(200);
    expect(served.headers["content-type"]).toBe("image/png");
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
    expect(served.rawPayload.equals(pngBytes)).toBe(true);
  });

  it("rejects a file whose bytes are not JPEG/PNG/WebP regardless of declared type", async () => {
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    const response = await app.inject({
      method: "POST",
      url: "/photos",
      ...withCookie(multipartBody(html, "photo.jpg", "image/jpeg"), await context.adminCookie()),
    });
    expect(response.statusCode).toBe(415);
  });

  it("rejects files over the size limit without storing anything", async () => {
    const storedBefore = existsSync(context.config.photoDir) ? await readdir(context.config.photoDir) : [];
    const big = Buffer.concat([pngBytes, Buffer.alloc(context.config.photoMaxBytes)]);
    const response = await app.inject({
      method: "POST",
      url: "/photos",
      ...withCookie(multipartBody(big), await context.adminCookie()),
    });
    expect(response.statusCode).toBe(413);
    expect(existsSync(context.config.photoDir) ? await readdir(context.config.photoDir) : []).toEqual(storedBefore);
  });

  it("rejects non-multipart uploads and unknown photo keys", async () => {
    const json = await app.inject({
      method: "POST",
      url: "/photos",
      headers: { cookie: await context.adminCookie() },
      payload: { photo: "x" },
    });
    expect(json.statusCode).toBe(415);
    expect((await app.inject({ method: "GET", url: "/photos/..%2F..%2Fpackage.json" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/photos/00000000-0000-0000-0000-000000000000.png" })).statusCode).toBe(404);
  });
});

describe.skipIf(!existsSync(seedPath))("seed and export", () => {
  it("round-trips the byte-bite reviews.json byte for byte", async () => {
    const original = (await readFile(seedPath, "utf8")).replace(/\r\n/g, "\n");
    const seeded = await seedReviews(context.db, seedPath);
    expect(seeded).toBe(JSON.parse(original).length);

    const response = await app.inject({ method: "POST", url: "/export", headers: { cookie: await context.adminCookie() } });
    expect(response.statusCode).toBe(200);
    expect(response.json().count).toBe(seeded);

    const exported = await readFile(context.config.exportPath, "utf8");
    expect(exported).toBe(original);
  });

  it("refuses to seed a non-empty table", async () => {
    await seedReviews(context.db, seedPath);
    await expect(seedReviews(context.db, seedPath)).rejects.toThrow(/not empty/);
  });
});
