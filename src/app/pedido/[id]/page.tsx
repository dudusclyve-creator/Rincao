'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { BRL, waNumber } from '@/lib/utils';
import {
  ArrowLeft, Check, Clock, CreditCard, MapPin, MessageCircle, RefreshCw,
  SearchX, Copy, Bike, Store,
} from 'lucide-react';

type TrackData = {
  order: {
    id: string;
    number: number;
    status: string;
    type: string;
    createdAt: string;
    updatedAt: string;
    customerName: string;
    addressText: string;
    payment: string;
    changeFor?: number | null;
    total: number;
    deliveryFee: number;
    driverName?: string;
    note?: string;
    items: { name: string; qty: number; unitPrice: number; addonsJson: string; note?: string }[];
  };
  restaurant: { name: string; logoUrl: string; whatsapp: string; phone: string; address: string; prepTimeMin: number };
  etaAt: string | null;
  etaMinutes: number | null;
};

const C = {
  bg: '#160d06',
  card: '#241509',
  cardSoft: '#2e1c0d',
  gold: '#d4a574',
  goldStrong: '#e8b96f',
  text: '#f0e6d8',
  muted: 'rgba(240,230,216,0.52)',
  faint: 'rgba(240,230,216,0.34)',
  green: '#22c55e',
  red: '#ef4444',
};

const PAYMENT_LABELS: Record<string, string> = { pix: 'PIX', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito' };
const TYPE_LABELS: Record<string, string> = {
  entrega: 'Entrega', retirada: 'Retirada', local: 'Consumo no local', mesa: 'Mesa', balcao: 'Balcão',
};

function paymentLabel(payment: string, total: number): string {
  const raw = String(payment || '').trim();
  if (!raw) return 'A definir';
  if (!raw.includes(',') && !raw.includes(':')) return PAYMENT_LABELS[raw] || raw;
  return raw.split(',').map((part) => {
    const [method, amount] = part.split(':');
    const name = PAYMENT_LABELS[method] || method;
    const value = Number(amount);
    return value > 0 ? `${name} ${BRL(value)}` : name;
  }).join(' + ') || BRL(total);
}

function addonsOf(raw: string): { name: string; price: number; qty?: number }[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function lineTotal(item: TrackData['order']['items'][number]): number {
  const extras = addonsOf(item.addonsJson).reduce((sum, a) => sum + Number(a.price || 0) * Math.max(1, Number(a.qty || 1)), 0);
  return (Number(item.unitPrice || 0) + extras) * Math.max(1, Number(item.qty || 1));
}

const STATUS_HINT: Record<string, string> = {
  novo: 'Recebemos seu pedido. A loja já está conferindo.',
  confirmado: 'Pedido confirmado e já entrou na fila de preparo.',
  preparo: 'Seu pedido está sendo preparado agora.',
  pronto: 'Está pronto! Já já segue para você.',
  entrega: 'Saiu para entrega. Já está a caminho!',
  concluido: 'Pedido concluído. Obrigado pela preferência!',
  cancelado: 'Este pedido foi cancelado. Fale com a loja se precisar.',
};

export default function AcompanharPedido() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id || '');
  const [token, setToken] = useState('');
  const [data, setData] = useState<TrackData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('t') || '';
    setToken(fromUrl);
    if (!fromUrl) {
      setError('Link incompleto. Peça o link de acompanhamento para a loja.');
      setLoading(false);
    }
  }, []);

  const order = data?.order;
  const ended = order?.status === 'concluido' || order?.status === 'cancelado';

  useEffect(() => {
    if (!id) { setError('Pedido não informado.'); setLoading(false); return; }
    if (!token) return; // espera ler o ?t= da URL

    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/track?id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (!alive) return;
        if (!res.ok) {
          setError(json?.error || 'Link inválido ou expirado.');
        } else {
          setData(json);
          setError('');
          setUpdatedAt(new Date());
        }
      } catch {
        if (alive) setError('Sem conexão agora. Vamos tentar de novo em instantes.');
      } finally {
        if (alive) { setLoading(false); setRefreshing(false); }
      }
    };

    load();
    if (order?.status === 'concluido' || order?.status === 'cancelado') return () => { alive = false; };
    const timer = window.setInterval(load, 15_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [id, token, order?.status]);

  const steps = useMemo(() => {
    const entrega = order?.type === 'entrega';
    return [
      'Pedido recebido',
      'Em preparo',
      'Pronto',
      entrega ? 'Saiu para entrega' : 'Para retirada',
      entrega ? 'Entregue' : 'Concluído',
    ];
  }, [order?.type]);

  const stepIndex = useMemo(() => {
    switch (order?.status) {
      case 'novo': return 0;
      // "confirmado" ja entrou na fila, entao aparece como "Em preparo"
      case 'confirmado':
      case 'preparo': return 1;
      case 'pronto': return 2;
      case 'entrega': return 3;
      case 'concluido': return steps.length - 1;
      default: return -1;
    }
  }, [order?.status, steps.length]);

  const progress = stepIndex < 0 ? 0 : (stepIndex / (steps.length - 1)) * 100;
  const cancelled = order?.status === 'cancelado';

  if (loading && !data && !error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4" style={{ background: `radial-gradient(circle at 50% 0%, ${C.cardSoft} 0%, ${C.bg} 60%)`, color: C.text }}>
        <div className="w-10 h-10 rounded-full border-2 animate-spin" style={{ borderColor: 'rgba(255,255,255,0.15)', borderTopColor: C.gold }} />
        <p className="text-xs" style={{ color: C.muted }}>Carregando seu pedido...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4" style={{ background: `radial-gradient(circle at 50% 0%, ${C.cardSoft} 0%, ${C.bg} 60%)`, color: C.text }}>
        <div className="w-full max-w-sm rounded-2xl p-6 text-center" style={{ background: C.card, border: '1px solid rgba(212,165,116,0.18)' }}>
          <div className="flex justify-center mb-2" style={{ color: C.faint }}><SearchX size={34} /></div>
          <h1 className="text-lg font-black">Não encontramos este pedido</h1>
          <p className="text-xs mt-1" style={{ color: C.muted }}>{error || 'Confira se o link está completo.'}</p>
          <a href="/cardapio" className="mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-black" style={{ background: C.gold, color: '#1a1006' }}>
            <ArrowLeft size={14} /> Voltar ao cardápio
          </a>
        </div>
      </div>
    );
  }

  const { restaurant } = data;
  const waText = `Olá! Sobre o pedido #${order!.number}...`;
  const waLink = restaurant.whatsapp ? `https://wa.me/${waNumber(restaurant.whatsapp)}?text=${encodeURIComponent(waText)}` : '';
  const etaTime = data.etaAt ? new Date(data.etaAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
  const isDelivery = order!.type === 'entrega';
  const addressLine = isDelivery
    ? order!.addressText
    : order!.type === 'mesa'
      ? (String(order!.addressText || '').startsWith('Mesa') ? order!.addressText : `Mesa ${order!.addressText}`)
      : 'No balcão da loja';

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {}
  };

  return (
    <div className="min-h-screen pb-10" style={{ background: `radial-gradient(circle at 50% 0%, ${C.cardSoft} 0%, ${C.bg} 58%)`, color: C.text }}>
      <div className="mx-auto w-full max-w-xl px-4 pt-6">
        {/* Marca */}
        <div className="flex items-center justify-between gap-3 mb-5">
          <a href="/cardapio" className="flex items-center gap-3 min-w-0">
            {restaurant.logoUrl
              ? <img src={restaurant.logoUrl} alt={restaurant.name} className="w-11 h-11 rounded-xl object-contain shrink-0" />
              : <div className="w-11 h-11 rounded-xl shrink-0 flex items-center justify-center" style={{ background: C.cardSoft, color: C.gold }}><Store size={20} /></div>}
            <div className="min-w-0">
              <p className="text-sm font-black leading-tight truncate">{restaurant.name}</p>
              <p className="text-[10px]" style={{ color: C.faint }}>Acompanhamento do pedido</p>
            </div>
          </a>
          <a href="/cardapio" className="text-[10px] font-bold rounded-lg px-2.5 py-2 shrink-0" style={{ background: 'rgba(255,255,255,0.05)', color: C.muted, border: '1px solid rgba(212,165,116,0.18)' }}>
            Cardápio
          </a>
        </div>

        {/* Status principal */}
        <div className="rounded-2xl p-5" style={{ background: `linear-gradient(160deg, ${C.cardSoft} 0%, ${C.card} 100%)`, border: `1px solid ${cancelled ? 'rgba(239,68,68,0.35)' : 'rgba(212,165,116,0.22)'}`, boxShadow: '0 24px 60px rgba(0,0,0,0.45)' }}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em]" style={{ color: cancelled ? '#f87171' : C.gold }}>
                {cancelled ? 'Pedido cancelado' : 'Pedido'} #{order!.number}
              </p>
              <h1 className="text-2xl font-black leading-tight mt-1">{cancelled ? 'Cancelado' : (steps[stepIndex] || 'Recebido')}</h1>
              <p className="text-xs mt-1 max-w-xs" style={{ color: C.muted }}>
                {STATUS_HINT[order!.status] || 'Atualizando...'}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[10px] uppercase tracking-wider" style={{ color: C.faint }}>Total</p>
              <p className="text-lg font-black">{BRL(order!.total)}</p>
            </div>
          </div>

          {!ended && (
            <div className="mt-4 flex items-center gap-3 rounded-xl px-3 py-2.5" style={{ background: 'rgba(212,165,116,0.09)', border: '1px solid rgba(212,165,116,0.22)' }}>
              <Clock size={16} className="shrink-0" style={{ color: C.goldStrong }} />
              <div className="min-w-0">
                <p className="text-[11px] font-bold" style={{ color: C.goldStrong }}>
                  {isDelivery ? 'Previsão de entrega' : 'Previsão para ficar pronto'}: {etaTime}
                </p>
                <p className="text-[10px]" style={{ color: C.muted }}>
                  {data.etaMinutes != null && data.etaMinutes > 0 ? `cerca de ${data.etaMinutes} min` : 'estamos finalizando'}
                </p>
              </div>
            </div>
          )}

          {/* Linha do tempo */}
          {!cancelled ? (
            <div className="mt-5">
              <div className="relative">
                <div className="absolute left-[9px] top-1 bottom-1 w-0.5" style={{ background: 'rgba(255,255,255,0.08)' }} />
                <div className="absolute left-[9px] top-1 w-0.5 transition-all duration-700" style={{ height: `calc(${progress}% - 2px)`, background: `linear-gradient(${C.goldStrong}, ${C.green})` }} />
                <div className="space-y-3.5">
                  {steps.map((label, i) => {
                    const done = i < stepIndex;
                    const current = i === stepIndex;
                    return (
                      <div key={label} className="relative flex items-center gap-3 pl-0.5">
                        <span
                          className={`relative z-10 w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${current ? 'animate-pulse' : ''}`}
                          style={{
                            background: done ? C.green : current ? C.goldStrong : C.card,
                            border: `2px solid ${done ? C.green : current ? C.goldStrong : 'rgba(255,255,255,0.16)'}`,
                            color: '#1a1006',
                          }}
                        >
                          {done && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span className={`text-[12px] ${current ? 'font-black text-white' : done ? 'font-semibold' : ''}`} style={current ? undefined : { color: done ? 'rgba(240,230,216,0.82)' : C.faint }}>
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-xl px-3 py-3 text-[11px]" style={{ background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.25)', color: '#fca5a5' }}>
              Se você não pediu o cancelamento, fale com a loja pelo WhatsApp.
            </div>
          )}

          <div className="mt-4 flex items-center justify-between gap-2">
            <p className="text-[9px]" style={{ color: C.faint }}>
              {updatedAt ? `Atualizado às ${updatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'Atualizando...'}
            </p>
            <div className="flex items-center gap-1.5">
              <button
                onClick={copyLink}
                className="inline-flex items-center gap-1.5 text-[10px] font-bold rounded-lg px-2.5 py-1.5"
                style={{ background: 'rgba(255,255,255,0.05)', color: copied ? C.green : C.muted, border: '1px solid rgba(212,165,116,0.18)' }}
              >
                {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? 'Copiado' : 'Copiar link'}
              </button>
              <button
                onClick={() => {
                  setRefreshing(true);
                  fetch(`/api/track?id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`, { cache: 'no-store' })
                    .then((r) => r.json())
                    .then((json) => { if (json?.order) { setData(json); setUpdatedAt(new Date()); setError(''); } })
                    .catch(() => {})
                    .finally(() => setRefreshing(false));
                }}
                className="inline-flex items-center gap-1.5 text-[10px] font-bold rounded-lg px-2.5 py-1.5"
                style={{ background: 'rgba(255,255,255,0.05)', color: C.muted, border: '1px solid rgba(212,165,116,0.18)' }}
              >
                <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} /> Atualizar
              </button>
            </div>
          </div>
        </div>

        {/* Itens */}
        <div className="rounded-2xl mt-3 overflow-hidden" style={{ background: C.card, border: '1px solid rgba(212,165,116,0.16)' }}>
          <div className="px-4 pt-3 pb-2">
            <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: C.faint }}>Seu pedido</p>
          </div>
          <div className="px-4">
            {order!.items.map((item, i) => {
              const addons = addonsOf(item.addonsJson);
              return (
                <div key={i} className="flex items-start justify-between gap-3 py-2" style={{ borderTop: i ? '1px solid rgba(255,255,255,0.05)' : 'none' }}>
                  <div className="min-w-0">
                    <p className="text-[12px] font-bold" style={{ color: C.text }}><span style={{ color: C.gold }}>{item.qty}x</span> {item.name}</p>
                    {addons.map((a, j) => (
                      <p key={j} className="text-[10px]" style={{ color: C.muted }}>+ {a.name}{a.price ? ` (${BRL(a.price)})` : ''}</p>
                    ))}
                    {item.note && <p className="text-[10px] italic" style={{ color: C.faint }}>obs: {item.note}</p>}
                  </div>
                  <p className="text-[11px] font-bold shrink-0" style={{ color: 'rgba(240,230,216,0.78)' }}>{BRL(lineTotal(item))}</p>
                </div>
              );
            })}
          </div>
          <div className="px-4 py-3 mt-1" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            {order!.deliveryFee > 0 && (
              <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: C.muted }}>
                <span>Entrega</span><span>{BRL(order!.deliveryFee)}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold" style={{ color: C.muted }}>Total</span>
              <span className="text-sm font-black">{BRL(order!.total)}</span>
            </div>
          </div>
        </div>

        {/* Entrega / pagamento */}
        <div className="rounded-2xl mt-3 p-4 space-y-2.5" style={{ background: C.card, border: '1px solid rgba(212,165,116,0.16)' }}>
          <div className="flex items-start gap-2.5">
            {isDelivery ? <Bike size={15} className="mt-0.5 shrink-0" style={{ color: C.gold }} /> : <MapPin size={15} className="mt-0.5 shrink-0" style={{ color: C.gold }} />}
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider" style={{ color: C.faint }}>{TYPE_LABELS[order!.type] || order!.type}</p>
              <p className="text-[11px]" style={{ color: 'rgba(240,230,216,0.78)' }}>{addressLine}</p>
              {order!.driverName && <p className="text-[10px] mt-0.5" style={{ color: C.muted }}>Entregador: {order!.driverName}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="inline-flex" style={{ color: C.faint }}><CreditCard size={16} /></span>
            <div>
              <p className="text-[10px] uppercase tracking-wider" style={{ color: C.faint }}>Pagamento</p>
              <p className="text-[11px]" style={{ color: 'rgba(240,230,216,0.78)' }}>{paymentLabel(order!.payment, order!.total)}</p>
              {order!.changeFor ? <p className="text-[10px]" style={{ color: C.muted }}>Troco para {BRL(order!.changeFor)}</p> : null}
            </div>
          </div>
          {order!.note && (
            <div className="rounded-lg px-2.5 py-2 text-[10px]" style={{ background: 'rgba(255,255,255,0.04)', color: C.muted }}>
              Obs: {order!.note}
            </div>
          )}
          {restaurant.address && (
            <p className="text-[10px] pt-1" style={{ color: C.faint }}>{restaurant.address}</p>
          )}
        </div>

        {/* Ações */}
        <div className="mt-4 space-y-2">
          {waLink && (
            <a href={waLink} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 w-full rounded-xl py-3 text-xs font-black transition-all hover:brightness-110 active:scale-[0.99]" style={{ background: '#25D366', color: '#fff' }}>
              <MessageCircle size={15} /> FALAR COM A LOJA
            </a>
          )}
          <a href="/cardapio" className="flex items-center justify-center gap-2 w-full rounded-xl py-3 text-xs font-bold" style={{ background: 'rgba(255,255,255,0.05)', color: 'rgba(240,230,216,0.78)', border: '1px solid rgba(212,165,116,0.18)' }}>
            <ArrowLeft size={14} /> Voltar ao cardápio
          </a>
        </div>

        <p className="text-center text-[9px] mt-6" style={{ color: 'rgba(240,230,216,0.26)' }}>
          Esta página atualiza sozinha a cada 15 segundos.
        </p>
      </div>
    </div>
  );
}
