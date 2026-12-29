import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';

export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/db';
import { readCostData, productUnitCost, productSalePrice, saveProductRecipe, saveProductCombo } from '@/lib/costs';

// mesma comparação usada no painel: sem acento, sem maiúscula
const semAcento = (s: any) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export async function GET() {
  const products = await prisma.product.findMany({ include: { category: true, groups: { include: { group: { include: { addons: true } } } } }, orderBy: { order: 'asc' } });
  // custo/ficha/CMV saem calculados junto do produto: a tela de CMV e os
  // relatorios nao precisam buscar tudo de novo.
  const data = await readCostData();
  const byId = new Map(products.map((p) => [p.id, p]));
  const decorated = products.map((p) => {
    const cost = productUnitCost(p, data, byId);
    const price = productSalePrice(p);
    return {
      ...p,
      cost,
      recipe: data.recipes[p.id] || { cost: 0, items: [] },
      combo: { items: data.combos[p.id] || [] },
      cmvPct: price > 0 ? Math.round((cost / price) * 10000) / 100 : 0,
    };
  });
  return NextResponse.json(decorated);
}
export async function POST(req: Request) {
  const b = await lerCorpo(req);
  const p = await prisma.product.create({ data: {
    name: b.name, description: b.description || '', price: Number(b.price), promoPrice: b.promoPrice ? Number(b.promoPrice) : null,
    photoUrl: b.photoUrl || '', categoryId: b.categoryId, available: b.available ?? true,
    hiddenFromMenu: !!b.hiddenFromMenu,
    featured: !!b.featured, bestSeller: !!b.bestSeller, newArrival: !!b.newArrival, order: Number(b.order || 0), relatedIds: JSON.stringify(b.relatedIds || []),
  }});
  if (b.groupIds?.length) for (const g of b.groupIds) { try { await prisma.productAddonGroup.create({ data: { productId: p.id, groupId: g } }); } catch {} }
  return NextResponse.json(p);
}
export async function PATCH(req: Request) {
  const b = await lerCorpo(req);
  // Nova ordem (drag & drop) dentro da categoria: grava a posicao de todos.
  if (b.action === 'reorder' && Array.isArray(b.ids)) {
    await prisma.$transaction(
      b.ids.map((id: string, i: number) => prisma.product.update({ where: { id }, data: { order: i } }))
    );
    return NextResponse.json({ ok: true });
  }
  // guarda o nome atual para acompanhar nos pedidos se o produto for renomeado
  const antes = await prisma.product.findUnique({ where: { id: b.id }, select: { name: true } }).catch(() => null);
  const p = await prisma.product.update({ where: { id: b.id }, data: {
    name: b.name, description: b.description, price: b.price !== undefined ? Number(b.price) : undefined,
    promoPrice: b.promoPrice === null ? null : b.promoPrice !== undefined ? Number(b.promoPrice) : undefined,
    photoUrl: b.photoUrl, categoryId: b.categoryId, available: b.available, featured: b.featured,
    // "oculto no cardápio": some só no PDV para pedidos manuais. Aceita atualizar
    // sozinho (PATCH com { id, hiddenFromMenu }), sem exigir o resto do cadastro.
    hiddenFromMenu: typeof b.hiddenFromMenu === 'boolean' ? b.hiddenFromMenu : undefined,
    bestSeller: b.bestSeller, newArrival: b.newArrival, order: b.order !== undefined ? Number(b.order) : undefined,
    relatedIds: b.relatedIds ? JSON.stringify(b.relatedIds) : undefined,
    // vinculo de item pronto (bebida) usado pelo custo/estoque
    inventoryItemId: typeof b.inventoryItemId === 'string' ? b.inventoryItemId : undefined,
  }});
  // ficha tecnica e combo ficam em Setting (JSON), sem coluna nova no banco
  if (b.recipe) await saveProductRecipe(String(b.id), b.recipe);
  if (b.combo) await saveProductCombo(String(b.id), b.combo.items || []);
  // produto renomeado? o nome acompanha os pedidos que já usam esse produto
  const novoNome = String(b.name ?? '').trim();
  if (antes?.name && novoNome && novoNome !== antes.name) {
    try {
      const itens = await prisma.orderItem.findMany({ where: { productId: b.id }, select: { id: true, name: true } });
      const alvo = semAcento(antes.name);
      const trocar = itens.filter((i) => semAcento(i.name) === alvo).map((i) => i.id);
      if (trocar.length) {
        await prisma.orderItem.updateMany({ where: { id: { in: trocar } }, data: { name: novoNome } });
      }
    } catch {}
  }
  if (b.groupIds) {
    await prisma.productAddonGroup.deleteMany({ where: { productId: b.id } });
    for (const g of b.groupIds) { try { await prisma.productAddonGroup.create({ data: { productId: b.id, groupId: g } }); } catch {} }
  }
  return NextResponse.json(p);
}
export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id')!;
  const dup = searchParams.get('duplicate');
  if (dup) {
    const src = await prisma.product.findUnique({ where: { id }, include: { groups: true } });
    if (!src) return NextResponse.json({ error: 'N/A' }, { status: 404 });
    const np = await prisma.product.create({ data: { name: src.name + ' (cópia)', description: src.description, price: src.price, promoPrice: src.promoPrice, photoUrl: src.photoUrl, categoryId: src.categoryId, available: src.available, hiddenFromMenu: src.hiddenFromMenu, featured: false, bestSeller: false, relatedIds: src.relatedIds } });
    for (const g of src.groups) { try { await prisma.productAddonGroup.create({ data: { productId: np.id, groupId: g.groupId } }); } catch {} }
    return NextResponse.json(np);
  }
  await prisma.productAddonGroup.deleteMany({ where: { productId: id } });
  await prisma.product.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
