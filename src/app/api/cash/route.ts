import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/db';

// "conferido" do fechamento: o operador vai batendo comanda por comanda e marca
// cada pedido. Fica guardado por caixa no Setting (não precisa de tabela nova) e
// sobrevive a recarregar a tela / trocar de aba.
const checksKey = (registerId: string) => `caixa_checks_${registerId}`;
async function readChecks(registerId?: string | null): Promise<Record<string, number>> {
  if (!registerId) return {};
  const row = await prisma.setting.findUnique({ where: { key: checksKey(registerId) } }).catch(() => null);
  if (!row?.value) return {};
  try {
    const o = JSON.parse(row.value);
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}

// Parte em dinheiro de uma movimentação. Vendas divididas usam "pix:20,dinheiro:30".
function cashPart(method: string, amount: number): number {
  const parts = String(method || 'dinheiro').split(',').map((s) => s.trim()).filter(Boolean);
  let cash = 0;
  let detailed = false;
  for (const p of parts) {
    const i = p.lastIndexOf(':');
    if (i > 0) {
      const v = Number(p.slice(i + 1));
      if (Number.isFinite(v)) { detailed = true; if (p.slice(0, i) === 'dinheiro') cash += v; }
    }
  }
  if (detailed) return Math.round(cash * 100) / 100;
  return parts.includes('dinheiro') ? amount : 0;
}

// Esperado total (todas as formas) e esperado em dinheiro (gaveta).
// A gaveta é o que o operador conta no fechamento; taxas e PIX não entram nela.
function expectedOf(initial: number, movements: { kind: string; method: string; amount: number }[]) {
  let total = initial;
  let cash = initial;
  for (const m of movements) {
    const amt = Number(m.amount || 0);
    const cp = cashPart(m.method, amt);
    if (m.kind === 'venda' || m.kind === 'entrada' || m.kind === 'suprimento') { total += amt; cash += cp; }
    else if (m.kind === 'sangria' || m.kind === 'saida' || m.kind === 'troco') { total -= amt; cash -= cp; }
    else if (m.kind === 'taxa') { total -= amt; }
  }
  return { total: Math.round(total * 100) / 100, cash: Math.round(cash * 100) / 100 };
}

export async function GET() {
  const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, include: { movements: true }, orderBy: { openedAt: 'desc' } });
  const last = await prisma.cashRegister.findMany({ include: { movements: true }, orderBy: { openedAt: 'desc' }, take: 10 });
  const turno = await prisma.setting.upsert({ where: { key: 'turno_number' }, update: {}, create: { key: 'turno_number', value: '1' } });
  return NextResponse.json({ open, history: last, turno: Number(turno.value), checks: await readChecks(open?.id) });
}

// fecha todas as mesas em aberto (pedidos -> concluido, vendas -> caixa, mesa -> livre)
async function closeOpenTables(registerId: string, payment: string) {
  const tables = await prisma.tableMap.findMany({ where: { status: { in: ['ocupada', 'fechamento'] } }, orderBy: { number: 'asc' } });
  let closedTables = 0;
  let sales = 0;
  for (const t of tables) {
    const orders = await prisma.order.findMany({ where: { tableId: t.id, status: { notIn: ['concluido', 'cancelado'] } } });
    for (const o of orders) {
      await prisma.order.update({ where: { id: o.id }, data: { status: 'concluido', endedAt: new Date() } });
      const valor = Math.round((Number(o.total) - Number(o.cardFee || 0)) * 100) / 100;
      // 1 venda por pedido: refaz a que ja esta neste caixa, cria so se nunca entrou em caixa nenhum
      const inOpen = await prisma.cashMovement.count({ where: { orderId: o.id, kind: 'venda', registerId } });
      const anywhere = await prisma.cashMovement.count({ where: { orderId: o.id, kind: 'venda' } });
      const pdvJaLancou = o.source === 'pdv' && anywhere > 0; // PDV lanca na criacao — nao duplica
      if (o.source !== 'pdv') {
        // a mesa foi paga agora: a forma escolhida no fechamento substitui a do site
        await prisma.order.update({ where: { id: o.id }, data: { payment } });
        await prisma.payment.deleteMany({ where: { orderId: o.id } });
        await prisma.payment.create({ data: { orderId: o.id, method: payment, amount: valor } });
      }
      if (!pdvJaLancou && (inOpen > 0 || anywhere === 0)) {
        if (inOpen > 0) await prisma.cashMovement.deleteMany({ where: { orderId: o.id, kind: 'venda', registerId } });
        await prisma.cashMovement.create({ data: { registerId, kind: 'venda', method: payment, amount: valor, orderId: o.id, reason: `${t.number} #${o.number}` } });
        sales += valor;
      }
    }
    await prisma.tableMap.update({ where: { id: t.id }, data: { status: 'livre' } });
    closedTables++;
  }
  return { closedTables, sales };
}
export async function POST(req: Request) {
  const b = await req.json();
  if (b.action === 'open') {
    const r = await prisma.cashRegister.create({ data: { operator: b.operator, openedBy: b.operator, initial: Number(b.initial || 0) } });
    await prisma.notification.create({ data: { kind: 'caixa', text: `Caixa aberto por ${b.operator}` } });
    return NextResponse.json(r);
  }
  if (b.action === 'movement') {
    const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (!open) return NextResponse.json({ error: 'Nenhum caixa aberto' }, { status: 400 });
    const m = await prisma.cashMovement.create({ data: { registerId: open.id, kind: b.kind, method: b.method || 'dinheiro', amount: Number(b.amount), reason: b.reason || '', orderId: b.orderId || '' } });
    return NextResponse.json(m);
  }
  if (b.action === 'check') {
    const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (!open) return NextResponse.json({ error: 'Nenhum caixa aberto' }, { status: 400 });
    const keys: string[] = Array.isArray(b.keys) ? b.keys.map((k: any) => String(k)).filter(Boolean) : b.key ? [String(b.key)] : [];
    if (!keys.length) return NextResponse.json({ error: 'informe o pedido' }, { status: 400 });
    const checks = await readChecks(open.id);
    const agora = Date.now();
    for (const k of keys) {
      if (b.checked) checks[k] = agora;
      else delete checks[k];
    }
    const value = JSON.stringify(checks);
    await prisma.setting.upsert({ where: { key: checksKey(open.id) }, update: { value }, create: { key: checksKey(open.id), value } });
    return NextResponse.json({ checks });
  }
  if (b.action === 'close') {
    const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (!open) return NextResponse.json({ error: 'Nenhum caixa aberto' }, { status: 400 });
    const tablePayment = ['dinheiro', 'pix', 'debito', 'credito'].includes(b.tablePayment) ? b.tablePayment : 'dinheiro';
    const closed = await closeOpenTables(open.id, tablePayment);
    const reg = await prisma.cashRegister.findUnique({ where: { id: open.id }, include: { movements: true } });
    const movements = reg?.movements || [];
    const vendas = movements.filter((m) => m.kind === 'venda').reduce((s, m) => s + m.amount, 0);
    const { total: totalExpected, cash: expected } = expectedOf(open.initial, movements);
    const informed = Number(b.informed || 0);
    const r = await prisma.cashRegister.update({ where: { id: open.id }, data: { status: 'fechado', closedAt: new Date(), informed, expected } });
    if (closed.closedTables > 0) {
      await prisma.notification.create({ data: { kind: 'mesas', text: `${closed.closedTables} mesa(s) fechadas automaticamente no fechamento do caixa` } });
    }
    return NextResponse.json({ ...r, expected, totalExpected, informed, diff: informed - expected, vendas, movements, closedTables: closed.closedTables, closedTableSales: closed.sales });
  }
  if (b.action === 'new_turno') {
    const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (open) {
      await closeOpenTables(open.id, 'dinheiro');
      // guarda o esperado do turno (não zera o histórico do caixa)
      const reg = await prisma.cashRegister.findUnique({ where: { id: open.id }, include: { movements: true } });
      const movements = reg?.movements || [];
      const { cash: expected } = expectedOf(open.initial, movements);
      await prisma.cashRegister.update({ where: { id: open.id }, data: { status: 'fechado', closedAt: new Date(), informed: expected, expected } });
    }
    const turno = await prisma.setting.findUnique({ where: { key: 'turno_number' } });
    const nextTurno = (Number(turno?.value || 1)) + 1;
    await prisma.setting.upsert({ where: { key: 'turno_number' }, update: { value: String(nextTurno) }, create: { key: 'turno_number', value: String(nextTurno) } });
    await prisma.notification.create({ data: { kind: 'turno', text: `Novo turno #${nextTurno} iniciado` } });
    return NextResponse.json({ turno: nextTurno });
  }
  return NextResponse.json({ error: 'acao invalida' }, { status: 400 });
}
