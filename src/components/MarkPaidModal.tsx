'use client';
import { useEffect, useState } from 'react';
import { Banknote, CreditCard, Smartphone, X } from 'lucide-react';
import { BRL } from '@/lib/utils';
import { cambioValido, formatarMoeda, type Moeda } from '@/lib/moeda';
import { moedaDaNota } from '@/lib/moeda-nota';
import { BandeiraBrasil, BandeiraUruguai } from '@/components/MoedaSelector';

// Confirma na mao o pagamento de um pedido (Pedidos e PDV). Sem Mercado Pago,
// sem webhook e sem taxa: o operador escolhe a forma e o valor entra no caixa.
const METHODS = [
  { id: 'dinheiro', label: 'Dinheiro', icon: <Banknote size={15} /> },
  { id: 'pix', label: 'PIX', icon: <Smartphone size={15} /> },
  { id: 'debito', label: 'Débito', icon: <CreditCard size={15} /> },
  { id: 'credito', label: 'Crédito', icon: <CreditCard size={15} /> },
];

export function MarkPaidModal({ order, onDone, onClose }: {
  order: any;
  onDone: (r: any) => void;
  onClose: () => void;
}) {
  const initial = METHODS.some((m) => m.id === order?.payment) ? order.payment : 'dinheiro';
  const [method, setMethod] = useState(initial);
  // moeda do dinheiro recebido: o pedido continua em reais, o marcador na
  // observação é que diz ao caixa quantos pesos entraram na gaveta.
  // mantém a moeda já escolhida no PDV (marcador na observação): senão o
  // "receber" apagaria a informação de que o dinheiro entrou em pesos.
  const [moeda, setMoeda] = useState<Moeda>(moedaDaNota(order?.note) ? 'UYU' : 'BRL');
  const [uyuPorReal, setUyuPorReal] = useState(10);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/settings').then((r) => r.json()).then((s) => {
      if (s && !s.error) setUyuPorReal(cambioValido(s.uyuPorReal) ?? 10);
    }).catch(() => {});
  }, []);

  const base = Math.round(Math.max(0, Number(order?.subtotal || 0) + Number(order?.deliveryFee || 0) - Number(order?.discount || 0)) * 100) / 100;
  // listas "light" (PDV) podem vir sem subtotal/entrega/desconto: cai para o total
  const value = base > 0 ? base : Math.round(Math.max(0, Number(order?.total || 0) - Number(order?.cardFee || 0)) * 100) / 100;
  // pedido dividido: cada parte entra no caixa na forma do pedido; se alguma
  // parte ficou "em_aberto", ela entra na forma escolhida aqui no modal
  const splitParts = String(order?.payment || '').split(',').map((p) => {
    const [m, v] = p.split(':');
    return { method: String(m || '').trim(), amount: Number(v) || 0 };
  }).filter((p) => p.method);
  const isSplit = splitParts.length > 1;
  const partesEmAberto = splitParts.filter((p) => p.method === 'em_aberto' && p.amount > 0);
  const valorEmAberto = Math.round(partesEmAberto.reduce((s, p) => s + p.amount, 0) * 100) / 100;
  const methodLabel = METHODS.find((m) => m.id === method)?.label || method;

  const confirm = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    const r = await fetch('/api/orders/paid', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: order.id, payment: method, moeda: method === 'dinheiro' ? moeda : 'BRL' }),
    }).then((x) => x.json()).catch(() => null);
    setSaving(false);
    if (!r || r.error) {
      setError(r?.error || 'Nao foi possivel confirmar o pagamento');
      return;
    }
    onDone(r);
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl p-5 max-h-[92vh] overflow-y-auto" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-400/70">Marcar como pago</p>
            <h3 className="text-sm font-black text-white">Pedido #{order?.number}</h3>
            <p className="text-[10px] text-gray-400 mt-0.5 truncate">{order?.customerName || ''}</p>
          </div>
          <button onClick={onClose} className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-400 hover:text-white" style={{ background: 'rgba(255,255,255,0.06)' }}><X size={14} /></button>
        </div>

        <p className="text-3xl font-black text-white mt-3 text-center">{BRL(value)}</p>
        <p className="text-[10px] text-gray-500 text-center mt-1">Valor da venda (sem taxa de cartão)</p>

        <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mt-4 mb-1.5">Forma de pagamento</p>
        <div className="grid grid-cols-2 gap-2">
          {METHODS.map((m) => (
            <button key={m.id} onClick={() => setMethod(m.id)}
              className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all"
              style={method === m.id
                ? { background: 'rgba(34,197,94,0.15)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.45)' }
                : { background: 'rgba(255,255,255,0.04)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
              {m.icon} {m.label}
            </button>
          ))}
        </div>

        {isSplit && (
          <p className="text-[10px] mt-2 leading-snug" style={{ color: partesEmAberto.length ? '#fbbf24' : '#9ca3af' }}>
            {partesEmAberto.length
              ? `Pagamento dividido: a parte em aberto (${BRL(valorEmAberto)}) entra como ${methodLabel}; as outras formas continuam como estão no pedido.`
              : 'Pagamento dividido: cada parte entra no caixa na forma já definida no pedido.'}
          </p>
        )}

        {method === 'dinheiro' && (
          <div className="mt-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">Moeda recebida</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setMoeda('BRL')} aria-pressed={moeda === 'BRL'}
                className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold transition-all"
                style={moeda === 'BRL'
                  ? { background: '#ffffff', color: '#0a0a0a' }
                  : { background: 'rgba(255,255,255,0.04)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                <BandeiraBrasil /> Real (R$)
              </button>
              <button type="button" onClick={() => setMoeda('UYU')} aria-pressed={moeda === 'UYU'}
                title={`Receber em pesos (1 R$ = ${uyuPorReal} $U)`}
                className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold transition-all"
                style={moeda === 'UYU'
                  ? { background: '#ffffff', color: '#0a0a0a' }
                  : { background: 'rgba(255,255,255,0.04)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                <BandeiraUruguai /> Pesos ($U)
              </button>
            </div>
            {moeda === 'UYU' && (
              <p className="text-[10px] text-center mt-1.5" style={{ color: '#7dd3fc' }}>
                Receber {formatarMoeda(value, 'UYU', uyuPorReal)} · câmbio 1 R$ = {uyuPorReal} $U
              </p>
            )}
          </div>
        )}

        {(method === 'debito' || method === 'credito') && Number(order?.cardFee || 0) === 0 && (
          <p className="text-[10px] text-gray-500 mt-2">Sem taxa de cartão neste pedido.</p>
        )}
        {(method === 'dinheiro' || method === 'pix') && Number(order?.cardFee || 0) > 0 && (
          <p className="text-[10px] mt-2" style={{ color: '#fbbf24' }}>A taxa de cartão ({BRL(Number(order.cardFee))}) sai do pedido.</p>
        )}

        {error && <p className="mt-2 text-[11px] font-bold" style={{ color: '#f87171' }}>{error}</p>}

        <div className="flex gap-2 mt-4">
          <button onClick={onClose} disabled={saving} className="flex-1 py-2.5 rounded-xl text-xs font-bold" style={{ background: 'rgba(255,255,255,0.08)', color: '#e5e7eb' }}>Voltar</button>
          <button onClick={confirm} disabled={saving} className="flex-1 py-2.5 rounded-xl text-xs font-black text-white disabled:opacity-60" style={{ background: '#16a34a' }}>
            {saving ? 'Confirmando...' : 'Confirmar pagamento'}
          </button>
        </div>
      </div>
    </div>
  );
}
