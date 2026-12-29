'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import { BRL, showToast, mapsStopsLink, openWhatsApp } from '@/lib/utils';
import RouteMap from '@/components/RouteMap';
import {
  MapPin, Phone, Plus, Trash2, X, Check, Pencil,
  ChevronDown, ChevronUp, Circle, CircleDot, Ban, Zap,
  Truck, BarChart3, Users, LayoutGrid, Banknote, CreditCard, Smartphone, CircleCheck, GripVertical,
  Route, Crosshair, RefreshCw, Save, Navigation, MessageCircle, Copy, RotateCcw
} from 'lucide-react';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { PageLoading } from '@/components/PageLoading';

const MotorcycleIcon = ({ size = 14, className = '', style }: { size?: number; className?: string; style?: React.CSSProperties }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} style={style}>
    <circle cx="5" cy="18" r="3" />
    <circle cx="19" cy="18" r="3" />
    <path d="M12 18V5l4-2" />
    <path d="M5 18h4" />
    <path d="M12 5l3 3" />
    <path d="M15 8h4l-3 5" />
  </svg>
);

const STATUS_MAP: Record<string, { label: string; color: string; bg: string }> = {
  disponivel: { label: 'Disponível', color: '#22c55e', bg: 'rgba(34,197,94,0.12)' },
  em_entrega: { label: 'Em entrega', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
  offline: { label: 'Offline', color: '#6b7280', bg: 'rgba(107,114,128,0.12)' },
};

// Situação do pedido na hora de planejar a rota (antes de sair para entrega).
const ORDER_STATUS: Record<string, { label: string; color: string; bg: string }> = {
  novo: { label: 'Novo', color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
  confirmado: { label: 'Confirmado', color: '#fbbf24', bg: 'rgba(245,158,11,0.12)' },
  preparo: { label: 'Em preparo', color: '#c084fc', bg: 'rgba(192,132,252,0.12)' },
  pronto: { label: 'Pronto', color: '#4ade80', bg: 'rgba(34,197,94,0.12)' },
  entrega: { label: 'Saiu', color: '#60a5fa', bg: 'rgba(59,130,246,0.12)' },
};

const PAYMENT_INFO: Record<string, { label: string; icon: any; color: string; carries: string }> = {
  pix: { label: 'PIX', icon: Smartphone, color: '#22c55e', carries: 'App PIX' },
  dinheiro: { label: 'Dinheiro', icon: Banknote, color: '#f59e0b', carries: 'Dinheiro' },
  debito: { label: 'Débito', icon: CreditCard, color: '#3b82f6', carries: 'Maquininha' },
  credito: { label: 'Crédito', icon: CreditCard, color: '#8b5cf6', carries: 'Maquininha' },
};

function getPaymentDisplay(payment: string) {
  if (!payment) return PAYMENT_INFO.pix;
  if (payment.includes(',')) {
    const parts = payment.split(',');
    const methods = parts.map(p => p.split(':')[0]);
    const hasDinheiro = methods.includes('dinheiro');
    const hasCard = methods.includes('debito') || methods.includes('credito');
    const hasPix = methods.includes('pix');
    const labels: string[] = [];
    const carries: string[] = [];
    if (hasDinheiro) { labels.push('Dinheiro'); carries.push('Dinheiro'); }
    if (hasCard) { labels.push('Maquininha'); carries.push('Maquininha'); }
    if (hasPix) { labels.push('PIX'); carries.push('PIX'); }
    return { label: labels.join(' + ') || payment, icon: hasCard ? CreditCard : Banknote, color: '#f59e0b', carries: carries.join(' + ') };
  }
  return PAYMENT_INFO[payment] || PAYMENT_INFO.pix;
}

type Tab = 'pedidos' | 'rota' | 'entregadores' | 'bairros' | 'relatorio';

function SortableAreaRow({ id, dim, children }: { id: string; dim?: boolean; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : dim ? 0.4 : 1,
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
      className="rounded-xl px-3 py-2.5 touch-none"
    >
      <div className="flex items-center gap-2">
        <button
          {...attributes}
          {...listeners}
          title="Arraste para reordenar"
          className="shrink-0 cursor-grab active:cursor-grabbing focus:outline-none touch-none"
          style={{ color: '#6b7280' }}
        >
          <GripVertical size={14} />
        </button>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

function SortableStopRow({ id, index, children }: { id: string; index: number; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
      className="rounded-xl px-3 py-2.5 touch-none"
    >
      <div className="flex items-center gap-2.5">
        <button
          {...attributes}
          {...listeners}
          title="Arraste para mudar a ordem da parada"
          className="shrink-0 cursor-grab active:cursor-grabbing focus:outline-none touch-none"
          style={{ color: '#6b7280' }}
        >
          <GripVertical size={14} />
        </button>
        <div
          className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-black shrink-0"
          style={{ background: 'rgba(245,158,11,0.15)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.3)' }}
        >
          {index + 1}
        </div>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

export default function Entregas() {
  const [drivers, setDrivers] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [areas, setAreas] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>('pedidos');
  const [newDriverName, setNewDriverName] = useState('');
  const [newDriverPhone, setNewDriverPhone] = useState('');
  const [editingDriver, setEditingDriver] = useState<string | null>(null);
  const [editDriverName, setEditDriverName] = useState('');
  const [editDriverPhone, setEditDriverPhone] = useState('');
  const [newAreaName, setNewAreaName] = useState('');
  const [newAreaFee, setNewAreaFee] = useState<number | ''>('');
  const [newAreaCity, setNewAreaCity] = useState('Santana do Livramento');
  const [editingArea, setEditingArea] = useState<string | null>(null);
  const [editAreaName, setEditAreaName] = useState('');
  const [editAreaFee, setEditAreaFee] = useState(0);
  const [editAreaCity, setEditAreaCity] = useState('');
  // confirmacao dentro da propria tela (o confirm() do sistema travava o teclado
  // no app depois de excluir: o mouse funcionava, mas nao dava para digitar nos
  // proximos bairros)
  const [confirmDeleteArea, setConfirmDeleteArea] = useState<string | null>(null);
  const [confirmDeleteDriver, setConfirmDeleteDriver] = useState<string | null>(null);
  const draggingRef = useRef(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  // montador de rota: paradas do entregador no dia e a ordem gravada
  const [routeDriver, setRouteDriver] = useState('');
  const [routeDate, setRouteDate] = useState('');
  const [routeStops, setRouteStops] = useState<any[]>([]);
  const [routeOrigin, setRouteOrigin] = useState<any>(null);
  const [routeSaved, setRouteSaved] = useState(false);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeBusy, setRouteBusy] = useState('');

  const load = useCallback(async () => {
    const [d, o, a] = await Promise.all([
      fetch('/api/drivers').then((r) => r.json()),
      fetch('/api/orders?limit=500').then((r) => r.json()),
      fetch('/api/delivery-areas').then((r) => r.json()),
    ]);
    setDrivers(d);
    setOrders(o);
    setAreas(a);
    setLoaded(true);
  }, []);

  useEffect(() => { load(); const t = setInterval(() => { if (!draggingRef.current) load(); }, 8000); return () => clearInterval(t); }, [load]);

  // 36 h: pedido de entrega esquecido em aberto (operador não concluiu) para de
  // poluir a tela de entregas, igual à rota do dia.
  const entregaCutoff = Date.now() - 36 * 60 * 60 * 1000;
  const delivery = orders.filter((o: any) => o.type === 'entrega'
    && !['concluido', 'cancelado'].includes(o.status)
    && new Date(o.createdAt).getTime() >= entregaCutoff);
  const reportOrders = orders.filter((o: any) => o.type === 'entrega' && o.driverId);

  const addDriver = async () => {
    if (!newDriverName.trim()) return;
    await fetch('/api/drivers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: newDriverName.trim(), phone: newDriverPhone.trim() }) });
    setNewDriverName(''); setNewDriverPhone('');
    load();
  };

  const updateDriver = async (id: string) => {
    await fetch('/api/drivers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, name: editDriverName, phone: editDriverPhone }) });
    setEditingDriver(null);
    load();
  };

  const deleteDriver = async (id: string) => {
    setConfirmDeleteDriver(null);
    await fetch(`/api/drivers?id=${id}`, { method: 'DELETE' });
    load();
  };

  const setStatus = async (id: string, status: string) => {
    await fetch('/api/drivers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, status }) });
    load();
  };

  // ordem da lista (a mesma ordem aparece no despachar pedido)
  const moveDriver = async (id: string, dir: 'up' | 'down') => {
    await fetch('/api/drivers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'move', id, dir }) });
    load();
  };

  const addArea = async () => {
    if (!newAreaName.trim()) return;
    await fetch('/api/delivery-areas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', city: newAreaCity, name: newAreaName.trim(), fee: Number(newAreaFee || 0) }) });
    setNewAreaName(''); setNewAreaFee('');
    load();
  };

  const updateArea = async (id: string) => {
    await fetch('/api/delivery-areas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update', id, city: editAreaCity, name: editAreaName, fee: editAreaFee }) });
    setEditingArea(null);
    load();
  };

  const deleteArea = async (id: string) => {
    setConfirmDeleteArea(null);
    await fetch('/api/delivery-areas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', id }) });
    load();
  };

  const toggleAreaActive = async (id: string, active: boolean) => {
    await fetch('/api/delivery-areas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update', id, active }) });
    load();
  };

  // volta tudo para a ordem alfabetica (por cidade). Depois disso e so arrastar
  // de novo quem quiser deixar no topo.
  const ordenarAreasAZ = async () => {
    const cityOf = (a: any) => a.city || 'Santana do Livramento';
    const cmp = (x: string, y: string) => String(x).localeCompare(String(y), 'pt-BR', { sensitivity: 'base', numeric: true });
    const cidades = ['Santana do Livramento', 'Rivera'];
    const outras = Array.from(new Set(areas.map(cityOf))).filter((c: string) => !cidades.includes(c));
    const ordenado = [
      ...cidades.flatMap((c) => areas.filter((a: any) => cityOf(a) === c).sort((x: any, y: any) => cmp(x.name, y.name))),
      ...outras.flatMap((c) => areas.filter((a: any) => cityOf(a) === c).sort((x: any, y: any) => cmp(x.name, y.name))),
    ];
    setAreas(ordenado);
    await fetch('/api/delivery-areas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reorder', ids: ordenado.map((a: any) => a.id) }) });
  };

  const onAreaDragEnd = async (event: DragEndEvent, city: string) => {
    try {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const cityOf = (a: any) => (a.city || 'Santana do Livramento');
      const cityAreas = areas.filter((a: any) => cityOf(a) === city);
      const oldIndex = cityAreas.findIndex((a: any) => a.id === active.id);
      const newIndex = cityAreas.findIndex((a: any) => a.id === over.id);
      if (oldIndex < 0 || newIndex < 0) return;
      const reordered = arrayMove(cityAreas, oldIndex, newIndex);
      let ci = 0;
      const next = areas.map((a: any) => (cityOf(a) === city ? reordered[ci++] : a));
      setAreas(next);
      await fetch('/api/delivery-areas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reorder', ids: next.map((a: any) => a.id) }) });
    } finally {
      draggingRef.current = false;
    }
  };

  // --- montador de rota ---------------------------------------------------
  const loadRoute = useCallback(async (driverId: string) => {
    setRouteLoading(true);
    try {
      const res = await fetch(`/api/delivery-route${driverId ? `?driverId=${encodeURIComponent(driverId)}` : ''}`);
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.stops)) {
        // cinto e suspensório: mesmo que a resposta venha com algum pedido que
        // acabou de ser concluído, ele não entra no mapa/lista da rota
        const ativos = data.stops.filter((s: any) => !['concluido', 'cancelado'].includes(s.status));
        setRouteStops(ativos);
        setRouteOrigin(data.origin || null);
        setRouteSaved(!!data.saved);
        setRouteDate(data.date || '');
        // a origem (endereço da loja) é buscada uma vez e fica gravada
        if (!data.origin && ativos.length > 0) {
          fetch('/api/delivery-route', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'store' }),
          }).catch(() => null);
        }
      }
    } finally {
      setRouteLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'rota') loadRoute(routeDriver);
  }, [tab, routeDriver, loadRoute]);

  // Pedido concluído/cancelado não pode continuar no mapa. A lista de pedidos
  // já é atualizada a cada 8 s; assim que um pedido termina, ele sai da rota
  // mesmo que a aba esteja aberta. A rota também recarrega sozinha para pegar
  // pedidos novos, mudanças de status e a ordem do dia.
  const endedIdsKey = orders
    .filter((o: any) => ['concluido', 'cancelado'].includes(o.status))
    .map((o: any) => o.id)
    .join(',');
  useEffect(() => {
    if (tab !== 'rota') return;
    const ended = new Set(endedIdsKey ? endedIdsKey.split(',') : []);
    setRouteStops((cur) => {
      const next = cur.filter((s: any) => !ended.has(s.orderId));
      return next.length === cur.length ? cur : next;
    });
  }, [endedIdsKey, tab]);

  useEffect(() => {
    if (tab !== 'rota') return;
    const t = setInterval(() => {
      if (!draggingRef.current) loadRoute(routeDriver);
    }, 15000);
    const onFocus = () => { if (!draggingRef.current) loadRoute(routeDriver); };
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, [tab, routeDriver, loadRoute]);

  const saveRoute = async () => {
    setRouteBusy('save');
    try {
      const res = await fetch('/api/delivery-route', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'order', driverId: routeDriver, date: routeDate, orderIds: routeStops.map((s: any) => s.orderId) }),
      });
      if (!res.ok) throw new Error();
      setRouteSaved(true);
      showToast('Ordem da rota salva', 'success');
    } catch {
      showToast('Não foi possível salvar a rota', 'error');
    } finally {
      setRouteBusy('');
    }
  };

  // volta para a sugestão automática (vizinho mais próximo saindo da loja)
  const suggestRoute = async () => {
    setRouteBusy('suggest');
    try {
      const res = await fetch('/api/delivery-route', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'order', driverId: routeDriver, date: routeDate, orderIds: [] }),
      });
      if (!res.ok) throw new Error();
      await loadRoute(routeDriver);
    } catch {
      showToast('Não foi possível recalcular a ordem', 'error');
    } finally {
      setRouteBusy('');
    }
  };

  // busca os pontos que ainda faltam (uma parada por vez, o servidor guarda
  // em cache; 6 por clique para a tela não ficar presa)
  const geocodeMissing = async () => {
    const missing = routeStops.filter((s: any) => !s.coords).slice(0, 6);
    if (!missing.length) return;
    setRouteBusy('geo');
    try {
      for (const s of missing) {
        const res = await fetch('/api/delivery-route', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'geocode', orderId: s.orderId }),
        });
        const data = await res.json().catch(() => null);
        if (data?.coords) {
          setRouteStops((cur) => cur.map((x: any) => (x.orderId === s.orderId ? { ...x, coords: data.coords, source: 'cache', exact: !!data.exact } : x)));
        }
      }
      await loadRoute(routeDriver);
    } catch {
      showToast('Não foi possível buscar todos os pontos', 'error');
    } finally {
      setRouteBusy('');
    }
  };

  // link com as paradas na ordem atual (Google Maps, sem chave de API)
  const routeMapsLink = () =>
    mapsStopsLink(
      routeStops
        .filter((s: any) => s.coords || String(s.addressText || '').trim())
        .map((s: any) => ({ coords: s.coords, text: s.addressText, exact: s.source === 'pino' })),
      routeOrigin,
    );

  // texto da rota para mandar no WhatsApp do entregador
  const routeText = () => {
    const dt = routeDate ? routeDate.split('-').reverse().join('/') : '';
    const lines = [`*ROTA DE ENTREGA${dt ? ` · ${dt}` : ''}*`, ''];
    routeStops.forEach((s: any, i: number) => {
      lines.push(`${i + 1}. #${s.number} ${s.customerName}`);
      lines.push(`   ${s.addressText || 'Sem endereço'}`);
    });
    const link = routeMapsLink();
    if (link) lines.push('', `*Mapa da rota:* ${link}`);
    return lines.join('\n');
  };

  const sendRouteWhatsApp = () => {
    const driver = drivers.find((d: any) => d.id === routeDriver);
    if (!driver?.phone) {
      showToast('Escolha o entregador com telefone para enviar', 'warning');
      return;
    }
    openWhatsApp(driver.phone, routeText());
  };

  const copyRoute = async () => {
    try {
      await navigator.clipboard.writeText(routeText());
      showToast('Rota copiada', 'success');
    } catch {
      showToast('Não foi possível copiar a rota', 'error');
    }
  };

  // Planejamento: com "Todos os entregadores" o operador vê os pedidos que
  // estão para sair e escolhe o motoboy de cada parada.
  const assignStop = async (orderId: string, driverId: string, number: number) => {
    setRouteBusy(orderId);
    try {
      const res = await fetch('/api/orders', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: orderId, driverId: driverId || null }),
      });
      if (!res.ok) throw new Error();
      const driver = drivers.find((d: any) => d.id === driverId);
      setRouteStops((cur) => cur.map((s: any) => (
        s.orderId === orderId
          ? {
              ...s,
              driverId: driverId || null,
              driverName: driver?.name || null,
              // sem motoboy o pedido volta para "pronto": não saiu mais para entrega
              ...(driverId ? {} : { status: s.status === 'entrega' ? 'pronto' : s.status, saiuEm: null, entregueEm: null }),
            }
          : s
      )));
      showToast(driver ? `Pedido #${number} atribuído a ${driver.name}` : `Pedido #${number} sem motoboy`, 'success');
    } catch {
      showToast('Não foi possível atribuir o pedido', 'error');
    } finally {
      setRouteBusy('');
    }
  };

  const onStopDragEnd = (event: DragEndEvent) => {
    try {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      setRouteStops((cur) => {
        const oldIndex = cur.findIndex((s: any) => s.orderId === active.id);
        const newIndex = cur.findIndex((s: any) => s.orderId === over.id);
        if (oldIndex < 0 || newIndex < 0) return cur;
        return arrayMove(cur, oldIndex, newIndex);
      });
    } finally {
      draggingRef.current = false;
    }
  };

  const tabs: { id: Tab; label: string; icon: any; count: number; color: string }[] = [
    { id: 'pedidos', label: 'Pedidos Ativos', icon: Zap, count: delivery.length, color: '#f59e0b' },
    { id: 'rota', label: 'Rota', icon: Route, count: routeStops.length, color: '#22d3ee' },
    { id: 'entregadores', label: 'Entregadores', icon: Users, count: drivers.length, color: '#22c55e' },
    { id: 'bairros', label: 'Bairros', icon: LayoutGrid, count: areas.length, color: '#3b82f6' },
    { id: 'relatorio', label: 'Relatório', icon: BarChart3, count: reportOrders.length, color: '#a855f7' },
  ];

  const routeSemMotoboy = routeStops.filter((s: any) => !s.driverId).length;
  const routeSemPonto = routeStops.filter((s: any) => !s.coords).length;

  if (!loaded) return <PageLoading title="Entregas" hint="Carregando entregadores, bairros e pedidos" />;

  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5" style={{ background: '#1a1520', color: '#f0e8e0' }}>
      {/* Header */}
      <div className="flex items-center gap-3 mb-5">
        <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>
          <MotorcycleIcon size={18} className="text-white" />
        </div>
        <div>
          <h1 className="text-lg font-black text-white">Entregas</h1>
          <p className="text-[10px] text-gray-500">{delivery.length} pedido(s) ativo(s) · {drivers.length} entregador(es) · {areas.length} bairro(s)</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl mb-5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button key={t.id} onClick={() => setTab(t.id)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-[11px] font-bold transition-all duration-200"
              style={active
                ? { background: `${t.color}18`, color: t.color, border: `1px solid ${t.color}30` }
                : { color: '#6b7280', border: '1px solid transparent' }}>
              <Icon size={13} />
              <span className="hidden sm:inline">{t.label}</span>
              <span className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-black" style={{ background: active ? `${t.color}25` : 'rgba(255,255,255,0.06)' }}>{t.count}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {tab === 'pedidos' && (
        delivery.length > 0 ? (
          <div className="grid md:grid-cols-2 gap-3">
            {delivery.map((o: any) => {
              const pay = getPaymentDisplay(o.payment);
              const PayIcon = pay.icon;
              const driver = drivers.find((d: any) => d.id === o.driverId);
              const isEntrega = o.status === 'entrega';
              return (
                <div key={o.id} className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-black text-white">#{o.number}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-bold" style={{ background: 'rgba(245,158,11,0.15)', color: '#f59e0b' }}>{o.status}</span>
                    </div>
                    <span className="text-sm font-black text-white">{BRL(o.total)}</span>
                  </div>
                  <div className="space-y-1 mb-3">
                    <p className="text-xs font-bold text-white">{o.customerName}</p>
                    <div className="flex items-center gap-1 text-[11px] text-gray-400">
                      <MapPin size={10} className="shrink-0" /> <span className="truncate">{o.addressText || 'Sem endereço'}</span>
                    </div>
                    {o.customerPhone && (
                      <div className="flex items-center gap-1 text-[11px] text-gray-400">
                        <Phone size={10} /> {o.customerPhone}
                      </div>
                    )}
                  </div>

                  {/* Payment & Driver Info */}
                  {isEntrega && driver && (
                    <div className="rounded-lg p-2.5 mb-3" style={{ background: `${pay.color}10`, border: `1px solid ${pay.color}25` }}>
                      <div className="flex items-center gap-2 mb-1.5">
                        <MotorcycleIcon size={12} style={{ color: '#f59e0b' }} />
                        <span className="text-[11px] font-bold text-white">{driver.name}</span>
                        <span className="text-[9px] px-1.5 py-0.5 rounded-full font-bold" style={{ background: 'rgba(245,158,11,0.15)', color: '#f59e0b' }}>na rua</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <PayIcon size={12} style={{ color: pay.color }} />
                        <span className="text-[11px] font-bold" style={{ color: pay.color }}>{pay.carries}</span>
                      </div>
                    </div>
                  )}

                  {!isEntrega && (
                    <select className="input text-xs w-full"
                      value={o.driverId || ''}
                      onChange={async (e) => {
                        await fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, status: 'entrega', driverId: e.target.value || null }) });
                        load();
                      }}>
                      <option value="">Atribuir entregador</option>
                      {drivers.map((d: any) => (
                        <option key={d.id} value={d.id}>{d.name} ({STATUS_MAP[d.status]?.label || d.status})</option>
                      ))}
                    </select>
                  )}

                  {/* Concluir Button */}
                  {isEntrega && (
                    <button onClick={async () => {
                      await fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, status: 'concluido' }) });
                      load();
                    }} className="w-full mt-2 py-2 rounded-xl text-[11px] font-bold text-white pdv-btn-hover" style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)' }}>
                      <span className="flex items-center justify-center gap-1.5"><CircleCheck size={13} /> Confirmar entrega</span>
                    </button>
                  )}
                  {isEntrega && (
                    <button onClick={async () => {
                      const res = await fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, status: 'pronto' }) });
                      if (res.ok) showToast(`Pedido #${o.number} voltou para Pronto — saiu da rota do motoboy`, 'success');
                      load();
                    }} className="w-full mt-1.5 py-2 rounded-xl text-[11px] font-bold pdv-btn-hover" style={{ background: 'rgba(255,255,255,0.06)', color: '#d4d4d4', border: '1px solid rgba(255,255,255,0.1)' }}>
                      <span className="flex items-center justify-center gap-1.5"><RotateCcw size={12} /> Desfazer despacho</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-12 rounded-xl" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)' }}>
            <Zap size={24} className="text-gray-600 mx-auto mb-2" />
            <p className="text-xs text-gray-500">Nenhum pedido ativo</p>
          </div>
        )
      )}

      {tab === 'rota' && (
        <div className="space-y-3">
          <div className="rounded-xl p-3 flex flex-col md:flex-row md:items-center gap-2" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'rgba(34,211,238,0.12)' }}>
                <Route size={14} style={{ color: '#22d3ee' }} />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-white">Rota do dia · {routeStops.length} parada(s)</p>
                <p className="text-[10px] text-gray-500">
                  {routeDriver
                    ? `${routeSaved ? 'Ordem salva para hoje' : 'Sugestão pelo ponto mais próximo'} · ${routeSemPonto} sem ponto`
                    : `${routeSemMotoboy} pedido(s) sem motoboy · escolha quem leva cada um · ${routeSemPonto} sem ponto`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select className="input text-xs md:w-56" value={routeDriver} onChange={(e) => setRouteDriver(e.target.value)}>
                <option value="">Todos os entregadores</option>
                {drivers.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <a href="/entregador" target="_blank" rel="noreferrer" title="Abrir a tela do entregador no celular"
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold shrink-0"
                style={{ background: 'rgba(255,255,255,0.06)', color: '#d4d4d4', border: '1px solid rgba(255,255,255,0.1)' }}>
                <Smartphone size={12} /> Modo entregador
              </a>
            </div>
          </div>

          {routeLoading ? (
            <div className="text-center py-10 rounded-xl" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)' }}>
              <p className="text-xs text-gray-500">Montando a rota…</p>
            </div>
          ) : routeStops.length === 0 ? (
            <div className="text-center py-12 rounded-xl" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)' }}>
              <Route size={24} className="text-gray-600 mx-auto mb-2" />
              <p className="text-xs text-gray-500">Nenhuma entrega ativa para montar a rota</p>
            </div>
          ) : (
            <>
              <RouteMap origin={routeOrigin} stops={routeStops} height={240} />

              <div className="flex flex-wrap gap-2">
                <button onClick={geocodeMissing} disabled={!!routeBusy || routeStops.every((s: any) => s.coords)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold pdv-btn-hover disabled:opacity-50"
                  style={{ background: 'rgba(59,130,246,0.12)', color: '#60a5fa', border: '1px solid rgba(59,130,246,0.25)' }}>
                  <Crosshair size={12} /> {routeBusy === 'geo' ? 'Buscando…' : 'Buscar pontos'}
                </button>
                <button onClick={suggestRoute} disabled={!!routeBusy}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold pdv-btn-hover disabled:opacity-50"
                  style={{ background: 'rgba(255,255,255,0.06)', color: '#d4d4d4', border: '1px solid rgba(255,255,255,0.1)' }}>
                  <RefreshCw size={12} /> Ordem sugerida
                </button>
                <button onClick={saveRoute} disabled={!!routeBusy}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold text-black pdv-btn-hover disabled:opacity-50 ml-auto"
                  style={{ background: 'linear-gradient(135deg, #fbbf24, #f59e0b)' }}>
                  <Save size={12} /> {routeBusy === 'save' ? 'Salvando…' : 'Salvar ordem'}
                </button>
                {routeMapsLink() && (
                  <a href={routeMapsLink()} target="_blank" rel="noreferrer"
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold pdv-btn-hover"
                    style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.3)' }}>
                    <Navigation size={12} /> Abrir no Maps
                  </a>
                )}
                <button onClick={sendRouteWhatsApp} disabled={!routeStops.length}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold text-white pdv-btn-hover disabled:opacity-50"
                  style={{ background: 'rgba(37,211,102,0.16)', border: '1px solid rgba(37,211,102,0.35)', color: '#4ade80' }}>
                  <MessageCircle size={12} /> WhatsApp
                </button>
                <button onClick={copyRoute}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold pdv-btn-hover"
                  style={{ background: 'rgba(255,255,255,0.06)', color: '#d4d4d4', border: '1px solid rgba(255,255,255,0.1)' }}>
                  <Copy size={12} /> Copiar
                </button>
              </div>

              <DndContext sensors={sensors} collisionDetection={closestCenter}
                onDragStart={() => { draggingRef.current = true; }}
                onDragEnd={onStopDragEnd}
                onDragCancel={() => { draggingRef.current = false; }}>
                <SortableContext items={routeStops.map((s: any) => s.orderId)} strategy={verticalListSortingStrategy}>
                  <div className="space-y-1.5">
                    {routeStops.map((s: any, idx: number) => {
                      const st = ORDER_STATUS[s.status];
                      return (
                        <SortableStopRow key={s.orderId} id={s.orderId} index={idx}>
                          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-white">
                                #{s.number} · {s.customerName}
                              </p>
                              <p className="text-[10px] text-gray-400 truncate">{s.addressText || 'Sem endereço'}</p>
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                {st && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: st.bg, color: st.color }}>
                                    {st.label}
                                  </span>
                                )}
                                {s.driverName ? (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full inline-flex items-center gap-1"
                                    style={{ background: 'rgba(168,85,247,0.12)', color: '#c084fc' }}>
                                    <MotorcycleIcon size={9} /> {s.driverName}
                                  </span>
                                ) : (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full"
                                    style={{ background: 'rgba(245,158,11,0.12)', color: '#fbbf24' }}>
                                    sem motoboy
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1 shrink-0">
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full"
                                style={s.coords
                                  ? { background: 'rgba(34,197,94,0.12)', color: '#4ade80' }
                                  : { background: 'rgba(245,158,11,0.12)', color: '#fbbf24' }}>
                                {s.source === 'pino'
                                  ? 'ponto do cliente'
                                  : s.exact
                                    ? 'endereço exato'
                                    : s.coords ? 'ponto aproximado' : 'sem ponto'}
                              </span>
                              {s.entregueEm && (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(34,197,94,0.18)', color: '#86efac' }}>
                                  entregue
                                </span>
                              )}
                            </div>
                          </div>
                          {routeDriver === '' && (
                            <div className="flex items-center gap-1.5 mt-2">
                              <select
                                className="input text-[11px] py-1.5 flex-1"
                                value={s.driverId || ''}
                                disabled={routeBusy === s.orderId}
                                onChange={(e) => assignStop(s.orderId, e.target.value, s.number)}
                                title="Escolha o entregador desta parada">
                                <option value="">Sem motoboy — escolher…</option>
                                {drivers.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                              </select>
                            </div>
                          )}
                        </SortableStopRow>
                      );
                    })}
                  </div>
                </SortableContext>
              </DndContext>
              <p className="text-[9px] text-gray-600">Arraste pelo ícone à esquerda para mudar a ordem. A ordem vale só para hoje e para o entregador escolhido. Com “Todos os entregadores”, use o seletor de cada parada para atribuir o motoboy.</p>
            </>
          )}
        </div>
      )}

      {tab === 'entregadores' && (
        <div className="grid lg:grid-cols-2 gap-4">
          {/* Add Driver */}
          <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <p className="text-[10px] text-gray-500 uppercase tracking-wider font-bold mb-2">Novo entregador</p>
            <div className="flex gap-2">
              <input className="input flex-1 text-xs" placeholder="Nome" value={newDriverName} onChange={(e) => setNewDriverName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addDriver()} />
              <input className="input flex-1 text-xs" placeholder="Telefone" value={newDriverPhone} onChange={(e) => setNewDriverPhone(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addDriver()} />
              <button onClick={addDriver} className="px-3 py-2 rounded-xl text-white shrink-0 pdv-btn-hover" style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)' }}>
                <Plus size={14} />
              </button>
            </div>
          </div>

          {/* Driver List */}
          <div className="space-y-2">
            {drivers.map((d: any) => {
              const st = STATUS_MAP[d.status] || STATUS_MAP.offline;
              return (
                <div key={d.id} className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  {editingDriver === d.id ? (
                    <div className="space-y-2">
                      <div className="flex gap-2">
                        <input className="input flex-1 text-xs" placeholder="Nome" value={editDriverName} onChange={(e) => setEditDriverName(e.target.value)} />
                        <input className="input flex-1 text-xs" placeholder="Telefone" value={editDriverPhone} onChange={(e) => setEditDriverPhone(e.target.value)} />
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => updateDriver(d.id)} className="text-[10px] font-bold px-3 py-1.5 rounded-lg pdv-btn-hover" style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)', color: '#fff' }}><Check size={12} /></button>
                        <button onClick={() => setEditingDriver(null)} className="text-[10px] font-bold px-3 py-1.5 rounded-lg pdv-btn-hover" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}><X size={12} /></button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: st.bg }}>
                            <MotorcycleIcon size={14} style={{ color: st.color }} />
                          </div>
                          <div>
                            <p className="text-xs font-bold text-white">{d.name}</p>
                            {d.phone && <p className="text-[10px] text-gray-500">{d.phone}</p>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          {confirmDeleteDriver === d.id ? (
                            <>
                              <span className="text-[10px] font-bold" style={{ color: '#ef4444' }}>Excluir?</span>
                              <button title="Confirmar exclusão" onClick={() => deleteDriver(d.id)} className="p-1.5 rounded-lg pdv-hover" style={{ background: 'rgba(239,68,68,0.15)', color: '#ef4444' }}><Check size={12} /></button>
                              <button title="Cancelar" onClick={() => setConfirmDeleteDriver(null)} className="p-1.5 rounded-lg pdv-hover" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}><X size={12} /></button>
                            </>
                          ) : (
                            <>
                              <button title="Subir na lista" onClick={() => moveDriver(d.id, 'up')} className="p-1.5 rounded-lg pdv-hover text-gray-500 hover:text-emerald-400"><ChevronUp size={12} /></button>
                              <button title="Descer na lista" onClick={() => moveDriver(d.id, 'down')} className="p-1.5 rounded-lg pdv-hover text-gray-500 hover:text-emerald-400"><ChevronDown size={12} /></button>
                              <button title="Editar entregador" onClick={() => { setEditingDriver(d.id); setEditDriverName(d.name); setEditDriverPhone(d.phone || ''); }} className="p-1.5 rounded-lg pdv-hover text-gray-500 hover:text-blue-400"><Pencil size={12} /></button>
                              <button title="Excluir entregador" onClick={() => setConfirmDeleteDriver(d.id)} className="p-1.5 rounded-lg pdv-hover text-gray-500 hover:text-red-400"><Trash2 size={12} /></button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1">
                        {Object.entries(STATUS_MAP).map(([key, s]) => (
                          <button key={key} title={`Definir como ${s.label}`} onClick={() => setStatus(d.id, key)}
                            className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10px] font-bold pdv-btn-hover transition-all"
                            style={d.status === key
                              ? { background: s.bg, color: s.color, border: `1px solid ${s.color}40` }
                              : { background: 'rgba(255,255,255,0.04)', color: '#6b7280', border: '1px solid rgba(255,255,255,0.06)' }}>
                            {d.status === key ? <CircleDot size={8} /> : <Circle size={8} />}
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
            {drivers.length === 0 && (
              <div className="text-center py-8 rounded-xl" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)' }}>
                <Users size={24} className="text-gray-600 mx-auto mb-2" />
                <p className="text-xs text-gray-500">Nenhum entregador cadastrado</p>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'bairros' && (
        <div className="grid lg:grid-cols-2 gap-4 items-start">
          {/* Add Area */}
          <div className="min-w-0 rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] text-gray-500 uppercase tracking-wider font-bold">Novo bairro</p>
              <button onClick={ordenarAreasAZ} title="Colocar todos os bairros em ordem alfabética" className="text-[10px] font-bold px-2 py-1 rounded-lg pdv-hover" style={{ background: 'rgba(59,130,246,0.12)', color: '#60a5fa', border: '1px solid rgba(59,130,246,0.25)' }}>A-Z</button>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <select className="input text-xs w-44 shrink-0" value={newAreaCity} onChange={(e) => setNewAreaCity(e.target.value)}>
                <option value="Santana do Livramento">Santana do Livramento</option>
                <option value="Rivera">Rivera</option>
              </select>
              <input className="input flex-1 text-xs" placeholder="Bairro" value={newAreaName} onChange={(e) => setNewAreaName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addArea()} />
              <div className="relative w-24 shrink-0">
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-[11px] font-bold z-10 pointer-events-none">R$</span>
                <input className="input text-xs w-full" style={{ paddingLeft: '26px' }} type="number" placeholder="Taxa" value={newAreaFee} onChange={(e) => setNewAreaFee(e.target.value === '' ? '' : Number(e.target.value))} />
              </div>
              <button onClick={addArea} className="px-3 py-2 rounded-xl text-white shrink-0 pdv-btn-hover" style={{ background: 'linear-gradient(135deg, #3b82f6, #2563eb)' }}>
                <Plus size={14} />
              </button>
            </div>
          </div>

          {/* Areas List grouped by city */}
          <div className="space-y-4 min-w-0">
            {(['Santana do Livramento', 'Rivera'] as const).map((city) => {
              const cityAreas = areas.filter((a: any) => (a.city || 'Santana do Livramento') === city);
              if (cityAreas.length === 0) return null;
              return (
                <div key={city}>
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-2 h-2 rounded-full" style={{ background: city === 'Santana do Livramento' ? '#22c55e' : '#a855f7' }} />
                    <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: city === 'Santana do Livramento' ? '#22c55e' : '#a855f7' }}>{city}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.06)', color: '#6b7280' }}>{cityAreas.length}</span>
                  </div>
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragStart={() => { draggingRef.current = true; }}
                    onDragEnd={(e: DragEndEvent) => onAreaDragEnd(e, city)}
                    onDragCancel={() => { draggingRef.current = false; }}
                  >
                    <SortableContext items={cityAreas.map((a: any) => a.id)} strategy={verticalListSortingStrategy}>
                      <div className="space-y-1.5">
                        {cityAreas.map((a: any) => (
                          <SortableAreaRow key={a.id} id={a.id} dim={a.active === false}>
                            {editingArea === a.id ? (
                              <div className="space-y-2">
                                <select className="input text-xs w-full" value={editAreaCity} onChange={(e) => setEditAreaCity(e.target.value)}>
                                  <option value="Santana do Livramento">Santana do Livramento</option>
                                  <option value="Rivera">Rivera</option>
                                </select>
                                <div className="flex flex-wrap gap-2 items-center">
                                  <input className="input flex-1 min-w-[120px] text-xs" placeholder="Bairro" value={editAreaName} onChange={(e) => setEditAreaName(e.target.value)} />
                                  <div className="relative w-24 shrink-0">
                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-[11px] font-bold z-10 pointer-events-none">R$</span>
                                    <input className="input text-xs w-full" style={{ paddingLeft: '26px' }} type="number" value={editAreaFee} onChange={(e) => setEditAreaFee(Number(e.target.value))} />
                                  </div>
                                  <button onClick={() => updateArea(a.id)} className="p-1.5 rounded-lg pdv-hover" style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)', color: '#fff' }}><Check size={12} /></button>
                                  <button onClick={() => setEditingArea(null)} className="p-1.5 rounded-lg pdv-hover" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}><X size={12} /></button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                  <MapPin size={12} className="text-gray-500 shrink-0" />
                                  <span className="text-xs font-bold text-white">{a.name}</span>
                                  <span className="text-[10px] font-bold" style={{ color: '#22c55e' }}>+{BRL(a.fee)}</span>
                                </div>
                                <div className="flex items-center gap-1 ml-auto">
                                  {confirmDeleteArea === a.id ? (
                                    <>
                                      <span className="text-[10px] font-bold" style={{ color: '#ef4444' }}>Excluir?</span>
                                      <button title="Confirmar exclusão" onClick={() => deleteArea(a.id)} className="p-1.5 rounded-lg pdv-hover" style={{ background: 'rgba(239,68,68,0.15)', color: '#ef4444' }}><Check size={12} /></button>
                                      <button title="Cancelar" onClick={() => setConfirmDeleteArea(null)} className="p-1.5 rounded-lg pdv-hover" style={{ background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}><X size={12} /></button>
                                    </>
                                  ) : (
                                    <>
                                      <button title={a.active !== false ? 'Desativar' : 'Ativar'} onClick={() => toggleAreaActive(a.id, !(a.active !== false))} className="p-1.5 rounded-lg pdv-hover" style={{ color: a.active !== false ? '#22c55e' : '#6b7280' }}>
                                        {a.active !== false ? <CircleDot size={12} /> : <Ban size={12} />}
                                      </button>
                                      <button title="Editar" onClick={() => { setEditingArea(a.id); setEditAreaName(a.name); setEditAreaFee(a.fee); setEditAreaCity(a.city || 'Santana do Livramento'); }} className="p-1.5 rounded-lg pdv-hover text-gray-500 hover:text-blue-400"><Pencil size={12} /></button>
                                      <button title="Excluir" onClick={() => setConfirmDeleteArea(a.id)} className="p-1.5 rounded-lg pdv-hover text-gray-500 hover:text-red-400"><Trash2 size={12} /></button>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </SortableAreaRow>
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                </div>
              );
            })}
            {areas.length === 0 && (
              <div className="text-center py-8 rounded-xl" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)' }}>
                <LayoutGrid size={24} className="text-gray-600 mx-auto mb-2" />
                <p className="text-xs text-gray-500">Nenhum bairro configurado</p>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'relatorio' && (
        <div className="space-y-3">
          {drivers.map((d: any) => {
            const completedOrders = reportOrders.filter((o: any) => o.driverId === d.id && o.status === 'concluido');
            const activeOrders = reportOrders.filter((o: any) => o.driverId === d.id && !['concluido', 'cancelado'].includes(o.status));
            const totalFees = completedOrders.reduce((s: number, o: any) => s + (o.deliveryFee || 0), 0);
            const totalValue = completedOrders.reduce((s: number, o: any) => s + o.total, 0);
            const st = STATUS_MAP[d.status] || STATUS_MAP.offline;

            return (
              <div key={d.id} className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: st.bg }}>
                      <MotorcycleIcon size={14} style={{ color: st.color }} />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-white">{d.name}</p>
                      <p className="text-[10px] text-gray-500">{d.phone || 'Sem telefone'}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <p className="text-[9px] text-gray-500 uppercase">Corridas</p>
                      <p className="text-sm font-black text-white">{completedOrders.length}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[9px] text-gray-500 uppercase">Taxas</p>
                      <p className="text-sm font-black" style={{ color: '#22c55e' }}>{BRL(totalFees)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[9px] text-gray-500 uppercase">Total</p>
                      <p className="text-sm font-black text-white">{BRL(totalValue)}</p>
                    </div>
                  </div>
                </div>

                {activeOrders.length > 0 && (
                  <div className="mb-2 space-y-0.5">
                    {activeOrders.map((o: any) => (
                      <div key={o.id} className="flex items-center justify-between py-1 px-2 rounded-lg" style={{ background: 'rgba(245,158,11,0.08)' }}>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black text-white">#{o.number}</span>
                          <span className="text-[10px] text-gray-400">{o.customerName}</span>
                        </div>
                        <span className="text-[10px] font-bold text-amber-400">{o.status}</span>
                      </div>
                    ))}
                  </div>
                )}

                {completedOrders.length > 0 ? (
                  <div className="max-h-36 overflow-y-auto space-y-0.5">
                    {completedOrders.map((o: any) => (
                      <div key={o.id} className="flex items-center justify-between py-1 px-2 rounded-lg" style={{ background: 'rgba(255,255,255,0.02)' }}>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black text-white">#{o.number}</span>
                          <span className="text-[10px] text-gray-400">{o.customerName}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-[10px] text-gray-500 truncate max-w-[120px]">{o.addressText?.split(',')[0] || ''}</span>
                          <span className="text-[10px] font-bold" style={{ color: '#22c55e' }}>+{BRL(o.deliveryFee || 0)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : activeOrders.length === 0 && (
                  <p className="text-[10px] text-gray-600 text-center py-2">Nenhuma entrega registrada</p>
                )}
              </div>
            );
          })}

          {/* Total Geral */}
          <div className="rounded-xl p-4" style={{ background: 'linear-gradient(135deg, rgba(245,158,11,0.08), rgba(225,29,72,0.08))', border: '1px solid rgba(245,158,11,0.2)' }}>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] text-gray-400 uppercase tracking-wider font-bold">Total a pagar motoboys</p>
                <p className="text-[10px] text-gray-500">{drivers.length} entregador(es) · {reportOrders.filter((o: any) => o.status === 'concluido').length} entrega(s) concluída(s)</p>
              </div>
              <p className="text-lg font-black" style={{ color: '#f59e0b' }}>
                {BRL(reportOrders.filter((o: any) => o.status === 'concluido').reduce((s: number, o: any) => s + (o.deliveryFee || 0), 0))}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
