import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';

export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { staticPixPayload } from '@/lib/pix-static';
import { pixPartOf } from '@/lib/payments';

// PIX manual do painel: gera um "copia e cola" normal, com o valor cobrado,
// direto na chave da loja. Sem Mercado Pago, sem taxa e sem webhook.
// A confirmacao do recebimento fica com o operador (POST /api/orders/paid).
//
// - { orderId }            -> valor do pedido (ou so a parte PIX, se dividido)
// - { amount }             -> valor avulso (PDV mostra o QR antes de finalizar)
//
// O cardapio publico tambem usa esta rota (sem sessao) logo depois de criar o
// pedido: manda so o orderId e recebe o QR com o valor exato. Sem sessao o
// acesso fica limitado a pedidos do cardapio, cujo id e um cuid nao enumeravel.

function orderValue(order: any) {
  return Math.round(Math.max(0, Number(order.subtotal || 0) + Number(order.deliveryFee || 0) - Number(order.discount || 0)) * 100) / 100;
}

const hits = new Map<string, number[]>();
function rateLimited(ip: string, max = 20, windowMs = 60_000) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}
function clientIp(req: Request) {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'anon';
}

export async function POST(req: Request) {
  const sess = await getSession();

  let b: any = {};
  try { b = await lerCorpo(req); } catch { return NextResponse.json({ error: 'Dados invalidos' }, { status: 400 }); }
  const orderId = String(b?.orderId || '');
  const publicOrder = !sess;
  if (publicOrder && !orderId) return NextResponse.json({ error: 'Sessao expirada' }, { status: 401 });
  if (publicOrder && rateLimited(clientIp(req))) {
    return NextResponse.json({ error: 'Muitas tentativas - aguarde um instante' }, { status: 429 });
  }

  const rest = await prisma.restaurant.findUnique({ where: { id: 'single' } }).catch(() => null);
  const key = String(rest?.pixKey || '').trim();
  if (!key) return NextResponse.json({ error: 'Cadastre a chave PIX em Configuracoes' }, { status: 400 });
  const merchant = rest?.name || 'Rincao Lanches';

  // PDV: QR do valor antes de finalizar a venda (sem pedido criado ainda)
  if (!orderId) {
    const amount = Math.round(Math.max(0, Number(b?.amount) || 0) * 100) / 100;
    if (!(amount > 0)) return NextResponse.json({ error: 'Valor do PIX invalido' }, { status: 400 });
    const txid = `PDV${Date.now().toString(36).toUpperCase()}`;
    try {
      const payload = staticPixPayload({ key, amount, merchant, city: rest?.address, txid });
      return NextResponse.json({ total: amount, payload, key, merchant, pdv: true });
    } catch (e: any) {
      return NextResponse.json({ error: e?.message || 'Nao foi possivel gerar o PIX' }, { status: 400 });
    }
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } }).catch(() => null);
  if (!order) return NextResponse.json({ error: 'Pedido nao encontrado' }, { status: 404 });
  // sem sessao so libera pedido do cardapio (PDV/mesa continuam internos)
  if (publicOrder && order.source !== 'cardapio') {
    return NextResponse.json({ error: 'Pedido nao encontrado' }, { status: 404 });
  }
  if (order.status === 'cancelado') return NextResponse.json({ error: 'Pedido cancelado' }, { status: 400 });
  if (order.paidAt) return NextResponse.json({ error: 'Pedido ja pago', status: 'approved' }, { status: 409 });

  const orderTotal = orderValue(order);
  if (!(orderTotal > 0)) return NextResponse.json({ error: 'Pedido sem valor' }, { status: 400 });

  // pagamento dividido: cobra so a parte em PIX (ex.: "pix:20,dinheiro:38" -> 20)
  const split = String(order.payment || '').includes(',');
  const amount = split ? pixPartOf(String(order.payment), orderTotal) : orderTotal;
  if (!(amount > 0)) {
    return NextResponse.json({ error: 'Este pedido nao tem parte em PIX' }, { status: 400 });
  }

  let payload = '';
  try {
    payload = staticPixPayload({
      key,
      amount,
      merchant,
      city: rest?.address,
      txid: `PEDIDO${order.number}`,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Nao foi possivel gerar o PIX' }, { status: 400 });
  }

  return NextResponse.json({
    orderId: order.id,
    number: order.number,
    total: amount,
    orderTotal,
    split,
    payload,
    key,
    merchant,
  });
}
