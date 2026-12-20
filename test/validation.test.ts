import { describe, expect, it } from "vitest";
import { validVisited, validWishlist } from "./support/fixtures.js";
import { reviewCreateSchema, reviewUpdateSchema, slugify } from "../src/reviews/schema.js";

describe("review validation", () => {
  it("accepts a visited review and a wishlist entry", () => {
    expect(reviewUpdateSchema.safeParse(validVisited).success).toBe(true);
    expect(reviewUpdateSchema.safeParse(validWishlist).success).toBe(true);
  });

  it.each([
    ["rating above 5", { ...validVisited, rating: 5.5 }],
    ["negative rating", { ...validVisited, rating: -1 }],
    ["rating with two decimals", { ...validVisited, rating: 4.55 }],
    ["visited without rating", { ...validVisited, rating: undefined }],
    ["visited without review", { ...validVisited, review: undefined }],
    ["empty name", { ...validVisited, name: "   " }],
    ["javascript url", { ...validVisited, googleMapsUrl: "javascript:alert(1)" }],
    ["plain http url", { ...validVisited, wazeUrl: "http://www.waze.com/ul" }],
    ["data url image", { ...validVisited, imageUrl: "data:image/png;base64,AAAA" }],
    ["path traversal image", { ...validVisited, imageUrl: "/images/../../etc/passwd" }],
    ["protocol relative image", { ...validVisited, imageUrl: "//evil.example.com/x.jpg" }],
    ["latitude out of range", { ...validVisited, coordinates: { lat: 91, lng: 0 } }],
    ["unknown field", { ...validVisited, isAdmin: true }],
    ["unknown status", { ...validVisited, status: "maybe" }],
    ["wishlist with rating", { ...validWishlist, rating: 4 }],
    ["wishlist with review", { ...validWishlist, review: "text" }],
  ])("rejects %s", (_name, input) => {
    expect(reviewUpdateSchema.safeParse(input).success).toBe(false);
  });

  it("only accepts slug ids on create", () => {
    expect(reviewCreateSchema.safeParse({ ...validVisited, id: "cafe-teste" }).success).toBe(true);
    expect(reviewCreateSchema.safeParse({ ...validVisited, id: "../cafe" }).success).toBe(false);
    expect(reviewCreateSchema.safeParse({ ...validVisited, id: "Cafe Teste" }).success).toBe(false);
  });

  it("slugifies names with accents and punctuation", () => {
    expect(slugify("ACERVO CAFÉ - Asa Norte")).toBe("acervo-cafe-asa-norte");
    expect(slugify("!!!")).toBe("");
  });
});
