import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/db';
import { moedaDaNota, pesosDoTexto } from '@/lib/moeda-nota';
import { getSession } from '@/lib/auth';
import { lerCorpo } from '@/lib/entrada';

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

// Quem lançou cada movimentação manual (sangria/suprimento/troco), guardado
// em Setting por caixa para não depender de migração no banco do cliente.
const authorsKey = (registerId: string) => `caixa_autores_${registerId}`;
async function readAuthors(registerId?: string | null): Promise<Record<string, string>> {
  if (!registerId) return {};
  const row = await prisma.setting.findUnique({ where: { key: authorsKey(registerId) } }).catch(() => null);
  if (!row?.value) return {};
  try {
    const o = JSON.parse(row.value);
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}
async function addAuthor(registerId: string, movementId: string, name: string) {
  if (!registerId || !movementId || !name) return;
  const map = await readAuthors(registerId);
  map[movementId] = name;
  const value = JSON.stringify(map);
  await prisma.setting.upsert({ where: { key: authorsKey(registerId) }, update: { value }, create: { key: authorsKey(registerId), value } });
}

// Separa uma movimentação por forma de pagamento ("pix:20,dinheiro:30" ->
// [{ method:'pix', amount:20 }, { method:'dinheiro', amount:30 }]).
function methodParts(m: any): { method: string; amount: number }[] {
  const amount = Number(m?.amount || 0);
  const raw = String(m?.method || 'outro');
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const parsed: { method: string; amount: number }[] = [];
  for (const p of parts) {
    const i = p.lastIndexOf(':');
    if (i > 0) {
      const v = Number(p.slice(i + 1));
      if (Number.isFinite(v) && v > 0) { parsed.push({ method: p.slice(0, i), amount: Math.round(v * 100) / 100 }); continue; }
    }
    parsed.push({ method: p, amount: 0 });
  }
  if (!parsed.length) return [{ method: 'outro', amount }];
  if (parsed.length === 1 && parsed[0].amount === 0) return [{ method: parsed[0].method || 'outro', amount }];
  const sum = parsed.reduce((s, x) => s + x.amount, 0);
  const diff = Math.round((amount - sum) * 100) / 100;
  if (diff > 0.005) parsed[parsed.length - 1].amount = Math.round((parsed[parsed.length - 1].amount + diff) * 100) / 100;
  return parsed.filter((x) => x.amount > 0);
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

// Totais líquidos por forma: vendas menos sangrias/saídas, com o troco em PIX
// saindo do PIX e entrando na gaveta (mesma regra da tela do caixa).
function byMethodNet(movs: any[]): Record<string, number> {
  const acc: Record<string, number> = {};
  const add = (k: string, v: number) => {
    if (!v) return;
    const next = Math.round(((acc[k] || 0) + v) * 100) / 100;
    if (next === 0) delete acc[k];
    else acc[k] = next;
  };
  for (const m of movs || []) {
    const amount = Number(m?.amount || 0);
    const parts = methodParts(m);
    if (m.kind === 'venda') parts.forEach((p) => add(p.method, p.amount));
    else if (m.kind === 'sangria' || m.kind === 'saida') parts.forEach((p) => add(p.method, -p.amount));
    else if (m.kind === 'troco' && cashPart(m.method, amount) > 0) add('dinheiro', -amount);
    else if (m.kind === 'troco') { add('dinheiro', amount); add('pix', -amount); }
  }
  return acc;
}

// Gaveta PIX: vendas em PIX menos sangrias/saídas em PIX, trocos enviados em
// PIX e as taxas do Mercado Pago (que saem do PIX). Mesma regra da tela.
function expectedPixOf(movs: any[]): number {
  const net = byMethodNet(movs)['pix'] || 0;
  const taxas = (movs || []).filter((m) => m.kind === 'taxa').reduce((s, m) => s + Number(m.amount || 0), 0);
  return Math.round((net - taxas) * 100) / 100;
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
    else if (m.kind === 'sangria' || m.kind === 'saida') { total -= amt; cash -= cp; }
    else if (m.kind === 'troco') {
      // Troco em PIX é transferência: o cliente paga em dinheiro e recebe o
      // troco pelo PIX, então o valor sai do PIX e o dinheiro fica na gaveta.
      // Não é receita nem despesa: o total geral não muda.
      // Troco em dinheiro continua sendo dinheiro saindo da gaveta.
      if (cp > 0) { total -= amt; cash -= amt; }
      else { cash += amt; }
    }
    else if (m.kind === 'taxa') { total -= amt; }
  }
  return { total: Math.round(total * 100) / 100, cash: Math.round(cash * 100) / 100 };
}

// Gaveta esperada separada em reais e pesos uruguaios, sem converter um no
// outro. Usa o marcador MOEDA:UYU do pedido e o "(N $U)" nos movimentos.
function expectedCashByCurrency(
  initial: number,
  initialUyu: number,
  rate: number,
  movements: { kind: string; method: string; amount: number; reason?: string | null; orderNote?: string | null }[],
) {
  const cambio = rate > 0 ? rate : 10;
  const inicioPesos = Math.max(0, Number(initialUyu) || 0);
  let pesos = inicioPesos;
  let reais = Math.max(0, Number(initial || 0) - inicioPesos / cambio);
  for (const m of movements || []) {
    const amt = Number(m.amount || 0);
    const cash = cashPart(m.method, amt);
    if (m.kind === 'troco') {
      if (cash > 0) reais -= amt; else reais += amt;
      continue;
    }
    if (!['venda', 'entrada', 'suprimento', 'sangria', 'saida'].includes(m.kind)) continue;
    if (cash <= 0) continue;
    const sinal = ['venda', 'entrada', 'suprimento'].includes(m.kind) ? 1 : -1;
    const moeda = moedaDaNota(m.orderNote);
    if (moeda) {
      const r = moeda.rate > 0 ? moeda.rate : cambio;
      const equiv = Math.min(cash, moeda.totalUyu / r);
      pesos += sinal * moeda.totalUyu;
      reais += sinal * Math.max(0, cash - equiv);
      continue;
    }
    const p = pesosDoTexto(m.reason);
    if (p > 0) {
      pesos += sinal * p;
      reais += sinal * Math.max(0, cash - p / cambio);
      continue;
    }
    reais += sinal * cash;
  }
  return { reais: Math.round(reais * 100) / 100, pesos: Math.round(pesos * 100) / 100 };
}

export async function GET() {
  const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, include: { movements: true }, orderBy: { openedAt: 'desc' } });
  // histórico de sessões: guarda as últimas 50 para dar pra consultar sessões
  // antigas (pedidos, resumo, cupom) mesmo com o caixa aberto
  const last = await prisma.cashRegister.findMany({ include: { movements: true }, orderBy: { openedAt: 'desc' }, take: 50 });
  const turno = await prisma.setting.upsert({ where: { key: 'turno_number' }, update: {}, create: { key: 'turno_number', value: '1' } });

  // A observação do pedido guarda a moeda escolhida pelo cliente (pesos
  // uruguaios). Vai junto de cada venda para o caixa separar o dinheiro físico.
  // Também mandamos um resumo do pedido (número, cliente, status, total) para
  // listar os pedidos das sessões encerradas sem depender do limite da lista.
  const ids = Array.from(new Set([...(open?.movements || []), ...last.flatMap((r) => r.movements)].map((m) => m.orderId).filter(Boolean)));
  const ords = ids.length
    ? await prisma.order.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, note: true, number: true, customerName: true, customerPhone: true, status: true, total: true, subtotal: true,
        deliveryFee: true, discount: true, cardFee: true, changeFor: true, payment: true, type: true, createdAt: true, paidAt: true, addressText: true,
        driver: { select: { name: true } },
        // itens comprados: o caixa mostra o que foi vendido em cada pedido das
        // sessões (inclusive nas encerradas), não só o valor
        items: { select: { name: true, qty: true, unitPrice: true, addonsJson: true, note: true } },
      },
    })
    : [];
  const notaPorId = new Map(ords.map((o) => [o.id, o.note]));
  const infoPorId = new Map(ords.map((o) => [o.id, {
    number: o.number,
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    status: o.status,
    total: o.total,
    subtotal: o.subtotal,
    deliveryFee: o.deliveryFee,
    discount: o.discount,
    cardFee: o.cardFee,
    changeFor: o.changeFor,
    payment: o.payment,
    type: o.type,
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    addressText: o.addressText,
    driverName: o.driver?.name || '',
    items: o.items || [],
  }]));
  const annotate = (r: any) => r ? {
    ...r,
    movements: (r.movements || []).map((m: any) => ({
      ...m,
      orderNote: notaPorId.get(m.orderId) || '',
      orderInfo: m.orderId ? infoPorId.get(m.orderId) || null : null,
    })),
  } : r;

  // Abertura e fechamento guardam a contagem em pesos no Setting (sem DDL).
  const keys = last.flatMap((r) => [`cashOpenPesos:${r.id}`, `cashClose:${r.id}`]);
  const rows = keys.length ? await prisma.setting.findMany({ where: { key: { in: keys } } }) : [];
  const porChave = new Map(rows.map((r) => [r.key, r.value]));
  const json = (k: string) => { try { return JSON.parse(porChave.get(k) || 'null'); } catch { return null; } };

  // autor das movimentações manuais (sangrias/suprimentos/trocos)
  const regIds = Array.from(new Set([...(open?.id ? [open.id] : []), ...last.map((r) => r.id)]));
  const authorRows = regIds.length
    ? await prisma.setting.findMany({ where: { key: { in: regIds.map((id) => authorsKey(id)) } } })
    : [];
  const authorsById = new Map(authorRows.map((m) => {
    let value: Record<string, string> = {};
    try { const o = JSON.parse(m.value); if (o && typeof o === 'object') value = o; } catch {}
    return [m.key.replace('caixa_autores_', ''), value] as const;
  }));
  const attachAuthors = (r: any) => r ? {
    ...r,
    movements: (r.movements || []).map((m: any) => ({ ...m, createdBy: authorsById.get(r.id)?.[m.id] || '' })),
  } : r;

  const history = last.map((r) => {
    const abre = json(`cashOpenPesos:${r.id}`);
    return attachAuthors({
      ...annotate(r),
      initialUyu: Number(abre?.initialUyu || 0),
      initialRate: Number(abre?.rate || 0),
      closeMeta: json(`cashClose:${r.id}`),
    });
  });
  const abreAtual = open ? json(`cashOpenPesos:${open.id}`) : null;
  // Pedidos "a receber" fora das mesas (retirada/entrega/balcão com pagamento
  // em aberto): o fechamento avisa que eles ficam pendentes para o próximo caixa.
  const abertos = await prisma.order.findMany({
    where: { payment: { contains: 'em_aberto' }, status: { not: 'cancelado' }, tableId: null },
    select: { id: true, number: true, customerName: true, type: true, status: true, total: true, cardFee: true, createdAt: true, turnoId: true, note: true, payment: true },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  const receivables = abertos.map((o) => ({
    ...o,
    amount: Math.max(0, Math.round((Number(o.total || 0) - Number(o.cardFee || 0)) * 100) / 100),
  }));
  return NextResponse.json({
    open: open ? attachAuthors({
      ...annotate(open),
      initialUyu: Number(abreAtual?.initialUyu || 0),
      initialRate: Number(abreAtual?.rate || 0),
    }) : null,
    history,
    turno: Number(turno.value),
    receivables,
    checks: await readChecks(open?.id),
  });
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
  const b = await lerCorpo(req);
  if (b.action === 'open') {
    // fundo de caixa pode vir em reais + pesos uruguaios; guarda o total em
    // reais (moeda contábil) e a parte física em pesos no Setting
    const rate = Math.max(0.01, Number(b.uyuPorReal) || 10);
    const initialBrl = Math.max(0, Number(b.initialBrl ?? b.initial ?? 0));
    const initialUyu = Math.max(0, Number(b.initialUyu || 0));
    const initial = Math.round((initialBrl + initialUyu / rate) * 100) / 100;
    const r = await prisma.cashRegister.create({ data: { operator: b.operator, openedBy: b.operator, initial } });
    await prisma.setting.upsert({
      where: { key: `cashOpenPesos:${r.id}` },
      create: { key: `cashOpenPesos:${r.id}`, value: JSON.stringify({ initialBrl, initialUyu, rate }) },
      update: { value: JSON.stringify({ initialBrl, initialUyu, rate }) },
    });
    // conferência da abertura (fundo, impressora, terminal) fica em Setting
    const checks = b.checks && typeof b.checks === 'object'
      ? { fundo: !!b.checks.fundo, impressora: !!b.checks.impressora, terminal: !!b.checks.terminal }
      : null;
    if (checks) {
      const value = JSON.stringify({ checks, at: new Date().toISOString() });
      await prisma.setting.upsert({ where: { key: `cashOpen:${r.id}` }, update: { value }, create: { key: `cashOpen:${r.id}`, value } });
    }
    const conferido = checks ? Object.entries(checks).filter(([, v]) => v).map(([k]) => k).join(', ') : '';
    await prisma.auditLog.create({
      data: { action: 'caixa_aberto', detail: `Fundo R$ ${initial.toFixed(2)}${conferido ? ` · Conferência: ${conferido}` : ''}` },
    }).catch(() => {});
    await prisma.notification.create({ data: { kind: 'caixa', text: `Caixa aberto por ${b.operator}` } });
    return NextResponse.json({ ...r, initialUyu, initialRate: rate });
  }
  if (b.action === 'movement') {
    const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (!open) return NextResponse.json({ error: 'Nenhum caixa aberto' }, { status: 400 });
    const kind = String(b.kind || '').trim();
    const amount = Math.round(Number(b.amount || 0) * 100) / 100;
    if (!kind || !(amount > 0)) return NextResponse.json({ error: 'Informe o tipo e o valor da movimentação' }, { status: 400 });
    // troco pode vir ligado a um pedido (troco enviado em PIX): resolve o id
    // pelo número quando o painel manda só o número.
    let orderId = String(b.orderId || '').trim();
    if (!orderId && b.orderNumber) {
      const ord = await prisma.order.findFirst({ where: { number: Number(b.orderNumber) }, select: { id: true } });
      orderId = ord?.id || '';
    }
    // um troco por pedido por caixa: marcar de novo apenas corrige o valor,
    // em vez de descontar duas vezes do PIX.
    if (kind === 'troco' && orderId) {
      await prisma.cashMovement.deleteMany({ where: { registerId: open.id, kind, orderId } });
    }
    const m = await prisma.cashMovement.create({ data: { registerId: open.id, kind, method: b.method || 'dinheiro', amount, reason: b.reason || '', orderId } });
    const s = await getSession();
    await addAuthor(open.id, m.id, s?.name || s?.email || open.operator || '');
    return NextResponse.json(m);
  }
  if (b.action === 'unmovement') {
    // desfaz uma movimentação do caixa aberto (ex.: desmarcar o troco em PIX)
    const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (!open) return NextResponse.json({ error: 'Nenhum caixa aberto' }, { status: 400 });
    const where: any = { registerId: open.id };
    if (b.id) where.id = String(b.id);
    else if (b.orderId && b.kind) { where.orderId = String(b.orderId); where.kind = String(b.kind); }
    else return NextResponse.json({ error: 'Informe a movimentação' }, { status: 400 });
    const alvo = await prisma.cashMovement.findMany({ where });
    if (!alvo.length) return NextResponse.json({ error: 'Movimentação não encontrada' }, { status: 404 });
    await prisma.cashMovement.deleteMany({ where });
    await prisma.auditLog.create({
      data: {
        action: 'movimento_caixa_excluido',
        detail: `Removida(s) ${alvo.length} movimentação(ões) do caixa ${open.id}: ${alvo.map((m) => `${m.kind} R$ ${Number(m.amount).toFixed(2)} (${m.reason || 'sem motivo'})`).join('; ')}`,
      },
    });
    return NextResponse.json({ ok: true, removed: alvo.length });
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

    // Contagem em duas moedas: o operador informa quanto tem em reais e quanto
    // tem em pesos; o total em reais usa o câmbio do dia.
    const rate = Math.max(0.01, Number(b.uyuPorReal) || 10);
    const countedBrl = Math.max(0, Number(b.informedBrl ?? b.informed ?? 0));
    const countedUyu = Math.max(0, Number(b.informedUyu || 0));
    const countedPix = Math.round(Math.max(0, Number(b.informedPix ?? b.countedPix ?? 0)) * 100) / 100;
    const informed = Math.round((countedBrl + countedUyu / rate) * 100) / 100;
    const justification = String(b.justification || '').trim();

    const closed = await closeOpenTables(open.id, tablePayment);
    const reg = await prisma.cashRegister.findUnique({ where: { id: open.id }, include: { movements: true } });
    // cada venda leva a nota do pedido para o cupom separar dinheiro em reais/pesos
    const movIds = Array.from(new Set((reg?.movements || []).map((m) => m.orderId).filter(Boolean)));
    const movOrders = movIds.length ? await prisma.order.findMany({ where: { id: { in: movIds } }, select: { id: true, note: true } }) : [];
    const notaMov = new Map(movOrders.map((o) => [o.id, o.note]));
    const movements = (reg?.movements || []).map((m) => ({ ...m, orderNote: notaMov.get(m.orderId) || '' }));
    const vendas = movements.filter((m) => m.kind === 'venda').reduce((s, m) => s + m.amount, 0);
    const { total: totalExpected, cash: expected } = expectedOf(open.initial, movements);
    const cashDiff = Math.round((informed - expected) * 100) / 100;
    const abreRow = await prisma.setting.findUnique({ where: { key: `cashOpenPesos:${open.id}` } }).catch(() => null);
    let initialUyu = 0;
    try { initialUyu = Math.max(0, Number(JSON.parse(abreRow?.value || '{}').initialUyu || 0)); } catch { initialUyu = 0; }
    const esperado = expectedCashByCurrency(open.initial, initialUyu, rate, movements);
    const diffBrl = Math.round((countedBrl - esperado.reais) * 100) / 100;
    const diffUyu = Math.round((countedUyu - esperado.pesos) * 100) / 100;
    const expectedPix = expectedPixOf(movements);
    const diffPix = Math.round((countedPix - expectedPix) * 100) / 100;
    const r = await prisma.cashRegister.update({ where: { id: open.id }, data: { status: 'fechado', closedAt: new Date(), informed, expected } });
    const byMethod = byMethodNet(movements);
    const closeMeta = {
      countedBrl: Math.round(countedBrl * 100) / 100,
      countedUyu: Math.round(countedUyu * 100) / 100,
      countedPix,
      rate,
      informed,
      expectedCash: expected,
      expectedBrl: esperado.reais,
      expectedUyu: esperado.pesos,
      expectedPix,
      diffCash: cashDiff,
      diffBrl,
      diffUyu,
      diffPix,
      byMethod,
      justification,
      at: new Date().toISOString(),
    };
    await prisma.setting.upsert({
      where: { key: `cashClose:${open.id}` },
      create: { key: `cashClose:${open.id}`, value: JSON.stringify(closeMeta) },
      update: { value: JSON.stringify(closeMeta) },
    });
    if (closed.closedTables > 0) {
      await prisma.notification.create({ data: { kind: 'mesas', text: `${closed.closedTables} mesa(s) fechadas automaticamente no fechamento do caixa` } });
    }
    return NextResponse.json({
      ...r, expected, totalExpected, informed, diff: informed - expected,
      informedBrl: closeMeta.countedBrl, informedUyu: closeMeta.countedUyu,
      informedPix: closeMeta.countedPix, rate,
      expectedBrl: closeMeta.expectedBrl, expectedUyu: closeMeta.expectedUyu,
      expectedPix: closeMeta.expectedPix,
      diffBrl: closeMeta.diffBrl, diffUyu: closeMeta.diffUyu, diffPix: closeMeta.diffPix,
      cashExpected: expected, cashDiff, justification,
      vendas, movements, closedTables: closed.closedTables, closedTableSales: closed.sales,
    });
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
    // Encerrar o turno também fecha a loja: o próximo turno só abre o caixa
    // quando o operador abrir de novo, e o cardápio não aceita pedidos enquanto
    // a loja estiver fechada.
    await prisma.restaurant.update({ where: { id: 'single' }, data: { isOpenManual: false } }).catch(() => null);
    await prisma.notification.create({ data: { kind: 'turno', text: `Novo turno #${nextTurno} iniciado — loja fechada automaticamente` } });
    return NextResponse.json({ turno: nextTurno, storeClosed: true });
  }
  return NextResponse.json({ error: 'acao invalida' }, { status: 400 });
}
