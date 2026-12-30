import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';

export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/db';
import { phoneKey } from '@/lib/phone';

const somenteDigitos = (s: any) => String(s ?? '').replace(/\D/g, '');
const normalizarNome = (s: any) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const ENDERECO_LIXE = /^(retirada|consumo|balcao|balcão|pdv|local|mesa\b)/i;
const NOME_LIXE = /^(pdv|cliente|consumo.*|retirada|local|balcao|balcão|mesa\b.*|teste?)$/i;

// Lista leve usada pelo autocomplete do PDV: todos os clientes cadastrados
// (sem o limite de 200 do CRM, que escondia clientes antigos) + os nomes
// digitados em pedidos antigos sem telefone/CPF, que nunca viraram cadastro.
async function sugestoesPdv() {
  // consultas em fila (uma conexão por vez): o banco compartilhado limita o
  // número de sessões simultâneas
  const customers = await prisma.customer.findMany({
    select: {
      id: true, name: true, phone: true, cpf: true, street: true, number: true, complement: true, district: true,
      orders: { where: { type: 'entrega' }, select: { addressText: true }, orderBy: { createdAt: 'desc' }, take: 5 },
    },
  });
  const ultimosPorCliente = await prisma.order.groupBy({ by: ['customerId'], where: { customerId: { not: null } }, _max: { createdAt: true } });
  const pedidosAvulsos = await prisma.order.findMany({
    where: { customerId: null, customerName: { not: '' } },
    select: { customerName: true, customerPhone: true, addressText: true, type: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: 5000,
  });
  // nomes antigos usados nos pedidos de cada cliente (ex.: apelido, nome do
  // cônjuge ou variação de grafia): continuam encontráveis na busca do PDV
  // mesmo depois de cadastros repetidos terem sido unificados pelo telefone.
  const nomesDosPedidos = await prisma.order.findMany({
    where: { customerId: { not: null }, customerName: { not: '' } },
    select: { customerId: true, customerName: true },
    orderBy: { createdAt: 'desc' },
    take: 5000,
  });
  const aliasesPorCliente = new Map<string, string[]>();
  for (const o of nomesDosPedidos) {
    const nome = String(o.customerName || '').trim().replace(/\s+/g, ' ');
    const chave = normalizarNome(nome);
    if (!o.customerId || !chave || chave.length < 2 || NOME_LIXE.test(nome) || !/[a-zà-ÿ]/i.test(nome) || /^[+\d\s()-]+$/.test(nome)) continue;
    const arr = aliasesPorCliente.get(o.customerId) || [];
    if (!arr.some((a) => normalizarNome(a) === chave)) arr.push(nome);
    aliasesPorCliente.set(o.customerId, arr);
  }
  const ultimo = new Map<string, number>();
  for (const g of ultimosPorCliente) {
    if (g.customerId) ultimo.set(g.customerId, new Date(g._max.createdAt || 0).getTime());
  }
  const sugestoes: any[] = customers.map((c) => {
    const endereco = (c.orders || []).map((o) => String(o.addressText || '').trim()).find((t) => t && !ENDERECO_LIXE.test(t)) || '';
    const nomeNorm = normalizarNome(c.name);
    const aliases = (aliasesPorCliente.get(c.id) || []).filter((a) => normalizarNome(a) !== nomeNorm).slice(0, 8);
    return {
      id: c.id, name: c.name, phone: c.phone, cpf: c.cpf || '',
      street: c.street, number: c.number, complement: c.complement, district: c.district,
      lastAddress: endereco, lastOrder: ultimo.get(c.id) || 0, aliases,
    };
  });
  const nomesCadastrados = new Set<string>();
  for (const c of customers) nomesCadastrados.add(normalizarNome(c.name));
  for (const arr of aliasesPorCliente.values()) for (const a of arr) nomesCadastrados.add(normalizarNome(a));
  const vistos = new Set<string>();
  for (const o of pedidosAvulsos) {
    const nome = String(o.customerName || '').trim().replace(/\s+/g, ' ');
    const chave = normalizarNome(nome);
    if (!chave || chave.length < 2 || NOME_LIXE.test(nome) || !/[a-zà-ÿ]/i.test(nome)) continue;
    if (nomesCadastrados.has(chave) || vistos.has(chave)) continue;
    vistos.add(chave);
    const endereco = o.type === 'entrega' ? String(o.addressText || '').trim() : '';
    sugestoes.push({
      id: `pedido:${chave}`, name: nome, phone: String(o.customerPhone || ''), cpf: '',
      street: '', number: '', complement: '', district: '',
      lastAddress: endereco && !ENDERECO_LIXE.test(endereco) ? endereco : '',
      lastOrder: new Date(o.createdAt).getTime(),
    });
  }
  sugestoes.sort((a, b) => (b.lastOrder || 0) - (a.lastOrder || 0));
  return NextResponse.json({ customers: sugestoes });
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  if (sp.get('lite') === '1') return sugestoesPdv();
  const q = sp.get('q') || '';
  const qDigits = q.replace(/\D/g, '');
  const customers = await prisma.customer.findMany({
    where: q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q } },
            { orders: { some: { customerName: { contains: q, mode: 'insensitive' } } } },
            ...(qDigits.length >= 4 ? [{ phone: { contains: qDigits } }, { cpf: { contains: qDigits } }] : []),
          ],
        }
      : {},
    include: { orders: { orderBy: { createdAt: 'desc' }, include: { items: true } } },
    orderBy: { createdAt: 'desc' }, take: 2000,
  });
  const enriched = customers.map((c) => {
    const validOrders = c.orders.filter((o) => o.status !== 'cancelado' && o.status !== 'aguardando_pagamento');
    const totalSpent = validOrders.reduce((s, o) => s + o.total, 0);
    const orderCount = validOrders.length;
    const freqMap: Record<string, number> = {};
    validOrders.forEach((o) => { o.items.forEach((it) => { freqMap[it.name] = (freqMap[it.name] || 0) + it.qty; }); });
    const favProducts = Object.entries(freqMap).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, qty]) => ({ name, qty }));
    const last5 = validOrders.slice(0, 5);
    const daysBetween = validOrders.length >= 2 ? (new Date(validOrders[0].createdAt).getTime() - new Date(validOrders[validOrders.length - 1].createdAt).getTime()) / (1000 * 60 * 60 * 24) : 0;
    const avgDaysBetween = orderCount >= 2 && daysBetween > 0 ? daysBetween / (orderCount - 1) : null;
    const daysSinceLast = validOrders.length ? (Date.now() - new Date(validOrders[0].createdAt).getTime()) / (1000 * 60 * 60 * 24) : null;
    let autoTier = 'novo';
    if (orderCount >= 20 || totalSpent >= 1000) autoTier = 'vip';
    else if (orderCount >= 5 || totalSpent >= 200) autoTier = 'regular';
    else if (orderCount >= 2) autoTier = 'recorrente';
    const tier = c.tier || autoTier;
    // nomes antigos usados nos pedidos deste cliente (apelidos, cônjuge, variações)
    const nomeNorm = normalizarNome(c.name);
    const aliasesVistos = new Set<string>([nomeNorm]);
    const aliases: string[] = [];
    for (const o of c.orders) {
      const nome = String(o.customerName || '').trim().replace(/\s+/g, ' ');
      const chave = normalizarNome(nome);
      if (!chave || chave.length < 2 || aliasesVistos.has(chave) || NOME_LIXE.test(nome) || !/[a-zà-ÿ]/i.test(nome) || /^[+\d\s()-]+$/.test(nome)) continue;
      aliasesVistos.add(chave);
      aliases.push(nome);
      if (aliases.length >= 8) break;
    }
    return {
      id: c.id, name: c.name, phone: c.phone, cpf: c.cpf || '', street: c.street, number: c.number, district: c.district, complement: c.complement, aliases,
      lastAddress: validOrders.find((o) => o.type === 'entrega' && String(o.addressText || '').trim() && !/^(retirada|consumo|balc)/i.test(String(o.addressText).trim()))?.addressText || '',
      createdAt: c.createdAt, orderCount, totalSpent, lastOrder: c.orders[0]?.createdAt || null,
      ticketMedio: orderCount ? totalSpent / orderCount : 0,
      favProducts, last5Orders: last5.map((o) => ({ number: o.number, total: o.total, date: o.createdAt, type: o.type, payment: o.payment })),
      avgDaysBetween: avgDaysBetween ? Math.round(avgDaysBetween) : null,
      daysSinceLast: daysSinceLast !== null ? Math.round(daysSinceLast) : null,
      tier,
    };
  });
  const totalClients = enriched.length;
  const totalRevenue = enriched.reduce((s, c) => s + c.totalSpent, 0);
  const avgTicket = totalClients ? totalRevenue / enriched.filter((c) => c.orderCount > 0).length : 0;
  const vipCount = enriched.filter((c) => c.tier === 'vip').length;
  return NextResponse.json({ customers: enriched, stats: { totalClients, totalRevenue, avgTicket, vipCount } });
}

export async function PATCH(req: Request) {
  const b = await lerCorpo(req);
  if (!b.id) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const data: any = {};
  if (b.tier !== undefined) data.tier = b.tier;
  // documento do cliente: CPF (11), CNPJ (14) ou vazio para limpar
  if (b.cpf !== undefined) {
    const doc = String(b.cpf).replace(/\D/g, '');
    if (doc.length === 0 || doc.length === 11 || doc.length === 14) data.cpf = doc;
  }
  if (b.name !== undefined) data.name = b.name;
  if (b.phone !== undefined) {
    const phone = phoneKey(b.phone);
    if (!phone) return NextResponse.json({ error: 'Telefone inválido' }, { status: 400 });
    data.phone = phone;
    const outro = await prisma.customer.findUnique({ where: { phone } }).catch(() => null);
    if (outro && outro.id !== b.id) return NextResponse.json({ error: 'Já existe um cliente cadastrado com este telefone' }, { status: 409 });
  }
  if (b.street !== undefined) data.street = b.street;
  if (b.number !== undefined) data.number = b.number;
  if (b.complement !== undefined) data.complement = b.complement;
  if (b.district !== undefined) data.district = b.district;
  const customer = await prisma.customer.update({ where: { id: b.id }, data });
  return NextResponse.json(customer);
}
