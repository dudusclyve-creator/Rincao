'use client';
import { useEffect, useRef, useState } from 'react';
import { BRL, playDropSound, receiptText, printReceiptText, maskCpf, maskPhone, showToast, openWhatsApp, formatPhone, cardFeePctFromOrder, docFmt, docLabel, mapsRouteLink, coordsFromNote, notaVisivel, notaWhatsText, formatCoords, type Coords } from '@/lib/utils';
import { printDanfe, compartilharDanfeImagem } from '@/lib/nfe-print';
import { moedaDaNota, formatarPesoUruguaio, notaComMoeda } from '@/lib/moeda-nota';
import { cambioValido, type Moeda } from '@/lib/moeda';
import { parsePayments } from '@/lib/payments';
import { addonMax, stepAddon } from '@/lib/addons';
import { BandeiraBrasil, BandeiraUruguai } from '@/components/MoedaSelector';
import { ItemCard } from '@/components/ItemCard';
import { Printer, Copy, X, ChevronDown, ChevronUp, Clock, MapPin, Truck, RotateCcw, Smartphone, Banknote, CreditCard, FileText, Pencil, Plus, Trash2, MessageCircle, QrCode, CheckCircle2, Bell, ChefHat, Bike, AlertTriangle, ClipboardList, XCircle, ReceiptText, Save, Check, Beer, HandCoins, Send, Undo2 } from 'lucide-react';
import { PixChargeModal } from '@/components/PixChargeModal';
import { MarkPaidModal } from '@/components/MarkPaidModal';
import { PageLoading } from '@/components/PageLoading';
import QRCode from 'qrcode';

const COLUMNS: { id: string; label: string; icon: React.ReactNode; color: string; gradient: string; border: string }[] = [
  { id: 'novo', label: 'Novos', icon: <Bell size={12} />, color: '#3b82f6', gradient: 'linear-gradient(135deg, rgba(59,130,246,0.2), rgba(59,130,246,0.08))', border: 'rgba(59,130,246,0.35)' },
  { id: 'confirmado', label: 'Preparando', icon: <ChefHat size={12} />, color: '#f59e0b', gradient: 'linear-gradient(135deg, rgba(251,146,60,0.2), rgba(251,146,60,0.08))', border: 'rgba(251,146,60,0.35)' },
  { id: 'pronto', label: 'Pronto', icon: <CheckCircle2 size={12} />, color: '#8b5cf6', gradient: 'linear-gradient(135deg, rgba(139,92,246,0.2), rgba(139,92,246,0.08))', border: 'rgba(139,92,246,0.35)' },
  { id: 'despachado', label: 'Saiu pra entrega', icon: <Bike size={12} />, color: '#22c55e', gradient: 'linear-gradient(135deg, rgba(74,222,128,0.2), rgba(74,222,128,0.08))', border: 'rgba(74,222,128,0.35)' },
];

const STATUS_MAP: Record<string, string> = {
  novo: 'novo', confirmado: 'confirmado', preparo: 'confirmado', pronto: 'pronto',
  entrega: 'despachado', concluido: 'concluido', cancelado: 'cancelado',
};

const NEXT_STATUS: Record<string, { status: string; label: string; icon: React.ReactNode; color: string; deliveryOnly?: boolean }[]> = {
  novo: [{ status: 'confirmado', label: 'Aceitar', icon: <Check size={12} />, color: '#3b82f6' }],
  confirmado: [{ status: 'pronto', label: 'Pronto', icon: <Bell size={12} />, color: '#8b5cf6' }],
  pronto: [{ status: 'entrega', label: 'Saiu pra entrega', icon: <Bike size={12} />, color: '#22c55e' }],
  despachado: [{ status: 'concluido', label: 'Concluir', icon: <Check size={12} />, color: '#22c55e' }],
};

const TYPE_BADGE: Record<string, { bg: string; text: string; label: string }> = {
  entrega: { bg: '#166534', text: '#86efac', label: 'ENTREGA' },
  retirada: { bg: '#7c2d12', text: '#fdba74', label: 'RETIRADA' },
  local: { bg: '#1e3a5f', text: '#93c5fd', label: 'LOCAL' },
  mesa: { bg: '#581c87', text: '#d8b4fe', label: 'MESA' },
  balcao: { bg: '#713f12', text: '#fde68a', label: 'BALCÃO' },
};

function getOrderType(o: any): string {
  if (o.type === 'mesa' || (o.addressText || '').toUpperCase().includes('MESA')) return 'mesa';
  if (o.type === 'retirada' || (o.addressText || '').toUpperCase().includes('RETIRADA')) return 'retirada';
  if (o.type === 'local' || (o.addressText || '').toUpperCase().includes('CONSUMO NO LOCAL')) return 'local';
  if (o.type === 'balcao' || o.type === 'balcão') return 'balcao';
  return 'entrega';
}

const OVERDUE_MIN = { novo: 15, confirmado: 30, preparo: 30, pronto: 45, despachado: 45 };

function isOverdue(o: any): boolean {
  const elapsed = Math.floor((Date.now() - new Date(o.createdAt).getTime()) / 60000);
  const limit = OVERDUE_MIN[o.status as keyof typeof OVERDUE_MIN];
  return limit ? elapsed > limit : false;
}

// Mensagem pronta para o cliente, de acordo com o status atual do pedido.
// O botão do WhatsApp abre a conversa já com o texto (o atendente só revisa e
// envia). Vai só o status e um agradecimento, sem link de acompanhamento.
function statusWhatsAppText(o: any): string {
  const firstName = String(o.customerName || '').trim().split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const nomeOk = firstName && !/^\+?\d/.test(firstName) && /[A-Za-zÀ-ÿ]/.test(firstName) && firstName.toUpperCase() !== 'PDV';
  const hello = nomeOk ? `${greeting}, ${firstName}!` : `${greeting}!`;
  const entrega = getOrderType(o) === 'entrega';
  const status = String(o.status || 'novo');
  const text: Record<string, string> = {
    novo: `Recebemos seu pedido #${o.number} e já estamos conferindo.`,
    confirmado: `Pedido #${o.number} confirmado! Já entrou na fila de preparo.`,
    preparo: `Seu pedido #${o.number} está sendo preparado agora.`,
    pronto: entrega ? `Pedido #${o.number} pronto! Já já sai para entrega.` : `Pedido #${o.number} pronto para retirada!`,
    entrega: `Pedido #${o.number} saiu para entrega. Já está a caminho!`,
    concluido: `Pedido #${o.number} concluído.`,
    cancelado: `Pedido #${o.number} cancelado. Se precisar, fale com a loja.`,
  };
  const agradecimento = status === 'cancelado'
    ? 'Qualquer dúvida, estamos à disposição.'
    : 'Obrigado pela preferência!';
  return [hello, text[status] || `Atualização do pedido #${o.number}.`, agradecimento].join('\n\n');
}

const PAYMENT_MAP: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
  pix: { label: 'PIX', icon: <Smartphone size={11} />, color: '#22c55e' },
  dinheiro: { label: 'Dinheiro', icon: <Banknote size={11} />, color: '#f59e0b' },
  debito: { label: 'Débito', icon: <CreditCard size={11} />, color: '#3b82f6' },
  credito: { label: 'Crédito', icon: <CreditCard size={11} />, color: '#8b5cf6' },
  em_aberto: { label: 'Em aberto', icon: <Clock size={11} />, color: '#eab308' },
};

function getPaymentBadge(payment: string) {
  if (!payment) return null;
  if (payment.includes(',')) {
    const parts = payment.split(',');
    const labels = parts.map((p, i) => {
      const [method, amount] = p.split(':');
      const info = PAYMENT_MAP[method];
      return (
        <span key={i} className="inline-flex items-center gap-1">
          {info ? <>{info.icon} {info.label}</> : method} {BRL(Number(amount))}
        </span>
      );
    });
    return { label: <span className="inline-flex items-center gap-1.5 flex-wrap">{labels}</span>, color: '#f59e0b' };
  }
  const info = PAYMENT_MAP[payment];
  return info
    ? { label: <span className="inline-flex items-center gap-1">{info.icon} {info.label}</span>, color: info.color }
    : { label: payment, color: '#9ca3af' };
}

// Detalhes de um pedido aberto pelo link do caixa (?pedido=N), inclusive
// pedidos de sessões antigas que já não aparecem no painel do turno atual.
function OrderDetailModal({ order, onClose, onReprint }: { order: any; onClose: () => void; onReprint: (o: any) => void }) {
  const o = order;
  const items = Array.isArray(o.items) ? o.items : [];
  const type = getOrderType(o);
  const typeBadge = TYPE_BADGE[type] || TYPE_BADGE.entrega;
  const statusLabels: Record<string, { label: string; color: string }> = {
    novo: { label: 'Novo', color: '#eab308' },
    confirmado: { label: 'Confirmado', color: '#f59e0b' },
    preparo: { label: 'Em preparo', color: '#f59e0b' },
    pronto: { label: 'Pronto', color: '#3b82f6' },
    entrega: { label: 'Saiu pra entrega', color: '#a855f7' },
    concluido: { label: 'Concluído', color: '#22c55e' },
    cancelado: { label: 'Cancelado', color: '#ef4444' },
  };
  const st = statusLabels[String(o.status || '')] || { label: o.status || '—', color: '#9ca3af' };
  const payments = parsePayments(o.payment || '', Number(o.total || 0));
  const obs = notaVisivel(o.note || '');
  const lineTotal = (it: any) => {
    let addons: any[] = [];
    try { addons = JSON.parse(it.addonsJson || '[]'); } catch {}
    const extra = (Array.isArray(addons) ? addons : []).reduce((s: number, a: any) => s + Number(a.price || 0) * Math.max(1, Number(a.qty || 1)), 0);
    return Math.max(1, Number(it.qty || 1)) * (Number(it.unitPrice || 0) + extra);
  };
  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl flex flex-col max-h-[88vh]" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2 p-4 pb-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-black text-base text-white">Pedido #{o.number}</h3>
              <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full" style={{ background: `${st.color}22`, color: st.color }}>{st.label}</span>
              <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full" style={{ background: typeBadge.bg, color: typeBadge.text }}>{typeBadge.label}</span>
            </div>
            <p className="text-[10px] mt-1 flex items-center gap-1" style={{ color: '#8a7a6a' }}>
              <Clock size={10} /> {new Date(o.createdAt).toLocaleString('pt-BR')}
              {o.paidAt ? ' • pago' : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button onClick={() => onReprint(o)} title="Reimprimir o cupom deste pedido"
              className="px-2 py-1.5 rounded-lg text-[10px] font-bold inline-flex items-center gap-1"
              style={{ background: 'rgba(245,158,11,0.14)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.35)' }}>
              <Printer size={11} /> Reimprimir
            </button>
            <button onClick={onClose} title="Fechar" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}><X size={15} /></button>
          </div>
        </div>
        <div className="p-4 overflow-y-auto space-y-3">
          <div className="text-[11px] space-y-0.5" style={{ color: '#c0b8c8' }}>
            <p><span className="font-bold text-white">{o.customerName || 'Sem nome'}</span>{o.customerPhone ? ` • ${formatPhone(o.customerPhone)}` : ''}</p>
            {o.addressText && <p className="flex items-start gap-1"><MapPin size={11} className="mt-0.5 shrink-0" /> <span>{o.addressText}</span></p>}
            {o.driver?.name && <p className="flex items-center gap-1"><Truck size={11} /> Entregador: {o.driver.name}</p>}
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider font-bold mb-1" style={{ color: '#8a7a6a' }}>Itens comprados</p>
            <div className="rounded-xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
              {items.length === 0 ? (
                <p className="text-[11px] p-3" style={{ color: '#8a7a6a' }}>Sem itens registrados.</p>
              ) : items.map((it: any, idx: number) => {
                let addons: any[] = [];
                try { addons = JSON.parse(it.addonsJson || '[]'); } catch {}
                return (
                  <div key={it.id || `${it.name}-${idx}`} className="p-2.5 flex items-start justify-between gap-3" style={{ borderTop: idx === 0 ? 'none' : '1px solid rgba(255,255,255,0.05)' }}>
                    <div className="min-w-0">
                      <p className="text-[12px] text-white leading-snug"><span className="font-black">{it.qty}x</span> {it.name}</p>
                      {Array.isArray(addons) && addons.length > 0 && (
                        <p className="text-[10px] leading-snug mt-0.5" style={{ color: '#a78bfa' }}>
                          {addons.map((a: any) => `+ ${Number(a.qty) > 1 ? `${a.qty}x ` : ''}${a.name}${Number(a.price) > 0 ? ` (${BRL(Number(a.price) * Math.max(1, Number(a.qty || 1)))})` : ''}`).join(' • ')}
                        </p>
                      )}
                      {it.note && <p className="text-[10px] mt-0.5" style={{ color: '#f59e0b' }}>Obs: {it.note}</p>}
                    </div>
                    <p className="text-[11px] font-bold text-white tabular-nums shrink-0">{BRL(lineTotal(it))}</p>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="rounded-xl p-3 text-[11px] space-y-1" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="flex justify-between" style={{ color: '#b8b0c0' }}><span>Subtotal</span><span>{BRL(Number(o.subtotal || 0))}</span></div>
            {Number(o.deliveryFee || 0) > 0 && <div className="flex justify-between" style={{ color: '#b8b0c0' }}><span>Entrega</span><span>{BRL(Number(o.deliveryFee))}</span></div>}
            {Number(o.discount || 0) > 0 && <div className="flex justify-between" style={{ color: '#4ade80' }}><span>Desconto</span><span>-{BRL(Number(o.discount))}</span></div>}
            {Number(o.cardFee || 0) > 0 && <div className="flex justify-between" style={{ color: '#b8b0c0' }}><span>Taxa do cartão</span><span>{BRL(Number(o.cardFee))}</span></div>}
            <div className="flex justify-between font-black text-white text-[13px] pt-1" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}><span>Total</span><span>{BRL(Number(o.total || 0))}</span></div>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider font-bold mb-1" style={{ color: '#8a7a6a' }}>Pagamento</p>
            <div className="flex flex-wrap gap-1.5">
              {payments.map((p, i) => {
                const info = PAYMENT_MAP[p.method] || PAYMENT_MAP.em_aberto;
                return (
                  <span key={i} className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full" style={{ background: `${info.color}18`, color: info.color }}>
                    {info.icon} {info.label}: {BRL(p.amount)}
                  </span>
                );
              })}
            </div>
            {Number(o.changeFor || 0) > 0 && o.payment === 'dinheiro' && <p className="text-[10px] mt-1" style={{ color: '#8a7a6a' }}>Troco para {BRL(Number(o.changeFor))}</p>}
          </div>
          {obs && (
            <div>
              <p className="text-[10px] uppercase tracking-wider font-bold mb-1" style={{ color: '#8a7a6a' }}>Observação</p>
              <p className="text-[11px] whitespace-pre-wrap rounded-xl p-2.5" style={{ background: 'rgba(255,255,255,0.03)', color: '#e5e7eb' }}>{obs}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const PAY_METHODS = [
  { id: 'pix', label: 'PIX' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'debito', label: 'Débito' },
  { id: 'credito', label: 'Crédito' },
];

// Formas exibidas no Editar pedido: inclui "Em aberto" para o select mostrar a
// forma real de um pedido a receber (antes o select não tinha essa opção, mostrava
// PIX na tela mas o pedido continuava gravado como em_aberto).
const EDIT_PAY_METHODS = [
  ...PAY_METHODS,
  { id: 'em_aberto', label: 'Em aberto' },
];

// "pix:20,dinheiro:38" -> [{ method: 'pix', amount: 20 }, { method: 'dinheiro', amount: 38 }]
function parsePayParts(raw: string): { method: string; amount: number }[] {
  return String(raw || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const i = p.lastIndexOf(':');
      if (i > 0) {
        const amount = Number(p.slice(i + 1));
        if (Number.isFinite(amount) && amount > 0) {
          return { method: p.slice(0, i), amount: Math.round(amount * 100) / 100 };
        }
      }
      return { method: p, amount: 0 };
    });
}

// Pedido dividido que inclui PIX: o QR cobra so a parte em PIX.
function hasPixPart(payment: string): boolean {
  const s = String(payment || '');
  if (!s.includes(',')) return true;
  return parsePayParts(s).some((p) => p.method === 'pix');
}

function payToString(parts: { method: string; amount: number }[]): string {
  return parts
    .filter((p) => Number(p.amount || 0) > 0)
    .map((p) => `${p.method}:${Math.round(Number(p.amount) * 100) / 100}`)
    .join(',');
}

function trocoDoPedido(o: any) {
  if (!o.changeFor || o.changeFor <= 0) return 0;
  if (o.payment?.includes(',')) {
    const cashAmount = o.payment.split(',').filter((p: string) => p.startsWith('dinheiro:')).reduce((s: number, p: string) => s + Number(p.split(':')[1] || 0), 0);
    return Math.max(0, o.changeFor - cashAmount);
  }
  return o.payment === 'dinheiro' ? Math.max(0, o.changeFor - o.total) : 0;
}

// Parte em dinheiro do pagamento, já normalizada como o servidor faz: em
// pagamento dividido, a diferença do total cai na última forma.
function cashPartOf(payment: string, total: number): number {
  return Math.round(
    parsePayments(payment, total)
      .filter((p) => p.method === 'dinheiro')
      .reduce((s, p) => s + Number(p.amount || 0), 0) * 100
  ) / 100;
}

function OrderCard({ o, isSelected, onSelect, onStatus, onPrint, onDup, onCancel, onDispatch, onNfe, onEdit, onPix, onUnpay, onMenu, onTrocoPix, onSendDriver, onShareWhats, draggable, onDragStart, onDragEnd }: any) {
  const orderType = getOrderType(o);
  // ponto exato salvo na observação ("GPS lat,lng") e observação sem o GPS
  const orderCoords = coordsFromNote(o.note);
  const obsSemGps = notaVisivel(o.note);
  // cliente que escolheu pagar em pesos uruguaios (marcador no pedido)
  const pesoNota = moedaDaNota(o.note);
  const typeBadge = TYPE_BADGE[orderType];
  const isEnded = o.status === 'concluido' || o.status === 'cancelado';
  const pendingPix = o.status === 'aguardando_pagamento';
  const endTimeMs = o.endedAt ? new Date(o.endedAt).getTime() : Date.now();
  const elapsed = Math.max(0, Math.floor((endTimeMs - new Date(o.createdAt).getTime()) / 60000));
  const col = COLUMNS.find((c) => c.id === STATUS_MAP[o.status]);
  const isExpanded = true;
  const overdue = isEnded ? false : isOverdue(o);
  const wasOverdue = o.status === 'concluido' && o.endedAt ? elapsed > 45 : false;
  // telefone do cliente: usa o do pedido e, se faltar, o do cadastro
  const waPhone = String(o.customerPhone || o.customer?.phone || '').replace(/\D/g, '');

  return (
    <div
      id={`order-card-${o.id}`}
      draggable={draggable && !pendingPix}
      onDragStart={draggable ? (e) => { if (pendingPix) { e.preventDefault(); return; } e.dataTransfer.setData('text/plain', o.id); e.dataTransfer.effectAllowed = 'move'; onDragStart?.(o.id); } : undefined}
      onDragEnd={draggable ? () => onDragEnd?.() : undefined}
      className="rounded-2xl overflow-hidden cursor-pointer transition-all duration-300 hover:scale-[1.01]"
      style={{
        background: col ? col.gradient : pendingPix ? 'linear-gradient(135deg, rgba(245,158,11,0.2), rgba(245,158,11,0.06))' : 'rgba(255,255,255,0.06)',
        border: isSelected ? '2px solid #f59e0b' : overdue ? '2px solid #ef4444' : `1px solid ${col ? col.border : pendingPix ? 'rgba(245,158,11,0.45)' : 'rgba(255,255,255,0.12)'}`,
        boxShadow: isSelected ? '0 0 0 1px rgba(245,158,11,0.5), 0 0 26px rgba(245,158,11,0.25)' : overdue ? '0 0 20px rgba(239,68,68,0.2)' : 'inset 0 1px 0 rgba(255,255,255,0.05)',
      }}
      onClick={() => onSelect(o.id)}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onMenu?.(o, e.clientX, e.clientY); }}
    >
      <div className="px-4 py-3">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="text-sm font-black text-white">#{o.number}</span>
            {orderType === 'mesa' ? (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ background: '#581c87', color: '#d8b4fe' }}><MapPin size={10} className="inline-block align-[-1px]" /> {o.addressText || 'Mesa'}</span>
            ) : (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ background: typeBadge.bg, color: typeBadge.text }}>{typeBadge.label}</span>
            )}
            {overdue && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-600 text-white">ATRASADO</span>}
            {wasOverdue && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-600/80 text-white">ATRASADO</span>}
            {/* o entregador marcou a entrega: o pedido só sai da coluna quando o
                operador concluir (motoboy de volta com o dinheiro) */}
            {o.deliveredAt && <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ background: '#14532d', color: '#86efac' }}>ENTREGUE</span>}
          </div>
          <div className="flex flex-col items-end shrink-0">
            <span className="text-xs font-bold text-white whitespace-nowrap">{BRL(o.total)}</span>
            {o.paidAt && <span className="text-[9px] font-black px-1.5 py-0.5 rounded mt-0.5" style={{ background: 'rgba(34,197,94,0.22)', color: '#4ade80' }}>PAGO</span>}
          </div>
        </div>

        <div className="flex items-start gap-2 mb-2">
          <div className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0" style={{ background: '#4a3a5a' }}>
            {o.customerName?.charAt(0)?.toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-white truncate leading-tight">{orderType === 'mesa' && (!o.customerName || o.customerName === 'PDV') ? (o.addressText || 'Mesa') : o.customerName}</p>
            <p className="text-[10px] flex items-center gap-1 flex-wrap leading-tight mt-0.5" style={{ color: overdue ? '#f87171' : '#9ca3af' }}>
              <Clock size={9} /> {new Date(o.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
              {isEnded && o.endedAt && <span>→ {new Date(o.endedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
              {elapsed > 0 && <span>• {elapsed}min</span>}
              {overdue && <span className="font-bold text-red-400"><AlertTriangle size={9} className="inline-block align-[-1px]" /> atrasado</span>}
              {o.deliveredAt && <span className="font-bold" style={{ color: '#4ade80' }}>• entregue {new Date(o.deliveredAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
              {o.status === 'concluido' && wasOverdue && <span className="font-bold text-red-400">entregue atrasado</span>}
            </p>
            {waPhone && (
              <p className="text-[10px] leading-tight truncate mt-0.5" style={{ color: '#9ca3af' }} title={formatPhone(o.customerPhone || o.customer?.phone || '')}>
                {formatPhone(o.customerPhone || o.customer?.phone || '').replace(/^\+55\s+/, '')}
              </p>
            )}
          </div>
          {waPhone && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); openWhatsApp(o.customerPhone || o.customer?.phone || '', statusWhatsAppText(o)); }}
              title={`Avisar ${o.customerName || 'cliente'} no WhatsApp sobre o status do pedido`}
              className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center transition-all duration-200 hover:brightness-125"
              style={{ background: 'rgba(34,197,94,0.16)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.35)' }}>
              <MessageCircle size={13} />
            </button>
          )}
        </div>

        {o.status === 'aguardando_pagamento' && (
          <div className="flex items-center gap-1.5 mb-2 px-2 py-1 rounded-lg" style={{ background: 'rgba(245,158,11,0.16)', border: '1px solid rgba(245,158,11,0.35)' }}>
            <Clock size={10} style={{ color: '#fbbf24' }} />
            <span className="text-[10px] font-bold" style={{ color: '#fbbf24' }}>Aguardando confirmação do PIX — não preparar ainda</span>
          </div>
        )}
        {(() => {
          const pay = getPaymentBadge(o.payment);
          if (!pay) return null;
          return (
            <div className="flex items-center gap-1.5 mb-2 px-2 py-1 rounded-lg" style={{ background: `${pay.color}12`, border: `1px solid ${pay.color}25` }}>
              <span className="text-[10px] font-bold" style={{ color: pay.color }}>{pay.label}</span>
            </div>
          );
        })()}
        {(() => {
          // Troco pedido pelo cliente (cliente paga com X e quer troco) e, quando
          // o operador marca no clique direito, o selo verde de que saiu em PIX.
          const trocoPedido = trocoDoPedido(o);
          const trocoPixVal = Math.round((Number(o.trocoPix) || 0) * 100) / 100;
          if (trocoPedido <= 0 && trocoPixVal <= 0) return null;
          return (
            <div className="flex items-center gap-1.5 mb-2 px-2 py-1 rounded-lg" style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.25)' }}>
              <span className="text-[10px] font-bold min-w-0 truncate" style={{ color: '#f59e0b' }} title={trocoPedido > 0 ? `Cliente paga com ${BRL(o.changeFor)} e recebe ${BRL(trocoPedido)} de troco` : undefined}>
                <Banknote size={10} className="inline-block align-[-1px]" />{' '}
                {trocoPedido > 0 ? `Troco ${BRL(o.changeFor)} (${BRL(trocoPedido)})` : `Troco ${BRL(trocoPixVal)}`}
              </span>
              {trocoPixVal > 0 && (
                <span className="ml-auto shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-black whitespace-nowrap"
                  style={{ background: 'rgba(34,197,94,0.18)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.4)' }}>
                  <CheckCircle2 size={8} /> {o.status === 'concluido' ? 'Troco em PIX' : 'em PIX'}
                </span>
              )}
            </div>
          );
        })()}
        {pesoNota && (
          <div className="flex items-center gap-1.5 mb-2 px-2 py-1 rounded-lg" style={{ background: 'rgba(59,130,246,0.12)', border: '1px solid rgba(59,130,246,0.28)' }}>
            <span className="text-[10px] font-bold" style={{ color: '#60a5fa' }}>
              <Banknote size={10} className="inline-block align-[-1px]" /> Cliente paga em pesos: {formatarPesoUruguaio(pesoNota.totalUyu)} <span className="text-gray-400">(1 R$ = {pesoNota.rate} $U)</span>
            </span>
          </div>
        )}

        {isExpanded ? (
          <div className="space-y-1 mb-2 p-2 rounded-xl" style={{ background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.08)' }}>
            {o.items.map((it: any) => {
              const addons = JSON.parse(it.addonsJson || '[]');
              return (
                <div key={it.id}>
                  <div className="flex items-start justify-between gap-2 text-[11px]">
                    <span className="text-gray-300 min-w-0 break-words"><span className="font-bold text-white">{it.qty}x</span> {it.name}</span>
                    <span className="font-bold text-white whitespace-nowrap shrink-0">{BRL(it.unitPrice * it.qty)}</span>
                  </div>
                  {addons.map((a: any, j: number) => (
                    <p key={j} className="text-[9px] text-gray-500 ml-4">+ {a.name}{a.price ? ` ${BRL(a.price)}` : ''}</p>
                  ))}
                </div>
              );
            })}
            {o.addressText && (
              <div className="flex items-start gap-1 mt-2 pt-2 text-[10px] text-gray-400 border-t border-gray-700">
                <MapPin size={10} className="shrink-0 mt-0.5" /> <span className="min-w-0 break-words">{o.addressText}</span>
                {orderType === 'entrega' && (
                  <a href={mapsRouteLink(o.addressText, orderCoords)} target="_blank" rel="noreferrer"
                    className="ml-auto shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-bold text-[9px] transition-all hover:brightness-125"
                    style={{ background: 'rgba(59,130,246,0.15)', color: '#60a5fa', border: '1px solid rgba(59,130,246,0.3)' }}>
                    {orderCoords ? 'Ponto Exato' : 'Mapa'}
                  </a>
                )}
              </div>
            )}
            {obsSemGps && <p className="text-[10px] italic text-gray-400 mt-1">obs: {obsSemGps}</p>}
            {o.driver && (() => {
              const motoboy = (o.note || '').match(/Motoboy:\s*([^|]+)/)?.[1]?.trim();
              return (
                <div className="flex items-center gap-1 mt-2 pt-2 text-[10px] font-bold text-purple-400 border-t border-gray-700">
                  <Truck size={10} /> {o.driver.name}{motoboy ? ` → ${motoboy}` : ''}{o.driver.phone ? ` — ${o.driver.phone}` : ''}
                </div>
              );
            })()}
            {(o.nfeStatus || o.status !== 'cancelado') && (() => {
              const chip = o.nfeStatus === 'issued' ? { t: `Nota fiscal emitida${o.nfeNumber ? ` #${o.nfeNumber}` : ''}`, c: '#4ade80' }
                : o.nfeStatus === 'error' ? { t: 'Erro na nota fiscal', c: '#f87171' }
                : o.nfeStatus === 'cancelled' ? { t: 'Nota fiscal cancelada', c: '#9ca3af' }
                : o.nfeStatus ? { t: o.nfeStatus === 'processing' ? 'Nota processando...' : 'Nota na fila...', c: '#60a5fa' }
                : o.emitRequested ? { t: 'Nota fiscal pendente — falta emitir', c: '#f59e0b' }
                : { t: 'Sem nota fiscal', c: '#9ca3af' };
              return (
                <div className="mt-2 pt-2 border-t border-gray-700 space-y-1">
                  {(o.emitRequested || o.customer?.cpf) && o.nfeStatus !== 'issued' && o.nfeStatus !== 'cancelled' && (
                    <p className="text-[11px] font-bold" style={{ color: o.emitRequested ? '#f59e0b' : '#9ca3af' }}>
                      {o.emitRequested ? (o.type === 'entrega' ? 'Entrega — emitir nota fiscal' : 'Cliente pediu nota fiscal') : 'Documento informado'}{o.customer?.cpf ? ` — ${docLabel(o.customer.cpf)}: ${docFmt(o.customer.cpf)}` : ''}
                    </p>
                  )}
                  <p className="text-[10px] font-bold" style={{ color: chip.c }}>{chip.t}</p>
                  {o.nfeStatus === 'error' && o.nfeError && <p className="text-[9px] leading-snug" style={{ color: '#f87171' }}>{o.nfeError}</p>}
                  {o.nfeKey && <p className="text-[9px] text-gray-500 break-all">Chave: {o.nfeKey}</p>}
                  {o.nfeStatus === 'issued' && (
                    <div className="flex gap-1.5 pt-1">
                      <button onClick={(e) => { e.stopPropagation(); onNfe(o, 'danfe'); }} className="px-2 py-1 rounded text-[10px] font-bold" style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80' }}>DANFE</button>
                      <button onClick={(e) => { e.stopPropagation(); onShareWhats?.(o); }} className="px-2 py-1 rounded text-[10px] font-bold" style={{ background: 'rgba(37,211,102,0.15)', color: '#4ade80' }}>WhatsApp</button>
                      <button onClick={(e) => { e.stopPropagation(); window.open(`/api/nfe?orderId=${o.id}&doc=xml`, '_blank'); }} className="px-2 py-1 rounded text-[10px] font-bold" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>XML</button>
                      <button onClick={(e) => { e.stopPropagation(); onNfe(o, 'cancel'); }} className="px-2 py-1 rounded text-[10px] font-bold" style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}>✕ Cancelar nota</button>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1 mb-2">
            {o.items.slice(0, 2).map((it: any) => (
              <span key={it.id} className="text-[9px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
                {it.qty}x {it.name}
              </span>
            ))}
            {o.items.length > 2 && (
              <span className="text-[9px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>+{o.items.length - 2}</span>
            )}
          </div>
        )}
      </div>

      <div className="px-4 py-2.5 flex items-center gap-2" style={{ background: 'rgba(0,0,0,0.15)', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
        {NEXT_STATUS[STATUS_MAP[o.status]]?.map((next) => {
          const isDeliveryOrder = o.type === 'entrega' && !(o.addressText || '').toUpperCase().includes('RETIRADA') && !(o.addressText || '').toUpperCase().includes('CONSUMO NO LOCAL');
          const toConcluido = next.status === 'entrega' && !isDeliveryOrder;
          const label = toConcluido ? 'Concluir' : next.label;
          const icon = toConcluido ? <Check size={12} /> : next.icon;
          return (
            <button
              key={next.status}
              title={label}
              onClick={(e) => {
                e.stopPropagation();
                if (next.status === 'entrega') {
                  if (isDeliveryOrder) { onDispatch(o); return; }
                  onStatus(o.id, 'concluido');
                  return;
                }
                onStatus(o.id, next.status);
              }}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-[11px] font-bold text-white transition-all hover:brightness-110 active:scale-95"
              style={{ background: next.color }}
            >
              {icon} {label}
            </button>
          );
        })}
        {o.status === 'concluido' && isExpanded && (
          <button title="Reverter para despachado" onClick={(e) => { e.stopPropagation(); onStatus(o.id, 'entrega'); }} className="flex-1 flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-[11px] font-bold text-white transition-all hover:brightness-110 active:scale-95" style={{ background: '#7c3aed' }}>
            <RotateCcw size={11} /> Reverter
          </button>
        )}
        {o.status === 'cancelado' && isExpanded && (
          <button title="Reativar pedido" onClick={(e) => { e.stopPropagation(); onStatus(o.id, 'confirmado'); }} className="flex-1 flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-[11px] font-bold text-white transition-all hover:brightness-110 active:scale-95" style={{ background: '#22c55e' }}>
            <RotateCcw size={11} /> Reativar
          </button>
        )}
        <div className="flex-1" />
        {o.type === 'entrega' && o.driverId && (
          <button title="Enviar ponto do mapa no WhatsApp do entregador"
            onClick={(e) => { e.stopPropagation(); onSendDriver?.(o); }}
            className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110"
            style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80' }}>
            <Send size={13} />
          </button>
        )}
        {(o.nfeStatus || o.status !== 'cancelado') && (
          <button
            title={
              o.nfeStatus === 'issued' ? `Nota ${o.nfeNumber ? '#' + o.nfeNumber + ' ' : ''}— ver DANFE`
              : o.nfeStatus === 'error' ? 'Erro na nota — clique para tentar de novo'
              : o.nfeStatus === 'cancelled' ? 'Nota fiscal cancelada'
              : o.nfeStatus ? 'Nota fiscal processando — clique para atualizar'
              : 'Emitir nota fiscal'
            }
            onClick={(e) => { e.stopPropagation(); onNfe?.(o); }}
            className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110"
            style={
              o.nfeStatus === 'issued' ? { background: 'rgba(34,197,94,0.15)', color: '#4ade80' }
              : o.nfeStatus === 'error' ? { background: 'rgba(239,68,68,0.15)', color: '#f87171' }
              : o.nfeStatus === 'cancelled' ? { background: 'rgba(255,255,255,0.06)', color: '#6b7280' }
              : o.nfeStatus ? { background: 'rgba(59,130,246,0.15)', color: '#60a5fa' }
              : { background: 'rgba(245,158,11,0.15)', color: '#f59e0b' }
            }
          >
            <FileText size={13} />
          </button>
        )}
        <button title="Imprimir pedido" onClick={(e) => { e.stopPropagation(); onPrint(o); }} className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
          <Printer size={13} />
        </button>
        {!o.paidAt && Number(o.total) > 0 && (!String(o.payment || '').includes(',') || hasPixPart(o.payment)) && (
          <button title="Cobrar PIX (QR manual, sem taxa)" onClick={(e) => { e.stopPropagation(); onPix?.(o); }} className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80' }}>
            <QrCode size={13} />
          </button>
        )}
        {o.paidAt && (
          <button title="Desfazer pagamento (volta a ficar em aberto)" onClick={(e) => { e.stopPropagation(); onUnpay?.(o); }} className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(245,158,11,0.15)', color: '#f59e0b' }}>
            <Undo2 size={13} />
          </button>
        )}
        <button title="Duplicar pedido" onClick={(e) => { e.stopPropagation(); onDup(o); }} className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
          <Copy size={13} />
        </button>
        {o.status !== 'cancelado' && (
          <button
            title={o.nfeStatus === 'issued' ? 'Nota emitida — cancele a nota para editar' : 'Editar pedido'}
            onClick={(e) => { e.stopPropagation(); onEdit(o); }}
            className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110"
            style={{ background: 'rgba(59,130,246,0.15)', color: o.nfeStatus === 'issued' ? '#60a5fa' : '#60a5fa' }}
          >
            <Pencil size={13} />
          </button>
        )}
        {!['cancelado', 'concluido'].includes(o.status) && (
          <button title="Cancelar pedido" onClick={(e) => { e.stopPropagation(); onCancel(o.id, 'cancelado'); }} className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}>
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

export default function Pedidos() {
  const [orders, setOrders] = useState<any[]>([]);
  // só libera a tela depois da primeira busca: evita mostrar 0 pedidos / R$ 0
  const [loaded, setLoaded] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  // busca incremental: guarda os pedidos já carregados e a data do último
  // "updatedAt" recebido. A cada 5s só desce o que mudou; a cada 60s recarrega
  // tudo (garante que pedido apagado suma da tela).
  const ordersRef = useRef<Map<string, any>>(new Map());
  const sinceRef = useRef('');
  const turnoRef = useRef('1');
  const lastTurnoAt = useRef(0);
  const lastFullAt = useRef(0);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [dispatchOrder, setDispatchOrder] = useState<any | null>(null);
  const [selectedDriver, setSelectedDriver] = useState<string>('');
  const [driverNote, setDriverNote] = useState<string>('');
  const [confirmPopup, setConfirmPopup] = useState<any | null>(null);
  // Janela propria para emitir/cancelar nota: o confirm()/prompt() do sistema
  // travava o teclado no app portatil.
  const [nfeDialog, setNfeDialog] = useState<{ order: any; mode: 'emit' | 'cancel' } | null>(null);
  // troco em PIX a partir do card: quando o pedido não tem o valor do troco
  // calculado (changeFor vazio), pede o valor numa janela própria.
  const [trocoPixDialog, setTrocoPixDialog] = useState<{ order: any; amount: string } | null>(null);
  const [nfeMotivo, setNfeMotivo] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  // pedido vindo do caixa (?pedido=123): abre, rola até ele e destaca
  const [targetNumber, setTargetNumber] = useState<number | null>(null);
  // pedido de sessão antiga (fora do turno atual) aberto em janela de detalhes
  const [viewOrder, setViewOrder] = useState<any | null>(null);
  const targetBusy = useRef<number | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [editOrder, setEditOrder] = useState<any | null>(null);
  const [pixCharge, setPixCharge] = useState<any | null>(null);
  const [markPaidOrder, setMarkPaidOrder] = useState<any | null>(null);
  const [undoPaidOrder, setUndoPaidOrder] = useState<any | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ o: any; x: number; y: number } | null>(null);
  const [editItems, setEditItems] = useState<any[]>([]);
  const [editForm, setEditForm] = useState<any>({});
  const [editSplit, setEditSplit] = useState(false);
  const [editCardFeeOn, setEditCardFeeOn] = useState(false);
  // percentual da taxa do cartão editado na mão (null = usa o de Configurações)
  const [editCardFeePct, setEditCardFeePct] = useState<number | null>(null);
  const [editPayments, setEditPayments] = useState<{ method: string; amount: number }[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [addProductId, setAddProductId] = useState('');
  const [addQty, setAddQty] = useState(1);
  // taxas da maquininha configuradas no painel (crédito/débito)
  const [cardFees, setCardFees] = useState({ credit: 3.9, debit: 1.9 });
  // moeda do dinheiro recebido no pedido (o valor contábil continua em reais)
  const [editMoeda, setEditMoeda] = useState<Moeda>('BRL');
  const [editGps, setEditGps] = useState<Coords | null>(null);
  const [uyuPorReal, setUyuPorReal] = useState(10);

  const load = async (full = false) => {
    const agora = Date.now();
    // o turno quase nunca muda: consulta o caixa no máximo 1x por minuto
    if (agora - lastTurnoAt.current > 60000) {
      const turnoRes = await fetch('/api/cash').then((r) => r.json()).catch(() => null);
      if (turnoRes?.turno) turnoRef.current = String(turnoRes.turno);
      lastTurnoAt.current = agora;
    }

    const recarregarTudo = full || !sinceRef.current || agora - lastFullAt.current > 60000;
    const query = recarregarTudo ? 'limit=120' : `limit=120&since=${encodeURIComponent(sinceRef.current)}`;
    const o = await fetch(`/api/orders?${query}`).then((r) => r.json()).catch(() => null);
    if (!Array.isArray(o)) return;

    if (recarregarTudo) {
      ordersRef.current = new Map(o.map((x: any) => [x.id, x]));
      lastFullAt.current = agora;
    } else {
      for (const x of o) ordersRef.current.set(x.id, x);
      // veio o lote cheio: pode ter ficado pedido para trás, recarrega tudo já
      if (o.length >= 120) lastFullAt.current = 0;
    }

    // marcador do próximo "since" (2s de folga para não perder pedido no mesmo ms)
    const maior = o.reduce((m: number, x: any) => Math.max(m, new Date(x.updatedAt || x.createdAt).getTime()), 0);
    if (maior) sinceRef.current = new Date(maior - 2000).toISOString();

    const turnoOrders = Array.from(ordersRef.current.values())
      .filter((order: any) => (order.turnoId || '1') === turnoRef.current)
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    setOrders(turnoOrders);
    setLoaded(true);
  };
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);

  // Marca/desmarca o troco do pedido como enviado em PIX: sai do PIX e o
  // dinheiro recebido fica na gaveta. Aparece no caixa (Pedidos em PIX).
  const gravarTrocoPix = async (o: any, amount: number, desfazer = false) => {
    const payload = desfazer
      ? { action: 'unmovement', kind: 'troco', orderId: o.id }
      : { action: 'movement', kind: 'troco', method: 'pix', amount, orderId: o.id, reason: `Troco pedido #${o.number} (PIX)` };
    const r = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then((x) => x.json()).catch(() => null);
    if (!r || r.error) {
      showToast(r?.error || 'Nao foi possivel marcar o troco em PIX', 'error');
      return false;
    }
    const upd = { ...(ordersRef.current.get(o.id) || o), trocoPix: desfazer ? 0 : amount };
    ordersRef.current.set(o.id, upd);
    setOrders((prev) => prev.map((x: any) => (x.id === o.id ? upd : x)));
    showToast(desfazer ? 'Troco em PIX desfeito' : `Troco de ${BRL(amount)} marcado como PIX`, 'success');
    return true;
  };

  // Clique no card: já marcado desfaz; com valor calculado marca direto;
  // sem valor (pedido sem "troco para") abre a janela para informar o troco.
  const trocoPixDoPedido = (o: any, amount: number) => {
    if (Number(o.trocoPix || 0) > 0) { void gravarTrocoPix(o, Number(o.trocoPix), true); return; }
    if (amount > 0) { void gravarTrocoPix(o, amount); return; }
    setTrocoPixDialog({ order: o, amount: '' });
  };

  // Lê o número do pedido da URL (link vindo da conferência do caixa).
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const n = Number(sp.get('pedido') || sp.get('order') || 0);
      if (Number.isFinite(n) && n > 0) setTargetNumber(n);
    } catch {}
  }, []);
  useEffect(() => {
    if (!targetNumber || !loaded) return;
    const alvo = orders.find((o) => Number(o.number) === targetNumber);
    if (alvo) {
      setSelectedOrder(alvo.id);
      if (alvo.status === 'concluido' || alvo.status === 'cancelado') setShowHistory(true);
      setTargetNumber(null);
      targetBusy.current = null;
      setTimeout(() => {
        const el = document.getElementById(`order-card-${alvo.id}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 250);
      return;
    }
    // pedido fora do turno atual (sessão anterior): busca pelo número e abre
    // os detalhes com os itens comprados
    if (targetBusy.current === targetNumber) return;
    targetBusy.current = targetNumber;
    const n = targetNumber;
    void (async () => {
      const r = await fetch(`/api/orders?number=${n}`).then((x) => x.json()).catch(() => null);
      targetBusy.current = null;
      setTargetNumber(null);
      if (r && r.id && !Array.isArray(r)) setViewOrder(r);
      else showToast(`Pedido #${n} não encontrado`, 'error');
    })();
  }, [targetNumber, orders, loaded]);
  useEffect(() => {
    fetch('/api/settings').then((r) => r.json()).then((s) => {
      if (!s || s.error) return;
      setCardFees({ credit: Number(s.cardFeeCredit ?? 3.9), debit: Number(s.cardFeeDebit ?? 1.9) });
      const rate = cambioValido(s.uyuPorReal);
      if (rate) setUyuPorReal(rate);
    }).catch(() => {});
  }, []);
  // recarrega os entregadores sempre que abre o despacho (motoboy cadastrado
  // agora na equipe aparece na hora, sem precisar recarregar a pagina)
  const loadDrivers = () => fetch('/api/drivers').then((r) => r.json()).then(setDrivers).catch(() => {});
  useEffect(() => { loadDrivers(); setDriverNote(''); }, [dispatchOrder]);

  const setStatus = async (id: string, status: string) => {
    // pedido em aberto precisa ser recebido antes de concluir (senão a venda
    // ficaria concluída sem entrar no caixa)
    const alvo = (orders || []).find((o: any) => o.id === id);
    if (status === 'concluido' && alvo && !alvo.paidAt && String(alvo.payment || '').includes('em_aberto')) {
      showToast('Receba o pagamento deste pedido antes de concluir.', 'error');
      return;
    }
    const r = await fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, status }) }).then((x) => x.json()).catch(() => null);
    if (r?.cashLaunch === 'sem_caixa') showToast('Pedido concluído, mas NÃO entrou no caixa — nenhum caixa aberto', 'error');
    else if (r?.cashLaunch === 'fora_turno') showToast('Pedido concluído, mas a venda NÃO entrou no caixa — lance manualmente', 'error');
    // recarrega tudo: mudança de status pode remover o pedido da coluna/turno
    load(true);
  };

  const dispatchWithDriver = async (orderId: string, driverId: string, motoboy?: string) => {
    try {
      const payload: any = { id: orderId, status: 'entrega', driverId };
      if (motoboy?.trim()) payload.note = [confirmPopup?.note, `Motoboy: ${motoboy.trim()}`].filter(Boolean).join(' | ');
      await fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      setDispatchOrder(null);
      setConfirmPopup(null);
      setSelectedDriver('');
      setDriverNote('');
      load(true);
    } catch (e) {
      console.error('Erro ao despachar:', e);
    }
  };

  // Manda o ponto exato do pedido para o WhatsApp do entregador. O número é o
  // cadastrado na aba Entregas (nome + telefone).
  const enviarPontoEntregador = (o: any, driverId?: string) => {
    const id = driverId || o.driverId;
    const driver = (drivers as any[]).find((d: any) => d.id === id);
    if (!driver) { showToast('Despache o pedido para um entregador primeiro', 'error'); return; }
    if (!String(driver.phone || '').replace(/\D/g, '')) {
      showToast(`Cadastre o telefone de ${driver.name} na aba Entregas`, 'error');
      return;
    }
    const coords = coordsFromNote(o.note);
    const addr = String(o.addressText || '').trim();
    const payName = (m: string) => PAY_METHODS.find((x) => x.id === m)?.label || (m === 'em_aberto' ? 'Em aberto' : m);
    const pay = String(o.payment || '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const i = p.lastIndexOf(':');
        if (i > 0) return `${payName(p.slice(0, i))} ${BRL(Number(p.slice(i + 1)) || 0)}`;
        return payName(p);
      })
      .join(' + ');
    const troco = trocoDoPedido(o);
    const lines = [`Pedido #${o.number} - Rincão Lanches`, `Cliente: ${o.customerName || ''}`];
    if (o.customerPhone) lines.push(`Telefone: ${formatPhone(o.customerPhone)}`);
    if (addr) lines.push(`Endereço: ${addr}`);
    lines.push(`Ponto no mapa: ${mapsRouteLink(addr, coords)}`);
    lines.push(`Valor: ${BRL(o.total)}${pay ? ` (${pay})` : ''}${o.paidAt ? ' - pago' : ''}`);
    if (troco > 0) lines.push(`Levar troco para ${BRL(o.changeFor)} (troco de ${BRL(troco)})`);
    const obs = notaVisivel(o.note).replace(/Motoboy:\s*[^|]*/i, '').replace(/\s{2,}/g, ' ').trim();
    if (obs) lines.push(`Obs.: ${obs}`);
    openWhatsApp(driver.phone, lines.join('\n'));
    showToast(`Ponto do pedido #${o.number} enviado para ${driver.name}`, 'success');
  };

  const print = async (o: any) => {
    const met = String(o.payment || '').split(',')[0].split(':')[0];
    // usa o percentual que realmente foi cobrado no pedido (pode ter sido
    // editado na mão); cai no padrão das configurações só se não houver taxa
    const pctCobrado = cardFeePctFromOrder(o);
    const feePct = pctCobrado > 0
      ? pctCobrado
      : (met === 'credito' ? cardFees.credit : met === 'debito' ? cardFees.debit : 0);
    const cardFeeLabel = feePct > 0 ? `Taxa cartao ${String(feePct).replace('.', ',')}%` : 'Taxa cartao';
    const base = {
      store: 'Rincão Lanches', number: o.number, date: new Date(o.createdAt).toLocaleString('pt-BR'),
      customerName: o.customerName, customerPhone: o.customerPhone,
      items: o.items.map((it: any) => ({ qty: it.qty, name: it.name, unitPrice: it.unitPrice, addons: JSON.parse(it.addonsJson || '[]'), note: it.note })),
      payment: o.payment, subtotal: o.subtotal, fee: o.deliveryFee, discount: o.discount, total: o.total,
      cardFee: o.cardFee, cardFeeLabel,
      addressText: o.addressText, type: o.type, driverName: o.driver?.name, motoboy: (o.note || '').match(/Motoboy:\s*([^|]+)/)?.[1]?.trim(), changeFor: o.changeFor,
      trocoPix: Number(o.trocoPix) || 0,
      note: o.note || '',
      cancelled: o.status === 'cancelado',
      width: '80mm' as const,
    };
    const isFirst = !o.printCount;
    const comanda = receiptText(base);
    // 1a impressao: 2 vias identicas (corte no meio); reimpressao: 1 via so
    const pages = isFirst ? [comanda, comanda] : [comanda];
    if (isFirst) {
      await fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, printed: true }) }).catch(() => {});
      o.printCount = (Number(o.printCount) || 0) + 1;
      load(true);
    }
    for (const p of pages) {
      await fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: p, printer: 'Padrao' }) }).catch(() => {});
    }
    printReceiptText(pages, '80mm', { orderId: o.number });
  };

  // Reimpressão (pedido já impresso, inclusive de sessões antigas): sempre 1
  // via, sem cravar "printed" de novo e sem duplicar a comanda.
  const reprintOrder = async (o: any) => {
    const met = String(o.payment || '').split(',')[0].split(':')[0];
    const pctCobrado = cardFeePctFromOrder(o);
    const feePct = pctCobrado > 0
      ? pctCobrado
      : (met === 'credito' ? cardFees.credit : met === 'debito' ? cardFees.debit : 0);
    const cardFeeLabel = feePct > 0 ? `Taxa cartao ${String(feePct).replace('.', ',')}%` : 'Taxa cartao';
    const comanda = receiptText({
      store: 'Rincão Lanches', number: o.number, date: new Date(o.createdAt).toLocaleString('pt-BR'),
      customerName: o.customerName, customerPhone: o.customerPhone,
      items: (o.items || []).map((it: any) => ({ qty: it.qty, name: it.name, unitPrice: it.unitPrice, addons: JSON.parse(it.addonsJson || '[]'), note: it.note })),
      payment: o.payment, subtotal: o.subtotal, fee: o.deliveryFee, discount: o.discount, total: o.total,
      cardFee: o.cardFee, cardFeeLabel,
      addressText: o.addressText, type: o.type, driverName: o.driver?.name, motoboy: (o.note || '').match(/Motoboy:\s*([^|]+)/)?.[1]?.trim(), changeFor: o.changeFor,
      trocoPix: Number(o.trocoPix) || 0,
      note: o.note || '',
      cancelled: o.status === 'cancelado',
      width: '80mm' as const,
    });
    await fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: comanda, printer: 'Padrao' }) }).catch(() => {});
    printReceiptText(comanda, '80mm', { orderId: o.number });
  };

  const escapeHtml = (s: any) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));

  const nfeApi = async (payload: any) => {
    const r = await fetch('/api/nfe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok, d };
  };

  const pollNfe = (orderId: string) => {
    let n = 0;
    const t = setInterval(async () => {
      n++;
      const { ok, d } = await nfeApi({ action: 'status', orderId });
      load();
      if (!ok || ['issued', 'error', 'cancelled'].includes(d.status) || n >= 15) clearInterval(t);
    }, 2000);
  };

  const emitNfe = async (o: any) => {
    document.body.style.cursor = 'wait';
    const { ok, d } = await nfeApi({ action: 'emit', orderId: o.id });
    document.body.style.cursor = '';
    if (!ok) { showToast(typeof d.error === 'string' ? d.error : 'Falha ao emitir a nota', 'error', 7000); load(true); return; }
    showToast(`Nota fiscal #${d.numero} emitida com sucesso!`, 'success', 5000);
    load(true);
  };

  // envia a imagem do DANFE ao cliente pelo WhatsApp (no celular usa o menu
  // nativo; no desktop copia a imagem para colar no WhatsApp)
  const shareNfeWhats = async (o: any) => {
    const texto = notaWhatsText(o);
    const fone = String(o?.customer?.phone || o?.customerPhone || '').replace(/\D/g, '');
    const r = await compartilharDanfeImagem(o, texto);
    if (!r.ok) { showToast(r.erro || 'Não foi possível gerar a imagem da nota', 'error', 7000); return; }
    if (r.modo === 'share') return;
    if (fone) openWhatsApp(fone, texto);
    else window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
    showToast(
      r.modo === 'clipboard'
        ? 'Imagem da nota copiada. No WhatsApp, cole com Ctrl+V.'
        : 'Imagem da nota baixada. Anexe no WhatsApp.',
      'success',
      7000
    );
  };

  const cancelNfe = async (o: any, motivo: string) => {
    document.body.style.cursor = 'wait';
    const { ok, d } = await nfeApi({ action: 'cancel', orderId: o.id, motivo });
    document.body.style.cursor = '';
    if (!ok) { showToast(typeof d.error === 'string' ? d.error : 'Falha ao cancelar a nota', 'error', 8000); return; }
    showToast('Nota fiscal cancelada', 'success');
    load(true);
  };

  const onNfe = (o: any, mode?: string) => {
    if (mode === 'cancel') {
      setNfeMotivo(`Cancelamento do pedido #${o.number} solicitado pelo cliente`);
      setNfeDialog({ order: o, mode: 'cancel' });
      return;
    }
    if (mode === 'danfe') {
      printDanfe(o).then((r: any) => { if (!r?.ok) showToast(r?.error || 'Não foi possível imprimir o DANFE', 'error'); });
      return;
    }
    if (o.nfeStatus === 'issued') {
      printDanfe(o).then((r: any) => { if (!r?.ok) showToast(r?.error || 'Não foi possível imprimir o DANFE', 'error'); });
      return;
    }
    if (o.nfeStatus === 'cancelled') { showToast('Nota fiscal já cancelada.', 'error'); return; }
    if (o.nfeStatus === 'error') { setNfeDialog({ order: o, mode: 'emit' }); return; }
    if (o.nfeStatus) { pollNfe(o.id); return; }
    setNfeDialog({ order: o, mode: 'emit' });
  };

  const openEdit = async (o: any) => {
    setEditOrder(o);
    setEditItems(o.items.map((it: any) => ({
      id: it.id, productId: it.productId || '', name: it.name, qty: it.qty, unitPrice: it.unitPrice,
      addons: JSON.parse(it.addonsJson || '[]'), note: it.note || '',
    })));
    setEditForm({
      customerName: o.customerName || '', customerPhone: o.customerPhone || '', addressText: o.addressText || '',
      type: o.type || 'entrega', deliveryFee: String(o.deliveryFee || 0), discount: String(o.discount || 0),
      payment: o.payment || 'pix', changeFor: o.changeFor ? String(o.changeFor) : '', note: notaVisivel(o.note || ''),
      customerCpf: maskCpf(o.customer?.cpf || ''),
    });

    // pagamento dividido: "pix:20,dinheiro:38" -> lista editavel de formas
    const payStr = String(o.payment || 'pix');
    const dividido = payStr.includes(',');
    // o marcador de pesos só vale para a parte em dinheiro; pedido pago em
    // reais (ou PIX/cartão) abre em Real.
    const cashOpen = cashPartOf(payStr, Math.max(0, Number(o.total || 0) - Number(o.cardFee || 0)));
    setEditMoeda(moedaDaNota(o.note) && cashOpen > 0 ? 'UYU' : 'BRL');
    setEditGps(coordsFromNote(o.note));
    setEditSplit(dividido);
    setEditCardFeeOn(Number(o.cardFee || 0) > 0 && !dividido);
    setEditCardFeePct(null);
    setEditPayments(dividido ? parsePayParts(payStr) : [{ method: payStr, amount: Number(o.total || 0) }]);

    setAddProductId(''); setAddQty(1);
    const p = await fetch('/api/products').then((r) => r.json()).catch(() => []);
    setProducts(Array.isArray(p) ? p : []);
  };

  // PIX manual: pega o "copia e cola" na chave da loja (sem taxa, sem webhook).
  // A confirmacao do recebimento e feita na mao, dentro do proprio modal.
  // Pagamento dividido: o QR cobra somente a parte em PIX.
  const openPix = async (o: any) => {
    if (o.paidAt) { showToast('Este pedido ja esta pago.', 'error'); return; }
    const r = await fetch('/api/pix/static', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: o.id }),
    }).then((x) => x.json()).catch(() => null);
    if (!r || r.error) { showToast(r?.error || 'Nao foi possivel gerar o PIX', 'error', 7000); return; }
    setPixCharge(r);
  };

  const pixConfirmed = (r: any) => {
    setPixCharge(null);
    if (r?.alreadyPaid) showToast(`Pedido #${r.number} ja estava pago em PIX.`, 'success');
    else if (r?.method === 'dividido') showToast(`Pagamento do pedido #${r?.number} confirmado e lancado no caixa.`, 'success', 5000);
    else showToast(`PIX confirmado - pedido #${r?.number} pago e lancado no caixa.`, 'success', 5000);
    load(true);
  };

  const paidDone = (r: any) => {
    setMarkPaidOrder(null);
    if (r?.alreadyPaid) showToast(`Pedido #${r.number} ja estava pago.`, 'success');
    else showToast(`Pagamento confirmado — pedido #${r?.number} (${r?.method || 'pago'}) lancado no caixa.`, 'success', 5000);
    load(true);
  };

  const undoPaid = async (o: any) => {
    const r = await fetch('/api/orders/paid', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: o.id, undo: true }),
    }).then((x) => x.json()).catch(() => null);
    if (!r || r.error) { showToast(r?.error || 'Nao foi possivel desfazer o pagamento', 'error', 6000); return; }
    setUndoPaidOrder(null);
    showToast(r.alreadyUnpaid ? `Pedido #${o.number} ja estava em aberto` : `Pagamento do pedido #${o.number} desfeito`, 'success');
    load(true);
  };

  // clique direito no card: acoes rapidas (marcar como pago, gerar QR PIX...)
  const openMenu = (o: any, x: number, y: number) => {
    const w = 224, h = 236;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    setCtxMenu({ o, x: Math.max(8, Math.min(x, vw - w - 8)), y: Math.max(8, Math.min(y, vh - h - 8)) });
  };

  const saveEdit = async () => {
    if (!editOrder) return;
    if (editOrder.nfeStatus === 'issued') { showToast('Nota fiscal emitida — cancele a nota antes de editar o pedido.', 'error'); return; }
    if (editItems.length === 0) { showToast('O pedido precisa ter pelo menos 1 item.', 'error'); return; }
    const fee = editForm.type === 'entrega' ? Number(editForm.deliveryFee || 0) : 0;
    const subtotalEdit = editItems.reduce(
      (s: number, it: any) => s + it.qty * (it.unitPrice + (it.addons || []).reduce((a: number, x: any) => a + Number(x.price || 0) * Number(x.qty || 1), 0)),
      0
    );
    const discountEdit = Number(editForm.discount || 0);
    // taxa da maquininha: usa as taxas configuradas (crédito/débito), só quando não está dividido
    const cardFeePctEdit = !editSplit
      ? (editCardFeePct ?? (editForm.payment === 'credito' ? cardFees.credit : editForm.payment === 'debito' ? cardFees.debit : 0))
      : 0;
    const cardFeeEdit = editCardFeeOn && cardFeePctEdit > 0
      ? Math.round(Math.max(0, subtotalEdit + fee - discountEdit) * cardFeePctEdit) / 100
      : 0;
    const total = Math.max(0, subtotalEdit + fee - discountEdit + cardFeeEdit);
    const payload: any = {
      action: 'edit', orderId: editOrder.id,
      items: editItems.map((it: any) => ({ productId: it.productId, name: it.name, qty: it.qty, unitPrice: it.unitPrice, addons: it.addons || [], note: it.note || '' })),
      customerName: editForm.customerName, customerPhone: editForm.customerPhone, addressText: editForm.addressText,
      customerCpf: editForm.customerCpf || '',
      type: editForm.type, deliveryFee: fee, discount: discountEdit, cardFee: cardFeeEdit,
      changeFor: editForm.changeFor ? Number(editForm.changeFor) : null,
    };
    if (editSplit) {
      const partes = editPayments.filter((p) => Number(p.amount || 0) > 0);
      if (partes.length === 0) {
        showToast('Informe pelo menos uma forma de pagamento com valor — ou cancele a divisão para usar uma só.', 'error');
        return;
      }
      if (partes.length === 1 && partes[0].method === 'em_aberto') {
        payload.payment = 'em_aberto';
      } else {
        const formaReal = (m: string) => PAY_METHODS.some((x) => x.id === m);
        if (partes.some((p) => !formaReal(p.method))) {
          showToast('Escolha PIX, dinheiro, débito ou crédito para cada parte — Em aberto só vale quando o pedido inteiro fica a receber.', 'error', 7000);
          return;
        }
        // 1 forma -> manda simples (o servidor fecha o valor no total);
        // 2+ formas -> manda como está e o servidor ajusta a diferença na última parcela,
        // então adicionar item/trocar valores não bloqueia mais o salvamento.
        payload.payment = partes.length === 1 ? partes[0].method : payToString(partes);
      }
    } else {
      payload.payment = editForm.payment;
    }
    if (editOrder.paidAt && String(payload.payment || '').includes('em_aberto')) {
      showToast('Este pedido já está pago — escolha PIX, dinheiro, débito ou crédito.', 'error', 7000);
      return;
    }

    // Observação visível + marcadores internos: o GPS é preservado e a moeda
    // do dinheiro é recalculada conforme a forma/valor que está sendo salvo.
    const cashTotalEdit = Math.max(0, Math.round((total - cardFeeEdit) * 100) / 100);
    const cashBrlEdit = cashPartOf(String(payload.payment || ''), cashTotalEdit);
    const notaBase = [notaVisivel(editForm.note || ''), editGps ? `GPS ${formatCoords(editGps)}` : ''].filter(Boolean).join(' | ');
    payload.note = cashBrlEdit > 0 && editMoeda === 'UYU'
      ? notaComMoeda(notaBase, Math.round(cashBrlEdit * uyuPorReal * 100) / 100, uyuPorReal)
      : notaBase;

    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(typeof d.error === 'string' ? d.error : 'Erro ao salvar as alterações', 'error'); return; }
      showToast(`Pedido #${editOrder.number} salvo`, 'success');
      setEditOrder(null);
      // edição pode remover item e apagar o pedido: recarrega tudo
      load(true);
    } catch {
      showToast('Falha de conexão ao salvar — tente de novo', 'error');
    }
  };

  // Adicionais de um item no "Editar pedido": usa os grupos do produto (do
  // cardápio) para somar/tirar unidades respeitando o máximo do grupo.
  const groupsForProduct = (productId: string): any[] => {
    const p = (products as any[]).find((x: any) => x.id === productId);
    return (p?.groups || []).map((pg: any) => pg?.group).filter((g: any) => g && Array.isArray(g.addons));
  };
  const addAddonToItem = (idx: number, addon: any, group?: any) => {
    setEditItems((arr: any[]) => {
      const it = arr[idx];
      if (!it) return arr;
      const groups = groupsForProduct(it.productId);
      const g = group || groups.find((x: any) => (x.addons || []).some((a: any) => a.name === addon.name)) || null;
      const lim = g || { maxSel: 99, name: 'Adicionais' };
      const r = stepAddon(it.addons || [], lim, { name: addon.name, price: Number(addon.price || 0), qty: 1 }, 1);
      if (r.blocked) {
        setTimeout(() => showToast(`Máximo de ${addonMax(lim)} em "${lim.name}"`, 'warning'), 0);
        return arr;
      }
      return arr.map((x, i) => (i === idx ? { ...x, addons: r.next } : x));
    });
  };
  const decAddonFromItem = (idx: number, name: string) => {
    setEditItems((arr: any[]) => {
      const it = arr[idx];
      if (!it) return arr;
      const groups = groupsForProduct(it.productId);
      const g = groups.find((x: any) => (x.addons || []).some((a: any) => a.name === name)) || { maxSel: 99, name: 'Adicionais' };
      const r = stepAddon(it.addons || [], g, { name, price: 0, qty: 1 }, -1);
      return arr.map((x, i) => (i === idx ? { ...x, addons: r.next } : x));
    });
  };

  const dup = async (o: any) => {
    await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      customerName: o.customerName, customerPhone: o.customerPhone, addressText: o.addressText, type: o.type, payment: o.payment,
      subtotal: o.subtotal, deliveryFee: o.deliveryFee, source: 'pdv', note: o.note,
      items: o.items.map((it: any) => ({ productId: it.productId, name: it.name, qty: it.qty, unitPrice: it.unitPrice, addons: JSON.parse(it.addonsJson || '[]'), note: it.note })),
    })});
    load(true);
  };

  const handleDrop = async (colId: string) => {
    playDropSound();
    if (!dragId || !colId) { setDragId(null); setDragOverCol(null); return; }
    const order = orders.find((o) => o.id === dragId);
    if (order && STATUS_MAP[order.status] !== colId) {
      if (colId === 'despachado' && order.type === 'entrega' && !(order.addressText || '').toUpperCase().includes('RETIRADA') && !(order.addressText || '').toUpperCase().includes('CONSUMO NO LOCAL')) {
        setDispatchOrder(order);
      } else {
        const targetStatus = colId === 'novo' ? 'novo' : colId === 'confirmado' ? 'confirmado' : colId === 'pronto' ? 'pronto' : 'entrega';
        await setStatus(order.id, targetStatus);
      }
    }
    setDragId(null);
    setDragOverCol(null);
  };

  const pendentesPix = orders.filter((o) => o.status === 'aguardando_pagamento');
  const activeOrders = orders.filter((o) => ['novo', 'confirmado', 'preparo', 'pronto', 'entrega'].includes(o.status));
  const concluidos = orders.filter((o) => o.status === 'concluido');
  const cancelados = orders.filter((o) => o.status === 'cancelado');
  const grouped = COLUMNS.map((col) => ({ ...col, orders: activeOrders.filter((o) => STATUS_MAP[o.status] === col.id) }));
  const totalReceita = concluidos.reduce((s: number, o: any) => s + o.total, 0);


  if (!loaded) return <PageLoading title="Pedidos" hint="Carregando os pedidos do turno" />;

  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-5" style={{ background: '#1a1520', color: '#f0e8e0' }}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 mb-5">
        <div className="flex-1">
          <h1 className="text-2xl font-black text-white">Central de Pedidos</h1>
          <div className="flex items-center gap-3 mt-1">
            <div className="flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-green-500" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500" />
              </span>
              <span className="text-[10px] font-bold text-green-400">AO VIVO</span>
            </div>
            <span className="text-[10px] text-gray-500">arraste para mover • toque para expandir • clique direito para pagar/imprimir</span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {COLUMNS.map((col) => {
            const count = activeOrders.filter((o) => STATUS_MAP[o.status] === col.id).length;
            return (
              <div key={col.id} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold" style={{ background: col.color + '18', border: `1px solid ${col.border}`, color: col.color }}>
                <span className="text-xs">{col.icon}</span>
                <span className="text-[11px]">{count}</span>
                <span className="text-[9px] opacity-70 hidden sm:inline">{col.label}</span>
              </div>
            );
          })}
          {pendentesPix.length > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold" style={{ background: '#3a2a0f', border: '1px solid rgba(245,158,11,0.45)', color: '#fbbf24' }}>
              <Clock size={12} />
              <span className="text-[11px]">{pendentesPix.length}</span>
              <span className="text-[9px] opacity-80 hidden sm:inline">Aguardando PIX</span>
            </div>
          )}
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold" style={{ background: '#152a1a', border: '1px solid #254a30', color: '#22c55e' }}>
            <span className="text-[11px]">{concluidos.length}</span>
            <span className="text-[9px] opacity-70 hidden sm:inline">Feitos</span>
          </div>
        </div>
      </div>

      {/* Aguardando pagamento PIX: aparece sempre, mesmo antes do banco confirmar,
          para nenhum pedido criado ficar invisível no gestor. */}
      {pendentesPix.length > 0 && (
        <div className="rounded-2xl overflow-hidden mb-5" style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.35)' }}>
          <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: '1px solid rgba(245,158,11,0.2)' }}>
            <div className="flex items-center gap-2">
              <Clock size={13} style={{ color: '#f59e0b' }} />
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: '#fbbf24' }}>Aguardando pagamento PIX</span>
              <span className="text-[10px] font-semibold" style={{ color: '#b8a17a' }}>pedidos criados que ainda não tiveram o PIX confirmado — não preparar ainda</span>
            </div>
            <span className="text-[11px] font-black rounded-lg px-2.5 py-1" style={{ background: '#f59e0b', color: '#1a1520' }}>{pendentesPix.length}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 p-4">
            {pendentesPix.map((o) => (
              <OrderCard
                key={o.id} o={o} isSelected={selectedOrder === o.id} onSelect={setSelectedOrder}
                onStatus={setStatus} onPrint={print} onDup={dup} onCancel={setStatus} onDispatch={setDispatchOrder} onNfe={onNfe} onEdit={openEdit} onPix={openPix} onUnpay={setUndoPaidOrder} onMenu={openMenu} onTrocoPix={trocoPixDoPedido} onSendDriver={enviarPontoEntregador} onShareWhats={shareNfeWhats}
                draggable={false}
              />
            ))}
          </div>
        </div>
      )}

      {/* Kanban */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        {grouped.map((col) => (
          <div
            key={col.id}
            className="flex flex-col rounded-xl overflow-hidden transition-all"
            style={{
              background: dragOverCol === col.id ? col.gradient : 'rgba(255,255,255,0.03)',
              border: dragOverCol === col.id ? `2px solid ${col.color}` : '1px solid rgba(255,255,255,0.08)',
            }}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragOverCol(col.id); }}
            onDragLeave={() => setDragOverCol(null)}
            onDrop={(e) => { e.preventDefault(); handleDrop(col.id); }}
          >
            <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
              <div className="flex items-center gap-2">
                <span className="text-base">{col.icon}</span>
                <span className="text-xs font-bold uppercase tracking-wider" style={{ color: col.color }}>{col.label}</span>
              </div>
              <span className="text-[11px] font-black rounded-lg px-2.5 py-1" style={{ background: col.color, color: '#fff' }}>{col.orders.length}</span>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-[140px] max-h-[calc(100vh-320px)] scrollbar-hide">
              {col.orders.length === 0 && (
                <div className="flex flex-col items-center justify-center h-28 text-[11px] font-medium rounded-xl border-2 border-dashed" style={{ borderColor: 'rgba(255,255,255,0.1)', color: '#5a5060' }}>
                  <span className="text-2xl mb-2 opacity-40"><ClipboardList size={24} /></span>
                  {dragOverCol === col.id ? 'Solte aqui' : 'Nenhum pedido'}
                </div>
              )}
              {col.orders.map((o) => (
                <OrderCard
                  key={o.id} o={o} isSelected={selectedOrder === o.id} onSelect={setSelectedOrder}
                  onStatus={setStatus} onPrint={print} onDup={dup} onCancel={setStatus} onDispatch={setDispatchOrder} onNfe={onNfe} onEdit={openEdit} onPix={openPix} onUnpay={setUndoPaidOrder} onMenu={openMenu} onTrocoPix={trocoPixDoPedido} onSendDriver={enviarPontoEntregador} onShareWhats={shareNfeWhats}
                  draggable onDragStart={setDragId} onDragEnd={() => { setDragId(null); setDragOverCol(null); }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Concluídos + Cancelados */}
      <div className="rounded-2xl overflow-hidden mb-4" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
        <button onClick={() => setShowHistory(!showHistory)} className="w-full flex items-center px-5 py-3.5 transition-colors hover:bg-white/[0.02] relative">
          <div className="flex-1 flex justify-center items-center gap-3">
            <span className="text-base"><CheckCircle2 size={15} className="text-green-500" /></span>
            <span className="text-sm font-bold text-white">Concluídos</span>
            <span className="text-[10px] px-2 py-0.5 rounded font-bold text-white" style={{ background: '#22c55e' }}>{concluidos.length}</span>
          </div>
          <div className="w-px h-5" style={{ background: 'rgba(255,255,255,0.1)' }} />
          <div className="flex-1 flex justify-center items-center gap-3">
            <span className="text-base"><XCircle size={15} className="text-gray-500" /></span>
            <span className="text-sm font-bold text-white">Cancelados</span>
            <span className="text-[10px] px-2 py-0.5 rounded font-bold text-white" style={{ background: '#6b7280' }}>{cancelados.length}</span>
          </div>
          <div className="absolute right-5">
            {showHistory ? <ChevronUp size={16} className="text-gray-500" /> : <ChevronDown size={16} className="text-gray-500" />}
          </div>
        </button>
      </div>
      {showHistory && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <div className="rounded-2xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
            <div className="px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="text-base"><CheckCircle2 size={15} className="text-green-500" /></span>
                <span className="text-sm font-bold text-white">Concluídos</span>
              </div>
            </div>
            <div className="px-4 pb-4 space-y-2.5" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
              {concluidos.length === 0 && <p className="text-[11px] py-4 text-center" style={{ color: '#8a7a6a' }}>Nenhum</p>}
              {concluidos.map((o) => (
                <OrderCard key={o.id} o={o} isSelected={selectedOrder === o.id} onSelect={setSelectedOrder} onStatus={setStatus} onPrint={print} onDup={dup} onCancel={setStatus} onDispatch={setDispatchOrder} onNfe={onNfe} onEdit={openEdit} onPix={openPix} onUnpay={setUndoPaidOrder} onMenu={openMenu} onTrocoPix={trocoPixDoPedido} onSendDriver={enviarPontoEntregador} onShareWhats={shareNfeWhats} draggable={false} />
              ))}
            </div>
          </div>
          <div className="rounded-2xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
            <div className="px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="text-base"><XCircle size={15} className="text-gray-500" /></span>
                <span className="text-sm font-bold text-white">Cancelados</span>
              </div>
            </div>
            <div className="px-4 pb-4 space-y-2.5" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
              {cancelados.length === 0 && <p className="text-[11px] py-4 text-center" style={{ color: '#8a7a6a' }}>Nenhum</p>}
              {cancelados.map((o) => (
                <OrderCard key={o.id} o={o} isSelected={selectedOrder === o.id} onSelect={setSelectedOrder} onStatus={setStatus} onPrint={print} onDup={dup} onCancel={setStatus} onDispatch={setDispatchOrder} onNfe={onNfe} onEdit={openEdit} onPix={openPix} onUnpay={setUndoPaidOrder} onMenu={openMenu} onTrocoPix={trocoPixDoPedido} onSendDriver={enviarPontoEntregador} onShareWhats={shareNfeWhats} draggable={false} />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="flex items-center py-3 rounded-2xl" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
        <div className="flex-1 text-center">
          <p className="text-[10px] uppercase tracking-widest" style={{ color: '#8a7a6a' }}>Pedidos ativos</p>
          <p className="text-lg font-black text-white">{activeOrders.length}</p>
        </div>
        <div className="w-px h-8" style={{ background: 'rgba(255,255,255,0.1)' }} />
        <div className="flex-1 text-center">
          <p className="text-[10px] uppercase tracking-widest" style={{ color: '#8a7a6a' }}>Receita</p>
          <p className="text-lg font-black text-green-400">{BRL(totalReceita)}</p>
        </div>
      </div>

      {/* Modal editar pedido */}
      {editOrder && (() => {
        const subtotal = editItems.reduce((s: number, it: any) => s + it.qty * (it.unitPrice + (it.addons || []).reduce((a: number, x: any) => a + Number(x.price || 0) * Number(x.qty || 1), 0)), 0);
        const fee = editForm.type === 'entrega' ? Number(editForm.deliveryFee || 0) : 0;
        const discount = Number(editForm.discount || 0);
        // taxa da maquininha: percentual de Configurações, editável na mão — só no pagamento único
        const cardFeePctBase = !editSplit ? (editForm.payment === 'credito' ? cardFees.credit : editForm.payment === 'debito' ? cardFees.debit : 0) : 0;
        const cardFeePct = editCardFeePct !== null ? editCardFeePct : cardFeePctBase;
        const baseTotal = Math.max(0, subtotal + fee - discount);
        const cardFee = editCardFeeOn && cardFeePct > 0 ? Math.round(baseTotal * cardFeePct) / 100 : 0;
        const total = Math.max(0, baseTotal + cardFee);
        const nfeLocked = editOrder.nfeStatus === 'issued';
        const somaDividida = Math.round(editPayments.reduce((s, p) => s + Number(p.amount || 0), 0) * 100) / 100;
        const somaDivididaOk = Math.abs(somaDividida - total) < 0.005;
        // parte em dinheiro do pagamento que está sendo montado (para escolher
        // se o cliente está entregando reais ou pesos uruguaios)
        const paymentPreview = editSplit ? payToString(editPayments) : editForm.payment;
        const cashEditBrl = cashPartOf(paymentPreview, Math.max(0, total - cardFee));
        const inputStyle = { background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: '#f0e8e0' };
        const setItem = (idx: number, patch: any) => setEditItems((arr: any[]) => arr.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
        // lista do "+ Adicionar item" em ordem alfabetica (mais facil de achar)
        const produtosDisponiveis = (products as any[])
          .filter((p: any) => p.available !== false)
          .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name), 'pt-BR', { sensitivity: 'base', numeric: true }));
        return (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.75)' }}>
            <div className="rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
              <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4" style={{ background: '#1a1520', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                <div>
                  <h3 className="font-black text-base text-white flex items-center gap-2"><Pencil size={15} /> Editar pedido #{editOrder.number}</h3>
                  <p className="text-[11px] mt-0.5" style={{ color: '#8a7a6a' }}>alterações valem para a produção e a impressão</p>
                </div>
                <button onClick={() => setEditOrder(null)} className="w-8 h-8 rounded-full flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
                  <X size={14} />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {nfeLocked && (
                  <div className="px-4 py-3 rounded-xl text-[11px] font-bold" style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#f87171' }}>
                    Nota fiscal #{editOrder.nfeNumber || ''} já emitida — cancele a nota antes de editar o pedido.
                  </div>
                )}

                {/* Itens */}
                <div>
                  <label className="block text-[10px] uppercase tracking-widest font-bold mb-2" style={{ color: '#8a7a6a' }}>Itens ({editItems.length})</label>
                  <div className="space-y-2">
                    {editItems.map((it: any, idx: number) => {
                      const itemAddons = it.addons || [];
                      const itemGroups = groupsForProduct(it.productId);
                      // só adicionais disponíveis no cardápio podem ser acrescentados;
                      // os já lançados no pedido continuam editáveis/removíveis
                      const activeGroups = itemGroups
                        .map((g: any) => ({ ...g, addons: (g.addons || []).filter((a: any) => a.active !== false) }))
                        .filter((g: any) => g.addons.length > 0);
                      const itemTotal = it.qty * (Number(it.unitPrice || 0) + itemAddons.reduce((s: number, a: any) => s + Number(a.price || 0) * Math.max(1, Number(a.qty || 1)), 0));
                      return (
                        <ItemCard key={it.id || `new-${idx}`} qty={it.qty} name={it.name} unitPrice={it.unitPrice} addons={[]} total={itemTotal}>
                          <div className="flex items-center gap-1 rounded-xl shrink-0" style={{ background: 'rgba(255,255,255,0.06)', padding: 2 }}>
                            <button onClick={() => setItem(idx, { qty: Math.max(1, it.qty - 1) })} className="w-8 h-8 rounded-lg flex items-center justify-center font-black text-sm transition-all hover:brightness-125" style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}>−</button>
                            <span className="w-8 text-center text-sm font-black text-white">{it.qty}</span>
                            <button onClick={() => setItem(idx, { qty: it.qty + 1 })} className="w-8 h-8 rounded-lg flex items-center justify-center font-black text-sm transition-all hover:brightness-125" style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80' }}>+</button>
                          </div>
                          <span className="text-xs text-gray-400">{BRL(it.unitPrice)} un.</span>
                          <button onClick={() => setEditItems((arr: any[]) => arr.filter((_, i) => i !== idx))} title="Remover item" className="ml-auto w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}>
                            <Trash2 size={13} />
                          </button>
                          <div className="w-full rounded-lg p-2 space-y-1.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[9px] uppercase tracking-widest font-bold" style={{ color: '#8a7a6a' }}>Adicionais do item</span>
                              {activeGroups.length > 0 && (
                                <select
                                  value=""
                                  title="Adicionar adicional do cardápio a este item"
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (!val) return;
                                    const [gid, aid] = val.split('|');
                                    const g = activeGroups.find((x: any) => x.id === gid);
                                    const a = g?.addons.find((x: any) => x.id === aid);
                                    if (a) addAddonToItem(idx, a, g);
                                  }}
                                  className="px-2 py-1 rounded-lg text-[10px] font-bold outline-none max-w-[200px]"
                                  style={inputStyle}
                                >
                                  <option value="">+ Adicionar adicional…</option>
                                  {activeGroups.map((g: any) => (
                                    <optgroup key={g.id} label={`${g.name} (máx ${addonMax(g)})`}>
                                      {g.addons.map((a: any) => (
                                        <option key={a.id} value={`${g.id}|${a.id}`}>
                                          {a.name}{Number(a.price) > 0 ? ` + ${BRL(Number(a.price))}` : ' (grátis)'}
                                        </option>
                                      ))}
                                    </optgroup>
                                  ))}
                                </select>
                              )}
                            </div>
                            {itemAddons.length === 0 ? (
                              <p className="text-[10px]" style={{ color: '#6b7280' }}>
                                {activeGroups.length > 0 ? 'Nenhum adicional neste item.' : 'Produto sem adicionais disponíveis.'}
                              </p>
                            ) : (
                              <div className="space-y-1">
                                {itemAddons.map((a: any, ai: number) => {
                                  const aqty = Math.max(1, Number(a.qty || 1));
                                  const aprice = Number(a.price || 0);
                                  return (
                                    <div key={`${a.name}-${ai}`} className="flex items-center gap-1.5 text-[11px]">
                                      <div className="flex items-center gap-0.5 rounded-lg shrink-0" style={{ background: 'rgba(255,255,255,0.06)', padding: 1 }}>
                                        <button type="button" onClick={() => decAddonFromItem(idx, a.name)} title="Tirar uma unidade"
                                          className="w-5 h-5 rounded flex items-center justify-center font-black text-[11px] leading-none" style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}>−</button>
                                        <span className="w-5 text-center font-black text-white tabular-nums">{aqty}</span>
                                        <button type="button" onClick={() => addAddonToItem(idx, a)} title="Adicionar mais uma unidade"
                                          className="w-5 h-5 rounded flex items-center justify-center font-black text-[11px] leading-none" style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80' }}>+</button>
                                      </div>
                                      <span className="flex-1 min-w-0 truncate text-gray-200">{a.name}</span>
                                      <span className="font-bold tabular-nums shrink-0" style={{ color: aprice ? '#d4a574' : '#6b7280' }}>{aprice ? BRL(aprice * aqty) : 'grátis'}</span>
                                      <button type="button" onClick={() => setItem(idx, { addons: itemAddons.filter((_: any, k: number) => k !== ai) })} title="Remover adicional"
                                        className="w-5 h-5 rounded flex items-center justify-center shrink-0" style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}>
                                        <X size={10} />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          <input
                            value={it.note} onChange={(e) => setItem(idx, { note: e.target.value })} placeholder="obs deste item (ex.: sem cebola)"
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs outline-none" style={{ ...inputStyle, color: '#f0e8e0' }}
                          />
                        </ItemCard>
                      );
                    })}
                  </div>

                  {/* adicionar item */}
                  <div className="flex gap-1.5 mt-2">
                    <select value={addProductId} onChange={(e) => setAddProductId(e.target.value)} className="flex-1 min-w-0 px-3 py-2 rounded-xl text-[12px] outline-none" style={inputStyle}>
                      <option value="">+ Adicionar item do cardápio…</option>
                      {(produtosDisponiveis).map((p: any) => (
                        <option key={p.id} value={p.id}>{p.name} — {BRL(Number(p.promoPrice || p.price))}</option>
                      ))}
                    </select>
                    <input type="number" min={1} value={addQty} onChange={(e) => setAddQty(Math.max(1, Number(e.target.value || 1)))} className="w-14 px-2 py-2 rounded-xl text-[12px] text-center outline-none" style={inputStyle} />
                    <button
                      onClick={() => {
                        const p = (products as any[]).find((x: any) => x.id === addProductId);
                        if (!p) { showToast('Produto não encontrado — selecione de novo', 'error'); return; }
                        const qty = Math.max(1, Number(addQty) || 1);
                        const existing = editItems.findIndex((it: any) => it.productId && it.productId === p.id);
                        if (existing >= 0) {
                          // mesmo produto ja no pedido: soma a quantidade em vez de duplicar a linha
                          setEditItems((arr: any[]) => arr.map((it, i) => (i === existing ? { ...it, qty: it.qty + qty } : it)));
                          showToast(`${p.name}: quantidade somada (+${qty})`, 'success');
                        } else {
                          setEditItems((arr: any[]) => [...arr, { id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, productId: p.id, name: p.name, qty, unitPrice: Number(p.promoPrice || p.price), addons: [], note: '' }]);
                          showToast(`${p.name} adicionado`, 'success');
                        }
                        setAddProductId(''); setAddQty(1);
                      }}
                      disabled={!addProductId}
                      className="px-3 rounded-xl text-[12px] font-bold text-white disabled:opacity-40 transition-all hover:brightness-110"
                      style={{ background: '#22c55e' }}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>

                {/* Cliente e entrega */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="col-span-2">
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Nome do cliente</label>
                    <input value={editForm.customerName} onChange={(e) => setEditForm((f: any) => ({ ...f, customerName: e.target.value }))} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle} />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Telefone</label>
                    <input value={editForm.customerPhone} onChange={(e) => setEditForm((f: any) => ({ ...f, customerPhone: maskPhone(e.target.value) }))} inputMode="tel" maxLength={20} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle} />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Tipo</label>
                    <select value={editForm.type} onChange={(e) => setEditForm((f: any) => ({ ...f, type: e.target.value }))} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle}>
                      <option value="entrega">Entrega</option>
                      <option value="retirada">Retirada</option>
                      <option value="local">Consumo local</option>
                      <option value="mesa">Mesa</option>
                      <option value="balcao">Balcão</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>CPF / CNPJ (para emitir a nota fiscal)</label>
                    <input value={editForm.customerCpf || ''} onChange={(e) => setEditForm((f: any) => ({ ...f, customerCpf: maskCpf(e.target.value) }))} placeholder="000.000.000-00 ou 00.000.000/0000-00" inputMode="numeric" maxLength={18} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle} />
                    <p className="text-[9px] mt-1" style={{ color: '#6b5f55' }}>Vale para a nota do pedido (depois de emitida, só cancelando e emitindo de novo).</p>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Endereço / Mesa</label>
                    <input value={editForm.addressText} onChange={(e) => setEditForm((f: any) => ({ ...f, addressText: e.target.value }))} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle} />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Taxa de entrega</label>
                    <input type="number" min={0} step="0.5" value={editForm.deliveryFee} onChange={(e) => setEditForm((f: any) => ({ ...f, deliveryFee: e.target.value }))} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle} />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Desconto</label>
                    <input type="number" min={0} step="0.5" value={editForm.discount} onChange={(e) => setEditForm((f: any) => ({ ...f, discount: e.target.value }))} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle} />
                  </div>
                  <div className="col-span-2">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[10px] uppercase tracking-widest font-bold" style={{ color: '#8a7a6a' }}>Pagamento</label>
                      <button
                        type="button"
                        onClick={() => {
                          if (editSplit) {
                            setEditSplit(false);
                            setEditForm((f: any) => ({ ...f, payment: editPayments[0]?.method || 'pix' }));
                          } else {
                            setEditSplit(true);
                            setEditCardFeeOn(false);
                            // dividir um pedido "em aberto" já começa com uma forma real
                            const primeira = editForm.payment && editForm.payment !== 'em_aberto' ? editForm.payment : 'pix';
                            setEditPayments([{ method: primeira, amount: baseTotal }]);
                          }
                        }}
                        className="text-[11px] font-bold px-2.5 py-1 rounded-lg transition-all hover:scale-105"
                        style={{ background: 'rgba(255,255,255,0.05)', color: editSplit ? '#fb7185' : '#6b7280' }}
                      >
                        {editSplit ? '✕ Cancelar divisão' : '÷ Dividir conta'}
                      </button>
                    </div>

                    {!editSplit ? (
                      <div className="space-y-2">
                        <select
                          value={editForm.payment}
                          onChange={(e) => {
                            const m = e.target.value;
                            setEditForm((f: any) => ({ ...f, payment: m }));
                            // o percentual editado na mão vale só para a forma escolhida
                            setEditCardFeePct(null);
                            if (m !== 'credito' && m !== 'debito') setEditCardFeeOn(false);
                          }}
                          className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle}
                        >
                          {EDIT_PAY_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                        </select>
                        {cardFeePctBase > 0 && (
                          <div
                            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all duration-200"
                            style={editCardFeeOn
                              ? { background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', color: '#f59e0b' }
                              : { background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', color: '#9ca3af' }}
                          >
                            <button type="button" onClick={() => setEditCardFeeOn(!editCardFeeOn)} className="flex items-center gap-2 flex-1 text-left">
                              <span className="w-4 h-4 rounded flex items-center justify-center shrink-0" style={{ border: `1px solid ${editCardFeeOn ? '#f59e0b' : '#6b7280'}`, background: editCardFeeOn ? '#f59e0b' : 'transparent', color: '#1a1520' }}>
                                {editCardFeeOn && <span className="text-[10px] font-black leading-none">✓</span>}
                              </span>
                              Cobrar taxa do cartão
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <input
                                key={`pct-${editForm.payment}-${editCardFeePct ?? 'auto'}`}
                                type="text" inputMode="decimal"
                                defaultValue={String(cardFeePct).replace('.', ',')}
                                title="Percentual da taxa do cartão — pode ajustar na mão"
                                onClick={(e) => e.stopPropagation()}
                                onBlur={(e) => {
                                  const v = Math.min(100, Math.max(0, Number(String(e.target.value).replace(',', '.')) || 0));
                                  setEditCardFeePct(v === cardFeePctBase ? null : v);
                                  if (v > 0) setEditCardFeeOn(true);
                                  e.target.value = String(v).replace('.', ',');
                                }}
                                className="w-14 px-2 py-1 rounded-lg text-right text-xs font-bold outline-none" style={inputStyle} />
                              <span>%</span>
                              <span className="tabular-nums">+{BRL(Math.round(baseTotal * cardFeePct) / 100)}</span>
                              {editCardFeePct !== null && (
                                <button type="button" onClick={() => setEditCardFeePct(null)} title="Voltar ao percentual padrão" className="text-gray-500 hover:text-white transition-colors">↺</button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {editPayments.map((pmt, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <select
                              value={pmt.method}
                              onChange={(e) => setEditPayments((arr) => arr.map((x, i) => (i === idx ? { ...x, method: e.target.value } : x)))}
                              className="w-28 px-2 py-2.5 rounded-xl text-xs font-bold outline-none" style={inputStyle}
                            >
                              {EDIT_PAY_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                            </select>
                            <div className="relative flex-1">
                              <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-500">R$</span>
                              <input
                                type="number" min={0} step="0.01" value={pmt.amount || ''}
                                onChange={(e) => setEditPayments((arr) => arr.map((x, i) => (i === idx ? { ...x, amount: Number(e.target.value) } : x)))}
                                placeholder="0,00" className="w-full pl-7 pr-2 py-2.5 rounded-xl text-xs font-bold outline-none" style={inputStyle}
                              />
                            </div>
                            {editPayments.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setEditPayments((arr) => arr.filter((_, i) => i !== idx))}
                                title="Remover forma"
                                className="w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:scale-110"
                                style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        ))}

                        {editPayments.some((p) => p.method === 'em_aberto') && (
                          <p className="text-[10px] font-bold leading-snug" style={{ color: '#fb7185' }}>
                            {editPayments.length > 1
                              ? 'Em aberto só vale para o pedido inteiro — escolha PIX, dinheiro, débito ou crédito para cada parte.'
                              : 'Com Em aberto o pedido continua a receber. Para receber agora, escolha PIX, dinheiro, débito ou crédito.'}
                          </p>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const falta = Math.round((total - editPayments.reduce((s, p) => s + Number(p.amount || 0), 0)) * 100) / 100;
                              const proximo = PAY_METHODS[editPayments.length % PAY_METHODS.length].id;
                              setEditPayments((arr) => [...arr, { method: proximo, amount: Math.max(0, falta) }]);
                            }}
                            className="text-[11px] font-bold px-2.5 py-1 rounded-lg transition-all hover:scale-105"
                            style={{ background: 'rgba(244,63,94,0.12)', color: '#fb7185' }}
                          >
                            + Adicionar forma
                          </button>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-bold" style={{ color: somaDivididaOk ? '#4ade80' : '#fb7185' }}>
                              {BRL(somaDividida)} / {BRL(total)}
                            </span>
                            {!somaDivididaOk && (
                              <button
                                type="button"
                                onClick={() => {
                                  const falta = Math.round((total - somaDividida) * 100) / 100;
                                  setEditPayments((arr) => arr.map((x, i) => (i === arr.length - 1 ? { ...x, amount: Math.max(0, Math.round((Number(x.amount || 0) + falta) * 100) / 100) } : x)));
                                }}
                                title="Colocar a diferença na última forma"
                                className="text-[10px] font-bold px-2 py-1 rounded-lg transition-all hover:scale-105"
                                style={{ background: 'rgba(59,130,246,0.15)', color: '#60a5fa' }}
                              >
                                ajustar
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {cashEditBrl > 0 && (
                      <div className="mt-2 rounded-xl p-2.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] uppercase tracking-widest font-bold" style={{ color: '#8a7a6a' }}>Moeda do dinheiro</span>
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => setEditMoeda('BRL')} aria-pressed={editMoeda === 'BRL'}
                              title="Receber em reais"
                              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[10px] font-bold whitespace-nowrap transition-all"
                              style={editMoeda === 'BRL'
                                ? { background: '#ffffff', color: '#0a0a0a' }
                                : { background: 'rgba(255,255,255,0.04)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                              <BandeiraBrasil /> Real (R$)
                            </button>
                            <button type="button" onClick={() => setEditMoeda('UYU')} aria-pressed={editMoeda === 'UYU'}
                              title={`Receber em pesos (1 R$ = ${uyuPorReal} $U)`}
                              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[10px] font-bold whitespace-nowrap transition-all"
                              style={editMoeda === 'UYU'
                                ? { background: '#ffffff', color: '#0a0a0a' }
                                : { background: 'rgba(255,255,255,0.04)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                              <BandeiraUruguai /> Pesos ($U)
                            </button>
                          </div>
                        </div>
                        {editMoeda === 'UYU' && (
                          <p className="text-[10px] mt-1.5" style={{ color: '#7dd3fc' }}>
                            Receber {formatarPesoUruguaio(cashEditBrl * uyuPorReal)} · câmbio 1 R$ = {uyuPorReal} $U
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}><Banknote size={10} className="inline-block align-[-1px]" /> Troco para</label>
                    <input type="number" min={0} step="0.5" value={editForm.changeFor} onChange={(e) => setEditForm((f: any) => ({ ...f, changeFor: e.target.value }))} placeholder="0,00" className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none" style={inputStyle} />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Observação do pedido</label>
                    <textarea rows={2} value={editForm.note} onChange={(e) => setEditForm((f: any) => ({ ...f, note: e.target.value }))} className="w-full px-3 py-2.5 rounded-xl text-[13px] outline-none resize-none" style={inputStyle} />
                  </div>
                </div>

                {/* Totais */}
                <div className="p-3 rounded-xl space-y-1" style={{ background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div className="flex justify-between text-[11px] text-gray-400"><span>Subtotal</span><span>{BRL(subtotal)}</span></div>
                  <div className="flex justify-between text-[11px] text-gray-400"><span>Taxa</span><span>{BRL(fee)}</span></div>
                  <div className="flex justify-between text-[11px] text-gray-400"><span>Desconto</span><span>− {BRL(discount)}</span></div>
                  {cardFee > 0 && (
                    <div className="flex justify-between text-[11px] font-bold" style={{ color: '#f59e0b' }}><span>Taxa cartão ({String(cardFeePct).replace('.', ',')}%)</span><span>+ {BRL(cardFee)}</span></div>
                  )}
                  <div className="flex justify-between text-[15px] font-black text-white pt-1" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}><span>Total</span><span style={{ color: '#4ade80' }}>{BRL(total)}</span></div>
                </div>
              </div>

              <div className="sticky bottom-0 flex gap-2 px-5 py-4" style={{ background: '#1a1520', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                <button onClick={() => setEditOrder(null)} className="flex-1 rounded-xl py-3 text-[12px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Cancelar</button>
                <button
                  disabled={nfeLocked || editItems.length === 0}
                  onClick={saveEdit}
                  className="flex-1 rounded-xl py-3 text-[12px] font-bold text-white disabled:opacity-40 transition-all hover:brightness-110 active:scale-95"
                  style={{ background: '#3b82f6' }}
                >
                  <span className="inline-flex items-center justify-center gap-1.5"><Save size={13} /> Salvar alterações</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal entregador */}
      {dispatchOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }} onClick={() => setDispatchOrder(null)}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="font-black text-base flex items-center gap-2" style={{ color: '#f0e8e0' }}><Bike size={15} /> Despachar #{dispatchOrder.number}</h3>
                <p className="text-[11px] mt-0.5" style={{ color: '#8a7a6a' }}>{dispatchOrder.customerName}</p>
              </div>
              <button onClick={() => setDispatchOrder(null)} className="w-8 h-8 rounded-full flex items-center justify-center transition-all hover:scale-110" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>
                <X size={14} />
              </button>
            </div>
            <div className="space-y-2 mb-5">
              {(drivers as any[]).filter((d: any) => d.status !== 'offline').map((d: any) => (
                <button key={d.id} onClick={() => setSelectedDriver(d.id)} className="w-full flex items-center gap-3 p-3 rounded-xl border-2 transition-all text-left" style={selectedDriver === d.id ? { borderColor: '#22c55e', background: 'rgba(74,222,128,0.1)' } : { borderColor: 'rgba(255,255,255,0.12)', background: 'transparent' }}>
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold" style={{ background: 'rgba(255,255,255,0.08)', color: '#f0e8e0' }}>{d.name.charAt(0)}</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[12px] font-bold text-white">{d.name}</p>
                    {d.phone && <p className="text-[10px] text-gray-400">{d.phone}</p>}
                    {d.status === 'em_entrega' && <p className="text-[10px] font-bold" style={{ color: '#fbbf24' }}>em entrega</p>}
                  </div>
                  {selectedDriver === d.id && (
                    <div className="w-5 h-5 rounded-full flex items-center justify-center" style={{ background: '#22c55e' }}>
                      <svg className="w-3 h-3" fill="none" stroke="#000" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7"/></svg>
                    </div>
                  )}
                </button>
              ))}
              {(drivers as any[]).filter((d: any) => d.status !== 'offline').length === 0 && (
                <p className="text-center text-[11px] py-4 text-gray-500">Nenhum entregador cadastrado</p>
              )}
            </div>
            {(drivers as any[]).find((d: any) => d.id === selectedDriver)?.name?.match(/ponto/i) && (
              <div className="mb-5">
                <label className="block text-[10px] uppercase tracking-widest font-bold mb-1.5" style={{ color: '#8a7a6a' }}>Nome do motoboy (anotação)</label>
                <input value={driverNote} onChange={(e) => setDriverNote(e.target.value)} placeholder="Ex.: Joãozinho — quem tá levando hoje"
                  className="w-full px-3 py-3 rounded-xl text-sm outline-none transition-all duration-200 hover:border-white/20 focus:border-amber-400/50" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: '#f0e8e0' }} />
              </div>
            )}
            <button disabled={!selectedDriver} onClick={() => enviarPontoEntregador(dispatchOrder, selectedDriver)}
              className="w-full mb-2 rounded-xl py-2.5 text-[11px] font-bold disabled:opacity-40 transition-all hover:brightness-110 active:scale-[0.99]"
              style={{ background: 'rgba(34,197,94,0.14)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.35)' }}>
              <span className="inline-flex items-center gap-1.5"><Send size={12} /> Enviar ponto no WhatsApp</span>
            </button>
            <div className="flex gap-2">
              <button onClick={() => setDispatchOrder(null)} className="flex-1 rounded-xl py-2.5 text-[11px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Cancelar</button>
              <button disabled={!selectedDriver} onClick={() => { setConfirmPopup(dispatchOrder); }} className="flex-1 rounded-xl py-2.5 text-[11px] font-bold text-white disabled:opacity-40 transition-all hover:brightness-110 active:scale-95" style={{ background: '#22c55e' }}>Confirmar envio</button>
            </div>
          </div>
        </div>
      )}

      {/* Popup confirmação com lembretes */}
      {confirmPopup && (() => {
        const pay = confirmPopup.payment || '';
        const hasDinheiro = pay.includes('dinheiro');
        const hasCartao = pay.includes('debito') || pay.includes('credito');
        const hasBebida = confirmPopup.items?.some((it: any) => {
          const n = (it.name || '').toLowerCase();
          return n.includes('refri') || n.includes('cerv') || n.includes('suco') || n.includes('água') || n.includes('agua') || n.includes('饮') || n.includes('lata') || n.includes('garrafa') || n.includes('bebida') || n.includes('long neck') || n.includes('chopp') || n.includes('drink');
        });
        const trocoVal = (() => {
          if (!confirmPopup.changeFor || confirmPopup.changeFor <= 0) return 0;
          if (pay.includes(',')) {
            const cashAmount = pay.split(',').filter((p: string) => p.startsWith('dinheiro:')).reduce((s: number, p: string) => s + Number(p.split(':')[1] || 0), 0);
            return Math.max(0, confirmPopup.changeFor - cashAmount);
          }
          return pay === 'dinheiro' ? Math.max(0, confirmPopup.changeFor - confirmPopup.total) : 0;
        })();
        const reminders: { icon: React.ReactNode; text: string; color: string }[] = [];
        if (trocoVal > 0) reminders.push({ icon: <Banknote size={15} />, text: `Levar troco ${BRL(confirmPopup.changeFor)} (${BRL(trocoVal)})`, color: '#f59e0b' });
        if (hasCartao) reminders.push({ icon: <CreditCard size={15} />, text: 'Levar maquininha', color: '#3b82f6' });
        if (hasBebida) reminders.push({ icon: <Beer size={15} />, text: 'Levar bebidas', color: '#22c55e' });

        const driverName = (drivers as any[]).find((d: any) => d.id === selectedDriver)?.name || '';

        return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={() => setConfirmPopup(null)}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 25px 60px rgba(0,0,0,0.6)' }} onClick={(e) => e.stopPropagation()}>
            <div className="text-center mb-5">
              <div className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: 'rgba(74,222,128,0.15)' }}>
                <Bike size={24} className="text-green-400" />
              </div>
              <h3 className="font-black text-lg text-white">Confirmar despacho</h3>
              <p className="text-[12px] mt-1" style={{ color: '#8a7a6a' }}>Pedido #{confirmPopup.number} → {driverName}{driverNote.trim() ? ` (${driverNote.trim()})` : ''}</p>
            </div>

            {reminders.length > 0 && (
              <div className="space-y-2 mb-5">
                <p className="text-[10px] uppercase tracking-widest font-bold" style={{ color: '#8a7a6a' }}>Lembrete para o motoboy</p>
                {reminders.map((r, i) => (
                  <div key={i} className="flex items-center gap-3 px-4 py-3 rounded-xl" style={{ background: `${r.color}12`, border: `1px solid ${r.color}30` }}>
                    <span className="flex items-center">{r.icon}</span>
                    <span className="text-[12px] font-bold" style={{ color: r.color }}>{r.text}</span>
                  </div>
                ))}
              </div>
            )}

            {reminders.length === 0 && (
              <div className="mb-5 px-4 py-3 rounded-xl text-center" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <p className="text-[11px]" style={{ color: '#8a7a6a' }}>Nenhum lembrete especial</p>
              </div>
            )}

            <div className="flex gap-2">
              <button onClick={() => setConfirmPopup(null)} className="flex-1 rounded-xl py-3 text-[12px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Voltar</button>
              <button onClick={() => { dispatchWithDriver(confirmPopup.id, selectedDriver, driverNote); setConfirmPopup(null); }} className="flex-1 rounded-xl py-3 text-[12px] font-bold text-white transition-all hover:brightness-110 active:scale-95" style={{ background: '#22c55e' }}><span className="inline-flex items-center gap-1.5"><Check size={13} /> Confirmar</span></button>
            </div>
          </div>
        </div>
        );
      })()}

      {nfeDialog && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={() => setNfeDialog(null)}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 25px 60px rgba(0,0,0,0.6)' }} onClick={(e) => e.stopPropagation()}>
            <div className="text-center mb-4">
              <div className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: nfeDialog.mode === 'emit' ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)' }}>
                {nfeDialog.mode === 'emit' ? <ReceiptText size={24} className="text-green-400" /> : <XCircle size={24} className="text-red-400" />}
              </div>
              <h3 className="font-black text-lg text-white">{nfeDialog.mode === 'emit' ? 'Emitir nota fiscal' : 'Cancelar nota fiscal'}</h3>
              <p className="text-[12px] mt-1" style={{ color: '#8a7a6a' }}>Pedido #{nfeDialog.order.number} · {BRL(nfeDialog.order.total)}</p>
            </div>

            {nfeDialog.mode === 'cancel' && (
              <div className="mb-4">
                <label className="label">Motivo do cancelamento (mínimo 15 caracteres)</label>
                <textarea className="input w-full text-xs" rows={3} value={nfeMotivo} onChange={(e) => setNfeMotivo(e.target.value)} />
                {nfeMotivo.trim().length < 15 && (
                  <p className="text-[10px] mt-1" style={{ color: '#f59e0b' }}>Faltam {15 - nfeMotivo.trim().length} caracteres</p>
                )}
              </div>
            )}

            {nfeDialog.mode === 'emit' && (
              <p className="text-[11px] text-center mb-4 px-2" style={{ color: '#8a7a6a' }}>A nota é enviada para a SEFAZ e só pode ser cancelada em até 30 minutos.</p>
            )}

            <div className="flex gap-2">
              <button onClick={() => setNfeDialog(null)} className="flex-1 rounded-xl py-3 text-[12px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Voltar</button>
              <button
                onClick={() => { const dlg = nfeDialog; setNfeDialog(null); if (dlg.mode === 'emit') emitNfe(dlg.order); else cancelNfe(dlg.order, nfeMotivo.trim()); }}
                disabled={nfeDialog.mode === 'cancel' && nfeMotivo.trim().length < 15}
                className="flex-1 rounded-xl py-3 text-[12px] font-bold text-white transition-all hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ background: nfeDialog.mode === 'emit' ? '#22c55e' : '#ef4444' }}>
                {nfeDialog.mode === 'emit' ? 'Emitir nota' : 'Cancelar nota'}
              </button>
            </div>
          </div>
        </div>
      )}

      {trocoPixDialog && (
        <div className="fixed inset-0 z-[66] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={() => setTrocoPixDialog(null)}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 25px 60px rgba(0,0,0,0.6)' }} onClick={(e) => e.stopPropagation()}>
            <div className="text-center mb-4">
              <div className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: 'rgba(245,158,11,0.15)' }}>
                <HandCoins size={24} className="text-amber-400" />
              </div>
              <h3 className="font-black text-lg text-white">Troco em PIX</h3>
              <p className="text-[12px] mt-1" style={{ color: '#8a7a6a' }}>Pedido #{trocoPixDialog.order.number} · {BRL(trocoPixDialog.order.total)}</p>
            </div>
            <label className="label">Valor do troco devolvido</label>
            <div className="relative mb-2">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold" style={{ color: '#8a7a6a' }}>R$</span>
              <input
                type="number" step="0.01" min="0" inputMode="decimal" autoFocus
                value={trocoPixDialog.amount}
                onChange={(e) => setTrocoPixDialog({ ...trocoPixDialog, amount: e.target.value })}
                placeholder="0,00"
                className="w-full pl-11 pr-4 py-3.5 rounded-xl text-lg font-black outline-none"
                style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: '#f0e8e0' }}
              />
            </div>
            <p className="text-[11px] mb-4 px-1" style={{ color: '#8a7a6a' }}>
              Sai do PIX e o dinheiro fica na gaveta. O total do pedido não muda.
            </p>
            <div className="flex gap-2">
              <button onClick={() => setTrocoPixDialog(null)} className="flex-1 rounded-xl py-3 text-[12px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Voltar</button>
              <button
                onClick={() => {
                  const dlg = trocoPixDialog;
                  const amount = Math.round((Number(String(dlg.amount).replace(',', '.')) || 0) * 100) / 100;
                  if (!(amount > 0)) { showToast('Informe o valor do troco', 'error'); return; }
                  setTrocoPixDialog(null);
                  void gravarTrocoPix(dlg.order, amount);
                }}
                disabled={!(Number(String(trocoPixDialog.amount).replace(',', '.')) > 0)}
                className="flex-1 rounded-xl py-3 text-[12px] font-bold text-white transition-all hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ background: '#f59e0b' }}>
                Marcar como PIX
              </button>
            </div>
          </div>
        </div>
      )}

      {viewOrder && <OrderDetailModal order={viewOrder} onClose={() => setViewOrder(null)} onReprint={(o) => { void reprintOrder(o); }} />}
      {pixCharge && <PixChargeModal charge={pixCharge} onConfirmed={pixConfirmed} onClose={() => setPixCharge(null)} />}
      {markPaidOrder && <MarkPaidModal order={markPaidOrder} onDone={paidDone} onClose={() => setMarkPaidOrder(null)} />}
      {undoPaidOrder && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={() => setUndoPaidOrder(null)}>
          <div className="w-full max-w-sm rounded-2xl p-5" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <Undo2 size={16} color="#fbbf24" />
              <h3 className="font-black text-base text-white">Desfazer pagamento</h3>
            </div>
            <p className="text-[12px] mt-2" style={{ color: '#b8b0c0' }}>
              O pedido <b className="text-white">#{undoPaidOrder.number}</b> volta a ficar em aberto (sem o selo PAGO), o QR do PIX pode ser gerado de novo e a venda sai do caixa aberto.
            </p>
            <div className="flex gap-2 mt-4">
              <button onClick={() => setUndoPaidOrder(null)} className="flex-1 py-2.5 rounded-xl text-xs font-bold" style={{ background: 'rgba(255,255,255,0.08)', color: '#e5e7eb' }}>Voltar</button>
              <button onClick={() => { void undoPaid(undoPaidOrder); }} className="flex-1 py-2.5 rounded-xl text-xs font-black text-white" style={{ background: '#b45309' }}>Desfazer pagamento</button>
            </div>
          </div>
        </div>
      )}

      {ctxMenu && (() => {
        const o = ctxMenu.o;
        const canPix = !o.paidAt && Number(o.total) > 0 && (!String(o.payment || '').includes(',') || hasPixPart(o.payment));
        return (
          <>
            <div className="fixed inset-0 z-[70]" onClick={() => setCtxMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null); }} />
            <div className="fixed z-[71] rounded-xl overflow-hidden py-1" style={{ left: ctxMenu.x, top: ctxMenu.y, width: 216, background: '#241016', border: '1px solid rgba(255,255,255,0.14)', boxShadow: '0 20px 50px rgba(0,0,0,0.6)' }}>
              <p className="px-3 py-1.5 text-[10px] font-bold text-gray-500">Pedido #{o.number}</p>
              {!o.paidAt && o.status !== 'concluido' && o.status !== 'cancelado' && (
                <button onClick={() => { setMarkPaidOrder(o); setCtxMenu(null); }}
                  className="w-full text-left px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-2">
                  <CheckCircle2 size={12} color="#4ade80" /> Marcar como pago
                </button>
              )}
              {o.paidAt && (
                <button onClick={() => { setUndoPaidOrder(o); setCtxMenu(null); }}
                  className="w-full text-left px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-2">
                  <Undo2 size={12} color="#fbbf24" /> Desfazer pagamento
                </button>
              )}
              {canPix && (
                <button onClick={() => { setCtxMenu(null); openPix(o); }}
                  className="w-full text-left px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-2">
                  <QrCode size={12} color="#4ade80" /> Gerar QR PIX (sem taxa)
                </button>
              )}
              {o.type === 'entrega' && o.driverId && (
                <button onClick={() => { setCtxMenu(null); enviarPontoEntregador(o); }}
                  className="w-full text-left px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-2">
                  <Send size={12} color="#4ade80" /> Enviar ponto ao entregador
                </button>
              )}
              <button onClick={() => { setCtxMenu(null); print(o); }}
                className="w-full text-left px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-2">
                <Printer size={12} color="#c0b8c8" /> Imprimir
              </button>
              {o.status !== 'cancelado' && (
                <button onClick={() => { setCtxMenu(null); openEdit(o); }}
                  className="w-full text-left px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-2">
                  <Pencil size={12} color="#60a5fa" /> Editar pedido
                </button>
              )}
              {o.status !== 'cancelado' && (
                <button onClick={() => { setCtxMenu(null); trocoPixDoPedido(o, trocoDoPedido(o)); }}
                  className="w-full text-left px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-2">
                  <HandCoins size={12} color="#fbbf24" /> {Number(o.trocoPix) > 0 ? `Desfazer troco em PIX (${BRL(Number(o.trocoPix))})` : 'Troco em PIX'}
                </button>
              )}
            </div>
          </>
        );
      })()}
    </div>
  );
}
