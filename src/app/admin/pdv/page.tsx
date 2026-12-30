'use client';
import { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { BRL, receiptText, showToast, printReceiptText, maskCpf, maskPhone, norm } from '@/lib/utils';
import { notaComMoeda } from '@/lib/moeda-nota';
import { formatarMoeda, cambioValido, type Moeda } from '@/lib/moeda';
import { BandeiraBrasil, BandeiraUruguai } from '@/components/MoedaSelector';
import { parseAddress, flattenZones } from '@/lib/address';
import { useScrollRail } from '@/lib/useScrollRail';
import { ItemCard } from '@/components/ItemCard';
import { PixQr } from '@/components/PixQr';
import { ShoppingBag, Plus, Minus, CreditCard, Banknote, Smartphone, X, Search, Package, MapPin, ChevronLeft, ChevronRight, StickyNote, Table2, AlertTriangle, Wallet, EyeOff, Eye, Utensils, CheckCircle2, Check, ClipboardCopy, Clock, HandCoins } from 'lucide-react';
import { PdvReceiveModal } from '@/components/PdvReceiveModal';
import { addonMax, stepAddon } from '@/lib/addons';

const DELIVERY_ZONES_FALLBACK: Record<string, { name: string; fee: number }[]> = {
  'Santana do Livramento': [
    { name: 'Centro', fee: 5 }, { name: 'Boa Vista', fee: 5 }, { name: 'Sao Jose', fee: 6 },
    { name: 'Cidade Alta', fee: 6 }, { name: 'Liberdade', fee: 7 }, { name: 'Jardim do Sol', fee: 7 },
    { name: 'Parque Industrial', fee: 8 }, { name: 'Vila Nova', fee: 8 }, { name: 'Bela Vista', fee: 9 },
    { name: 'Floresta', fee: 9 }, { name: 'Santo Antonio', fee: 10 },
  ],
  'Rivera': [
    { name: 'Centro', fee: 8 }, { name: 'Paz', fee: 8 }, { name: 'Santa Cruz', fee: 9 },
    { name: 'Monaco', fee: 10 }, { name: 'Maria Clara', fee: 10 }, { name: 'Floresta', fee: 12 },
    { name: 'Interlagos', fee: 12 }, { name: 'Sao Jorge', fee: 14 },
  ],
};

const TYPE_OPTIONS = [
  { id: 'balcao', label: 'Balcão' },
  { id: 'mesa', label: 'Mesa' },
  { id: 'retirada', label: 'Retirada' },
  { id: 'entrega', label: 'Entrega' },
];

const PAYMENT_OPTIONS = [
  { id: 'pix', label: 'PIX', icon: Smartphone, color: '#22c55e' },
  { id: 'dinheiro', label: 'Dinheiro', icon: Banknote, color: '#f59e0b' },
  { id: 'debito', label: 'Débito', icon: CreditCard, color: '#3b82f6' },
  { id: 'credito', label: 'Crédito', icon: CreditCard, color: '#8b5cf6' },
];

function ProductModal({ product, allProducts, onClose, onAdd }: { product: any; allProducts: any[]; onClose: () => void; onAdd: (item: any) => void }) {
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [sel, setSel] = useState<Record<string, { name: string; price: number; qty: number }[]>>({});
  const groups = product.groups?.map((g: any) => g.group) || [];
  const price = product.promoPrice ?? product.price;

  const toggle = (g: any, a: any) => {
    const max = addonMax(g);
    const cur = sel[g.id] || [];
    const has = cur.find((x) => x.name === a.name);
    // Grupo de escolha unica continua alternando; nos demais, clicar no
    // adicional ja marcado soma mais uma unidade (ex.: 2x Bacon).
    if (max <= 1 && has) {
      setSel({ ...sel, [g.id]: cur.filter((x) => x.name !== a.name) });
      return;
    }
    const r = stepAddon(cur, g, a, 1);
    if (r.blocked) { showToast(`Máximo de ${max} em "${g.name}"`, 'warning'); return; }
    setSel({ ...sel, [g.id]: r.next });
  };

  const dec = (g: any, a: any) => {
    const r = stepAddon(sel[g.id] || [], g, a, -1);
    setSel({ ...sel, [g.id]: r.next });
  };

  const valid = groups.every((g: any) => {
    const n = (sel[g.id] || []).reduce((s: number, x: any) => s + (x.qty || 1), 0);
    if (g.required && n < Math.max(1, g.minSel)) return false;
    return n >= g.minSel;
  });

  const addons = Object.values(sel).flat();
  const total = qty * (price + addons.reduce((s: number, a: any) => s + (a.price || 0) * (a.qty || 1), 0));

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl max-h-[90vh] overflow-y-auto" style={{ background: '#1e1828', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="relative h-44 overflow-hidden rounded-t-2xl" style={{ background: 'rgba(255,255,255,0.04)' }}>
          {product.photoUrl
            ? <img src={product.photoUrl} className="w-full h-full object-cover" alt="" />
            : <div className="w-full h-full flex items-center justify-center text-gray-600"><Utensils size={44} /></div>}
          <div className="absolute inset-0 bg-gradient-to-t from-[#1e1828] via-transparent to-transparent" />
          <button onClick={onClose} className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/15 hover:rotate-90 transition-all duration-300">
            <X size={16} />
          </button>
          <div className="absolute bottom-3 left-4 right-4">
            <h2 className="text-base font-bold text-white">{product.name}</h2>
            <p className="text-xs text-gray-400 mt-0.5">{product.description}</p>
          </div>
        </div>

        <div className="p-4">
          {/* Addon Groups */}
          {groups.map((g: any) => {
            const max = addonMax(g);
            const count = (sel[g.id] || []).reduce((s: number, x: any) => s + (x.qty || 1), 0);
            return (
              <div key={g.id} className="mt-3 rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <p className="text-xs font-bold text-white">{g.name} {g.required && <span className="text-rose-400">*obrigatório</span>} <span className="text-gray-500">({count}/{max})</span></p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {g.addons?.filter((a: any) => a.active).map((a: any) => {
                    const chosen = (sel[g.id] || []).find((x: any) => x.name === a.name);
                    const on = !!chosen;
                    const qty = chosen?.qty || 1;
                    return (
                      <div key={a.id} className="rounded-xl pdv-btn-hover"
                        style={on
                          ? { background: 'rgba(225,29,72,0.2)', border: '1px solid rgba(225,29,72,0.4)', color: '#fb7185' }
                          : { background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)', color: '#9ca3af' }
                        }>
                        <button type="button" onClick={() => toggle(g, a)} className="w-full flex justify-between items-center gap-1 px-3 py-2 text-[11px] text-left" title={on && max > 1 ? 'Adicionar mais uma unidade' : undefined}>
                          <span className="font-medium leading-tight">{a.name}</span>
                          <span className="font-bold text-[10px] shrink-0">{a.price ? '+' + BRL(a.price) : 'grátis'}</span>
                        </button>
                        {on && max > 1 && (
                          <div className="flex items-center justify-center gap-2 px-3 pb-2">
                            <button type="button" aria-label={`Tirar uma unidade de ${a.name}`} onClick={() => dec(g, a)} className="w-6 h-6 rounded-md flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.12)', color: '#fecdd3' }}>
                              <Minus size={11} />
                            </button>
                            <span className="min-w-[1.25rem] text-center text-[11px] font-black tabular-nums">{qty}</span>
                            <button type="button" aria-label={`Adicionar mais uma unidade de ${a.name}`} onClick={() => toggle(g, a)} className="w-6 h-6 rounded-md flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.12)', color: '#fecdd3' }}>
                              <Plus size={11} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Note */}
          <input className="w-full rounded-xl px-3 py-2.5 text-xs mt-3 outline-none transition-all duration-200"
            style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }}
            placeholder="Observação neste item" value={note} onChange={(e) => setNote(e.target.value)} />

          {/* Qty + Add */}
          <div className="flex items-center gap-3 mt-4">
            <div className="flex items-center gap-1 rounded-xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.06)' }}>
              <button className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 transition-all duration-200" onClick={() => setQty(Math.max(1, qty - 1))}>
                <Minus size={14} />
              </button>
              <span className="font-bold text-sm w-7 text-center text-white">{qty}</span>
              <button className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 transition-all duration-200" onClick={() => setQty(qty + 1)}>
                <Plus size={14} />
              </button>
            </div>
            <button disabled={!valid || !product.available} onClick={() => {
              if (!valid) return;
              onAdd({ productId: product.id, name: product.name, unitPrice: price, qty, note, addons });
              onClose();
            }} className="flex-1 rounded-xl py-2.5 text-xs font-bold text-white transition-all duration-200 active:scale-[0.98] disabled:opacity-30"
              style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)', boxShadow: '0 4px 20px rgba(225,29,72,0.3)' }}>
              Adicionar · {BRL(total)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function CartItemNoteModal({ item, onSave, onClose }: { item: any; onSave: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState(item.note || '');
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl p-5" style={{ background: '#1e1828', border: '1px solid rgba(255,255,255,0.1)' }} onClick={(e) => e.stopPropagation()}>
        <h3 className="text-sm font-bold text-white mb-1">Observação — {item.name}</h3>
        <p className="text-[11px] text-gray-500 mb-3">Ex: sem cebola, trocar molho...</p>
        <input autoFocus className="w-full rounded-xl px-3 py-2.5 text-xs outline-none" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Sua observação..." />
        <div className="flex gap-2 mt-4">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-xs font-bold transition-all" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}>Cancelar</button>
          <button onClick={() => { onSave(note); onClose(); }} className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>Salvar</button>
        </div>
      </div>
    </div>
  );
}

const PDV_STORAGE_KEY = 'pdv_state';

function PixPdvModal({ sale, cardFees, onApproved, onCancel, onSwitch }: {
  sale: any;
  cardFees: { credit: number; debit: number };
  onApproved: () => void;
  onCancel: () => void;
  onSwitch: (method: string) => Promise<boolean>;
}) {
  const [status, setStatus] = useState<'pending' | 'approved' | 'expired' | 'error'>('pending');
  const [copied, setCopied] = useState(false);
  const [swapTo, setSwapTo] = useState<string | null>(null);
  const [showSwap, setShowSwap] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const approvedRef = useRef(false);

  const base = Number(sale?.total || sale?.order?.total || 0);
  const pctFor = (m: string) => (m === 'credito' ? cardFees.credit : m === 'debito' ? cardFees.debit : 0);
  const totalFor = (m: string) => Math.round(base * (1 + pctFor(m) / 100) * 100) / 100;
  const payLabel = (m: string) => (m === 'dinheiro' ? 'Dinheiro' : m === 'credito' ? 'Crédito' : 'Débito');
  const confirmSwap = async () => {
    if (!swapTo || swapping) return;
    setSwapping(true);
    const ok = await onSwitch(swapTo);
    if (!ok) setSwapping(false);
  };

  useEffect(() => {
    if (!sale?.order?.id || !sale?.token) return;
    let stop = false;
    const check = async () => {
      const r = await fetch(`/api/pix?orderId=${encodeURIComponent(sale.order.id)}&token=${encodeURIComponent(sale.token)}`)
        .then((x) => x.json()).catch(() => null);
      if (stop || !r) return;
      if (r.paid || r.status === 'approved') {
        if (!approvedRef.current) {
          approvedRef.current = true;
          setStatus('approved');
          setTimeout(() => onApproved(), 1200);
        }
      } else if (r.status === 'expired') setStatus('expired');
      else if (r.status === 'cancelled' || r.status === 'rejected') setStatus('error');
    };
    check();
    const t = setInterval(check, 3000);
    return () => { stop = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sale?.order?.id, sale?.token]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(String(sale?.qr || '')); } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = String(sale?.qr || '');
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      } catch {}
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl p-5 text-center" style={{ background: '#241016', border: '1px solid #3a2028', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }}>
        {status === 'approved' ? (
          <div className="py-6">
            <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto" style={{ background: 'rgba(34,197,94,0.15)' }}><CheckCircle2 size={30} className="text-green-400" /></div>
            <h3 className="text-lg font-black text-white mt-3">PAGAMENTO CONFIRMADO</h3>
            <p className="text-xs text-gray-400 mt-1">Venda #{sale?.order?.number} • {BRL(Number(sale?.total || sale?.order?.total || 0))}</p>
            <p className="text-[10px] text-gray-500 mt-2">Imprimindo a comanda...</p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <div className="text-left">
                <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-400/70">PIX automático</p>
                <h3 className="text-sm font-black text-white">Venda #{sale?.order?.number}</h3>
                <p className="text-[10px] text-gray-400 mt-0.5">
                  {String(sale?.order?.addressText || '').trim() || (sale?.order?.type === 'mesa' ? 'Mesa' : sale?.order?.type === 'retirada' ? 'Retirada' : 'Balcão')}
                </p>
              </div>
              <span className="text-[10px] px-2 py-1 rounded-full font-bold" style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }}>aguardando</span>
            </div>
            <p className="text-3xl font-black text-white mt-3">{BRL(Number(sale?.total || sale?.order?.total || 0))}</p>
            <p className="text-[10px] font-bold mt-1" style={{ color: '#4ade80' }}>PIX • 0% de taxa — é exatamente esse valor que o cliente paga</p>

            {status === 'pending' && (
              <>
                <div className="flex justify-center mt-3 rounded-xl bg-white p-2">
                  <PixQr value={sale?.qr} image={sale?.qrImage} size={210} />
                </div>
                <button onClick={copy} className="w-full mt-3 py-2.5 rounded-xl text-xs font-bold transition-all"
                  style={copied ? { background: '#16a34a', color: '#fff' } : { background: 'rgba(255,255,255,0.08)', color: '#e5e7eb' }}>
                  {copied ? <span className="inline-flex items-center gap-1"><Check size={12} /> Código copiado</span> : <span className="inline-flex items-center gap-1"><ClipboardCopy size={12} /> Copiar código copia e cola</span>}
                </button>
                <div className="mt-3 flex items-center justify-center gap-2">
                  <span className="w-4 h-4 rounded-full border-2 animate-spin" style={{ borderColor: '#22c55e', borderTopColor: 'transparent' }} />
                  <p className="text-[11px] font-bold" style={{ color: '#4ade80' }}>Aguardando confirmação do banco...</p>
                </div>
                <p className="text-[10px] text-gray-500 mt-1.5">A comanda só é impressa depois do pagamento.</p>
              </>
            )}

            {status === 'expired' && (
              <div className="mt-4 rounded-xl p-3" style={{ background: 'rgba(245,158,11,0.1)' }}>
                <p className="text-[11px] font-bold" style={{ color: '#fbbf24' }}>O QR expirou. Cancele e gere a venda de novo.</p>
              </div>
            )}

            {status === 'error' && (
              <div className="mt-4 rounded-xl p-3" style={{ background: 'rgba(239,68,68,0.12)' }}>
                <p className="text-[11px] font-bold" style={{ color: '#f87171' }}>O pagamento foi recusado/cancelado.</p>
              </div>
            )}

            {(status === 'pending' || status === 'expired') && (
              <div className="mt-3 pt-3" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                {!showSwap && !swapTo ? (
                  <button onClick={() => setShowSwap(true)}
                    className="w-full py-1 text-[10px] font-bold text-gray-500 hover:text-white transition-colors">
                    Cliente vai pagar de outro jeito? Trocar forma de pagamento
                  </button>
                ) : (
                  <>
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Trocar forma de pagamento</p>
                      <button onClick={() => { setShowSwap(false); setSwapTo(null); }} className="text-[10px] font-bold text-gray-500 hover:text-white transition-colors">fechar</button>
                    </div>
                    <p className="text-[10px] text-gray-500 mb-2 leading-snug">
                      O QR PIX é cancelado. A taxa do cartão só entra se escolher débito ou crédito — <b style={{ color: '#4ade80' }}>PIX continua 0%</b>.
                    </p>
                    {!swapTo ? (
                      <div className="grid grid-cols-3 gap-2">
                        {(['dinheiro', 'debito', 'credito'] as const).map((m) => (
                          <button key={m} onClick={() => setSwapTo(m)} disabled={swapping}
                            className="py-2.5 rounded-xl text-[11px] font-bold transition-all disabled:opacity-40"
                            style={{ background: 'rgba(255,255,255,0.06)', color: '#e5e7eb', border: '1px solid rgba(255,255,255,0.08)' }}>
                            {payLabel(m)}
                            {pctFor(m) > 0 && <span className="block text-[9px] font-semibold text-gray-500">+{String(pctFor(m)).replace('.', ',')}%</span>}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-xl p-3 text-left" style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.25)' }}>
                        <p className="text-[11px] font-bold text-white">Trocar para {payLabel(swapTo)} e finalizar?</p>
                        <p className="text-[10px] text-gray-400 mt-0.5 leading-snug">
                          O QR PIX é cancelado na hora.{' '}
                          {pctFor(swapTo) > 0
                            ? `Total com a taxa de ${String(pctFor(swapTo)).replace('.', ',')}%: ${BRL(totalFor(swapTo))}`
                            : `Total sem taxa: ${BRL(base)}`}
                        </p>
                        <div className="flex gap-2 mt-2">
                          <button onClick={confirmSwap} disabled={swapping}
                            className="flex-1 py-2 rounded-lg text-[11px] font-bold text-white disabled:opacity-50"
                            style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}>
                            {swapping ? 'Trocando...' : 'Sim, trocar e finalizar'}
                          </button>
                          <button onClick={() => setSwapTo(null)} disabled={swapping}
                            className="px-3 py-2 rounded-lg text-[11px] font-bold disabled:opacity-50"
                            style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}>
                            Voltar
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <button onClick={onCancel} className="w-full mt-3 py-2.5 rounded-xl text-xs font-bold" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}>
              Cancelar cobrança
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// PIX manual no PDV (chave da loja): mostra o QR do valor e o operador confirma
// o recebimento para finalizar a venda. Sem Mercado Pago, sem taxa.
function PixStaticPdvModal({ sale, onConfirm, onClose }: {
  sale: { total: number; payload: string; merchant?: string; part?: boolean };
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(String(sale?.payload || '')); } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = String(sale?.payload || '');
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      } catch {}
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl p-5 text-center" style={{ background: '#241016', border: '1px solid #3a2028', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }}>
        <div className="flex items-center justify-between gap-2">
          <div className="text-left min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-400/70">PIX na chave da loja</p>
            <h3 className="text-sm font-black text-white">{sale?.part ? 'Parte PIX do pagamento' : 'Cobrança PIX'}</h3>
            {sale?.merchant && <p className="text-[10px] text-gray-400 mt-0.5 truncate">{sale.merchant}</p>}
          </div>
          <button onClick={onClose} title="Fechar" className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-gray-400 hover:text-white" style={{ background: 'rgba(255,255,255,0.06)' }}>✕</button>
        </div>
        <p className="text-3xl font-black text-white mt-3">{BRL(Number(sale?.total || 0))}</p>
        <p className="text-[10px] font-bold mt-1" style={{ color: '#4ade80' }}>PIX • 0% de taxa — cai direto na sua chave</p>
        <div className="flex justify-center mt-3 rounded-xl bg-white p-2">
          <PixQr value={sale?.payload} size={210} />
        </div>
        <button onClick={copy} className="w-full mt-3 py-2.5 rounded-xl text-xs font-bold transition-all"
          style={copied ? { background: '#16a34a', color: '#fff' } : { background: 'rgba(255,255,255,0.08)', color: '#e5e7eb' }}>
          {copied ? <span className="inline-flex items-center gap-1"><Check size={12} /> Código copiado</span> : <span className="inline-flex items-center gap-1"><ClipboardCopy size={12} /> Copiar código copia e cola</span>}
        </button>
        <p className="text-[10px] text-gray-500 mt-2 leading-snug">
          O sistema não confirma sozinho. Confira o valor na conta e confirme para finalizar e imprimir a comanda.
        </p>
        <button onClick={onConfirm} className="w-full mt-3 py-3 rounded-xl text-sm font-black text-white pdv-btn-hover"
          style={{ background: 'linear-gradient(135deg, #16a34a, #15803d)', boxShadow: '0 4px 20px rgba(22,163,74,0.3)' }}>
          <span className="inline-flex items-center justify-center gap-1.5"><Check size={13} /> Já recebi o PIX — finalizar venda</span>
        </button>
        <button onClick={onClose} className="w-full mt-2 py-2 text-[10px] font-bold text-gray-500 hover:text-white transition-colors">
          Voltar sem finalizar
        </button>
      </div>
    </div>
  );
}

function loadPdvState() {
  if (typeof window === 'undefined') return null;
  try { return JSON.parse(localStorage.getItem(PDV_STORAGE_KEY) || 'null'); } catch { return null; }
}

export default function PDV() {
  const saved = loadPdvState();
  const [menu, setMenu] = useState<any>(null);
  const [tables, setTables] = useState<any[]>([]);
  const [cat, setCat] = useState('all');
  const [cart, setCart] = useState<any[]>(saved?.cart || []);
  const [type, setType] = useState(saved?.type || 'balcao');
  const [payment, setPayment] = useState(saved?.payment || 'pix');
  // moeda em que o dinheiro é recebido (o pedido continua gravado em reais).
  // Pesos só vale quando o pagamento tem parte em dinheiro: pix/cartão são
  // sempre cobrados em reais.
  const [moeda, setMoeda] = useState<Moeda>(saved?.moeda === 'UYU' ? 'UYU' : 'BRL');
  const [uyuPorReal, setUyuPorReal] = useState(10);
  const [client, setClient] = useState(saved?.client || '');
  const [clientPhone, setClientPhone] = useState(saved?.clientPhone || '');
  const [clientCpf, setClientCpf] = useState(saved?.clientCpf || '');
  const [orderNote, setOrderNote] = useState(saved?.orderNote || '');
  const [search, setSearch] = useState('');
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const [modalProduct, setModalProduct] = useState<any>(null);
  // clique direito num produto: ocultar/mostrar no cardapio (continua no PDV)
  const [ctxProduct, setCtxProduct] = useState<any | null>(null);
  const [ctxPos, setCtxPos] = useState({ x: 0, y: 0 });
  const [editNoteIdx, setEditNoteIdx] = useState<number | null>(null);
  const [selectedTable, setSelectedTable] = useState(saved?.selectedTable || '');
  const [changeFor, setChangeFor] = useState(0);
  // troco devolvido pelo PIX: o dinheiro recebido do cliente fica na gaveta
  const [trocoPix, setTrocoPix] = useState(false);
  // PIX automatico: venda fica aberta esperando o Mercado Pago confirmar
  const [pixSale, setPixSale] = useState<any>(null);
  // Mercado Pago ligado? Se nao estiver, o "Gerar QR" usa o PIX da chave da
  // loja (BR Code) e o operador confirma o recebimento na mao.
  const [pixAutoOn, setPixAutoOn] = useState(false);
  const [pixStatic, setPixStatic] = useState<{ total: number; payload: string; merchant?: string; part?: boolean } | null>(null);
  const [showReceive, setShowReceive] = useState(false);
  const pixPrintRef = useRef<{ pages: string[]; orderId: string; base?: any } | null>(null);
  const [splitPayment, setSplitPayment] = useState(false);
  const [cardFeeOn, setCardFeeOn] = useState(false);
  // taxas da maquininha vêm de Configurações (crédito/débito)
  const [cardFees, setCardFees] = useState({ credit: 3.9, debit: 1.9 });
  const [finishing, setFinishing] = useState(false);
  // aviso de caixa fechado: o pedido nao e criado ate abrir o caixa
  const [cashWarn, setCashWarn] = useState<string | null>(null);
  const [payments, setPayments] = useState<{ method: string; amount: number }[]>([{ method: 'pix', amount: 0 }]);
  const [deliveryCity, setDeliveryCity] = useState(saved?.deliveryCity || '');
  const [deliveryBairro, setDeliveryBairro] = useState(saved?.deliveryBairro || '');
  const [deliveryStreet, setDeliveryStreet] = useState(saved?.deliveryStreet || '');
  const [deliveryNum, setDeliveryNum] = useState(saved?.deliveryNum || '');
  const [deliveryComp, setDeliveryComp] = useState(saved?.deliveryComp || '');
  const [feeOverride, setFeeOverride] = useState<number | null>(saved?.feeOverride ?? null);
  const [feeInput, setFeeInput] = useState('');
  const feeFocused = useRef(false);
  // percentual da taxa do cartão editável no resumo (mesmo esquema da taxa de entrega)
  const [cardFeePctOverride, setCardFeePctOverride] = useState<number | null>(null);
  const [cardFeeInput, setCardFeeInput] = useState('');
  const cardFeeFocused = useRef(false);
  const [showAddress, setShowAddress] = useState(false);
  const [deliveryZones, setDeliveryZones] = useState<Record<string, { name: string; fee: number }[]>>(DELIVERY_ZONES_FALLBACK);
  const [customers, setCustomers] = useState<any[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const zonasEndereco = useMemo(() => flattenZones(deliveryZones), [deliveryZones]);
  // trilho de categorias: rola com a roda do mouse, arrastando com o mouse e
  // pelas setas (antes só dava pra usar a barra fininha embaixo).
  const cats = useScrollRail<HTMLDivElement>();

  useEffect(() => {
    const state = { cart, type, payment, moeda, client, clientPhone, clientCpf, orderNote, selectedTable, deliveryCity, deliveryBairro, deliveryStreet, deliveryNum, deliveryComp, feeOverride };
    localStorage.setItem(PDV_STORAGE_KEY, JSON.stringify(state));
  }, [cart, type, payment, moeda, client, clientPhone, clientCpf, orderNote, selectedTable, deliveryCity, deliveryBairro, deliveryStreet, deliveryNum, deliveryComp, feeOverride]);

  // autocomplete de clientes: lista leve com TODOS os cadastrados + nomes de
  // pedidos antigos (antes vinham só os 200 mais recentes por cadastro e
  // clientes antigos sumiam da sugestão)
  const loadCustomers = useCallback(() => {
    fetch('/api/customers?lite=1', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setCustomers(Array.isArray(d) ? d : d.customers || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch('/api/menu').then((r) => r.json()).then(setMenu);
    fetch('/api/tables').then((r) => r.json()).then(setTables);
    loadCustomers();
    fetch('/api/settings').then((r) => r.json()).then((s) => {
      if (!s || s.error) return;
      setCardFees({
        credit: Number(s.cardFeeCredit ?? 3.9),
        debit: Number(s.cardFeeDebit ?? 1.9),
      });
      setPixAutoOn(!!(s.pixConfigured && s.pixEnabled));
      setUyuPorReal(cambioValido(s.uyuPorReal) ?? 10);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const loadAreas = () => {
      fetch('/api/delivery-areas', { cache: 'no-store' }).then((r) => r.json()).then((areas: any[]) => {
        const zones: Record<string, { name: string; fee: number }[]> = {};
        for (const a of areas) {
          if (a.active === false) continue;
          const city = a.city || 'Santana do Livramento';
          if (!zones[city]) zones[city] = [];
          zones[city].push({ name: a.name, fee: a.fee });
        }
        if (Object.keys(zones).length > 0) setDeliveryZones(zones);
      }).catch(() => {});
    };
    loadAreas();
    const t = setInterval(loadAreas, 15000);
    return () => clearInterval(t);
  }, []);

  const zoneFee = type === 'entrega' && deliveryCity && deliveryBairro
    ? (deliveryZones[deliveryCity]?.find(z => z.name === deliveryBairro)?.fee || 0)
    : 0;
  const deliveryFee = type === 'entrega' ? (feeOverride ?? zoneFee) : 0;
  const parseFee = (s: string) => Number(String(s).replace(',', '.')) || 0;
  useEffect(() => {
    if (feeFocused.current) return;
    setFeeInput((prev) => (prev !== '' && parseFee(prev) === deliveryFee) ? prev : String(deliveryFee));
  }, [deliveryFee]);

  const sub = cart.reduce((s: number, i: any) => s + i.qty * (i.unitPrice + (i.addons || []).reduce((a: number, ad: any) => a + ad.price * (ad.qty || 1), 0)), 0);
  // taxa da maquininha: percentual configurado em Configurações, editável na mão
  const cardFeePctBase = payment === 'credito' ? cardFees.credit : payment === 'debito' ? cardFees.debit : 0;
  const cardFeePct = cardFeePctOverride !== null ? cardFeePctOverride : cardFeePctBase;
  const cardFee = !splitPayment && cardFeeOn && cardFeePct > 0
    ? Math.round((sub + deliveryFee) * cardFeePct) / 100
    : 0;
  const total = Math.max(0, sub + deliveryFee + cardFee);
  // Pagamento em aberto: só mesa, retirada e balcão (entrega é paga na entrega).
  const emAberto = payment === 'em_aberto';
  // Dinheiro é a única forma que pode ser recebida em pesos. No dividido vale
  // quando alguma parcela em dinheiro tem valor.
  const temDinheiro = !emAberto && (splitPayment
    ? payments.some((p) => p.method === 'dinheiro' && Number(p.amount || 0) > 0)
    : payment === 'dinheiro');
  const emPesos = moeda === 'UYU' && temDinheiro;
  const cambio = moeda === 'UYU' && uyuPorReal > 0 ? uyuPorReal : 1;
  // o valor digitado em "recebido" segue a moeda escolhida; o servidor e a
  // comanda trabalham sempre em reais.
  const changeForBrl = changeFor > 0 ? Math.round((changeFor / cambio) * 100) / 100 : 0;

  // sem dinheiro não existe pesos: volta para real (pix/cartão são em reais)
  useEffect(() => {
    if (!temDinheiro && moeda !== 'BRL') setMoeda('BRL');
  }, [temDinheiro, moeda]);
  // saiu da mesa/retirada/balcão: "em aberto" deixa de valer
  useEffect(() => {
    if (type === 'entrega' && payment === 'em_aberto') setPayment('pix');
  }, [type, payment]);

  // PIX automatico: balcao, retirada e mesa do PDV abrem o QR na tela para o
  // cliente escanear. Pagamento dividido continua no fluxo manual.
  const pixAutoHere = payment === 'pix' && !splitPayment && (type === 'balcao' || type === 'retirada' || type === 'mesa');
  // parte PIX do pagamento dividido (o QR cobra so ela)
  const pixPartAmount = splitPayment
    ? Math.round(payments.filter((p) => p.method === 'pix').reduce((s, p) => s + Number(p.amount || 0), 0) * 100) / 100
    : 0;
  const saleTableLabel = type === 'mesa'
    ? (() => {
        const t = tables.find((x: any) => x.id === selectedTable);
        if (!t?.number) return '';
        return /^mesa/i.test(String(t.number)) ? String(t.number) : `Mesa ${t.number}`;
      })()
    : '';

  // mantém o campo do percentual em sincronia com a taxa do pagamento escolhido
  useEffect(() => {
    if (cardFeeFocused.current) return;
    setCardFeeInput((prev) => (prev !== '' && parseFee(prev) === cardFeePct) ? prev : String(cardFeePct).replace('.', ','));
  }, [cardFeePct]);

  // trocar a forma de pagamento zera o percentual editado na mão
  useEffect(() => { setCardFeePctOverride(null); }, [payment, splitPayment]);

  const products = useMemo(() => {
    const term = norm(search);
    const list = (menu?.products || []).filter((p: any) => {
      const matchCat = cat === 'all' || p.categoryId === cat;
      // busca ignora acentos ("xin" acha "Xis", "pao" acha "Pão")
      const matchSearch = !term
        || norm(p.name).includes(term)
        || norm(p.description).includes(term)
        || norm(p.category?.name).includes(term);
      return matchCat && matchSearch;
    });
    // aba "Todas": mais vendidos primeiro; empate resolve em ordem alfabética.
    // nas categorias fica a ordem definida no cadastro.
    if (cat !== 'all') return list;
    return [...list].sort((a: any, b: any) =>
      (Number(b.sold || 0) - Number(a.sold || 0)) ||
      norm(a.name).localeCompare(norm(b.name), 'pt-BR'));
  }, [menu, cat, search]);

  if (!menu) {
    return (
      <div className="min-h-[calc(100vh-48px)] rounded-2xl p-5 flex items-center justify-center" style={{ background: '#1a1520' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 rounded-full animate-spin" style={{ border: '3px solid rgba(255,255,255,0.1)', borderTopColor: '#e11d48' }} />
          <p className="text-xs text-gray-500">Carregando cardápio...</p>
        </div>
      </div>
    );
  }


  const itemCount = cart.reduce((s: number, i: any) => s + i.qty, 0);
  const troco = (() => {
    if (changeForBrl <= 0) return 0;
    if (splitPayment) {
      const cashAmount = payments.filter(p => p.method === 'dinheiro').reduce((s, p) => s + Number(p.amount || 0), 0);
      return Math.max(0, changeForBrl - cashAmount);
    }
    return payment === 'dinheiro' ? Math.max(0, changeForBrl - total) : 0;
  })();

  const addToCartFromModal = (item: any) => {
    setLastAdded(item.productId);
    setTimeout(() => setLastAdded(null), 400);
    setCart(prev => [...prev, { id: Math.random().toString(36), ...item }]);
  };

  const quickAdd = (p: any) => {
    setLastAdded(p.id);
    setTimeout(() => setLastAdded(null), 400);
    if (p.groups?.length) { setModalProduct(p); return; }
    setCart(prev => [...prev, { id: Math.random().toString(36), productId: p.id, name: p.name, unitPrice: p.promoPrice ?? p.price, qty: 1, note: '', addons: [] }]);
  };

  // Clique direito no produto: tira do cardapio publico mas deixa no PDV para
  // venda manual (item fica com borda vermelha e selo "Oculto").
  const toggleHiddenFromMenu = async () => {
    const p = ctxProduct;
    if (!p) return;
    const next = !p.hiddenFromMenu;
    setCtxProduct(null);
    const apply = (hidden: boolean) =>
      setMenu((m: any) => (m ? { ...m, products: m.products.map((x: any) => (x.id === p.id ? { ...x, hiddenFromMenu: hidden } : x)) } : m));
    apply(next);
    const r = await fetch('/api/products', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: p.id, hiddenFromMenu: next }),
    }).then((x) => x.json()).catch(() => null);
    if (!r || r.error) {
      apply(!next);
      showToast('Nao foi possivel atualizar o item', 'error');
      return;
    }
    showToast(next ? 'Item oculto no cardapio (continua no PDV)' : 'Item de volta ao cardapio', 'success');
  };

  const removeFromCart = (id: string) => setCart(prev => prev.filter(x => x.id !== id));

  const updateQty = (id: string, delta: number) => {
    setCart(prev => {
      const item = prev.find(i => i.id === id);
      if (!item) return prev;
      const newQty = item.qty + delta;
      if (newQty <= 0) return prev.filter(i => i.id !== id);
      return prev.map(i => i.id === id ? { ...i, qty: newQty } : i);
    });
  };

  const updateNote = (id: string, note: string) => {
    setCart(prev => prev.map(i => i.id === id ? { ...i, note } : i));
  };

  // wantPix=false: o operador so quer registrar a venda (PIX manual/por fora),
  // sem gerar cobranca no Mercado Pago. Vale apenas no PDV.
  const finish = async (wantPix = true) => {
    if (finishing || pixSale || !cart.length) return;
    if (splitPayment) {
      const sumCents = Math.round(payments.reduce((s, p) => s + Number(p.amount || 0), 0) * 100);
      const totalCents = Math.round(total * 100);
      if (sumCents !== totalCents) {
        showToast(`Pagamentos (${BRL(sumCents / 100)}) nao fecham com o total (${BRL(totalCents / 100)})`, 'error');
        return;
      }
    }
    setFinishing(true);
    try {
    const tableObj = tables.find((t: any) => t.id === selectedTable);
    const addressText = type === 'entrega'
      ? `${deliveryStreet}${deliveryNum ? ', ' + deliveryNum : ''}${deliveryComp ? ' - ' + deliveryComp : ''} - ${deliveryBairro}, ${deliveryCity}`
      : type === 'mesa' ? (tableObj?.number ? String(tableObj.number) : `Mesa ${selectedTable}`) : type.toUpperCase();

    const activePayments = payments.filter((p) => Number(p.amount || 0) > 0);
    const paymentMethod = emAberto ? 'em_aberto' : (splitPayment ? activePayments.map(p => `${p.method}:${p.amount}`).join(',') : payment);
    const splitNote = !emAberto && splitPayment ? `Pagamento dividido: ${activePayments.map(p => `${PAYMENT_OPTIONS.find(o => o.id === p.method)?.label || p.method} ${BRL(p.amount)}`).join(' + ')}` : '';
    // recebido em dinheiro (a única parte que pode ser em pesos). No dividido é
    // só a soma das parcelas em dinheiro.
    const cashBrl = emAberto ? 0 : splitPayment
      ? activePayments.filter(p => p.method === 'dinheiro').reduce((s, p) => s + Number(p.amount || 0), 0)
      : (payment === 'dinheiro' ? total : 0);
    const recebido = cashBrl > 0 && changeForBrl > 0 ? changeForBrl : undefined;
    const baseNote = [orderNote, splitNote].filter(Boolean).join(' | ');
    // dinheiro em pesos: guarda quantos $U entraram na gaveta. O pedido segue em
    // reais; o marcador é o que o caixa usa para separar reais de pesos.
    const noteFinal = emPesos && cashBrl > 0
      ? notaComMoeda(baseNote, Math.round(cashBrl * uyuPorReal * 100) / 100, uyuPorReal)
      : baseNote;

    const resp = await fetch('/api/orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: client || (type === 'mesa' ? (tableObj?.number || 'Mesa') : 'PDV'), customerPhone: clientPhone || '',
        customerCpf: clientCpf || '',
        street: deliveryStreet, number: deliveryNum, complement: deliveryComp,
        district: deliveryBairro, addressText,
        type, payment: paymentMethod, changeFor: recebido,
        subtotal: sub, deliveryFee, discount: 0, cardFee, source: 'pdv', note: noteFinal,
        tableId: type === 'mesa' ? selectedTable : undefined,
        pixAuto: wantPix,
        items: cart.map((i) => ({ productId: i.productId, name: i.name, qty: i.qty, unitPrice: i.unitPrice, addons: i.addons || [], note: i.note || '' })),
      })
    });
    const o = await resp.json().catch(() => ({}));
    if (!resp.ok || !o?.id) {
      // caixa fechado: nao cria a venda (o dinheiro nao entraria no caixa)
      if (o?.code === 'CASH_CLOSED' || /caixa fechado/i.test(String(o?.error || ''))) {
        setCashWarn(o?.error || 'Caixa fechado — abra o caixa antes de finalizar a venda.');
      } else {
        showToast(o?.error || 'Erro ao criar pedido — tente novamente', 'error');
      }
      return;
    }

    // troco enviado em PIX: o dinheiro recebido fica na gaveta e o valor sai
    // do PIX. Fica ligado ao pedido para aparecer no caixa (Pedidos em PIX).
    if (trocoPix && troco > 0 && !emAberto) {
      await fetch('/api/cash', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'movement', kind: 'troco', method: 'pix', amount: troco, orderId: o.id, reason: `Troco pedido #${o.number} (PIX)` }),
      }).catch(() => {});
    }

    // comprovante montado antes de limpar o carrinho (serve pro PIX tambem)
    const receiptBase = {
      store: 'Rincão Lanches', number: o.number, date: new Date(o.createdAt).toLocaleString('pt-BR'),
      customerName: client || 'PDV', customerPhone: clientPhone || '',
      items: cart.map((it: any) => ({ qty: it.qty, name: it.name, unitPrice: it.unitPrice, addons: it.addons || [], note: it.note || '' })),
      payment: paymentMethod, subtotal: sub, fee: deliveryFee, discount: 0, cardFee,
      cardFeeLabel: `Taxa cartao ${String(cardFeePct).replace('.', ',')}%`,
      total: o.total,
      addressText, type, changeFor: recebido,
      trocoPix: trocoPix && troco > 0 ? troco : 0,
      note: noteFinal,
      width: '80mm' as const,
    };
    // comanda dupla: 2 vias identicas (1a e unica impressao da venda) — corte no meio
    const comanda = receiptText(receiptBase);
    const pages = [comanda, comanda];

    // PIX automatico (balcao/retirada): mostra o QR com o valor e so imprime/
    // limpa o carrinho quando o banco confirmar
    if (o.pixPending) {
      const pr = await fetch('/api/pix', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: o.id }),
      }).then((x) => x.json()).catch(() => null);
      if (!pr?.qr) {
        await fetch('/api/pix', {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: o.id, action: 'cancel' }),
        }).catch(() => {});
        showToast(pr?.error || 'Nao foi possivel gerar o PIX — a venda nao foi finalizada', 'error', 7000);
        return;
      }
      pixPrintRef.current = { pages, orderId: o.id, base: receiptBase };
      setPixSale({ order: o, ...pr });
      showToast(`PIX de ${BRL(o.total)} gerado — aguardando confirmacao`, 'info', 4000);
      return;
    }

    // limpa o carrinho na hora: se algo falhar depois, nao da pra finalizar de novo
    setCart([]); setOrderNote(''); setClient(''); setClientPhone(''); setClientCpf(''); setChangeFor(0); setTrocoPix(false); setSelectedTable(''); setSplitPayment(false); setPayments([{ method: 'pix', amount: 0 }]); setCardFeeOn(false); setMoeda('BRL');
    // "em aberto" vale só para a venda atual: a próxima começa escolhendo de novo
    setPayment((p: string) => (p === 'em_aberto' ? 'pix' : p));
    // a taxa editada na mão vale só para esta venda: a próxima começa no padrão
    setCardFeePctOverride(null);
    setDeliveryCity(''); setDeliveryBairro(''); setDeliveryStreet(''); setDeliveryNum(''); setDeliveryComp(''); setFeeOverride(null);
    localStorage.removeItem(PDV_STORAGE_KEY);
    // o caixa e lancado pelo servidor na mesma transacao do pedido (inclusive
    // pagamento dividido). Aqui so avisamos quando o caixa estava fechado.
    if (type === 'mesa' && selectedTable) {
      try { await fetch('/api/tables', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status', id: selectedTable, status: 'ocupada' }) }); } catch {}
    }
    if (o.cashRegisterOpen === false) {
      showToast(`Pedido #${o.number} criado, mas o CAIXA ESTA FECHADO — abra o caixa e registre a venda`, 'error');
    } else if (emAberto) {
      showToast(`Pedido #${o.number} criado — pagamento em aberto (receber no caixa)`, 'success', 6000);
    } else {
      showToast(`Venda #${o.number} finalizada: ${BRL(o.total)}`, 'success');
    }
    fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, printed: true }) }).catch(() => {});
    for (const p of pages) {
      fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: p, printer: 'Padrao' }) }).catch(() => {});
    }
    printReceiptText(pages, '80mm', { orderId: o.number });
    } finally {
      setFinishing(false);
    }
  };

  // "Gerar QR": com Mercado Pago ligado usa o fluxo automatico; sem ele, mostra
  // o BR Code na chave da loja e o operador confirma o recebimento na mao.
  // No pagamento dividido o QR cobra somente a parte em PIX.
  const startPix = async (amount: number, part = false) => {
    if (!(amount > 0)) { showToast('Valor invalido para o PIX', 'error'); return; }
    if (pixAutoOn && !part) { finish(true); return; }
    const r = await fetch('/api/pix/static', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount }),
    }).then((x) => x.json()).catch(() => null);
    if (!r || r.error) { showToast(r?.error || 'Nao foi possivel gerar o QR PIX', 'error', 6000); return; }
    setPixStatic({ total: Number(r.total || amount), payload: r.payload, merchant: r.merchant, part });
  };

  const scrollCats = (dir: number) => cats.scrollPage(dir);

  // PIX confirmado pelo Mercado Pago: agora sim limpa a venda e imprime
  const finishPixSale = () => {
    const sale = pixSale;
    const pending = pixPrintRef.current;
    pixPrintRef.current = null;
    setPixSale(null);
    setCart([]); setOrderNote(''); setClient(''); setClientPhone(''); setClientCpf(''); setChangeFor(0); setTrocoPix(false); setSelectedTable(''); setSplitPayment(false); setPayments([{ method: 'pix', amount: 0 }]); setCardFeeOn(false); setMoeda('BRL');
    setCardFeePctOverride(null);
    setDeliveryCity(''); setDeliveryBairro(''); setDeliveryStreet(''); setDeliveryNum(''); setDeliveryComp(''); setFeeOverride(null);
    localStorage.removeItem(PDV_STORAGE_KEY);
    if (pending?.pages?.length) {
      fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pending.orderId, printed: true }) }).catch(() => {});
      for (const p of pending.pages) {
        fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: p, printer: 'Padrao' }) }).catch(() => {});
      }
      printReceiptText(pending.pages);
    }
    if (sale?.order) {
      showToast(`PIX confirmado — venda #${sale.order.number} finalizada: ${BRL(sale.order.total)}`, 'success', 6000);
    }
  };

  const cancelPixSale = async () => {
    const sale = pixSale;
    if (!sale?.order?.id) { setPixSale(null); return; }
    setPixSale(null);
    pixPrintRef.current = null;
    await fetch('/api/pix', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: sale.order.id, action: 'cancel' }),
    }).catch(() => {});
    showToast('Cobrança PIX cancelada — a venda não foi finalizada', 'warning', 5000);
  };
  // Cliente desistiu do PIX com o QR na tela: cancela a cobranca e fecha a mesma
  // venda no metodo escolhido (o servidor troca o pagamento, lanca no caixa e
  // recalcula a taxa do cartao). Devolve false quando nao deu, para o modal
  // continuar aberto mostrando o motivo.
  const switchPixSale = async (method: string) => {
    const sale = pixSale;
    if (!sale?.order?.id) return false;
    const r = await fetch('/api/pix', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: sale.order.id, action: 'switch', payment: method }),
    }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) {
      showToast(r?.error || 'Nao foi possivel trocar a forma de pagamento', 'error', 7000);
      return false;
    }
    const pending = pixPrintRef.current;
    pixPrintRef.current = null;
    setPixSale(null);
    setCart([]); setOrderNote(''); setClient(''); setClientPhone(''); setClientCpf(''); setChangeFor(0); setTrocoPix(false); setSelectedTable(''); setSplitPayment(false); setPayments([{ method: 'pix', amount: 0 }]); setCardFeeOn(false); setMoeda('BRL');
    setCardFeePctOverride(null);
    setDeliveryCity(''); setDeliveryBairro(''); setDeliveryStreet(''); setDeliveryNum(''); setDeliveryComp(''); setFeeOverride(null);
    localStorage.removeItem(PDV_STORAGE_KEY);
    let pages = pending?.pages || [];
    if (pending?.base) {
      const base = {
        ...pending.base,
        payment: method,
        total: Number(r.total),
        cardFee: Number(r.cardFee || 0),
        cardFeeLabel: Number(r.cardFee) > 0 ? `Taxa cartao ${String(r.pct).replace('.', ',')}%` : '',
        changeFor: undefined,
      };
      const comanda = receiptText(base);
      pages = [comanda, comanda];
    }
    if (pages.length) {
      fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sale.order.id, printed: true }) }).catch(() => {});
      for (const p of pages) {
        fetch('/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: p, printer: 'Padrao' }) }).catch(() => {});
      }
      printReceiptText(pages, '80mm', { orderId: sale.order.number });
    }
    const label = method === 'dinheiro' ? 'Dinheiro' : method === 'credito' ? 'Credito' : 'Debito';
    showToast(`Venda #${sale.order.number} finalizada em ${label}: ${BRL(Number(r.total))}`, 'success', 6000);
    return true;
  };

  const availableTables = tables.filter((t: any) => t.status === 'livre');
  const cities = Object.keys(deliveryZones);
  const bairros = deliveryCity ? deliveryZones[deliveryCity] || [] : [];

  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5" style={{ background: '#1a1520', color: '#f0e8e0' }}>
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>
            <ShoppingBag size={24} className="text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-white">PDV</h1>
            <p className="text-xs text-gray-500">Balcão / Mesa / Retirada / Entrega</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowReceive(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-full transition-all hover:brightness-110 active:scale-95"
            style={{ background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.3)', color: '#4ade80' }}>
            <Wallet size={16} />
            <span className="text-xs font-bold">Receber</span>
          </button>
          {cart.length > 0 && (
            <div className="flex items-center gap-2 px-4 py-2 rounded-full" style={{ background: 'rgba(225,29,72,0.15)' }}>
              <ShoppingBag size={16} className="text-rose-400" />
              <span className="text-sm font-bold text-rose-400">{itemCount} {itemCount === 1 ? 'item' : 'itens'}</span>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-5">
        {/* Left: Products */}
        <div className="flex-1 min-w-0">
          {/* Search */}
          <div className="relative mb-4">
            <Search size={20} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar produto..."
              className="w-full pl-12 pr-4 py-4 rounded-xl text-lg outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50 focus:shadow-[0_0_0_2px_rgba(225,29,72,0.15)]"
              style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
          </div>

          {/* Categories - scrollable with arrows */}
          <div className="relative mb-5">
            <button onClick={() => scrollCats(-1)} aria-label="Categorias anteriores"
              className="absolute left-0 top-0 bottom-0 z-10 w-9 flex items-center justify-center rounded-lg transition-all duration-200 hover:bg-white/10"
              style={{ background: 'rgba(26,21,32,0.92)', opacity: cats.edges.left ? 1 : 0, pointerEvents: cats.edges.left ? 'auto' : 'none' }}>
              <ChevronLeft size={20} className="text-gray-400" />
            </button>
            <div ref={cats.ref}
              {...cats.railHandlers}
              className="flex gap-2 overflow-x-auto scrollbar-hide px-10 pb-1 cursor-grab active:cursor-grabbing select-none"
              style={{ touchAction: 'pan-x' }}>
              <button onClick={() => setCat('all')}
                className="flex-shrink-0 px-6 py-3 rounded-full text-base font-bold chip-hover whitespace-nowrap"
                style={cat === 'all'
                  ? { background: 'linear-gradient(135deg, #e11d48, #be123c)', color: '#fff', boxShadow: '0 2px 12px rgba(225,29,72,0.3)' }
                  : { background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                Todas
              </button>
              {menu.categories.map((c: any) => {
                const count = menu.products.filter((p: any) => p.categoryId === c.id).length;
                return (
                  <button key={c.id} onClick={() => setCat(c.id)}
                    className="flex-shrink-0 px-6 py-3 rounded-full text-base font-bold chip-hover whitespace-nowrap"
                    style={cat === c.id
                      ? { background: 'linear-gradient(135deg, #e11d48, #be123c)', color: '#fff', boxShadow: '0 2px 12px rgba(225,29,72,0.3)' }
                      : { background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                    {c.name} <span className="ml-1 opacity-50">{count}</span>
                  </button>
                );
              })}
            </div>
            <button onClick={() => scrollCats(1)} aria-label="Próximas categorias"
              className="absolute right-0 top-0 bottom-0 z-10 w-9 flex items-center justify-center rounded-lg transition-all duration-200 hover:bg-white/10"
              style={{ background: 'rgba(26,21,32,0.92)', opacity: cats.edges.right ? 1 : 0, pointerEvents: cats.edges.right ? 'auto' : 'none' }}>
              <ChevronRight size={20} className="text-gray-400" />
            </button>
          </div>

          {/* Products Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {products.map((p: any) => {
              const inCart = cart.find(c => c.productId === p.id);
              const justAdded = lastAdded === p.id;
              const hiddenFromMenu = !!p.hiddenFromMenu;
              return (
                <button key={p.id} disabled={!p.available} onClick={() => quickAdd(p)}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setCtxProduct(p); setCtxPos({ x: e.clientX, y: e.clientY }); }}
                  title={hiddenFromMenu ? 'Oculto no cardápio — clique direito para mostrar' : 'Clique direito para ocultar do cardápio'}
                  className="relative text-left rounded-2xl overflow-hidden pdv-hover disabled:opacity-30 disabled:cursor-not-allowed"
                  style={{
                    background: justAdded ? 'rgba(225,29,72,0.12)' : inCart ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.03)',
                    border: hiddenFromMenu
                      ? '1px solid rgba(239,68,68,0.7)'
                      : justAdded ? '1px solid rgba(225,29,72,0.4)' : inCart ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(255,255,255,0.06)',
                    boxShadow: hiddenFromMenu ? '0 0 0 1px rgba(239,68,68,0.14), 0 6px 18px rgba(239,68,68,0.10)' : undefined,
                    animation: justAdded ? 'cardPulse 0.4s ease' : undefined,
                  }}>
                  {hiddenFromMenu && (
                    <span className="absolute top-1.5 left-1.5 z-10 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-black text-white"
                      style={{ background: '#dc2626', boxShadow: '0 2px 8px rgba(220,38,38,0.5)' }}>
                      <EyeOff size={10} /> Oculto
                    </span>
                  )}
                  {/* Image */}
                  <div className="w-full h-20 overflow-hidden" style={{ background: 'rgba(255,255,255,0.03)' }}>
                    {p.photoUrl
                      ? <img src={p.photoUrl} alt="" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
                      : <div className="w-full h-full flex items-center justify-center text-gray-700"><Utensils size={22} /></div>}
                  </div>
                  {/* Info */}
                  <div className="p-3">
                    {inCart && (
                      <div className="absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center text-xs font-black text-white" style={{ background: '#e11d48' }}>
                        {inCart.qty}
                      </div>
                    )}
                    <p className="text-sm font-bold text-white leading-tight truncate">{p.name}</p>
                    <p className="text-sm font-black mt-1" style={{ color: p.promoPrice ? '#22c55e' : '#d4a574' }}>
                      {BRL(p.promoPrice ?? p.price)}
                    </p>
                    {p.promoPrice && <p className="text-[10px] line-through text-gray-600">{BRL(p.price)}</p>}
                    {p.groups?.length > 0 && (
                      <p className="text-[10px] text-rose-400 mt-1 font-bold">+ adicionais</p>
                    )}
                  </div>
                </button>
              );
            })}
            {products.length === 0 && (
              <div className="col-span-full flex flex-col items-center justify-center py-12 text-gray-500">
                <Package size={28} className="mb-2 opacity-30" />
                <p className="text-xs">Nenhum produto encontrado</p>
              </div>
            )}
          </div>
        </div>

        {/* Right: Cart */}
        <div className="w-full lg:w-[420px] xl:w-[460px] flex-shrink-0">
          <div className="rounded-2xl lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:flex lg:flex-col" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
            {/* Cart Header */}
            <div className="shrink-0 px-5 py-4 flex items-center justify-between rounded-t-2xl" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
              <div className="flex items-center gap-2.5">
                <ShoppingBag size={20} className="text-rose-400" />
                <span className="text-lg font-bold text-white">Venda</span>
              </div>
              {cart.length > 0 && (
                <button onClick={() => { setCart([]); setOrderNote(''); setClient(''); setClientPhone(''); setClientCpf(''); setChangeFor(0); setTrocoPix(false); setSelectedTable(''); setDeliveryCity(''); setDeliveryBairro(''); setDeliveryStreet(''); setDeliveryNum(''); setDeliveryComp(''); setFeeOverride(null); localStorage.removeItem(PDV_STORAGE_KEY); }} className="text-xs text-gray-500 hover:text-red-400 hover:scale-105 transition-all duration-200">Limpar</button>
              )}
            </div>

            {/* Scrollable body */}
            <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto scrollbar-hide">
            {/* Cart Items */}
            <div>
              {cart.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-gray-500">
                  <ShoppingBag size={28} className="mb-2 opacity-30" />
                  <p className="text-sm">Carrinho vazio</p>
                  <p className="text-xs text-gray-600 mt-0.5">Toque num produto</p>
                </div>
              ) : (
                <div className="p-2 space-y-1.5">
                  {cart.map((item, idx) => (
                    <ItemCard key={item.id} qty={item.qty} name={item.name} unitPrice={item.unitPrice} addons={item.addons || []} note={item.note || ''}>
                      <div className="flex items-center gap-1 rounded-xl shrink-0" style={{ background: 'rgba(255,255,255,0.06)', padding: 2 }}>
                        <button onClick={() => updateQty(item.id, -1)} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-white/10 transition-all duration-200">
                          <Minus size={14} className="text-gray-400" />
                        </button>
                        <span className="text-sm font-bold text-white w-7 text-center">{item.qty}</span>
                        <button onClick={() => updateQty(item.id, 1)} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-white/10 transition-all duration-200">
                          <Plus size={14} className="text-gray-400" />
                        </button>
                      </div>
                      <span className="text-xs text-gray-500">{BRL(item.unitPrice)} un.</span>
                      <button onClick={() => setEditNoteIdx(idx)} className="ml-auto flex items-center gap-1 text-xs text-gray-500 hover:text-rose-400 transition-all duration-200">
                        <StickyNote size={12} />
                        {item.note ? <span>editar obs</span> : <span>obs</span>}
                      </button>
                      <button onClick={() => removeFromCart(item.id)} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-red-500/20 transition-all duration-200">
                        <X size={13} className="text-gray-500" />
                      </button>
                    </ItemCard>
                  ))}
                </div>
              )}
            </div>

            {cart.length > 0 && (
              <>
                <div className="mx-4" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }} />

                {/* Type */}
                <div className="px-4 pt-4">
                  <p className="text-sm uppercase tracking-wider text-gray-500 font-bold mb-2">Tipo</p>
                  <div className="grid grid-cols-4 gap-2">
                    {TYPE_OPTIONS.map((t) => (
                      <button key={t.id} onClick={() => { setType(t.id); setShowAddress(t.id === 'entrega'); }}
                        className="flex flex-col items-center gap-1 py-4 rounded-xl text-sm font-bold pdv-btn-hover"
                        style={type === t.id
                          ? { background: 'rgba(225,29,72,0.15)', color: '#fb7185', border: '1px solid rgba(225,29,72,0.3)' }
                          : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Table Selection */}
                {type === 'mesa' && (
                  <div className="px-4 pt-4">
                    <p className="text-xs uppercase tracking-wider text-gray-500 font-bold mb-2 flex items-center gap-1"><Table2 size={13} /> Selecionar Mesa</p>
                    <div className="grid grid-cols-4 gap-2">
                      {availableTables.map((t: any) => (
                        <button key={t.id} onClick={() => setSelectedTable(t.id)}
                          className="py-2.5 rounded-xl text-xs font-bold pdv-btn-hover"
                          style={selectedTable === t.id
                            ? { background: 'rgba(225,29,72,0.15)', color: '#fb7185', border: '1px solid rgba(225,29,72,0.3)' }
                            : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
                          {t.number}
                        </button>
                      ))}
                      {availableTables.length === 0 && <p className="col-span-full text-[10px] text-gray-500 text-center py-2">Nenhuma mesa livre</p>}
                    </div>
                  </div>
                )}

                {/* Delivery Address */}
                {type === 'entrega' && (
                  <div className="px-4 pt-4">
                    <button onClick={() => setShowAddress(!showAddress)} className="flex items-center gap-2 text-xs uppercase tracking-wider text-gray-500 font-bold mb-2 hover:text-rose-400 transition-colors">
                      <MapPin size={13} /> Endereço de entrega {deliveryBairro && <span className="text-green-400 normal-case tracking-normal">· {deliveryBairro} ({BRL(deliveryFee)})</span>}
                    </button>
                    {showAddress && (
                      <div className="space-y-2 pb-2">
                        <select value={deliveryCity} onChange={(e) => { setDeliveryCity(e.target.value); setDeliveryBairro(''); setFeeOverride(null); }}
                          className="w-full px-3 py-2.5 rounded-xl text-sm outline-none transition-all duration-200 hover:border-white/20" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }}>
                          <option value="">Cidade</option>
                          {cities.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                        {deliveryCity && (
                          <select value={deliveryBairro} onChange={(e) => { setDeliveryBairro(e.target.value); setFeeOverride(null); }}
                            className="w-full px-3 py-2.5 rounded-xl text-sm outline-none transition-all duration-200 hover:border-white/20" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }}>
                            <option value="">Bairro</option>
                            {bairros.map(b => <option key={b.name} value={b.name}>{b.name} — {BRL(b.fee)}</option>)}
                          </select>
                        )}
                        <div className="flex gap-2">
                          <input value={deliveryStreet} onChange={(e) => setDeliveryStreet(e.target.value)} placeholder="Rua" className="flex-1 px-3 py-2.5 rounded-xl text-sm outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                          <input value={deliveryNum} onChange={(e) => setDeliveryNum(e.target.value)} placeholder="Nº" className="w-20 px-3 py-2.5 rounded-xl text-sm outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                        </div>
                        <div className="flex gap-2">
                          <input value={deliveryComp} onChange={(e) => setDeliveryComp(e.target.value)} placeholder="Complemento" className="w-full px-3 py-2.5 rounded-xl text-sm outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Payment */}
                <div className="px-4 pt-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm uppercase tracking-wider text-gray-500 font-bold">Pagamento</p>
                    {!emAberto && (
                      <button onClick={() => { setSplitPayment(!splitPayment); if (!splitPayment) setPayments([{ method: payment, amount: total }]); }}
                        className="text-xs font-bold pdv-btn-hover px-3 py-1.5 rounded-lg" style={{ color: splitPayment ? '#fb7185' : '#6b7280' }}>
                        {splitPayment ? '✕ Dividir' : '÷ Dividir conta'}
                      </button>
                    )}
                  </div>
                  {!splitPayment ? (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        {PAYMENT_OPTIONS.map((p) => {
                          const Icon = p.icon;
                          return (
                            <button key={p.id} onClick={() => { setPayment(p.id); if (p.id !== 'credito' && p.id !== 'debito') setCardFeeOn(false); }}
                              className="flex items-center gap-2 px-4 py-4 rounded-xl text-base font-bold pdv-btn-hover"
                              style={payment === p.id
                                ? { background: `${p.color}15`, color: p.color, border: `1px solid ${p.color}40` }
                                : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
                              <Icon size={17} />{p.label}
                            </button>
                          );
                        })}
                        {type !== 'entrega' && (
                          <button onClick={() => { setPayment(emAberto ? 'pix' : 'em_aberto'); setSplitPayment(false); setCardFeeOn(false); }}
                            title="Criar o pedido sem pagamento: fica em A Receber até alguém receber"
                            className="col-span-2 flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-bold pdv-btn-hover"
                            style={emAberto
                              ? { background: 'rgba(234,179,8,0.15)', color: '#facc15', border: '1px solid rgba(234,179,8,0.4)' }
                              : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px dashed rgba(255,255,255,0.14)' }}>
                            <Clock size={16} />
                            {emAberto ? 'Pagamento em aberto — receber depois' : 'Deixar pagamento em aberto'}
                          </button>
                        )}
                      </div>
                      {emAberto && (
                        <p className="mt-2 text-[10px] leading-snug text-gray-500">
                          O pedido entra na cozinha normal, mas <b style={{ color: '#facc15' }}>não entra no caixa</b> até o pagamento ser recebido.
                        </p>
                      )}
                      {cardFeePct > 0 && (
                        <button onClick={() => setCardFeeOn(!cardFeeOn)}
                          className="mt-2 w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold transition-all duration-200"
                          style={cardFeeOn
                            ? { background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', color: '#f59e0b' }
                            : { background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', color: '#9ca3af' }}>
                          <span className="flex items-center gap-2">
                            <span className="w-4 h-4 rounded flex items-center justify-center" style={{ border: `1px solid ${cardFeeOn ? '#f59e0b' : '#6b7280'}`, background: cardFeeOn ? '#f59e0b' : 'transparent', color: '#1a1520' }}>
                              {cardFeeOn && <span className="text-[10px] font-black leading-none">✓</span>}
                            </span>
                            Cobrar taxa do cartão ({String(cardFeePct).replace('.', ',')}%)
                          </span>
                          <span className="tabular-nums">+{BRL(Math.round((sub + deliveryFee) * cardFeePct) / 100)}</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2">
                      {payments.map((pmt, idx) => {
                        const opt = PAYMENT_OPTIONS.find(o => o.id === pmt.method);
                        return (
                          <div key={idx} className="flex items-center gap-2">
                            <select value={pmt.method} onChange={(e) => {
                              const np = [...payments]; np[idx] = { ...np[idx], method: e.target.value }; setPayments(np);
                            }} className="w-32 px-2 py-2.5 rounded-xl text-xs font-bold outline-none transition-all duration-200 hover:border-white/20" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }}>
                              {PAYMENT_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                            </select>
                            <div className="relative flex-1">
                              <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-500">R$</span>
                              <input type="number" value={pmt.amount || ''} onChange={(e) => {
                                const np = [...payments]; np[idx] = { ...np[idx], amount: Number(e.target.value) }; setPayments(np);
                              }} placeholder="0,00" className="w-full pl-7 pr-2 py-2.5 rounded-xl text-xs font-bold outline-none" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                            </div>
                            {payments.length > 1 && (
                              <button onClick={() => setPayments(payments.filter((_, i) => i !== idx))} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-red-500/20 transition-all duration-200">
                                <X size={14} className="text-gray-500" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <div className="flex items-center justify-between">
                        <button onClick={() => {
                          const remaining = total - payments.reduce((s, p) => s + p.amount, 0);
                          const methods = ['pix', 'dinheiro', 'debito', 'credito'];
                          const nextMethod = methods[payments.length % methods.length];
                          setPayments([...payments, { method: nextMethod, amount: Math.max(0, Math.round(remaining * 100) / 100) }]);
                        }} className="text-xs font-bold text-rose-400 hover:text-rose-300 hover:scale-105 transition-all duration-200">+ Adicionar forma</button>
                        {payments.length > 0 && (
                          <p className="text-xs font-bold" style={{ color: payments.reduce((s, p) => s + p.amount, 0) >= total ? '#22c55e' : '#fb7185' }}>
                            {BRL(payments.reduce((s, p) => s + p.amount, 0))} / {BRL(total)}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                  {temDinheiro && !emAberto && (
                    <div className="mt-2">
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setMoeda('BRL')} aria-pressed={!emPesos} title="Receber em reais"
                          className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-black pdv-btn-hover transition-all"
                          style={!emPesos
                            ? { background: '#ffffff', color: '#0a0a0a', boxShadow: '0 2px 12px rgba(255,255,255,0.25)' }
                            : { background: 'rgba(255,255,255,0.05)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                          <BandeiraBrasil /> Real (R$)
                        </button>
                        <button type="button" onClick={() => setMoeda('UYU')} aria-pressed={emPesos} title={`Receber em pesos uruguaios (1 R$ = ${uyuPorReal} $U)`}
                          className="flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-black pdv-btn-hover transition-all"
                          style={emPesos
                            ? { background: '#ffffff', color: '#0a0a0a', boxShadow: '0 2px 12px rgba(255,255,255,0.25)' }
                            : { background: 'rgba(255,255,255,0.05)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                          <BandeiraUruguai /> Pesos ($U)
                        </button>
                      </div>
                      {emPesos && (
                        <p className="mt-1.5 text-[10px] text-center" style={{ color: '#7dd3fc' }}>
                          Recebendo em pesos: {formatarMoeda(total, 'UYU', uyuPorReal)} · câmbio 1 R$ = {uyuPorReal} $U
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Troco */}
                {((payment === 'dinheiro' && !splitPayment) || (splitPayment && payments.some(p => p.method === 'dinheiro'))) && (
                  <div className="px-4 pt-4">
                    <p className="text-xs uppercase tracking-wider text-gray-500 font-bold mb-2">
                      Troco {emPesos && <span className="normal-case tracking-normal" style={{ color: '#7dd3fc' }}>· recebido em pesos</span>}
                    </p>
                    <div className="flex gap-2 items-center">
                      <div className="relative flex-1">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">{emPesos ? '$U' : 'R$'}</span>
                        <input type="number" value={changeFor || ''} onChange={(e) => setChangeFor(Number(e.target.value))} placeholder={emPesos ? 'Valor recebido em pesos' : 'Valor recebido'}
                          className="w-full pl-9 pr-3 py-3 rounded-xl text-sm outline-none" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                      </div>
                      {changeFor > 0 && (
                        <div className="text-right">
                          <p className="text-xs text-gray-500">Troco</p>
                          <p className="text-base font-black text-green-400">{formatarMoeda(troco, emPesos ? 'UYU' : 'BRL', uyuPorReal)}</p>
                          {emPesos && <p className="text-[10px] text-gray-500">{BRL(troco)}</p>}
                        </div>
                      )}
                    </div>
                    {troco > 0 && (
                      <button type="button" onClick={() => setTrocoPix((v) => !v)}
                        title="Enviar o troco pelo PIX: o dinheiro recebido fica na gaveta"
                        className="mt-2 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold transition-all hover:brightness-110 active:scale-[0.99]"
                        style={trocoPix
                          ? { background: 'rgba(245,158,11,0.18)', color: '#fbbf24', border: '1px solid rgba(245,158,11,0.45)' }
                          : { background: 'rgba(255,255,255,0.04)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.08)' }}>
                        <HandCoins size={14} />
                        {trocoPix ? `Troco de ${BRL(troco)} sai do PIX e fica na gaveta` : `Troco em PIX (−${BRL(troco)} do PIX)`}
                      </button>
                    )}
                  </div>
                )}

                {/* Client + Note */}
                <div className="px-4 pt-4 space-y-2">
                  <div className="relative">
                    <input value={client} onChange={(e) => { setClient(e.target.value); setShowSuggestions(true); }} onFocus={() => { setShowSuggestions(true); loadCustomers(); }} onBlur={() => setTimeout(() => setShowSuggestions(false), 200)} placeholder="Cliente (opcional)"
                      className="w-full px-3 py-3.5 rounded-xl text-base outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                    {showSuggestions && (() => {
                      const q = client.trim();
                      const qn = norm(q);
                      const qd = q.replace(/\D/g, '');
                      // ignora acento/maiúscula e ordena: quem começa com o que foi
                      // digitado primeiro, depois por último pedido
                      const filtered = customers
                        .map((c: any) => ({
                          c, n: norm(c.name), p: String(c.phone || '').replace(/\D/g, ''),
                          aliases: Array.isArray(c.aliases) ? c.aliases : [],
                          na: (Array.isArray(c.aliases) ? c.aliases : []).map((x: string) => norm(x)),
                        }))
                        .map((x: any) => {
                          const matchedAlias = qn ? x.aliases.find((a: string, i: number) => x.na[i].includes(qn) && !x.n.includes(qn)) : null;
                          return { ...x, matchedAlias };
                        })
                        .filter(({ n, p, na }: any) => !qn || n.includes(qn) || na.some((a: string) => a.includes(qn)) || (qd.length >= 3 && p.includes(qd)))
                        .sort((a: any, b: any) => {
                          if (!qn) return (b.c.lastOrder || 0) - (a.c.lastOrder || 0);
                          const rank = (x: any) => {
                            const all = [x.n, ...x.na];
                            if (all.some((t: string) => t.startsWith(qn))) return 0;
                            if (all.some((t: string) => t.split(/\s+/).some((w: string) => w.startsWith(qn)))) return 1;
                            return 2;
                          };
                          const ra = rank(a); const rb = rank(b);
                          if (ra !== rb) return ra - rb;
                          return (b.c.lastOrder || 0) - (a.c.lastOrder || 0);
                        })
                        .slice(0, 15);
                      if (filtered.length === 0) return null;
                      return (
                        <div className="absolute left-0 right-0 bottom-full mb-1 z-50 rounded-xl overflow-hidden shadow-2xl overflow-y-auto" style={{ background: '#1e1828', border: '1px solid rgba(255,255,255,0.12)', maxHeight: '280px' }}>
                          {q === '' && <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider font-bold text-gray-500">Clientes salvos ({filtered.length})</div>}
                          {filtered.map(({ c, matchedAlias }: any) => (
                            <button key={c.id} onMouseDown={() => {
                              setClient(c.name);
                              setClientPhone(maskPhone(c.phone || ''));
                              setClientCpf(maskCpf(c.cpf || ''));
                              const junkAddr = /^\s*(retirada|consumo|balcao|pdv)/i;
                              // monta o endereço com os dados do cliente; se rua/número
                              // estiverem vazios (cadastros antigos), aproveita o texto do
                              // endereço do último pedido dele
                              const pedacos: string[] = [];
                              for (const v of [c.street, c.number, c.complement, c.district]) {
                                if (v && !junkAddr.test(String(v))) pedacos.push(String(v).trim());
                              }
                              const p = parseAddress(pedacos.join(', ') || String(c.lastAddress || ''), zonasEndereco);
                              if (p.street) setDeliveryStreet(p.street);
                              if (p.number) setDeliveryNum(p.number);
                              if (p.complement) setDeliveryComp(p.complement);
                              let bairro = '';
                              let cidade = '';
                              if (c.district) {
                                const raw = String(c.district);
                                const hasComma = raw.includes(',');
                                bairro = (hasComma ? raw.slice(0, raw.lastIndexOf(',')) : raw).trim();
                                cidade = (hasComma ? raw.slice(raw.lastIndexOf(',') + 1) : '').trim();
                              }
                              const bairroConhecido = !!bairro && Object.keys(deliveryZones).some((ci) => (deliveryZones[ci] || []).some((z) => z.name === bairro));
                              if (!bairroConhecido) {
                                if (p.district) bairro = p.district;
                                if (p.city) cidade = p.city;
                              }
                              let cidadeFinal: string | undefined;
                              if (cidade && (deliveryZones[cidade] || []).some((z) => z.name === bairro)) cidadeFinal = cidade;
                              else if (deliveryCity && (deliveryZones[deliveryCity] || []).some((z) => z.name === bairro)) cidadeFinal = deliveryCity;
                              else cidadeFinal = Object.keys(deliveryZones).find((ci) => (deliveryZones[ci] || []).some((z) => z.name === bairro));
                              if (cidadeFinal && bairro) {
                                if (cidadeFinal !== deliveryCity) setDeliveryCity(cidadeFinal);
                                setDeliveryBairro(bairro);
                                setFeeOverride(null);
                              }
                              if (type === 'entrega') setShowAddress(true);
                              setShowSuggestions(false);
                            }} className="w-full px-3 py-3.5 text-left text-base hover:bg-white/10 transition-all duration-150 flex items-center justify-between gap-3" style={{ color: '#f0e8e0' }}>
                              <span className="min-w-0">
                                <span className="font-bold block truncate">{c.name}</span>
                                {matchedAlias && <span className="text-[11px] text-rose-300/70 block truncate">{matchedAlias}</span>}
                                {(() => { const parts = [c.street, c.number && `nº ${c.number}`, c.district].filter((v: any) => v && !/^\s*(retirada|consumo|balcao|pdv)/i.test(String(v))); const txt = parts.length ? parts.join(', ') : String(c.lastAddress || '').trim(); return txt ? <span className="text-[11px] text-gray-600 block truncate">{txt}</span> : null; })()}
                              </span>
                              <span className="text-sm text-gray-500 shrink-0">{c.phone}</span>
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                  <input value={clientCpf} onChange={(e) => setClientCpf(maskCpf(e.target.value))} placeholder="CPF ou CNPJ (opcional — para emitir a nota)" maxLength={18}
                    className="w-full px-3 py-3.5 rounded-xl text-base outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                  <input value={clientPhone} onChange={(e) => setClientPhone(maskPhone(e.target.value))} placeholder="Telefone (ex: 55 99999-9999 ou +598 99 123 456)" inputMode="tel" maxLength={20}
                    className="w-full px-3 py-3.5 rounded-xl text-base outline-none transition-all duration-200 hover:border-white/20 focus:border-rose-500/50" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                </div>
              </>
            )}
            </div>

            {/* Totals + Finish */}
            {cart.length > 0 && (
              <div className="shrink-0 p-4 rounded-b-2xl" style={{ borderTop: '1px solid rgba(255,255,255,0.06)', background: 'rgba(0,0,0,0.15)' }}>
                <div className="space-y-2 mb-3">
                  <div className="flex justify-between text-base text-gray-400"><span>Subtotal</span><span>{BRL(sub)}</span></div>
                  {!splitPayment && cardFeePctBase > 0 && (
                    <div className="flex items-center justify-between text-base font-bold" style={{ color: '#f59e0b' }}>
                      <span>
                        Taxa cartão
                        {cardFeePctOverride !== null && cardFeePctOverride !== cardFeePctBase && (
                          <span className="ml-1 text-[11px] font-bold" style={{ color: '#f59e0b' }}>editada</span>
                        )}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <input type="text" inputMode="decimal" value={cardFeeInput} title="Taxa do cartão em % — pode ajustar na mão"
                          onChange={(e) => {
                            const raw = e.target.value.replace(',', '.');
                            setCardFeeInput(e.target.value);
                            if (raw === '' || /^\d{0,3}(\.\d{0,2})?$/.test(raw)) {
                              const v = raw === '' ? 0 : Math.min(100, Math.max(0, parseFee(raw)));
                              setCardFeePctOverride(v);
                              if (v > 0) setCardFeeOn(true);
                            }
                          }}
                          onFocus={() => { cardFeeFocused.current = true; }}
                          onBlur={() => {
                            cardFeeFocused.current = false;
                            const finalPct = cardFeeInput.trim() === '' ? 0 : Math.min(100, Math.max(0, parseFee(cardFeeInput)));
                            setCardFeePctOverride(finalPct === cardFeePctBase ? null : finalPct);
                            setCardFeeInput(String(finalPct).replace('.', ','));
                            if (finalPct > 0) setCardFeeOn(true);
                          }}
                          className="w-16 px-2.5 py-1.5 rounded-lg text-right text-base font-bold outline-none focus:border-amber-400/50 transition-colors" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                        <span className="text-sm">%</span>
                        <span className="tabular-nums w-20 text-right">{BRL(cardFee)}</span>
                        {cardFeePctOverride !== null && (
                          <button onClick={() => setCardFeePctOverride(null)} title="Voltar ao percentual padrão" className="text-sm text-gray-500 hover:text-white transition-colors">↺</button>
                        )}
                      </div>
                    </div>
                  )}
                  {type === 'entrega' && (
                    <div className="flex items-center justify-between text-base text-gray-400">
                      <span>Taxa entrega {feeOverride !== null && feeOverride !== zoneFee && <span className="text-[11px] font-bold" style={{ color: '#f59e0b' }}>editada</span>}</span>
                      <div className="flex items-center gap-1.5">
                        <input type="text" inputMode="decimal" value={feeInput} title="Motoboy cobra outro valor? Digite a taxa aqui"
                          onChange={(e) => {
                            const raw = e.target.value.replace(',', '.');
                            setFeeInput(e.target.value);
                            if (raw === '' || /^\d{0,4}(\.\d{0,2})?$/.test(raw)) setFeeOverride(raw === '' ? null : Math.max(0, parseFee(raw)));
                          }}
                          onFocus={() => { feeFocused.current = true; }}
                          onBlur={() => {
                            feeFocused.current = false;
                            const finalFee = feeInput.trim() === '' ? zoneFee : parseFee(feeInput);
                            setFeeOverride(finalFee === zoneFee ? null : finalFee);
                            setFeeInput(String(finalFee));
                          }}
                          className="w-24 px-2.5 py-1.5 rounded-lg text-right text-base font-bold outline-none focus:border-amber-400/50 transition-colors" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
                        {feeOverride !== null && feeOverride !== zoneFee && (
                          <button onClick={() => setFeeOverride(null)} title={`Voltar à taxa da zona (${BRL(zoneFee)})`} className="text-sm text-gray-500 hover:text-white transition-colors">↺</button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between mb-4">
                  <span className="text-2xl font-black text-white">Total</span>
                  <div className="text-right">
                    <span className="block text-2xl font-black text-white">{BRL(total)}</span>
                    {emPesos && <span className="block text-xs font-bold" style={{ color: '#7dd3fc' }}>{formatarMoeda(total, 'UYU', uyuPorReal)}</span>}
                  </div>
                </div>
                <button onClick={() => (pixAutoHere ? startPix(total) : finish(true))}
                  disabled={!cart.length || finishing || (type === 'mesa' && !selectedTable) || (type === 'entrega' && (!deliveryCity || !deliveryBairro))}
                  className="w-full py-4 rounded-xl text-base font-bold text-white disabled:opacity-30 disabled:cursor-not-allowed pdv-btn-hover"
                  style={emAberto
                    ? { background: 'linear-gradient(135deg, #ca8a04, #a16207)', boxShadow: '0 4px 20px rgba(202,138,4,0.3)' }
                    : { background: 'linear-gradient(135deg, #e11d48, #be123c)', boxShadow: '0 4px 20px rgba(225,29,72,0.3)' }}>
                  {finishing ? 'Finalizando...' : emAberto ? 'Finalizar em aberto (a receber)' : pixAutoHere ? 'Gerar QR Code PIX' : 'Finalizar + Imprimir'}
                </button>
                {pixAutoHere && (
                  <>
                    <button onClick={() => finish(false)}
                      disabled={!cart.length || finishing || (type === 'mesa' && !selectedTable) || (type === 'entrega' && (!deliveryCity || !deliveryBairro))}
                      className="w-full mt-2 py-3 rounded-xl text-sm font-bold disabled:opacity-30 disabled:cursor-not-allowed pdv-btn-hover"
                      style={{ background: 'rgba(255,255,255,0.05)', color: '#d1d5db', border: '1px solid rgba(255,255,255,0.1)' }}>
                      Só finalizar o pedido
                    </button>
                    <p className="text-[10px] text-center text-gray-500 mt-2 leading-snug">
                      <b style={{ color: '#fb7185' }}>Gerar QR:</b>{' '}
                      {pixAutoOn
                        ? <>abre na tela{saleTableLabel ? ` para a ${saleTableLabel}` : ''} — o cliente escaneia e a comanda imprime quando o banco confirmar.</>
                        : <>mostra o QR na chave da loja (sem taxa) — você confirma o recebimento e a comanda imprime.</>}{' '}
                      <b style={{ color: '#9ca3af' }}>Só finalizar:</b> registra a venda na hora, sem cobrança automática (PIX por fora).
                    </p>
                  </>
                )}
                {splitPayment && pixPartAmount > 0 && (
                  <>
                    <button onClick={() => startPix(pixPartAmount, true)}
                      disabled={!cart.length || finishing || (type === 'mesa' && !selectedTable) || (type === 'entrega' && (!deliveryCity || !deliveryBairro))}
                      className="w-full mt-2 py-3 rounded-xl text-sm font-bold disabled:opacity-30 disabled:cursor-not-allowed pdv-btn-hover"
                      style={{ background: 'rgba(34,197,94,0.1)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.3)' }}>
                      QR PIX da parte ({BRL(pixPartAmount)})
                    </button>
                    <p className="text-[10px] text-center text-gray-500 mt-2 leading-snug">
                      Pagamento dividido: o QR cobra só a parte em PIX ({BRL(pixPartAmount)}); o restante você recebe na outra forma.
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modals */}
      {modalProduct && (
        <ProductModal product={modalProduct} allProducts={menu.products} onClose={() => setModalProduct(null)} onAdd={addToCartFromModal} />
      )}
      {editNoteIdx !== null && cart[editNoteIdx] && (
        <CartItemNoteModal item={cart[editNoteIdx]} onSave={(note) => updateNote(cart[editNoteIdx].id, note)} onClose={() => setEditNoteIdx(null)} />
      )}

      {showReceive && <PdvReceiveModal onClose={() => setShowReceive(false)} />}

      {/* PIX automatico: QR com valor, confirmacao pelo Mercado Pago */}
      {pixSale && <PixPdvModal sale={pixSale} cardFees={cardFees} onApproved={finishPixSale} onCancel={cancelPixSale} onSwitch={switchPixSale} />}

      {/* PIX na chave da loja (sem Mercado Pago): operador confirma e finaliza */}
      {pixStatic && (
        <PixStaticPdvModal
          sale={pixStatic}
          onConfirm={() => { setPixStatic(null); finish(false); }}
          onClose={() => setPixStatic(null)}
        />
      )}

      {/* Caixa fechado: a venda nao foi criada */}
      {cashWarn && (
        <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4 backdrop-blur-sm" onClick={() => setCashWarn(null)}>
          <div className="w-full max-w-sm rounded-2xl p-5" onClick={(e) => e.stopPropagation()}
            style={{ background: '#241016', border: '2px solid #ef4444', boxShadow: '0 20px 60px rgba(239,68,68,0.35)' }}>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(239,68,68,0.18)' }}>
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <h3 className="text-sm font-black text-white">Caixa fechado</h3>
                <p className="text-[10px] text-gray-400">A venda <b>não</b> foi finalizada</p>
              </div>
            </div>
            <p className="text-xs text-gray-300 mb-4">{cashWarn}</p>
            <div className="flex gap-2">
              <button onClick={() => setCashWarn(null)} className="flex-1 py-2.5 rounded-xl text-xs font-bold"
                style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}>Agora não</button>
              <a href="/admin/caixa" className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white text-center"
                style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>Abrir caixa</a>
            </div>
          </div>
        </div>
      )}

      {/* Clique direito no produto: ocultar/mostrar no cardápio */}
      {ctxProduct && (
        <div className="fixed inset-0 z-[65]" onMouseDown={() => setCtxProduct(null)} onContextMenu={(e) => e.preventDefault()}>
          <div className="absolute w-60 rounded-xl p-3"
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              left: Math.min(ctxPos.x, Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 248)),
              top: Math.min(ctxPos.y, Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 800) - 168)),
              background: '#241016',
              border: '1px solid rgba(239,68,68,0.45)',
              boxShadow: '0 18px 50px rgba(0,0,0,0.6)',
            }}>
            <p className="text-[9px] font-black uppercase tracking-widest text-red-400/80">Produto</p>
            <p className="text-sm font-black text-white truncate">{ctxProduct.name}</p>
            <p className="text-[10px] text-gray-400 mt-1 leading-snug">Some do cardápio público, mas continua aqui no PDV para venda manual.</p>
            <button onClick={toggleHiddenFromMenu}
              className="w-full mt-3 flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold text-white transition-all duration-200 hover:brightness-110 active:scale-[0.98]"
              style={{ background: ctxProduct.hiddenFromMenu ? '#16a34a' : '#dc2626' }}>
              {ctxProduct.hiddenFromMenu ? <Eye size={14} /> : <EyeOff size={14} />}
              {ctxProduct.hiddenFromMenu ? 'Mostrar no cardápio' : 'Ocultar do cardápio'}
            </button>
            <button onClick={() => setCtxProduct(null)}
              className="w-full mt-1.5 rounded-lg py-1.5 text-[11px] text-gray-400 hover:text-white transition-colors">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
