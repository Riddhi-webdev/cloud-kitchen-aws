import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import crypto from 'crypto';
import { getStore, usingLocalDb } from './server/db';
import { hashPassword, verifyPassword, signToken, verifyToken } from './server/auth';
import { CATEGORIES, seedAll } from './server/seed';

type Role = 'customer' | 'delivery' | 'admin' | 'restaurant';
const STATUS_FLOW = ['PLACED', 'CONFIRMED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
// Which role may move an order OUT OF which status (admin may do all)
const WHO_CAN_ADVANCE: Record<string, Role[]> = {
  PLACED: ['restaurant', 'admin'],
  CONFIRMED: ['restaurant', 'admin'],
  PREPARING: ['restaurant', 'admin'],
  READY: ['delivery', 'admin'],
  OUT_FOR_DELIVERY: ['delivery', 'admin'],
};
const DELIVERY_FEE = 0.6; // same as the frontend checkout
const TAX_RATE = 0.05;

interface AuthedRequest extends Request { user?: any }

const publicUser = (u: any) => ({ id: u.userId, name: u.name, email: u.email, role: u.role, restaurantId: u.restaurantId });
const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req as AuthedRequest, res).catch(next);

function requireAuth(...roles: Role[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization || '';
    const payload = verifyToken(header.startsWith('Bearer ') ? header.slice(7) : '');
    if (!payload) return res.status(401).json({ error: 'Please sign in again.' });
    if (roles.length && !roles.includes(payload.role)) return res.status(403).json({ error: 'You do not have access to this.' });
    req.user = payload;
    next();
  };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const store = await getStore();
  app.use(express.json({ limit: '2mb' }));

  // In local mode, load sample data the first time
  if (usingLocalDb && (await store.scan('Restaurants')).length === 0) {
    await seedAll(store);
  }
  console.log(usingLocalDb ? 'Database: local JSON file (USE_LOCAL_DB=true)' : 'Database: AWS DynamoDB');

  const restaurantsWithDishes = async (onlyAvailable: boolean) => {
    const [restaurants, dishes] = await Promise.all([store.scan('Restaurants'), store.scan('Dishes')]);
    return restaurants.sort((a, b) => a.id - b.id).map(r => ({
      ...r,
      dishes: dishes
        .filter(d => d.restaurantId === r.id && (!onlyAvailable || d.available))
        .map(d => ({ id: d.dishId, name: d.name, price: d.price, description: d.description, image: d.image, category: d.category, available: d.available })),
    }));
  };

  // ---------- Public ----------
  app.get('/api/health', (_req, res) => res.json({ ok: true, db: usingLocalDb ? 'local' : 'dynamodb' }));
  app.get('/api/categories', (_req, res) => res.json(CATEGORIES));
  app.get('/api/restaurants', wrap(async (_req, res) => res.json(await restaurantsWithDishes(true))));
  app.get('/api/search', wrap(async (req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    if (!q) return res.json([]);
    const all = await restaurantsWithDishes(true);
    res.json(all.filter(r => r.name.toLowerCase().includes(q) || r.cuisine.toLowerCase().includes(q)));
  }));

  // ---------- Auth ----------
  app.post('/api/auth/register', wrap(async (req, res) => {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) return res.status(400).json({ error: 'Name, email and password are required.' });
    if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    const users = await store.scan('Users');
    if (users.some(u => u.email.toLowerCase() === String(email).toLowerCase()))
      return res.status(409).json({ error: 'An account with this email already exists.' });
    // Public sign-up is ALWAYS a customer. Admin/restaurant/delivery accounts are created by you.
    const user = { userId: crypto.randomUUID(), name: String(name).trim(), email: String(email).trim(), role: 'customer' as Role,
      passwordHash: hashPassword(password), createdAt: new Date().toISOString() };
    await store.put('Users', user);
    res.status(201).json({ token: signToken({ id: user.userId, role: user.role, name: user.name }), user: publicUser(user) });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const { email, password } = req.body || {};
    const users = await store.scan('Users');
    const user = users.find(u => u.email.toLowerCase() === String(email || '').toLowerCase());
    if (!user || !verifyPassword(String(password || ''), user.passwordHash))
      return res.status(401).json({ error: 'Incorrect email or password.' });
    res.json({ token: signToken({ id: user.userId, role: user.role, name: user.name, restaurantId: user.restaurantId }), user: publicUser(user) });
  }));

  app.get('/api/auth/me', requireAuth(), wrap(async (req, res) => {
    const user = await store.get('Users', req.user.id);
    if (!user) return res.status(401).json({ error: 'Account not found.' });
    res.json(publicUser(user));
  }));

  // ---------- Menu management (restaurant / admin) ----------
  const ownRestaurantId = (req: AuthedRequest) => (req.user.role === 'restaurant' ? req.user.restaurantId : Number(req.body?.restaurantId) || 1);

  app.get('/api/dishes/mine', requireAuth('restaurant', 'admin'), wrap(async (req, res) => {
    const rid = req.user.role === 'restaurant' ? req.user.restaurantId : Number(req.query.restaurantId) || 1;
    const dishes = (await store.scan('Dishes')).filter(d => d.restaurantId === rid);
    res.json(dishes.map(d => ({ id: d.dishId, name: d.name, price: d.price, description: d.description, image: d.image, category: d.category, available: d.available })));
  }));

  app.post('/api/dishes', requireAuth('restaurant', 'admin'), wrap(async (req, res) => {
    const { name, price, description, category, image } = req.body || {};
    const p = Number(price);
    if (!name || !(p > 0)) return res.status(400).json({ error: 'Dish name and a valid price are required.' });
    const dish = { dishId: crypto.randomUUID(), restaurantId: ownRestaurantId(req), name: String(name), price: p,
      description: String(description || ''), category: String(category || 'Main'),
      image: image || `https://picsum.photos/seed/${encodeURIComponent(name)}/200/200`, available: true };
    await store.put('Dishes', dish);
    res.status(201).json({ id: dish.dishId, ...dish });
  }));

  const ownDish = async (req: AuthedRequest, id: string) => {
    const dish = await store.get('Dishes', id);
    if (!dish) return null;
    if (req.user.role === 'restaurant' && dish.restaurantId !== req.user.restaurantId) return null;
    return dish;
  };

  app.patch('/api/dishes/:id/availability', requireAuth('restaurant', 'admin'), wrap(async (req, res) => {
    const dish = await ownDish(req, req.params.id);
    if (!dish) return res.status(404).json({ error: 'Dish not found.' });
    dish.available = !!req.body?.available;
    await store.put('Dishes', dish);
    res.json({ id: dish.dishId, available: dish.available });
  }));

  app.delete('/api/dishes/:id', requireAuth('restaurant', 'admin'), wrap(async (req, res) => {
    const dish = await ownDish(req, req.params.id);
    if (!dish) return res.status(404).json({ error: 'Dish not found.' });
    await store.remove('Dishes', dish.dishId);
    res.json({ deleted: true });
  }));

  // ---------- Orders ----------
  app.post('/api/order', requireAuth('customer', 'admin'), wrap(async (req, res) => {
    const { items, address, restaurantId, paymentMethod } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Your cart is empty.' });
    if (!address || String(address).trim().length < 5) return res.status(400).json({ error: 'Please enter a delivery address.' });
    const clean = items.map((i: any) => ({ name: String(i.name), price: Number(i.price), quantity: Math.floor(Number(i.quantity)) }));
    if (clean.some(i => !i.name || !(i.price >= 0) || !(i.quantity >= 1 && i.quantity <= 50)))
      return res.status(400).json({ error: 'Invalid items in cart.' });
    const restaurant = await store.get('Restaurants', Number(restaurantId));
    if (!restaurant) return res.status(400).json({ error: 'Restaurant not found.' });

    const subtotal = clean.reduce((s, i) => s + i.price * i.quantity, 0);
    const tax = subtotal * TAX_RATE;
    const total = subtotal + DELIVERY_FEE + tax;
    const method = ['card', 'cash', 'paypal'].includes(paymentMethod) ? paymentMethod : 'card';
    const now = new Date().toISOString();

    // Short numeric order id (the UI shows it as #123456); retry on the rare clash
    let orderId = 0;
    for (let tries = 0; tries < 5; tries++) {
      orderId = 100000 + Math.floor(Math.random() * 900000);
      if (!(await store.get('Orders', orderId))) break;
    }

    // Card / PayPal are simulated test payments (instantly PAID). Cash is paid on delivery.
    const paymentStatus = method === 'cash' ? 'PENDING' : 'PAID';
    const payment = { paymentId: crypto.randomUUID(), orderId, userId: req.user.id, amount: total, method, status: paymentStatus, createdAt: now };
    await store.put('Payments', payment);

    const order = {
      orderId, userId: req.user.id, customerName: req.user.name, restaurantId: restaurant.id, restaurantName: restaurant.name,
      items: clean, address: String(address).trim(), subtotal, deliveryFee: DELIVERY_FEE, tax, total,
      paymentMethod: method, paymentStatus, paymentId: payment.paymentId,
      status: 'PLACED', history: [{ status: 'PLACED', at: now }], createdAt: now,
    };
    await store.put('Orders', order);
    res.status(201).json({ message: 'Order placed successfully!', orderId, order });
  }));

  app.get('/api/orders/my', requireAuth('customer', 'admin'), wrap(async (req, res) => {
    const orders = (await store.scan('Orders')).filter(o => o.userId === req.user.id);
    res.json(orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }));

  // Staff view: admin sees all, restaurant sees its own, delivery sees READY / OUT_FOR_DELIVERY / DELIVERED
  app.get('/api/orders', requireAuth('admin', 'restaurant', 'delivery'), wrap(async (req, res) => {
    let orders = await store.scan('Orders');
    if (req.user.role === 'restaurant') orders = orders.filter(o => o.restaurantId === req.user.restaurantId);
    if (req.user.role === 'delivery') orders = orders.filter(o => ['READY', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(o.status));
    res.json(orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }));

  app.get('/api/orders/:id', requireAuth(), wrap(async (req, res) => {
    const order = await store.get('Orders', Number(req.params.id));
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (req.user.role === 'customer' && order.userId !== req.user.id) return res.status(403).json({ error: 'Not your order.' });
    res.json(order);
  }));

  // Move an order one step forward in the workflow
  app.patch('/api/orders/:id/status', requireAuth('admin', 'restaurant', 'delivery'), wrap(async (req, res) => {
    const order = await store.get('Orders', Number(req.params.id));
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (req.user.role === 'restaurant' && order.restaurantId !== req.user.restaurantId)
      return res.status(403).json({ error: 'This order belongs to another restaurant.' });
    const idx = STATUS_FLOW.indexOf(order.status);
    if (idx < 0 || idx === STATUS_FLOW.length - 1) return res.status(400).json({ error: 'Order is already delivered.' });
    if (!WHO_CAN_ADVANCE[order.status].includes(req.user.role))
      return res.status(403).json({ error: `Your role cannot update an order that is ${order.status}.` });
    const next = STATUS_FLOW[idx + 1];
    const now = new Date().toISOString();
    order.status = next;
    order.history = [...(order.history || []), { status: next, at: now }];
    if (next === 'OUT_FOR_DELIVERY') { order.deliveryPartnerId = req.user.id; order.deliveryPartnerName = req.user.name; }
    if (next === 'DELIVERED' && order.paymentMethod === 'cash') {
      order.paymentStatus = 'PAID'; // cash collected on delivery
      const pay = await store.get('Payments', order.paymentId);
      if (pay) await store.put('Payments', { ...pay, status: 'PAID' });
    }
    await store.put('Orders', order);
    res.json(order);
  }));

  // ---------- Admin ----------
  app.get('/api/stats', requireAuth('admin'), wrap(async (_req, res) => {
    const [orders, users, restaurants, payments] = await Promise.all([
      store.scan('Orders'), store.scan('Users'), store.scan('Restaurants'), store.scan('Payments')]);
    const today = new Date().toISOString().slice(0, 10);
    res.json({
      totalRevenue: payments.filter(p => p.status === 'PAID').reduce((s, p) => s + p.amount, 0),
      totalOrders: orders.length,
      ordersToday: orders.filter(o => o.createdAt.startsWith(today)).length,
      activeOrders: orders.filter(o => o.status !== 'DELIVERED').length,
      users: users.length,
      restaurants: restaurants.length,
    });
  }));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  // ---------- Frontend ----------
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite'); // only needed in development
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  app.listen(PORT, '0.0.0.0', () => console.log(`Server running on http://localhost:${PORT}`));
}

startServer();
