'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  Navigation, Phone, Check, RefreshCw, X, LogOut, Route as RouteIcon,
  CircleCheck, MessageCircle, Clock, Wallet, Timer, History
} from 'lucide-react';
import RouteMap from '@/components/RouteMap';
import { BRL, mapsStopsLink, mapsDirectionsLink, openWhatsApp, showToast } from '@/lib/utils';

// Tela do entregador no celular: as paradas do dia na ordem salva, com mapa,
// telefone do cliente e o botão de concluir. Fica fora de /admin para não
// carregar o menu do painel. Exige sessão (middleware).
export default function EntregadorPage() {
  const [ready, setReady] = useState(false);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [driverId, setDriverId] = useState('');
  const [stops, setStops] = useState<any[]>([]);
  const [origin, setOrigin] = useState<any>(null);
  const [date, setDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState('');
  // última entrega concluída: mostra quanto tempo levou desde a saída
  const [lastDelivery, setLastDelivery] = useState<{ number: number; customerName: string; minutes: number | null } | null>(null);
  // entregas do dia e dos últimos dias (quantas e quanto somou em corridas)
  const [history, setHistory] = useState<any>(null);
  // acerto do turno: confirmar o recebimento e zerar o dia
  const [fechando, setFechando] = useState(false);
  const [fechandoBusy, setFechandoBusy] = useState(false);
  // relógio da tela: atualiza o "saiu há X min" sem recarregar a rota
  const [, setTick] = useState(0);

  const minsSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  const fmtDur = (m: number) => m < 1 ? 'menos de 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  const fmtHora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const loadHistory = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const res = await fetch(`/api/entregador/history?driverId=${encodeURIComponent(id)}`);
      const data = await res.json().catch(() => null);
      if (data?.hoje) setHistory(data);
    } catch { /* segue sem histórico */ }
  }, []);

  // Recebi o valor do turno: o servidor recalcula as entregas em aberto, grava o
  // acerto e a tela zera. O que já foi recebido fica listado logo abaixo.
  const encerrarTurno = async () => {
    if (!driverId || fechandoBusy) return;
    setFechandoBusy(true);
    try {
      const res = await fetch('/api/entregador/history', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driverId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(data?.error || 'Não foi possível encerrar o turno', 'error');
        return;
      }
      setFechando(false);
      showToast('Turno encerrado — valor recebido registrado', 'success');
      await loadHistory(driverId);
    } catch {
      showToast('Não foi possível encerrar o turno', 'error');
    } finally {
      setFechandoBusy(false);
    }
  };

  const load = useCallback(async (id: string) => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/delivery-route?driverId=${encodeURIComponent(id)}`);
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.stops)) {
        setStops(data.stops);
        setOrigin(data.origin || null);
        setDate(data.date || '');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // quem está logado e qual é o cadastro de entregador dele
  useEffect(() => {
    (async () => {
      const [me, ds] = await Promise.all([
        fetch('/api/auth/me').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/drivers').then((r) => r.json()).catch(() => []),
      ]);
      const list = Array.isArray(ds) ? ds : [];
      setDrivers(list);
      const norm = (s: any) => String(s || '').trim().toLowerCase();
      const saved = typeof window !== 'undefined' ? localStorage.getItem('rincao_driver_id') || '' : '';
      const chosen =
        (me?.name ? list.find((d: any) => norm(d.name) === norm(me.name)) : null) ||
        (saved ? list.find((d: any) => d.id === saved) : null) ||
        null;
      setDriverId(chosen?.id || '');
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    if (driverId) load(driverId);
  }, [driverId, load]);

  // histórico/acerto não precisa vir a cada 10 s como a rota: 1x por minuto
  // basta (e é atualizado na hora em que marca entrega ou encerra o turno)
  useEffect(() => {
    if (!driverId) return;
    loadHistory(driverId);
    const t = setInterval(() => loadHistory(driverId), 60000);
    return () => clearInterval(t);
  }, [driverId, loadHistory]);

  // pedido novo pode cair a qualquer hora: atualiza sozinho. Pedido concluído
  // pelo operador também sai da lista sem precisar recarregar a tela.
  useEffect(() => {
    if (!driverId) return;
    const t = setInterval(() => { load(driverId); }, 10000);
    const onFocus = () => { load(driverId); };
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, [driverId, load]);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const pickDriver = (id: string) => {
    localStorage.setItem('rincao_driver_id', id);
    setDriverId(id);
  };

  // Marca a entrega, mas NÃO conclui o pedido: quem conclui é o operador no
  // admin/caixa, quando o motoboy volta com o dinheiro. O pedido continua na
  // lista (e na mesma posição) até lá.
  const marcarEntregue = async (id: string) => {
    setBusyId(id);
    try {
      const stop = stops.find((s: any) => s.orderId === id);
      const res = await fetch('/api/orders', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, delivered: true }),
      });
      if (!res.ok) throw new Error();
      const done = await res.json().catch(() => null);
      const minutes = typeof done?.deliveryMinutes === 'number' ? done.deliveryMinutes : null;
      if (stop) setLastDelivery({ number: stop.number, customerName: stop.customerName, minutes });
      setConfirmId(null);
      await load(driverId);
      loadHistory(driverId);
      showToast(minutes !== null ? `Entrega marcada — levou ${fmtDur(minutes)}` : 'Entrega marcada', 'success');
    } catch {
      showToast('Não consegui marcar. Tente de novo.', 'error');
    } finally {
      setBusyId('');
    }
  };

  const sair = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
    location.href = '/admin/login';
  };

  // endereço escrito vai na frente; a coordenada só quando é pino do cliente,
  // porque a busca do mapa erra o número da casa em muitas ruas
  const routeLink = mapsStopsLink(
    stops
      .filter((s: any) => s.coords || String(s.addressText || '').trim())
      .map((s: any) => ({ coords: s.coords, text: s.addressText, exact: s.source === 'pino' })),
    origin,
  );
  const dt = date ? date.split('-').reverse().join('/') : '';

  return (
    <div style={{ minHeight: '100dvh', background: '#0b0b0b', color: '#ffffff' }}>
      <div className="mx-auto w-full max-w-[560px] px-4 pb-10" style={{ paddingTop: 'calc(1rem + env(safe-area-inset-top))' }}>
        {/* Cabeçalho */}
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'linear-gradient(135deg, #ffffff, #d4d4d4)' }}>
            <RouteIcon size={18} className="text-black" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-black leading-tight">Minha rota</h1>
            <p className="text-[10px] text-gray-500">
              {dt ? `${dt} · ` : ''}{stops.length} parada(s){stops.length === 0 ? '' : ' · na ordem'}
            </p>
          </div>
          <button onClick={() => load(driverId)} disabled={!driverId || loading} title="Atualizar rota"
            className="w-10 h-10 rounded-xl flex items-center justify-center disabled:opacity-40"
            style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' }}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>

        {!ready ? (
          <p className="text-xs text-gray-500 text-center py-10">Carregando…</p>
        ) : !driverId ? (
          <div className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
            <p className="text-sm font-bold mb-1">Quem é você?</p>
            <p className="text-[11px] text-gray-500 mb-3">Escolha seu nome para ver a sua rota de hoje.</p>
            <div className="space-y-1.5">
              {drivers.map((d: any) => (
                <button key={d.id} onClick={() => pickDriver(d.id)}
                  className="w-full flex items-center gap-2 px-3 py-3 rounded-xl text-left text-xs font-bold"
                  style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <RouteIcon size={14} className="text-amber-400 shrink-0" /> {d.name}
                </button>
              ))}
              {drivers.length === 0 && <p className="text-xs text-gray-500">Nenhum entregador cadastrado.</p>}
            </div>
          </div>
        ) : (
          <>
            {stops.length === 0 ? (
              <div className="text-center py-14 rounded-xl" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.05)' }}>
                <CircleCheck size={26} className="text-emerald-500 mx-auto mb-2" />
                <p className="text-xs text-gray-400">Nenhuma entrega agora</p>
                <p className="text-[10px] text-gray-600 mt-1">A tela se atualiza sozinha quando cair um pedido.</p>
              </div>
            ) : (
              <>
                {lastDelivery && (
                  <div className="rounded-xl px-3 py-2.5 mb-2 flex items-center gap-2 text-[11px] font-bold"
                    style={{ background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.3)', color: '#4ade80' }}>
                    <CircleCheck size={13} className="shrink-0" />
                    <span>
                      Entregue #{lastDelivery.number}
                      {lastDelivery.minutes !== null ? ` · levou ${fmtDur(lastDelivery.minutes)} desde a saída` : ''}
                    </span>
                  </div>
                )}

                <RouteMap origin={origin} stops={stops} height={210} />

                {routeLink && (
                  <a href={routeLink} target="_blank" rel="noreferrer"
                    className="mt-2 flex items-center justify-center gap-2 w-full py-3 rounded-xl text-xs font-black text-black"
                    style={{ background: 'linear-gradient(135deg, #34d399, #22c55e)' }}>
                    <Navigation size={14} /> Abrir rota no Google Maps
                  </a>
                )}

                <div className="space-y-2 mt-3">
                  {stops.map((s: any, idx: number) => (
                    <div key={s.orderId} className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                      <div className="flex items-start gap-2.5">
                        <div className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-black shrink-0"
                          style={{ background: 'rgba(245,158,11,0.15)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.35)' }}>
                          {idx + 1}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold">#{s.number} · {s.customerName}</p>
                          <p className="text-[11px] text-gray-400 leading-snug">{s.addressText || 'Sem endereço'}</p>
                          {s.coords && s.source !== 'pino' && (
                            <p className="text-[9px] text-amber-500/80 mt-0.5">Ponto aproximado — confira o número</p>
                          )}
                          {s.status === 'entrega' && s.saiuEm && !s.entregueEm && (
                            <p className="text-[9px] font-bold mt-0.5 inline-flex items-center gap-1" style={{ color: '#60a5fa' }}>
                              <Clock size={9} /> Saiu para entrega há {fmtDur(minsSince(s.saiuEm))}
                            </p>
                          )}
                          {s.entregueEm && (
                            <p className="text-[10px] font-black mt-0.5 inline-flex items-center gap-1" style={{ color: '#4ade80' }}>
                              <CircleCheck size={10} /> Entregue
                              {s.saiuEm ? ` — levou ${fmtDur(Math.max(0, Math.round((new Date(s.entregueEm).getTime() - new Date(s.saiuEm).getTime()) / 60000)))}` : ''}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex gap-1.5 mt-2.5">
                        {s.customerPhone && (
                          <a href={`tel:${String(s.customerPhone).replace(/[^\d+]/g, '')}`}
                            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-[11px] font-bold"
                            style={{ background: 'rgba(255,255,255,0.06)', color: '#e5e5e5', border: '1px solid rgba(255,255,255,0.1)' }}>
                            <Phone size={12} /> Ligar
                          </a>
                        )}
                        {s.customerPhone && (
                          <button onClick={() => openWhatsApp(s.customerPhone, '')}
                            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-[11px] font-bold"
                            style={{ background: 'rgba(37,211,102,0.14)', color: '#4ade80', border: '1px solid rgba(37,211,102,0.3)' }}>
                            <MessageCircle size={12} /> WhatsApp
                          </button>
                        )}
                        <a href={mapsDirectionsLink(s.addressText, s.coords, s.source === 'pino')} target="_blank" rel="noreferrer"
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-[11px] font-bold"
                          style={{ background: 'rgba(59,130,246,0.14)', color: '#60a5fa', border: '1px solid rgba(59,130,246,0.3)' }}>
                          <Navigation size={12} /> Ir
                        </a>
                      </div>

                      {s.entregueEm ? (
                        // já marcado: fica na lista até o operador concluir
                        <div className="w-full mt-1.5 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-[11px] font-black"
                          style={{ background: 'rgba(34,197,94,0.14)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.32)' }}>
                          <CircleCheck size={13} /> Entregue — esperando o caixa
                        </div>
                      ) : confirmId === s.orderId ? (
                        <div className="flex gap-1.5 mt-1.5">
                          <button onClick={() => marcarEntregue(s.orderId)} disabled={busyId === s.orderId}
                            className="flex-1 flex items-center justify-center gap-1.5 py-3 rounded-lg text-xs font-black text-black disabled:opacity-60"
                            style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)' }}>
                            <Check size={14} /> {busyId === s.orderId ? 'Salvando…' : 'Confirmar entrega'}
                          </button>
                          <button onClick={() => setConfirmId(null)}
                            className="px-4 rounded-lg flex items-center justify-center"
                            style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.1)' }}>
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <button onClick={() => setConfirmId(s.orderId)}
                          className="w-full mt-1.5 flex items-center justify-center gap-1.5 py-3 rounded-lg text-xs font-black text-black"
                          style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)' }}>
                          <CircleCheck size={14} /> Entreguei este pedido
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            {history?.hoje && (() => {
              const recebidos = Array.isArray(history.recebido?.fechamentos) ? history.recebido.fechamentos : [];
              const temRecebido = recebidos.length > 0;
              return (
              <div className="mt-4">
                <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[11px] font-bold flex items-center gap-1.5">
                      <Wallet size={12} className="text-amber-400" /> {temRecebido ? 'Turno atual' : 'Hoje'} · {history.hoje.entregas} entrega(s)
                    </p>
                    {history.hoje.minutos > 0 && (
                      <span className="text-[9px] font-bold text-gray-500 inline-flex items-center gap-1">
                        <Timer size={10} /> média {fmtDur(history.hoje.minutos)}
                      </span>
                    )}
                  </div>
                  <div className="rounded-lg px-2.5 py-2" style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.18)' }}>
                    <p className="text-[9px] font-bold uppercase tracking-wider" style={{ color: '#4ade80' }}>
                      {temRecebido ? 'Corridas do turno atual' : 'Corridas de hoje'}
                    </p>
                    <p className="text-base font-black text-white leading-tight">{BRL(history.hoje.corridas)}</p>
                  </div>

                  {history.hoje.entregas > 0 && (!fechando ? (
                    <button onClick={() => setFechando(true)}
                      className="mt-2 w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-[11px] font-bold"
                      style={{ background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.35)', color: '#4ade80' }}>
                      <Check size={13} /> Recebi {BRL(history.hoje.corridas)} — encerrar turno
                    </button>
                  ) : (
                    <div className="mt-2 rounded-lg p-2.5" style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.25)' }}>
                      <p className="text-[10px] text-gray-300 leading-snug">
                        Confirmar que você recebeu <b className="text-white">{BRL(history.hoje.corridas)}</b> pelas {history.hoje.entregas} entrega(s)? O painel zera e o próximo pedido já conta no novo turno.
                      </p>
                      <div className="flex gap-1.5 mt-2">
                        <button onClick={encerrarTurno} disabled={fechandoBusy}
                          className="flex-1 flex items-center justify-center gap-1 py-2 rounded-lg text-[11px] font-bold disabled:opacity-60"
                          style={{ background: 'linear-gradient(135deg,#22c55e,#16a34a)', color: '#04130a' }}>
                          <Check size={12} /> {fechandoBusy ? 'Encerrando…' : 'Sim, recebi'}
                        </button>
                        <button onClick={() => setFechando(false)} disabled={fechandoBusy}
                          className="px-3 py-2 rounded-lg text-[11px] font-bold text-gray-400"
                          style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)' }}>
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {temRecebido && (
                  <div className="mt-2 rounded-xl overflow-hidden" style={{ background: 'rgba(34,197,94,0.06)', border: '1px solid rgba(34,197,94,0.2)' }}>
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: '#4ade80' }}>
                        <CircleCheck size={11} /> Recebido hoje
                      </p>
                      <span className="text-[11px] font-black" style={{ color: '#4ade80' }}>{BRL(history.recebido.corridas)}</span>
                    </div>
                    {recebidos.map((f: any, i: number) => (
                      <div key={`${f.at}-${i}`} className="px-3 py-2 flex items-center justify-between gap-2" style={{ borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                        <span className="text-[10px] text-gray-400">
                          {f.entregas} entrega(s) · acerto às {fmtHora(f.at)}
                        </span>
                        <span className="text-[11px] font-bold shrink-0" style={{ color: '#4ade80' }}>{BRL(f.corridas)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {Array.isArray(history.ultimas) && history.ultimas.length > 0 && (
                  <div className="mt-2 rounded-xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                    <p className="px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                      <History size={11} /> {temRecebido ? 'Entregues no turno atual' : 'Entregues hoje'}
                    </p>
                    {history.ultimas.map((e: any) => (
                      <div key={e.orderId} className="px-3 py-2 flex items-center gap-2" style={{ borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-bold text-white truncate">#{e.number} · {e.customerName}</p>
                          {e.addressShort && (
                            <p className="text-[10px] text-gray-300 truncate">{e.addressShort}</p>
                          )}
                          <p className="text-[9px] text-gray-500">
                            {fmtHora(e.entregueEm)}
                            {typeof e.minutos === 'number' ? ` · levou ${fmtDur(e.minutos)}` : ''}
                          </p>
                        </div>
                        <span className="text-[11px] font-black shrink-0" style={{ color: '#4ade80' }}>{BRL(e.taxa)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {Array.isArray(history.dias) && history.dias.filter((d: any) => d.date !== history.hoje.date).length > 0 && (
                  <div className="mt-2 rounded-xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                    <p className="px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-500">Últimos dias</p>
                    {history.dias.filter((d: any) => d.date !== history.hoje.date).map((d: any) => (
                      <div key={d.date} className="px-3 py-2 flex items-center justify-between gap-2" style={{ borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                        <span className="text-[10px] text-gray-400">
                          {d.date.split('-').reverse().join('/')} · {d.entregas} entrega(s)
                        </span>
                        <span className="text-[10px] font-bold text-gray-300 shrink-0">{BRL(d.corridas)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              );
            })()}

            <button onClick={sair} className="mt-6 mx-auto flex items-center gap-1.5 text-[11px] font-bold text-gray-500">
              <LogOut size={12} /> Sair
            </button>
          </>
        )}
      </div>
    </div>
  );
}
