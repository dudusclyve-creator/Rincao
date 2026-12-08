'use client';
import { useEffect, useMemo, useState } from 'react';
import { PageLoading } from '@/components/PageLoading';
import { BRL, showToast } from '@/lib/utils';
import { unitHint } from '@/lib/costs';
import {
  AlertTriangle, Calculator, Check, ChevronDown, ChefHat, Package,
  Plus, Search, Trash2, X,
} from 'lucide-react';

type RecipeLine = { itemId: string; qty: number };
type ComboLine = { productId: string; qty: number };
type InvItem = { id: string; name: string; unit: string; qty: number; cost: number };
type Product = {
  id: string; name: string; price: number; promoPrice?: number | null;
  cost?: number; cmvPct?: number; inventoryItemId?: string | null;
  category?: { id: string; name: string; order?: number } | null;
  recipe?: { cost?: number; items?: RecipeLine[] };
  combo?: { items?: ComboLine[] };
};
type Mode = 'ficha' | 'pronto' | 'combo';

const num = (v: any) => {
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const money = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};
// quantidade exibida na unidade da ficha (kg -> g, L -> ml)
const showQty = (qty: number, unit?: string) => {
  const h = unitHint(unit);
  return String(Math.round((qty / h.factor) * 1000) / 1000);
};
const cmvColor = (pct: number) => (pct <= 30 ? '#22c55e' : pct <= 40 ? '#f59e0b' : '#ef4444');

export default function CmvPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [inv, setInv] = useState<InvItem[]>([]);
  const [selId, setSelId] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'todos' | 'ficha' | 'pronto' | 'combo' | 'sem'>('todos');
  const [mode, setMode] = useState<Mode>('ficha');
  const [recipe, setRecipe] = useState<{ itemId: string; qty: string }[]>([]);
  const [combo, setCombo] = useState<{ productId: string; qty: string }[]>([]);
  const [linkId, setLinkId] = useState('');
  const [manualCost, setManualCost] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showInsumos, setShowInsumos] = useState(false);
  const [costDraft, setCostDraft] = useState<Record<string, string>>({});

  const load = async () => {
    const [p, i] = await Promise.all([
      fetch('/api/products').then((r) => r.json()).catch(() => []),
      fetch('/api/inventory').then((r) => r.json()).catch(() => []),
    ]);
    setProducts(Array.isArray(p) ? p : []);
    const items: InvItem[] = Array.isArray(i) ? i : [];
    setInv(items);
    setCostDraft((prev) => {
      const next = { ...prev };
      for (const it of items) if (next[it.id] === undefined) next[it.id] = it.cost > 0 ? String(it.cost) : '';
      return next;
    });
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const invById = useMemo(() => {
    const m: Record<string, InvItem> = {};
    inv.forEach((it) => { m[it.id] = it; });
    return m;
  }, [inv]);
  const productsById = useMemo(() => {
    const m: Record<string, Product> = {};
    products.forEach((p) => { m[p.id] = p; });
    return m;
  }, [products]);

  const sourceOf = (p: Product) => {
    if ((p.recipe?.items || []).length) return 'ficha';
    if ((p.combo?.items || []).length) return 'combo';
    if (p.inventoryItemId) return 'pronto';
    return money(p.cost) > 0 ? 'manual' : 'sem';
  };

  const select = (id: string) => {
    const p = productsById[id];
    if (!p) return;
    const hasRecipe = (p.recipe?.items || []).length > 0;
    const hasCombo = (p.combo?.items || []).length > 0;
    const nextMode: Mode = hasRecipe ? 'ficha' : hasCombo ? 'combo' : p.inventoryItemId ? 'pronto' : 'ficha';
    setSelId(id);
    setMode(nextMode);
    setRecipe((p.recipe?.items || []).map((l) => ({
      itemId: l.itemId,
      qty: showQty(l.qty, invById[l.itemId]?.unit),
    })));
    setCombo((p.combo?.items || []).map((l) => ({ productId: l.productId, qty: String(l.qty) })));
    setLinkId(p.inventoryItemId || '');
    setManualCost(money(p.recipe?.cost) > 0 ? String(p.recipe?.cost) : '');
    setDirty(false);
  };

  const product = productsById[selId] || null;
  const salePrice = money(product?.promoPrice ?? product?.price ?? 0);

  const recipeCost = useMemo(() => {
    const total = recipe.reduce((s, l) => {
      const h = unitHint(invById[l.itemId]?.unit);
      return s + num(l.qty) * h.factor * money(invById[l.itemId]?.cost);
    }, 0);
    return Math.round(total * 100) / 100;
  }, [recipe, invById]);

  const comboCost = useMemo(() => {
    const total = combo.reduce((s, l) => s + num(l.qty) * money(productsById[l.productId]?.cost), 0);
    return Math.round(total * 100) / 100;
  }, [combo, productsById]);

  const linkedCost = money(invById[linkId]?.cost);
  const totalCost = mode === 'combo'
    ? (comboCost > 0 ? comboCost : money(manualCost))
    : mode === 'pronto'
      ? (linkedCost > 0 ? linkedCost : money(manualCost))
      : (recipeCost > 0 ? recipeCost : money(manualCost));
  const cmvPct = salePrice > 0 ? Math.round((totalCost / salePrice) * 10000) / 100 : 0;
  const profit = Math.round((salePrice - totalCost) * 100) / 100;

  const stats = useMemo(() => {
    const cmvs = products.filter((p) => Number(p.cmvPct) > 0).map((p) => Number(p.cmvPct));
    return {
      ficha: products.filter((p) => sourceOf(p) === 'ficha').length,
      combo: products.filter((p) => sourceOf(p) === 'combo').length,
      pronto: products.filter((p) => sourceOf(p) === 'pronto' || sourceOf(p) === 'manual').length,
      sem: products.filter((p) => sourceOf(p) === 'sem').length,
      media: cmvs.length ? Math.round((cmvs.reduce((s, v) => s + v, 0) / cmvs.length) * 100) / 100 : 0,
      alto: products.filter((p) => Number(p.cmvPct) > 40).length,
    };
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.category?.name || '').toLowerCase().includes(q))
      .filter((p) => {
        if (filter === 'todos') return true;
        const s = sourceOf(p);
        if (filter === 'sem') return s === 'sem';
        if (filter === 'ficha') return s === 'ficha';
        if (filter === 'combo') return s === 'combo';
        return s === 'pronto' || s === 'manual';
      })
      .sort((a, b) => (a.category?.name || '').localeCompare(b.category?.name || '') || a.name.localeCompare(b.name));
  }, [products, search, filter]);

  const save = async () => {
    if (!product) return;
    if (mode === 'pronto' && !linkId && !(money(manualCost) > 0)) {
      showToast('Escolha o item do estoque ou informe o custo', 'warning');
      return;
    }
    setSaving(true);
    try {
      const items = mode === 'ficha'
        ? recipe
          .filter((l) => l.itemId && num(l.qty) > 0)
          .map((l) => ({ itemId: l.itemId, qty: Math.round(num(l.qty) * unitHint(invById[l.itemId]?.unit).factor * 1000) / 1000 }))
        : [];
      const comboItems = mode === 'combo'
        ? combo.filter((l) => l.productId && l.productId !== product.id && num(l.qty) > 0)
          .map((l) => ({ productId: l.productId, qty: Math.max(1, Math.round(num(l.qty))) }))
        : (product.combo?.items || []);
      const res = await fetch('/api/products', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: product.id,
          recipe: { cost: money(manualCost), items },
          combo: { items: comboItems },
          ...(mode === 'pronto' ? { inventoryItemId: linkId } : {}),
        }),
      });
      if (!res.ok) throw new Error('falhou');
      await load();
      setDirty(false);
      showToast('Ficha salva', 'success');
    } catch {
      showToast('Não foi possível salvar agora', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveInvCost = async (item: InvItem, raw: string) => {
    const value = num(raw);
    if (value === money(item.cost)) return;
    try {
      const res = await fetch('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cost', itemId: item.id, cost: value }),
      });
      if (!res.ok) throw new Error('falhou');
      setInv((prev) => prev.map((it) => (it.id === item.id ? { ...it, cost: value } : it)));
      showToast(`Custo de ${item.name} salvo`, 'success');
    } catch {
      showToast('Não foi possível salvar o custo', 'error');
    }
  };

  if (loading) return <PageLoading title="CMV" hint="Calculando custos e fichas técnicas" />;

  const chip = (key: typeof filter, label: string, count: number) => (
    <button key={key} onClick={() => setFilter(key)}
      className="px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all"
      style={{
        background: filter === key ? 'rgba(245,158,11,0.18)' : 'rgba(255,255,255,0.04)',
        color: filter === key ? '#fbbf24' : '#9ca3af',
        border: `1px solid ${filter === key ? 'rgba(245,158,11,0.35)' : 'rgba(255,255,255,0.07)'}`,
      }}>
      {label} <span className="opacity-60">{count}</span>
    </button>
  );

  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5" style={{ background: '#1a1520', color: '#f0e8e0' }}>
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)' }}>
            <Calculator size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-lg font-black text-white">Ficha Técnica e CMV</h1>
            <p className="text-[10px] text-gray-500">Custo por ingrediente, combos e margem de cada item</p>
          </div>
        </div>
        <button onClick={() => setShowInsumos((v) => !v)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-[12px] font-bold transition-all"
          style={{ background: showInsumos ? 'rgba(245,158,11,0.15)' : 'rgba(255,255,255,0.05)', color: showInsumos ? '#fbbf24' : '#d1d5db', border: '1px solid rgba(255,255,255,0.08)' }}>
          <Package size={14} /> Custos de Insumos
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        {[
          { label: 'CMV Médio', value: `${stats.media}%`, color: cmvColor(stats.media) },
          { label: 'CMV Alto (>40%)', value: stats.alto, color: stats.alto > 0 ? '#ef4444' : '#22c55e' },
          { label: 'Com Ficha', value: stats.ficha, color: '#3b82f6' },
          { label: 'Sem Custo', value: stats.sem, color: stats.sem > 0 ? '#f59e0b' : '#22c55e' },
        ].map((s) => (
          <div key={s.label} className="rounded-xl p-3" style={{ background: `${s.color}10`, border: `1px solid ${s.color}20` }}>
            <p className="text-[9px] font-semibold uppercase tracking-wider mb-1" style={{ color: `${s.color}aa` }}>{s.label}</p>
            <p className="text-lg font-black" style={{ color: s.color }}>{s.value}</p>
          </div>
        ))}
      </div>

      {showInsumos && (
        <div className="rounded-xl p-4 mb-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400/70 mb-3">Custo Médio por Unidade do Estoque</p>
          {inv.length === 0 && <p className="text-[11px] text-gray-500">Cadastre insumos em Estoque para informar o custo.</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {inv.map((it) => {
              const h = unitHint(it.unit);
              return (
                <div key={it.id} className="flex items-center gap-2 rounded-lg px-3 py-2" style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold text-gray-200 truncate">{it.name}</p>
                    <p className="text-[9px] text-gray-500">{it.qty} {it.unit} em estoque</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[9px] text-gray-500">R$/{h.costUnit}</span>
                    <input
                      value={costDraft[it.id] ?? ''}
                      onChange={(e) => setCostDraft((p) => ({ ...p, [it.id]: e.target.value }))}
                      onBlur={(e) => saveInvCost(it, e.target.value)}
                      inputMode="decimal"
                      placeholder="0,00"
                      className="w-20 rounded-md px-2 py-1 text-[11px] text-right outline-none"
                      style={{ background: '#0f0f12', border: '1px solid rgba(255,255,255,0.1)', color: '#f0e8e0' }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        {/* Lista de produtos */}
        <div className="xl:col-span-2 rounded-xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
          <div className="p-3 border-b" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
            <div className="flex items-center gap-2 rounded-lg px-3 py-2 mb-2" style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.08)' }}>
              <Search size={13} className="text-gray-500 shrink-0" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar produto..."
                className="bg-transparent outline-none text-[12px] w-full text-gray-200 placeholder-gray-600" />
              {search && <button onClick={() => setSearch('')}><X size={13} className="text-gray-500" /></button>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {chip('todos', 'Todos', products.length)}
              {chip('ficha', 'Ficha', stats.ficha)}
              {chip('combo', 'Combo', stats.combo)}
              {chip('pronto', 'Pronto', stats.pronto)}
              {chip('sem', 'Sem Custo', stats.sem)}
            </div>
          </div>
          <div className="max-h-[62vh] overflow-y-auto">
            {filtered.length === 0 && <p className="text-[11px] text-gray-500 p-4 text-center">Nenhum produto neste filtro.</p>}
            {filtered.map((p) => {
              const pct = Number(p.cmvPct) || 0;
              return (
                <button key={p.id} onClick={() => select(p.id)}
                  className="w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors"
                  style={{ background: selId === p.id ? 'rgba(245,158,11,0.1)' : 'transparent', borderBottom: '1px solid rgba(255,255,255,0.04)', borderLeft: selId === p.id ? '2px solid #f59e0b' : '2px solid transparent' }}>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold text-gray-100 truncate">{p.name}</p>
                    <p className="text-[9px] text-gray-500 truncate">{p.category?.name || 'Sem categoria'}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[11px] font-bold text-gray-200">{BRL(money(p.promoPrice ?? p.price))}</p>
                    <p className="text-[9px] font-bold" style={{ color: money(p.cost) > 0 ? cmvColor(pct) : '#6b7280' }}>
                      {money(p.cost) > 0 ? `${pct}% CMV` : 'sem custo'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Editor */}
        <div className="xl:col-span-3 rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
          {!product ? (
            <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center">
              <ChefHat size={34} className="text-gray-600 mb-3" />
              <p className="text-[12px] font-bold text-gray-400">Escolha um produto</p>
              <p className="text-[10px] text-gray-600 mt-1">Monte a ficha, o combo ou o custo do item pronto.</p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="min-w-0">
                  <p className="text-[9px] font-bold uppercase tracking-wider text-amber-400/70">{product.category?.name || 'Produto'}</p>
                  <h2 className="text-base font-black text-white truncate">{product.name}</h2>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[9px] text-gray-500">Venda</p>
                  <p className="text-base font-black text-white">{BRL(salePrice)}</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 mb-4 p-1 rounded-lg" style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.06)' }}>
                {([['ficha', 'Ficha Técnica'], ['pronto', 'Item Pronto'], ['combo', 'Combo']] as [Mode, string][]).map(([key, label]) => (
                  <button key={key} onClick={() => { setMode(key); setDirty(true); }}
                    className="flex-1 py-2 rounded-md text-[11px] font-bold transition-all"
                    style={{ background: mode === key ? 'rgba(245,158,11,0.18)' : 'transparent', color: mode === key ? '#fbbf24' : '#9ca3af' }}>
                    {label}
                  </button>
                ))}
              </div>

              {mode === 'ficha' && (
                <div className="mb-3">
                  {recipe.length === 0 && (
                    <p className="text-[11px] text-gray-500 mb-2">Nenhum ingrediente. Adicione a composição para o custo sair automático.</p>
                  )}
                  {recipe.map((line, i) => {
                    const it = invById[line.itemId];
                    const h = unitHint(it?.unit);
                    const cost = num(line.qty) * h.factor * money(it?.cost);
                    return (
                      <div key={i} className="flex items-center gap-2 mb-2">
                        <div className="relative flex-1 min-w-0">
                          <select value={line.itemId} onChange={(e) => { setRecipe((p) => p.map((l, idx) => idx === i ? { ...l, itemId: e.target.value } : l)); setDirty(true); }}
                            className="w-full appearance-none rounded-lg px-3 py-2 text-[11px] outline-none pr-8 truncate"
                            style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.1)', color: '#e5e7eb' }}>
                            <option value="">Escolha o insumo</option>
                            {inv.map((itv) => <option key={itv.id} value={itv.id}>{itv.name} ({itv.unit})</option>)}
                          </select>
                          <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <input value={line.qty} onChange={(e) => { setRecipe((p) => p.map((l, idx) => idx === i ? { ...l, qty: e.target.value } : l)); setDirty(true); }}
                            inputMode="decimal" placeholder="0"
                            className="w-16 rounded-lg px-2 py-2 text-[11px] text-right outline-none"
                            style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.1)', color: '#f0e8e0' }} />
                          <span className="text-[9px] text-gray-500 w-7">{h.suffix}</span>
                        </div>
                        <span className="text-[10px] font-bold text-gray-400 w-14 text-right shrink-0">{BRL(cost)}</span>
                        <button onClick={() => { setRecipe((p) => p.filter((_, idx) => idx !== i)); setDirty(true); }}
                          className="w-7 h-7 rounded-md flex items-center justify-center shrink-0" style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                  <button onClick={() => { setRecipe((p) => [...p, { itemId: '', qty: '' }]); setDirty(true); }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-bold mt-1"
                    style={{ background: 'rgba(59,130,246,0.12)', color: '#60a5fa', border: '1px solid rgba(59,130,246,0.25)' }}>
                    <Plus size={12} /> Adicionar Ingrediente
                  </button>
                </div>
              )}

              {mode === 'pronto' && (
                <div className="mb-3">
                  <p className="text-[10px] text-gray-500 mb-1.5">Item do estoque que baixa e define o custo (bebida, por exemplo)</p>
                  <div className="relative">
                    <select value={linkId} onChange={(e) => { setLinkId(e.target.value); setDirty(true); }}
                      className="w-full appearance-none rounded-lg px-3 py-2.5 text-[11px] outline-none pr-8"
                      style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.1)', color: '#e5e7eb' }}>
                      <option value="">Sem vínculo (usar custo manual)</option>
                      {inv.map((itv) => <option key={itv.id} value={itv.id}>{itv.name} — {itv.cost > 0 ? BRL(itv.cost) : 'sem custo'} / {itv.unit}</option>)}
                    </select>
                    <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
                  </div>
                  {linkedCost > 0 && <p className="text-[10px] text-emerald-400 mt-1.5">Custo do item: {BRL(linkedCost)}</p>}
                </div>
              )}

              {mode === 'combo' && (
                <div className="mb-3">
                  {combo.length === 0 && <p className="text-[11px] text-gray-500 mb-2">Monte o combo com os produtos que o cliente recebe.</p>}
                  {combo.map((line, i) => {
                    const it = productsById[line.productId];
                    const cost = num(line.qty) * money(it?.cost);
                    return (
                      <div key={i} className="flex items-center gap-2 mb-2">
                        <div className="relative flex-1 min-w-0">
                          <select value={line.productId} onChange={(e) => { setCombo((p) => p.map((l, idx) => idx === i ? { ...l, productId: e.target.value } : l)); setDirty(true); }}
                            className="w-full appearance-none rounded-lg px-3 py-2 text-[11px] outline-none pr-8 truncate"
                            style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.1)', color: '#e5e7eb' }}>
                            <option value="">Escolha o produto</option>
                            {products.filter((p) => p.id !== product.id).map((pv) => <option key={pv.id} value={pv.id}>{pv.name}</option>)}
                          </select>
                          <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
                        </div>
                        <input value={line.qty} onChange={(e) => { setCombo((p) => p.map((l, idx) => idx === i ? { ...l, qty: e.target.value } : l)); setDirty(true); }}
                          inputMode="numeric" placeholder="1"
                          className="w-14 rounded-lg px-2 py-2 text-[11px] text-right outline-none shrink-0"
                          style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.1)', color: '#f0e8e0' }} />
                        <span className="text-[10px] font-bold text-gray-400 w-14 text-right shrink-0">{BRL(cost)}</span>
                        <button onClick={() => { setCombo((p) => p.filter((_, idx) => idx !== i)); setDirty(true); }}
                          className="w-7 h-7 rounded-md flex items-center justify-center shrink-0" style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                  <button onClick={() => { setCombo((p) => [...p, { productId: '', qty: '1' }]); setDirty(true); }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-bold mt-1"
                    style={{ background: 'rgba(168,85,247,0.12)', color: '#c084fc', border: '1px solid rgba(168,85,247,0.25)' }}>
                    <Plus size={12} /> Adicionar Produto
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2 mb-4">
                <label className="text-[10px] text-gray-500">Custo manual (reserva)</label>
                <input value={manualCost} onChange={(e) => { setManualCost(e.target.value); setDirty(true); }}
                  inputMode="decimal" placeholder="0,00"
                  className="w-24 rounded-lg px-2 py-1.5 text-[11px] text-right outline-none"
                  style={{ background: '#141418', border: '1px solid rgba(255,255,255,0.1)', color: '#f0e8e0' }} />
              </div>

              <div className="grid grid-cols-3 gap-2 mb-4">
                <div className="rounded-lg p-2.5" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <p className="text-[9px] text-gray-500 uppercase tracking-wider">Custo</p>
                  <p className="text-[13px] font-black text-gray-100">{BRL(totalCost)}</p>
                </div>
                <div className="rounded-lg p-2.5" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <p className="text-[9px] text-gray-500 uppercase tracking-wider">Lucro</p>
                  <p className="text-[13px] font-black" style={{ color: profit >= 0 ? '#22c55e' : '#ef4444' }}>{BRL(profit)}</p>
                </div>
                <div className="rounded-lg p-2.5" style={{ background: `${cmvColor(cmvPct)}12` }}>
                  <p className="text-[9px] uppercase tracking-wider" style={{ color: `${cmvColor(cmvPct)}aa` }}>CMV</p>
                  <p className="text-[13px] font-black" style={{ color: cmvColor(cmvPct) }}>{cmvPct}%</p>
                </div>
              </div>

              {cmvPct > 40 && (
                <p className="text-[10px] text-red-400 mb-3 flex items-center gap-1">
                  <AlertTriangle size={11} /> CMV acima de 40%: reveja o preço ou o custo.
                </p>
              )}

              <button onClick={save} disabled={saving || !dirty}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[12px] font-bold transition-all"
                style={{ background: dirty ? 'linear-gradient(135deg, #f59e0b, #d97706)' : 'rgba(255,255,255,0.06)', color: dirty ? '#fff' : '#6b7280', boxShadow: dirty ? '0 4px 16px rgba(245,158,11,0.3)' : 'none' }}>
                {saving ? 'Salvando...' : <><Check size={14} /> Salvar Ficha</>}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
