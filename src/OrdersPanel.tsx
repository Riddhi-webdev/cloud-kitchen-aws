import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

const EXCHANGE_RATE = 83;
const formatPrice = (usd: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(usd * EXCHANGE_RATE);

const FLOW = ['PLACED', 'CONFIRMED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const LABEL: Record<string, string> = {
  PLACED: 'Placed', CONFIRMED: 'Confirmed', PREPARING: 'Preparing',
  READY: 'Ready for Dispatch', OUT_FOR_DELIVERY: 'Out for Delivery', DELIVERED: 'Delivered',
};
const NEXT_ACTION: Record<string, string> = {
  PLACED: 'Confirm order', CONFIRMED: 'Start preparing', PREPARING: 'Mark ready for dispatch',
  READY: 'Pick up & start delivery', OUT_FOR_DELIVERY: 'Mark as delivered',
};

type Mode = 'customer' | 'restaurant' | 'delivery' | 'admin';

const canAdvance = (mode: Mode, status: string) => {
  if (mode === 'restaurant') return ['PLACED', 'CONFIRMED', 'PREPARING'].includes(status);
  if (mode === 'delivery') return ['READY', 'OUT_FOR_DELIVERY'].includes(status);
  if (mode === 'admin') return status !== 'DELIVERED';
  return false;
};

const badge = (status: string) =>
  status === 'DELIVERED' ? 'bg-green-50 text-green-600'
  : status === 'OUT_FOR_DELIVERY' ? 'bg-blue-50 text-blue-600'
  : 'bg-orange-50 text-orange-600';

function Tracker({ status }: { status: string }) {
  const current = FLOW.indexOf(status);
  return (
    <div className="flex items-center mt-4">
      {FLOW.map((s, i) => (
        <div key={s} className="flex items-center flex-1 last:flex-none">
          <div className="flex flex-col items-center">
            <div className={i <= current ? 'w-3 h-3 rounded-full bg-orange-500' : 'w-3 h-3 rounded-full bg-gray-200'} />
            <span className={(i <= current ? 'text-orange-600 ' : 'text-gray-300 ') + 'hidden sm:block text-[9px] font-bold mt-1 text-center w-14'}>
              {LABEL[s]}
            </span>
          </div>
          {i < FLOW.length - 1 && <div className={(i < current ? 'bg-orange-500 ' : 'bg-gray-200 ') + 'h-0.5 flex-1 mx-1'} />}
        </div>
      ))}
    </div>
  );
}

export function OrdersPanel({ mode }: { mode: Mode }) {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setOrders(await api(mode === 'customer' ? '/api/orders/my' : '/api/orders'));
      setError('');
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }, [mode]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000); // live status: refresh every 10 seconds
    return () => clearInterval(t);
  }, [load]);

  const advance = async (id: number) => {
    setBusyId(id);
    try { await api(`/api/orders/${id}/status`, { method: 'PATCH' }); await load(); }
    catch (e: any) { alert(e.message); }
    finally { setBusyId(null); }
  };

  const active = orders.filter(o => o.status !== 'DELIVERED').length;
  const delivered = orders.filter(o => o.status === 'DELIVERED').length;
  const money = orders.filter(o => o.paymentStatus === 'PAID').reduce((s, o) => s + o.total, 0);
  const title = mode === 'customer' ? 'My Orders' : mode === 'restaurant' ? 'Live Orders' : mode === 'delivery' ? 'Delivery Tasks' : 'All Orders';

  return (
    <div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        {[
          ['Active Orders', String(active)],
          ['Delivered', String(delivered)],
          [mode === 'customer' ? 'Total Paid' : 'Paid Revenue', formatPrice(money)],
        ].map(([label, value]) => (
          <div key={label} className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm">
            <p className="text-xs text-gray-400 font-bold uppercase tracking-wider mb-2">{label}</p>
            <h3 className="text-2xl font-bold text-gray-900">{value}</h3>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-gray-50 flex items-center justify-between">
          <h3 className="font-bold text-gray-900">{title}</h3>
          <span className="text-xs text-gray-400">Auto-refreshes every 10s</span>
        </div>
        {loading ? (
          <p className="p-8 text-gray-400 text-sm">Loading orders…</p>
        ) : error ? (
          <p className="p-8 text-red-500 text-sm">{error}</p>
        ) : orders.length === 0 ? (
          <p className="p-8 text-gray-400 text-sm">No orders yet.</p>
        ) : (
          <div className="divide-y divide-gray-50">
            {orders.map(o => (
              <div key={o.orderId} className="p-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-bold text-gray-900">Order #{o.orderId} · {o.restaurantName}</p>
                    {mode !== 'customer' && <p className="text-xs text-gray-500">Customer: {o.customerName}</p>}
                    <p className="text-xs text-gray-500 mt-1">{o.items.map((i: any) => `${i.quantity}× ${i.name}`).join(', ')}</p>
                    <p className="text-xs text-gray-400 mt-1">Deliver to: {o.address}</p>
                    <p className="text-xs text-gray-400">{new Date(o.createdAt).toLocaleString('en-IN')}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className={`px-3 py-1 text-[10px] font-bold rounded-full uppercase tracking-wider ${badge(o.status)}`}>{LABEL[o.status]}</span>
                    <p className="font-bold text-gray-900 mt-2">{formatPrice(o.total)}</p>
                    <p className="text-[10px] uppercase font-bold text-gray-400">
                      {o.paymentMethod} · <span className={o.paymentStatus === 'PAID' ? 'text-green-600' : 'text-orange-500'}>{o.paymentStatus}</span>
                    </p>
                  </div>
                </div>
                <Tracker status={o.status} />
                {canAdvance(mode, o.status) && (
                  <button
                    onClick={() => advance(o.orderId)}
                    disabled={busyId === o.orderId}
                    className="mt-5 px-5 py-2 bg-orange-500 text-white text-xs font-bold rounded-xl hover:bg-orange-600 transition-all disabled:opacity-50"
                  >
                    {busyId === o.orderId ? 'Updating…' : NEXT_ACTION[o.status]}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function AdminStats() {
  const [s, setS] = useState<any>(null);
  useEffect(() => {
    const load = () => api('/api/stats').then(setS).catch(() => {});
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);
  const cards = [
    ['Total Revenue (paid)', s ? formatPrice(s.totalRevenue) : '…'],
    ['Registered Users', s ? String(s.users) : '…'],
    ['Restaurants', s ? String(s.restaurants) : '…'],
    ['Orders Today', s ? String(s.ordersToday) : '…'],
  ];
  return (
    <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
      {cards.map(([label, value]) => (
        <div key={label} className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm">
          <p className="text-xs text-gray-400 font-bold uppercase tracking-wider mb-2">{label}</p>
          <h3 className="text-2xl font-bold text-gray-900">{value}</h3>
        </div>
      ))}
    </div>
  );
}
