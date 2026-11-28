import { Store } from './db';
import { hashPassword } from './auth';

export const CATEGORIES = [
  { id: 1, name: 'Pizza', icon: '🍕' }, { id: 2, name: 'Burger', icon: '🍔' },
  { id: 3, name: 'Sushi', icon: '🍣' }, { id: 4, name: 'Pasta', icon: '🍝' },
  { id: 5, name: 'Salad', icon: '🥗' }, { id: 6, name: 'Dessert', icon: '🍰' },
  { id: 7, name: 'Tacos', icon: '🌮' }, { id: 8, name: 'Coffee', icon: '☕' },
];

const u = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&q=80&w=800`;
export const RESTAURANTS = [
  { id: 1, name: 'The Pizza Hub', cuisine: 'Italian • Pizza', rating: 4.8, deliveryTime: '20-30 min', image: u('photo-1513104890138-7c749659a591'), isFeatured: true, costForTwo: 6.0 },
  { id: 2, name: 'Burger Kingly', cuisine: 'American • Burgers', rating: 4.5, deliveryTime: '15-25 min', image: u('photo-1571091718767-18b5b1457add'), costForTwo: 4.8 },
  { id: 3, name: 'Sushi Zen', cuisine: 'Japanese • Sushi', rating: 4.9, deliveryTime: '30-45 min', image: u('photo-1579871494447-9811cf80d66c'), isFeatured: true, costForTwo: 12.0 },
  { id: 4, name: 'Taco Fiesta', cuisine: 'Mexican • Tacos', rating: 4.6, deliveryTime: '20-35 min', image: u('photo-1565299585323-38d6b0865b47'), costForTwo: 5.5 },
  { id: 5, name: 'Green Garden', cuisine: 'Healthy • Salads', rating: 4.7, deliveryTime: '15-20 min', image: u('photo-1512621776951-a57141f2eefd'), costForTwo: 7.2 },
  { id: 6, name: 'Pasta Palace', cuisine: 'Italian • Pasta', rating: 4.4, deliveryTime: '25-40 min', image: u('photo-1473093226795-af9932fe5856'), costForTwo: 8.4 },
];

// Prices are in USD (the UI multiplies by 83 to show INR).
const DISHES = [
  { restaurantId: 1, name: 'Margherita Pizza', price: 3.5, category: 'Pizza', description: 'Classic tomato, mozzarella and basil.' },
  { restaurantId: 1, name: 'Farmhouse Pizza', price: 4.5, category: 'Pizza', description: 'Loaded with fresh vegetables.' },
  { restaurantId: 2, name: 'Classic Cheese Burger', price: 2.8, category: 'Burgers', description: 'Juicy patty with melted cheese.' },
  { restaurantId: 3, name: 'Salmon Nigiri Set', price: 7.5, category: 'Sushi', description: 'Eight pieces of fresh salmon nigiri.' },
  { restaurantId: 4, name: 'Chicken Tacos', price: 3.2, category: 'Tacos', description: 'Three soft tacos with grilled chicken.' },
  { restaurantId: 5, name: 'Greek Salad', price: 3.9, category: 'Salad', description: 'Feta, olives, cucumber and tomato.' },
  { restaurantId: 6, name: 'Penne Arrabbiata', price: 4.2, category: 'Pasta', description: 'Spicy tomato sauce with penne.' },
];

// Demo logins (password for all: Demo@123)
export const DEMO_USERS = [
  { userId: 'u-admin', name: 'Admin', email: 'admin@kitchen.com', role: 'admin' },
  { userId: 'u-restaurant', name: 'Pizza Hub Manager', email: 'restaurant@kitchen.com', role: 'restaurant', restaurantId: 1 },
  { userId: 'u-delivery', name: 'Delivery Partner', email: 'delivery@kitchen.com', role: 'delivery' },
  { userId: 'u-customer', name: 'Demo Customer', email: 'customer@kitchen.com', role: 'customer' },
];

export async function seedAll(store: Store, log: (m: string) => void = console.log) {
  for (const r of RESTAURANTS) await store.put('Restaurants', r);
  log(`Seeded ${RESTAURANTS.length} restaurants`);
  let n = 0;
  for (const d of DISHES) {
    await store.put('Dishes', { ...d, dishId: `seed-${d.restaurantId}-${n++}`, available: true,
      image: `https://picsum.photos/seed/${encodeURIComponent(d.name)}/200/200` });
  }
  log(`Seeded ${DISHES.length} dishes`);
  const existing = await store.scan('Users');
  for (const du of DEMO_USERS) {
    if (existing.some(e => e.email === du.email)) continue;
    await store.put('Users', { ...du, passwordHash: hashPassword('Demo@123'), createdAt: new Date().toISOString() });
  }
  log('Seeded demo users (password: Demo@123)');
}
