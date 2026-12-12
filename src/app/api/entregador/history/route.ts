import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';

export const dynamic = 'force-dynamic';

// Histórico do entregador: quantas entregas ele fez no dia, quanto somou em
// corridas (taxa de entrega) e a lista do que já entregou. Usa a hora em que o
// entregador marcou "entreguei" (Setting entregue:<id>) e, para pedidos já
// concluídos sem essa marca, a hora em que foram concluídos.

const TZ = 'America/Sao_Paulo';
const ymd = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const startOfDay = (dateYmd: string) => new Date(`${dateYmd}T00:00:00-03:00`);
const zero = () => ({ entregas: 0, corridas: 0, pedidos: 0, minutos: 0 });

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const driverId = String(searchParams.get('driverId') || '');
  const hojeYmd = ymd(new Date());
  if (!driverId) {
    return NextResponse.json({ hoje: zero(), dias: [], ultimas: [], driver: null });
  }

  const desdeYmd = ymd(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000));
  const desde = startOfDay(desdeYmd);

  const [driver, orders] = await Promise.all([
    prisma.driver.findUnique({ where: { id: driverId }, select: { id: true, name: true } }).catch(() => null),
    prisma.order.findMany({
      where: {
        driverId,
        type: 'entrega',
        status: { not: 'cancelado' },
        // pedidos dos últimos 7 dias, concluídos nos últimos 7 dias ou ainda em
        // andamento (um pedido antigo pode ter sido entregue hoje)
        OR: [
          { createdAt: { gte: desde } },
          { endedAt: { gte: desde } },
          { status: { notIn: ['concluido', 'cancelado'] } },
        ],
      },
      select: {
        id: true, number: true, customerName: true, addressText: true, status: true,
        deliveryFee: true, total: true, payment: true, createdAt: true, endedAt: true, updatedAt: true,
      },
      orderBy: { number: 'desc' },
      take: 300,
    }),
  ]);

  const ids = orders.map((o) => o.id);
  const rows = ids.length
    ? await prisma.setting
        .findMany({ where: { key: { in: ids.flatMap((id) => [`entregue:${id}`, `saiu:${id}`]) } } })
        .catch(() => [])
    : [];
  const salvo = new Map(rows.map((r) => [r.key, r.value]));

  type Entrega = {
    orderId: string; number: number; customerName: string; addressText: string;
    entregueEm: string; minutos: number | null; taxa: number; total: number; payment: string;
  };
  const entregas: Entrega[] = [];

  for (const o of orders) {
    const marcado = salvo.get(`entregue:${o.id}`);
    const fim = marcado || (o.status === 'concluido'
      ? (o.endedAt || o.updatedAt).toISOString()
      : null);
    if (!fim) continue;
    const at = new Date(fim);
    if (Number.isNaN(at.getTime()) || at < desde) continue;

    const saiu = salvo.get(`saiu:${o.id}`);
    let minutos: number | null = null;
    if (saiu) {
      const ms = at.getTime() - new Date(saiu).getTime();
      if (Number.isFinite(ms) && ms >= 0) minutos = Math.round(ms / 60000);
    }

    entregas.push({
      orderId: o.id,
      number: o.number,
      customerName: o.customerName,
      addressText: o.addressText || '',
      entregueEm: at.toISOString(),
      minutos,
      taxa: Math.max(0, Number(o.deliveryFee || 0)),
      total: Math.max(0, Number(o.total || 0)),
      payment: o.payment || '',
    });
  }

  // agrupa por dia (fuso da loja)
  const porDia = new Map<string, ReturnType<typeof zero> & { minutosLista: number[] }>();
  for (const e of entregas) {
    const dia = ymd(new Date(e.entregueEm));
    const g = porDia.get(dia) || { ...zero(), minutosLista: [] };
    g.entregas += 1;
    g.corridas += e.taxa;
    g.pedidos += e.total;
    if (e.minutos !== null) g.minutosLista.push(e.minutos);
    porDia.set(dia, g);
  }

  const resumo = (g?: ReturnType<typeof zero> & { minutosLista: number[] }) => ({
    entregas: g?.entregas || 0,
    corridas: Math.round((g?.corridas || 0) * 100) / 100,
    pedidos: Math.round((g?.pedidos || 0) * 100) / 100,
    minutos: g?.minutosLista.length
      ? Math.round(g.minutosLista.reduce((a, b) => a + b, 0) / g.minutosLista.length)
      : 0,
  });

  const dias = [...porDia.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, g]) => ({ date, ...resumo(g) }));

  const ultimas = entregas
    .filter((e) => ymd(new Date(e.entregueEm)) === hojeYmd)
    .sort((a, b) => b.entregueEm.localeCompare(a.entregueEm))
    .map(({ minutos, ...e }) => ({ ...e, minutos }));

  return NextResponse.json({
    hoje: { date: hojeYmd, ...resumo(porDia.get(hojeYmd)) },
    dias,
    ultimas,
    driver,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
