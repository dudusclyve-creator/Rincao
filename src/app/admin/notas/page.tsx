'use client';
import { useEffect, useMemo, useState } from 'react';
import { FileText, Copy, Check, ExternalLink, CalendarDays, Printer, X, CheckCircle2, XCircle, AlertTriangle, Clock, Hourglass, Wallet, RefreshCw, Search, CalendarX, MessageCircle, Image as ImageIcon } from 'lucide-react';
import { BRL, showToast, norm, openWhatsApp, notaWhatsText } from '@/lib/utils';
import { printDanfe, compartilharDanfeImagem, baixarDanfeImagem } from '@/lib/nfe-print';
import { PageLoading } from '@/components/PageLoading';

const STATUS: Record<string, { label: string; color: string; bg: string; icon: React.ReactNode }> = {
  issued: { label: 'Emitida', color: '#22c55e', bg: 'rgba(34,197,94,0.12)', icon: <CheckCircle2 size={10} /> },
  cancelled: { label: 'Cancelada', color: '#ef4444', bg: 'rgba(239,68,68,0.12)', icon: <XCircle size={10} /> },
  error: { label: 'Erro', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', icon: <AlertTriangle size={10} /> },
  queued: { label: 'Na fila', color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', icon: <Clock size={10} /> },
  processing: { label: 'Processando', color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', icon: <Hourglass size={10} /> },
};

const TIPO: Record<string, { label: string; color: string }> = {
  entrega: { label: 'ENTREGA', color: '#f59e0b' },
  retirada: { label: 'RETIRADA', color: '#fb923c' },
  local: { label: 'LOCAL', color: '#93c5fd' },
  mesa: { label: 'MESA', color: '#d8b4fe' },
  balcao: { label: 'BALCÃO', color: '#fde68a' },
};

const dk = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export default function NotasPage() {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState('');
  const [filter, setFilter] = useState<'all' | 'issued' | 'cancelled' | 'error'>('all');
  // Mês selecionado (YYYY-MM). '' = todos os meses.
  const [month, setMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [search, setSearch] = useState('');
  // Janela propria: prompt()/alert() do sistema travavam o teclado no app portatil.
  const [cancelDialog, setCancelDialog] = useState<any | null>(null);
  const [cancelMotivo, setCancelMotivo] = useState('');

  const load = async () => {
    try {
      const d = await fetch('/api/orders?limit=500').then((r) => r.json());
      setOrders(Array.isArray(d) ? d : []);
    } catch {}
    setLoading(false);
  };
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);

  const notasDoMes = useMemo(
    () => orders.filter((o) => {
      if (!o.nfeStatus) return false;
      if (!month) return true;
      const d = new Date(o.nfeIssuedAt || o.createdAt);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === month;
    }),
    [orders, month]
  );

  const notas = useMemo(() => {
    const q = norm(search.trim());
    return notasDoMes.filter((o) => {
      if (filter !== 'all' && o.nfeStatus !== filter) return false;
      if (!q) return true;
      return [o.customerName, o.number, o.nfeNumber, o.nfeKey, o.nfeProtocol, o.type]
        .some((v) => norm(String(v ?? '')).includes(q));
    });
  }, [notasDoMes, filter, search]);

  const groups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const o of notas) {
      const key = dk(new Date(o.nfeIssuedAt || o.createdAt));
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(o);
    }
    const todayKey = dk(new Date());
    const yesterdayKey = dk(new Date(Date.now() - 86400000));
    return [...map.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, rows]) => {
        rows.sort((a, b) => new Date(b.nfeIssuedAt || b.createdAt).getTime() - new Date(a.nfeIssuedAt || a.createdAt).getTime());
        const dt = new Date(key + 'T12:00:00');
        const label = key === todayKey ? 'Hoje' : key === yesterdayKey ? 'Ontem' : dt.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
        return {
          key, label, rows,
          emitidas: rows.filter((r) => r.nfeStatus === 'issued').length,
          canceladas: rows.filter((r) => r.nfeStatus === 'cancelled').length,
          total: rows.reduce((s, o) => s + Number(o.total || 0), 0),
        };
      });
  }, [notas]);

  const stats = useMemo(() => ({
    emitidas: notasDoMes.filter((o) => o.nfeStatus === 'issued').length,
    canceladas: notasDoMes.filter((o) => o.nfeStatus === 'cancelled').length,
    erros: notasDoMes.filter((o) => o.nfeStatus === 'error').length,
    valor: notasDoMes.filter((o) => o.nfeStatus === 'issued').reduce((s, o) => s + Number(o.total || 0), 0),
  }), [notasDoMes]);

  const monthLabel = month
    ? new Date(month + '-01T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
    : 'todos os meses';

  const copyKey = (k: string) => {
    navigator.clipboard?.writeText(k);
    setCopied(k);
    setTimeout(() => setCopied(''), 1500);
  };
  const openXml = (o: any) => {
    // o XML é grande: a lista não traz mais o conteúdo, busca na hora do download
    window.open(`/api/nfe?orderId=${encodeURIComponent(o.id)}`, '_blank');
  };
  // envia a imagem do DANFE ao cliente pelo WhatsApp
  const shareWhats = async (o: any) => {
    const texto = notaWhatsText(o);
    const fone = String(o?.customer?.phone || o?.customerPhone || '').replace(/\D/g, '');
    const r = await compartilharDanfeImagem(o, texto);
    if (!r.ok) { showToast(r.erro || 'Não foi possível gerar a imagem da nota', 'error', 7000); return; }
    if (r.modo === 'share') return;
    // desktop/app: abre a conversa e deixa a imagem copiada (ou baixada) para anexar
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
  const saveImg = async (o: any) => {
    const r = await baixarDanfeImagem(o);
    if (!r.ok) { showToast(r.erro || 'Não foi possível gerar a imagem da nota', 'error', 7000); return; }
    showToast('Imagem da nota baixada', 'success');
  };
  const cancelNota = async (o: any, motivo: string) => {
    const r = await fetch('/api/nfe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel', orderId: o.id, motivo }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(typeof d.error === 'string' ? d.error : 'Falha ao cancelar a nota', 'error', 8000); return; }
    showToast('Nota fiscal cancelada', 'success');
    load();
  };

  if (loading) return <PageLoading title="Notas fiscais" hint="Carregando as emissões de NFC-e" />;

  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5" style={{ background: '#1a1520', color: '#f0e8e0' }}>
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>
            <FileText size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-lg font-black text-white">Notas fiscais</h1>
            <p className="text-[10px] text-gray-500">Emissões de NFC-e organizadas por data</p>
          </div>
        </div>
        <button onClick={load} className="px-3 py-2 rounded-xl text-[11px] font-bold" style={{ background: 'rgba(255,255,255,0.06)', color: '#c0b8c8' }}><span className="inline-flex items-center gap-1.5"><RefreshCw size={12} /> Atualizar</span></button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        {[
          { label: 'Emitidas', sub: monthLabel, value: stats.emitidas, icon: <CheckCircle2 size={11} />, color: '#22c55e', bg: 'rgba(34,197,94,0.08)' },
          { label: 'Canceladas', sub: monthLabel, value: stats.canceladas, icon: <XCircle size={11} />, color: '#ef4444', bg: 'rgba(239,68,68,0.08)' },
          { label: 'Com Erro', sub: monthLabel, value: stats.erros, icon: <AlertTriangle size={11} />, color: '#f59e0b', bg: 'rgba(245,158,11,0.08)' },
          { label: 'Total emitido', sub: monthLabel, value: BRL(stats.valor), icon: <Wallet size={11} />, color: '#3b82f6', bg: 'rgba(59,130,246,0.08)' },
        ].map((s) => (
          <div key={s.label} className="rounded-xl p-3" style={{ background: s.bg, border: `1px solid ${s.color}15` }}>
            <div className="flex items-center gap-1.5 mb-1">
              <span className="text-[11px]">{s.icon}</span>
              <span className="text-[9px] font-semibold uppercase tracking-wider" style={{ color: s.color + '99' }}>{s.label}</span>
            </div>
            <p className="text-lg font-black" style={{ color: s.color }}>{s.value}</p>
            <p className="text-[9px] capitalize mt-0.5" style={{ color: '#6b7280' }}>{s.sub}</p>
          </div>
        ))}
      </div>

      {/* Filtros */}
      <div className="rounded-xl p-3 mb-5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1 min-w-0">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: '#6b7280' }} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por cliente, pedido, NFC-e, chave…"
              className="w-full rounded-lg pl-8 pr-8 py-2 text-[12px] outline-none"
              style={{ background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0' }} />
            {search && (
              <button onClick={() => setSearch('')} title="Limpar busca" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded flex items-center justify-center" style={{ color: '#8a7a6a' }}>
                <X size={12} />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Filtrar por mês"
              className="rounded-lg px-2.5 py-2 text-[12px] font-bold outline-none"
              style={{ background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.08)', color: '#f0e8e0', colorScheme: 'dark' }} />
            {month ? (
              <button onClick={() => setMonth('')} title="Ver todos os meses" className="px-2.5 py-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1" style={{ background: 'rgba(255,255,255,0.05)', color: '#8a7a6a', border: '1px solid rgba(255,255,255,0.08)' }}>
                <CalendarX size={12} /> Todos
              </button>
            ) : (
              <button onClick={() => { const d = new Date(); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }} title="Ver o mês atual" className="px-2.5 py-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1" style={{ background: 'rgba(255,255,255,0.05)', color: '#8a7a6a', border: '1px solid rgba(255,255,255,0.08)' }}>
                <CalendarDays size={12} /> Mês atual
              </button>
            )}
          </div>
        </div>
        <div className="flex gap-2 mt-2.5 flex-wrap">
          {([['all', 'Todas'], ['issued', 'Emitidas'], ['cancelled', 'Canceladas'], ['error', 'Erros']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} className="px-3.5 py-1.5 rounded-lg text-[11px] font-bold transition-all"
              style={filter === k ? { background: 'rgba(225,29,72,0.18)', color: '#f0e8e0', border: '1px solid rgba(225,29,72,0.35)' } : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
              {l}
            </button>
          ))}
          <span className="ml-auto self-center text-[10px] font-bold" style={{ color: '#6b7280' }}>
            {notas.length} nota(s) · {BRL(notas.filter((o) => o.nfeStatus === 'issued').reduce((s, o) => s + Number(o.total || 0), 0))} emitido(s)
          </span>
        </div>
      </div>

      {loading && <p className="text-sm text-gray-500 py-8 text-center">Carregando emissões…</p>}

      {!loading && groups.length === 0 && (
        <div className="rounded-xl p-8 text-center" style={{ background: 'rgba(255,255,255,0.03)', border: '1px dashed rgba(255,255,255,0.1)' }}>
          <CalendarDays size={28} className="mx-auto mb-2" style={{ color: '#4b5563' }} />
          {search || filter !== 'all' || !month ? (
            <>
              <p className="text-sm font-bold text-gray-400">Nenhuma nota com esses filtros</p>
              <p className="text-[11px] text-gray-600 mt-1">Tente outro termo de busca, outro mês ou outra situação.</p>
              <button onClick={() => { setSearch(''); setFilter('all'); const d = new Date(); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }}
                className="mt-3 px-3 py-1.5 rounded-lg text-[11px] font-bold" style={{ background: 'rgba(225,29,72,0.15)', color: '#fb7185', border: '1px solid rgba(225,29,72,0.3)' }}>
                Limpar filtros
              </button>
            </>
          ) : (
            <>
              <p className="text-sm font-bold text-gray-400">Nenhuma nota por aqui ainda</p>
              <p className="text-[11px] text-gray-600 mt-1">As notas são emitidas na tela de Pedidos, no botão da NFC-e do pedido.</p>
            </>
          )}
        </div>
      )}

      {/* Grupos por data */}
      <div className="space-y-5">
        {groups.map((g) => (
          <div key={g.key}>
            {/* Cabeçalho do dia */}
            <div className="flex items-center gap-3 mb-2 px-1">
              <div className="flex items-center gap-2">
                <CalendarDays size={13} style={{ color: '#e11d48' }} />
                <span className="text-[13px] font-black capitalize" style={{ color: '#f0e8e0' }}>{g.label}</span>
                <span className="text-[10px] text-gray-600">({g.key.split('-').reverse().join('/')})</span>
              </div>
              <div className="flex-1 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />
              <span className="text-[10px] font-bold" style={{ color: '#6b7280' }}>
                {g.rows.length} nota(s) · {g.emitidas} emitida(s){g.canceladas ? ` · ${g.canceladas} cancelada(s)` : ''} · {BRL(g.total)}
              </span>
            </div>

            {/* Notas do dia */}
            <div className="space-y-1.5">
              {g.rows.map((o: any) => {
                const st = STATUS[o.nfeStatus] || { label: o.nfeStatus, color: '#6b7280', bg: 'rgba(107,114,128,0.12)', icon: '•' };
                const tp = TIPO[o.type] || { label: (o.type || '').toUpperCase(), color: '#9ca3af' };
                const when = new Date(o.nfeIssuedAt || o.createdAt);
                const key = o.nfeKey || '';
                return (
                  <div key={o.id} className="rounded-xl px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                    <span className="text-[11px] font-mono font-bold w-11 shrink-0" style={{ color: '#8a7a6a' }}>
                      {when.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span className="text-[12px] font-black" style={{ color: '#f0e8e0' }}>#{o.number}</span>
                    {o.nfeNumber != null && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ background: 'rgba(255,255,255,0.06)', color: '#c0b8c8' }}>NFC-e {String(o.nfeNumber).padStart(3, '0')}</span>
                    )}
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ background: tp.color + '1f', color: tp.color }}>{tp.label}</span>
                    <span className="text-[11px] truncate" style={{ color: '#8a7a6a', maxWidth: '160px' }}>{o.customerName || '—'}</span>
                    <span className="text-[12px] font-black ml-auto" style={{ color: '#f0e8e0' }}>{BRL(Number(o.total || 0))}</span>
                    <span className="text-[10px] font-bold px-2 py-1 rounded-lg" style={{ background: st.bg, color: st.color }}>{st.icon} {st.label}</span>
                    {key && (
                      <button onClick={() => copyKey(key)} title={key} className="flex items-center gap-1 text-[10px] font-mono px-1.5 py-1 rounded" style={{ background: 'rgba(255,255,255,0.05)', color: copied === key ? '#22c55e' : '#6b7280' }}>
                        {copied === key ? <><Check size={10} /> copiada</> : <><Copy size={10} /> {key.slice(0, 10)}…{key.slice(-6)}</>}
                      </button>
                    )}
                    {o.nfeStatus === 'issued' && (
                      <button onClick={() => openXml(o)} className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-1 rounded" style={{ background: 'rgba(59,130,246,0.12)', color: '#60a5fa' }} title="Baixar XML da nota">
                        <ExternalLink size={10} /> XML
                      </button>
                    )}
                    {o.nfeStatus === 'issued' && (
                      <>
                        <button onClick={() => { printDanfe(o).then((r: any) => { if (!r?.ok) showToast(r?.error || 'Não foi possível imprimir o DANFE', 'error'); }); }} className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-1 rounded" style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }} title="Imprimir 2ª via do DANFE">
                          <Printer size={10} /> Imprimir
                        </button>
                        <button onClick={() => shareWhats(o)} className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-1 rounded" style={{ background: 'rgba(37,211,102,0.12)', color: '#4ade80' }} title="Enviar a imagem da nota no WhatsApp">
                          <MessageCircle size={10} /> WhatsApp
                        </button>
                        <button onClick={() => saveImg(o)} className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-1 rounded" style={{ background: 'rgba(168,85,247,0.12)', color: '#c4b5fd' }} title="Baixar a imagem da nota (PNG)">
                          <ImageIcon size={10} /> Imagem
                        </button>
                        <button onClick={() => { setCancelMotivo(`Cancelamento do pedido #${o.number} solicitado pelo cliente`); setCancelDialog(o); }} className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-1 rounded" style={{ background: 'rgba(239,68,68,0.12)', color: '#f87171' }} title="Cancelar nota (até 30 min após a emissão)">
                          <X size={10} /> Cancelar
                        </button>
                      </>
                    )}
                    {o.nfeProtocol && (
                      <span className="text-[9px] font-mono" style={{ color: '#4b5563' }} title={`Protocolo: ${o.nfeProtocol}`}>prot {o.nfeProtocol.slice(-8)}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {cancelDialog && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }} onClick={() => setCancelDialog(null)}>
          <div className="rounded-2xl p-6 max-w-sm w-full" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 25px 60px rgba(0,0,0,0.6)' }} onClick={(e) => e.stopPropagation()}>
            <div className="text-center mb-4">
              <div className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: 'rgba(239,68,68,0.15)' }}>
                <XCircle size={26} className="text-red-400" />
              </div>
              <h3 className="font-black text-lg text-white">Cancelar nota fiscal</h3>
              <p className="text-[12px] mt-1" style={{ color: '#8a7a6a' }}>NFC-e nº {cancelDialog.nfeNumber} · pedido #{cancelDialog.number}</p>
            </div>

            <div className="mb-4">
              <label className="label">Motivo do cancelamento (mínimo 15 caracteres)</label>
              <textarea className="input w-full text-xs" rows={3} value={cancelMotivo} onChange={(e) => setCancelMotivo(e.target.value)} />
              {cancelMotivo.trim().length < 15 && (
                <p className="text-[10px] mt-1" style={{ color: '#f59e0b' }}>Faltam {15 - cancelMotivo.trim().length} caracteres</p>
              )}
            </div>

            <div className="flex gap-2">
              <button onClick={() => setCancelDialog(null)} className="flex-1 rounded-xl py-3 text-[12px] font-bold transition-all hover:scale-[1.02]" style={{ background: 'rgba(255,255,255,0.08)', color: '#c0b8c8' }}>Voltar</button>
              <button
                onClick={() => { const alvo = cancelDialog; setCancelDialog(null); cancelNota(alvo, cancelMotivo.trim()); }}
                disabled={cancelMotivo.trim().length < 15}
                className="flex-1 rounded-xl py-3 text-[12px] font-bold text-white transition-all hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ background: '#ef4444' }}>
                Cancelar nota
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
