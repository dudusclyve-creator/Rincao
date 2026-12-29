'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useCart } from '@/lib/store';
import { isOpenNow, buildWhatsMessage, showToast, maskPhone, maskCpf, docValido, waNumber, openWhatsApp, norm, titleCase, formatCoords, mapsRouteLink, absoluteUrl, type CartAddon, type Coords } from '@/lib/utils';
import { parseAddress as parseAddressText, flattenZones } from '@/lib/address';
import { numero as lerNumero } from '@/lib/entrada';
import { validarNome, validarTelefone, validarRua, validarNumero, validarCep } from '@/lib/validacao';
import { PixQr } from '@/components/PixQr';
import { MoedaProvider, useMoeda, formatarMoeda } from '@/lib/moeda';
import MoedaSelector from '@/components/MoedaSelector';
import { notaComMoeda } from '@/lib/moeda-nota';
import { addonMax, stepAddon } from '@/lib/addons';
import {
  Star, Heart, Search, RotateCcw, Utensils, Sparkles, Flame, Snowflake, MapPin,
  AlertTriangle, Bike, Footprints, ClipboardList, Smartphone, Banknote,
  CreditCard, Check, ClipboardCopy, Package, Pizza, Cookie, Sandwich, CupSoda,
  Drumstick, PlusCircle, CheckCircle2, X, Link2
} from 'lucide-react';

type Product = any;

// mapa do ponto exato: carrega só no navegador
const MapPinPicker = dynamic(() => import('@/components/MapPinPicker'), { ssr: false, loading: () => null });

const CATEGORY_ICON: Record<string, any> = {
  COMBOS: Sandwich, 'CAIXAS E TÁBUAS': Package, XIS: Sandwich, 'XIS FAMÍLIA': Sandwich, TORRADAS: Cookie,
  'CACHORRO QUENTE': Sandwich, PASTÉIS: Cookie, PIZZAS: Pizza, PORÇÕES: Drumstick,
  ADICIONAIS: PlusCircle, BEBIDAS: CupSoda,
  Combos: Sandwich, 'Caixas e Tábuas': Package, Xis: Sandwich, 'Xis Família': Sandwich, Torradas: Cookie,
  'Cachorro Quente': Sandwich, Pastéis: Cookie, Pizzas: Pizza, Porções: Drumstick,
  Adicionais: PlusCircle, Bebidas: CupSoda,
};

function CatIcon({ name, size = 24 }: { name?: string; size?: number }) {
  const Ico = CATEGORY_ICON[name || ''] || Utensils;
  return <Ico size={size} />;
}

const WA_GREEN = '#25D366';

// Paleta exata do referência
const C = {
  bg: '#3A2010',
  bgCard: '#5c3a1e',
  bgCardHover: '#6b4423',
  bgChip: '#3a2515',
  bgChipActive: '#4a3020',
  textName: '#e8d5c0',
  textPrice: '#d4a574',
  textDesc: '#a08060',
  textMuted: '#7a6a5a',
  textLight: '#f0e6d8',
  border: '#4a3525',
};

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

function CardapioPageInner() {
  const [data, setData] = useState<any>(null);
  const { fmt, uyuPorReal, setUyuPorReal, moeda } = useMoeda();
  const [cat, setCat] = useState('all');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<Product | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartStep, setCartStep] = useState(0);
  const [checkout, setCheckout] = useState(false);
  const [addressOpen, setAddressOpen] = useState(false);
  const [deliveryType, setDeliveryType] = useState('');
  const [addressText, setAddressText] = useState('');
  const [deliveryStep, setDeliveryStep] = useState(0);
  const [deliveryCity, setDeliveryCity] = useState('');
  const [deliveryBairro, setDeliveryBairro] = useState('');
  const [deliveryStreet, setDeliveryStreet] = useState('');
  const [deliveryNum, setDeliveryNum] = useState('');
  const [deliveryComp, setDeliveryComp] = useState('');
  // CEP + ponto exato (mapa). As coordenadas vão junto do pedido.
  const [deliveryCep, setDeliveryCep] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [deliveryCoords, setDeliveryCoords] = useState<Coords | null>(null);
  // validação na hora do endereço (rua, número aceitando s/n, CEP de 8 dígitos)
  const [addrTocados, setAddrTocados] = useState<Record<string, boolean>>({});
  const [addrFocado, setAddrFocado] = useState('');
  const addrVer = (campo: string) => !!addrTocados[campo] || addrFocado === campo;
  const addrTocar = (campo: string) => setAddrTocados((t) => (t[campo] ? t : { ...t, [campo]: true }));
  const erroCep = addrVer('cep') ? validarCep(deliveryCep) : '';
  const erroRua = addrVer('rua') ? validarRua(deliveryStreet) : '';
  const erroNum = addrVer('num') ? validarNumero(deliveryNum) : '';
  const cart = useCart();
  const tabsRef = useRef<HTMLDivElement>(null);
  const [deliveryZones, setDeliveryZones] = useState<Record<string, { name: string; fee: number }[]>>(DELIVERY_ZONES_FALLBACK);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [lastOrder, setLastOrder] = useState<any>(null);
  const [hideRepeat, setHideRepeat] = useState(false);
  const [repeatItems, setRepeatItems] = useState<any[]>([]);
  const [savedAddress, setSavedAddress] = useState<any>(null);
  // mesa veio do QR code (?mesa=<id>): o pedido sai com o numero da mesa
  const [mesa, setMesa] = useState<any>(null);
  const isPickupLabel = (a: string) => a === 'Retirada no local' || a === 'Consumo no local';
  const realAddress = (v: string) => (v && !isPickupLabel(v) ? v : '');
  // Trocar entre entrega/retirada/consumo no local nunca apaga o endereço digitado:
  // o tipo manda no pedido e a entrega volta com o mesmo endereço salvo.
  const applyMode = (id: string) => {
    const addr = realAddress(addressText) || realAddress(String(savedAddress?.addressText || ''));
    setDeliveryType(id);
    setAddressText(addr);
    try {
      const prev = JSON.parse(localStorage.getItem('cardapio_saved_address') || 'null');
      const sa = { phone: prev?.phone || '', addressText: addr, deliveryType: id, coords: prev?.coords || null, cep: prev?.cep || '' };
      localStorage.setItem('cardapio_saved_address', JSON.stringify(sa));
      setSavedAddress(sa);
    } catch {}
  };

  // CEP preenche a rua e, quando bate com as áreas de entrega, já deixa o
  // bairro certo selecionado. Sem CEP o cliente segue preenchendo na mão.
  const buscarCep = async (valor: string) => {
    const digits = String(valor || '').replace(/\D/g, '');
    if (digits.length !== 8) { showToast('CEP incompleto — informe os 8 dígitos', 'warning'); return; }
    setCepLoading(true);
    try {
      const r = await fetch(`/api/cep?cep=${digits}`).then((x) => x.json()).catch(() => null);
      if (!r || r.error) { showToast(r?.error || 'CEP não encontrado — preencha o endereço manualmente', 'warning'); return; }
      if (r.street) setDeliveryStreet(titleCase(r.street));
      const cidade = Object.keys(deliveryZones).find((c) => norm(c) === norm(r.city));
      if (!cidade) {
        if (r.city) showToast(`CEP de ${titleCase(r.city)} — fora das áreas de entrega`, 'warning', 5000);
        return;
      }
      const bairro = (deliveryZones[cidade] || []).find((z) => norm(z.name) === norm(r.district));
      if (bairro) {
        setDeliveryCity(cidade);
        setDeliveryBairro(bairro.name);
        setDeliveryCoords(null);
      } else {
        showToast(`Bairro "${r.district || '—'}" não está na lista — escolha o mais próximo`, 'warning', 5000);
      }
    } finally {
      setCepLoading(false);
    }
  };

  useEffect(() => {
    try {
      const fav = localStorage.getItem('cardapio_favorites');
      if (fav) setFavorites(JSON.parse(fav));
      const lo = localStorage.getItem('cardapio_last_order');
      if (lo) setLastOrder(JSON.parse(lo));
      // quando o cliente abriu pelo QR da mesa, o endereco salvo nao vale:
      // a mesa manda no tipo de pedido e no endereco.
      const mesaParam = new URLSearchParams(window.location.search).get('mesa');
      if (mesaParam) return;
      const sa = localStorage.getItem('cardapio_saved_address');
      if (sa) {
        const parsed = JSON.parse(sa);
        setSavedAddress(parsed);
        if (parsed?.addressText || parsed?.deliveryType) {
          const at = String(parsed.addressText || '');
          let dt = parsed.deliveryType || (at ? 'entrega' : '');
          if (isPickupLabel(at) && dt === 'entrega') dt = at === 'Retirada no local' ? 'retirada' : 'local'; // corrige dado antigo salvo com tipo errado
          setAddressText(at);
          if (dt) setDeliveryType(dt);
        }
        // ponto exato salvo: o cliente que pediu uma vez já volta com o pino
        const sc = parsed?.coords;
        if (sc && Number.isFinite(Number(sc.lat)) && Number.isFinite(Number(sc.lng))) {
          setDeliveryCoords({ lat: Number(sc.lat), lng: Number(sc.lng) });
        }
        if (parsed?.cep) setDeliveryCep(String(parsed.cep));
      }
    } catch {}
  }, []);

  // QR da mesa: resolve o id (ou o numero, por compatibilidade) no /api/tables
  // e trava o pedido como consumo no local daquela mesa.
  useEffect(() => {
    const mesaParam = new URLSearchParams(window.location.search).get('mesa');
    if (!mesaParam) return;
    let alive = true;
    fetch('/api/tables')
      .then((r) => r.json())
      .then((tables: any[]) => {
        if (!alive || !Array.isArray(tables)) return;
        const digits = mesaParam.replace(/\D/g, '');
        const t = tables.find((x: any) => x.id === mesaParam)
          || (digits ? tables.find((x: any) => String(x.number).replace(/\D/g, '') === digits) : null);
        if (!t) return;
        setMesa(t);
        setDeliveryType('local');
        setAddressText(String(t.number).toUpperCase());
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => { setRepeatItems(lastOrder?.items || []); }, [lastOrder]);
  useEffect(() => { fetch('/api/menu').then((r) => r.json()).then(setData); }, []);
  // câmbio do peso uruguaio definido no painel (só exibição; pedidos em reais)
  useEffect(() => {
    fetch('/api/settings', { cache: 'no-store' })
      .then((r) => r.json())
      .then((s: any) => { if (s?.uyuPorReal) setUyuPorReal(Number(s.uyuPorReal)); })
      .catch(() => {});
  }, [setUyuPorReal]);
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

  const selectCat = (id: string) => {
    setCat(id);
    if (tabsRef.current) {
      const tab = tabsRef.current.querySelector(`[data-tab-id='${id}']`) as HTMLElement | null;
      tab?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  };

  const toggleFav = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem('cardapio_favorites', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const repeatLastOrder = () => {
    if (!repeatItems.length) return;
    for (const it of repeatItems) {
      cart.add({ key: Math.random().toString(36), productId: it.productId, name: it.name, unitPrice: it.unitPrice, qty: it.qty, note: it.note || '', addons: it.addons || [] });
    }
    showToast(`Pedido #${lastOrder.number} repetido!`, 'success');
    setCartOpen(true);
  };

  const repeatQty = repeatItems.reduce((s: number, i: any) => s + i.qty, 0);
  const repeatTotal = repeatItems.reduce((s: number, i: any) => s + i.unitPrice * i.qty + (i.addons || []).reduce((s2: number, a: any) => s2 + (a.price || 0) * (a.qty || 1), 0), 0);

  const open = useMemo(() => data?.restaurant ? isOpenNow(data.restaurant.hoursJson, data.restaurant.isOpenManual) : true, [data]);
  const products: Product[] = useMemo(() => {
    let p = data?.products || [];
    const activeCats = new Set((data?.categories || []).map((c: any) => c.id));
    // itens marcados como "oculto no cardápio" (feito pelo PDV) só existem no
    // PDV para venda manual — aqui somem por completo, inclusive da busca.
    p = p.filter((x: any) => !x.hiddenFromMenu && (!x.categoryId || activeCats.has(x.categoryId)));
    if (cat === 'best') p = p.filter((x: any) => x.bestSeller);
    else if (cat === 'fav') p = p.filter((x: any) => favorites.includes(x.id));
    else if (cat !== 'all') p = p.filter((x: any) => x.categoryId === cat);
    if (search) p = p.filter((x: any) => norm(x.name + ' ' + x.description).includes(norm(search)));
    return p;
  }, [data, cat, search, favorites]);

  // categorias com pelo menos 1 item visível (categoria só com itens ocultos
  // também some do cardápio, mas continua no PDV)
  const visibleCategories = useMemo(() => {
    const withVisible = new Set(
      (data?.products || []).filter((p: any) => !p.hiddenFromMenu).map((p: any) => p.categoryId),
    );
    return (data?.categories || []).filter((c: any) => withVisible.has(c.id));
  }, [data]);

  const catName = useMemo(() => {
    if (cat === 'all') return 'Todos';
    if (cat === 'best') return 'Mais pedidos';
    if (cat === 'fav') return 'Favoritos';
    return data?.categories?.find((c: any) => c.id === cat)?.name || '';
  }, [cat, data]);

  const grouped = useMemo(() => {
    if (cat !== 'all' || search) return [{ name: catName, items: products }];
    const catOrder = ((data?.categories || []) as any[]).reduce<Record<string, number>>((acc, c: any, i) => { acc[c.id] = c.order ?? i; return acc; }, {});
    const catNameById = ((data?.categories || []) as any[]).reduce<Record<string, string>>((acc, c: any) => { acc[c.id] = c.name; return acc; }, {});
    const groups = new Map<string, { order: number; items: Product[] }>();
    for (const p of products) {
      const cn = p.category?.name || 'Outros';
      const cid = p.categoryId || '';
      if (!groups.has(cn)) groups.set(cn, { order: catOrder[cid] ?? 999, items: [] });
      groups.get(cn)!.items.push(p);
    }
    return Array.from(groups.entries())
      .map(([name, { order, items }]) => ({ name, items, order }))
      .sort((a, b) => a.order - b.order)
      .map(({ name, items }) => ({ name, items }));
  }, [products, cat, search, catName, data?.categories]);

  if (!data) return <div className="min-h-screen flex items-center justify-center" style={{ background: C.bg }}><p className="font-bold animate-pulse" style={{ color: C.textMuted }}>Carregando…</p></div>;
  const R = data.restaurant;
  // taxa de entrega: vale a taxa do bairro escolhido (o R.deliveryFee é só o
  // valor padrão para quando o cliente digita um endereço livre)
  const enderecoZona = parseAddressText(addressText, flattenZones(deliveryZones));
  const zonaSelecionada =
    (deliveryZones[enderecoZona.city] || []).find((z) => z.name === enderecoZona.district) ||
    (deliveryZones[deliveryCity] || []).find((z) => z.name === deliveryBairro) ||
    null;
  const taxaEntrega = deliveryType === 'entrega' ? (zonaSelecionada ? zonaSelecionada.fee : R.deliveryFee) : 0;
  const totalItems = cart.items.reduce((s: number, i: any) => s + i.qty, 0);

  return (
    <div className="font-menu min-h-screen overflow-x-hidden" style={{ background: C.bg, color: C.textLight }}>
      {/* ===== HEADER FIXO ===== */}
      <header className="sticky top-0 z-30 backdrop-blur" style={{ background: C.bg + 'f0' }}>
        <div className="max-w-[1400px] mx-auto px-4 lg:px-8 h-12 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="font-black text-sm lg:text-base truncate" style={{ color: C.textLight }}>Rincão Lanches</h1>
            <span className="flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white shrink-0" style={{ background: open ? WA_GREEN : '#dc2626' }}>
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              {open ? 'Aberto' : 'Fechado'}
            </span>
            <span className="text-[10px] hidden sm:inline" style={{ color: C.textMuted }}>• 30–45 min</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
          <MoedaSelector />
          <a href={`https://wa.me/${waNumber(R.whatsapp)}`} target="_blank" className="flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold text-white shrink-0" style={{ background: WA_GREEN }}>
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
            WhatsApp
          </a>
          </div>
        </div>
      </header>

      {/* ===== BANNER ===== */}
      <div className="relative w-full overflow-hidden">
        <div className="relative h-[200px] sm:h-[240px] lg:h-[320px] overflow-hidden">
          {R.bannerUrl
            ? <img src={R.bannerUrl} alt="" className="w-full h-full object-cover" />
            : <div className="w-full h-full" style={{ background: `linear-gradient(180deg, ${C.bgCard} 0%, ${C.bg} 100%)` }} />}
          <div className="absolute inset-0" style={{ background: `linear-gradient(to top, ${C.bg}, ${C.bg}80 40%, transparent)` }} />
        </div>
        <div className="absolute bottom-0 inset-x-0 px-4 sm:px-6 lg:px-10 pb-3 lg:pb-4">
          <div className="flex items-end gap-3 sm:gap-4">
            {R.logoUrl && <img src={R.logoUrl} alt={R.name} className="w-20 h-20 sm:w-28 sm:h-28 lg:w-36 lg:h-36 rounded-full object-cover shadow-2xl shrink-0" style={{ border: `3px solid ${C.border}` }} />}
            <div className="min-w-0">
              <h2 className="font-black text-lg sm:text-xl lg:text-2xl truncate" style={{ color: C.textLight }}>{R.name}</h2>
              <p className="text-[10px] lg:text-xs mt-0.5 italic truncate" style={{ color: C.textMuted }}>O melhor sabor da fronteira</p>
              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                {/* o pin fica parado; so o endereco desliza para a esquerda */}
                <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: '#d4a574' }}><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
                <div className="overflow-hidden min-w-0 flex-1">
                  <div className="marquee-endereco">
                    <span className="text-[10px] lg:text-xs pr-10 whitespace-nowrap" style={{ color: C.textMuted }}>{R.address}</span>
                    <span className="text-[10px] lg:text-xs pr-10 whitespace-nowrap" aria-hidden="true" style={{ color: C.textMuted }}>{R.address}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="sticky top-12 z-20 border-b" style={{ background: C.bg, borderColor: C.border + '30' }}>
        <div className="max-w-[1400px] mx-auto overflow-x-auto scrollbar-hide">
          <div className="flex gap-2 px-4 lg:px-8 py-2.5 min-w-max">
            <button onClick={() => selectCat('all')} data-tab-id="all" className="whitespace-nowrap rounded-full px-4 py-1.5 text-[11px] font-bold transition" style={cat === 'all' ? { background: C.bgChipActive, color: C.textLight } : { background: C.bgChip, color: C.textMuted }}>Todos</button>
            <button onClick={() => selectCat('best')} data-tab-id="best" className="whitespace-nowrap rounded-full px-4 py-1.5 text-[11px] font-bold transition" style={cat === 'best' ? { background: C.bgChipActive, color: C.textLight } : { background: C.bgChip, color: C.textMuted }}><span className="inline-flex items-center gap-1"><Star size={11} /> Mais pedidos</span></button>
            <button onClick={() => selectCat('fav')} data-tab-id="fav" className="whitespace-nowrap rounded-full px-4 py-1.5 text-[11px] font-bold transition" style={cat === 'fav' ? { background: C.bgChipActive, color: C.textLight } : { background: C.bgChip, color: C.textMuted }}><span className="inline-flex items-center gap-1"><Heart size={11} /> Favoritos</span></button>
            {visibleCategories.map((c: any) => (
              <button key={c.id} onClick={() => selectCat(c.id)} className="whitespace-nowrap rounded-full px-4 py-1.5 text-[11px] font-bold transition" style={cat === c.id ? { background: C.bgChipActive, color: C.textLight } : { background: C.bgChip, color: C.textMuted }}>{titleCase(c.name)}</button>
            ))}
          </div>
        </div>
      </div>

      {/* ===== BUSCA (mobile) ===== */}
      <div className="lg:hidden px-4 py-2">
        <input className="w-full rounded-xl px-4 py-2 text-sm outline-none" style={{ background: C.bgChip, border: `1px solid ${C.border}`, color: C.textLight }} placeholder="Buscar…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {/* ===== CONTEÚDO ===== */}
      <div className="max-w-[1400px] mx-auto px-4 lg:px-8">
        <div className="lg:flex lg:gap-4">
        <main className="flex-1 min-w-0 pb-32 lg:pb-8">
          {!open && <div className="rounded-xl p-3 text-sm font-bold text-center mb-4" style={{ background: '#3a1515', color: '#f87171', border: '1px solid #5a2020' }}>Estamos fechados no momento.</div>}

          {mesa && (
            <div className="rounded-xl p-3 text-sm font-bold text-center mb-4 flex items-center justify-center gap-2" style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.3)' }}>
              <Utensils size={15} /> Você está na <span className="font-black">{mesa.number}</span> — seu pedido já sai com o número da mesa.
            </div>
          )}

          {repeatItems.length > 0 && cart.items.length === 0 && !hideRepeat && (
            <div className="mb-4 rounded-2xl overflow-hidden" style={{ background: 'rgba(107,58,31,0.25)', border: `1px solid ${C.border}` }}>
              <div className="flex items-center gap-3 px-4 pt-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0" style={{ background: C.bgChip, border: `1px solid ${C.border}` }}><RotateCcw size={17} /></div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold" style={{ color: C.textName }}>Seu último pedido</p>
                  <p className="text-[10px] truncate" style={{ color: C.textMuted }}>
                    #{lastOrder?.number}{lastOrder?.date ? ` • ${lastOrder.date}` : ''} • {repeatQty} {repeatQty === 1 ? 'item' : 'itens'}
                  </p>
                </div>
                <span className="text-sm font-extrabold shrink-0" style={{ color: C.textPrice }}>{fmt(repeatTotal)}</span>
                <button onClick={() => setHideRepeat(true)} title="Não mostrar mais" className="w-7 h-7 rounded-full flex items-center justify-center text-xs shrink-0 transition hover:opacity-70" style={{ background: 'rgba(0,0,0,0.25)', color: C.textMuted }}>✕</button>
              </div>
              <ul className="px-4 py-2.5 space-y-1.5 max-h-40 overflow-y-auto">
                {repeatItems.map((it: any, idx: number) => (
                  <li key={idx} className="flex items-start gap-2 text-[11px]">
                    <span className="font-bold shrink-0 w-6 text-right" style={{ color: C.textPrice }}>{it.qty}×</span>
                    <span className="flex-1 min-w-0">
                      <span className="font-semibold" style={{ color: C.textName }}>{titleCase(it.name)}</span>
                      {it.note && <span className="block text-[9px] italic" style={{ color: C.textMuted }}>obs: {it.note}</span>}
                      {it.addons?.length > 0 && (
                        <span className="block text-[9px]" style={{ color: C.textMuted }}>
                          + {it.addons.map((a: any) => a.qty > 1 ? `${a.qty}x ${titleCase(a.name)}` : titleCase(a.name)).join(', ')}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-semibold" style={{ color: C.textDesc }}>{fmt(it.unitPrice * it.qty)}</span>
                    <button onClick={() => setRepeatItems((prev) => prev.filter((_, i) => i !== idx))} title="Remover da repetição" className="shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[10px] transition hover:scale-110" style={{ background: 'rgba(0,0,0,0.3)', color: C.textMuted }}>✕</button>
                  </li>
                ))}
              </ul>
              <div className="px-4 pb-3">
                <button onClick={repeatLastOrder} className="w-full rounded-xl py-3 text-xs font-bold text-white flex items-center justify-center gap-2 transition-all duration-200 hover:brightness-110 active:scale-[0.98]" style={{ background: 'linear-gradient(135deg, #d97706, #b45309)', boxShadow: '0 4px 14px rgba(217,119,6,0.3)' }}>
                  <span className="inline-flex items-center gap-2"><RotateCcw size={14} /> Repetir este pedido</span>{repeatQty < (lastOrder?.items || []).reduce((s: number, i: any) => s + i.qty, 0) ? ' (selecionados)' : ''}
                </button>
              </div>
            </div>
          )}

          {search && <p className="text-xs mb-3" style={{ color: C.textMuted }}>Resultados para "{search}"</p>}

          {grouped.map((group) => (
            <div key={group.name} className="mb-5">
              <div className="flex items-center justify-between mb-2.5">
                <span className="rounded-full px-4 py-1 text-[11px] font-bold" style={{ background: C.bgChip, color: C.textName }}>{titleCase(group.name)}</span>
                <span className="text-[10px]" style={{ color: C.textMuted }}>{group.items.length} {group.items.length === 1 ? 'item' : 'itens'}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {group.items.map((p: any) => {
                  const price = p.promoPrice ?? p.price;
                  const soldOut = !p.available;
                  return (
                    <button key={p.id} onClick={() => !soldOut && open && setModal(p)} disabled={soldOut || !open} className="flex gap-2.5 sm:gap-3 p-2 sm:p-2.5 rounded-xl text-left transition disabled:cursor-not-allowed group relative" style={{ background: C.bgCard, border: soldOut ? '2px solid #dc2626' : `1px solid ${C.border}40` }}>
                      <span onClick={(e) => { e.stopPropagation(); toggleFav(p.id); }} className="absolute bottom-1.5 right-1.5 z-20 w-7 h-7 rounded-full flex items-center justify-center text-sm cursor-pointer transition-all duration-200 hover:scale-125" style={{ background: 'rgba(0,0,0,0.3)', backdropFilter: 'blur(4px)' }} title="Favoritar">
                        {favorites.includes(p.id) ? <Heart size={14} fill="#ef4444" color="#ef4444" /> : <Heart size={14} color="#e8d5c0" />}
                      </span>
                      <div className="relative w-16 h-16 sm:w-20 sm:h-20 lg:w-24 lg:h-24 rounded-lg shrink-0" style={{ background: C.bg }}>
                        <div className="w-full h-full rounded-lg overflow-hidden" style={{ filter: soldOut ? 'grayscale(0.5) brightness(0.8)' : 'none' }}>
                          {p.photoUrl ? <img src={p.photoUrl} alt="" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" /> : <span className="flex items-center justify-center h-full" style={{ color: C.textMuted }}><CatIcon name={p.category?.name} size={30} /></span>}
                        </div>
                        {p.promoPrice && <span className="absolute top-0 left-0 rounded-br-lg rounded-tl-lg px-1.5 sm:px-2 py-0.5 text-[9px] sm:text-[10px] font-black text-white bg-red-600 shadow-md z-10">-{Math.round(Math.abs((p.promoPrice - p.price) / p.price) * 100)}%</span>}
                      </div>
                      {soldOut && <span className="absolute top-2 left-2 sm:top-2.5 sm:left-2.5 rounded-md px-1.5 sm:px-2 py-0.5 text-[8px] sm:text-[9px] font-bold text-white bg-red-600 shadow-lg z-10">Esgotado</span>}
                      <div className="flex-1 min-w-0 flex flex-col justify-between" style={{ opacity: soldOut ? 0.5 : 1 }}>
                        <div className="min-w-0">
                          <div className="flex items-start gap-1.5">
                            <h3 className="font-bold text-[11px] sm:text-xs lg:text-sm truncate" style={{ color: C.textName }}>{titleCase(p.name)}</h3>
                            <div className="hidden sm:flex items-center gap-0.5 flex-shrink-0">
                              {p.newArrival && <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-bold text-white" style={{ background: 'linear-gradient(to right, #15803d, #22c55e)' }}><span className="inline-flex items-center gap-1"><Sparkles size={10} /> Novidade</span></span>}
                              {p.bestSeller && <span className="badge-popular inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-bold text-white" style={{ background: 'linear-gradient(to right, #c2410c, #f59e0b)' }}><span className="inline-flex items-center gap-1"><Flame size={10} /> Popular</span></span>}
                              {p.category?.name?.toLowerCase() === 'bebidas' && <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-bold text-white" style={{ background: 'linear-gradient(to right, #0369a1, #38bdf8)' }}><span className="inline-flex items-center gap-1"><Snowflake size={10} /> Gelado</span></span>}
                              {p.promoPrice && <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-bold text-white" style={{ background: 'linear-gradient(to right, #b45309, #f59e0b)' }}>Promoção</span>}
                            </div>
                          </div>
                          <p className="text-[9px] sm:text-[10px] lg:text-[11px] line-clamp-2 mt-0.5 leading-relaxed" style={{ color: C.textDesc }}>{titleCase(p.description)}</p>
                        </div>
                        <div className="flex items-end justify-between gap-1.5 pr-8">
                          <div className="min-w-0">
                            {p.promoPrice ? (
                              <>
                                <p className="text-[10px] sm:text-[11px] font-semibold leading-none" style={{ color: '#f87171' }}>
                                  De <s className="font-extrabold">{fmt(p.price)}</s> por
                                </p>
                                <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                  <p className="font-extrabold text-lg sm:text-xl lg:text-2xl leading-tight tabular-nums" style={{ color: '#22c55e' }}>{fmt(price)}</p>
                                  <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[9px] sm:text-[10px] font-black tabular-nums" style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.3)' }}>
                                    Economize {fmt(p.price - p.promoPrice)}
                                  </span>
                                </div>
                              </>
                            ) : (
                              <p className="font-extrabold text-xs sm:text-sm lg:text-base" style={{ color: C.textPrice }}>{fmt(price)}</p>
                            )}
                          </div>
                          <div className="sm:hidden flex items-center gap-0.5 flex-wrap justify-end shrink-0">
                            {p.newArrival && <span className="inline-flex items-center rounded-full px-1.5 py-0.5 text-[8px] font-bold text-white" style={{ background: 'linear-gradient(to right, #15803d, #22c55e)' }}><span className="inline-flex items-center gap-1"><Sparkles size={10} /> Novidade</span></span>}
                            {p.bestSeller && <span className="badge-popular inline-flex items-center rounded-full px-1.5 py-0.5 text-[8px] font-bold text-white" style={{ background: 'linear-gradient(to right, #c2410c, #f59e0b)' }}><span className="inline-flex items-center gap-1"><Flame size={10} /> Popular</span></span>}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {products.length === 0 && <p className="text-center py-16 text-sm" style={{ color: C.textMuted }}>Nenhum item encontrado.</p>}
        </main>

        {/* CARRINHO LATERAL (desktop) */}
        <aside className="hidden lg:block w-[300px] shrink-0"><div className="sticky top-[100px]">
          <div className="rounded-2xl w-full flex flex-col" style={{ background: 'white', border: '1px solid #f0f0f0', color: '#333', boxShadow: '0 4px 24px rgba(0,0,0,0.06)' }}>
            {/* Endereço */}
            <button onClick={() => { if (mesa) return; setAddressOpen(!addressOpen); setDeliveryStep(0); }} className="flex items-center justify-between px-4 py-3 text-left w-full cursor-pointer hover:bg-amber-50/50 transition rounded-t-2xl">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: '#f5ebe0' }}>
                  <svg className="w-4 h-4" style={{ color: '#6b3a1f' }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
                </div>
                <div>
                  <p className="text-[12px] font-bold" style={{ color: '#3a2515' }}>{mesa ? `Mesa ${mesa.number} — consumo no local` : deliveryType === 'entrega' ? (addressText && !isPickupLabel(addressText) ? addressText : 'Adicionar endereço') : deliveryType === 'retirada' ? 'Retirada no local' : deliveryType === 'local' ? 'Consumo no local' : 'Escolha como receber'}</p>
                  {deliveryType === 'entrega' && <p className="text-[10px]" style={{ color: '#b8906a' }}>{addressText && !isPickupLabel(addressText) ? fmt(taxaEntrega) : 'Defina o endereço'}</p>}
                </div>
              </div>
              <svg className="w-4 h-4 shrink-0" style={{ color: '#b8906a', transform: addressOpen ? 'rotate(180deg)' : 'rotate(0)', transition: 'transform 0.2s', opacity: mesa ? 0 : 1 }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7"/></svg>
            </button>

            {/* Itens ou vazio */}
            <div className="overflow-y-auto px-4 py-3">
              {cart.items.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <div className="w-14 h-14 rounded-full flex items-center justify-center mb-2" style={{ background: '#f5ebe0' }}>
                    <svg className="w-7 h-7" style={{ color: '#b8906a' }} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/></svg>
                  </div>
                  <p className="text-[12px] font-medium" style={{ color: '#b8906a' }}>Sacola vazia</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {cart.items.map((i) => {
                    const total = i.qty * (i.unitPrice + i.addons.reduce((s: number, a: CartAddon) => s + a.price * (a.qty || 1), 0));
                    const product = data?.products?.find((p: any) => p.id === i.productId);
                    return (
                      <div key={i.key} className="flex gap-2.5 pb-3" style={{ borderBottom: '1px solid #f0ebe5' }}>
                        {product?.photoUrl && (
                          <img src={product.photoUrl} alt="" className="w-12 h-12 rounded-lg object-cover shrink-0" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex justify-between items-start">
                            <p className="text-[11px] font-bold flex-1 pr-1" style={{ color: '#3a2515' }}>{i.qty}x {titleCase(i.name)}</p>
                            <span className="text-[11px] font-bold shrink-0" style={{ color: '#3a2515' }}>{fmt(total)}</span>
                          </div>
                          {i.addons.length > 0 && (
                            <div className="mt-0.5">
                              {i.addons.map((a: CartAddon, k: number) => (
                                <p key={k} className="text-[9px]" style={{ color: '#b8906a' }}>+ {a.qty && a.qty > 1 ? `${a.qty}x ` : ''}{titleCase(a.name)}</p>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-3 mt-1.5">
                            <div className="flex items-center rounded-lg overflow-hidden" style={{ background: '#f5ebe0' }}>
                              <button className="w-6 h-6 flex items-center justify-center text-xs font-bold" style={{ color: '#6b3a1f' }} onClick={() => cart.updateQty(i.key, i.qty - 1)}>−</button>
                              <span className="w-6 h-6 flex items-center justify-center text-[11px] font-bold" style={{ color: '#3a2515' }}>{i.qty}</span>
                              <button className="w-6 h-6 flex items-center justify-center text-xs font-bold" style={{ color: '#6b3a1f' }} onClick={() => cart.updateQty(i.key, i.qty + 1)}>+</button>
                            </div>
                            <button className="text-[10px]" style={{ color: '#b8906a' }} onClick={() => cart.remove(i.key)}>Remover</button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Rodapé */}
            <div className="px-4 pb-4 pt-2" style={{ borderTop: '1px solid #f0ebe5' }}>
              {cart.items.length > 0 && (
                <>
                  <button onClick={() => setCheckout(true)} disabled={!open || !deliveryType} className="w-full rounded-xl py-3 font-bold text-white text-[13px] transition-all duration-200 hover:shadow-lg active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed" style={{ background: deliveryType ? '#6b3a1f' : '#9ca3af' }}>Finalizar pedido</button>
                  {!deliveryType && open && <p className="text-center text-[10px] mt-1.5 font-semibold" style={{ color: '#b8906a' }}>Escolha como receber para finalizar</p>}
                  {!open && <p className="text-center text-[10px] mt-1.5 font-semibold" style={{ color: '#dc2626' }}>Estabelecimento fechado no momento</p>}
                </>
              )}
            </div>
          </div>

          {/* Popup de recebimento */}
          {addressOpen && !mesa && (
            <div className="absolute left-0 right-0 z-30 rounded-xl p-4 shadow-xl" style={{ top: '52px', background: 'white', border: '1px solid #f0f0f0', maxHeight: '420px', overflowY: 'auto', boxShadow: '0 8px 32px rgba(0,0,0,0.08)' }}>
              {deliveryStep === 0 && (<>
                <p className="text-[9px] font-semibold tracking-widest mb-2.5 text-gray-400">Como Você Quer Receber?</p>
                <div className="space-y-1.5">
                  {[
                    { id: 'entrega', icon: Bike, label: 'Entrega', desc: 'A gente leva até você' },
                    { id: 'retirada', icon: Footprints, label: 'Retirada no local', desc: 'Você retira no local' },
                    { id: 'local', icon: Utensils, label: 'Consumo no local', desc: 'Você consome no local' },
                  ].map((t) => (
                    <button key={t.id} onClick={() => {
                      if (t.id === 'entrega') { applyMode('entrega'); setDeliveryStep(1); }
                      else { applyMode(t.id); setAddressOpen(false); }
                    }} className="w-full flex items-center gap-3 p-2.5 rounded-xl transition-all duration-200 text-left hover:shadow-sm" style={deliveryType === t.id ? { background: '#6b3a1f', color: '#fff' } : { background: '#f9f9f9', color: '#6b3a1f' }}>
                      <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm" style={{ background: deliveryType === t.id ? 'rgba(255,255,255,0.15)' : '#fff' }}><t.icon size={14} /></div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-bold">{t.label}</p>
                        <p className="text-[9px] opacity-50">{t.desc}</p>
                      </div>
                      <svg className="w-4 h-4 shrink-0 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7"/></svg>
                    </button>
                  ))}
                </div>
              </>)}

              {deliveryStep === 1 && (<>
                <button onClick={() => setDeliveryStep(0)} className="flex items-center gap-1 mb-2.5 text-[10px] font-semibold text-gray-400 hover:text-gray-900 transition-colors">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
                  Voltar
                </button>
                <p className="text-[9px] font-semibold tracking-widest mb-2.5 text-gray-400">Qual Sua Cidade?</p>
                <div className="space-y-1.5">
                  {Object.keys(deliveryZones).map((city) => (
                    <button key={city} onClick={() => { setDeliveryCity(city); setDeliveryCoords(null); setDeliveryStep(2); }} className="w-full flex items-center gap-3 p-2.5 rounded-xl transition-all duration-200 text-left hover:shadow-sm" style={{ background: deliveryCity === city ? '#6b3a1f' : '#f9f9f9', color: deliveryCity === city ? '#fff' : '#6b3a1f' }}>
                      <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm" style={{ background: deliveryCity === city ? 'rgba(255,255,255,0.15)' : '#fff' }}><MapPin size={14} /></div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-bold">{titleCase(city)}</p>
                        <p className="text-[9px] opacity-50">{deliveryZones[city].length} Bairros</p>
                      </div>
                      <svg className="w-4 h-4 shrink-0 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7"/></svg>
                    </button>
                  ))}
                </div>
              </>)}

              {deliveryStep === 2 && (<>
                <button onClick={() => setDeliveryStep(1)} className="flex items-center gap-1 mb-2.5 text-[10px] font-semibold text-gray-400 hover:text-gray-900 transition-colors">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
                  Voltar
                </button>
                <p className="text-[9px] font-semibold tracking-widest mb-2.5 text-gray-400">Bairro em {titleCase(deliveryCity)}</p>
                <div className="space-y-1 max-h-48 overflow-y-auto">
                  {(deliveryZones[deliveryCity] || []).map((z) => (
                    <button key={z.name} onClick={() => { setDeliveryBairro(z.name); setDeliveryCoords(null); setDeliveryStep(3); }} className="w-full flex items-center justify-between p-2.5 rounded-lg transition-all duration-200 text-left hover:shadow-sm" style={{ background: deliveryBairro === z.name ? '#6b3a1f' : '#f9f9f9', color: deliveryBairro === z.name ? '#fff' : '#6b3a1f' }}>
                      <span className="text-[11px] font-bold">{titleCase(z.name)}</span>
                      <span className="text-[10px] font-bold" style={{ opacity: deliveryBairro === z.name ? 0.7 : 0.4 }}>+{fmt(z.fee)}</span>
                    </button>
                  ))}
                </div>
              </>)}

              {deliveryStep === 3 && (<>
                <button onClick={() => setDeliveryStep(2)} className="flex items-center gap-1 mb-2.5 text-[10px] font-semibold text-gray-400 hover:text-gray-900 transition-colors">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
                  Voltar
                </button>
                <p className="text-[9px] font-semibold tracking-widest mb-2.5 text-gray-400">{titleCase(deliveryBairro)}, {titleCase(deliveryCity)}</p>
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <input className="w-32 shrink-0 rounded-xl px-3 py-2.5 text-[11px] outline-none bg-gray-50 border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" placeholder="CEP" inputMode="numeric" aria-invalid={!!erroCep} value={deliveryCep}
                      style={erroCep ? { borderColor: '#f87171' } : undefined}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, '').slice(0, 8);
                        setDeliveryCep(v.length > 5 ? `${v.slice(0, 5)}-${v.slice(5)}` : v);
                      }}
                      onFocus={() => setAddrFocado('cep')}
                      onBlur={() => { setAddrFocado(''); addrTocar('cep'); if (String(deliveryCep).replace(/\D/g, '').length === 8) buscarCep(deliveryCep); }} />
                    <button type="button" onClick={() => { addrTocar('cep'); if (!validarCep(deliveryCep)) buscarCep(deliveryCep); }} disabled={cepLoading}
                      className="shrink-0 rounded-xl px-3 text-[10px] font-bold transition-all hover:brightness-110 active:scale-95 disabled:opacity-50"
                      style={{ background: 'rgba(107,58,31,0.08)', color: '#6b3a1f', border: '1px solid rgba(107,58,31,0.15)' }}>
                      {cepLoading ? 'Buscando...' : 'Buscar CEP'}
                    </button>
                  </div>
                  {erroCep && <p className="text-[10px] px-1" style={{ color: '#dc2626' }}>{erroCep}</p>}
                  <div>
                    <input className="w-full rounded-xl px-3 py-2.5 text-[11px] outline-none bg-gray-50 border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" placeholder="Rua *" aria-invalid={!!erroRua} value={deliveryStreet}
                      style={erroRua ? { borderColor: '#f87171' } : undefined}
                      onChange={(e) => setDeliveryStreet(e.target.value)} onFocus={() => setAddrFocado('rua')} onBlur={() => { setAddrFocado(''); addrTocar('rua'); }} />
                    {erroRua && <p className="text-[10px] mt-1 px-1" style={{ color: '#dc2626' }}>{erroRua}</p>}
                  </div>
                  <div className="flex gap-2">
                    <div className="w-20 shrink-0">
                      <input className="w-full rounded-xl px-3 py-2.5 text-[11px] outline-none bg-gray-50 border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" placeholder="Número *" aria-invalid={!!erroNum} value={deliveryNum}
                        style={erroNum ? { borderColor: '#f87171' } : undefined}
                        onChange={(e) => setDeliveryNum(e.target.value)} onFocus={() => setAddrFocado('num')} onBlur={() => { setAddrFocado(''); addrTocar('num'); }} />
                    </div>
                    <input className="flex-1 min-w-0 rounded-xl px-3 py-2.5 text-[11px] outline-none bg-gray-50 border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" placeholder="Complemento" value={deliveryComp} onChange={(e) => setDeliveryComp(e.target.value)} />
                  </div>
                  {erroNum && <p className="text-[10px] mt-1 px-1" style={{ color: '#dc2626' }}>{erroNum}</p>}
                </div>
                {/* ponto exato: toque no mapa para marcar a entrada do prédio */}
                <div className="mt-3">
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-[9px] font-semibold tracking-widest text-gray-400">Ponto Exato (Opcional)</p>
                    {deliveryCoords && <span className="text-[9px] font-bold" style={{ color: '#16a34a' }}>Ponto Marcado</span>}
                  </div>
                  <MapPinPicker
                    height={150}
                    address={`${deliveryStreet || ''}, ${deliveryNum || ''}${deliveryComp ? ' - ' + deliveryComp : ''} - ${deliveryBairro || ''}, ${deliveryCity || ''}`}
                    street={deliveryStreet}
                    number={deliveryNum}
                    district={deliveryBairro}
                    city={deliveryCity}
                    value={deliveryCoords}
                    onChange={(c: Coords) => setDeliveryCoords(c)}
                  />
                </div>
                <button onClick={() => {
                   addrTocar('rua'); addrTocar('num'); addrTocar('cep');
                   const eRua = validarRua(deliveryStreet); const eNum = validarNumero(deliveryNum); const eCep = validarCep(deliveryCep);
                   if (eRua || eNum || eCep) { showToast(eRua || eNum || eCep, 'warning'); return; }
                   const fullAddr = `${deliveryStreet}, ${deliveryNum}${deliveryComp ? ' - ' + deliveryComp : ''} - ${deliveryBairro}, ${deliveryCity}`;
                    setAddressText(fullAddr);
                    try {
                      const prev = JSON.parse(localStorage.getItem('cardapio_saved_address') || 'null');
                      const sa = { phone: prev?.phone || '', addressText: fullAddr, deliveryType: 'entrega', coords: deliveryCoords || null, cep: deliveryCep || '' };
                      localStorage.setItem('cardapio_saved_address', JSON.stringify(sa));
                      setSavedAddress(sa);
                    } catch {}
                    setAddressOpen(false);
                }} className="w-full rounded-xl py-2.5 font-bold text-white text-[12px] mt-3 transition-all duration-200 hover:shadow-lg active:scale-[0.98]" style={{ background: '#6b3a1f' }}>Salvar Endereço</button>
              </>)}
            </div>
          )}
        </div></aside>
        </div>
      </div>

      {/* ===== MOBILE CART BAR ===== */}
      {cart.items.length > 0 && !cartOpen && (
        <button onClick={() => open && setCartOpen(true)} disabled={!open} className="lg:hidden fixed bottom-4 inset-x-4 rounded-2xl py-3.5 font-bold shadow-xl z-20 flex items-center justify-between px-5 transition-all duration-200 hover:shadow-2xl active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed" style={{ background: 'linear-gradient(95deg, #e8c193 0%, #d4a574 100%)', color: '#3A2010', boxShadow: '0 16px 34px rgba(0,0,0,0.45), 0 0 0 1px rgba(255,255,255,0.14)' }}>
          <span className="flex items-center gap-2"><span className="w-5 h-5 rounded-full flex items-center justify-center text-[10px]" style={{ background: 'rgba(58,32,16,0.15)' }}>{totalItems}</span>Ver sacola</span>
          <span>{fmt(cart.subtotal)}</span>
        </button>
      )}

      {cartOpen && <CartDrawer onClose={() => { setCartOpen(false); setCartStep(0); }} onCheckout={() => { setCartOpen(false); setCheckout(true); }} initialStep={cartStep} products={data.products} deliveryType={deliveryType} setDeliveryType={setDeliveryType} addressText={addressText} setAddressText={(v: string) => { setAddressText(v); try { const prev = JSON.parse(localStorage.getItem('cardapio_saved_address') || 'null'); const sa = { phone: prev?.phone || '', addressText: v, deliveryType, coords: deliveryCoords, cep: deliveryCep }; localStorage.setItem('cardapio_saved_address', JSON.stringify(sa)); setSavedAddress(sa); } catch {} }} deliveryFee={taxaEntrega} deliveryZones={deliveryZones} applyMode={applyMode} isPickupLabel={isPickupLabel} mesa={mesa} coords={deliveryCoords} setCoords={setDeliveryCoords} cep={deliveryCep} setCep={setDeliveryCep} />}
      {checkout && <CheckoutModal restaurant={R} onClose={() => setCheckout(false)} deliveryType={deliveryType} setDeliveryType={setDeliveryType} applyMode={applyMode} deliveryFee={taxaEntrega} addressText={addressText} setAddressText={setAddressText} coords={deliveryCoords} cart={cart} isPickupLabel={isPickupLabel} deliveryZones={deliveryZones} mesa={mesa} onDefineAddress={() => { applyMode('entrega'); setCheckout(false); setCartStep(2); setCartOpen(true); }}       onOrderDone={(order: any) => {
        try {
          const lo = { number: order.number, date: new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), total: cart.subtotal, items: cart.items.map((i) => ({ productId: i.productId, name: i.name, qty: i.qty, unitPrice: i.unitPrice, note: i.note, addons: i.addons })) };
          localStorage.setItem('cardapio_last_order', JSON.stringify(lo));
          setLastOrder(lo);
          setHideRepeat(false);
          const phoneDigits = String(order.customerPhone || '').replace(/\D/g, '');
          if (phoneDigits.length >= 8 && addressText && !mesa) {
            const sa = { phone: phoneDigits, addressText, deliveryType, coords: deliveryCoords, cep: deliveryCep };
            localStorage.setItem('cardapio_saved_address', JSON.stringify(sa));
            setSavedAddress(sa);
          }
          // o pedido já foi criado: esvazia a sacola (inclusive ao fechar a tela
          // do PIX) para o cliente não achar que ainda falta finalizar
          cart.clear();
        } catch {}
      }} savedAddress={savedAddress} />}
      {modal && <ProductModal product={modal} onClose={() => setModal(null)} onAdded={() => setModal(null)} allProducts={data?.products || []} isOpen={open} />}
    </div>
  );
}

export default function CardapioPage() {
  return (
    <MoedaProvider>
      <CardapioPageInner />
    </MoedaProvider>
  );
}

/* ======================== PRODUCT MODAL ======================== */
function ProductModal({ product, onClose, onAdded, allProducts, isOpen }: any) {
  const { fmt } = useMoeda();
  const drinksRef = useRef<HTMLDivElement>(null);
  const drinks = (allProducts || []).filter((p: any) => p.category?.name?.toLowerCase() === 'bebidas' && p.id !== product.id && p.available && !p.hiddenFromMenu).slice(0, 8);
  const cart = useCart();
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [sel, setSel] = useState<Record<string, CartAddon[]>>({});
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
    if (r.blocked) { showToast(`Máximo de ${max} em "${titleCase(g.name)}"`, 'warning'); return; }
    setSel({ ...sel, [g.id]: r.next });
  };

  const dec = (g: any, a: any) => {
    const r = stepAddon(sel[g.id] || [], g, a, -1);
    setSel({ ...sel, [g.id]: r.next });
  };

  const valid = groups.every((g: any) => {
    const n = (sel[g.id] || []).reduce((s, x) => s + (x.qty || 1), 0);
    if (g.required && n < Math.max(1, g.minSel)) return false;
    return n >= g.minSel;
  });

  const total = qty * (price + Object.values(sel).flat().reduce((s, a) => s + (a.price || 0) * (a.qty || 1), 0));

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="relative w-full max-w-3xl rounded-2xl max-h-[90vh] overflow-hidden flex flex-col" style={{ background: 'white', color: '#333', boxShadow: '0 25px 60px rgba(0,0,0,0.15)' }} onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="absolute top-3 right-3 z-40 w-9 h-9 rounded-full flex items-center justify-center text-sm text-white/80 hover:text-white hover:bg-black/30 transition-all duration-200" style={{ background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(8px)' }}>✕</button>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* imagem completa, à esquerda no desktop */}
          <div className="relative h-44 sm:h-60 md:h-auto md:w-[46%] shrink-0 flex items-center justify-center overflow-hidden" style={{ background: '#f3ede6' }}>
            {product.photoUrl
              ? <img src={product.photoUrl} className="w-full h-full object-contain" alt={titleCase(product.name)} />
              : <div className="w-full h-full flex items-center justify-center text-gray-300" style={{ background: 'linear-gradient(135deg, #f7f2ec, #eadfd3)' }}><CatIcon name={product.category?.name} size={52} /></div>}
            {product.promoPrice && <span className="absolute top-3 left-3 rounded-lg px-2 py-1 text-[11px] font-black text-white bg-red-600 shadow-md z-10">-{Math.round(Math.abs((product.promoPrice - product.price) / product.price) * 100)}%</span>}
          </div>

          {/* detalhes */}
          <div className="flex-1 min-h-0 min-w-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-5">
            <div className="pr-10">
              <h2 className="text-xl font-bold tracking-wide" style={{ color: '#3a2515' }}>{titleCase(product.name)}</h2>
              <p className="text-xs mt-1 leading-relaxed" style={{ color: '#a08066' }}>{titleCase(product.description)}</p>
              <div className="flex items-center gap-2 flex-wrap mt-2.5">
                <span className="font-extrabold text-2xl tabular-nums" style={{ color: '#6b3a1f' }}>{fmt(price)}</span>
                {product.promoPrice && (
                  <>
                    <s className="text-sm font-semibold tabular-nums" style={{ color: '#b8906a' }}>{fmt(product.price)}</s>
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-black" style={{ background: '#eaf7ee', color: '#15803d', border: '1px solid #bbf7d0' }}>Economize {fmt(product.price - product.promoPrice)}</span>
                  </>
                )}
              </div>
            </div>

            {groups.map((g: any) => {
              const max = addonMax(g);
              const count = (sel[g.id] || []).reduce((s: number, x: any) => s + (x.qty || 1), 0);
              return (
                <div key={g.id} className="mt-4 rounded-xl overflow-hidden" style={{ background: '#f8f1e9', border: '1px solid #e6d6c4' }}>
                  <div className="flex items-center flex-wrap gap-1.5 px-3.5 pt-3">
                    <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: '#6b3a1f' }}>{titleCase(g.name)}</p>
                    <span className="rounded px-1.5 py-0.5 text-[9px] font-black tabular-nums" style={{ background: count > 0 ? '#6b3a1f' : '#ecdfd0', color: count > 0 ? '#fff' : '#8b5e3a' }}>{count}/{max}</span>
                    {g.required && <span className="rounded px-1.5 py-0.5 text-[9px] font-black" style={{ background: '#fde8e8', color: '#b91c1c' }}>OBRIGATÓRIO</span>}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 p-3.5 pt-2.5">
                    {g.addons?.filter((a: any) => a.active).map((a: any) => {
                      const chosen = (sel[g.id] || []).find((x) => x.name === a.name);
                      const on = !!chosen;
                      const qty = chosen?.qty || 1;
                      return (
                        <div key={a.id} className="border-2 rounded-xl text-[11px] transition-all duration-200 hover:shadow-md" style={on ? { borderColor: '#6b3a1f', background: 'linear-gradient(135deg, #6b3a1f, #8b5e3a)', color: '#fff', boxShadow: '0 4px 14px rgba(107,58,31,0.25)' } : { borderColor: '#ddcbb7', background: '#ffffff', color: '#4a3222', boxShadow: '0 1px 2px rgba(107,58,31,0.06)' }}>
                          <button type="button" onClick={() => toggle(g, a)} className="w-full flex justify-between items-center gap-2 px-3 py-2.5 text-left active:scale-[0.98] cursor-pointer" title={on && max > 1 ? 'Adicionar mais uma unidade' : undefined}>
                            <span className="font-semibold leading-tight">{titleCase(a.name)}</span><span className="font-bold text-[10px] whitespace-nowrap" style={{ color: on ? 'rgba(255,255,255,0.85)' : '#8b5e3a' }}>{a.price ? '+' + fmt(a.price) : 'grátis'}</span>
                          </button>
                          {on && max > 1 && (
                            <div className="flex items-center justify-center gap-2.5 px-3 pb-2.5" style={{ color: '#fff' }}>
                              <button type="button" aria-label={`Tirar uma unidade de ${titleCase(a.name)}`} onClick={() => dec(g, a)} className="w-6 h-6 rounded-lg flex items-center justify-center text-sm font-black leading-none" style={{ background: 'rgba(255,255,255,0.2)' }}>−</button>
                              <span className="min-w-[1.25rem] text-center text-[11px] font-black tabular-nums">{qty}</span>
                              <button type="button" aria-label={`Adicionar mais uma unidade de ${titleCase(a.name)}`} onClick={() => toggle(g, a)} className="w-6 h-6 rounded-lg flex items-center justify-center text-sm font-black leading-none" style={{ background: 'rgba(255,255,255,0.2)' }}>+</button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <input className="w-full rounded-xl px-4 py-3 text-xs mt-4 outline-none border text-gray-900 transition-colors" style={{ background: '#f8f1e9', borderColor: '#e6d6c4' }} placeholder="Observações" value={note} onChange={(e) => setNote(e.target.value)} />

            </div>

            <div className="shrink-0 border-t px-5 py-3 flex items-center gap-3" style={{ borderColor: '#f0e6da', background: '#ffffff' }}>
              <div className="flex items-center gap-1 rounded-xl overflow-hidden" style={{ background: '#f2e9df' }}>
                <button className="w-10 h-10 flex items-center justify-center text-lg font-bold hover:opacity-70 transition-all duration-200" style={{ color: '#8b5e3a' }} onClick={() => setQty(Math.max(1, qty - 1))}>−</button>
                <span className="font-bold text-base w-8 text-center tabular-nums" style={{ color: '#3a2515' }}>{qty}</span>
                <button className="w-10 h-10 flex items-center justify-center text-lg font-bold hover:opacity-70 transition-all duration-200" style={{ color: '#8b5e3a' }} onClick={() => setQty(qty + 1)}>+</button>
              </div>
              <button disabled={!valid || !product.available || !isOpen} onClick={() => {
                if (!valid) { showToast('Confira as escolhas obrigatórias', 'warning'); return; }
                cart.add({ key: Math.random().toString(36), productId: product.id, name: product.name, unitPrice: price, qty, note, addons: Object.values(sel).flat() });
                onAdded();
              }} className="flex-1 rounded-xl py-3 text-xs font-bold text-white disabled:opacity-30 transition-all duration-200 hover:shadow-lg active:scale-[0.98]" style={{ background: '#6b3a1f' }}>Adicionar • {fmt(total)}</button>
            </div>
          </div>
        </div>

        {drinks.length > 0 && (
          <div className="shrink-0 border-t px-4 pt-2.5 pb-3 sm:px-5" style={{ borderColor: '#eedfce', background: '#fdfaf7' }}>
            <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: '#8b5e3a' }}>Que tal adicionar?</p>
            <div className="relative">
              <button onClick={() => drinksRef.current?.scrollBy({ left: -200, behavior: 'smooth' })} className="absolute left-0 top-0 bottom-0 z-10 w-8 sm:w-10 rounded-xl flex items-center justify-center text-xl font-bold transition-all duration-200 hover:scale-110 active:scale-95 backdrop-blur shadow-md" style={{ background: 'rgba(107,58,31,0.1)', color: '#6b3a1f' }}>&lsaquo;</button>
              <div ref={drinksRef} className="flex gap-2.5 overflow-x-auto scrollbar-hide px-9 sm:px-11 py-1">
                {drinks.map((d: any) => {
                  const dp = d.promoPrice ?? d.price;
                  return (
                    <button key={d.id} onClick={() => { cart.add({ key: Math.random().toString(36), productId: d.id, name: d.name, unitPrice: dp, qty: 1, note: '', addons: [] }); }} className="flex-shrink-0 w-[104px] sm:w-[130px] rounded-xl p-2 text-center transition-all duration-200 hover:shadow-md active:scale-95 border" style={{ background: '#ffffff', borderColor: '#e2d2c0' }}>
                      <div className="w-full h-14 sm:h-20 rounded-lg overflow-hidden mb-1.5" style={{ background: '#f0ebe5' }}>{d.photoUrl ? <img src={d.photoUrl} alt="" className="w-full h-full object-cover" /> : <CupSoda size={30} />}</div>
                      <p className="text-[9px] font-bold truncate" style={{ color: '#4a3222' }}>{titleCase(d.name)}</p>
                      <p className="text-[10px] font-bold" style={{ color: '#8b5e3a' }}>{fmt(dp)}</p>
                    </button>
                  );
                })}
              </div>
              <button onClick={() => drinksRef.current?.scrollBy({ left: 200, behavior: 'smooth' })} className="absolute right-0 top-0 bottom-0 z-10 w-8 sm:w-10 rounded-xl flex items-center justify-center text-xl font-bold transition-all duration-200 hover:scale-110 active:scale-95 backdrop-blur shadow-md" style={{ background: 'rgba(107,58,31,0.1)', color: '#6b3a1f' }}>&rsaquo;</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ======================== CART DRAWER (MOBILE) ======================== */
function CartDrawer(props: any) {
  const { fmt } = useMoeda();
  const onClose = props.onClose;
  const onCheckout = props.onCheckout;
  const products = props.products;
  const deliveryType = props.deliveryType;
  const setDeliveryType = props.setDeliveryType;
  const addressText = props.addressText;
  const setAddressText = props.setAddressText;
  const deliveryFee = props.deliveryFee;
  const deliveryZones: Record<string, { name: string; fee: number }[]> = props.deliveryZones || DELIVERY_ZONES_FALLBACK;
  const mesa = props.mesa;
  const cart = useCart();
  const [step, setStep] = useState<number>(props.initialStep || 0);
  const [city, setCity] = useState('');
  const [bairro, setBairro] = useState('');
  const [street, setStreet] = useState('');
  const [num, setNum] = useState('');
  const [comp, setComp] = useState('');
  const [addrWarn, setAddrWarn] = useState(false);
  const [cepLoading, setCepLoading] = useState(false);
  const coords: Coords | null = props.coords || null;
  const setCoords = props.setCoords || (() => {});
  const cep: string = props.cep || '';
  const setCep = props.setCep || (() => {});
  const addrRef = useRef<HTMLDivElement | null>(null);

  // CEP preenche a rua e seleciona o bairro quando ele existe nas áreas.
  const buscarCep = async () => {
    const digits = String(cep || '').replace(/\D/g, '');
    if (digits.length !== 8) { showToast('CEP incompleto — informe os 8 dígitos', 'warning'); return; }
    setCepLoading(true);
    try {
      const r = await fetch(`/api/cep?cep=${digits}`).then((x) => x.json()).catch(() => null);
      if (!r || r.error) { showToast(r?.error || 'CEP não encontrado — preencha o endereço manualmente', 'warning'); return; }
      if (r.street) setStreet(titleCase(r.street));
      const cityKey = Object.keys(deliveryZones).find((c) => norm(c) === norm(r.city));
      if (!cityKey) {
        if (r.city) showToast(`CEP de ${titleCase(r.city)} — fora das áreas de entrega`, 'warning', 5000);
        return;
      }
      const zone = (deliveryZones[cityKey] || []).find((z) => norm(z.name) === norm(r.district));
      if (zone) {
        setCity(cityKey);
        setBairro(zone.name);
        setCoords(null);
      } else {
        showToast(`Bairro "${r.district || '—'}" não está na lista — escolha o mais próximo`, 'warning', 5000);
      }
    } finally {
      setCepLoading(false);
    }
  };

  // ao abrir o formulário de endereço, rola a gaveta até ele (fica visível no celular)
  useEffect(() => {
    if (step !== 2) return;
    const t = setTimeout(() => addrRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
    return () => clearTimeout(t);
  }, [step]);

  // ao abrir o endereço, já mostra cidade/bairro/rua que o cliente tinha salvo
  useEffect(() => {
    if (step !== 2 || city) return;
    const at = String(addressText || '').trim();
    if (!at || (props.isPickupLabel && props.isPickupLabel(at))) return;
    const cityKey = Object.keys(deliveryZones).find((k) => at.toLowerCase().endsWith(', ' + k.toLowerCase()));
    if (cityKey) {
      setCity(cityKey);
      const zone = (deliveryZones[cityKey] || []).find((z) => at.toLowerCase().includes(z.name.toLowerCase()));
      if (zone) setBairro(zone.name);
    }
    const m = at.split(' - ')[0].match(/^(.*?),\s*([^,]+)$/);
    if (m) { if (!street) setStreet(m[1].trim()); if (!num) setNum(m[2].trim()); }
  }, [step]);

  const fee = deliveryType === 'entrega' ? deliveryFee : 0;

  return (
    <div className="fixed inset-0 z-50 lg:hidden" style={{ background: '#fff', color: '#333' }}>
      <div className="w-full h-[100dvh] flex flex-col" style={{ background: '#fff' }}>
        {/* Cabeçalho: voltar para o cardápio (seguir comprando) */}
        <div className="shrink-0 flex items-center gap-2 px-3 py-3" style={{ borderBottom: '1px solid #f0ebe5' }}>
          <button onClick={onClose} aria-label="Voltar e continuar comprando" title="Continuar comprando" className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95" style={{ background: '#f5ebe0', color: '#6b3a1f' }}>
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
          </button>
          <h2 className="font-bold text-base" style={{ color: '#3a2515' }}>Seu carrinho</h2>
          <span className="ml-auto text-[10px] font-semibold shrink-0" style={{ color: '#b8906a' }}>{cart.items.reduce((s, i) => s + i.qty, 0)} {cart.items.reduce((s, i) => s + i.qty, 0) === 1 ? 'item' : 'itens'}</span>
        </div>

        {/* Conteúdo rolável */}
        <div className="flex-1 overflow-y-auto px-4 pt-3 pb-4">
        {/* Como receber: opções sempre visíveis */}
        <p className="text-[9px] font-semibold tracking-widest mb-2" style={{ color: '#b8906a' }}>Como Receber?</p>
        {mesa ? (
          <div className="flex items-center gap-2.5 p-2.5 rounded-xl" style={{ background: '#f5ebe0', border: '1px solid #e0d0c0' }}>
            <Utensils size={15} style={{ color: '#6b3a1f' }} />
            <span className="text-[11px] font-bold" style={{ color: '#3a2515' }}>Mesa {mesa.number} — consumo no local</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {[
              { id: 'entrega', icon: Bike, label: 'Entrega', desc: 'A gente leva até você' },
              { id: 'retirada', icon: Footprints, label: 'Retirada no local', desc: 'Você retira no balcão' },
              { id: 'local', icon: Utensils, label: 'Consumo no local', desc: 'Você consome aqui' },
            ].map((t) => (
              <button key={t.id} onClick={() => {
                props.applyMode(t.id);
                setStep(t.id === 'entrega' ? 2 : 0);
              }} className="w-full flex items-center gap-2.5 p-2.5 rounded-xl text-left transition-all active:scale-[0.99]" style={deliveryType === t.id ? { background: '#6b3a1f', color: '#fff', border: '1px solid #6b3a1f' } : { background: '#f5ebe0', color: '#5a4030', border: '1px solid #e6d6c6' }}>
                <t.icon size={16} className="shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="text-[11px] font-bold block">{t.label}</span>
                  <span className="text-[9px] block" style={{ opacity: 0.55 }}>{t.desc}</span>
                </span>
                <span className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={deliveryType === t.id ? { background: '#fff', color: '#6b3a1f' } : { border: '1px solid #d8c4b2', color: 'transparent' }}>
                  <Check size={12} />
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Endereço da entrega */}
        {!mesa && deliveryType === 'entrega' && (
          <div className="mt-2 p-3 rounded-xl flex items-start gap-2" style={{ background: '#fdfcfa', border: '1px solid #e8e0d8' }}>
            <MapPin size={14} className="shrink-0 mt-0.5" style={{ color: '#6b3a1f' }} />
            <div className="flex-1 min-w-0">
              {addressText && !props.isPickupLabel(addressText) ? (
                <>
                  <p className="text-[10px] font-bold" style={{ color: '#3a2515' }}>{addressText}</p>
                  <p className="text-[9px]" style={{ color: '#b8906a' }}>Entrega {fmt(deliveryFee)}</p>
                </>
              ) : (
                <p className="text-[10px] font-semibold" style={{ color: '#9a3412' }}>Informe o endereço para a entrega.</p>
              )}
            </div>
            <button onClick={() => setStep(2)} className="text-[10px] font-bold shrink-0 underline" style={{ color: '#6b3a1f' }}>
              {addressText && !props.isPickupLabel(addressText) ? 'Editar' : 'Informar'}
            </button>
          </div>
        )}

        {cart.items.map((i) => (
          <div key={i.key} className="py-2.5 text-xs" style={{ borderBottom: '1px solid #f0ebe5' }}>
            <div className="flex justify-between"><b style={{ color: '#3a2515' }}>{i.qty}x {titleCase(i.name)}</b><span style={{ color: '#3a2515' }}>{fmt(i.qty * (i.unitPrice + i.addons.reduce((s, a) => s + a.price * (a.qty || 1), 0)))}</span></div>
            {i.addons.map((a, k) => <div key={k} style={{ color: '#b8906a' }}>• {titleCase(a.name)}</div>)}
            <div className="flex gap-3 mt-1">
              <button className="text-[10px] font-semibold" style={{ color: '#b8906a' }} onClick={() => cart.updateQty(i.key, i.qty + 1)}>+1</button>
              <button className="text-[10px] font-semibold" style={{ color: '#b8906a' }} onClick={() => cart.updateQty(i.key, i.qty - 1)}>-1</button>
              <button className="text-[10px] font-semibold text-red-500" onClick={() => cart.remove(i.key)}>remover</button>
            </div>
          </div>
        ))}
        <input className="w-full rounded-xl px-3 py-2.5 text-[11px] mt-2 outline-none" style={{ border: '1px solid #e8e0d8', background: '#fdfcfa', color: '#333' }} placeholder="Observação" value={cart.note} onChange={(e) => cart.setNote(e.target.value)} />
        <div className="mt-3 text-xs space-y-1">
          <div className="flex justify-between" style={{ color: '#b8906a' }}><span>Subtotal</span><span style={{ color: '#5a4030' }}>{fmt(cart.subtotal)}</span></div>
          {fee > 0 && <div className="flex justify-between" style={{ color: '#b8906a' }}><span>Entrega</span><span style={{ color: '#5a4030' }}>{fmt(fee)}</span></div>}
          <div className="flex justify-between text-base font-bold pt-1" style={{ color: '#3a2515', borderTop: '1px solid #f0ebe5' }}><span>Total</span><span>{fmt(Math.max(0, cart.subtotal + fee))}</span></div>
        </div>
        </div>

        {/* Rodapé fixo: só finalizar */}
        <div className="shrink-0 px-4 pt-3" style={{ borderTop: '1px solid #f0ebe5', paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          {!deliveryType && <p className="text-[9px] font-semibold text-center mb-2" style={{ color: '#b8906a' }}>Escolha como receber para finalizar</p>}
          <button disabled={!deliveryType} onClick={() => {
            if (deliveryType === 'entrega' && (!addressText || props.isPickupLabel(addressText) || /RETIRADA|CONSUMO NO LOCAL|BALC[ÃA]O/i.test(addressText))) {
              setAddrWarn(true);
              setStep(2);
              return;
            }
            onCheckout();
          }} className="w-full rounded-xl py-3 font-bold text-white text-xs transition-all duration-200 hover:shadow-lg active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed" style={{ background: deliveryType ? '#6b3a1f' : '#9ca3af' }}>Finalizar • {fmt(Math.max(0, cart.subtotal + fee))}</button>
        </div>
      </div>

      {/* Tela cheia: escolher o endereço de entrega */}
      {step === 2 && !mesa && (
        <div className="absolute inset-0 z-20 flex flex-col" style={{ background: '#fff' }}>
          <div className="shrink-0 flex items-center gap-2 px-3 py-3" style={{ borderBottom: '1px solid #f0ebe5' }}>
            <button onClick={() => setStep(0)} aria-label="Voltar para o carrinho" title="Voltar" className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95" style={{ background: '#f5ebe0', color: '#6b3a1f' }}>
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
            </button>
            <h2 className="font-bold text-base" style={{ color: '#3a2515' }}>Endereço de Entrega</h2>
          </div>

          <div ref={addrRef} className="flex-1 overflow-y-auto px-4 py-3">
            {addrWarn && !(addressText && !props.isPickupLabel(addressText)) && (
              <p className="text-[10px] font-bold mb-3 px-2 py-1.5 rounded-lg" style={{ color: '#9a3412', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)' }}>
                Falta o endereço: escolha cidade e bairro, informe rua e número e salve.
              </p>
            )}

            {Object.keys(deliveryZones).length === 0 ? (
              <p className="text-[11px] font-semibold py-2" style={{ color: '#b91c1c' }}>Nenhuma área de entrega disponível agora. Fale com a loja pelo WhatsApp.</p>
            ) : (
              <div className="space-y-3">
                <label className="block">
                  <span className="text-[9px] font-bold uppercase tracking-wide" style={{ color: '#8a6a50' }}>Cidade</span>
                  <select value={city} onChange={(e) => { setCity(e.target.value); setBairro(''); }}
                    className="w-full rounded-lg px-2.5 py-2.5 text-[12px] outline-none mt-0.5"
                    style={{ border: '1px solid #e8e0d8', background: 'white', color: '#333' }}>
                    <option value="">Selecione a cidade</option>
                    {Object.keys(deliveryZones).map((c) => (
                      <option key={c} value={c}>{titleCase(c)}</option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-[9px] font-bold uppercase tracking-wide" style={{ color: '#8a6a50' }}>Bairro</span>
                  <select value={bairro} disabled={!city} onChange={(e) => setBairro(e.target.value)}
                    className="w-full rounded-lg px-2.5 py-2.5 text-[12px] outline-none mt-0.5 disabled:opacity-50"
                    style={{ border: '1px solid #e8e0d8', background: 'white', color: '#333' }}>
                    <option value="">{city ? 'Selecione o bairro' : 'Escolha a cidade primeiro'}</option>
                    {(deliveryZones[city] || []).map((z) => (
                      <option key={z.name} value={z.name}>{titleCase(z.name)} — {fmt(z.fee)}</option>
                    ))}
                  </select>
                </label>

                <div className="flex gap-2">
                  <input className="w-32 shrink-0 rounded-lg px-2.5 py-2.5 text-[12px] outline-none" style={{ border: '1px solid #e8e0d8', background: 'white', color: '#333' }} placeholder="CEP" inputMode="numeric" value={cep}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, '').slice(0, 8);
                      setCep(v.length > 5 ? `${v.slice(0, 5)}-${v.slice(5)}` : v);
                    }}
                    onBlur={buscarCep} />
                  <button type="button" onClick={buscarCep} disabled={cepLoading}
                    className="shrink-0 rounded-lg px-2.5 text-[11px] font-bold transition-all active:scale-95 disabled:opacity-50"
                    style={{ border: '1px solid #e8e0d8', background: '#f7f1ea', color: '#6b3a1f' }}>
                    {cepLoading ? 'Buscando...' : 'Buscar CEP'}
                  </button>
                </div>
                <input className="w-full rounded-lg px-3 py-2.5 text-[12px] outline-none" style={{ border: '1px solid #e8e0d8', background: 'white', color: '#333' }} placeholder="Rua *" value={street} onChange={(e) => setStreet(e.target.value)} />
                <div className="flex gap-2">
                  <input className="w-24 shrink-0 rounded-lg px-3 py-2.5 text-[12px] outline-none" style={{ border: '1px solid #e8e0d8', background: 'white', color: '#333' }} placeholder="Nº *" value={num} onChange={(e) => setNum(e.target.value)} />
                  <input className="flex-1 min-w-0 rounded-lg px-3 py-2.5 text-[12px] outline-none" style={{ border: '1px solid #e8e0d8', background: 'white', color: '#333' }} placeholder="Compl." value={comp} onChange={(e) => setComp(e.target.value)} />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[9px] font-bold uppercase tracking-wide" style={{ color: '#8a6a50' }}>Ponto Exato (Opcional)</span>
                    {coords && <span className="text-[9px] font-bold" style={{ color: '#16a34a' }}>Ponto Marcado</span>}
                  </div>
                  <MapPinPicker
                    height={170}
                    address={`${street || ''}, ${num || ''}${comp ? ' - ' + comp : ''} - ${bairro || ''}, ${city || ''}`}
                    street={street}
                    number={num}
                    district={bairro}
                    city={city}
                    value={coords}
                    onChange={(c: Coords) => setCoords(c)}
                  />
                </div>
                {city && bairro && (
                  <p className="text-[11px] font-bold" style={{ color: '#6b3a1f' }}>
                    Entrega em {titleCase(bairro)}: {fmt(((deliveryZones[city] || []).find((z) => z.name === bairro)?.fee) || 0)}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="shrink-0 px-4 pt-3" style={{ borderTop: '1px solid #f0ebe5', paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
            <button onClick={() => {
              if (!city || !bairro || !street || !num) { showToast('Escolha cidade, bairro e informe rua e número', 'warning'); return; }
              setAddressText(`${street}, ${num}${comp ? ' - ' + comp : ''} - ${bairro}, ${city}`);
              setAddrWarn(false);
              setStep(0);
            }} className="w-full rounded-xl py-3 font-bold text-white text-xs transition-all duration-200 hover:shadow-lg active:scale-[0.98]" style={{ background: '#6b3a1f' }}>Salvar Endereço</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ======================== CHECKOUT ======================== */
function CheckoutModal({ restaurant, onClose, deliveryType, setDeliveryType, applyMode, deliveryFee, addressText, setAddressText, coords, onOrderDone, savedAddress, isPickupLabel, onDefineAddress, deliveryZones, mesa }: any) {
  const { fmt, moeda, uyuPorReal } = useMoeda();
  const cart = useCart();
  const [f, setF] = useState({ name: '', phone: '', cpf: '', payment: 'pix', changeFor: '' });
  // Validação na hora: o campo mostra o erro enquanto o cliente digita (ou
  // depois de sair dele) e volta ao normal assim que fica válido. CPF/CNPJ
  // aceita os 11 dígitos do CPF ou os 14 do CNPJ (docValido).
  const [tocados, setTocados] = useState<Record<string, boolean>>({});
  const [focado, setFocado] = useState('');
  const tocar = (campo: string) => setTocados((t) => (t[campo] ? t : { ...t, [campo]: true }));
  const ver = (campo: string) => !!tocados[campo] || focado === campo;
  const estiloCampo = (erro: boolean, ok: boolean) => ({
    border: `1px solid ${erro ? '#f87171' : ok ? '#4ade80' : '#e5e7eb'}`,
  });
  const erroNome = ver('name') ? validarNome(f.name) : '';
  const erroTelefone = ver('phone') ? validarTelefone(f.phone) : '';
  const cpfDigitsVal = String(f.cpf || '').replace(/\D/g, '');
  const erroDoc = ver('cpf') && cpfDigitsVal.length > 0 && !docValido(cpfDigitsVal)
    ? (cpfDigitsVal.length <= 11 ? 'CPF incompleto — informe os 11 dígitos ou deixe em branco' : 'CNPJ incompleto — informe os 14 dígitos ou deixe em branco')
    : '';
  const docOk = cpfDigitsVal.length > 0 && docValido(cpfDigitsVal);
  const nomeOk = !!String(f.name || '').trim() && !validarNome(f.name);
  const telefoneOk = !!String(f.phone || '').trim() && !validarTelefone(f.phone);
  const trocoTexto = String(f.changeFor ?? '').trim();
  const trocoNum = trocoTexto === '' ? 0 : lerNumero(trocoTexto);
  const erroTroco = ver('changeFor') && trocoTexto !== '' && (trocoNum === undefined || trocoNum <= 0)
    ? 'Valor inválido — use, por exemplo, 100 ou 100,00'
    : '';
  const [done, setDone] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const submittingRef = useRef(false);
  const [emitNota, setEmitNota] = useState(false);
  const [pixCopied, setPixCopied] = useState(false);
  // PIX automatico: cobranca gerada com valor, aguardando o Mercado Pago
  const [pix, setPix] = useState<any>(null);
  const [pixStatus, setPixStatus] = useState<'pending' | 'approved' | 'expired' | 'error'>('pending');
  const [pixLoading, setPixLoading] = useState(false);
  const [pixCodeCopied, setPixCodeCopied] = useState(false);
  // modo teste (URL ?teste=1 + sessão do painel): simula o pedido sem gravar
  const testMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('teste');

  const startPix = async (order: any) => {
    setPixLoading(true);
    setPixStatus('pending');
    try {
      const r = await fetch('/api/pix', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: order.id }),
      }).then((x) => x.json()).catch(() => null);
      if (!r?.qr) {
        setPix({ order, error: r?.error || 'Não foi possível gerar o PIX agora.' });
        setPixStatus('error');
        return;
      }
      setPix({ order, ...r });
    } catch {
      setPix({ order, error: 'Sem conexão para gerar o PIX.' });
      setPixStatus('error');
    } finally {
      setPixLoading(false);
    }
  };

  // PIX pela chave da loja: o QR sai com o valor do pedido (entrega inclusa).
  // Sem Mercado Pago a confirmacao e manual, entao a tela orienta a guardar o
  // comprovante e seguir para o resumo/WhatsApp.
  const startStaticPix = async (order: any) => {
    setPixLoading(true);
    setPixStatus('pending');
    try {
      const r = await fetch('/api/pix/static', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: order.id }),
      }).then((x) => x.json()).catch(() => null);
      if (!r?.payload) {
        setPix({ order, error: r?.error || 'Não foi possível gerar o QR Code PIX agora.', static: true });
        setPixStatus('error');
        return;
      }
      setPix({ order, qr: r.payload, total: r.total, key: r.key, static: true });
    } catch {
      setPix({ order, error: 'Sem conexão para gerar o PIX.', static: true });
      setPixStatus('error');
    } finally {
      setPixLoading(false);
    }
  };

  // polling da confirmacao: o webhook do Mercado Pago grava no banco e esta
  // consulta (que tambem pergunta direto ao MP) libera a tela
  useEffect(() => {
    if (!pix?.order?.id || !pix?.token || pixStatus === 'approved') return;
    let stop = false;
    const check = async () => {
      const r = await fetch(`/api/pix?orderId=${encodeURIComponent(pix.order.id)}&token=${encodeURIComponent(pix.token)}`)
        .then((x) => x.json()).catch(() => null);
      if (stop || !r) return;
      if (r.paid || r.status === 'approved') {
        setPixStatus('approved');
        setDone({ ...pix.order });
        onOrderDone?.({ ...pix.order, customerPhone: f.phone });
      } else if (r.status === 'expired') {
        setPixStatus('expired');
      } else if (r.status === 'cancelled' || r.status === 'rejected') {
        setPixStatus('error');
      }
    };
    check();
    const t = setInterval(check, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [pix?.order?.id, pix?.token, pixStatus]);

  const copyPixCode = async () => {
    try {
      await navigator.clipboard.writeText(String(pix?.qr || ''));
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = String(pix?.qr || '');
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      } catch {}
    }
    setPixCodeCopied(true);
    setTimeout(() => setPixCodeCopied(false), 2000);
  };
  const copyPixKey = async () => {
    const key = String(pix?.key || restaurant.pixKey || '');
    try {
      await navigator.clipboard.writeText(key);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = key;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      } catch {}
    }
    setPixCopied(true);
    setTimeout(() => setPixCopied(false), 2000);
  };
  const fee = deliveryType === 'entrega' && !mesa ? deliveryFee : 0;
  const isMesa = !!mesa;
  const mesaAddress = mesa ? String(mesa.number).toUpperCase() : '';
  // taxa da maquininha no pedido do site: usa as taxas configuradas no painel
  const cardFeeCredit = Number(restaurant?.cardFeeCredit ?? 3.9);
  const cardFeeDebit = Number(restaurant?.cardFeeDebit ?? 1.9);
  const cardFeePct = isMesa ? 0 : (f.payment === 'credito' ? cardFeeCredit : f.payment === 'debito' ? cardFeeDebit : 0);
  const cardFee = cardFeePct > 0 ? Math.round((cart.subtotal + fee) * cardFeePct) / 100 : 0;
  const total = Math.max(0, cart.subtotal + fee + cardFee);

  const addr = useMemo(() => parseAddressText(addressText, flattenZones(deliveryZones)), [addressText, deliveryZones]);
  const addrOk = deliveryType !== 'entrega' || !!(addressText && !isPickupLabel(addressText) && !/RETIRADA|CONSUMO NO LOCAL|BALC[ÃA]O/i.test(addressText));

  const finish = async () => {
    if (submittingRef.current) return;
    const warn = (msg: string) => {
      setSubmitError(msg);
      showToast(msg, 'warning', 5000);
    };
    if (!deliveryType) { warn('Escolha como receber para finalizar'); return; }
    setTocados((t) => ({ ...t, name: true, phone: true, cpf: true }));
    if (validarNome(f.name)) { warn(validarNome(f.name)); return; }
    if (validarTelefone(f.phone)) { warn(validarTelefone(f.phone)); return; }
    if (deliveryType === 'entrega' && !addrOk) { warn('Informe o endereço da entrega'); return; }
    const cpfDigits = emitNota ? (f.cpf || '').replace(/\D/g, '') : '';
    if (cpfDigits.length > 0 && !docValido(cpfDigits)) { warn('CPF/CNPJ incompleto — complete os 11 dígitos do CPF ou 14 do CNPJ, ou deixe em branco'); return; }
    if (trocoTexto !== '' && (trocoNum === undefined || trocoNum <= 0)) { warn('Valor do troco inválido — use, por exemplo, 100 ou 100,00'); return; }
    if (deliveryType === 'entrega' && restaurant.minOrder && cart.subtotal < restaurant.minOrder) {
      warn(`Pedido mínimo: ${fmt(restaurant.minOrder)}`); return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
    // ponto exato vai junto da observação: "GPS lat,lng". O motoboy abre o
    // link no Maps e a cozinha vê no cupom, sem coluna nova no banco.
    const orderCoords = deliveryType === 'entrega' && coords ? coords : null;
    const baseNote = [cart.note, orderCoords ? `GPS ${formatCoords(orderCoords)}` : ''].filter(Boolean).join(' | ');
    // dinheiro em pesos: guarda o valor em $U na observação (pedido segue em reais)
    const pagandoEmPesos = moeda === 'UYU' && f.payment === 'dinheiro' && !isMesa;
    const orderNote = pagandoEmPesos ? notaComMoeda(baseNote, total * uyuPorReal, uyuPorReal) : baseNote;
    const resp = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      test: testMode || undefined,
      customerName: f.name, customerPhone: f.phone, customerCpf: (deliveryType !== 'entrega' && !emitNota) ? '' : f.cpf,
      street: deliveryType === 'entrega' ? addr.street : '', number: deliveryType === 'entrega' ? addr.number : '',
      complement: deliveryType === 'entrega' ? addr.complement : '', district: deliveryType === 'entrega' ? `${addr.district}${addr.city ? `, ${addr.city}` : ''}` : '', reference: '',
      addressText: isMesa ? mesaAddress : (deliveryType === 'entrega' ? addressText : (deliveryType === 'retirada' ? 'RETIRADA NO BALCÃO' : 'CONSUMO NO LOCAL')),
      type: isMesa ? 'mesa' : deliveryType, payment: f.payment, changeFor: f.changeFor || null,
      tableId: isMesa ? mesa.id : undefined,
      subtotal: cart.subtotal, deliveryFee: fee, discount: 0, cardFee,
      note: orderNote, items: cart.items.map((i) => ({ productId: i.productId, name: i.name, qty: i.qty, unitPrice: i.unitPrice, addons: i.addons, note: i.note })),
      emitRequested: deliveryType === 'entrega' || emitNota,
    }) });
    // Lê como texto antes do JSON: um 500/erro de proxy pode vir em HTML e
    // antes derrubava o finish() em silêncio (o cliente achava que voltou ao
    // cardápio e o pedido nunca era criado).
    const raw = await resp.text();
    let order: any = null;
    try { order = raw ? JSON.parse(raw) : null; } catch {}
    if (!resp.ok) {
      const msg = order?.error || (resp.status >= 500
        ? 'A loja está com instabilidade agora. Seu pedido NÃO foi enviado — toque em Finalizar para tentar de novo.'
        : 'Não foi possível finalizar o pedido. Confira os dados e tente de novo.');
      setSubmitError(msg);
      showToast(msg, 'error', 7000);
      return;
    }
    if (!order) {
      const msg = 'A loja respondeu de um jeito inesperado. Seu pedido NÃO foi confirmado — tente de novo.';
      setSubmitError(msg);
      showToast(msg, 'error', 7000);
      return;
    }
    // teste simulado: mostra o resumo, mas nada foi criado e nenhum número
    // de comanda foi consumido.
    if (order?.test) {
      const p = order.preview || {};
      setDone({
        ...p,
        test: true,
        coords: orderCoords,
        note: orderNote,
        currency: pagandoEmPesos ? 'UYU' : 'BRL',
        addressText: isMesa ? mesaAddress : (deliveryType === 'entrega' ? addressText : (deliveryType === 'retirada' ? 'RETIRADA NO BALCÃO' : 'CONSUMO NO LOCAL')),
      });
      return;
    }
    // pedido recusado (produto esgotou, caixa fechado, etc.): avisa em vez de
    // abrir a tela de "pedido feito" com dados vazios
    if (!order?.id) {
      const msg = order?.error || 'Não foi possível finalizar o pedido. Tente de novo.';
      setSubmitError(msg);
      showToast(msg, 'error', 7000);
      return;
    }
    const doneOrder = { ...order, coords: orderCoords, note: orderNote, currency: pagandoEmPesos ? 'UYU' : 'BRL', addressText: isMesa ? mesaAddress : (deliveryType === 'entrega' ? addressText : (deliveryType === 'retirada' ? 'RETIRADA NO BALCÃO' : 'CONSUMO NO LOCAL')) };
    // PIX automatico (Mercado Pago): abre o QR com o valor e so mostra "pedido
    // feito" depois que o banco confirmar
    if (order?.pixPending) { await startPix({ ...order, coords: orderCoords }); return; }
    // PIX pela chave da loja (sem Mercado Pago): mostra o QR com o valor,
    // inclusive nos pedidos de entrega. Mesa continua pagando no fechamento.
    if (f.payment === 'pix' && !isMesa) {
      onOrderDone?.({ ...order, customerPhone: f.phone });
      await startStaticPix(doneOrder);
      return;
    }
    setDone(doneOrder);
    onOrderDone?.({ ...order, customerPhone: f.phone });
    } catch {
      const msg = 'Não foi possível confirmar o envio do pedido. Verifique sua internet e toque em Finalizar novamente.';
      setSubmitError(msg);
      showToast(msg, 'error', 7000);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // Fechar só pelos botões (X / Voltar) e nunca durante o envio: toque acidental
  // fora do quadro ou clique duplo não pode devolver o cliente ao cardápio no
  // meio do pedido.
  const closeCheckout = () => {
    if (submittingRef.current) return;
    onClose?.();
  };

  if (pix && !done) {
    const expired = pixStatus === 'expired';
    const failed = pixStatus === 'error';
    const pixKey = String(pix.key || restaurant.pixKey || '').trim();
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(5, 46, 26, 0.72)', backdropFilter: 'blur(6px)' }}>
        <div className="rounded-3xl max-w-md w-full overflow-hidden" style={{ background: '#0b5132', color: '#eafaf1', boxShadow: '0 30px 80px rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.14)' }}>
          <div className="px-6 pt-6 pb-5 text-center">
            <div className="w-12 h-12 rounded-full flex items-center justify-center mx-auto" style={{ background: 'rgba(255,255,255,0.14)' }}>
              {expired || failed ? <AlertTriangle size={22} style={{ color: '#fecaca' }} /> : <Smartphone size={22} style={{ color: '#bbf7d0' }} />}
            </div>
            <h2 className="text-lg font-bold text-white mt-2">Pedido #{pix.order?.number} — PIX</h2>
            <p className="text-[11px] mt-0.5" style={{ color: '#a7d7bb' }}>
              {isMesa ? `Mesa ${mesa.number} — consumo no local` : deliveryType === 'entrega' ? 'Entrega' : deliveryType === 'retirada' ? 'Retirada no local' : 'Consumo no local'} • {pix.static ? 'pague com PIX' : 'pagamento automático'}
            </p>
            <p className="text-[10px] font-bold tracking-[0.18em] mt-4" style={{ color: '#a7d7bb' }}>VALOR A PAGAR</p>
            <p className="text-3xl font-black text-white mt-1">{formatarMoeda(Number(pix.total || pix.order?.total || 0), 'BRL')}</p>
          </div>

          <div className="px-6 pb-6">
            {failed ? (
              <div className="rounded-2xl p-4 text-center" style={{ background: 'rgba(0,0,0,0.18)', border: '1px solid rgba(255,255,255,0.12)' }}>
                <p className="text-[11px] font-bold" style={{ color: '#fecaca' }}>{String(pix.error || 'Não foi possível gerar o PIX.')}</p>
                {pix.static && pixKey && (
                  <div className="mt-2.5 flex items-center justify-center gap-2">
                    <p className="text-[11px]" style={{ color: '#c7e7d5' }}>Chave PIX: <b className="text-white">{pixKey}</b></p>
                    <button onClick={copyPixKey} className="text-[10px] font-bold px-2 py-1 rounded-md" style={pixCopied ? { background: '#16a34a', color: '#fff' } : { background: 'rgba(255,255,255,0.16)', color: '#eafaf1' }}>{pixCopied ? <Check size={13} /> : <ClipboardCopy size={13} />}</button>
                  </div>
                )}
                <button onClick={() => (pix.static ? startStaticPix(pix.order) : startPix(pix.order))} disabled={pixLoading} className="mt-3 text-[11px] font-bold px-3 py-1.5 rounded-lg" style={{ background: '#fca5a5', color: '#7f1d1d' }}>{pixLoading ? 'Gerando...' : 'Tentar de novo'}</button>
                <button onClick={() => setDone({ ...pix.order })} className="block mx-auto mt-2 text-[10px] underline" style={{ color: '#a7d7bb' }}>Continuar sem o QR</button>
              </div>
            ) : expired ? (
              <div className="rounded-2xl p-4 text-center" style={{ background: 'rgba(0,0,0,0.18)', border: '1px solid rgba(255,255,255,0.12)' }}>
                <p className="text-[11px] font-bold" style={{ color: '#fde68a' }}>O QR expirou. Gere um novo para pagar.</p>
                <button onClick={() => startPix(pix.order)} disabled={pixLoading} className="mt-3 text-[11px] font-bold px-3 py-1.5 rounded-lg" style={{ background: '#fde68a', color: '#78350f' }}>{pixLoading ? 'Gerando...' : 'Gerar novo QR'}</button>
              </div>
            ) : (
              <>
                <div className="rounded-2xl bg-white p-4 flex justify-center" style={{ boxShadow: '0 12px 30px rgba(0,0,0,0.18)' }}>
                  <PixQr value={pix.qr} image={pix.qrImage} size={200} />
                </div>

                {pix.static && pixKey && (
                  <div className="mt-3 rounded-2xl px-3.5 py-3" style={{ background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.16)' }}>
                    <p className="text-[9px] font-bold tracking-[0.16em]" style={{ color: '#a7d7bb' }}>CHAVE PIX</p>
                    <div className="flex items-center justify-between gap-2 mt-1">
                      <p className="text-xs font-bold text-white break-all">{pixKey}</p>
                      <button onClick={copyPixKey} className="shrink-0 flex items-center gap-1 text-[10px] font-bold px-2.5 py-1.5 rounded-lg transition-all" style={pixCopied ? { background: '#16a34a', color: '#ffffff' } : { background: 'rgba(255,255,255,0.18)', color: '#eafaf1' }}>
                        {pixCopied ? <span className="inline-flex items-center gap-1"><Check size={12} /> Copiada</span> : <span className="inline-flex items-center gap-1"><ClipboardCopy size={12} /> Copiar</span>}
                      </button>
                    </div>
                  </div>
                )}

                <button onClick={copyPixCode} className="w-full mt-3 rounded-xl py-2.5 text-xs font-bold transition-all" style={pixCodeCopied ? { background: '#16a34a', color: '#fff' } : { background: 'rgba(255,255,255,0.16)', color: '#eafaf1', border: '1px solid rgba(255,255,255,0.18)' }}>
                  {pixCodeCopied ? <span className="inline-flex items-center justify-center gap-1.5"><Check size={13} /> Código copiado</span> : <span className="inline-flex items-center justify-center gap-1.5"><ClipboardCopy size={13} /> Copiar código PIX (copia e cola)</span>}
                </button>

                {pix.static ? (
                  <>
                    <p className="text-[10px] text-center mt-3" style={{ color: '#a7d7bb' }}>Pague pelo app do banco e guarde o comprovante. O pedido já foi enviado para a loja.</p>
                    <button onClick={() => setDone({ ...pix.order })} className="w-full mt-3 rounded-xl py-3 font-bold text-xs transition-all hover:shadow-lg active:scale-[0.98]" style={{ background: '#ffffff', color: '#0b5132' }}>Já paguei — ver resumo do pedido</button>
                  </>
                ) : (
                  <>
                    <div className="mt-3 flex items-center justify-center gap-2">
                      <span className="w-4 h-4 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: '#bbf7d0', borderTopColor: 'transparent' }} />
                      <p className="text-[11px] font-bold" style={{ color: '#bbf7d0' }}>Aguardando confirmação do banco...</p>
                    </div>
                    <p className="text-[10px] text-center mt-1.5" style={{ color: '#a7d7bb' }}>
                      A confirmação é automática — pode deixar esta tela aberta. {pix.expiresAt ? `Expira às ${new Date(pix.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.` : ''}
                    </p>
                  </>
                )}
              </>
            )}

            <button onClick={() => { onClose?.(); }} className="w-full text-[11px] mt-3 transition-colors" style={{ color: '#a7d7bb' }}>Fechar</button>
          </div>
        </div>
      </div>
    );
  }

  if (done) {
    const msg = buildWhatsMessage({
      number: done.number, customerName: done.customerName, customerPhone: done.customerPhone,
      items: done.items.map((it: any) => ({
        qty: it.qty,
        name: titleCase(it.name),
        addons: JSON.parse(it.addonsJson || '[]').map((a: any) => ({ ...a, name: titleCase(a.name) })),
      })),
      note: done.note, addressText: done.addressText, payment: done.payment, coords: done.coords,
      subtotal: done.subtotal, deliveryFee: done.deliveryFee, discount: done.discount, total: done.total, cardFee: done.cardFee,
    });
    const msgFinal = done.test ? msg.replace('*NOVO PEDIDO #0*', '*PEDIDO DE TESTE (SIMULAÇÃO)*') : msg;
    return (
      <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 backdrop-blur-sm">
        <div className="rounded-2xl p-6 max-w-md w-full text-center" style={{ background: 'white', color: '#333', boxShadow: '0 25px 60px rgba(0,0,0,0.1)' }}>
          <div className="w-14 h-14 rounded-full flex items-center justify-center mx-auto bg-green-50"><CheckCircle2 size={26} className="text-green-600" /></div>
          <h2 className="text-xl font-bold text-gray-900 mt-3">{done.test ? 'Pedido de Teste' : `Pedido #${done.number}!`}</h2>
          {done.test ? (
            <p className="text-[11px] mt-1 font-semibold" style={{ color: '#b45309' }}>Modo teste: nada foi registrado e nenhuma comanda foi numerada.</p>
          ) : (
            <p className="text-xs mt-1 text-gray-400">Total {formatarMoeda(Number(done.total) || 0, done.currency === 'UYU' ? 'UYU' : 'BRL', uyuPorReal)} • {({ pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito' } as Record<string, string>)[String(done.payment)] || titleCase(done.payment)}</p>
          )}
          {done.coords && (
            <p className="text-[10px] mt-1.5 font-bold inline-flex items-center gap-1" style={{ color: '#16a34a' }}>
              <MapPin size={11} /> Ponto Exato Registrado para o Motoboy
            </p>
          )}
          <pre className="text-left text-[10px] rounded-xl p-3 mt-3 whitespace-pre-wrap max-h-48 overflow-y-auto font-mono bg-gray-50 border border-gray-100 text-gray-700">{msgFinal}</pre>
          {!done.test && (
            <button onClick={() => openWhatsApp(restaurant.whatsapp, msg)} className="block w-full rounded-xl py-3 font-bold text-white text-xs mt-3 transition-all duration-200 hover:shadow-lg active:scale-[0.98]" style={{ background: WA_GREEN }}>Enviar no WhatsApp</button>
          )}
          {!done.test && done.trackUrl && (
            <div className="mt-2 space-y-2">
              <a href={done.trackUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 w-full rounded-xl py-3 font-bold text-xs transition-all duration-200 hover:shadow-lg active:scale-[0.98]" style={{ background: '#3a2010', color: '#f0e6d8' }}>
                <Link2 size={14} /> Acompanhar Pedido
              </a>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(absoluteUrl(done.trackUrl));
                    showToast('Link de acompanhamento copiado', 'success');
                  } catch {
                    showToast('Não foi possível copiar o link', 'warning');
                  }
                }}
                className="flex items-center justify-center gap-2 w-full rounded-xl py-2.5 font-bold text-[11px] transition-all duration-200 active:scale-[0.98]"
                style={{ background: '#f3f4f6', color: '#3a2010', border: '1px solid #e5e7eb' }}
              >
                <ClipboardCopy size={13} /> Copiar Link de Acompanhamento
              </button>
            </div>
          )}
          {done.coords && deliveryType === 'entrega' && (
            <a href={mapsRouteLink(done.addressText, done.coords)} target="_blank" rel="noreferrer" className="block w-full rounded-xl py-3 font-bold text-xs mt-2 text-center transition-all duration-200 hover:shadow-lg active:scale-[0.98]" style={{ background: '#f3f4f6', color: '#3a2010', border: '1px solid #e5e7eb' }}>
              Abrir Localização no Maps
            </a>
          )}
          <button onClick={() => { if (!done.test) cart.clear(); onClose(); }} className="w-full text-[11px] mt-2 text-gray-400 hover:text-gray-600 transition-colors">{done.test ? 'Fechar teste' : 'Voltar ao Cardápio'}</button>
        </div>
      </div>
    );
  }

  const cambio = moeda === 'UYU' && uyuPorReal > 0 ? uyuPorReal : 1;
  const changeForBrl = f.payment === 'dinheiro' && f.changeFor ? (lerNumero(f.changeFor) || 0) / cambio : 0;
  const change = f.payment === 'dinheiro' && f.changeFor ? Math.max(0, changeForBrl - total) : 0;
  // pix/cartão são cobrados sempre em reais; só o dinheiro pode ser visto em pesos
  const fmtPg = (v: number) => formatarMoeda(Number(v) || 0, f.payment === 'dinheiro' ? moeda : 'BRL', uyuPorReal);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl max-h-[90vh] overflow-y-auto" style={{ background: 'white', color: '#333', boxShadow: '0 25px 60px rgba(0,0,0,0.12)' }}>
        <div className="p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="text-lg font-bold text-gray-900">Finalizar pedido</h2>
              <p className="text-[11px] mt-0.5 text-gray-400">{isMesa ? `Mesa ${mesa.number} — consumo no local` : deliveryType === 'entrega' ? 'Entrega' : deliveryType === 'retirada' ? 'Retirada no local' : 'Consumo no local'}</p>
            </div>
            <button onClick={closeCheckout} disabled={submitting} aria-label="Fechar" className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-900 hover:bg-gray-100 transition-all duration-200 disabled:opacity-40"><X size={15} /></button>
          </div>

          {!isMesa && (
            <div className="mb-4">
              <p className="text-[10px] font-semibold tracking-widest mb-2 text-gray-400">Como Receber?</p>
              <div className="grid grid-cols-3 gap-2">
                {[{ id: 'entrega', icon: Bike, label: 'Entrega' }, { id: 'retirada', icon: Footprints, label: 'Retirada no local' }, { id: 'local', icon: Utensils, label: 'Consumo no local' }].map((t) => (
                  <button key={t.id} onClick={() => applyMode && applyMode(t.id)} className="flex flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-2.5 text-[9px] leading-tight text-center font-semibold transition-all duration-200 border" style={deliveryType === t.id ? { borderColor: '#6b3a1f', background: '#6b3a1f', color: '#fff', boxShadow: '0 4px 12px rgba(0,0,0,0.15)' } : { borderColor: '#f0f0f0', background: '#f9f9f9', color: '#888' }}>
                    <t.icon size={16} />
                    <span>{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <div>
              <input aria-invalid={!!erroNome} className="w-full rounded-xl px-4 py-3 text-sm outline-none bg-gray-50 border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" style={estiloCampo(!!erroNome, nomeOk)} placeholder="Seu nome *" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} onFocus={() => setFocado('name')} onBlur={() => { setFocado(''); tocar('name'); }} />
              {erroNome && <p className="text-[10px] mt-1 px-1" style={{ color: '#dc2626' }}>{erroNome}</p>}
            </div>
            <div>
              <input aria-invalid={!!erroTelefone} className="w-full rounded-xl px-4 py-3 text-sm outline-none bg-gray-50 border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" style={estiloCampo(!!erroTelefone, telefoneOk)} placeholder="Telefone * (ex: 55 99999-9999 ou +598 99 123 456)" inputMode="tel" maxLength={20} value={f.phone} onChange={(e) => setF({ ...f, phone: maskPhone(e.target.value) })} onFocus={() => setFocado('phone')} onBlur={() => { setFocado(''); tocar('phone'); }} />
              {erroTelefone && <p className="text-[10px] mt-1 px-1" style={{ color: '#dc2626' }}>{erroTelefone}</p>}
              {!erroTelefone && telefoneOk && focado === 'phone' && <p className="text-[10px] mt-1 px-1" style={{ color: '#16a34a' }}>Telefone ok</p>}
            </div>
            {deliveryType === 'entrega' && (
              <div className="rounded-xl p-3" style={{ background: addrOk ? '#f0fdf4' : '#fff7ed', border: `1px solid ${addrOk ? '#bbf7d0' : '#fed7aa'}` }}>
                <p className="text-[11px] font-bold" style={{ color: addrOk ? '#166534' : '#c2410c' }}>
                  {addrOk ? <span className="inline-flex items-center gap-1"><MapPin size={11} /> {addressText}</span> : <span className="inline-flex items-center gap-1"><AlertTriangle size={11} /> Endereço da entrega não definido</span>}
                </p>
                {!addrOk && (
                  <button onClick={onDefineAddress} className="mt-1.5 text-[11px] font-bold underline" style={{ color: '#6b3a1f' }}>Definir endereço agora</button>
                )}
              </div>
            )}
            <div className="rounded-xl p-3" style={{ background: '#f9f9f9', border: '1px solid #ececec' }}>
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input type="checkbox" checked={emitNota} onChange={(e) => setEmitNota(e.target.checked)} className="w-4 h-4" style={{ accentColor: '#6b3a1f' }} />
                <span className="text-xs font-bold" style={{ color: '#3a2515' }}><span className="inline-flex items-center gap-1.5"><ClipboardList size={12} /> Deseja emitir a nota fiscal?</span></span>
              </label>
              {emitNota && (
                <>
                  <input autoFocus aria-invalid={!!erroDoc} className="mt-2.5 w-full rounded-xl px-4 py-3 text-sm outline-none bg-white border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" style={estiloCampo(!!erroDoc, docOk)} placeholder="CPF ou CNPJ (opcional — para a nota fiscal)" inputMode="numeric" maxLength={18} value={f.cpf} onChange={(e) => setF({ ...f, cpf: maskCpf(e.target.value) })} onFocus={() => setFocado('cpf')} onBlur={() => { setFocado(''); tocar('cpf'); }} />
                  {erroDoc && <p className="text-[10px] mt-1.5" style={{ color: '#dc2626' }}>{erroDoc}</p>}
                  {!erroDoc && docOk && <p className="text-[10px] mt-1.5" style={{ color: '#16a34a' }}>{cpfDigitsVal.length === 14 ? 'CNPJ' : 'CPF'} ok</p>}
                  <p className="text-[10px] text-gray-400 mt-1.5">Se preencher, o CPF/CNPJ entra como destinatário da nota. Sem documento a nota sai como consumidor não identificado.</p>
                </>
              )}
            </div>
          </div>

          <div className="mt-5">
            <p className="text-[10px] font-semibold tracking-widest mb-2.5 text-gray-400">Pagamento</p>
            <div className="grid grid-cols-4 gap-2">
              {[{ id: 'pix', icon: Smartphone, label: 'Pix', taxa: 0 }, { id: 'dinheiro', icon: Banknote, label: 'Dinheiro', taxa: 0 }, { id: 'debito', icon: CreditCard, label: 'Débito', taxa: cardFeeDebit }, { id: 'credito', icon: CreditCard, label: 'Crédito', taxa: cardFeeCredit }].map((p) => (
                <button key={p.id} onClick={() => setF({ ...f, payment: p.id })} className="flex flex-col items-center gap-1.5 rounded-xl py-3 text-[10px] font-semibold transition-all duration-200 border" style={f.payment === p.id ? { borderColor: '#6b3a1f', background: '#6b3a1f', color: '#fff', boxShadow: '0 4px 12px rgba(0,0,0,0.15)' } : { borderColor: '#f0f0f0', background: '#f9f9f9', color: '#888' }}>
                  <p.icon size={16} />
                  <span>{p.label}</span>
                  {p.taxa > 0 && <span className="text-[8px] leading-none opacity-70">+{String(p.taxa).replace('.', ',')}%</span>}
                </button>
              ))}
            </div>
          </div>

          {f.payment === 'dinheiro' && (
            <div className="mt-3 p-3.5 rounded-xl bg-gray-50 border border-gray-100">
              <input type="text" inputMode="decimal" aria-invalid={!!erroTroco} className="w-full rounded-lg px-3 py-2.5 text-sm outline-none bg-white border border-gray-200 text-gray-900 focus:border-gray-400 transition-colors" style={erroTroco ? { borderColor: '#f87171' } : undefined} placeholder={moeda === 'UYU' ? 'Troco para quanto? (em $U)' : 'Troco para quanto?'} value={f.changeFor} onChange={(e) => setF({ ...f, changeFor: e.target.value })} onFocus={() => setFocado('changeFor')} onBlur={() => { setFocado(''); tocar('changeFor'); }} />
              {erroTroco && <p className="text-[10px] mt-1.5 px-1" style={{ color: '#dc2626' }}>{erroTroco}</p>}
              {moeda === 'UYU' && <p className="text-[10px] text-gray-400 mt-1.5">O valor do troco é em pesos uruguaios. O pedido é registrado em reais.</p>}
              {(lerNumero(f.changeFor) || 0) > 0 && (
                <div className="flex items-center gap-2 mt-2.5 p-2.5 rounded-lg" style={{ background: change >= 0 ? '#f0fdf4' : '#fef2f2', border: `1px solid ${change >= 0 ? '#dcfce7' : '#fecaca'}` }}>
                  <span className="text-sm">{change >= 0 ? <Check size={14} className="text-green-600" /> : <X size={14} className="text-red-600" />}</span>
                  <p className="text-xs font-semibold" style={{ color: change >= 0 ? '#16a34a' : '#dc2626' }}>
                    {change >= 0 ? `Troco: ${fmt(change)}` : `Faltam ${fmt(Math.abs(change))}`}
                  </p>
                </div>
              )}
            </div>
          )}

          {f.payment === 'pix' && (
            <div className="mt-3 p-3.5 rounded-xl bg-gray-50 border border-gray-100">
              {isMesa ? (
                <div className="flex items-start gap-2">
                  <Utensils size={16} className="text-green-700" />
                  <p className="text-[11px] leading-snug" style={{ color: '#166534' }}>
                    <b>Mesa:</b> o pagamento é feito no fechamento da conta, no caixa.
                  </p>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <Smartphone size={16} className="text-green-700" />
                  <p className="text-[11px] leading-snug" style={{ color: '#166534' }}>
                    <b>PIX:</b> a chave e o QR Code com o valor total do pedido só aparecem depois que você finalizar o pedido. Aí é só pagar no app do seu banco.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="mt-5 p-4 rounded-xl bg-gray-50 border border-gray-100">
            {deliveryType === 'entrega' && restaurant.minOrder > 0 && cart.subtotal < restaurant.minOrder && (
              <div className="mb-2 p-2 rounded-lg text-[11px] font-bold text-center" style={{ background: '#fef2f2', color: '#dc2626' }}>
                Pedido mínimo para entrega: {fmt(restaurant.minOrder)} · Faltam {fmt(restaurant.minOrder - cart.subtotal)}
              </div>
            )}
            <div className="flex justify-between text-xs mb-1.5 text-gray-400"><span>Subtotal</span><span className="text-gray-700">{fmtPg(cart.subtotal)}</span></div>
            {fee > 0 && <div className="flex justify-between text-xs mb-1.5 text-gray-400"><span>Entrega</span><span className="text-gray-700">{fmtPg(fee)}</span></div>}
            {cardFee > 0 && (
              <div className="flex justify-between text-xs mb-1.5 text-gray-400">
                <span>Taxa do cartão ({String(cardFeePct).replace('.', ',')}%)</span>
                <span className="text-gray-700">{fmtPg(cardFee)}</span>
              </div>
            )}
            <div className="flex justify-between items-center text-base font-bold text-gray-900 mt-2.5 pt-2.5 border-t border-gray-200">
              <span>Total</span>
              <span className="text-xl">{fmtPg(total)}</span>
            </div>
          </div>

          {submitError && (
            <div className="mt-4 flex items-start gap-2 rounded-xl p-3.5 text-[11px] font-bold leading-snug" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c' }}>
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          {(() => {
            const minOk = !!deliveryType && (deliveryType !== 'entrega' || !restaurant.minOrder || cart.subtotal >= restaurant.minOrder);
            return <button onClick={finish} disabled={!minOk || submitting} className="w-full rounded-xl py-3.5 font-bold text-white text-sm mt-5 transition-all duration-200 hover:shadow-lg active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed" style={{ background: minOk ? '#6b3a1f' : '#9ca3af' }}>{submitting ? 'Enviando…' : `Finalizar • ${fmtPg(total)}`}</button>;
          })()}
          <button onClick={closeCheckout} disabled={submitting} className="w-full text-center text-[11px] mt-3 py-1 text-gray-400 hover:text-gray-600 transition-colors disabled:opacity-40">Voltar</button>
        </div>
      </div>
    </div>
  );
}



