import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';

export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/db';
import { parseAddress, type AddressZone } from '@/lib/address';
import { coordsFromNote } from '@/lib/utils';
import { geocodeAddress, cachedAddress, nearestOrder, findStoreCoords, getStoreCoords, type Coords } from '@/lib/geo';

// Montador de rota dos entregadores.
// GET: paradas ativas do entregador com coordenada (pino do pedido, cache do
//      endereço ou nenhuma ainda) e a ordem gravada do dia.
// POST: { action: 'geocode', orderId }  -> busca o ponto de uma parada
//       { action: 'order', driverId, date, orderIds } -> grava a ordem do dia
// A ordem fica em Setting (rota:<driverId>:<data>), sem migração de banco.

const DAY = () => {
  // data no fuso da loja (o toISOString jogaria a noite para o dia seguinte)
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};

type Stop = {
  orderId: string;
  number: number;
  customerName: string;
  customerPhone: string;
  addressText: string;
  district: string;
  city: string;
  note: string;
  status: string;
  /** entregador já atribuído ao pedido (null = ainda sem motoboy) */
  driverId: string | null;
  driverName: string | null;
  /** hora em que saiu para entrega (ISO) — usada para mostrar o tempo */
  saiuEm: string | null;
  /** hora em que o entregador marcou como entregue (ISO) — não conclui o pedido */
  entregueEm: string | null;
  coords: Coords | null;
  source: 'pino' | 'cache' | 'nenhum';
  /** coordenada é o endereço/número exato (false = aproximada pela rua/bairro) */
  exact: boolean;
};

async function loadZones(): Promise<AddressZone[]> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: 'deliveryAreas' } });
    const areas = row ? JSON.parse(row.value)?.areas || [] : [];
    return areas
      .filter((a: any) => a?.name)
      .map((a: any) => ({ name: a.name, city: a.city || 'Santana do Livramento' }));
  } catch {
    return [];
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const driverId = String(url.searchParams.get('driverId') || '');
  const date = String(url.searchParams.get('date') || DAY());
  // Rota do dia: pedido de entrega antigo e esquecido em aberto (o operador não
  // concluiu) não pode voltar a aparecer para sempre. 36 h cobre a madrugada e
  // a virada do dia sem trazer pedido de dias atrás.
  const cutoff = new Date(Date.now() - 36 * 60 * 60 * 1000);

  const [orders, zones, origin, saved, restaurant] = await Promise.all([
    prisma.order.findMany({
      where: {
        type: 'entrega',
        status: { notIn: ['concluido', 'cancelado'] },
        createdAt: { gte: cutoff },
        ...(driverId ? { driverId } : {}),
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, number: true, customerName: true, customerPhone: true,
        addressText: true, note: true, driverId: true, status: true, updatedAt: true,
        driver: { select: { name: true } },
      },
    }),
    loadZones(),
    // não busca no mapa ao abrir: a origem é resolvida uma vez pela ação 'store'
    getStoreCoords(),
    prisma.setting.findUnique({ where: { key: `rota:${driverId || 'todos'}:${date}` } }),
    prisma.restaurant.findUnique({ where: { id: 'single' }, select: { name: true, address: true } }).catch(() => null),
  ]);

  const stops: Stop[] = [];
  const semPonto: string[] = [];
  for (const o of orders) {
    const p = parseAddress(o.addressText || '', zones);
    const pin = coordsFromNote(o.note);
    let coords: Coords | null = pin;
    let source: Stop['source'] = pin ? 'pino' : 'nenhum';
    let exact = !!pin;
    if (!coords && (o.addressText || '').trim() && !/RETIRADA|CONSUMO NO LOCAL|BALC(?:Ã|A)O/i.test(o.addressText || '')) {
      // só lê o cache; a busca no Nominatim fica na ação 'geocode'
      try {
        const hit = await cachedAddress(o.addressText || '');
        if (hit) { coords = hit.coords; source = 'cache'; exact = hit.exact; }
      } catch { /* segue sem ponto */ }
    }
    if (!coords) semPonto.push(o.id);
    stops.push({
      orderId: o.id,
      number: o.number,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      addressText: o.addressText || '',
      district: p.district,
      city: p.city,
      note: o.note || '',
      status: o.status,
      driverId: o.driverId || null,
      driverName: o.driver?.name || null,
      saiuEm: o.status === 'entrega' ? o.updatedAt.toISOString() : null,
      entregueEm: null,
      coords,
      source,
      exact,
    });
  }

  // hora real da saída para entrega (o updatedAt do pedido é só aproximação) e
  // da marcação de entregue feita pelo entregador
  const saiuKeys = stops.filter((s) => s.status === 'entrega').map((s) => `saiu:${s.orderId}`);
  const entregueKeys = stops.map((s) => `entregue:${s.orderId}`);
  const rows = await prisma.setting
    .findMany({ where: { key: { in: [...saiuKeys, ...entregueKeys] } } })
    .catch(() => []);
  const savedTimes = new Map(rows.map((r) => [r.key, r.value]));
  for (const s of stops) {
    const e = savedTimes.get(`entregue:${s.orderId}`);
    if (e) s.entregueEm = e;
    if (s.status !== 'entrega') continue;
    const v = savedTimes.get(`saiu:${s.orderId}`);
    if (v) s.saiuEm = v;
  }

  const byId = new Map(stops.map((s) => [s.orderId, s]));
  const savedIds: string[] = (() => {
    try { return Array.isArray(JSON.parse(saved?.value || '[]')) ? JSON.parse(saved?.value || '[]') : []; }
    catch { return []; }
  })();

  let ordered: Stop[];
  if (savedIds.length) {
    const naOrdem = savedIds.map((id) => byId.get(id)).filter(Boolean) as Stop[];
    const restantes = stops.filter((s) => !savedIds.includes(s.orderId));
    ordered = [...naOrdem, ...nearestOrder(restantes, origin)];
  } else {
    ordered = nearestOrder(stops, origin);
  }

  return NextResponse.json({
    date,
    driverId: driverId || '',
    origin,
    originLabel: restaurant?.name || 'Loja',
    originAddress: restaurant?.address || '',
    saved: savedIds.length > 0,
    stops: ordered,
    semPonto,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  const b = await lerCorpo(req).catch(() => ({}));

  if (b.action === 'geocode') {
    const id = String(b.orderId || '');
    if (!id) return NextResponse.json({ error: 'Pedido não informado' }, { status: 400 });
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });
    const pin = coordsFromNote(order.note);
    if (pin) return NextResponse.json({ orderId: id, coords: pin, source: 'pino' });
    const zones = await loadZones();
    const hit = await geocodeAddress(order.addressText || '', zones);
    return NextResponse.json({
      orderId: id,
      coords: hit?.coords || null,
      exact: !!hit?.exact,
      source: hit ? 'cache' : 'nenhum',
    });
  }

  if (b.action === 'store') {
    const coords = await findStoreCoords();
    return NextResponse.json({ coords });
  }

  if (b.action === 'order') {
    const ids = Array.isArray(b.orderIds) ? b.orderIds.map(String).slice(0, 200) : [];
    const driverId = String(b.driverId || '');
    const date = String(b.date || DAY());
    const key = `rota:${driverId || 'todos'}:${date}`;
    const value = JSON.stringify(ids);
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
    return NextResponse.json({ ok: true, driverId, date, orderIds: ids });
  }

  return NextResponse.json({ error: 'Ação desconhecida' }, { status: 400 });
}
