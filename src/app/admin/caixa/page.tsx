'use client';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { BRL, cashReceiptText, playCashSound, printReceiptText, receiptText, showToast, notaVisivel } from '@/lib/utils';
import { moedaDaNota, pesosDoTexto, formatarPesoUruguaio } from '@/lib/moeda-nota';
import {
  DollarSign, Lock, Unlock, ArrowDownCircle, ArrowUpCircle, History,
  Smartphone, Banknote, CreditCard, AlertTriangle, CheckCircle2, X,
  TrendingUp, TrendingDown, Wallet, Receipt, ChevronDown, ChevronUp,
  Minus, Plus, Calculator, XCircle, Clock, Check, ArrowUpRight, RefreshCw, Archive, Printer, Bike, HandCoins, Coins
} from 'lucide-react';

const PAYMENT_METHODS = [
  { id: 'pix', label: 'PIX', icon: Smartphone, color: '#22c55e' },
  { id: 'dinheiro', label: 'Dinheiro', icon: Banknote, color: '#f59e0b' },
  { id: 'debito', label: 'Débito', icon: CreditCard, color: '#3b82f6' },
  { id: 'credito', label: 'Crédito', icon: CreditCard, color: '#8b5cf6' },
];

const MOVEMENT_TYPES = [
  { id: 'sangria', label: 'Sangria', icon: Minus, color: '#ef4444', desc: 'Retirada de dinheiro do caixa' },
  { id: 'suprimento', label: 'Suprimento', icon: Plus, color: '#22c55e', desc: 'Adição de dinheiro ao caixa' },
  { id: 'troco', label: 'Troco', icon: HandCoins, color: '#f59e0b', desc: 'Troco devolvido: em PIX, o dinheiro fica na gaveta' },
];

// Movimentações manuais só fazem sentido em dinheiro ou PIX.
const MOVEMENT_METHODS = [
  { id: 'dinheiro', label: 'Dinheiro', icon: Banknote, color: '#f59e0b' },
  { id: 'pix', label: 'PIX', icon: Smartphone, color: '#22c55e' },
];

// Conferência obrigatória antes de abrir o caixa.
const OPEN_CHECKS = [
  { id: 'fundo', label: 'Fundo de troco conferido (reais e pesos)' },
  { id: 'impressora', label: 'Impressora testada' },
  { id: 'terminal', label: 'Maquininha / terminal pronta' },
];

// Separa o pagamento de uma movimentacao em partes por forma de pagamento.
// "pix:20,dinheiro:30" -> [{ method:'pix', amount:20 }, { method:'dinheiro', amount:30 }]
// "pix" (sem valor) -> [{ method:'pix', amount: <valor da movimentacao> }]
function methodParts(m: any): { method: string; amount: number }[] {
  const amount = Number(m.amount || 0);
  const raw = String(m.method || 'outro');
  const parts = raw.split(',').map((s: string) => s.trim()).filter(Boolean);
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
  let diff = Math.round((amount - sum) * 100) / 100;
  if (diff < 0) {
    for (let i = parsed.length - 1; i >= 0 && diff < -0.005; i--) {
      const take = Math.min(parsed[i].amount, Math.round(-diff * 100) / 100);
      parsed[i].amount = Math.round((parsed[i].amount - take) * 100) / 100;
      diff = Math.round((diff + take) * 100) / 100;
    }
  } else if (diff > 0.005 && parsed.length) {
    parsed[parsed.length - 1].amount = Math.round((parsed[parsed.length - 1].amount + diff) * 100) / 100;
  }
  return parsed.filter((x) => x.amount > 0);
}

function extraMethods(byMethod: Record<string, number>) {
  return Object.entries(byMethod).filter(([k]) => !PAYMENT_METHODS.some((p) => p.id === k));
}

// Nome legível da forma de pagamento, inclusive pagamentos divididos
// ("dinheiro:30,pix:48" -> "Dinheiro + PIX").
function methodLabelOf(raw: string): string {
  const names: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'PIX', debito: 'Débito', credito: 'Crédito' };
  const labels: string[] = [];
  for (const p of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const i = p.lastIndexOf(':');
    const key = i > 0 ? p.slice(0, i) : p;
    const label = names[key] || key;
    if (!labels.includes(label)) labels.push(label);
  }
  return labels.join(' + ');
}

// Sangrias e suprimentos lançados manualmente (com justificativa), em ordem.
function justifiedMovements(movs: any[]) {
  return (movs || [])
    .filter((m: any) => ['sangria', 'saida', 'suprimento', 'entrada'].includes(m.kind))
    .slice()
    .sort((a: any, b: any) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
}

// Identifica o motoboy que de fato fez a entrega. O entregador genérico
// "Ponto" recebe no pedido o nome real em "Motoboy: Fulano" (anotação do
// despacho), então cada nome vira um grupo próprio para pagar no caixa.
// O nome é normalizado (espaços e maiúsculas/minúsculas): na correria
// "seba", "Seba" e "SEBA" são o mesmo motoboy.
function driverNameKey(name: string) {
  return String(name || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('pt-BR');
}

// Mantém a grafia mais legível: prefere "Seba" a "seba"/"SEBA".
function betterDriverName(current: string, candidate: string) {
  const cur = String(current || '').replace(/\s+/g, ' ').trim();
  const cand = String(candidate || '').replace(/\s+/g, ' ').trim();
  if (!cur) return cand;
  if (!cand) return cur;
  const curLower = cur === cur.toLocaleLowerCase('pt-BR');
  const candLower = cand === cand.toLocaleLowerCase('pt-BR');
  if (curLower && !candLower) return cand;
  return cur;
}

function deliveryDriverInfo(o: any, drivers: any[]) {
  const noteName = String(o.note || '').match(/Motoboy:\s*([^|]+)/)?.[1]?.replace(/\s+/g, ' ').trim();
  const drv = (drivers || []).find((x: any) => x.id === o.driverId);
  const name = noteName || drv?.name || 'Desconhecido';
  const id = String(o.driverId || drv?.id || '');
  return { id, key: driverNameKey(name), name, phone: drv?.phone };
}

// Parte em dinheiro de uma movimentação. Vendas divididas usam "pix:20,dinheiro:30".
function cashPortion(m: any): number {
  return methodParts(m)
    .filter((p) => p.method === 'dinheiro')
    .reduce((s, p) => s + Number(p.amount || 0), 0);
}

// Totais do caixa:
// - gaveta: só o que é dinheiro (é o que o operador conta no fechamento)
// - total: todas as formas de pagamento (referência)
// Troco em PIX é transferência: desconta do PIX e soma na gaveta. Não muda a
// receita (o troco devolvido não é venda nem despesa).
function registerTotals(movs: any[], initial: number) {
  let vendas = 0, entradas = 0, saidas = 0, taxas = 0;
  let trocosPix = 0, trocosDinheiro = 0;
  let cashDelta = 0;
  const byMethod: Record<string, number> = {};
  // vendas brutas por forma de pagamento (antes de sangrias/trocos/taxas)
  const salesByMethod: Record<string, number> = {};
  const add = (k: string, v: number) => {
    if (!v) return;
    const next = Math.round(((byMethod[k] || 0) + v) * 100) / 100;
    if (next === 0) delete byMethod[k];
    else byMethod[k] = next;
  };
  const addSale = (k: string, v: number) => {
    if (!v) return;
    const next = Math.round(((salesByMethod[k] || 0) + v) * 100) / 100;
    if (next === 0) delete salesByMethod[k];
    else salesByMethod[k] = next;
  };
  for (const m of movs) {
    const amount = Number(m.amount || 0);
    const cash = cashPortion(m);
    const parts = methodParts(m);
    if (m.kind === 'venda') { vendas += amount; cashDelta += cash; parts.forEach((p) => { add(p.method, p.amount); addSale(p.method, p.amount); }); }
    else if (m.kind === 'entrada' || m.kind === 'suprimento') { entradas += amount; cashDelta += cash; }
    else if (m.kind === 'sangria' || m.kind === 'saida') {
      // sangria/pagamento sai da forma usada (dinheiro, PIX ou dividido)
      saidas += amount; cashDelta -= cash;
      parts.forEach((p) => add(p.method, -p.amount));
    }
    else if (m.kind === 'troco' && cash > 0) {
      // troco devolvido em dinheiro: sai da gaveta
      trocosDinheiro += amount; cashDelta -= amount; add('dinheiro', -amount);
    }
    else if (m.kind === 'troco') {
      // troco enviado em PIX: o dinheiro recebido fica na gaveta e o PIX cai
      trocosPix += amount; cashDelta += amount; add('dinheiro', amount); add('pix', -amount);
    }
    else if (m.kind === 'taxa') { taxas += amount; }
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    vendas: round(vendas), entradas: round(entradas), saidas: round(saidas), taxas: round(taxas),
    trocosPix: round(trocosPix), trocosDinheiro: round(trocosDinheiro),
    byMethod, salesByMethod,
    total: round(initial + vendas + entradas - saidas - taxas - trocosDinheiro),
    gaveta: round(initial + cashDelta),
  };
}

// Pedidos de uma sessão do caixa, agrupados por pedido: número, cliente,
// status, total, formas de pagamento (cada parcela separada) e os itens
// comprados, para saber o que foi vendido em cada sessão (inclusive nas
// sessões encerradas), não só o valor.
type SessionOrder = {
  key: string; orderId: string; orderNumber: number | null; customer: string; customerPhone: string; status: string;
  orderTotal: number; subtotal: number; deliveryFee: number; discount: number; cardFee: number; changeFor: number;
  addressText: string; driverName: string; paidAt: string | null; payment: string; createdAt: string | null;
  note: string; time: string; type: string;
  payments: { method: string; amount: number }[];
  items: { qty: number; name: string; unitPrice: number; addons: { name: string; qty: number; price: number }[]; note: string }[];
};
function sessionOrders(h: any): SessionOrder[] {
  const movs = h?.movements || [];
  const map = new Map<string, SessionOrder>();
  for (const m of movs) {
    if (m.kind !== 'venda') continue;
    const parts = methodParts(m);
    const info = m.orderInfo || null;
    const numFromReason = Number((String(m.reason || '').match(/#(\d+)/) || [])[1] || 0) || null;
    const orderNumber = numFromReason || (Number(info?.number) || null);
    const key = m.orderId || (orderNumber ? `n:${orderNumber}` : `m:${m.id || m.createdAt}`);
    let entry = map.get(key);
    if (!entry) {
      const items = (Array.isArray(info?.items) ? info.items : []).map((it: any) => {
        let addons: any[] = [];
        try { addons = JSON.parse(it.addonsJson || '[]'); } catch {}
        return {
          qty: Math.max(1, Number(it.qty || 1)),
          name: String(it.name || 'Item'),
          unitPrice: Number(it.unitPrice || 0),
          addons: (Array.isArray(addons) ? addons : [])
            .map((a: any) => ({ name: String(a.name || ''), qty: Math.max(1, Number(a.qty || 1)), price: Number(a.price || 0) }))
            .filter((a: any) => a.name),
          note: String(it.note || ''),
        };
      });
      entry = {
        key, orderId: m.orderId || '', orderNumber,
        customer: info?.customerName || '', customerPhone: info?.customerPhone || '', status: info?.status || '',
        orderTotal: info ? Math.max(0, Number(info.total || 0) - Number(info.cardFee || 0)) : 0,
        subtotal: Number(info?.subtotal || 0), deliveryFee: Number(info?.deliveryFee || 0),
        discount: Number(info?.discount || 0), cardFee: Number(info?.cardFee || 0), changeFor: Number(info?.changeFor || 0),
        addressText: info?.addressText || '', driverName: info?.driverName || '', paidAt: info?.paidAt || null,
        payment: info?.payment || '', createdAt: info?.createdAt || null,
        note: m.orderNote || '', time: m.createdAt, type: info?.type || '', payments: [], items,
      };
      map.set(key, entry);
    }
    for (const p of parts) if (p.amount > 0) entry.payments.push({ method: p.method, amount: p.amount });
  }
  const list = Array.from(map.values());
  for (const o of list) {
    const soma = Math.round(o.payments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    if (!o.orderTotal) o.orderTotal = soma;
  }
  return list.sort((a, b) => (a.orderNumber ?? 0) - (b.orderNumber ?? 0) || new Date(a.time).getTime() - new Date(b.time).getTime());
}

// Números dos pedidos que aparecem nas movimentações da sessão (para o cupom
// de sessões antigas não usar os números do turno atual).
function sessionOrderNumbers(h: any): number[] {
  const nums = new Set<number>();
  for (const m of h?.movements || []) {
    const fromReason = Number((String(m.reason || '').match(/#(\d+)/) || [])[1] || 0);
    const n = fromReason || Number(m.orderInfo?.number || 0);
    if (n > 0) nums.add(n);
  }
  return Array.from(nums).sort((a, b) => a - b);
}

// Quanto uma movimentação mexeu no dinheiro físico, já separado por moeda.
// - venda: a observação do pedido diz se o cliente pagou em pesos
// - movimento manual: a parte em pesos fica anotada no motivo "(N $U)"
// - troco em PIX: o dinheiro recebido fica na gaveta (reais)
// - troco em dinheiro: sai da gaveta (reais)
function parteDinheiroEmMoedas(m: any, cambio: number): { reais: number; pesos: number } {
  const amount = Number(m.amount || 0);
  // a parte em dinheiro pode ser só uma fração (pagamento dividido com PIX)
  const cash = cashPortion(m);
  const isCash = cash > 0;
  if (m.kind === 'troco' && !isCash) return { reais: amount, pesos: 0 };
  if (!isCash) return { reais: 0, pesos: 0 };
  if (m.kind === 'troco') return { reais: -amount, pesos: 0 };
  if (!['venda', 'entrada', 'suprimento', 'sangria', 'saida'].includes(m.kind)) return { reais: 0, pesos: 0 };
  const sinal = ['venda', 'entrada', 'suprimento'].includes(m.kind) ? 1 : -1;
  const moeda = moedaDaNota(m.orderNote);
  if (moeda) {
    const rate = moeda.rate > 0 ? moeda.rate : cambio;
    const equiv = Math.min(cash, moeda.totalUyu / rate);
    return { reais: sinal * Math.max(0, cash - equiv), pesos: sinal * moeda.totalUyu };
  }
  const p = pesosDoTexto(m.reason);
  if (p > 0) {
    return { reais: sinal * Math.max(0, cash - p / cambio), pesos: sinal * p };
  }
  return { reais: sinal * cash, pesos: 0 };
}

// Separa o dinheiro físico da gaveta entre reais e pesos uruguaios.
// - fundo de abertura: initialUyu guardado no Setting do caixa
function dinheiroPorMoeda(movs: any[], uyuPorReal: number, initial = 0, initialUyu = 0) {
  const cambio = uyuPorReal > 0 ? uyuPorReal : 10;
  let pesos = Math.max(0, Number(initialUyu) || 0);
  let reais = Math.max(0, Number(initial) - (pesos ? pesos / cambio : 0));
  for (const m of movs || []) {
    const p = parteDinheiroEmMoedas(m, cambio);
    reais += p.reais;
    pesos += p.pesos;
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return { reais: round(reais), pesos: round(pesos) };
}

// Dinheiro das formas de pagamento (vendas, sangrias/saídas e trocos), sem o
// fundo inicial: é a variação que aparece em "Vendas por pagamento".
function dinheiroDasFormas(movs: any[], uyuPorReal: number) {
  const cambio = uyuPorReal > 0 ? uyuPorReal : 10;
  let reais = 0, pesos = 0;
  for (const m of movs || []) {
    if (!['venda', 'sangria', 'saida', 'troco'].includes(m.kind)) continue;
    const p = parteDinheiroEmMoedas(m, cambio);
    reais += p.reais;
    pesos += p.pesos;
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return { reais: round(reais), pesos: round(pesos) };
}

// Gaveta PIX: vendas em PIX menos sangrias/saídas em PIX, trocos enviados em
// PIX (byMethod.pix já desconta esses) e as taxas do Mercado Pago. A mesma
// conta é feita no servidor no fechamento (expectedPixOf).
function pixGavetaDe(byMethod: Record<string, number>, taxas: number, extra = 0) {
  const round = (v: number) => Math.round(v * 100) / 100;
  return round((Number(byMethod.pix) || 0) - Number(taxas || 0) + Number(extra || 0));
}

// Vendas em dinheiro (bruto) separadas em reais e pesos uruguaios, para o
// resumo "Vendas por pagamento" não somar as duas moedas.
function vendasDinheiroPorMoeda(movs: any[], uyuPorReal: number) {
  const cambio = uyuPorReal > 0 ? uyuPorReal : 10;
  let reais = 0, pesos = 0;
  for (const m of movs || []) {
    if (m.kind !== 'venda') continue;
    const p = parteDinheiroEmMoedas(m, cambio);
    reais += p.reais;
    pesos += p.pesos;
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return { reais: round(reais), pesos: round(pesos) };
}

// Mantém o nome do motoboy no motivo para o caixa reconhecer o que já foi pago.
function driverPaymentReason(name: string, text: string) {
  const base = `Pagamento motoboy (${name})`;
  const t = String(text || '').trim();
  if (!t) return base;
  if (t.startsWith('Pagamento motoboy')) return t.includes(`(${name})`) ? t : `${t} (${name})`;
  return `${base} - ${t}`;
}

function statusMeta(status: string) {  if (!status) return null;
  if (status === 'concluido') return { label: 'concluído', color: '#22c55e' };
  if (status === 'cancelado') return { label: 'cancelado', color: '#ef4444' };
  if (status === 'pronto') return { label: 'pronto', color: '#3b82f6' };
  if (status === 'preparo' || status === 'em_preparo') return { label: 'em preparo', color: '#f59e0b' };
  if (status === 'confirmado') return { label: 'confirmado', color: '#f59e0b' };
  if (status === 'novo') return { label: 'novo', color: '#eab308' };
  if (status === 'entrega' || status === 'saiu_entrega') return { label: 'saiu p/ entrega', color: '#a855f7' };
  if (status === 'pendente') return { label: 'pendente', color: '#f59e0b' };
  return { label: status, color: '#9ca3af' };
}

function StatCard({ icon: Icon, label, value, color, sub }: { icon: any; label: string; value: string; color: string; sub?: string }) {
  return (
    <div className="rounded-2xl p-4 pdv-hover transition-all duration-300" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: `${color}15`, border: `1px solid ${color}30` }}>
          <Icon size={18} style={{ color }} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] uppercase tracking-wider font-bold" style={{ color: '#6b7280' }}>{label}</p>
          <p className="text-lg font-black text-white truncate">{value}</p>
          {sub && <p className="text-[10px] font-bold" style={{ color }}>{sub}</p>}
        </div>
      </div>
    </div>
  );
}

function JustifiedMovements({ movements }: { movements: any[] }) {
  const items = justifiedMovements(movements);
  if (items.length === 0) return null;
  return (
    <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
      <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-2">Sangrias e suprimentos justificados</p>
      <div className="space-y-2">
        {items.map((m: any, i: number) => {
          const isIn = m.kind === 'suprimento' || m.kind === 'entrada';
          const color = isIn ? '#60a5fa' : '#f87171';
          const Icon = isIn ? ArrowDownCircle : ArrowUpCircle;
          const metodo = methodLabelOf(m.method || '');
          return (
            <div key={m.id || i} className="flex items-start gap-2">
              <Icon size={12} className="shrink-0 mt-0.5" style={{ color }} />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold break-words" style={{ color: '#e5e7eb' }}>{m.reason || (isIn ? 'Suprimento' : 'Sangria')}</p>
                <p className="text-[9px] font-bold" style={{ color: '#6b7280' }}>
                  {isIn ? 'Suprimento' : 'Sangria'}{metodo ? ` • ${metodo}` : ''}
                  {m.createdBy ? ` • por ${m.createdBy}` : ''}
                  {m.createdAt ? ` • ${new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}
                </p>
              </div>
              <span className="text-[11px] font-black shrink-0 tabular-nums" style={{ color }}>{isIn ? '+' : '-'}{BRL(Number(m.amount || 0))}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MovementItem({ m }: { m: any }) {
  const isVenda = m.kind === 'venda';
  const isTroco = m.kind === 'troco';
  const isSaida = ['sangria', 'saida', 'taxa'].includes(m.kind);
  const negative = isSaida || isTroco;
  const color = isTroco ? '#f59e0b' : isVenda ? '#22c55e' : isSaida ? '#ef4444' : '#3b82f6';
  const Icon = isTroco ? HandCoins : isVenda ? TrendingUp : isSaida ? TrendingDown : ArrowDownCircle;
  const methodLabel = (() => {
    const raw = String(m.method || '');
    const known = PAYMENT_METHODS.find((p) => p.id === raw);
    if (known) return known.label;
    const parts = raw.split(',').map((s: string) => s.trim()).filter(Boolean);
    const labels = parts.map((p) => {
      const i = p.lastIndexOf(':');
      const key = i > 0 ? p.slice(0, i) : p;
      return PAYMENT_METHODS.find((x) => x.id === key)?.label || key;
    });
    return labels.join(' + ') || 'outro';
  })();
  const methodIcon = PAYMENT_METHODS.find((p) => p.id === String(m.method || ''));
  const MethodIcon = methodIcon?.icon || Banknote;
  // venda cobrada em pesos: mostra o valor que entrou de fato na gaveta
  const moeda = isVenda ? moedaDaNota(m.orderNote) : null;

  return (
    <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-200 pdv-hover" style={{ background: 'rgba(255,255,255,0.02)' }}>
      <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: `${color}15` }}>
        <Icon size={14} style={{ color }} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-white truncate">
          {m.kind === 'venda' ? (m.reason || 'Pedido') : (m.reason || m.kind)}
        </p>
        <div className="flex items-center gap-1.5 mt-0.5">
          <MethodIcon size={9} style={{ color: methodIcon?.color || '#9ca3af' }} />
          <span className="text-[10px] font-bold" style={{ color: '#6b7280' }}>{methodLabel}</span>
          <span className="text-[10px]" style={{ color: '#4b5563' }}>•</span>
          <span className="text-[10px]" style={{ color: '#6b7280' }}>{new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
          {!isVenda && m.createdBy && (
            <>
              <span className="text-[10px]" style={{ color: '#4b5563' }}>•</span>
              <span className="text-[10px] truncate" style={{ color: '#6b7280' }}>por {m.createdBy}</span>
            </>
          )}
        </div>
      </div>
      <div className="text-right shrink-0">
        <p className="text-xs font-black tabular-nums" style={{ color: moeda ? '#60a5fa' : color }}>
          {negative ? '-' : '+'}{moeda ? formatarPesoUruguaio(moeda.totalUyu) : BRL(m.amount)}
        </p>
        {moeda && <p className="text-[9px] font-bold" style={{ color: '#6b7280' }}>em reais {BRL(m.amount)}</p>}
      </div>
    </div>
  );
}

function CloseModal({ data, driverTotal, driverPending, openTables, pendingReceivables, uyuPorReal, onClose, onConfirm, onEndTurno }: { data: any; driverTotal: number; driverPending: number; openTables: { count: number; total: number }; pendingReceivables: { count: number; total: number }; uyuPorReal: number; onClose: () => void; onConfirm: (informed: number, tablePayment: string, informedBrl: number, informedUyu: number, informedPix: number) => void; onEndTurno: (informed: number, tablePayment: string, informedBrl: number, informedUyu: number, informedPix: number) => void }) {
  const [informed, setInformed] = useState(0);
  const [informedUyu, setInformedUyu] = useState(0);
  const [informedPix, setInformedPix] = useState(0);
  const [tablePayment, setTablePayment] = useState('dinheiro');
  // aviso obrigatório quando ainda há pedido a receber fora das mesas
  const [confirming, setConfirming] = useState<'close' | 'turno' | null>(null);
  const cambio = uyuPorReal > 0 ? uyuPorReal : 10;

  const totals = useMemo(() => registerTotals(data.open.movements, Number(data.open.initial || 0)), [data]);
  const byMethod = totals.byMethod;
  const salesByMethod = totals.salesByMethod;
  const vendasDinheiro = vendasDinheiroPorMoeda(data.open.movements || [], cambio);

  // reais, pesos e PIX são conferidos separadamente, sem converter um no outro
  const contado = Math.round((informed + informedUyu / cambio) * 100) / 100;
  const dinheiro = dinheiroPorMoeda(data.open.movements, cambio, Number(data.open.initial || 0), Number(data.open.initialUyu || 0));
  const tableCash = tablePayment === 'dinheiro' ? openTables.total : 0;
  const tablePix = tablePayment === 'pix' ? openTables.total : 0;
  const gavetaWithTables = Math.round((totals.gaveta + tableCash) * 100) / 100;
  const gavetaPesos = dinheiro.pesos;
  const gavetaReais = Math.round((dinheiro.reais + tableCash) * 100) / 100;
  // Gaveta PIX: vendas PIX − sangrias PIX − trocos PIX − taxas MP (+ mesas pagas em PIX)
  const pixEsperado = pixGavetaDe(byMethod, totals.taxas, tablePix);
  // Cartões (débito/crédito) e outras formas entram junto das gavetas para o
  // total geral fechar; mesas pagas no cartão entram na forma escolhida.
  const cartoesResumo: { label: string; value: number; color: string }[] = [];
  for (const p of PAYMENT_METHODS) {
    if (p.id !== 'debito' && p.id !== 'credito') continue;
    const extra = tablePayment === p.id ? openTables.total : 0;
    const v = Math.round(((byMethod[p.id] || 0) + extra) * 100) / 100;
    if (Math.abs(v) >= 0.005) cartoesResumo.push({ label: p.label, value: v, color: p.color });
  }
  for (const [k, v] of extraMethods(byMethod)) {
    if (!v) continue;
    if (tablePayment === k) cartoesResumo.push({ label: k, value: Math.round((v + openTables.total) * 100) / 100, color: '#9ca3af' });
    else cartoesResumo.push({ label: k, value: v, color: '#9ca3af' });
  }
  const totalWithTables = totals.total + openTables.total;
  const diff = Math.round((contado - gavetaWithTables) * 100) / 100;
  const diffBrl = Math.round((informed - gavetaReais) * 100) / 100;
  const diffUyu = Math.round((informedUyu - gavetaPesos) * 100) / 100;
  const diffPix = Math.round((informedPix - pixEsperado) * 100) / 100;
  const initialUyu = Number(data.open.initialUyu || 0);
  const initialBrl = Math.max(0, Math.round((Number(data.open.initial || 0) - initialUyu / cambio) * 100) / 100);
  const conferido = Math.abs(diffBrl) < 0.005 && Math.abs(diffUyu) < 0.005 && Math.abs(diffPix) < 0.005;
  const attempt = (kind: 'close' | 'turno') => {
    if (pendingReceivables.count > 0) { setConfirming(kind); return; }
    if (kind === 'close') onConfirm(contado, tablePayment, informed, informedUyu, informedPix);
    else onEndTurno(contado, tablePayment, informed, informedUyu, informedPix);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden max-h-[90vh] overflow-y-auto" style={{ background: '#1e1828', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 flex items-center justify-between" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: 'rgba(225,29,72,0.15)' }}>
              <Lock size={14} className="text-rose-400" />
            </div>
            <h3 className="text-sm font-bold text-white">Fechar Caixa</h3>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10 transition-all"><X size={16} className="text-gray-400" /></button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-2">Resumo do caixa</p>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs"><span className="text-gray-400">Valor inicial em reais</span><span className="text-white font-bold">{BRL(initialBrl)}</span></div>
              {initialUyu > 0 && <div className="flex justify-between text-xs"><span className="text-gray-400">Valor inicial em pesos</span><span className="text-sky-400 font-bold">{formatarPesoUruguaio(initialUyu)}</span></div>}
              {totals.entradas > 0 && <div className="flex justify-between text-xs"><span className="text-gray-400">Suprimentos</span><span className="text-blue-400 font-bold">+{BRL(totals.entradas)}</span></div>}
              {totals.saidas > 0 && <div className="flex justify-between text-xs"><span className="text-gray-400">Sangrias</span><span className="text-red-400 font-bold">-{BRL(totals.saidas)}</span></div>}
              {totals.trocosDinheiro > 0 && <div className="flex justify-between text-xs"><span className="text-gray-400">Trocos em dinheiro</span><span className="text-red-400 font-bold">-{BRL(totals.trocosDinheiro)}</span></div>}
              {totals.trocosPix > 0 && <div className="flex justify-between text-xs"><span className="text-gray-400">Trocos em PIX (ficou na gaveta)</span><span className="text-amber-400 font-bold">+{BRL(totals.trocosPix)}</span></div>}
              {totals.taxas > 0 && <div className="flex justify-between text-xs"><span className="text-gray-400">Taxas Mercado Pago</span><span className="text-red-400 font-bold">-{BRL(totals.taxas)}</span></div>}
              {openTables.count > 0 && (
                <div className="flex justify-between text-xs"><span className="text-amber-400 font-bold">Mesas abertas (serão fechadas)</span><span className="text-amber-400 font-bold">+{BRL(openTables.total)}</span></div>
              )}
              {/* Vendas fica depois das movimentações/sangrias e antes das gavetas */}
              <div className="flex justify-between text-xs pt-1.5" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                <span className="text-gray-300 font-bold">Vendas (todas as formas)</span><span className="text-green-400 font-black">+{BRL(totals.vendas)}</span>
              </div>
              <div className="pt-1.5" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1.5">Gavetas <span className="normal-case tracking-normal font-bold text-gray-600">(já descontadas sangrias, trocos e taxas)</span></p>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-gray-300 font-bold">Dinheiro em reais</span><span className="text-white font-black">{BRL(gavetaReais)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-gray-300 font-bold">Dinheiro em pesos</span><span className="text-sky-400 font-black">{formatarPesoUruguaio(gavetaPesos)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-gray-300 font-bold">PIX</span><span className={`font-black ${pixEsperado >= 0 ? 'text-green-400' : 'text-red-400'}`}>{BRL(pixEsperado)}</span>
                  </div>
                </div>
              </div>
              {cartoesResumo.length > 0 && (
                <div className="pt-1.5" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                  <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1.5">Cartões <span className="normal-case tracking-normal font-bold text-gray-600">(já descontadas sangrias)</span></p>
                  <div className="space-y-1">
                    {cartoesResumo.map((c) => (
                      <div key={c.label} className="flex justify-between text-xs">
                        <span className="text-gray-300 font-bold">{c.label}</span><span className="font-black" style={{ color: c.color }}>{BRL(c.value)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex justify-between text-xs pt-1.5" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                <span className="text-gray-400">Total geral (gavetas + cartões)</span><span className="text-gray-300 font-bold">{BRL(totalWithTables)}</span>
              </div>
              {driverPending > 0 && <div className="flex justify-between text-xs"><span className="text-gray-400">Taxas motoboy pendentes</span><span className="text-amber-400 font-bold">{BRL(driverPending)}</span></div>}
            </div>
          </div>

          <JustifiedMovements movements={data.open.movements || []} />

          {openTables.count > 0 && (
            <div className="rounded-xl p-3" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)' }}>
              <p className="text-[10px] uppercase tracking-wider font-bold text-amber-400 mb-2 flex items-center gap-1"><AlertTriangle size={11} /> {openTables.count} mesa(s) ainda aberta(s)</p>
              <p className="text-[11px] text-gray-400 mb-2">Todas as mesas serão fechadas automaticamente. Qual pagamento das contas de mesa?</p>
              <div className="grid grid-cols-2 gap-1.5">
                {PAYMENT_METHODS.map((p) => {
                  const Icon = p.icon;
                  return (
                    <button key={p.id} onClick={() => setTablePayment(p.id)} className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold pdv-btn-hover"
                      style={tablePayment === p.id ? { background: `${p.color}15`, color: p.color, border: `1px solid ${p.color}40` } : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
                      <Icon size={13} />{p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-2">Vendas por forma de pagamento <span className="normal-case tracking-normal font-bold text-gray-600">(bruto, antes das sangrias)</span></p>
            <div className="space-y-1.5">
              {PAYMENT_METHODS.map((p) => {
                const Icon = p.icon;
                const val = salesByMethod[p.id] || 0;
                if (val === 0) return null;
                if (p.id === 'dinheiro' && vendasDinheiro.pesos > 0) {
                  // dinheiro recebido em reais e em pesos: linhas separadas, sem somar
                  return (
                    <div key={p.id} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Icon size={12} style={{ color: p.color }} />
                          <span className="text-xs text-gray-400">Dinheiro em reais</span>
                        </div>
                        <span className="text-xs font-bold" style={{ color: p.color }}>{BRL(vendasDinheiro.reais)}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Icon size={12} style={{ color: '#38bdf8' }} />
                          <span className="text-xs text-gray-400">Dinheiro em pesos</span>
                        </div>
                        <span className="text-xs font-bold" style={{ color: '#38bdf8' }}>{formatarPesoUruguaio(vendasDinheiro.pesos)}</span>
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={p.id} className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Icon size={12} style={{ color: p.color }} />
                      <span className="text-xs text-gray-400">{p.label}</span>
                    </div>
                    <span className="text-xs font-bold" style={{ color: p.color }}>{BRL(val)}</span>
                  </div>
                );
              })}
              {extraMethods(salesByMethod).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Wallet size={12} style={{ color: '#9ca3af' }} />
                    <span className="text-xs text-gray-400">{k}</span>
                  </div>
                  <span className="text-xs font-bold text-gray-300">{BRL(v)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-2">Conferência das gavetas</p>
            <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
              <span className="text-[10px] font-bold px-2 py-1 rounded-full" style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }}>Gaveta {BRL(gavetaReais)}</span>
              <span className="text-[10px] font-bold px-2 py-1 rounded-full" style={{ background: 'rgba(59,130,246,0.12)', color: '#60a5fa' }}>Gaveta {formatarPesoUruguaio(gavetaPesos)}</span>
              <span className="text-[10px] font-bold px-2 py-1 rounded-full" style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }}>Gaveta PIX {BRL(pixEsperado)}</span>
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-bold">R$</span>
              <input type="number" value={informed || ''} onChange={(e) => setInformed(Number(e.target.value))}
                placeholder="Dinheiro contado em reais" className="w-full pl-10 pr-3 py-3 rounded-xl text-sm font-bold outline-none transition-all duration-200 focus:border-rose-500/50"
                style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
            </div>
            <div className="relative mt-2">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-bold">$U</span>
              <input type="number" value={informedUyu || ''} onChange={(e) => setInformedUyu(Number(e.target.value))}
                placeholder="Dinheiro contado em pesos (opcional)" className="w-full pl-10 pr-3 py-3 rounded-xl text-sm font-bold outline-none transition-all duration-200 focus:border-rose-500/50"
                style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
            </div>
            <div className="relative mt-2">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-bold">R$</span>
              <input type="number" value={informedPix || ''} onChange={(e) => setInformedPix(Number(e.target.value))}
                placeholder="PIX conferido (na conta / comprovantes)" className="w-full pl-10 pr-3 py-3 rounded-xl text-sm font-bold outline-none transition-all duration-200 focus:border-rose-500/50"
                style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
            </div>
            {conferido && (
              <p className="text-[10px] text-green-400 font-bold mt-1 px-1">Gavetas conferidas, sem diferença.</p>
            )}
            <div className="mt-2 space-y-1">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs text-gray-400">Contado em reais</span>
                  <span className="text-sm font-black text-white">{BRL(informed)}</span>
                </div>
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs text-gray-400">Contado em pesos</span>
                  <span className="text-sm font-black text-sky-400">{formatarPesoUruguaio(informedUyu)}</span>
                </div>
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs text-gray-400">Contado em PIX</span>
                  <span className="text-sm font-black text-green-400">{BRL(informedPix)}</span>
                </div>
                <div className="flex items-center justify-between px-1 pt-1" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                  <span className="text-xs text-gray-400">Diferença em reais</span>
                  <span className={`text-sm font-black ${diffBrl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {diffBrl >= 0 ? '+' : ''}{BRL(diffBrl)}
                  </span>
                </div>
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs text-gray-400">Diferença em pesos</span>
                  <span className={`text-sm font-black ${diffUyu >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {diffUyu >= 0 ? '+' : '-'}{formatarPesoUruguaio(Math.abs(diffUyu))}
                  </span>
                </div>
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs text-gray-400">Diferença em PIX</span>
                  <span className={`text-sm font-black ${diffPix >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {diffPix >= 0 ? '+' : '-'}{BRL(Math.abs(diffPix))}
                  </span>
                </div>
              </div>
            </div>

          {confirming ? (
            <div className="space-y-2">
              <div className="rounded-xl p-3" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)' }}>
                <p className="text-[11px] font-bold" style={{ color: '#fbbf24' }}>
                  {pendingReceivables.count} pedido(s) a receber fora das mesas ({BRL(pendingReceivables.total)})
                </p>
                <p className="text-[10px] text-gray-400 leading-snug mt-0.5">
                  Eles não são fechados com o caixa. Se {confirming === 'close' ? 'fechar agora' : 'encerrar o turno agora'}, vão ficar pendentes para o próximo caixa.
                </p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setConfirming(null)} className="flex-1 py-2.5 rounded-xl text-xs font-bold" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}>Voltar</button>
                <button onClick={() => { if (confirming === 'close') onConfirm(contado, tablePayment, informed, informedUyu, informedPix); else onEndTurno(contado, tablePayment, informed, informedUyu, informedPix); }}
                  className="flex-[2] py-2.5 rounded-xl text-xs font-bold text-black pdv-btn-hover"
                  style={{ background: 'linear-gradient(135deg, #fbbf24, #f59e0b)' }}>
                  {confirming === 'close' ? 'Fechar mesmo assim' : 'Encerrar mesmo assim'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-xs font-bold" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}>Cancelar</button>
              <button onClick={() => attempt('close')}
                className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white pdv-btn-hover disabled:opacity-30"
                style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)', boxShadow: '0 4px 20px rgba(225,29,72,0.3)' }}>
                Fechar caixa
              </button>
              <button onClick={() => attempt('turno')}
                className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white pdv-btn-hover disabled:opacity-30"
                style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', boxShadow: '0 4px 20px rgba(245,158,11,0.3)' }}>
                <span className="inline-flex items-center justify-center gap-1.5"><RefreshCw size={13} /> Encerrar turno</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SuccessModal({ expectedBrl, expectedUyu, expectedPix, informedBrl, informedUyu, informedPix, diffBrl, diffUyu, diffPix, driverPending, closedTables, onClose, onPrint }: { expectedBrl: number; expectedUyu: number; expectedPix: number; informedBrl: number; informedUyu: number; informedPix: number; diffBrl: number; diffUyu: number; diffPix: number; driverPending: number; closedTables?: number; onClose: () => void; onPrint: () => void }) {
  const ok = Math.abs(diffBrl) < 0.005 && Math.abs(diffUyu) < 0.005 && Math.abs(diffPix) < 0.005;
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl p-6 text-center" style={{ background: '#1e1828', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
        <div className="w-16 h-16 rounded-2xl mx-auto mb-4 flex items-center justify-center" style={{ background: ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)' }}>
          {ok ? <CheckCircle2 size={28} className="text-green-400" /> : <AlertTriangle size={28} className="text-red-400" />}
        </div>
        <h3 className="text-base font-black text-white mb-1">{ok ? 'Caixa fechado!' : 'Caixa fechado com diferença'}</h3>
        <p className="text-xs text-gray-400 mb-4">
          {ok ? 'Gavetas conferidas, sem diferença.' : (
            <span className="space-y-1 block">
              {Math.abs(diffBrl) >= 0.005 && (
                <span className="block">Em reais: {diffBrl > 0 ? 'sobra' : 'falta'} de <span className={`font-black ${diffBrl > 0 ? 'text-green-400' : 'text-red-400'}`}>{BRL(Math.abs(diffBrl))}</span></span>
              )}
              {Math.abs(diffUyu) >= 0.005 && (
                <span className="block">Em pesos: {diffUyu > 0 ? 'sobra' : 'falta'} de <span className={`font-black ${diffUyu > 0 ? 'text-green-400' : 'text-red-400'}`}>{formatarPesoUruguaio(Math.abs(diffUyu))}</span></span>
              )}
              {Math.abs(diffPix) >= 0.005 && (
                <span className="block">Em PIX: {diffPix > 0 ? 'sobra' : 'falta'} de <span className={`font-black ${diffPix > 0 ? 'text-green-400' : 'text-red-400'}`}>{BRL(Math.abs(diffPix))}</span></span>
              )}
            </span>
          )}
        </p>
        {closedTables ? <p className="text-[11px] text-amber-400 font-bold mb-3 flex items-center gap-1"><Archive size={11} /> {closedTables} mesa(s) fechada(s) automaticamente</p> : null}
        <div className="space-y-1.5 mb-4">
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Gaveta em reais</span><span className="text-white font-bold">{BRL(expectedBrl)}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Gaveta em pesos</span><span className="text-sky-400 font-bold">{formatarPesoUruguaio(expectedUyu)}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Gaveta PIX</span><span className="text-green-400 font-bold">{BRL(expectedPix)}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Contado em reais</span><span className="text-white font-bold">{BRL(informedBrl)}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Contado em pesos</span><span className="text-sky-400 font-bold">{formatarPesoUruguaio(informedUyu)}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Contado em PIX</span><span className="text-green-400 font-bold">{BRL(informedPix)}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Diferença em reais</span><span className={`font-bold ${diffBrl >= 0 ? 'text-green-400' : 'text-red-400'}`}>{diffBrl >= 0 ? '+' : ''}{BRL(diffBrl)}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Diferença em pesos</span><span className={`font-bold ${diffUyu >= 0 ? 'text-green-400' : 'text-red-400'}`}>{diffUyu >= 0 ? '+' : '-'}{formatarPesoUruguaio(Math.abs(diffUyu))}</span></div>
          <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Diferença em PIX</span><span className={`font-bold ${diffPix >= 0 ? 'text-green-400' : 'text-red-400'}`}>{diffPix >= 0 ? '+' : '-'}{BRL(Math.abs(diffPix))}</span></div>
          {driverPending > 0 && <div className="flex justify-between text-xs px-2"><span className="text-gray-400">Taxas motoboy pendentes</span><span className="text-amber-400 font-bold">{BRL(driverPending)}</span></div>}
        </div>
        <div className="flex gap-2">
          <button onClick={onPrint}
            className="flex-1 py-2.5 rounded-xl text-xs font-bold pdv-btn-hover"
            style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
            <span className="inline-flex items-center justify-center gap-1.5"><Printer size={13} /> Imprimir</span>
          </button>
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>Fechar</button>
        </div>
      </div>
    </div>
  );
}

export default function Caixa() {
  const [data, setData] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [op, setOp] = useState('');
  const [initial, setInitial] = useState('');
  const [initialPesos, setInitialPesos] = useState(0);
  // conferência obrigatória da abertura (fundo, impressora, terminal)
  const [openChecks, setOpenChecks] = useState<Record<string, boolean>>({});
  const openChecksOk = OPEN_CHECKS.every((c) => !!openChecks[c.id]);
  const [movType, setMovType] = useState('sangria');
  const [movMethod, setMovMethod] = useState('dinheiro');
  const [movAmount, setMovAmount] = useState(0);
  const [movPesos, setMovPesos] = useState(0);
  const [movReason, setMovReason] = useState('');
  // pedido ligado ao troco (opcional): aparece na conferência por forma de pagamento
  const [movOrderNumber, setMovOrderNumber] = useState('');
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [closeResult, setCloseResult] = useState<any>(null);
  const [historyOpen, setHistoryOpen] = useState<string | null>(null);
  // pedido aberto (detalhes inline) dentro de uma sessão: chave "sessão:pedido"
  const [orderOpen, setOrderOpen] = useState<string | null>(null);
  const [driverTotal, setDriverTotal] = useState(0);
  const [driverBreakdown, setDriverBreakdown] = useState<{ id: string; key: string; name: string; total: number; paid: number; remaining: number; phone?: string }[]>([]);
  const [driverDeliveries, setDriverDeliveries] = useState<any[]>([]);
  const [driverDetail, setDriverDetail] = useState<{ id: string; key: string; name: string; total: number; paid: number; remaining: number; phone?: string } | null>(null);
  const [showDriverModal, setShowDriverModal] = useState(false);
  // pedidos ainda não pagos e não concluídos: aparecem como "A Receber"
  const [showReceivable, setShowReceivable] = useState(false);
  const [payingDriver, setPayingDriver] = useState<{ id: string; name: string; total: number } | null>(null);
  const [driverPayCash, setDriverPayCash] = useState(0);
  const [driverPayPix, setDriverPayPix] = useState(0);
  const [driverPayReason, setDriverPayReason] = useState('');
  const [turnoOrderNumbers, setTurnoOrderNumbers] = useState<number[]>([]);
  const [dayDelivery, setDayDelivery] = useState<{ count: number; drivers: { label: string; count: number; fee: number }[] }>({ count: 0, drivers: [] });
  const [openTables, setOpenTables] = useState<{ count: number; total: number }>({ count: 0, total: 0 });
  const [payMethod, setPayMethod] = useState<string | null>(null);
  // pedidos já conferidos na hora de fechar o caixa (por caixa, guardado no servidor)
  const [checks, setChecks] = useState<Record<string, number>>({});
  // câmbio do peso uruguaio definido no painel (1 R$ = N $U)
  const [uyuPorReal, setUyuPorReal] = useState(10);

  const load = useCallback(async () => {
    const [d, orders, drivers, tables, cfg] = await Promise.all([
      fetch('/api/cash').then((r) => r.json()),
      fetch('/api/orders?limit=500').then((r) => r.json()),
      fetch('/api/drivers').then((r) => r.json()),
      fetch('/api/tables').then((r) => r.json()),
      fetch('/api/settings').then((r) => r.json()).catch(() => null),
    ]);
    if (cfg?.uyuPorReal) setUyuPorReal(Number(cfg.uyuPorReal));
    setData(d);
    setChecks(d?.checks && typeof d.checks === 'object' ? d.checks : {});
    setOrders(Array.isArray(orders) ? orders : []);
    const activeTableOrders = orders.filter((o: any) => o.tableId && !['concluido', 'cancelado'].includes(o.status));
    const tableIds = new Set(activeTableOrders.map((o: any) => o.tableId));
    tables.forEach((t: any) => { if (t.status !== 'livre') tableIds.add(t.id); });
    setOpenTables({ count: tableIds.size, total: activeTableOrders.filter((o: any) => o.source !== 'pdv').reduce((s: number, o: any) => s + Math.max(0, Number(o.total || 0) - Number(o.cardFee || 0)), 0) });
    const turnoId = String(d.turno || '1');
    const turnoOrders = orders.filter((o: any) => (o.turnoId || '1') === turnoId);
    setTurnoOrderNumbers(turnoOrders.map((o: any) => o.number).sort((a: number, b: number) => a - b));
    const delivered = turnoOrders.filter((o: any) => o.type === 'entrega' && o.status === 'concluido' && o.driverId);
    setDriverDeliveries(delivered.map((o: any) => {
      const info = deliveryDriverInfo(o, drivers as any[]);
      return {
        id: o.id, key: info.key, driverId: info.id, driverName: info.name, number: o.number, customerName: o.customerName,
        createdAt: o.createdAt, fee: Number(o.deliveryFee || 0), total: Number(o.total || 0),
      };
    }));
    const total = delivered.reduce((s: number, o: any) => s + (o.deliveryFee || 0), 0);
    setDriverTotal(total);
    const paidDrivers: Record<string, number> = {};
    (d.open?.movements || []).filter((m: any) => m.kind === 'sangria' && String(m.reason || '').startsWith('Pagamento motoboy')).forEach((m: any) => {
      const reason = String(m.reason || '');
      const match = reason.match(/Pagamento motoboy[^(]*\(([^)]+)\)/) || reason.match(/\(([^)]+)\)/);
      if (match) {
        const paidKey = driverNameKey(match[1]);
        paidDrivers[paidKey] = (paidDrivers[paidKey] || 0) + m.amount;
      }
    });
    // agrupa por motoboy real: entregas no "Ponto" com nomes diferentes na
    // anotação ("Motoboy: Fulano") aparecem separadas para pagar cada um;
    // diferença só de maiúscula/minúscula conta como o mesmo motoboy
    const groups = new Map<string, { id: string; key: string; name: string; total: number; phone?: string }>();
    delivered.forEach((o: any) => {
      const info = deliveryDriverInfo(o, drivers as any[]);
      const g = groups.get(info.key) || { id: info.id, key: info.key, name: info.name, total: 0, phone: info.phone };
      g.name = betterDriverName(g.name, info.name);
      g.total = Math.round((g.total + Number(o.deliveryFee || 0)) * 100) / 100;
      groups.set(info.key, g);
    });
    const breakdown = Array.from(groups.values()).map((g) => {
      const paid = Math.round((paidDrivers[g.key] || 0) * 100) / 100;
      return { id: g.id, key: g.key, name: g.name, total: g.total, paid, remaining: Math.max(0, Math.round((g.total - paid) * 100) / 100), phone: g.phone };
    });
    setDriverBreakdown(breakdown);
    // o turno pode atravessar a meia-noite: o relatorio de entregas acompanha o
    // turno inteiro (mesmo criterio dos totais e do repasse de motoboys)
    const dayOrders = turnoOrders;
    const deliveryDayCount = dayOrders.filter((o: any) => o.type === 'entrega').length;
    const dayDelivered = dayOrders.filter((o: any) => o.type === 'entrega' && o.status === 'concluido' && o.driverId);
    // "Por motoboy (hoje)" no fechamento: também sem diferenciar
    // maiúsculas/minúsculas, para "seba" e "Seba" saírem numa linha só
    const byLabel: Record<string, { label: string; count: number; fee: number }> = {};
    dayDelivered.forEach((o: any) => {
      const { name } = deliveryDriverInfo(o, drivers as any[]);
      const key = driverNameKey(name);
      if (!byLabel[key]) byLabel[key] = { label: name, count: 0, fee: 0 };
      byLabel[key].label = betterDriverName(byLabel[key].label, name);
      byLabel[key].count++;
      byLabel[key].fee += (o.deliveryFee || 0);
    });
    setDayDelivery({ count: deliveryDayCount, drivers: Object.values(byLabel) });
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => { load().catch(() => {}); }, 8000);
    return () => clearInterval(t);
  }, [load]);

  // Vendas do caixa agrupadas por forma de pagamento (para o historico dos cards).
  // A lista mostra as vendas; o card mostra o líquido depois de sangrias/troco.
  const methodSales = useMemo(() => {
    type Sale = {
      orderNumber: number | null;
      orderId: string;
      method: string;
      customer: string;
      status: string;
      time: string;
      amount: number;
      orderTotal: number;
      withFee: number;
      split: boolean;
      // chave unica do "conferido": pedido + forma e, quando o pedido tem mais
      // de um pagamento na mesma forma (ex.: 2 PIX), a movimentacao/parcela
      key: string;
      ref: string;
    };
    const movs = data?.open?.movements || [];
    const vendaCount: Record<string, number> = {};
    movs.forEach((m: any) => { if (m.kind === 'venda' && m.orderId) vendaCount[m.orderId] = (vendaCount[m.orderId] || 0) + 1; });

    const flat: Sale[] = [];
    for (const m of movs) {
      if (m.kind !== 'venda') continue;
      const parts = methodParts(m);
      const numFromReason = Number((String(m.reason || '').match(/#(\d+)/) || [])[1] || 0) || null;
      const ord = m.orderId ? orders.find((o: any) => o.id === m.orderId) : null;
      const orderNumber = numFromReason || (ord?.number ?? null);
      const split = (m.orderId && vendaCount[m.orderId] > 1) || parts.length > 1;
      parts.forEach((p, pi) => {
        if (p.amount <= 0) return;
        flat.push({
          orderNumber,
          orderId: m.orderId || '',
          method: p.method,
          customer: ord?.customerName || ord?.customer?.name || '',
          status: ord?.status || '',
          time: m.createdAt,
          amount: p.amount,
          orderTotal: ord ? Math.max(0, Number(ord.total || 0) - Number(ord.cardFee || 0)) : Number(m.amount || 0),
          withFee: ord ? Number(ord.total || 0) : Number(m.amount || 0),
          split,
          key: '',
          ref: `${m.id || m.createdAt}:${pi}`,
        });
      });
    }

    // cada pagamento aparece separado: um pedido dividido em dois PIX mostra
    // as duas parcelas (ex.: R$ 154,00 e R$ 15,00), nao a soma das duas
    const baseCount: Record<string, number> = {};
    const baseOf = (s: Sale) => `${s.orderId || s.time}|${s.method}`;
    flat.forEach((s) => { const b = baseOf(s); baseCount[b] = (baseCount[b] || 0) + 1; });
    const out: Record<string, Sale[]> = {};
    const seenBase: Record<string, number> = {};
    for (const s of flat) {
      const base = baseOf(s);
      if (baseCount[base] > 1) {
        // o primeiro pagamento mantém a chave antiga (preserva o "conferido"
        // já marcado); os demais ganham chave própria
        seenBase[base] = (seenBase[base] || 0) + 1;
        s.key = seenBase[base] === 1 ? base : `${base}#${s.ref}`;
      } else {
        s.key = base;
      }
      (out[s.method] = out[s.method] || []).push(s);
    }
    Object.keys(out).forEach((k) => out[k].sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime()));
    return out;
  }, [data, orders]);

  // Taxa da maquininha por forma de pagamento (só crédito/débito têm taxa).
  // O caixa registra a venda sem a taxa; aqui somamos a taxa de cada pedido para
  // mostrar também o valor que o cliente pagou de fato (com taxa).
  const methodFees = useMemo(() => {
    const fees: Record<string, number> = {};
    const movs = data?.open?.movements || [];
    const seen: Record<string, boolean> = {};
    for (const m of movs) {
      if (m.kind !== 'venda' || !m.orderId || seen[m.orderId]) continue;
      seen[m.orderId] = true;
      const ord = orders.find((o: any) => o.id === m.orderId);
      const fee = Number(ord?.cardFee || 0);
      if (!ord || fee <= 0) continue;
      const cashTotal = Math.max(0, Number(ord.total || 0) - fee);
      const parts = methodParts({ method: ord.payment, amount: cashTotal });
      const cardParts = parts.filter((p) => p.method === 'credito' || p.method === 'debito');
      const cardSum = cardParts.reduce((s, p) => s + p.amount, 0);
      if (cardSum <= 0) continue;
      for (const p of cardParts) {
        const share = Math.round(fee * (p.amount / cardSum) * 100) / 100;
        fees[p.method] = Math.round(((fees[p.method] || 0) + share) * 100) / 100;
      }
    }
    return fees;
  }, [data, orders]);

  // Trocos enviados em PIX (ou em dinheiro) no caixa aberto, por pedido.
  // Aparecem na tela de cada forma para mostrar de onde saiu o valor.
  const payTrocos = useMemo(() => {
    if (!payMethod) return [] as any[];
    const movs = data?.open?.movements || [];
    return movs
      .filter((m: any) => m.kind === 'troco' && String(m.method || '').trim() === payMethod)
      .map((m: any) => {
        const numFromReason = Number((String(m.reason || '').match(/#(\d+)/) || [])[1] || 0) || null;
        const ord = m.orderId ? orders.find((o: any) => o.id === m.orderId) : null;
        return {
          id: m.id,
          orderNumber: numFromReason || (ord?.number ?? null),
          customer: ord?.customerName || '',
          amount: Number(m.amount || 0),
          time: m.createdAt,
          isPix: String(m.method || '').toLowerCase().includes('pix'),
        };
      })
      .sort((a: any, b: any) => new Date(b.time).getTime() - new Date(a.time).getTime());
  }, [data, orders, payMethod]);

  // Sangrias/saídas que descontaram esta forma de pagamento (ex.: pagamento do
  // motoboy dividido), com a justificativa de cada uma.
  const paySangrias = useMemo(() => {
    if (!payMethod) return [] as any[];
    const list: any[] = [];
    for (const m of data?.open?.movements || []) {
      if (m.kind !== 'sangria' && m.kind !== 'saida') continue;
      const part = methodParts(m).find((p) => p.method === payMethod);
      if (part && part.amount > 0) list.push({ id: m.id, reason: m.reason || 'Sangria', amount: part.amount, time: m.createdAt });
    }
    return list.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
  }, [data, payMethod]);

  // Quanto cada forma de pagamento já saiu em sangrias/saídas (ex.: pagamento do
  // motoboy). O total por forma (byMethod) já vem descontado.
  const methodOut = useMemo(() => {
    const out: Record<string, number> = {};
    for (const m of data?.open?.movements || []) {
      if (m.kind !== 'sangria' && m.kind !== 'saida') continue;
      for (const p of methodParts(m)) {
        if (p.amount > 0) out[p.method] = Math.round(((out[p.method] || 0) + p.amount) * 100) / 100;
      }
    }
    return out;
  }, [data]);

  if (!data) return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5 flex items-center justify-center" style={{ background: '#1a1520' }}>
      <div className="text-center">
        <div className="w-10 h-10 border-2 border-rose-500/30 border-t-rose-500 rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-gray-500">Carregando caixa...</p>
      </div>
    </div>
  );

  const totals = registerTotals(data.open?.movements || [], Number(data.open?.initial || 0));
  // sessões já encerradas: aparecem no histórico mesmo com o caixa aberto
  const closedHistory = (data.history || []).filter((h: any) => h.status !== 'aberto');
  // "Vendas por pagamento": o troco em PIX já abate o PIX e soma na gaveta;
  // sangrias (inclusive pagamento de motoboy) já saem da forma usada.
  const byMethod: Record<string, number> = totals.byMethod;
  // Gaveta PIX do caixa aberto (mesma regra do fechamento/cupom)
  const pixGaveta = pixGavetaDe(byMethod, totals.taxas);
  const driverPending = driverBreakdown.reduce((s, d) => s + Number(d.remaining || 0), 0);

  const payInfo = payMethod
    ? PAYMENT_METHODS.find((p) => p.id === payMethod) || { id: payMethod, label: payMethod, icon: Wallet, color: '#9ca3af' }
    : null;
  const paySales = payMethod ? (methodSales[payMethod] || []) : [];
  // um pedido pode ter mais de um pagamento na mesma forma (2 PIX): o cabecalho
  // conta o pedido uma vez e mostra quantos pagamentos existem
  const payOrderCount = new Set(paySales.map((s: any) => s.orderId || s.time)).size;
  const payFee = payMethod ? (methodFees[payMethod] || 0) : 0;
  const payOut = payMethod ? (methodOut[payMethod] || 0) : 0;
  const payNet = payMethod ? (byMethod[payMethod] || 0) : 0;
  const payTrocosTotal = payTrocos.reduce((s: number, t: any) => s + Number(t.amount || 0), 0);
  const PayIcon = payInfo?.icon || Wallet;

  // chave do "conferido": um pedido pode ter mais de uma forma (dividido),
  // por isso pedido + forma. Usa o horario quando a venda veio sem pedido.
  const checkKeyOf = (s: any) => s.key || `${s.orderId || s.time}|${s.method}`;
  const toggleCheck = async (key: string, checked: boolean) => {
    setChecks((prev) => {
      const next = { ...prev };
      if (checked) next[key] = Date.now(); else delete next[key];
      return next;
    });
    const r = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'check', key, checked }) }).then((x) => x.json()).catch(() => null);
    if (r?.error) { showToast(r.error, 'error'); load(); return; }
    if (r?.checks) setChecks(r.checks);
  };
  const toggleAllCheck = async (checked: boolean) => {
    const keys = paySales.map(checkKeyOf);
    if (!keys.length) return;
    setChecks((prev) => {
      const next = { ...prev };
      for (const k of keys) { if (checked) next[k] = Date.now(); else delete next[k]; }
      return next;
    });
    const r = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'check', keys, checked }) }).then((x) => x.json()).catch(() => null);
    if (r?.error) { showToast(r.error, 'error'); load(); return; }
    if (r?.checks) setChecks(r.checks);
  };
  const payCheckedSales = paySales.filter((s: any) => checks[checkKeyOf(s)]);
  const payCheckedTotal = payCheckedSales.reduce((s: number, x: any) => s + Number(x.amount || 0), 0);
  const paySalesTotal = paySales.reduce((s: number, x: any) => s + Number(x.amount || 0), 0);
  const payAllChecked = paySales.length > 0 && payCheckedSales.length === paySales.length;

  // Pagamento do motoboy: os dois campos somam o total (dá para dividir entre
  // dinheiro e PIX). Alterar um completa o outro com o restante.
  const driverPayTotal = payingDriver?.total || 0;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const clampDriverPart = (raw: string) => round2(Math.max(0, Math.min(driverPayTotal, Number(raw) || 0)));
  const changeDriverCash = (raw: string) => {
    const cash = clampDriverPart(raw);
    setDriverPayCash(cash);
    setDriverPayPix(round2(driverPayTotal - cash));
  };
  const changeDriverPix = (raw: string) => {
    const pix = clampDriverPart(raw);
    setDriverPayPix(pix);
    setDriverPayCash(round2(driverPayTotal - pix));
  };
  const driverPayMethod = [
    driverPayCash > 0 ? `dinheiro:${driverPayCash}` : '',
    driverPayPix > 0 ? `pix:${driverPayPix}` : '',
  ].filter(Boolean).join(',');
  const driverPayMode = driverPayCash > 0 && driverPayPix > 0 ? 'dividido' : driverPayPix > 0 ? 'pix' : 'dinheiro';
  const driverPayValid = !!driverPayMethod && Math.abs(round2(driverPayCash + driverPayPix) - round2(driverPayTotal)) < 0.005;

  // "A Receber" = pedidos do turno ainda não pagos e não concluídos/cancelados.
  // Não somam na gaveta nem nas vendas; ficam listados para conferência.
  const turnoAtual = String(data?.turno || '1');
  const receivables = orders
    .filter((o: any) => (o.turnoId || '1') === turnoAtual && !o.paidAt && !['concluido', 'cancelado'].includes(o.status))
    .sort((a: any, b: any) => Number(a.number || 0) - Number(b.number || 0));
  const receivableTotal = receivables.reduce((s: number, o: any) => s + Math.max(0, Number(o.total || 0)), 0);
  const detailDriver = driverDetail ? (driverBreakdown.find((d) => d.key === driverDetail.key) || driverDetail) : null;
  const detailDeliveries = detailDriver
    ? driverDeliveries.filter((o) => o.key === detailDriver.key).sort((a, b) => a.number - b.number)
    : [];

  const dinheiroGaveta = dinheiroPorMoeda(data.open?.movements || [], uyuPorReal, Number(data.open?.initial || 0), Number(data.open?.initialUyu || 0));
  // câmbio usado só para mostrar quanto os pesos valem em reais na tela
  const cambio = uyuPorReal > 0 ? uyuPorReal : 10;
  // dinheiro das formas de pagamento separado em reais e pesos (sem somar)
  const dinheiroFormas = data.open ? dinheiroDasFormas(data.open.movements || [], cambio) : { reais: 0, pesos: 0 };

  const printClose = (h: any) => {
    const t = registerTotals(h.movements || [], Number(h.initial || 0));
    const vendas = t.vendas, entradas = t.entradas, saidas = t.saidas + t.trocosDinheiro, taxas = t.taxas;
    const expected = t.gaveta;
    const informed = h.informed || expected;
    const rate = Number(h.rate || h.initialRate || uyuPorReal) || 10;
    const dinheiro = dinheiroPorMoeda(h.movements || [], rate, Number(h.initial || 0), Number(h.initialUyu || 0));
    const vendasDinheiro = vendasDinheiroPorMoeda(h.movements || [], rate);
    const byMethod: Record<string, number> = t.byMethod;
    const snapDay: any = (h as any).dayDelivery;
    const inicialUyu = Number(h.initialUyu || 0);
    const inicialBrl = Math.max(0, Math.round((Number(h.initial || 0) - inicialUyu / rate) * 100) / 100);
    const informadoUyu = Number(h.closeMeta?.countedUyu ?? h.informedUyu ?? 0);
    const informadoBrl = Number(h.closeMeta?.countedBrl ?? h.informedBrl ?? informed);
    // Gaveta PIX e conferência do PIX (sessões antigas podem não ter o contado)
    const pixEsperado = Number(h.closeMeta?.expectedPix ?? h.expectedPix ?? pixGavetaDe(byMethod, taxas));
    const temPix = h.closeMeta?.countedPix !== undefined || h.informedPix !== undefined;
    const informadoPix = Number(h.closeMeta?.countedPix ?? h.informedPix ?? 0);
    const diffPix = Number(h.closeMeta?.diffPix ?? h.diffPix ?? Math.round((informadoPix - pixEsperado) * 100) / 100);
    const text = cashReceiptText({
      store: 'Rincão Lanches', operator: h.operator,
      openedAt: new Date(h.openedAt).toLocaleString('pt-BR'),
      closedAt: h.closedAt ? new Date(h.closedAt).toLocaleString('pt-BR') : '—',
      initial: h.initial || 0, initialBrl: inicialBrl, initialUyu: inicialUyu,
      vendas, entradas, saidas, taxas, expected, totalExpected: t.total, informed, diff: informed - expected,
      expectedBrl: dinheiro.reais, expectedUyu: dinheiro.pesos,
      informedBrl: informadoBrl, informedUyu: informadoUyu,
      diffBrl: Math.round((informadoBrl - dinheiro.reais) * 100) / 100,
      diffUyu: Math.round((informadoUyu - dinheiro.pesos) * 100) / 100,
      byMethod, salesByMethod: t.salesByMethod,
      vendasDinheiroReais: vendasDinheiro.reais, vendasDinheiroPesos: vendasDinheiro.pesos,
      expectedPix: pixEsperado,
      informedPix: temPix ? informadoPix : undefined,
      diffPix: temPix ? diffPix : undefined,
      width: '80mm', driverTotal: h.driverTotal || 0,
      trocosPix: t.trocosPix,
      cashReais: dinheiro.reais, cashPesos: dinheiro.pesos, uyuPorReal: rate,
      orderNumbers: (h as any).orderNumbers ?? sessionOrderNumbers(h),
      driverBreakdown: (h as any).driverBreakdown ?? driverBreakdown,
      deliveryDayCount: snapDay ? snapDay.count : dayDelivery.count,
      driverDay: snapDay ? snapDay.drivers : dayDelivery.drivers,
      movements: h.movements || [],
    });
    fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, printer: 'Padrao' }) });
    printReceiptText(text);
  };

  // Reimpressão de um pedido a partir do caixa (sessão atual ou encerrada):
  // sai 1 via, com o mesmo cupom do pedido, sem alterar a contagem de impressões.
  const reprintOrder = async (so: SessionOrder) => {
    try {
      const feePct = so.orderTotal > 0 && so.cardFee > 0 ? Math.round((so.cardFee / so.orderTotal) * 100 * 100) / 100 : 0;
      const cardFeeLabel = feePct > 0 ? `Taxa cartao ${String(feePct).replace('.', ',')}%` : 'Taxa cartao';
      const comanda = receiptText({
        store: 'Rincão Lanches',
        number: Number(so.orderNumber || 0),
        date: new Date(so.createdAt || so.time).toLocaleString('pt-BR'),
        customerName: so.customer,
        customerPhone: so.customerPhone,
        items: so.items.map((it) => ({
          qty: it.qty,
          name: it.name,
          unitPrice: it.unitPrice,
          addons: it.addons.map((a) => ({ name: a.name, price: a.price, qty: a.qty })),
          note: it.note,
        })),
        payment: so.payment,
        subtotal: so.subtotal,
        fee: so.deliveryFee,
        discount: so.discount,
        total: so.orderTotal + so.cardFee,
        cardFee: so.cardFee,
        cardFeeLabel,
        addressText: so.addressText,
        type: so.type,
        driverName: so.driverName || undefined,
        motoboy: (so.note || '').match(/Motoboy:\s*([^|]+)/)?.[1]?.trim(),
        changeFor: so.changeFor || null,
        note: so.note || '',
        cancelled: so.status === 'cancelado',
        width: '80mm',
      });
      await fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: comanda, printer: 'Padrao' }) }).catch(() => {});
      printReceiptText(comanda, '80mm', { orderId: so.orderNumber || undefined });
    } catch {
      showToast('Não foi possível reimprimir o pedido', 'error');
    }
  };

  const openCash = async () => {
    if (!op.trim() || !openChecksOk) return;
    const initialValue = Math.max(0, Number(String(initial).replace(',', '.')) || 0);
    await fetch('/api/cash', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'open', operator: op.trim(), initial: initialValue, initialBrl: initialValue, initialUyu: Math.max(0, Number(initialPesos) || 0), uyuPorReal, checks: openChecks }),
    });
    setInitial('');
    setInitialPesos(0);
    setOpenChecks({});
    playCashSound();
    load();
  };

  const addMovement = async () => {
    // valor em pesos (opcional) entra convertido no total em reais e fica
    // anotado no motivo para o fechamento separar o dinheiro físico
    const pesos = movMethod === 'dinheiro' ? Math.max(0, Number(movPesos) || 0) : 0;
    const amount = Math.round((Math.max(0, Number(movAmount) || 0) + pesos / (uyuPorReal > 0 ? uyuPorReal : 10)) * 100) / 100;
    if (amount <= 0) return;
    if (!movReason.trim()) { showToast('Informe o motivo da movimentação', 'error'); return; }
    const reason = pesos > 0 ? `${movReason.trim()} (${pesos.toFixed(2)} $U)`.trim() : movReason.trim();
    const orderNumber = movType === 'troco' ? Math.floor(Number(movOrderNumber) || 0) : 0;
    const r = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'movement', kind: movType, method: movMethod, amount, reason, orderNumber: orderNumber || undefined }) }).then((x) => x.json()).catch(() => null);
    if (r?.error) {
      showToast(r.error, 'error');
      return;
    }
    setMovAmount(0);
    setMovPesos(0);
    setMovReason('');
    setMovOrderNumber('');
    playCashSound();
    load();
  };

  // Monta o resultado do fechamento para o SuccessModal e para a reimpressão.
  // Se a resposta do servidor faltar, recalcula a Gaveta PIX localmente.
  const buildCloseResult = (openData: any, r: any, informed: number, informedBrl: number, informedUyu: number, informedPix: number, tablePayment: string, extra: { driverTotal: number; driverPending: number }) => {
    const tOpen = registerTotals(openData.movements || [], Number(openData.initial || 0));
    const expectedPix = r?.expectedPix ?? pixGavetaDe(tOpen.byMethod, tOpen.taxas, tablePayment === 'pix' ? openTables.total : 0);
    const countedPix = r?.informedPix ?? informedPix;
    return {
      ...openData,
      movements: r?.movements ?? openData.movements,
      closedAt: new Date().toISOString(),
      expected: r?.expected ?? 0,
      informed: r?.informed ?? informed,
      diff: r?.diff ?? (informed - Number(openData.initial || 0)),
      informedUyu: r?.informedUyu ?? informedUyu,
      informedBrl: r?.informedBrl ?? informedBrl,
      expectedBrl: r?.expectedBrl ?? 0,
      expectedUyu: r?.expectedUyu ?? 0,
      diffBrl: r?.diffBrl ?? 0,
      diffUyu: r?.diffUyu ?? 0,
      expectedPix: Number(expectedPix),
      informedPix: Number(countedPix),
      diffPix: r?.diffPix ?? Math.round((Number(countedPix) - Number(expectedPix)) * 100) / 100,
      rate: r?.rate ?? uyuPorReal,
      driverTotal: extra.driverTotal,
      driverPending: extra.driverPending,
      driverBreakdown,
      orderNumbers: turnoOrderNumbers,
      dayDelivery,
      closedTables: r?.closedTables ?? 0,
    };
  };

  const closeCash = async (informed: number, tablePayment: string, informedBrl: number, informedUyu: number, informedPix: number) => {
    const openData = data.open;
    const currentDriverTotal = driverTotal;
    const pending = driverBreakdown.reduce((s, d) => s + Number(d.remaining || 0), 0);
    const r = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'close', informed, informedBrl, informedUyu, informedPix, uyuPorReal, tablePayment }) }).then((x) => x.json()).catch(() => null);
    playCashSound();
    setShowCloseModal(false);
    setCloseResult(buildCloseResult(openData, r, informed, informedBrl, informedUyu, informedPix, tablePayment, { driverTotal: currentDriverTotal, driverPending: pending }));
    setOpenTables({ count: 0, total: 0 });
    await load();
  };

  const endTurno = async (informed: number, tablePayment: string, informedBrl: number, informedUyu: number, informedPix: number) => {
    const openData = data.open;
    const currentDriverTotal = driverTotal;
    const pending = driverBreakdown.reduce((s, d) => s + Number(d.remaining || 0), 0);
    const r = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'close', informed, informedBrl, informedUyu, informedPix, uyuPorReal, tablePayment }) }).then((x) => x.json()).catch(() => null);
    const t = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'new_turno' }) }).then((x) => x.json()).catch(() => null);
    playCashSound();
    if (t?.error) showToast(t.error, 'error', 6000);
    else if (t?.storeClosed) showToast('Turno encerrado — loja fechada automaticamente', 'success', 5000);
    setShowCloseModal(false);
    setDriverTotal(0);
    setDriverBreakdown([]);
    setCloseResult(buildCloseResult(openData, r, informed, informedBrl, informedUyu, informedPix, tablePayment, { driverTotal: currentDriverTotal, driverPending: pending }));
    setOpenTables({ count: 0, total: 0 });
    await load();
  };

  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5" style={{ background: '#1a1520', color: '#f0e8e0' }}>
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>
            <Wallet size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-lg font-black text-white">Caixa</h1>
            <p className="text-[10px] text-gray-500">
              {data.open ? `Aberto por ${data.open.operator}` : 'Nenhum caixa aberto'}
            </p>
          </div>
        </div>
        {data.open && (
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
            <span className="text-[10px] font-bold text-green-400">ABERTO</span>
          </div>
        )}
      </div>

      {!data.open ? (
        <div className="max-w-md mx-auto mt-8">
          <div className="rounded-2xl p-6" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
            <div className="text-center mb-5">
              <div className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: 'linear-gradient(135deg, rgba(225,29,72,0.15), rgba(190,18,60,0.15))', border: '1px solid rgba(225,29,72,0.2)' }}>
                <Lock size={24} className="text-rose-400" />
              </div>
              <h2 className="text-sm font-bold text-white mb-1">Abertura de Caixa</h2>
              <p className="text-[11px] text-gray-500">Preencha os dados para abrir o caixa</p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1 block">Operador</label>
                <input value={op} onChange={(e) => setOp(e.target.value)} placeholder="Nome do operador"
                  className="w-full px-3 py-2.5 rounded-xl text-sm outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50"
                  style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
              </div>
              <div>
                <label className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1 block">Valor inicial (troco)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-bold">R$</span>
                  <input type="number" min="0" step="0.01" placeholder="0,00" value={initial} onChange={(e) => setInitial(e.target.value)}
                    className="w-full pl-10 pr-3 py-2.5 rounded-xl text-sm font-bold outline-none transition-all duration-200 focus:border-rose-500/50"
                    style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                </div>
              </div>
              <div>
                <label className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1 block">Valor inicial em pesos (opcional)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-bold">$U</span>
                  <input type="number" min="0" step="0.01" placeholder="0,00" value={initialPesos || ''} onChange={(e) => setInitialPesos(Number(e.target.value))}
                    className="w-full pl-10 pr-3 py-2.5 rounded-xl text-sm font-bold outline-none transition-all duration-200 focus:border-rose-500/50"
                    style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                </div>
                <p className="text-[10px] text-gray-500 mt-1">Câmbio 1 R$ = {uyuPorReal} $U · fundo total: {BRL((Number(String(initial).replace(',', '.')) || 0) + (Number(initialPesos) || 0) / (uyuPorReal > 0 ? uyuPorReal : 10))}</p>
              </div>
              <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-2">Conferência antes de abrir</p>
                <div className="space-y-1.5">
                  {OPEN_CHECKS.map((c) => {
                    const done = !!openChecks[c.id];
                    return (
                      <button key={c.id} type="button" onClick={() => setOpenChecks((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-all"
                        style={done
                          ? { background: 'rgba(34,197,94,0.10)', border: '1px solid rgba(34,197,94,0.35)' }
                          : { background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                        <span className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
                          style={done
                            ? { background: 'rgba(34,197,94,0.25)', border: '1px solid rgba(34,197,94,0.6)', color: '#4ade80' }
                            : { background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.16)', color: '#5b6472' }}>
                          <Check size={12} strokeWidth={done ? 3 : 2} />
                        </span>
                        <span className="text-[11px] font-bold" style={{ color: done ? '#86efac' : '#c0b8c8' }}>{c.label}</span>
                      </button>
                    );
                  })}
                </div>
                {!openChecksOk && (
                  <p className="text-[10px] text-gray-500 mt-2">Marque os três itens para liberar a abertura do caixa.</p>
                )}
              </div>
              <button disabled={!op.trim() || !openChecksOk} onClick={openCash}
                className="w-full py-3 rounded-xl text-sm font-bold text-white pdv-btn-hover disabled:opacity-30 mt-1"
                style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)', boxShadow: '0 4px 20px rgba(34,197,94,0.3)' }}>
                Abrir caixa
              </button>
            </div>
          </div>

        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
            <StatCard icon={Wallet} label="Gaveta em reais" value={BRL(dinheiroGaveta.reais)} color="#22c55e" sub="dinheiro físico em R$" />
            <StatCard icon={Coins} label="Gaveta em pesos" value={formatarPesoUruguaio(dinheiroGaveta.pesos)} color="#38bdf8" sub="dinheiro físico em $U" />
            <StatCard icon={Smartphone} label="Gaveta PIX" value={BRL(pixGaveta)} color={pixGaveta >= 0 ? '#2dd4bf' : '#ef4444'} sub="PIX líquido (vendas − sangrias − trocos − taxas)" />
            <StatCard icon={TrendingUp} label="Vendas" value={BRL(totals.vendas)} color="#3b82f6" />
            <StatCard icon={ArrowDownCircle} label="Suprimentos" value={BRL(totals.entradas)} color="#8b5cf6" sub={`${data.open.movements.filter((m: any) => m.kind === 'suprimento').length} registro(s)`} />
            <StatCard icon={ArrowUpCircle} label="Sangrias" value={BRL(totals.saidas)} color="#ef4444" sub={`${data.open.movements.filter((m: any) => m.kind === 'sangria').length} registro(s)`} />
            {totals.trocosPix > 0 && (
              <StatCard icon={HandCoins} label="Trocos em PIX" value={BRL(totals.trocosPix)} color="#f59e0b" sub="saiu do PIX e ficou na gaveta" />
            )}
            {totals.taxas > 0 && (
              <StatCard icon={ArrowUpCircle} label="Taxas Mercado Pago" value={BRL(totals.taxas)} color="#f97316" sub={`${data.open.movements.filter((m: any) => m.kind === 'taxa').length} PIX`} />
            )}
            {driverTotal > 0 && (
              <button onClick={() => setShowDriverModal(true)} className="text-left rounded-2xl p-4 pdv-hover transition-all duration-300" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: '#f59e0b15', border: '1px solid #f59e0b30' }}>
                    <Receipt size={18} style={{ color: '#f59e0b' }} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] uppercase tracking-wider font-bold" style={{ color: '#6b7280' }}>Motoboys</p>
                    <p className="text-lg font-black text-white truncate">{BRL(driverTotal)}</p>
                    <p className="text-[10px] font-bold" style={{ color: '#f59e0b' }}>Toque para pagar</p>
                  </div>
                </div>
              </button>
            )}
          </div>

          <div className="grid lg:grid-cols-3 gap-3 mb-5">
            <div className="lg:col-span-2 rounded-2xl p-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
              <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-3">Vendas por pagamento</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {PAYMENT_METHODS.map((p) => {
                  const Icon = p.icon;
                  const val = byMethod[p.id] || 0;
                  const out = methodOut[p.id] || 0;
                  const fee = methodFees[p.id] || 0;
                  const count = new Set((methodSales[p.id] || []).map((s: any) => s.orderId || s.time)).size;
                  return (
                    <button key={p.id} type="button" onClick={() => setPayMethod(p.id)}
                      title={`Ver os pedidos pagos em ${p.label} — ${p.id === 'dinheiro' && dinheiroFormas.pesos > 0 ? `${BRL(dinheiroFormas.reais)} em reais e ${formatarPesoUruguaio(dinheiroFormas.pesos)} em pesos` : `${BRL(val)} no caixa`}${out > 0.005 ? ` (já descontado ${BRL(out)} em sangrias)` : ''}${fee > 0 ? ` / ${BRL(val + fee)} com taxa` : ''}${p.id === 'pix' && totals.taxas > 0.005 ? ` / taxa MP −${BRL(totals.taxas)} (gaveta PIX ${BRL(pixGaveta)})` : ''}`}
                      className="rounded-xl p-3 text-center pdv-hover transition-all duration-200 hover:brightness-125 active:scale-[0.97]"
                      style={{ background: `${p.color}08`, border: `1px solid ${p.color}20`, cursor: 'pointer' }}>
                      <Icon size={18} className="mx-auto mb-1.5" style={{ color: p.color }} />
                      <p className="text-[10px] font-bold text-gray-400">{p.label}</p>
                      {p.id === 'dinheiro' && dinheiroFormas.pesos > 0 ? (
                        // reais e pesos entram separados, sem somar um no outro
                        <>
                          <p className="text-sm font-black" style={{ color: p.color }}>{BRL(dinheiroFormas.reais)}</p>
                          <p className="text-sm font-black" style={{ color: '#38bdf8' }}>{formatarPesoUruguaio(dinheiroFormas.pesos)}</p>
                        </>
                      ) : (
                        <p className="text-sm font-black" style={{ color: p.color }}>{BRL(val)}</p>
                      )}
                      {p.id === 'dinheiro' && dinheiroFormas.pesos > 0 ? (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#4b5563' }}>reais e pesos separados</p>
                      ) : fee > 0.005 ? (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#d1d5db' }}>
                          com taxa <span className="font-black">{BRL(val + fee)}</span>
                        </p>
                      ) : p.id === 'pix' && totals.taxas > 0.005 ? (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#fb923c' }}>
                          taxa MP −<span className="font-black">{BRL(totals.taxas)}</span>
                        </p>
                      ) : (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#4b5563' }}>sem taxa</p>
                      )}
                      {p.id === 'pix' && totals.taxas > 0.005 && (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#2dd4bf' }}>gaveta {BRL(pixGaveta)}</p>
                      )}
                      {out > 0.005 && (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#f87171' }}>−{BRL(out)} em sangrias</p>
                      )}
                      <p className="text-[9px] font-bold mt-0.5" style={{ color: '#6b7280' }}>
                        {count === 0 ? 'sem vendas' : `${count} pedido${count > 1 ? 's' : ''}`}
                      </p>
                    </button>
                  );
                })}
                {extraMethods(byMethod).map(([k, v]) => {
                  const fee = methodFees[k] || 0;
                  const out = methodOut[k] || 0;
                  const count = new Set((methodSales[k] || []).map((s: any) => s.orderId || s.time)).size;
                  return (
                    <button key={k} type="button" onClick={() => setPayMethod(k)}
                      title={`Ver os pedidos pagos em ${k} — ${BRL(v)} no caixa${out > 0.005 ? ` (já descontado ${BRL(out)} em sangrias)` : ''}${fee > 0 ? ` / ${BRL(v + fee)} com taxa` : ''}`}
                      className="rounded-xl p-3 text-center pdv-hover transition-all duration-200 hover:brightness-125 active:scale-[0.97]"
                      style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }}>
                      <Wallet size={18} className="mx-auto mb-1.5 text-gray-400" />
                      <p className="text-[10px] font-bold text-gray-400">{k}</p>
                      <p className="text-sm font-black text-gray-200">{BRL(v)}</p>
                      {fee > 0.005 ? (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#d1d5db' }}>
                          com taxa <span className="font-black">{BRL(v + fee)}</span>
                        </p>
                      ) : (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#4b5563' }}>sem taxa</p>
                      )}
                      {out > 0.005 && (
                        <p className="text-[9px] font-bold leading-tight" style={{ color: '#f87171' }}>−{BRL(out)} em sangrias</p>
                      )}
                      <p className="text-[9px] font-bold mt-0.5" style={{ color: '#6b7280' }}>
                        {count === 0 ? 'sem vendas' : `${count} pedido${count > 1 ? 's' : ''}`}
                      </p>
                    </button>
                  );
                })}
              </div>
              <button onClick={() => setShowReceivable(true)}
                title="Pedidos ainda não pagos e não concluídos — não entram na gaveta"
                className="w-full mt-2 rounded-xl px-3 py-2.5 flex items-center gap-3 text-left pdv-hover transition-all duration-200 hover:brightness-125 active:scale-[0.99]"
                style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.22)' }}>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'rgba(245,158,11,0.12)' }}>
                  <Clock size={14} style={{ color: '#f59e0b' }} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] uppercase tracking-wider font-bold" style={{ color: '#f59e0b' }}>A Receber</p>
                  <p className="text-[10px] font-bold" style={{ color: '#6b7280' }}>
                    {receivables.length === 0 ? 'nenhum pedido em aberto' : `${receivables.length} pedido${receivables.length > 1 ? 's' : ''} ainda não pago${receivables.length > 1 ? 's' : ''}`}
                  </p>
                </div>
                <p className="text-sm font-black shrink-0" style={{ color: '#f59e0b' }}>{BRL(receivableTotal)}</p>
                <ArrowUpRight size={14} className="shrink-0" style={{ color: '#f59e0b' }} />
              </button>
            </div>

            <div className="rounded-2xl p-5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
              <p className="text-xs uppercase tracking-wider font-bold text-gray-500 mb-4">Registrar movimentação</p>
              <div className="flex gap-2 mb-4">
                {MOVEMENT_TYPES.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button key={t.id} onClick={() => setMovType(t.id)}
                      className="flex-1 flex items-center justify-center gap-2 py-4 rounded-xl text-sm font-bold pdv-btn-hover transition-all"
                      style={movType === t.id
                        ? { background: `${t.color}15`, color: t.color, border: `1px solid ${t.color}40` }
                        : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
                      <Icon size={17} />{t.label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-2 mb-4">
                {MOVEMENT_METHODS.map((p) => {
                  const Icon = p.icon;
                  return (
                    <button key={p.id} onClick={() => setMovMethod(p.id)}
                      className="flex flex-col items-center justify-center gap-1 py-3 rounded-xl text-xs font-bold pdv-btn-hover transition-all"
                      style={movMethod === p.id
                        ? { background: `${p.color}15`, color: p.color, border: `1px solid ${p.color}30` }
                        : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
                      <Icon size={16} />{p.label}
                    </button>
                  );
                })}
              </div>
              <div className="space-y-3">
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-bold">R$</span>
                  <input type="number" value={movAmount || ''} onChange={(e) => setMovAmount(Number(e.target.value))} placeholder="0,00"
                    className="w-full pl-11 pr-4 py-4 rounded-xl text-lg font-bold outline-none transition-all duration-200 focus:border-rose-500/50"
                    style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                </div>
                {movMethod === 'dinheiro' && (
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-bold">$U</span>
                    <input type="number" value={movPesos || ''} onChange={(e) => setMovPesos(Number(e.target.value))} placeholder="Valor em pesos (opcional)"
                      className="w-full pl-11 pr-4 py-4 rounded-xl text-base font-bold outline-none transition-all duration-200 focus:border-rose-500/50"
                      style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                  </div>
                )}
                {(movAmount > 0 || movPesos > 0) && (
                  <p className="text-[10px] text-gray-500 px-1">
                    Total: {BRL((Number(movAmount) || 0) + (movMethod === 'dinheiro' ? (Number(movPesos) || 0) / (uyuPorReal > 0 ? uyuPorReal : 10) : 0))} · câmbio 1 R$ = {uyuPorReal} $U
                  </p>
                )}
                {movType === 'troco' && (
                  <>
                    <input value={movOrderNumber} onChange={(e) => setMovOrderNumber(e.target.value.replace(/\D/g, ''))} inputMode="numeric"
                      placeholder="Nº do pedido (opcional)"
                      className="w-full px-4 py-4 rounded-xl text-base outline-none transition-all duration-200 focus:border-rose-500/50"
                      style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                    <p className="text-[10px] px-1" style={{ color: movMethod === 'pix' ? '#f59e0b' : '#9ca3af' }}>
                      {movMethod === 'pix'
                        ? `Troco em PIX: sai ${BRL(Number(movAmount) || 0)} do PIX e o dinheiro fica na gaveta (ligado ao pedido).`
                        : `Troco em dinheiro: sai ${BRL(Number(movAmount) || 0)} da gaveta.`}
                    </p>
                  </>
                )}
                <input value={movReason} onChange={(e) => setMovReason(e.target.value)} placeholder={movType === 'troco' ? 'Motivo (ex.: Troco pedido #123)' : 'Motivo da movimentação'}
                  className="w-full px-4 py-4 rounded-xl text-base outline-none transition-all duration-200 focus:border-rose-500/50"
                  style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                <button disabled={(movAmount <= 0 && (movMethod !== 'dinheiro' || movPesos <= 0)) || !movReason.trim()} onClick={addMovement}
                  className="w-full py-4 rounded-xl text-base font-bold text-white pdv-btn-hover disabled:opacity-30"
                  style={{ background: movType === 'suprimento' ? 'linear-gradient(135deg, #22c55e, #16a34a)' : movType === 'troco' ? 'linear-gradient(135deg, #f59e0b, #d97706)' : 'linear-gradient(135deg, #ef4444, #dc2626)' }}>
                  {movType === 'sangria' ? 'Registrar sangria' : movType === 'troco' ? 'Registrar troco' : 'Registrar suprimento'}
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl p-4 mb-5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="flex items-center justify-between mb-3">
              <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500">Movimentações</p>
              <span className="text-[10px] font-bold text-gray-600">{data.open.movements.length} registro(s)</span>
            </div>
            <div className="space-y-1 max-h-[300px] overflow-y-auto scrollbar-hide">
              {data.open.movements.length === 0 && (
                <p className="text-xs text-gray-600 text-center py-6">Nenhuma movimentação ainda</p>
              )}
              {[...data.open.movements].reverse().map((m: any) => (
                <MovementItem key={m.id} m={m} />
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <button onClick={async () => {
              const now = new Date();
              const text = cashReceiptText({
                store: 'Rincão Lanches', operator: data.open.operator,
                openedAt: new Date(data.open.openedAt).toLocaleString('pt-BR'),
                closedAt: now.toLocaleString('pt-BR'),
                initial: data.open.initial, initialBrl: Math.max(0, Math.round((Number(data.open.initial || 0) - Number(data.open.initialUyu || 0) / cambio) * 100) / 100), initialUyu: Number(data.open.initialUyu || 0),
                vendas: totals.vendas, entradas: totals.entradas,
                saidas: totals.saidas + totals.trocosDinheiro, taxas: totals.taxas, expected: totals.gaveta, totalExpected: totals.total, informed: totals.gaveta, diff: 0,
                expectedBrl: dinheiroGaveta.reais, expectedUyu: dinheiroGaveta.pesos,
                informedBrl: dinheiroGaveta.reais, informedUyu: dinheiroGaveta.pesos, diffBrl: 0, diffUyu: 0,
                cashReais: dinheiroGaveta.reais, cashPesos: dinheiroGaveta.pesos, uyuPorReal, trocosPix: totals.trocosPix,
                salesByMethod: totals.salesByMethod,
                vendasDinheiroReais: vendasDinheiroPorMoeda(data.open.movements || [], cambio).reais,
                vendasDinheiroPesos: vendasDinheiroPorMoeda(data.open.movements || [], cambio).pesos,
                expectedPix: pixGavetaDe(byMethod, totals.taxas),
                byMethod, width: '80mm', orderNumbers: turnoOrderNumbers, driverBreakdown,
                deliveryDayCount: dayDelivery.count, driverDay: dayDelivery.drivers,
                movements: data.open.movements || [],
              });
              await fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, printer: 'Padrao' }) });
              printReceiptText(text);
            }}
              className="flex-1 py-3 rounded-xl text-xs font-bold pdv-btn-hover"
              style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
              <span className="inline-flex items-center justify-center gap-1.5"><Printer size={13} /> Imprimir resumo</span>
            </button>
            <button onClick={() => setShowCloseModal(true)}
              className="flex-1 py-3 rounded-xl text-xs font-bold text-white pdv-btn-hover"
              style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)', boxShadow: '0 4px 20px rgba(225,29,72,0.3)' }}>
              Fechar caixa
            </button>
          </div>
        </>
      )}

      {closedHistory.length > 0 && (
        <div className={!data.open ? 'max-w-md mx-auto mt-6' : 'mt-6'}>
          <div className="flex items-center gap-2 mb-1">
            <History size={14} className="text-gray-500" />
            <h2 className="text-xs font-bold text-gray-400 uppercase tracking-wider">Sessões anteriores</h2>
            <span className="text-[10px] font-bold text-gray-600">({closedHistory.length})</span>
          </div>
          <p className="text-[10px] text-gray-600 mb-3">Toque em uma sessão para ver o resumo, os pedidos, a gaveta e imprimir o cupom.</p>
          <div className="space-y-2">
            {closedHistory.map((h: any) => {
              const t = registerTotals(h.movements || [], Number(h.initial || 0));
              const vendas = t.vendas, entradas = t.entradas, saidas = t.saidas, taxas = t.taxas;
              const expected = t.gaveta;
              const informed = h.informed ?? expected;
              const isExpanded = historyOpen === h.id;
              const salesByMethodH = t.salesByMethod;
              const rateH = Number(h.initialRate || uyuPorReal) || 10;
              const dinheiroH = dinheiroPorMoeda(h.movements || [], rateH, Number(h.initial || 0), Number(h.initialUyu || 0));
              const vendasDinheiroH = vendasDinheiroPorMoeda(h.movements || [], rateH);
              const contadoUyu = Number(h.closeMeta?.countedUyu ?? h.informedUyu ?? 0);
              const contadoReais = Number(h.closeMeta?.countedBrl ?? h.informedBrl ?? informed);
              const diffReaisH = Math.round((contadoReais - dinheiroH.reais) * 100) / 100;
              const diffUyuH = Math.round((contadoUyu - dinheiroH.pesos) * 100) / 100;
              // Gaveta PIX e conferência do PIX (sessões antigas podem não ter o contado)
              const pixEsperadoH = Number(h.closeMeta?.expectedPix ?? pixGavetaDe(t.byMethod, taxas));
              const temPixH = h.closeMeta?.countedPix !== undefined || h.informedPix !== undefined;
              const contadoPixH = Number(h.closeMeta?.countedPix ?? h.informedPix ?? 0);
              const diffPixH = Number(h.closeMeta?.diffPix ?? Math.round((contadoPixH - pixEsperadoH) * 100) / 100);
              const ordersH = sessionOrders(h);
              const ordersCountH = ordersH.length;

              return (
                <div key={h.id} className="rounded-xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div className="flex items-center justify-between px-3 py-2.5 cursor-pointer pdv-hover" onClick={() => setHistoryOpen(isExpanded ? null : h.id)}>
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-2 h-2 rounded-full bg-gray-600 shrink-0" />
                      <span className="text-xs font-bold text-white truncate">{h.operator}</span>
                      <span className="text-[10px] text-gray-500 truncate">• {new Date(h.openedAt).toLocaleString('pt-BR')}</span>
                      {h.closedAt && <span className="text-[10px] text-gray-600 truncate">→ {new Date(h.closedAt).toLocaleString('pt-BR')}</span>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <p className="text-xs font-bold text-white">{BRL(vendas)}</p>
                        <p className="text-[9px] font-bold text-gray-600">{ordersCountH} pedido{ordersCountH === 1 ? '' : 's'}</p>
                      </div>
                      {isExpanded ? <ChevronUp size={12} className="text-gray-500" /> : <ChevronDown size={12} className="text-gray-500" />}
                    </div>
                  </div>
                  {isExpanded && (
                    <div className="px-3 pb-3 space-y-2" style={{ borderTop: '1px solid rgba(255,255,255,0.04)' }}>
                      <div className="pt-2 grid grid-cols-2 gap-2 text-[11px]">
                        <div className="rounded-lg p-2" style={{ background: 'rgba(255,255,255,0.03)' }}>
                          <p className="text-gray-500 font-bold">Inicial</p><p className="text-white font-black">{BRL(h.initial || 0)}</p>
                          {Number(h.initialUyu || 0) > 0 && <p className="text-[10px] font-bold text-sky-400">+ {formatarPesoUruguaio(Number(h.initialUyu))}</p>}
                        </div>
                        {entradas > 0 && <div className="rounded-lg p-2" style={{ background: 'rgba(255,255,255,0.03)' }}>
                          <p className="text-gray-500 font-bold">Suprimentos</p><p className="text-blue-400 font-black">{BRL(entradas)}</p>
                        </div>}
                        {saidas > 0 && <div className="rounded-lg p-2" style={{ background: 'rgba(255,255,255,0.03)' }}>
                          <p className="text-gray-500 font-bold">Sangrias</p><p className="text-red-400 font-black">{BRL(saidas)}</p>
                        </div>}
                        {t.trocosPix > 0 && <div className="rounded-lg p-2" style={{ background: 'rgba(255,255,255,0.03)' }}>
                          <p className="text-gray-500 font-bold">Trocos em PIX</p><p className="text-amber-400 font-black">{BRL(t.trocosPix)}</p>
                        </div>}
                        {taxas > 0 && <div className="rounded-lg p-2" style={{ background: 'rgba(255,255,255,0.03)' }}>
                          <p className="text-gray-500 font-bold">Taxas MP</p><p className="text-red-400 font-black">{BRL(taxas)}</p>
                        </div>}
                      </div>
                      <JustifiedMovements movements={h.movements || []} />
                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1">Vendas por pagamento <span className="normal-case tracking-normal font-bold text-gray-600">(bruto, antes das sangrias)</span></p>
                        <div className="flex flex-wrap gap-1.5">
                          {PAYMENT_METHODS.map((p) => {
                            const val = salesByMethodH[p.id] || 0;
                            if (val === 0) return null;
                            const Icon = p.icon;
                            if (p.id === 'dinheiro' && vendasDinheiroH.pesos > 0) {
                              return (
                                <span key={p.id} className="flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${p.color}15`, color: p.color }}>
                                  <Icon size={8} />Dinheiro em reais: {BRL(vendasDinheiroH.reais)}
                                </span>
                              );
                            }
                            return (
                              <span key={p.id} className="flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${p.color}15`, color: p.color }}>
                                <Icon size={8} />{p.label}: {BRL(val)}
                              </span>
                            );
                          })}
                          {vendasDinheiroH.pesos > 0 && (
                            <span className="flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(56,189,248,0.12)', color: '#38bdf8' }}>
                              <Coins size={8} />Dinheiro em pesos: {formatarPesoUruguaio(vendasDinheiroH.pesos)}
                            </span>
                          )}
                          {extraMethods(salesByMethodH).map(([k, v]) => (
                            <span key={k} className="flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.06)', color: '#d1d5db' }}>
                              {k}: {BRL(v)}
                            </span>
                          ))}
                        </div>
                      </div>
                      {/* Vendas logo antes das gavetas */}
                      <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                        <div className="flex items-center justify-between text-xs pb-1.5 mb-1.5" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                          <span className="text-gray-300 font-bold">Vendas (todas as formas)</span>
                          <span className="text-green-400 font-black">{BRL(vendas)}</span>
                        </div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1.5">Gavetas <span className="normal-case tracking-normal font-bold text-gray-600">(já descontadas sangrias, trocos e taxas)</span></p>
                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-gray-300 font-bold">Dinheiro em reais</span><span className="text-white font-black">{BRL(dinheiroH.reais)}</span>
                          </div>
                          <div className="flex justify-between text-xs">
                            <span className="text-gray-300 font-bold">Dinheiro em pesos</span><span className="text-sky-400 font-black">{formatarPesoUruguaio(dinheiroH.pesos)}</span>
                          </div>
                          <div className="flex justify-between text-xs">
                            <span className="text-gray-300 font-bold">PIX</span><span className={`font-black ${pixEsperadoH >= 0 ? 'text-green-400' : 'text-red-400'}`}>{BRL(pixEsperadoH)}</span>
                          </div>
                        </div>
                        {(() => {
                          const cartoesH: { label: string; value: number; color: string }[] = [];
                          for (const p of PAYMENT_METHODS) {
                            if (p.id !== 'debito' && p.id !== 'credito') continue;
                            const v = Number(t.byMethod[p.id]) || 0;
                            if (Math.abs(v) >= 0.005) cartoesH.push({ label: p.label, value: v, color: p.color });
                          }
                          for (const [k, v] of extraMethods(t.byMethod)) {
                            if (Math.abs(v) >= 0.005) cartoesH.push({ label: k, value: v, color: '#9ca3af' });
                          }
                          if (!cartoesH.length) return null;
                          return (
                            <div className="mt-2 pt-1.5" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                              <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500 mb-1.5">Cartões <span className="normal-case tracking-normal font-bold text-gray-600">(já descontadas sangrias)</span></p>
                              <div className="space-y-1">
                                {cartoesH.map((c) => (
                                  <div key={c.label} className="flex justify-between text-xs">
                                    <span className="text-gray-300 font-bold">{c.label}</span><span className="font-black" style={{ color: c.color }}>{BRL(c.value)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })()}
                        <div className="flex justify-between text-xs pt-1.5 mt-2" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                          <span className="text-gray-400">Total geral (gavetas + cartões)</span><span className="text-gray-300 font-bold">{BRL(t.total)}</span>
                        </div>
                      </div>
                      <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-[10px] uppercase tracking-wider font-bold text-gray-500">Pedidos da sessão</p>
                          <span className="text-[10px] font-bold text-gray-600">
                            {ordersCountH === 0 ? 'nenhum pedido' : `${ordersCountH} pedido${ordersCountH > 1 ? 's' : ''} • ${BRL(vendas)}`}
                            {ordersH.reduce((s, o) => s + o.payments.length, 0) > ordersCountH ? ` • ${ordersH.reduce((s, o) => s + o.payments.length, 0)} pagamentos` : ''}
                          </span>
                        </div>
                        {ordersH.length === 0 ? (
                          <p className="text-[11px] text-gray-600 text-center py-2">Nenhuma venda nesta sessão.</p>
                        ) : (
                          <div className="space-y-1.5 max-h-[420px] overflow-y-auto scrollbar-hide">
                            {ordersH.map((so) => {
                              const st = statusMeta(so.status);
                              const stColor = '#f59e0b';
                              const detailKey = `${h.id}:${so.key}`;
                              const isOrderOpen = orderOpen === detailKey;
                              const obs = notaVisivel(so.note);
                              const tipoLabel = so.type === 'entrega' ? 'entrega' : so.type === 'retirada' ? 'retirada' : so.type === 'local' ? 'no local' : so.type === 'mesa' ? 'mesa' : so.type === 'balcao' ? 'balcão' : so.type;
                              return (
                                <div key={so.key} className="rounded-lg overflow-hidden" style={{ background: 'rgba(255,255,255,0.02)', border: isOrderOpen ? '1px solid rgba(245,158,11,0.35)' : '1px solid transparent' }}>
                                  <div role="button" tabIndex={0} title={isOrderOpen ? 'Fechar detalhes do pedido' : 'Ver detalhes do pedido'}
                                    onClick={() => setOrderOpen(isOrderOpen ? null : detailKey)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOrderOpen(isOrderOpen ? null : detailKey); } }}
                                    className="px-2.5 py-2 cursor-pointer pdv-hover">
                                    <div className="flex items-start gap-2.5">
                                      <div className="w-14 shrink-0 text-center">
                                        <p className="text-[8px] uppercase tracking-wider font-bold" style={{ color: '#6b7280' }}>Pedido</p>
                                        {so.orderNumber ? (
                                          <p className="text-sm font-black leading-tight" style={{ color: stColor }}>#{so.orderNumber}</p>
                                        ) : (
                                          <p className="text-sm font-black leading-tight" style={{ color: stColor }}>—</p>
                                        )}
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <p className="text-[11px] font-bold text-white truncate">{so.customer || 'Sem nome'}</p>
                                        <p className="text-[9px] flex items-center gap-1 flex-wrap font-bold leading-tight mt-0.5" style={{ color: '#6b7280' }}>
                                          <Clock size={8} /> {new Date(so.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                                          {so.type && <span>• {tipoLabel}</span>}
                                          {st && <span style={{ color: st.color }}>• {st.label}</span>}
                                        </p>
                                      </div>
                                      <div className="text-right shrink-0">
                                        <p className="text-[11px] font-black tabular-nums text-white">{BRL(so.orderTotal)}</p>
                                        {so.payments.length > 1 && <p className="text-[9px] font-bold" style={{ color: '#6b7280' }}>{so.payments.length} pagamentos</p>}
                                        <span className="inline-flex items-center gap-0.5 text-[9px] font-bold" style={{ color: isOrderOpen ? '#f59e0b' : '#6b7280' }}>
                                          {isOrderOpen ? 'fechar' : 'detalhes'} {isOrderOpen ? <ChevronUp size={9} /> : <ChevronDown size={9} />}
                                        </span>
                                      </div>
                                    </div>
                                    {so.items.length > 0 ? (
                                      <ul className="mt-1.5 pl-1 space-y-0.5">
                                        {so.items.map((it, ii) => (
                                          <li key={ii} className="text-[10px] leading-snug" style={{ color: '#c0b8c8' }}>
                                            <span className="font-bold text-white">{it.qty}x</span> {it.name}
                                            {it.addons.length > 0 && <span style={{ color: '#8a7a6a' }}> + {it.addons.map((a) => `${a.qty > 1 ? `${a.qty}x ` : ''}${a.name}`).join(', ')}</span>}
                                            {it.note && <span style={{ color: '#f59e0b' }}> — {it.note}</span>}
                                          </li>
                                        ))}
                                      </ul>
                                    ) : (
                                      <p className="mt-1 pl-1 text-[9px] font-bold" style={{ color: '#6b7280' }}>Itens não disponíveis para este pedido.</p>
                                    )}
                                    <div className="flex items-center gap-1 flex-wrap mt-1.5">
                                      {so.payments.map((p, pi) => {
                                        const info = PAYMENT_METHODS.find((x) => x.id === p.method);
                                        const color = info?.color || '#9ca3af';
                                        const label = info?.label || p.method;
                                        const Icon = info?.icon;
                                        return (
                                          <span key={pi} className="flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: `${color}15`, color }}>
                                            {Icon && <Icon size={8} />}{label}: {BRL(p.amount)}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                  {isOrderOpen && (
                                    <div className="px-3 pb-3 pt-2 space-y-2" style={{ borderTop: '1px solid rgba(255,255,255,0.06)', background: 'rgba(0,0,0,0.18)' }}>
                                      <div className="text-[10px] space-y-0.5" style={{ color: '#c0b8c8' }}>
                                        <p>
                                          <span className="font-bold text-white">{so.customer || 'Sem nome'}</span>
                                          {so.customerPhone ? ` • ${so.customerPhone}` : ''}
                                          {so.paidAt ? ' • pago' : ''}
                                        </p>
                                        {so.addressText && <p>Endereço: {so.addressText}</p>}
                                        {so.driverName && <p>Entregador: {so.driverName}</p>}
                                        <div className="flex flex-wrap items-center gap-2 pt-1">
                                          <button onClick={(e) => { e.stopPropagation(); void reprintOrder(so); }} title="Reimprimir o cupom deste pedido"
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold pdv-hover"
                                            style={{ background: 'rgba(245,158,11,0.14)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.35)' }}>
                                            <Printer size={10} /> Reimprimir pedido
                                          </button>
                                          {so.orderNumber ? (
                                            <a href={`/admin/pedidos?pedido=${so.orderNumber}`} className="inline-flex items-center gap-0.5 font-bold hover:underline" style={{ color: '#9ca3af' }}>
                                              Abrir no painel de pedidos <ArrowUpRight size={9} />
                                            </a>
                                          ) : null}
                                        </div>
                                      </div>
                                      {so.items.length > 0 && (
                                        <div className="rounded-lg p-2 space-y-1" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                                          {so.items.map((it, ii) => {
                                            const extra = it.addons.reduce((s, a) => s + a.price * a.qty, 0);
                                            const itemTotal = it.qty * (it.unitPrice + extra);
                                            return (
                                              <div key={ii} className="flex items-start justify-between gap-2 text-[10px]">
                                                <div className="min-w-0">
                                                  <p className="text-white leading-snug"><span className="font-black">{it.qty}x</span> {it.name}</p>
                                                  {it.addons.length > 0 && (
                                                    <p className="leading-snug" style={{ color: '#a78bfa' }}>
                                                      {it.addons.map((a, ai) => `+ ${a.qty > 1 ? `${a.qty}x ` : ''}${a.name}${a.price > 0 ? ` (${BRL(a.price * a.qty)})` : ''}`).join(' • ')}
                                                    </p>
                                                  )}
                                                  {it.note && <p style={{ color: '#f59e0b' }}>Obs: {it.note}</p>}
                                                </div>
                                                <p className="font-bold text-white tabular-nums shrink-0">{BRL(itemTotal)}</p>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                      <div className="rounded-lg p-2 text-[10px] space-y-0.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                                        {so.subtotal > 0 && <div className="flex justify-between" style={{ color: '#b8b0c0' }}><span>Subtotal</span><span>{BRL(so.subtotal)}</span></div>}
                                        {so.deliveryFee > 0 && <div className="flex justify-between" style={{ color: '#b8b0c0' }}><span>Entrega</span><span>{BRL(so.deliveryFee)}</span></div>}
                                        {so.discount > 0 && <div className="flex justify-between" style={{ color: '#4ade80' }}><span>Desconto</span><span>-{BRL(so.discount)}</span></div>}
                                        {so.cardFee > 0 && <div className="flex justify-between" style={{ color: '#b8b0c0' }}><span>Taxa do cartão</span><span>{BRL(so.cardFee)}</span></div>}
                                        <div className="flex justify-between font-black text-white text-[11px] pt-0.5" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                                          <span>Total do pedido</span><span>{BRL(so.orderTotal + so.cardFee)}</span>
                                        </div>
                                        {so.changeFor > 0 && <p style={{ color: '#8a7a6a' }}>Troco para {BRL(so.changeFor)}</p>}
                                      </div>
                                      {obs && (
                                        <p className="text-[10px] whitespace-pre-wrap rounded-lg p-2" style={{ background: 'rgba(255,255,255,0.03)', color: '#e5e7eb' }}>
                                          <span className="font-bold" style={{ color: '#8a7a6a' }}>Observação: </span>{obs}
                                        </p>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between pt-1" style={{ borderTop: '1px solid rgba(255,255,255,0.04)' }}>
                        <div className="flex items-center gap-2 text-[11px] flex-wrap">
                          <span className="text-gray-400">Gaveta em reais: <span className="text-white font-bold">{BRL(dinheiroH.reais)}</span></span>
                          <span className="text-gray-400">Gaveta em pesos: <span className="text-sky-400 font-bold">{formatarPesoUruguaio(dinheiroH.pesos)}</span></span>
                          <span className="text-gray-400">Gaveta PIX: <span className="text-green-400 font-bold">{BRL(pixEsperadoH)}</span></span>
                          <span className="text-gray-400">Contado em reais: <span className="text-white font-bold">{BRL(contadoReais)}</span></span>
                          <span className="text-gray-400">Contado em pesos: <span className="text-sky-400 font-bold">{formatarPesoUruguaio(contadoUyu)}</span></span>
                          {temPixH && <span className="text-gray-400">Contado em PIX: <span className="text-green-400 font-bold">{BRL(contadoPixH)}</span></span>}
                          <span className={`font-bold ${diffReaisH >= 0 ? 'text-green-400' : 'text-red-400'}`}>Dif. reais: {diffReaisH >= 0 ? '+' : ''}{BRL(diffReaisH)}</span>
                          <span className={`font-bold ${diffUyuH >= 0 ? 'text-green-400' : 'text-red-400'}`}>Dif. pesos: {diffUyuH >= 0 ? '+' : '-'}{formatarPesoUruguaio(Math.abs(diffUyuH))}</span>
                          {temPixH && <span className={`font-bold ${diffPixH >= 0 ? 'text-green-400' : 'text-red-400'}`}>Dif. PIX: {diffPixH >= 0 ? '+' : '-'}{BRL(Math.abs(diffPixH))}</span>}
                        </div>
                        <button onClick={(e) => { e.stopPropagation(); printClose(h); }} className="px-2 py-1 rounded-lg text-[10px] font-bold pdv-hover shrink-0 ml-2" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                          <span className="inline-flex items-center gap-1"><Printer size={11} /> Imprimir</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showCloseModal && <CloseModal data={data} driverTotal={driverTotal} driverPending={driverPending} openTables={openTables} pendingReceivables={{ count: receivables.length, total: receivableTotal }} uyuPorReal={uyuPorReal} onClose={() => setShowCloseModal(false)} onConfirm={closeCash} onEndTurno={endTurno} />}
      {closeResult && <SuccessModal expectedBrl={Number(closeResult.expectedBrl ?? 0)} expectedUyu={Number(closeResult.expectedUyu ?? 0)} expectedPix={Number(closeResult.expectedPix ?? 0)} informedBrl={Number(closeResult.informedBrl ?? 0)} informedUyu={Number(closeResult.informedUyu ?? 0)} informedPix={Number(closeResult.informedPix ?? 0)} diffBrl={Number(closeResult.diffBrl ?? 0)} diffUyu={Number(closeResult.diffUyu ?? 0)} diffPix={Number(closeResult.diffPix ?? 0)} driverPending={closeResult.driverPending ?? 0} closedTables={closeResult.closedTables ?? 0} onClose={() => setCloseResult(null)} onPrint={() => { printClose(closeResult); setCloseResult(null); }} />}

      {/* Modal Motoboys */}
      {showDriverModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }} onClick={() => { setShowDriverModal(false); setDriverDetail(null); }}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="font-black text-base flex items-center gap-2" style={{ color: '#f0e8e0' }}><Bike size={16} /> Motoboys</h3>
                <p className="text-[11px] mt-0.5" style={{ color: '#8a7a6a' }}>Total a pagar: {BRL(driverTotal)}</p>
              </div>
              <button onClick={() => { setShowDriverModal(false); setDriverDetail(null); }} className="w-8 h-8 rounded-full flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
                <X size={14} />
              </button>
            </div>
            <div className="space-y-2 mb-4">
              {driverBreakdown.length === 0 && (
                <p className="text-center text-[11px] py-4 text-gray-500">Nenhum motoboy com entregas</p>
              )}
              {driverBreakdown.map((d) => (
                <div key={d.id}
                  role="button" tabIndex={0}
                  onClick={() => setDriverDetail(d)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDriverDetail(d); } }}
                  title={`Ver as corridas de ${d.name}`}
                  className="flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-all duration-200 hover:brightness-110"
                  style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold" style={{ background: '#f59e0b15', color: '#f59e0b' }}>{d.name.charAt(0)}</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[12px] font-bold text-white">{d.name}</p>
                    {d.phone && <p className="text-[10px] text-gray-400">{d.phone}</p>}
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[10px] font-bold" style={{ color: '#f59e0b' }}>{BRL(d.total)} total</span>
                      {d.paid > 0 && (
                        <span className="text-[10px] font-bold" style={{ color: '#22c55e' }}>· {BRL(d.paid)} pago</span>
                      )}
                      {d.remaining > 0 && d.paid > 0 && (
                        <span className="text-[10px] font-bold" style={{ color: '#ef4444' }}>· falta {BRL(d.remaining)}</span>
                      )}
                    </div>
                    <p className="text-[9px] font-bold mt-0.5" style={{ color: '#6b7280' }}>toque para ver as corridas ›</p>
                  </div>
                  {d.remaining > 0 ? (
                    <button onClick={(e) => {
                      e.stopPropagation();
                      const total = Math.round(d.remaining * 100) / 100;
                      setPayingDriver({ id: d.id, name: d.name, total });
                      setDriverPayCash(total);
                      setDriverPayPix(0);
                      setDriverPayReason(`Pagamento motoboy (${d.name})`);
                    }} className="px-3 py-1.5 rounded-lg text-[10px] font-bold text-white transition-all hover:brightness-110 active:scale-95" style={{ background: '#ef4444' }}>
                      Pagar
                    </button>
                  ) : (
                    <div className="px-3 py-1.5 rounded-lg text-[10px] font-bold inline-flex items-center gap-1" style={{ background: 'rgba(34,197,94,0.15)', color: '#22c55e' }}>
                      <Check size={11} /> Pago
                    </div>
                  )}
                </div>
              ))}
            </div>
            <button onClick={() => { setShowDriverModal(false); setDriverDetail(null); }} className="w-full rounded-xl py-2.5 text-[11px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Fechar</button>
          </div>
        </div>
      )}

      {/* Detalhe das corridas do motoboy */}
      {detailDriver && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={() => setDriverDetail(null)}>
          <div className="rounded-2xl w-full max-w-md flex flex-col max-h-[85vh]" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.14)', boxShadow: '0 25px 60px rgba(0,0,0,0.6)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 p-5 pb-4">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center text-base font-bold shrink-0" style={{ background: '#f59e0b15', color: '#f59e0b' }}>
                {detailDriver.name.charAt(0)}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-black text-base" style={{ color: '#f0e8e0' }}>{detailDriver.name}</h3>
                <p className="text-[11px] mt-0.5" style={{ color: '#8a7a6a' }}>
                  {detailDeliveries.length === 0 ? 'Nenhuma corrida' : `${detailDeliveries.length} corrida${detailDeliveries.length > 1 ? 's' : ''}`} • {BRL(detailDriver.total)} em taxas
                </p>
              </div>
              <button onClick={() => setDriverDetail(null)} className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
                <X size={14} />
              </button>
            </div>

            <div className="px-3 pb-3 overflow-y-auto space-y-1.5 scrollbar-hide">
              {detailDeliveries.length === 0 && (
                <p className="text-center text-[11px] py-8 text-gray-500">Nenhuma entrega concluída neste turno</p>
              )}
              {detailDeliveries.map((o) => (
                <div key={o.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div className="w-14 shrink-0 text-center">
                    <p className="text-[8px] uppercase tracking-wider font-bold" style={{ color: '#6b7280' }}>Pedido</p>
                    <p className="text-sm font-black leading-tight" style={{ color: '#f59e0b' }}>#{o.number}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-bold text-white truncate">{o.customerName || 'Sem nome'}</p>
                    <p className="text-[10px] mt-0.5 flex items-center gap-1.5" style={{ color: '#6b7280' }}>
                      <Clock size={9} /> {new Date(o.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                      <span>•</span>
                      <span>pedido {BRL(o.total)}</span>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-black" style={{ color: '#f59e0b' }}>{BRL(o.fee)}</p>
                    <p className="text-[9px] font-bold" style={{ color: '#6b7280' }}>taxa</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3 pt-0 space-y-2">
              <div className="flex items-center justify-between px-3 py-2.5 rounded-xl" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <span className="text-[11px] font-bold" style={{ color: '#8a7a6a' }}>Total das corridas</span>
                <span className="text-sm font-black" style={{ color: '#f59e0b' }}>{BRL(detailDriver.total)}</span>
              </div>
              {(detailDriver.paid > 0 || detailDriver.remaining > 0) && (
                <div className="flex items-center justify-between px-3 text-[10px] font-bold">
                  <span style={{ color: '#22c55e' }}>Pago {BRL(detailDriver.paid)}</span>
                  <span style={{ color: detailDriver.remaining > 0 ? '#ef4444' : '#22c55e' }}>
                    {detailDriver.remaining > 0 ? `Falta ${BRL(detailDriver.remaining)}` : 'Tudo pago'}
                  </span>
                </div>
              )}
              <button onClick={() => setDriverDetail(null)} className="w-full rounded-xl py-2.5 text-[11px] font-bold transition-all hover:scale-[1.01]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Fechar</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Confirmar Pagamento Motoboy */}
      {payingDriver && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={() => setPayingDriver(null)}>
          <div className="rounded-2xl p-6 max-w-sm w-full max-h-[92vh] overflow-y-auto" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 25px 60px rgba(0,0,0,0.6)' }} onClick={(e) => e.stopPropagation()}>
            <div className="text-center mb-5">
              <div className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: 'rgba(239,68,68,0.15)' }}>
                <Bike size={24} className="text-red-400" />
              </div>
              <h3 className="font-black text-lg text-white">Pagar motoboy</h3>
              <p className="text-[12px] mt-1" style={{ color: '#8a7a6a' }}>{payingDriver.name} — {BRL(payingDriver.total)}</p>
            </div>
            <div className="space-y-2.5 mb-5">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Como você pagou?</p>
                <div className="grid grid-cols-2 gap-2">
                  {MOVEMENT_METHODS.map((p) => {
                    const Icon = p.icon;
                    const active = driverPayMode === p.id;
                    return (
                      <button key={p.id} onClick={() => {
                        if (p.id === 'dinheiro') { setDriverPayCash(round2(payingDriver.total)); setDriverPayPix(0); }
                        else { setDriverPayCash(0); setDriverPayPix(round2(payingDriver.total)); }
                      }}
                        className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-[12px] font-bold transition-all"
                        style={active
                          ? { background: `${p.color}15`, color: p.color, border: `1px solid ${p.color}45` }
                          : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.08)' }}>
                        <Icon size={14} />{p.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <div>
                    <p className="text-[9px] uppercase tracking-wider font-bold mb-1" style={{ color: '#f59e0b' }}>Em dinheiro</p>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-bold" style={{ color: '#8a7a6a' }}>R$</span>
                      <input type="number" min="0" max={payingDriver.total} step="0.01" inputMode="decimal"
                        value={driverPayCash || ''} placeholder="0,00" onChange={(e) => changeDriverCash(e.target.value)}
                        className="w-full pl-9 pr-2 py-2.5 rounded-xl text-[12px] font-bold outline-none"
                        style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(245,158,11,0.25)', color: '#f0e8e0' }} />
                    </div>
                    <p className="text-[9px] mt-1" style={{ color: '#8a7a6a' }}>sai da gaveta</p>
                  </div>
                  <div>
                    <p className="text-[9px] uppercase tracking-wider font-bold mb-1" style={{ color: '#22c55e' }}>Em PIX</p>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-bold" style={{ color: '#8a7a6a' }}>R$</span>
                      <input type="number" min="0" max={payingDriver.total} step="0.01" inputMode="decimal"
                        value={driverPayPix || ''} placeholder="0,00" onChange={(e) => changeDriverPix(e.target.value)}
                        className="w-full pl-9 pr-2 py-2.5 rounded-xl text-[12px] font-bold outline-none"
                        style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(34,197,94,0.25)', color: '#f0e8e0' }} />
                    </div>
                    <p className="text-[9px] mt-1" style={{ color: '#8a7a6a' }}>não mexe na gaveta</p>
                  </div>
                </div>
                <p className="text-[9px] mt-1.5" style={{ color: '#8a7a6a' }}>Preencha um campo e o outro completa o restante — pode dividir entre os dois.</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Motivo</p>
                <input value={driverPayReason} onChange={(e) => setDriverPayReason(e.target.value)} placeholder="Motivo da sangria"
                  className="w-full px-3 py-2.5 rounded-xl text-[12px] outline-none"
                  style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
              </div>
              <div className="flex items-start gap-2 px-3 py-2 rounded-xl" style={{ background: driverPayMode === 'pix' ? 'rgba(34,197,94,0.12)' : driverPayMode === 'dividido' ? 'rgba(139,92,246,0.12)' : 'rgba(245,158,11,0.12)', border: `1px solid ${driverPayMode === 'pix' ? 'rgba(34,197,94,0.3)' : driverPayMode === 'dividido' ? 'rgba(139,92,246,0.3)' : 'rgba(245,158,11,0.3)'}` }}>
                <ArrowUpCircle size={14} className="shrink-0 mt-0.5" style={{ color: driverPayMode === 'pix' ? '#22c55e' : driverPayMode === 'dividido' ? '#a78bfa' : '#f59e0b' }} />
                <div className="min-w-0" style={{ color: driverPayMode === 'pix' ? '#22c55e' : driverPayMode === 'dividido' ? '#a78bfa' : '#f59e0b' }}>
                  <p className="text-[11px] font-bold">
                    {driverPayMode === 'dividido'
                      ? `Sangria de ${BRL(payingDriver.total)}: ${BRL(driverPayCash)} em dinheiro + ${BRL(driverPayPix)} em PIX`
                      : driverPayMode === 'pix'
                        ? `Sangria de ${BRL(payingDriver.total)} em PIX (não mexe na gaveta)`
                        : `Sangria de ${BRL(payingDriver.total)} em dinheiro (sai da gaveta)`}
                  </p>
                  <p className="text-[9px] font-bold mt-0.5" style={{ color: '#8a7a6a' }}>
                    {driverPayMode === 'dividido'
                      ? `Desconta ${BRL(driverPayCash)} de Dinheiro e ${BRL(driverPayPix)} de PIX nos totais.`
                      : driverPayMode === 'pix'
                        ? `Desconta ${BRL(driverPayPix)} de PIX nos totais.`
                        : `Desconta ${BRL(driverPayCash)} de Dinheiro nos totais.`}
                  </p>
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setPayingDriver(null)} className="flex-1 rounded-xl py-3 text-[12px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Cancelar</button>
              <button disabled={!driverPayReason.trim() || !driverPayValid} onClick={async () => {
                const r = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'movement', kind: 'sangria', method: driverPayMethod, amount: payingDriver.total, reason: driverPaymentReason(payingDriver.name, driverPayReason) }) }).then((x) => x.json()).catch(() => null);
                if (r?.error) { showToast(r.error, 'error'); return; }
                setPayingDriver(null);
                setShowDriverModal(false);
                load();
              }} className="flex-1 rounded-xl py-3 text-[12px] font-bold text-white transition-all hover:brightness-110 active:scale-95 disabled:opacity-30" style={{ background: '#ef4444' }}>
                <span className="inline-flex items-center gap-1.5"><Check size={13} /> Confirmar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Histórico de vendas por forma de pagamento */}
      {payMethod && payInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.75)' }} onClick={() => setPayMethod(null)}>
          <div className="rounded-2xl w-full max-w-lg flex flex-col max-h-[85vh]" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.55)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 p-5 pb-4">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${payInfo.color}15`, border: `1px solid ${payInfo.color}30` }}>
                <PayIcon size={20} style={{ color: payInfo.color }} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-black text-base" style={{ color: '#f0e8e0' }}>Pedidos em {payInfo.label}</h3>
                <p className="text-[11px] mt-0.5" style={{ color: '#8a7a6a' }}>
                  {paySales.length === 0 ? 'Nenhum pedido' : `${payOrderCount} pedido${payOrderCount > 1 ? 's' : ''}`}
                  {paySales.length !== payOrderCount ? ` • ${paySales.length} pagamentos` : ''} • {BRL(paySalesTotal)} em vendas
                  {payFee > 0.005 && <span style={{ color: '#d1d5db' }}> • {BRL(paySalesTotal + payFee)} com taxa</span>}
                  {payOut > 0.005 && <span style={{ color: '#f87171' }}> • −{BRL(payOut)} em sangrias</span>}
                  {payTrocos.length > 0 && <span style={{ color: '#f59e0b' }}> • −{BRL(payTrocosTotal)} em troco</span>}
                </p>
                <p className="text-[10px] font-bold mt-0.5" style={{ color: payInfo.color }}>
                  Total em {payInfo.label} no caixa: {BRL(payNet)}
                </p>
                {paySales.length > 0 && (
                  <p className="text-[10px] font-bold mt-1 flex items-center gap-1" style={{ color: payAllChecked ? '#4ade80' : '#9b8b7a' }}>
                    <Check size={10} />
                    {payCheckedSales.length} de {paySales.length} conferido{payCheckedSales.length === 1 ? '' : 's'} • {BRL(payCheckedTotal)} de {BRL(paySalesTotal)}
                  </p>
                )}
              </div>
              <button onClick={() => setPayMethod(null)} className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
                <X size={14} />
              </button>
            </div>

            <div className="px-3 pb-3 overflow-y-auto space-y-1.5 scrollbar-hide">
              {paySales.length === 0 && (
                <div className="text-center py-10">
                  <div className="w-12 h-12 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: `${payInfo.color}10`, border: `1px solid ${payInfo.color}20` }}>
                    <PayIcon size={20} style={{ color: payInfo.color, opacity: 0.7 }} />
                  </div>
                  <p className="text-[12px] font-bold" style={{ color: '#8a7a6a' }}>Nenhuma venda em {payInfo.label} neste caixa</p>
                  <p className="text-[10px] mt-1" style={{ color: '#6b7280' }}>As vendas aparecem aqui assim que forem lançadas.</p>
                </div>
              )}
              {paySales.map((s, i) => {
                const st = statusMeta(s.status);
                const key = checkKeyOf(s);
                const done = !!checks[key];
                return (
                  <div key={`${s.orderId || s.time}-${i}`} className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all"
                    style={{ background: done ? 'rgba(34,197,94,0.07)' : 'rgba(255,255,255,0.03)', border: `1px solid ${done ? 'rgba(34,197,94,0.25)' : 'rgba(255,255,255,0.06)'}` }}>
                    <button onClick={() => toggleCheck(key, !done)} title={done ? 'Desmarcar conferido' : 'Marcar como conferido'}
                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-all hover:scale-110 active:scale-95"
                      style={{ background: done ? 'rgba(34,197,94,0.2)' : 'rgba(255,255,255,0.05)', border: `1px solid ${done ? 'rgba(34,197,94,0.55)' : 'rgba(255,255,255,0.14)'}`, color: done ? '#4ade80' : '#5b6472' }}>
                      <Check size={14} strokeWidth={done ? 3 : 2} />
                    </button>
                    <div className="w-14 shrink-0 text-center">
                      <p className="text-[8px] uppercase tracking-wider font-bold" style={{ color: '#6b7280' }}>Pedido</p>
                      {s.orderNumber ? (
                        <a href={`/admin/pedidos?pedido=${s.orderNumber}`} title="Abrir este pedido no painel"
                          className="text-sm font-black leading-tight inline-flex items-center gap-0.5 hover:underline"
                          style={{ color: payInfo.color }}>
                          #{s.orderNumber}<ArrowUpRight size={10} />
                        </a>
                      ) : (
                        <p className="text-sm font-black leading-tight" style={{ color: payInfo.color }}>—</p>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-bold text-white truncate" style={done ? { color: '#86efac' } : undefined}>{s.customer || 'Sem nome'}</p>
                      <p className="text-[10px] flex items-center gap-1.5 flex-wrap leading-tight mt-0.5" style={{ color: '#6b7280' }}>
                        <Clock size={9} /> {new Date(s.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        {s.split && <span>• dividido</span>}
                        {st && <span className="font-bold" style={{ color: st.color }}>• {st.label}</span>}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-black" style={{ color: payInfo.color }}>{BRL(s.amount)}</p>
                      {s.split ? (
                        <p className="text-[9px] font-bold" style={{ color: '#6b7280' }}>de {BRL(s.orderTotal)}</p>
                      ) : s.withFee > s.amount + 0.005 ? (
                        <p className="text-[9px] font-bold" style={{ color: '#6b7280' }}>com taxa {BRL(s.withFee)}</p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
              {payTrocos.length > 0 && (
                <>
                  <p className="text-[9px] uppercase tracking-wider font-bold px-2 pt-2 pb-1" style={{ color: '#8a7a6a' }}>
                    Troco devolvido em {payInfo.label}
                  </p>
                  {payTrocos.map((t: any) => (
                    <div key={t.id} className="flex items-center gap-2.5 px-3 py-2 rounded-xl" style={{ background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.22)' }}>
                      <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'rgba(245,158,11,0.15)', color: '#fbbf24' }}>
                        <HandCoins size={13} />
                      </div>
                      <div className="w-14 shrink-0 text-center">
                        <p className="text-[8px] uppercase tracking-wider font-bold" style={{ color: '#6b7280' }}>Pedido</p>
                        {t.orderNumber ? (
                          <a href={`/admin/pedidos?pedido=${t.orderNumber}`} title="Abrir este pedido no painel"
                            className="text-sm font-black leading-tight inline-flex items-center gap-0.5 hover:underline"
                            style={{ color: '#fbbf24' }}>
                            #{t.orderNumber}<ArrowUpRight size={10} />
                          </a>
                        ) : (
                          <p className="text-sm font-black leading-tight" style={{ color: '#fbbf24' }}>—</p>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-bold text-white truncate">{t.customer || 'Troco enviado'}</p>
                        <p className="text-[10px] flex items-center gap-1.5 flex-wrap leading-tight mt-0.5" style={{ color: '#6b7280' }}>
                          <Clock size={9} /> {new Date(t.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                          <span className="font-bold" style={{ color: '#f59e0b' }}>• {t.isPix ? 'saiu do PIX, ficou na gaveta' : 'saiu da gaveta'}</span>
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-black" style={{ color: '#fbbf24' }}>−{BRL(t.amount)}</p>
                      </div>
                    </div>
                  ))}
                </>
              )}
              {paySangrias.length > 0 && (
                <>
                  <p className="text-[9px] uppercase tracking-wider font-bold px-2 pt-2 pb-1" style={{ color: '#8a7a6a' }}>
                    Sangrias descontadas em {payInfo.label}
                  </p>
                  {paySangrias.map((s: any) => (
                    <div key={s.id} className="flex items-center gap-2.5 px-3 py-2 rounded-xl" style={{ background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.22)' }}>
                      <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}>
                        <ArrowUpCircle size={13} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-bold text-white break-words">{s.reason}</p>
                        <p className="text-[10px] font-bold flex items-center gap-1 mt-0.5" style={{ color: '#6b7280' }}>
                          <Clock size={9} /> {new Date(s.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} • saiu de {payInfo.label}
                        </p>
                      </div>
                      <p className="text-xs font-black shrink-0" style={{ color: '#f87171' }}>−{BRL(s.amount)}</p>
                    </div>
                  ))}
                </>
              )}
            </div>

            <div className="p-3 pt-0 flex gap-2">
              {paySales.length > 0 && (
                <button onClick={() => toggleAllCheck(!payAllChecked)} className="rounded-xl px-3 py-2.5 text-[11px] font-bold whitespace-nowrap transition-all hover:scale-[1.01]"
                  style={payAllChecked ? { background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' } : { background: 'rgba(34,197,94,0.15)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.3)' }}>
                  {payAllChecked ? 'Desmarcar' : 'Conferir todos'}
                </button>
              )}
              <button onClick={() => setPayMethod(null)} className="flex-1 rounded-xl py-2.5 text-[11px] font-bold transition-all hover:scale-[1.01]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Fechar</button>
            </div>
          </div>
        </div>
      )}

      {/* A Receber: pedidos ainda não pagos e não concluídos */}
      {showReceivable && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.75)' }} onClick={() => setShowReceivable(false)}>
          <div className="rounded-2xl w-full max-w-lg flex flex-col max-h-[85vh]" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.55)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 p-5 pb-4">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.3)' }}>
                <Clock size={20} style={{ color: '#f59e0b' }} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-black text-base" style={{ color: '#f0e8e0' }}>A Receber</h3>
                <p className="text-[11px] mt-0.5" style={{ color: '#8a7a6a' }}>
                  {receivables.length === 0 ? 'Nenhum pedido em aberto' : `${receivables.length} pedido${receivables.length > 1 ? 's' : ''} ainda não pago${receivables.length > 1 ? 's' : ''}`} • {BRL(receivableTotal)}
                </p>
              </div>
              <button onClick={() => setShowReceivable(false)} className="w-8 h-8 rounded-full flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
                <X size={14} />
              </button>
            </div>

            <div className="overflow-y-auto px-3 pb-3 space-y-2">
              {receivables.length === 0 && (
                <p className="text-center text-[11px] py-6 text-gray-500">Todo pedido do turno já está pago ou concluído.</p>
              )}
              {receivables.map((o: any) => {
                const st = ({ novo: { label: 'Novo', color: '#3b82f6' }, confirmado: { label: 'Confirmado', color: '#22c55e' }, preparo: { label: 'Em preparo', color: '#f59e0b' }, pronto: { label: 'Pronto', color: '#8b5cf6' }, entrega: { label: 'Em entrega', color: '#06b6d4' }, aguardando_pagamento: { label: 'Aguardando PIX', color: '#f59e0b' } } as Record<string, { label: string; color: string }>)[o.status] || { label: o.status, color: '#6b7280' };
                // forma de pagamento combinada para o pedido: dinheiro, cartão ou PIX
                const rawPay = String(o.payment || '').trim();
                const parts = rawPay.split(',').filter(Boolean).map((p) => {
                  const [m, v] = p.split(':');
                  return { m: String(m || '').trim(), v: Number(v) || 0 };
                });
                const nameOf = (m: string) => m === 'dinheiro' ? 'Dinheiro' : m === 'pix' ? 'PIX' : m === 'debito' ? 'Débito' : m === 'credito' ? 'Crédito' : m === 'em_aberto' ? 'Em aberto' : m;
                const colorOf = (m: string) => m === 'dinheiro' ? '#f59e0b' : m === 'pix' ? '#22c55e' : m === 'debito' ? '#06b6d4' : m === 'credito' ? '#8b5cf6' : '#9ca3af';
                const methodText = parts.length > 1
                  ? parts.map((p) => `${nameOf(p.m)} ${BRL(p.v)}`).join(' + ')
                  : (rawPay ? nameOf(parts[0]?.m || rawPay) : 'Não definido');
                const methodColor = parts.length > 1 ? '#a78bfa' : colorOf(parts[0]?.m || rawPay);
                const pesoReceber = moedaDaNota(o.note);
                return (
                  <div key={o.id} className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl"
                    style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                    <div className="w-14 shrink-0 text-center">
                      <p className="text-[8px] uppercase tracking-wider font-bold" style={{ color: '#6b7280' }}>Pedido</p>
                      <a href={`/admin/pedidos?pedido=${o.number}`} title="Abrir este pedido no painel"
                        className="text-sm font-black leading-tight inline-flex items-center gap-0.5 hover:underline"
                        style={{ color: '#f59e0b' }}>
                        #{o.number}<ArrowUpRight size={10} />
                      </a>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-bold text-white truncate">{o.customer?.name || 'Sem nome'}</p>
                      <p className="text-[10px] flex items-center gap-1.5 flex-wrap leading-tight mt-0.5" style={{ color: '#6b7280' }}>
                        <Clock size={9} /> {new Date(o.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        <span>• {o.type === 'entrega' ? 'entrega' : o.type === 'mesa' ? 'mesa' : 'balcão'}</span>
                        {st && <span className="font-bold" style={{ color: st.color }}>• {st.label}</span>}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-xs font-black" style={{ color: '#f59e0b' }}>{BRL(o.total)}</p>
                      <span className="inline-flex items-center gap-1 mt-0.5 text-[9px] font-black px-1.5 py-0.5 rounded-md"
                        style={{ color: methodColor, background: `${methodColor}18`, border: `1px solid ${methodColor}35` }}>
                        {methodText}
                      </span>
                      {pesoReceber && (
                        <p className="text-[9px] font-bold mt-0.5" style={{ color: '#60a5fa' }}>
                          Paga {formatarPesoUruguaio(pesoReceber.totalUyu)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-3 pt-0">
              <button onClick={() => setShowReceivable(false)} className="w-full rounded-xl py-2.5 text-[11px] font-bold transition-all hover:scale-[1.01]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Fechar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
