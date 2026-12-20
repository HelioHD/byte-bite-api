export const validVisited = {
  name: "Café Teste",
  category: "Cafeteria",
  neighborhood: "Asa Norte",
  status: "visited",
  rating: 4.5,
  description: "Um café.",
  review: "Bom café.",
  imageUrl: "/images/restaurants/cafe-teste.jpg",
  coordinates: { lat: -15.73, lng: -47.89 },
  googleMapsUrl: "https://www.google.com/maps/search/?api=1&query=-15.73,-47.89",
  wazeUrl: "https://www.waze.com/ul?ll=-15.73,-47.89&navigate=yes",
} as const;

export const validWishlist = {
  name: "Lugar Futuro",
  category: "Bar",
  neighborhood: "Asa Sul",
  status: "wishlist",
  description: "Quero ir.",
  imageUrl: "https://objectstorage.example.com/photos/abc.webp",
  coordinates: { lat: -15.8, lng: -47.9 },
} as const;
