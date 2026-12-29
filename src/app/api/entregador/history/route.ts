import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';
import { prisma } from '@/lib/db';
import { parseAddress, type AddressZone } from '@/lib/address';

export const dynamic = 'force-dynamic';

// Histórico do entregador: quantas entregas ele fez no dia, quanto somou em
// corridas (taxa de entrega) e a lista do que já entregou. Usa a hora em que o
// entregador marcou "entreguei" (Setting entregue:<id>) e, para pedidos já
// concluídos sem essa marca, a hora em que foram concluídos.
//
// O dia de trabalho vira às 6h (não à meia-noite): o turno da noite continua
// somando no mesmo dia. Quando o entregador recebe o valor e encerra o turno,
// as entregas daquele acerto ficam guardadas em Setting (turno:<driver>:<dia>)
// e o painel zera: o que vier depois já é o próximo turno.

const TZ = 'America/Sao_Paulo';
const ymd = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

const VIRA_HORA = 6;
const diaOperacional = (d: Date) => ymd(new Date(d.getTime() - VIRA_HORA * 60 * 60 * 1000));
const inicioDiaOperacional = (dateYmd: string) => new Date(`${dateYmd}T0${VIRA_HORA}:00:00-03:00`);
const zero = () => ({ entregas: 0, corridas: 0, minutos: 0 });

type Fechamento = { at: string; entregas: number; corridas: number; ids: string[] };
type Entrega = {
  orderId: string; number: number; customerName: string;
  /** só rua e número (a lista do celular não precisa de bairro/cidade) */
  addressShort: string;
  entregueEm: string; minutos: number | null; taxa: number; payment: string;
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

// "Rua X, 123" — sem complemento, bairro nem cidade. O cliente às vezes digita
// o número colado no nome da rua ("Clementino 165"), então tira a repetição.
function enderecoCurto(text: string, zones: AddressZone[]): string {
  const full = String(text || '').trim();
  if (!full) return '';
  const p = parseAddress(full, zones);
  let rua = p.street;
  if (rua && p.number) {
    const suf = new RegExp(`\\s+${p.number}$`);
    if (suf.test(rua)) rua = rua.replace(suf, '').trim();
  }
  const curto = [rua, p.number].filter(Boolean).join(', ');
  if (curto) return curto;
  // formato fora do padrão: usa o que vem antes do primeiro " - "
  return full.split(' - ')[0].trim();
}

const chaveTurno = (driverId: string, date: string) => `turno:${driverId}:${date}`;

function lerFechamentos(value?: string | null): Fechamento[] {
  try {
    const arr = JSON.parse(String(value || '[]'));
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((f: any) => f && Array.isArray(f.ids) && Number.isFinite(Number(f.corridas)))
      .map((f: any) => ({
        at: String(f.at || ''),
        entregas: Number(f.entregas) || f.ids.length,
        corridas: Math.max(0, Number(f.corridas) || 0),
        ids: f.ids.map(String),
      }));
  } catch {
    return [];
  }
}

// Pedidos dos últimos 30 dias + hora real de entrega. Compartilhado entre a
// leitura da tela e o fechamento do turno para o valor ser sempre recalculado
// no servidor (o navegador não manda valor nenhum).
async function carregarEntregas(driverId: string) {
  const desdeYmd = diaOperacional(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000));
  const desde = inicioDiaOperacional(desdeYmd);

  const [orders, driver, zones] = await Promise.all([
    prisma.order.findMany({
      where: {
        driverId,
        type: 'entrega',
        status: { not: 'cancelado' },
        OR: [
          { createdAt: { gte: desde } },
          { endedAt: { gte: desde } },
          { status: { notIn: ['concluido', 'cancelado'] } },
        ],
      },
      select: {
        id: true, number: true, customerName: true, addressText: true, status: true,
        deliveryFee: true, payment: true, createdAt: true, endedAt: true, updatedAt: true,
      },
      orderBy: { number: 'desc' },
      take: 800,
    }),
    prisma.driver.findUnique({ where: { id: driverId }, select: { id: true, name: true } }).catch(() => null),
    loadZones(),
  ]);

  const ids = orders.map((o) => o.id);
  const rows = ids.length
    ? await prisma.setting
        .findMany({ where: { key: { in: ids.flatMap((id) => [`entregue:${id}`, `saiu:${id}`]) } } })
        .catch(() => [])
    : [];
  const salvo = new Map(rows.map((r) => [r.key, r.value]));

  const entregas: Entrega[] = [];
  const inicio = desde;
  for (const o of orders) {
    const marcado = salvo.get(`entregue:${o.id}`);
    const fim = marcado || (o.status === 'concluido' ? (o.endedAt || o.updatedAt).toISOString() : null);
    if (!fim) continue;
    const at = new Date(fim);
    if (Number.isNaN(at.getTime()) || at < inicio) continue;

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
      addressShort: enderecoCurto(o.addressText || '', zones),
      entregueEm: at.toISOString(),
      minutos,
      taxa: Math.max(0, Number(o.deliveryFee || 0)),
      payment: o.payment || '',
    });
  }

  return { driver, entregas };
}

function resumo(list: Entrega[]) {
  const minutos = list.map((e) => e.minutos).filter((m): m is number => typeof m === 'number');
  return {
    entregas: list.length,
    corridas: Math.round(list.reduce((a, e) => a + e.taxa, 0) * 100) / 100,
    minutos: minutos.length ? Math.round(minutos.reduce((a, b) => a + b, 0) / minutos.length) : 0,
  };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const driverId = String(searchParams.get('driverId') || '');
  const hojeYmd = diaOperacional(new Date());
  if (!driverId) {
    return NextResponse.json({ hoje: zero(), recebido: { entregas: 0, corridas: 0, fechamentos: [] }, dias: [], ultimas: [], driver: null });
  }

  const [{ driver, entregas }, rowTurno] = await Promise.all([
    carregarEntregas(driverId),
    prisma.setting.findUnique({ where: { key: chaveTurno(driverId, hojeYmd) } }).catch(() => null),
  ]);

  const fechamentos = lerFechamentos(rowTurno?.value);
  const fechados = new Set(fechamentos.flatMap((f) => f.ids));

  const doDia = entregas.filter((e) => diaOperacional(new Date(e.entregueEm)) === hojeYmd);
  const abertas = doDia.filter((e) => !fechados.has(e.orderId));

  const porDia = new Map<string, Entrega[]>();
  for (const e of entregas) {
    const dia = diaOperacional(new Date(e.entregueEm));
    const list = porDia.get(dia) || [];
    list.push(e);
    porDia.set(dia, list);
  }

  const dias = [...porDia.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, list]) => ({ date, ...resumo(list) }));

  const ultimas = abertas
    .sort((a, b) => b.entregueEm.localeCompare(a.entregueEm))
    .map((e) => ({ ...e }));

  return NextResponse.json({
    hoje: { date: hojeYmd, ...resumo(abertas) },
    recebido: {
      entregas: fechamentos.reduce((a, f) => a + f.entregas, 0),
      corridas: Math.round(fechamentos.reduce((a, f) => a + f.corridas, 0) * 100) / 100,
      fechamentos: [...fechamentos].sort((a, b) => b.at.localeCompare(a.at)),
    },
    dias,
    ultimas,
    driver,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

// Encerrar o turno: soma o que está em aberto agora e grava o acerto. A partir
// daí essas entregas saem do "turno atual" (o painel zera), mas continuam no
// histórico do dia e no recibo do entregador.
export async function POST(req: Request) {
  const b = await lerCorpo(req).catch(() => ({}));
  const driverId = String(b.driverId || '');
  if (!driverId) return NextResponse.json({ error: 'Entregador não informado' }, { status: 400 });

  const hojeYmd = diaOperacional(new Date());
  const key = chaveTurno(driverId, hojeYmd);
  const [{ entregas }, row] = await Promise.all([
    carregarEntregas(driverId),
    prisma.setting.findUnique({ where: { key } }).catch(() => null),
  ]);

  const fechamentos = lerFechamentos(row?.value);
  const fechados = new Set(fechamentos.flatMap((f) => f.ids));
  const abertas = entregas.filter(
    (e) => diaOperacional(new Date(e.entregueEm)) === hojeYmd && !fechados.has(e.orderId),
  );

  if (!abertas.length) {
    return NextResponse.json({ error: 'Nenhuma entrega para receber neste turno' }, { status: 400 });
  }

  const total = resumo(abertas);
  const fechamento: Fechamento = {
    at: new Date().toISOString(),
    entregas: total.entregas,
    corridas: total.corridas,
    ids: abertas.map((e) => e.orderId),
  };
  const novos = [...fechamentos, fechamento];

  await prisma.setting.upsert({
    where: { key },
    update: { value: JSON.stringify(novos) },
    create: { key, value: JSON.stringify(novos) },
  });

  return NextResponse.json({
    ok: true,
    fechamento,
    hoje: { date: hojeYmd, ...zero() },
    recebido: {
      entregas: novos.reduce((a, f) => a + f.entregas, 0),
      corridas: Math.round(novos.reduce((a, f) => a + f.corridas, 0) * 100) / 100,
      fechamentos: [...novos].sort((a, b) => b.at.localeCompare(a.at)),
    },
  }, { headers: { 'Cache-Control': 'no-store' } });
}
