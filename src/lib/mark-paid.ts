import { prisma } from '@/lib/db';
import { cancelPixPayment, getPixConfig, syncPixOrder } from '@/lib/pix';
import { parsePayments } from '@/lib/payments';
import { notaComMoeda, notaSemMoeda } from '@/lib/moeda-nota';

// Marca um pedido como pago na mao (conferencia humana): usado no botao
// "Marcar pago" de Pedidos e no PIX manual. Nao cria cobranca nenhuma e nao
// cobra taxa: registra o valor da venda no caixa aberto e fecha o pagamento.
// Pedido ainda nao pago e nao concluido NAO entra no caixa — fica como
// "A Receber" no Caixa.
//
// Pagamento dividido ("pix:20,dinheiro:38") tambem pode ser confirmado: cada
// parte entra no caixa na sua forma, sem duplicar a venda.

export const MANUAL_METHODS = ['dinheiro', 'pix', 'debito', 'credito'];

export type MarkPaidResult = {
  ok: boolean;
  alreadyPaid?: boolean;
  amount?: number;
  number?: number;
  method?: string;
  error?: string;
  status?: number;
};

export type UnmarkPaidResult = {
  ok: boolean;
  alreadyUnpaid?: boolean;
  number?: number;
  removed?: number;
  error?: string;
  status?: number;
};

function saleValue(order: any) {
  return Math.round(Math.max(0, Number(order.subtotal || 0) + Number(order.deliveryFee || 0) - Number(order.discount || 0)) * 100) / 100;
}

// Câmbio ($U por R$ 1) salvo em Configurações (Setting "moedaUyu").
async function uyuRate(): Promise<number> {
  try {
    const s = await prisma.setting.findUnique({ where: { key: 'moedaUyu' } });
    const n = Number(JSON.parse(s?.value || '{}')?.uyuPorReal);
    if (Number.isFinite(n) && n > 0) return Math.min(1000, Math.max(0.01, Math.round(n * 100) / 100));
  } catch {}
  return 10;
}

export async function markOrderPaid(orderId: string, rawMethod: string, rawMoeda?: string): Promise<MarkPaidResult> {
  const method = MANUAL_METHODS.includes(String(rawMethod || '')) ? String(rawMethod) : '';
  const order = await prisma.order.findUnique({ where: { id: orderId } }).catch(() => null);
  if (!order) return { ok: false, error: 'Pedido nao encontrado', status: 404 };
  if (order.paidAt) return { ok: true, alreadyPaid: true, number: order.number, amount: Number(order.total || 0) };

  const rawPayStr = String(order.payment || '');
  // Pedido dividido com parte "em_aberto" (ex.: "em_aberto:90,dinheiro:1"):
  // ao receber, a parte em aberto entra na forma escolhida pelo operador
  // (PIX, dinheiro, débito ou crédito) e a forma do pedido é limpa — nunca
  // grava "em_aberto" nos pagamentos nem no caixa.
  const formaEmAberto = method || 'dinheiro';
  const payStr = rawPayStr
    .split(',')
    .map((part) => {
      const p = part.trim();
      if (!p) return '';
      const i = p.lastIndexOf(':');
      const nome = (i > 0 ? p.slice(0, i) : p).trim();
      if (nome === 'em_aberto') return i > 0 ? `${formaEmAberto}${p.slice(i)}` : formaEmAberto;
      return p;
    })
    .filter(Boolean)
    .join(',');
  const split = payStr.includes(',');
  const saleTotal = saleValue(order);
  const splitParts = split ? parsePayments(payStr, saleTotal) : [];
  if (split && splitParts.length === 0) {
    return { ok: false, error: 'Pedido com pagamento dividido sem valores — ajuste pelo Editar pedido', status: 400 };
  }

  const pay = split ? 'dividido' : (method || (MANUAL_METHODS.includes(payStr) ? payStr : 'dinheiro'));

  // confere o Mercado Pago antes: pode ter caido enquanto o operador olhava
  if (!split && order.pixPaymentId) {
    const r = await syncPixOrder(order.id).catch(() => null);
    if (r?.status === 'approved') {
      return { ok: true, alreadyPaid: true, number: order.number, amount: Number(order.total || 0) };
    }
    const cfg = await getPixConfig(false, true).catch(() => null);
    if (cfg && order.pixPaymentId) await cancelPixPayment(cfg, order.pixPaymentId).catch(() => {});
  }

  // valor que entrou de verdade: sem a taxa do cartao (ela e da maquininha).
  // Se o pagamento nao e cartao, a taxa do cartao sai do pedido.
  const isCard = pay === 'debito' || pay === 'credito';
  const amount = split
    ? saleTotal
    : Math.round(Math.max(0, isCard ? Number(order.total || 0) - Number(order.cardFee || 0) : saleTotal) * 100) / 100;
  const total = split
    ? saleTotal
    : Math.round(Math.max(0, isCard ? Number(order.total || 0) : saleTotal) * 100) / 100;
  if (!(total > 0)) return { ok: false, error: 'Pedido sem valor', status: 400 };

  // em que moeda o dinheiro entrou de verdade (fronteira: real ou peso). Fica
  // gravado no marcador da observação, que é o que o caixa usa para separar a
  // gaveta. Vale só para a parte em dinheiro; pix/cartão são sempre em reais.
  const moedaEscolhida = rawMoeda === 'UYU' || rawMoeda === 'BRL' ? rawMoeda : '';
  const cashBrl = split
    ? splitParts.filter((p) => p.method === 'dinheiro').reduce((s, p) => s + p.amount, 0)
    : (pay === 'dinheiro' ? amount : 0);
  let notaFinal = String(order.note || '');
  if (moedaEscolhida === 'UYU' && cashBrl > 0) {
    const rate = await uyuRate();
    notaFinal = notaComMoeda(notaFinal, Math.round(cashBrl * rate * 100) / 100, rate);
  } else if (moedaEscolhida === 'BRL') {
    notaFinal = notaSemMoeda(notaFinal);
  }

  const rest = await prisma.restaurant.findUnique({ where: { id: 'single' }, select: { autoAccept: true } }).catch(() => null);
  const target = order.source === 'cardapio' && rest?.autoAccept ? 'confirmado' : 'novo';
  const reason = order.source === 'pdv' ? `PDV #${order.number}` : `Pedido #${order.number}`;
  const wasPending = ['aguardando_pagamento', 'cancelado'].includes(String(order.status || ''));
  const openNow = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' }, select: { id: true } });
  const open = openNow?.id ? openNow : (order.pixRegisterId ? { id: order.pixRegisterId } : null);

  let done = false;
  await prisma.$transaction(async (tx) => {
    const upd = await tx.order.updateMany({
      where: { id: order.id, paidAt: null },
      data: {
        paidAt: new Date(),
        ...(split ? (payStr !== rawPayStr ? { payment: payStr } : {}) : { payment: pay }),
        cardFee: split ? Number(order.cardFee || 0) : (isCard ? Number(order.cardFee || 0) : 0),
        total,
        note: notaFinal,
        pixStatus: 'approved',
        pixQr: null,
        pixQrImage: null,
        pixExpiresAt: null,
        ...(wasPending ? { status: target } : {}),
      },
    });
    if (!upd.count) return;
    done = true;

    // pedido que nasceu aguardando pagamento (ou foi cancelado) nao baixou
    // o estoque de bebidas ainda
    if (wasPending) {
      const items = await tx.orderItem.findMany({ where: { orderId: order.id }, select: { productId: true, qty: true } });
      for (const it of items) {
        if (!it.productId) continue;
        const prod = await tx.product.findUnique({ where: { id: it.productId }, select: { inventoryItemId: true } });
        if (prod?.inventoryItemId) {
          await tx.inventoryItem.update({ where: { id: prod.inventoryItemId }, data: { qty: { decrement: it.qty } } });
        }
      }
    }

    await tx.payment.deleteMany({ where: { orderId: order.id } });
    if (split) {
      await tx.payment.createMany({ data: splitParts.map((p) => ({ orderId: order.id, method: p.method, amount: p.amount })) });
    } else {
      await tx.payment.create({ data: { orderId: order.id, method: pay, amount } });
    }

    if (open?.id) {
      const inOpen = await tx.cashMovement.count({ where: { orderId: order.id, kind: 'venda', registerId: open.id } });
      const anywhere = await tx.cashMovement.count({ where: { orderId: order.id, kind: 'venda' } });
      if (split) {
        // uma venda por pedido, uma linha por forma de pagamento
        if (inOpen > 0) await tx.cashMovement.deleteMany({ where: { orderId: order.id, kind: 'venda', registerId: open.id } });
        if (inOpen > 0 || !anywhere) {
          for (const p of splitParts) {
            await tx.cashMovement.create({ data: { registerId: open.id, kind: 'venda', method: p.method, amount: p.amount, reason, orderId: order.id } });
          }
        }
      } else if (inOpen > 0) {
        await tx.cashMovement.updateMany({ where: { orderId: order.id, kind: 'venda', registerId: open.id }, data: { method: pay, amount } });
      } else if (!anywhere) {
        await tx.cashMovement.create({ data: { registerId: open.id, kind: 'venda', method: pay, amount, reason, orderId: order.id } });
      }
    }

    if (order.tableId) {
      await tx.tableMap.update({ where: { id: order.tableId }, data: { status: 'ocupada' } }).catch(() => {});
    }

    await tx.notification.create({
      data: { kind: 'pagamento', text: `Pagamento confirmado manualmente (${pay}) — ${reason} — R$ ${amount.toFixed(2)}` },
    });
  });

  if (!done) return { ok: true, alreadyPaid: true, number: order.number, amount: Number(order.total || 0) };
  if (!open?.id) {
    await prisma.notification.create({
      data: { kind: 'pagamento', text: `Pagamento confirmado com o caixa fechado — ${reason} — R$ ${amount.toFixed(2)} (lancar manualmente)` },
    }).catch(() => {});
  }

  return { ok: true, amount, number: order.number, method: pay };
}

// Desfaz o pagamento confirmado na mao: o pedido volta a ficar em aberto
// (sem paidAt), o botao/QR do PIX aparece de novo e a venda sai do caixa
// aberto. Se a venda ja entrou em um caixa fechado, nao mexe no fechamento.
export async function unmarkOrderPaid(orderId: string): Promise<UnmarkPaidResult> {
  const order = await prisma.order.findUnique({ where: { id: orderId } }).catch(() => null);
  if (!order) return { ok: false, error: 'Pedido nao encontrado', status: 404 };
  if (!order.paidAt) return { ok: true, alreadyUnpaid: true, number: order.number };

  const open = await prisma.cashRegister.findFirst({ where: { status: 'aberto' }, orderBy: { openedAt: 'desc' }, select: { id: true } });
  const emCaixaFechado = await prisma.cashMovement.findFirst({
    where: { orderId: order.id, kind: 'venda', ...(open?.id ? { registerId: { not: open.id } } : {}) },
    select: { id: true },
  }).catch(() => null);
  if (emCaixaFechado) {
    return { ok: false, error: 'A venda deste pedido ja entrou em um caixa fechado — nao e possivel desfazer o pagamento.', status: 400 };
  }

  const tinhaPix = String(order.payment || '').split(',').some((p) => p.split(':')[0].trim() === 'pix');
  const reabrirPix = order.pixStatus === 'approved' || tinhaPix;
  let removed = 0;
  let done = false;
  await prisma.$transaction(async (tx) => {
    const upd = await tx.order.updateMany({
      where: { id: order.id, paidAt: { not: null } },
      data: {
        paidAt: null,
        ...(reabrirPix ? { pixStatus: 'pending' } : {}),
        pixQr: null,
        pixQrImage: null,
        pixExpiresAt: null,
        ...(order.pixPaymentId ? { pixPaymentId: null } : {}),
      },
    });
    if (!upd.count) return;
    done = true;
    if (open?.id) {
      const del = await tx.cashMovement.deleteMany({
        where: { orderId: order.id, registerId: open.id, kind: { in: ['venda', 'troco'] } },
      });
      removed = del.count;
    }
    await tx.notification.create({
      data: { kind: 'pagamento', text: `Pagamento desfeito manualmente — Pedido #${order.number}` },
    });
  });

  if (!done) return { ok: true, alreadyUnpaid: true, number: order.number };
  return { ok: true, number: order.number, removed };
}

export function methodLabel(m: string) {
  return m === 'dinheiro' ? 'Dinheiro' : m === 'pix' ? 'PIX' : m === 'debito' ? 'Débito' : m === 'credito' ? 'Crédito' : 'Dividido';
}
