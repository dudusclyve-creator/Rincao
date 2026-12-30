import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';

export const dynamic = 'force-dynamic';
import * as jose from 'jose';
import { prisma } from '@/lib/db';
import { parseAddress } from '@/lib/address';
import { getPixConfig, sweepExpiredPix } from '@/lib/pix';
import { parsePayments } from '@/lib/payments';
import { adjustStockForSale } from '@/lib/costs';
import { trackUrl } from '@/lib/track';

const JWT_SECRET = new TextEncoder().encode(process.env.JWT_SECRET || 'dev-secret-trocar');

// O cardápio é público, então o pedido pode vir de qualquer navegador. Aqui a
// gente confere se veio uma sessão válida do painel (PDV/mesas) ou se é um
// cliente do site — o site nunca tem permissão de escolher preço, desconto etc.
async function isAuthed(req: Request): Promise<boolean> {
  const cookie = req.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)session=([^;]+)/);
  if (!m) return false;
  try {
    await jose.jwtVerify(decodeURIComponent(m[1]), JWT_SECRET);
    return true;
  } catch {
    return false;
  }
}

// Limite simples de pedidos por IP (em memória). Segura spam de pedidos falsos;
// em pico normal (alguns pedidos por minuto) ninguém é afetado.
const RL = new Map<string, number[]>();
function rateLimited(ip: string, max = 8, windowMs = 60_000): boolean {
  const now = Date.now();
  const arr = (RL.get(ip) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  RL.set(ip, arr);
  if (RL.size > 2000) {
    for (const [k, v] of RL) if (!v.some((t) => now - t < windowMs)) RL.delete(k);
  }
  return arr.length > max;
}

// Recalcula o pedido do site com os preços do banco. O navegador manda o preço,
// mas quem manda no valor é o cadastro do produto (e do adicional).
async function validateSiteItems(raw: any): Promise<{ ok: true; items: any[] } | { ok: false; error: string }> {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length === 0) return { ok: false, error: 'Pedido sem itens' };
  if (list.length > 60) return { ok: false, error: 'Pedido com itens demais' };

  const ids = Array.from(new Set(list.map((i: any) => String(i?.productId || '')).filter(Boolean)));
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    include: { groups: { include: { group: { include: { addons: true } } } } },
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  const items: any[] = [];
  for (const it of list) {
    const p = byId.get(String(it?.productId || ''));
    if (!p) return { ok: false, error: 'Um dos produtos não está mais disponível. Atualize a página e monte o pedido de novo.' };
    if (p.available === false) return { ok: false, error: `${p.name} está esgotado no momento.` };

    const allowed = new Map<string, any>();
    for (const g of p.groups) for (const a of g.group.addons) allowed.set(a.id, a);
    const addons = (Array.isArray(it?.addons) ? it.addons : []).slice(0, 20).map((a: any) => {
      const found = a?.id
        ? allowed.get(String(a.id))
        : Array.from(allowed.values()).find((x) => x.name === String(a?.name || ''));
      return {
        id: found?.id || String(a?.id || ''),
        name: found?.name || String(a?.name || 'Adicional'),
        price: Math.max(0, Number(found?.price ?? 0)),
        qty: Math.max(1, Math.min(20, Math.floor(Number(a?.qty || 1)))),
      };
    });

    items.push({
      productId: p.id,
      name: p.name,
      qty: Math.max(1, Math.min(99, Math.floor(Number(it?.qty || 1)))),
      unitPrice: Math.max(0, Number(p.promoPrice ?? p.price) || 0),
      addons,
      note: String(it?.note || '').slice(0, 200),
    });
  }
  return { ok: true, items };
}

// "pix:20,dinheiro:30" -> [{method:'pix',amount:20},{method:'dinheiro',amount:30}]
// forma simples ("pix") -> [{method:'pix',amount:total}]
// (implementacao em @/lib/payments, usada tambem pelo "marcar como pago")

function addonsOf(it: any): any[] {
  if (Array.isArray(it.addons)) return it.addons;
  try { return JSON.parse(it.addonsJson || '[]'); } catch { return []; }
}

function lineTotal(it: any): number {
  const qty = Math.max(1, Math.floor(Number(it.qty || 1)));
  const extra = addonsOf(it).reduce((s: number, a: any) => s + Math.max(0, Number(a.price || 0)) * Math.max(1, Number(a.qty || 1)), 0);
  return qty * (Math.max(0, Number(it.unitPrice || 0)) + extra);
}

// Mantem payments, string de pagamento e movimentos do caixa batendo com o total novo
// (devolve a string de pagamento final). `agora` = a venda esta sendo recebida
// neste momento (pedido concluido agora), entao entra no caixa aberto mesmo que
// o pedido tenha sido aberto antes da meia-noite.
async function syncOrderMoney(orderId: string, number: number, total: number, agora = false): Promise<string> {
  const ord = await prisma.order.findUnique({ where: { id: orderId } });
  if (!ord) return '';
  // caixa e pagamentos registram o valor da venda sem a taxa da maquininha
  const cashTotal = Math.max(0, Math.round((total - Number(ord.cardFee || 0)) * 100) / 100);
  let paymentStr = String(ord.payment || 'pix');
  const parts = parsePayments(paymentStr, cashTotal);
  if (paymentStr.includes(',')) {
    const norm = parts.map((x) => `${x.method}:${x.amount}`).join(',');
    if (norm !== paymentStr) { paymentStr = norm; await prisma.order.update({ where: { id: orderId }, data: { payment: paymentStr } }); }
  }
  await prisma.payment.deleteMany({ where: { orderId } });
  await prisma.payment.createMany({ data: parts.map((p) => ({ orderId, method: p.method, amount: p.amount })) });
  if (ord.status === 'cancelado') return paymentStr;
  // pagamento em aberto (a receber): não lança nada na gaveta ainda. Ao
  // receber, o "marcar como pago" troca a forma e lança a venda.
  if (String(paymentStr).includes('em_aberto')) {
    const openReg = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (openReg) await prisma.cashMovement.deleteMany({ where: { orderId, kind: 'venda', registerId: openReg.id } });
    return paymentStr;
  }
  const openReg = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
  if (!openReg) return paymentStr;
  const inOpen = await prisma.cashMovement.count({ where: { orderId, kind: 'venda', registerId: openReg.id } });
  if (inOpen > 0) {
    // valor ou forma mudou: refaz o movimento do caixa aberto (1 venda por pedido)
    await prisma.cashMovement.deleteMany({ where: { orderId, kind: 'venda', registerId: openReg.id } });
    for (const p of parts) {
      await prisma.cashMovement.create({ data: { registerId: openReg.id, kind: 'venda', method: p.method, amount: p.amount, reason: `Pedido #${number}`, orderId } });
    }
    return paymentStr;
  }
  // nunca lancado: cria agora se o pedido já conta no caixa. Conta quando está
  // concluído ou quando foi marcado como pago (paidAt). Pedido em andamento
  // ainda não pago fica como "A Receber" e não soma na gaveta.
  const anywhere = await prisma.cashMovement.count({ where: { orderId, kind: 'venda' } });
  const mesmoDia = new Date(ord.createdAt).toDateString() === new Date().toDateString();
  const deveContar = anywhere === 0 && (agora || mesmoDia) && (ord.status === 'concluido' || !!ord.paidAt);
  if (deveContar) {
    for (const p of parts) {
      await prisma.cashMovement.create({ data: { registerId: openReg.id, kind: 'venda', method: p.method, amount: p.amount, reason: `Pedido #${number}`, orderId } });
    }
  }
  return paymentStr;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);

    // pedido único (usado na hora de imprimir/abrir um pedido específico)
    const id = searchParams.get('id');
    if (id) {
      const [one, entregue] = await Promise.all([
        prisma.order.findUnique({ where: { id }, include: { items: true, customer: true, table: true, driver: true } }),
        prisma.setting.findUnique({ where: { key: `entregue:${id}` } }).catch(() => null),
      ]);
      if (!one) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });
      return NextResponse.json({ ...one, deliveredAt: entregue?.value || null, trackUrl: trackUrl(one.id) });
    }

    // pedido pelo número: usado nos links do caixa (?pedido=1234), inclusive
    // para pedidos de sessões antigas que já não aparecem na lista do turno.
    const num = Number(searchParams.get('number') || searchParams.get('pedido') || 0);
    if (Number.isFinite(num) && num > 0) {
      const one = await prisma.order.findUnique({
        where: { number: Math.floor(num) },
        include: { items: true, customer: true, table: true, driver: true },
      });
      if (!one) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });
      const [entregue, trocos] = await Promise.all([
        prisma.setting.findUnique({ where: { key: `entregue:${one.id}` } }).catch(() => null),
        prisma.cashMovement.findMany({ where: { kind: 'troco', orderId: one.id }, select: { amount: true, method: true } }).catch(() => []),
      ]);
      const trocoPix = Math.round(trocos
        .filter((t) => String(t.method || '').includes('pix'))
        .reduce((s, t) => s + Number(t.amount || 0), 0) * 100) / 100;
      const { nfeXml, nfePdfUrl, pixQr, pixQrImage, pixToken, ...rest } = one as any;
      return NextResponse.json({
        ...rest,
        deliveredAt: entregue?.value || null,
        trackUrl: trackUrl(one.id),
        trocoPix,
      });
    }

    const status = searchParams.get('status');
    const light = searchParams.get('light') === '1';
    const since = searchParams.get('since');
    const limit = Math.min(500, Math.max(1, Math.floor(Number(searchParams.get('limit') || 100)) || 100));

    const where: any = status && status !== 'all' ? { status } : {};
    if (since) {
      const d = new Date(since);
      if (!Number.isNaN(d.getTime())) where.updatedAt = { gt: d };
    }

    // O XML da nota é pesado e não é usado nas listas (o download busca em
    // /api/nfe). `light` devolve só o necessário para o painel avisar/imprimir.
    if (light) {
      const rows = await prisma.order.findMany({
        where,
        select: {
          id: true, number: true, status: true, source: true, type: true, customerName: true,
          createdAt: true, updatedAt: true, printCount: true, total: true, cardFee: true, payment: true,
          paidAt: true, pixStatus: true, subtotal: true, deliveryFee: true, discount: true, note: true,
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
      return NextResponse.json(rows);
    }

    const orders = await prisma.order.findMany({
      where,
      include: { items: true, customer: true, table: true, driver: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    // não manda o XML da nota nem a imagem do QR PIX na lista (são pesados)
    const enxuto = orders.map((o: any) => {
      const { nfeXml, nfePdfUrl, pixQr, pixQrImage, pixToken, ...rest } = o;
      return rest;
    });
    // troco enviado em PIX, por pedido (o painel mostra a dedução no pedido e o
    // caixa desconta do PIX). Soma só os trocos que saíram em PIX.
    const ids = enxuto.map((o: any) => o.id);
    const trocos = ids.length
      ? await prisma.cashMovement.findMany({ where: { kind: 'troco', orderId: { in: ids } }, select: { orderId: true, amount: true, method: true } })
      : [];
    const trocoPixPorPedido = new Map<string, number>();
    for (const t of trocos) {
      if (!String(t.method || '').includes('pix')) continue;
      trocoPixPorPedido.set(t.orderId, Math.round(((trocoPixPorPedido.get(t.orderId) || 0) + Number(t.amount || 0)) * 100) / 100);
    }
    const comTroco = enxuto.map((o: any) => ({ ...o, trocoPix: trocoPixPorPedido.get(o.id) || 0, trackUrl: trackUrl(o.id) }));
    // "entregue" marcado pelo entregador fica em Setting (sem migração). O
    // pedido continua aberto até o operador concluir, quando o dinheiro volta.
    const deliveredById = new Map<string, string>();
    if (ids.length) {
      const rows = await prisma.setting
        .findMany({ where: { key: { in: ids.map((i) => `entregue:${i}`) } } })
        .catch(() => []);
      for (const r of rows) deliveredById.set(r.key.slice('entregue:'.length), r.value);
    }
    const comEntrega = comTroco.map((o: any) => ({ ...o, deliveredAt: deliveredById.get(o.id) || null }));
    // PIX abandonado não pode inflar relatório: vence e sai como cancelado
    void sweepExpiredPix();
    return NextResponse.json(comEntrega);
  } catch (e: any) {
    return NextResponse.json([], { status: 200 });
  }
}

// Erro inesperado no servidor vira JSON amigável (antes um 500 em HTML fazia o
// cardápio falhar em silêncio ao tentar ler a resposta como JSON).
export async function POST(req: Request) {
  try {
    return await handlePost(req);
  } catch (e: any) {
    console.error('[api/orders POST]', e);
    return NextResponse.json(
      { error: 'Não foi possível registrar o pedido agora. Tente novamente em instantes.' },
      { status: 500 },
    );
  }
}

async function handlePost(req: Request) {
  let b: any;
  try {
    b = await lerCorpo(req);
  } catch {
    return NextResponse.json({ error: 'Dados inválidos' }, { status: 400 });
  }
  const authed = await isAuthed(req);
  // Modo teste (só com sessão do painel): calcula tudo, mas NÃO cria pedido,
  // cliente, comanda, movimento de caixa nem consome número. Assim um teste
  // nunca entra na numeração real nem aparece nos relatórios.
  const isTestOrder = !!b.test && authed;
  if (b.test && !authed) {
    return NextResponse.json({ error: 'Modo teste disponível apenas com sessão do painel.' }, { status: 401 });
  }

  // removeItem / addItems / edit são ações do painel: exigem sessão válida.
  if (b.action && !authed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Sem sessão = pedido do cardápio. O servidor decide a origem, aplica limite
  // por IP e recalcula os preços — o navegador não escolhe valor nem desconto.
  const orderSource = authed ? (b.source || 'cardapio') : 'cardapio';
  // Mesa pelo QR code: o site manda o id da mesa, o servidor confere no banco e
  // define tipo/endereço. O texto do navegador não é usado como identificação.
  let tableOrder: { id: string; number: string } | null = null;
  if (!authed && b.tableId) {
    const t = await prisma.tableMap.findUnique({ where: { id: String(b.tableId) } }).catch(() => null);
    if (t) tableOrder = { id: t.id, number: t.number };
  }
  // o site só trabalha com entrega, retirada ou consumo no local; qualquer
  // outro tipo vindo de fora (ex.: "mesa") é ignorado para não furar taxa/caixa
  const orderType = tableOrder
    ? 'mesa'
    : authed
      ? (b.type || 'entrega')
      : (['entrega', 'retirada', 'local'].includes(String(b.type)) ? String(b.type) : 'entrega');
  if (!authed) {
    const ip = String(req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
    if (rateLimited(ip)) {
      return NextResponse.json({ error: 'Muitos pedidos em sequência. Aguarde um minuto e tente de novo.' }, { status: 429 });
    }
    const val = await validateSiteItems(b.items);
    if (!val.ok) return NextResponse.json({ error: val.error }, { status: 400 });
    b.items = val.items;
    b.discount = 0;
    // mesa só entra quando o id existe de verdade (QR da mesa); motoboy não.
    b.tableId = tableOrder ? tableOrder.id : null;
    if (tableOrder) b.addressText = tableOrder.number.toUpperCase();
    b.driverId = null;
    const met = String(b.payment || 'pix');
    b.payment = ['pix', 'dinheiro', 'debito', 'credito'].includes(met) ? met : 'pix';
  }

  if (b.action === 'removeItem') {
    const order = await prisma.order.findUnique({ where: { id: b.orderId }, include: { items: true } });
    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    const item = order.items[b.itemIndex];
    if (!item) return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    await prisma.orderItem.delete({ where: { id: item.id } });
    if (item.productId) {
      // estoque e auxiliar: ficha/combos/bebidas voltam pelo ajuste central
      await adjustStockForSale([{ productId: item.productId, qty: item.qty }], 'in').catch(() => null);
    }
    const remaining = order.items.filter((_: any, i: number) => i !== b.itemIndex);
    const newSubtotal = remaining.reduce((s: number, it: any) => s + lineTotal(it), 0);
    const newTotal = Math.max(0, newSubtotal + (order.type === 'entrega' ? order.deliveryFee : 0) - order.discount + (order.cardFee || 0));
    if (remaining.length === 0) {
      // sem itens o pedido NAO e mais apagado: apagar abria buraco na numeracao
      // e o pedido sumia do historico sem deixar rastro (aconteceu com o #746).
      // Agora ele fica cancelado, com o numero preservado.
      const openReg = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
      if (openReg) await prisma.cashMovement.deleteMany({ where: { orderId: order.id, kind: 'venda', registerId: openReg.id } });
      await prisma.order.update({ where: { id: order.id }, data: { status: 'cancelado', subtotal: 0, total: 0, paidAt: null, endedAt: new Date() } });
      await prisma.auditLog.create({ data: { action: 'pedido_cancelado_ultimo_item', detail: `#${order.number} — ${order.customerName || 'sem nome'} — ${order.items.length} item(ns) removido(s)` } }).catch(() => null);
      await prisma.notification.create({ data: { kind: 'cancelado', text: `Pedido #${order.number} cancelado (último item removido)` } }).catch(() => null);
      if (order.tableId) {
        const restam = await prisma.order.count({ where: { tableId: order.tableId, id: { not: order.id }, status: { notIn: ['concluido', 'cancelado'] } } });
        if (restam === 0) await prisma.tableMap.update({ where: { id: order.tableId }, data: { status: 'livre' } }).catch(() => {});
      }
      return NextResponse.json({ ok: true, cancelled: true, number: order.number });
    }
    await prisma.order.update({ where: { id: order.id }, data: { subtotal: newSubtotal, total: newTotal } });
    await syncOrderMoney(order.id, order.number, newTotal);
    return NextResponse.json({ ok: true });
  }

  if (b.action === 'addItems') {
    const order = await prisma.order.findUnique({ where: { id: b.orderId }, include: { items: true } });
    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    const newItems = (b.items || []).map((it: any) => ({
      orderId: order.id, productId: it.productId || '', name: it.name, qty: Math.max(1, Math.floor(Number(it.qty || 1))),
      unitPrice: Math.max(0, Number(it.unitPrice || 0)), addonsJson: JSON.stringify(it.addons || []), note: it.note || '',
    }));
    await prisma.orderItem.createMany({ data: newItems });
    const addedTotal = newItems.reduce((s: number, it: any) => s + lineTotal(it), 0);
    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { subtotal: order.subtotal + addedTotal, total: order.total + addedTotal },
      include: { items: true, customer: true, table: true, driver: true },
    });
    updated.payment = await syncOrderMoney(order.id, order.number, updated.total);
    await adjustStockForSale(newItems.map((it: any) => ({ productId: it.productId, qty: it.qty })), 'out').catch(() => null);
    return NextResponse.json(updated);
  }

  if (b.action === 'edit') {
    const order = await prisma.order.findUnique({ where: { id: b.orderId }, include: { items: true } });
    if (!order) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });
    if (order.status === 'cancelado') return NextResponse.json({ error: 'Pedido cancelado não pode ser editado' }, { status: 400 });
    if (order.nfeStatus === 'issued') return NextResponse.json({ error: 'Nota fiscal emitida — cancele a nota antes de editar o pedido' }, { status: 400 });

    // Forma de pagamento enviada pelo Editar pedido: só formas conhecidas;
    // "em_aberto" só vale como forma única e nunca em pedido já pago (senão a
    // venda sairia do caixa e o pedido ficaria pago sem forma real).
    let paymentEdit: string | undefined;
    if (b.payment !== undefined) {
      const rawPay = String(b.payment || '').trim() || 'pix';
      const chunks = rawPay.split(',').map((s) => s.trim()).filter(Boolean);
      const nomes = chunks.map((c) => { const i = c.lastIndexOf(':'); return (i > 0 ? c.slice(0, i) : c).trim(); });
      const formas = ['pix', 'dinheiro', 'debito', 'credito', 'em_aberto'];
      if (chunks.length === 0 || nomes.some((n) => !formas.includes(n))) {
        return NextResponse.json({ error: 'Forma de pagamento inválida — use PIX, dinheiro, débito ou crédito.' }, { status: 400 });
      }
      if (nomes.includes('em_aberto')) {
        if (chunks.length > 1) {
          return NextResponse.json({ error: 'Em aberto só pode ser usado como forma única — escolha PIX, dinheiro, débito ou crédito para cada parte.' }, { status: 400 });
        }
        if (order.paidAt) {
          return NextResponse.json({ error: 'Este pedido já está pago — escolha PIX, dinheiro, débito ou crédito.' }, { status: 400 });
        }
      }
      paymentEdit = rawPay;
    }

    const cleanAddons = (list: any) => (Array.isArray(list) ? list : [])
      .map((a: any) => ({
        name: String(a?.name || '').trim(),
        price: Math.max(0, Number(a?.price || 0) || 0),
        qty: Math.max(1, Math.min(99, Math.floor(Number(a?.qty || 1) || 1))),
      }))
      .filter((a: any) => a.name);
    const newItems = (b.items || []).map((it: any) => ({
      productId: it.productId || '', name: String(it.name || ''),
      qty: Math.max(1, Number(it.qty || 1)), unitPrice: Number(it.unitPrice || 0),
      addonsJson: JSON.stringify(cleanAddons(it.addons)), note: it.note || '',
    }));
    if (newItems.length === 0) return NextResponse.json({ error: 'O pedido precisa ter pelo menos 1 item' }, { status: 400 });

    // devolve estoque dos itens antigos (estoque e auxiliar - nao pode derrubar a edicao)
    try {
      await adjustStockForSale(order.items.map((it: any) => ({ productId: it.productId, qty: it.qty })), 'in');
      // baixa estoque dos novos itens
      await adjustStockForSale(newItems.map((it: any) => ({ productId: it.productId, qty: it.qty })), 'out');
    } catch {}

    // troca os itens atomicamente: ou apaga e recria tudo, ou nao mexe
    await prisma.$transaction([
      prisma.orderItem.deleteMany({ where: { orderId: order.id } }),
      prisma.orderItem.createMany({ data: newItems.map((it: any) => ({ ...it, orderId: order.id })) }),
    ]);

    const subtotal = newItems.reduce((s: number, it: any) => s + lineTotal(it), 0);
    const type = b.type !== undefined ? String(b.type) : order.type;
    const fee = type === 'entrega' ? Number(b.deliveryFee ?? order.deliveryFee) : 0;
    const discount = Number(b.discount ?? order.discount);
    const cardFee = b.cardFee !== undefined ? Math.max(0, Number(b.cardFee) || 0) : Number(order.cardFee || 0);
    const total = Math.max(0, subtotal + fee - discount + cardFee);

    // cliente (relinka quando o telefone muda)
    let customerId = order.customerId ?? null;
    if (b.customerPhone !== undefined) {
      const phone = String(b.customerPhone || '').replace(/\D/g, '');
      if (phone) {
        let cust = await prisma.customer.findUnique({ where: { phone } }).catch(() => null);
        if (!cust) {
          cust = await prisma.customer.create({ data: { name: b.customerName || order.customerName || 'Cliente', phone } }).catch(() => null);
          if (!cust) cust = await prisma.customer.findUnique({ where: { phone } }).catch(() => null);
        }
        if (cust) customerId = cust.id;
      }
    }

    // Documento do cliente (opcional; vira destinatario da NFC-e): 11 = CPF, 14 = CNPJ.
    // Vazio limpa o documento; tamanho invalido e ignorado.
    if (b.customerCpf !== undefined) {
      const cpf = String(b.customerCpf || '').replace(/\D/g, '');
      const docOk = cpf.length === 0 || cpf.length === 11 || cpf.length === 14;
      if (!docOk) {
        // ignora documento incompleto para nao apagar/gravar lixo
      } else {
        let cust = customerId ? await prisma.customer.findUnique({ where: { id: customerId } }) : null;
        if (!cust) {
          const phone = String(b.customerPhone || '').replace(/\D/g, '');
          if (phone) cust = await prisma.customer.findUnique({ where: { phone } }).catch(() => null);
        }
        if (cust) {
          if ((cust.cpf || '') !== cpf) await prisma.customer.update({ where: { id: cust.id }, data: { cpf } });
        } else if (cpf) {
          const key = String(b.customerPhone || '').replace(/\D/g, '') || cpf;
          const created = await prisma.customer.create({ data: { name: b.customerName || order.customerName || 'Cliente', phone: key, cpf } }).catch(() => null);
          if (created) customerId = created.id;
        }
      }
    }

    const data: any = {
      customerName: b.customerName !== undefined ? String(b.customerName) : order.customerName,
      customerPhone: b.customerPhone !== undefined ? String(b.customerPhone) : order.customerPhone,
      addressText: b.addressText !== undefined ? String(b.addressText) : order.addressText,
      type, payment: paymentEdit !== undefined ? paymentEdit : order.payment,
      changeFor: b.changeFor !== undefined ? (b.changeFor ? Number(b.changeFor) : null) : order.changeFor,
      note: b.note !== undefined ? String(b.note) : order.note,
      subtotal, deliveryFee: fee, discount, total, customerId, cardFee,
    };
    const updated = await prisma.order.update({ where: { id: order.id }, data, include: { items: true, customer: true, table: true, driver: true } });

    updated.payment = await syncOrderMoney(order.id, order.number, total);

    return NextResponse.json(updated);
  }

  // upsert cliente pelo telefone
  let customerId: string | undefined;

  // Preferências do restaurante: usadas no aceite automático, na taxa do cartão,
  // na taxa de entrega padrão e no pedido mínimo.
  const restPrefs = await prisma.restaurant
    .findUnique({
      where: { id: 'single' },
      select: { autoAccept: true, cardFeeCredit: true, cardFeeDebit: true, deliveryFee: true, minOrder: true },
    })
    .catch(() => null);

  const itemsIn = Array.isArray(b.items) ? b.items : [];
  const subtotal = itemsIn.length > 0 ? itemsIn.reduce((s: number, it: any) => s + lineTotal(it), 0) : Number(b.subtotal || 0);

  // pedido mínimo (só para o site; o PDV é o operador que decide)
  if (!authed && orderType === 'entrega') {
    const minOrder = Number(restPrefs?.minOrder || 0);
    if (minOrder > 0 && subtotal < minOrder) {
      return NextResponse.json(
        { error: `Pedido mínimo de R$ ${minOrder.toFixed(2).replace('.', ',')}` },
        { status: 400 },
      );
    }
  }

  // Bairros/taxas de entrega: servem para completar o cadastro e para conferir
  // a taxa cobrada no cardápio (o cliente não pode pagar a taxa de outro bairro).
  let zonas: { name: string; city: string; fee: number }[] = [];
  try {
    const settingAreas = await prisma.setting.findUnique({ where: { key: 'deliveryAreas' } });
    const areas = settingAreas ? (JSON.parse(settingAreas.value).areas || []) : [];
    zonas = (Array.isArray(areas) ? areas : [])
      .filter((a: any) => a && a.name && a.active !== false)
      .map((a: any) => ({ name: String(a.name), city: a.city || 'Santana do Livramento', fee: Number(a.fee) || 0 }));
  } catch {}
  // O site já manda rua/número/bairro prontos, mas quando o endereço foi digitado
  // à mão (ou vem de versões antigas do cardápio) só temos o texto completo.
  // Reaproveita o parser para o cadastro do cliente não ficar incompleto.
  if (b.addressText && String(b.type || '') === 'entrega' && (!b.street || !b.number)) {
    try {
      const parsed = parseAddress(String(b.addressText), zonas);
      if (!b.street && parsed.street) b.street = parsed.street;
      if (!b.number && parsed.number) b.number = parsed.number;
      if (!b.complement && parsed.complement) b.complement = parsed.complement;
      if (!b.district && parsed.district) b.district = parsed.district + (parsed.city ? `, ${parsed.city}` : '');
    } catch {}
  }
  if (!isTestOrder) {
  if (b.customerPhone) {
    const phone = String(b.customerPhone).replace(/\D/g, '');
    const cpf = String(b.customerCpf || '').replace(/\D/g, '');
    const cpfOk = cpf.length === 11 || cpf.length === 14;
    let cust = await prisma.customer.findUnique({ where: { phone } }).catch(() => null);
    if (!cust) {
      cust = await prisma.customer.create({
        data: {
          name: b.customerName || 'Cliente', phone, cpf: cpfOk ? cpf : '',
          street: b.street || '', number: b.number || '', complement: b.complement || '',
          district: b.district || '', reference: b.reference || '',
        },
      }).catch(() => null);
      // corrida: outro pedido do mesmo telefone criou o cliente no mesmo instante
      if (!cust) cust = await prisma.customer.findUnique({ where: { phone } }).catch(() => null);
    } else {
      const updateData: any = { name: b.customerName || cust.name };
      if (cpfOk) updateData.cpf = cpf; // so preenche/atualiza quando informado (nao apaga)
      if (b.street) updateData.street = b.street;
      if (b.number) updateData.number = b.number;
      if (b.complement) updateData.complement = b.complement;
      if (b.district) updateData.district = b.district;
      await prisma.customer.update({ where: { id: cust.id }, data: updateData });
    }
    if (cust) customerId = cust.id;
  } else if ([11, 14].includes(String(b.customerCpf || '').replace(/\D/g, '').length)) {
    // sem telefone mas com CPF/CNPJ (PDV): localiza pelo documento ou cria usando o documento como chave
    const cpf = String(b.customerCpf).replace(/\D/g, '');
    let cust = await prisma.customer.findFirst({ where: { cpf } }).catch(() => null);
    if (!cust) {
      cust = await prisma.customer.create({ data: { name: b.customerName || 'Cliente', phone: cpf, cpf } }).catch(() => null);
      if (!cust) cust = await prisma.customer.findUnique({ where: { phone: cpf } }).catch(() => null);
    }
    if (cust) {
      if (b.customerName) await prisma.customer.update({ where: { id: cust.id }, data: { name: b.customerName } });
      customerId = cust.id;
    }
  }
  }
  // aceite automático: pedidos do cardápio já entram como confirmados, sem
  // precisar clicar em "Aceitar" no painel (PDV continua no fluxo do operador).
  // PIX automatico (Mercado Pago) em balcao/retirada e na mesa do PDV: o pedido
  // so entra na cozinha depois que o banco confirmar o pagamento. Mesa vinda do
  // QR do cardapio continua pagando no fechamento da mesa.
  // No PDV o operador escolhe: "Gerar QR" (pixAuto true) ou "So finalizar"
  // (pixAuto false). O site publico NUNCA pode usar essa escolha.
  const allowAutoPix = authed ? b.pixAuto !== false : true;
  const pixCfg = await getPixConfig();
  const pixPending = !!pixCfg && allowAutoPix && String(b.payment || '') === 'pix' && (
    ['retirada', 'local', 'balcao'].includes(orderType) ||
    (orderType === 'mesa' && orderSource === 'pdv' && !tableOrder)
  );
  const initialStatus = pixPending ? 'aguardando_pagamento' : (orderSource === 'cardapio' && restPrefs?.autoAccept ? 'confirmado' : 'novo');
  // taxa de entrega: no cardápio vale SEMPRE a taxa do bairro escolhido
  // (pagina antiga em cache mandava a taxa padrão do restaurante). Se o bairro
  // não estiver cadastrado, usa a taxa padrão do restaurante — nunca a que o
  // navegador mandou.
  let fee = orderType === 'entrega' ? Number(b.deliveryFee || 0) : 0;
  if (orderType === 'entrega' && orderSource === 'cardapio') {
    let zonaFee: number | null = null;
    if (zonas.length) {
      const p = parseAddress(String(b.addressText || ''), zonas);
      const zona = zonas.find((z) => z.name === p.district && (!p.city || z.city === p.city)) || zonas.find((z) => z.name === p.district);
      if (zona) zonaFee = zona.fee;
    }
    fee = zonaFee ?? (authed ? fee : Number(restPrefs?.deliveryFee ?? 0));
  }
  // taxa da maquininha: no cardápio o próprio servidor aplica a taxa configurada
  // em Configurações para não depender do que a página manda; no PDV vale o que
  // o operador marcou. Mesa do site paga no fechamento, então não entra aqui.
  const cardFeeCredit = Math.min(100, Math.max(0, Number(restPrefs?.cardFeeCredit ?? 3.9)));
  const cardFeeDebit = Math.min(100, Math.max(0, Number(restPrefs?.cardFeeDebit ?? 1.9)));
  const siteFeePct = orderSource === 'cardapio' && orderType !== 'mesa' && !tableOrder
    ? (b.payment === 'credito' ? cardFeeCredit : b.payment === 'debito' ? cardFeeDebit : 0)
    : 0;
  const cardFee = orderSource === 'cardapio'
    ? (siteFeePct > 0 ? Math.round(Math.max(0, subtotal + fee - Number(b.discount || 0)) * siteFeePct) / 100 : 0)
    : Math.max(0, Number(b.cardFee || 0));
  const total = Math.max(0, subtotal + fee - Number(b.discount || 0) + cardFee);

  // teste simulado: devolve o que seria o pedido, sem gravar nada e sem
  // consumir o próximo número de comanda.
  if (isTestOrder) {
    return NextResponse.json({
      test: true,
      preview: {
        number: 0,
        customerName: b.customerName || '',
        customerPhone: b.customerPhone || '',
        addressText: b.addressText || '',
        type: orderType,
        payment: b.payment || 'pix',
        subtotal, deliveryFee: fee, discount: Number(b.discount || 0), cardFee, total,
        note: b.note || '',
        items: itemsIn.map((it: any) => ({
          productId: it.productId || '',
          name: it.name,
          qty: Math.max(1, Math.floor(Number(it.qty || 1))),
          unitPrice: Math.max(0, Number(it.unitPrice || 0)),
          addonsJson: JSON.stringify(it.addons || []),
          note: it.note || '',
        })),
      },
    });
  }

  const turnoSetting = await prisma.setting.findUnique({ where: { key: 'turno_number' } });
  const turnoId = turnoSetting?.value || '1';

  // A venda NÃO entra no caixa na criação: o caixa só passa a somar o pedido
  // quando ele é concluído (ver syncOrderMoney). Assim o total do caixa bate
  // com o que realmente saiu da gaveta / foi recebido. As parcelas ficam
  // registradas no próprio pedido desde já.
  const cashTotal = Math.max(0, Math.round((total - cardFee) * 100) / 100);
  const cashParts = parsePayments(b.payment || 'pix', cashTotal);

  // PDV (venda manual, paga na hora) nao pode ser lancado com o caixa fechado:
  // senao a venda existe mas o dinheiro nao entra no caixa. O site (cardapio)
  // continua aceitando pedido normalmente.
  if (orderSource === 'pdv') {
    const aberto = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' }, select: { id: true } });
    if (!aberto) {
      return NextResponse.json(
        { error: 'Caixa fechado — abra o caixa antes de finalizar a venda.', code: 'CASH_CLOSED' },
        { status: 409 },
      );
    }
  }

  // pedido + conferencia do caixa na MESMA requisicao: se o caixa estiver
  // fechado o pedido do PDV nem é criado. O valor só entra no caixa depois,
  // quando o pedido é concluído (nunca fica venda somada sem ter concluído).
  //
  // O numero do pedido e unico: se dois pedidos do site chegarem no mesmo
  // instante os dois leriam o mesmo "ultimo numero". Nesse caso o banco recusa
  // (P2002) e a transacao inteira volta — entao recalculamos o numero e
  // tentamos de novo, em vez de devolver erro pro cliente.
  let order: any;
  let cashRegisterOpen = true;
  for (let tentativa = 0; ; tentativa++) {
    const lastOrder = await prisma.order.findFirst({ orderBy: { number: 'desc' }, select: { number: true } });
    const seq = lastOrder ? lastOrder.number + 1 : 1;
    cashRegisterOpen = true;
    try {
      order = await prisma.$transaction(async (tx) => {
        // corrida: o caixa pode ter sido fechado entre a checagem e a transacao
        if (orderSource === 'pdv') {
          const open = await tx.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' }, select: { id: true } });
          if (!open) throw new Error('CASH_CLOSED');
        }
        const created = await tx.order.create({
          data: {
            number: seq,
            turnoId,
            customerId, customerName: b.customerName || '', customerPhone: b.customerPhone || '',
            addressText: b.addressText || '', type: orderType,
            status: initialStatus, payment: b.payment || 'pix', changeFor: b.changeFor ? Number(b.changeFor) : null,
            subtotal, deliveryFee: fee, discount: Number(b.discount || 0), cardFee,
            total, note: b.note || '', tableId: b.tableId || null, driverId: b.driverId || null,
            source: orderSource, emitRequested: !!b.emitRequested,
            // pedido nasce SEMPRE em aberto: o "pago" so aparece quando o
            // operador marca (Pedidos > Marcar como pago / Receber) ou quando o
            // pedido e concluido. PIX automatico so fica pago quando o Mercado
            // Pago aprovar.
            paidAt: null,
            items: { create: (b.items || []).map((it: any) => ({
              productId: it.productId || '', name: it.name, qty: Math.max(1, Math.floor(Number(it.qty || 1))),
              unitPrice: Math.max(0, Number(it.unitPrice || 0)), addonsJson: JSON.stringify(it.addons || []), note: it.note || '',
            })) },
            payments: { create: cashParts.map((p) => ({ method: p.method, amount: p.amount })) },
          },
          include: { items: true },
        });
        return created;
      });
      break;
    } catch (e: any) {
      if (String(e?.message || '') === 'CASH_CLOSED') {
        return NextResponse.json(
          { error: 'Caixa fechado — abra o caixa antes de finalizar a venda.', code: 'CASH_CLOSED' },
          { status: 409 },
        );
      }
      if (e?.code === 'P2002' && tentativa < 4) continue;
      throw e;
    }
  }
  if (!pixPending) {
    await prisma.notification.create({ data: { kind: 'novo_pedido', text: `Novo pedido #${order.number} — ${order.customerName} — R$ ${total.toFixed(2)}` } }).catch(() => null);
  }

  // Deduzir estoque (ficha tecnica, combo ou bebida vinculada).
  // PIX pendente so desconta quando o pagamento for confirmado.
  if (!pixPending) {
    await adjustStockForSale((b.items || []).map((it: any) => ({ productId: it.productId, qty: Number(it.qty || 1) })), 'out').catch(() => null);
  }

  // pedido veio do QR da mesa: marca a mesa como ocupada para o painel
  if (tableOrder) {
    await prisma.tableMap.update({ where: { id: tableOrder.id }, data: { status: 'ocupada' } }).catch(() => {});
  }

  // pedidos de mesa (cardapio) pagam somente no fechamento da mesa (mesas/closeTable);
  // qualquer pedido entra no caixa apenas quando é concluído
  return NextResponse.json({ ...order, cashRegisterOpen, pixPending, trackUrl: trackUrl(order.id) });
}

export async function PATCH(req: Request) {
  const b = await lerCorpo(req);
  const prev = await prisma.order.findUnique({ where: { id: b.id }, select: { status: true, tableId: true, updatedAt: true, paidAt: true, pixStatus: true, payment: true } });
  if (!prev) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });
  const data: any = {};
  // pagamento em aberto (a receber): concluir não pode marcar como pago sozinho.
  // Se a conclusão já manda a forma escolhida (fechamento de mesa), vale ela.
  const formaFinal = b.payment !== undefined ? String(b.payment) : String(prev.payment || '');
  const pagamentoEmAberto = formaFinal.includes('em_aberto');
  // Arrastar o pedido de "Saiu pra entrega" de volta (Novos/Preparando/Pronto)
  // desfaz o despacho: o pedido deixa de ser do motoboy e sai da rota dele.
  const voltouDoDespacho = !!b.status && prev.status === 'entrega'
    && ['novo', 'confirmado', 'preparo', 'pronto'].includes(String(b.status));
  // Reabrir um pedido concluído (botão Reverter) desfaz o "pago" automático da
  // conclusão: o pedido volta a aceitar pagamento e o QR Code do PIX aparece
  // de novo (a checagem do PIX é pelo paidAt).
  const voltouDeConcluido = !!b.status && prev.status === 'concluido'
    && !['concluido', 'cancelado'].includes(String(b.status));
  if (b.status) {
    data.status = b.status;
    data.endedAt = (b.status === 'concluido' || b.status === 'cancelado') ? new Date() : null;
    // concluir = já pago: o "marcar como pago" é o passo de antes do
    // fechamento, então o pedido concluído não pode ficar em aberto no caixa
    if (b.status === 'concluido' && !prev.paidAt && !pagamentoEmAberto) {
      data.paidAt = new Date();
      if (prev.pixStatus === 'pending') data.pixStatus = 'approved';
    }
    if (voltouDeConcluido) {
      data.paidAt = null;
      if (prev.pixStatus === 'approved') data.pixStatus = 'pending';
    }
    if (voltouDoDespacho && b.driverId === undefined) data.driverId = null;
  }
  if (b.driverId !== undefined) data.driverId = b.driverId;
  // Limpar o motoboy de um pedido que já tinha saído também desfaz o despacho:
  // sem entregador ele volta para "Pronto" (a não ser que o status venha junto).
  const limpouDriver = b.driverId === null && b.status === undefined && prev.status === 'entrega';
  if (limpouDriver) {
    data.status = 'pronto';
    data.endedAt = null;
  }
  if (b.tableId !== undefined) data.tableId = b.tableId || null;
  if (b.customerName !== undefined) data.customerName = b.customerName;
  if (b.payment !== undefined) data.payment = b.payment;
  if (b.changeFor !== undefined) data.changeFor = b.changeFor;
  if (b.note !== undefined) data.note = b.note;
  if (b.discount !== undefined) data.discount = b.discount;
  if (b.printed) data.printCount = { increment: 1 }; // registra 1a impressao da comanda
  if (b.cardFee !== undefined) {
    const atual = await prisma.order.findUnique({ where: { id: b.id }, select: { subtotal: true, deliveryFee: true, discount: true } });
    if (atual) {
      const cardFee = Math.max(0, Number(b.cardFee) || 0);
      data.cardFee = cardFee;
      data.total = Math.max(0, atual.subtotal + atual.deliveryFee - atual.discount + cardFee);
    }
  }
  const order = await prisma.order.update({ where: { id: b.id }, data });
  // quando a forma de pagamento muda (ex.: fechamento de mesa), as parcelas
  // gravadas no pedido precisam acompanhar — senão o relatório por forma de
  // pagamento mostra a forma escolhida no site, não a que foi realmente paga.
  if (b.payment !== undefined) {
    const cashTotal = Math.max(0, Math.round((Number(order.total || 0) - Number(order.cardFee || 0)) * 100) / 100);
    const parts = parsePayments(String(order.payment || 'pix'), cashTotal);
    await prisma.payment.deleteMany({ where: { orderId: order.id } });
    await prisma.payment.createMany({ data: parts.map((p) => ({ orderId: order.id, method: p.method, amount: p.amount })) });
  }

  // Reabrir um concluido tambem tira a venda do caixa aberto (o pedido voltou
  // a ficar em aberto; ao receber/concluir de novo a venda e lancada outra vez).
  if (voltouDeConcluido) {
    const openReg = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (openReg) await prisma.cashMovement.deleteMany({ where: { orderId: order.id, registerId: openReg.id, kind: 'venda' } });
  }

  // caixa: concluir garante a venda; trocar a forma de pagamento atualiza o movimento
  const concluindo = b.status === 'concluido' && prev.status !== 'concluido';
  if ((b.status === 'concluido' || b.payment !== undefined) && b.status !== 'cancelado') {
    await syncOrderMoney(order.id, order.number, order.total, concluindo);
  }
  // sinal para a tela avisar quando o pedido concluido nao entrou no caixa
  let cashLaunch: string | undefined;
  if (b.status === 'concluido') {
    const anyMv = await prisma.cashMovement.count({ where: { orderId: order.id, kind: 'venda' } });
    if (anyMv > 0) cashLaunch = 'ok';
    else {
      const abertos = await prisma.cashRegister.count({ where: { status: 'aberto' } });
      cashLaunch = abertos > 0 ? 'fora_turno' : 'sem_caixa';
    }
  }
  if (b.status === 'cancelado') {
    await prisma.notification.create({ data: { kind: 'cancelado', text: `Pedido #${order.number} cancelado` } });
    const items = await prisma.orderItem.findMany({ where: { orderId: order.id } });
    await adjustStockForSale(items.map((it: any) => ({ productId: it.productId, qty: it.qty })), 'in').catch(() => null);
    // estorna a venda do caixa (so no caixa aberto; caixa fechado nao pode ser alterado).
    // O troco em PIX ligado ao pedido volta junto (senao o PIX ficaria descontado
    // e o dinheiro na gaveta sem a venda).
    const openReg = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' } });
    if (openReg) await prisma.cashMovement.deleteMany({ where: { orderId: order.id, kind: { in: ['venda', 'troco'] }, registerId: openReg.id } });
  }
  // mesa: pagar/cancelar o ultimo pedido libera a mesa; reativar volta a ocupar
  if (b.status && b.status !== prev.status && order.tableId) {
    if (b.status === 'concluido' || b.status === 'cancelado') {
      const restam = await prisma.order.count({ where: { tableId: order.tableId, id: { not: order.id }, status: { notIn: ['concluido', 'cancelado'] } } });
      if (restam === 0) await prisma.tableMap.update({ where: { id: order.tableId }, data: { status: 'livre' } }).catch(() => {});
    } else if (prev.status === 'concluido' || prev.status === 'cancelado') {
      await prisma.tableMap.update({ where: { id: order.tableId }, data: { status: 'ocupada' } }).catch(() => {});
    }
  }
  // transferencia de mesa: origem fica livre quando nao sobra pedido aberto e destino volta a ocupar
  if (b.tableId !== undefined && (order.tableId || '') !== (prev.tableId || '')) {
    if (prev.tableId) {
      const restam = await prisma.order.count({ where: { tableId: prev.tableId, id: { not: order.id }, status: { notIn: ['concluido', 'cancelado'] } } });
      if (restam === 0) await prisma.tableMap.update({ where: { id: prev.tableId }, data: { status: 'livre' } }).catch(() => {});
    }
    if (order.tableId && !['concluido', 'cancelado'].includes(order.status)) {
      await prisma.tableMap.update({ where: { id: order.tableId }, data: { status: 'ocupada' } }).catch(() => {});
    }
  }
  if (b.status === 'pronto')
    await prisma.notification.create({ data: { kind: 'pronto', text: `Pedido #${order.number} pronto` } });
  // Desfez o despacho: apaga a hora de saída e a marcação de entregue do
  // motoboy, senão a rota/histórico dele continua contando esse pedido.
  if (voltouDoDespacho || limpouDriver) {
    await prisma.setting
      .deleteMany({ where: { key: { in: [`saiu:${b.id}`, `entregue:${b.id}`] } } })
      .catch(() => {});
  }
  // Tempo de entrega: guarda a hora em que o pedido saiu para entrega (Setting,
  // sem migração) e devolve quantos minutos levou ao marcar como entregue.
  const saiuKey = `saiu:${b.id}`;
  let deliveryMinutes: number | undefined;
  if (b.status === 'entrega' && prev.status !== 'entrega') {
    const value = new Date().toISOString();
    await prisma.setting.upsert({
      where: { key: saiuKey },
      update: { value },
      create: { key: saiuKey, value },
    }).catch(() => {});
  }
  if (b.status === 'concluido' && prev.status === 'entrega') {
    const row = await prisma.setting.findUnique({ where: { key: saiuKey } }).catch(() => null);
    // pedido despachado antes desta versão não tem a hora salva: usa a última
    // atualização como aproximação
    const saiu = row?.value ? new Date(row.value) : prev.updatedAt;
    const ms = Date.now() - saiu.getTime();
    if (Number.isFinite(ms) && ms >= 0 && ms <= 12 * 60 * 60 * 1000) deliveryMinutes = Math.round(ms / 60000);
    await prisma.setting.deleteMany({ where: { key: saiuKey } }).catch(() => {});
  }
  // Entregador marcou a entrega: o pedido NÃO vira concluído, porque o
  // dinheiro só volta depois. Ele ganha a marca "entregue" e continua na lista
  // do entregador e na coluna "Saiu pra entrega" até o operador concluir.
  if (b.delivered === true) {
    const row = await prisma.setting.findUnique({ where: { key: saiuKey } }).catch(() => null);
    const saiu = row?.value ? new Date(row.value) : prev.updatedAt;
    const ms = Date.now() - saiu.getTime();
    if (Number.isFinite(ms) && ms >= 0 && ms <= 12 * 60 * 60 * 1000) deliveryMinutes = Math.round(ms / 60000);
    const value = new Date().toISOString();
    await prisma.setting.upsert({
      where: { key: `entregue:${b.id}` },
      update: { value },
      create: { key: `entregue:${b.id}`, value },
    }).catch(() => {});
  }
  if (b.status === 'cancelado') {
    await prisma.setting.deleteMany({ where: { key: { in: [saiuKey, `entregue:${b.id}`] } } }).catch(() => {});
  }
  return NextResponse.json({ ...order, ...(cashLaunch ? { cashLaunch } : {}), ...(deliveryMinutes !== undefined ? { deliveryMinutes } : {}) });
}
