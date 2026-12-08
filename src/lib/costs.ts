import { prisma } from '@/lib/db';

// Custo de estoque, ficha tecnica e combos ficam em Setting (JSON), do mesmo
// jeito que as areas de entrega e a lista de compras: funciona igual no site e
// no app, sem precisar migrar o banco. O custo do produto e calculado na hora:
//   1) se tem ficha tecnica, soma quantidade x custo de cada ingrediente;
//   2) se e um combo, soma quantidade x custo de cada produto do combo;
//   3) se tem item de estoque vinculado (bebida, por exemplo), usa o custo dele;
//   4) senao, usa o custo manual digitado no produto.

export type RecipeLine = { itemId: string; qty: number };
export type ProductRecipe = { cost?: number; items?: RecipeLine[] };
export type ComboLine = { productId: string; qty: number };

export type CostData = {
  inventoryCosts: Record<string, number>;
  recipes: Record<string, ProductRecipe>;
  combos: Record<string, ComboLine[]>;
};

const KEY_INVENTORY = 'inventoryCosts';
const KEY_RECIPES = 'productRecipes';
const KEY_COMBOS = 'productCombos';

export const money = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

const qty = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : 0;
};

// "kg" comprado, ficha em gramas; "L" comprado, ficha em ml.
export function unitHint(unit?: string | null) {
  const u = String(unit || 'un').trim();
  const low = u.toLowerCase();
  if (low === 'kg') return { suffix: 'g', factor: 0.001, costUnit: 'kg' };
  if (low === 'l' || low === 'lt' || low === 'litro') return { suffix: 'ml', factor: 0.001, costUnit: 'L' };
  return { suffix: u, factor: 1, costUnit: u };
}

function parseObject(value?: string): Record<string, any> {
  try {
    const parsed = value ? JSON.parse(value) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export async function readCostData(): Promise<CostData> {
  let rows: { key: string; value: string }[] = [];
  try {
    rows = await prisma.setting.findMany({ where: { key: { in: [KEY_INVENTORY, KEY_RECIPES, KEY_COMBOS] } } });
  } catch {
    return { inventoryCosts: {}, recipes: {}, combos: {} };
  }
  const byKey = new Map(rows.map((r) => [r.key, r.value]));

  const inventoryCosts: Record<string, number> = {};
  for (const [id, value] of Object.entries(parseObject(byKey.get(KEY_INVENTORY)))) {
    const cost = money(value);
    if (cost > 0) inventoryCosts[id] = cost;
  }

  const recipes: Record<string, ProductRecipe> = {};
  for (const [id, value] of Object.entries(parseObject(byKey.get(KEY_RECIPES)))) {
    const raw = value as any;
    const items = (Array.isArray(raw?.items) ? raw.items : [])
      .filter((line: any) => line && line.itemId && qty(line.qty) > 0)
      .map((line: any) => ({ itemId: String(line.itemId), qty: qty(line.qty) }));
    const cost = money(raw?.cost);
    if (cost > 0 || items.length > 0) recipes[id] = { cost, items };
  }

  const combos: Record<string, ComboLine[]> = {};
  for (const [id, value] of Object.entries(parseObject(byKey.get(KEY_COMBOS)))) {
    const items = (Array.isArray(value) ? value : [])
      .filter((line: any) => line && line.productId && qty(line.qty) > 0)
      .map((line: any) => ({ productId: String(line.productId), qty: qty(line.qty) }));
    if (items.length > 0) combos[id] = items;
  }

  return { inventoryCosts, recipes, combos };
}

type ProductIndex = any[] | Map<string, any>;

/**
 * Custo unitario do produto (quanto custa 1 unidade vendida). Combos somam o
 * custo dos produtos que os compoem; `allProducts` e necessario para resolver
 * esses componentes (e evita loop quando um combo referencia outro).
 */
export function productUnitCost(
  product: any,
  data: CostData,
  allProducts: ProductIndex = [],
  seen: Set<string> = new Set<string>(),
): number {
  const id = String(product?.id || '');
  if (id && seen.has(id)) return 0;
  const path = new Set(seen);
  if (id) path.add(id);

  const recipe = data.recipes[id] || {};
  const lines = recipe.items || [];
  if (lines.length > 0) {
    const total = lines.reduce((sum, line) => sum + line.qty * money(data.inventoryCosts[line.itemId]), 0);
    if (total > 0) return money(total);
  }

  const combo = data.combos[id] || [];
  if (combo.length > 0) {
    const byId = allProducts instanceof Map ? allProducts : new Map((allProducts || []).map((p: any) => [p.id, p]));
    const total = combo.reduce((sum, line) => {
      const child = byId.get(line.productId);
      if (!child) return sum;
      return sum + line.qty * productUnitCost(child, data, byId, path);
    }, 0);
    if (total > 0) return money(total);
  }

  if (product?.inventoryItemId && data.inventoryCosts[product.inventoryItemId] != null) {
    return money(data.inventoryCosts[product.inventoryItemId]);
  }
  return money(recipe.cost ?? product?.cost ?? 0);
}

export function productSalePrice(product: any): number {
  return money(product?.promoPrice ?? product?.price ?? 0);
}

export function productMargin(product: any, data: CostData, allProducts: ProductIndex = []) {
  const cost = productUnitCost(product, data, allProducts);
  const price = productSalePrice(product);
  const profit = Math.round((price - cost) * 100) / 100;
  const pct = price > 0 ? Math.round((profit / price) * 10000) / 100 : 0;
  return { cost, price, profit, pct };
}

async function readMap(key: string): Promise<Record<string, any>> {
  try {
    const row = await prisma.setting.findUnique({ where: { key } });
    return parseObject(row?.value);
  } catch {
    return {};
  }
}

async function writeMap(key: string, value: Record<string, any>) {
  const json = JSON.stringify(value);
  await prisma.setting.upsert({
    where: { key },
    update: { value: json },
    create: { key, value: json },
  });
}

/** Grava o custo medio por unidade de um item de estoque. */
export async function saveInventoryCost(itemId: string, cost: number) {
  if (!itemId) return;
  const map = await readMap(KEY_INVENTORY);
  const value = money(cost);
  if (value > 0) map[itemId] = value;
  else delete map[itemId];
  await writeMap(KEY_INVENTORY, map);
}

/** Grava a composicao do combo (produtos vendidos juntos). */
export async function saveProductCombo(
  productId: string,
  items: { productId?: string; qty?: number }[],
) {
  if (!productId) return;
  const map = await readMap(KEY_COMBOS);
  const lines = (Array.isArray(items) ? items : [])
    .filter((line) => line?.productId && line.productId !== productId && qty(line.qty) > 0)
    .map((line) => ({ productId: String(line.productId), qty: qty(line.qty) }));
  if (lines.length > 0) map[productId] = lines;
  else delete map[productId];
  await writeMap(KEY_COMBOS, map);
}

/** Grava a ficha tecnica do produto (ingredientes + custo manual de reserva). */
export async function saveProductRecipe(
  productId: string,
  recipe: { cost?: number; items?: { itemId?: string; qty?: number }[] },
) {
  if (!productId) return;
  const map = await readMap(KEY_RECIPES);
  const items = (Array.isArray(recipe.items) ? recipe.items : [])
    .filter((line) => line?.itemId && qty(line.qty) > 0)
    .map((line) => ({ itemId: String(line.itemId), qty: qty(line.qty) }));
  const cost = money(recipe.cost);
  if (cost > 0 || items.length > 0) map[productId] = { cost, items };
  else delete map[productId];
  await writeMap(KEY_RECIPES, map);
}

export async function removeProductRecipe(productId: string) {
  if (!productId) return;
  const map = await readMap(KEY_RECIPES);
  if (!map[productId]) return;
  delete map[productId];
  await writeMap(KEY_RECIPES, map);
}

export async function removeInventoryCost(itemId: string) {
  if (!itemId) return;
  const map = await readMap(KEY_INVENTORY);
  if (!map[itemId]) return;
  delete map[itemId];
  await writeMap(KEY_INVENTORY, map);
}

/** Custo unitario de varios produtos de uma vez (usado nos relatorios). */
export async function productCostMap(products: any[]): Promise<Map<string, number>> {
  const data = await readCostData();
  const byId = new Map(products.map((p) => [p.id, p]));
  const map = new Map<string, number>();
  for (const product of products) map.set(product.id, productUnitCost(product, data, byId));
  return map;
}

type StockProduct = { id: string; inventoryItemId?: string | null };

/** Ingredientes que saem do estoque quando o produto é vendido.
 *  Ficha primeiro; combo abre cada item e usa a ficha dele; sem ficha, usa o
 *  item de estoque vinculado (bebida). */
export function stockMovesForProduct(
  productId: string,
  soldQty: number,
  data: CostData,
  products: Map<string, StockProduct>,
  seen: Set<string> = new Set(),
): { itemId: string; qty: number }[] {
  const q = Number(soldQty);
  if (!(q > 0) || !productId || seen.has(productId)) return [];
  const path = new Set(seen);
  path.add(productId);

  const lines = data.recipes[productId]?.items || [];
  if (lines.length > 0) {
    return lines.map((line) => ({ itemId: line.itemId, qty: Math.round(line.qty * q * 1000) / 1000 }));
  }

  const combo = data.combos[productId] || [];
  if (combo.length > 0) {
    const moves: { itemId: string; qty: number }[] = [];
    for (const line of combo) {
      moves.push(...stockMovesForProduct(line.productId, q * line.qty, data, products, path));
    }
    if (moves.length > 0) return moves;
  }

  const linked = products.get(productId)?.inventoryItemId;
  if (linked) return [{ itemId: linked, qty: Math.round(q * 1000) / 1000 }];
  return [];
}

/** Soma, por insumo, o que sai do estoque para as linhas de um pedido. */
export async function stockTotalsForSale(
  lines: { productId?: string; qty?: number }[],
): Promise<Map<string, number>> {
  const wanted = (lines || []).filter((line) => line?.productId && Number(line.qty) > 0);
  const totals = new Map<string, number>();
  if (!wanted.length) return totals;
  const [all, data] = await Promise.all([
    prisma.product.findMany({ select: { id: true, inventoryItemId: true } }),
    readCostData(),
  ]);
  const byId = new Map(all.map((p) => [p.id, p] as [string, StockProduct]));
  for (const line of wanted) {
    for (const move of stockMovesForProduct(String(line.productId), Number(line.qty), data, byId)) {
      totals.set(move.itemId, (totals.get(move.itemId) || 0) + move.qty);
    }
  }
  return totals;
}

/** Tira ou devolve estoque de um pedido. Nunca derruba a venda se um insumo sumiu. */
export async function adjustStockForSale(
  lines: { productId?: string; qty?: number }[],
  direction: 'out' | 'in',
) {
  const totals = await stockTotalsForSale(lines);
  for (const [itemId, raw] of totals) {
    const amount = Math.round(raw * 1000) / 1000;
    if (!(amount > 0)) continue;
    try {
      await prisma.inventoryItem.update({
        where: { id: itemId },
        data: { qty: direction === 'out' ? { decrement: amount } : { increment: amount } },
      });
    } catch {
      // insumo apagado nao pode impedir o pedido
    }
  }
}
