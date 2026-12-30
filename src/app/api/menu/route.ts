import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getPixConfig } from '@/lib/pix';

export const dynamic = 'force-dynamic';

export async function GET() {
  const now = new Date();

  const [restaurant, categories, products, promos, soldRows] = await Promise.all([
    prisma.restaurant.findUnique({ where: { id: 'single' } }),
    prisma.category.findMany({ where: { active: true }, orderBy: { order: 'asc' } }),
    prisma.product.findMany({
      // adicional oculto no painel ("não tem hoje") não aparece no cardápio,
      // no PDV nem nas mesas
      include: {
        category: true,
        groups: {
          include: {
            group: { include: { addons: { where: { active: true }, orderBy: { order: 'asc' } } } },
          },
        },
      },
      orderBy: [{ order: 'asc' }],
    }),
    prisma.promotion.findMany({
      where: {
        active: true,
        startAt: { lte: now },
        OR: [{ endAt: null }, { endAt: { gte: now } }],
      },
    }),
    // quanto cada produto já vendeu (pedido cancelado não conta) — usado pra
    // ordenar a aba "Todas" do PDV pelos mais vendidos
    prisma.orderItem.groupBy({
      by: ['productId'],
      where: { order: { status: { not: 'cancelado' } } },
      _sum: { qty: true },
    }).catch(() => [] as any[]),
  ]);

  const soldByProduct: Record<string, number> = {};
  for (const row of soldRows as any[]) {
    if (row?.productId) soldByProduct[row.productId] = Number(row._sum?.qty || 0);
  }

  const promoProducts: Record<string, { kind: string; value: number; title: string }> = {};
  for (const p of promos) {
    if (p.productId && p.kind === 'produto') {
      promoProducts[p.productId] = { kind: 'produto', value: p.value, title: p.title };
    }
  }

  const enriched = products.map((p) => {
    const promo = promoProducts[p.id];
    let promoPrice = p.promoPrice;
    if (promo) {
      promoPrice = promo.kind === 'percent' ? p.price * (1 - promo.value / 100) : p.price - promo.value;
      promoPrice = Math.max(0, promoPrice);
    }
    // grupo sem nenhum adicional disponível não aparece (senão um grupo
    // obrigatório travaria o pedido sem nada para escolher)
    const groups = (p.groups || []).filter((pg: any) => (pg.group?.addons?.length || 0) > 0);
    return { ...p, groups, promoPrice, promoTitle: promo?.title, sold: soldByProduct[p.id] || 0 };
  });

  // so o booleano: o cardapio precisa saber se o PIX automatico esta ligado
  // para mostrar o aviso no checkout (o token nunca sai do servidor)
  const pixConfigured = !!(await getPixConfig());
  return NextResponse.json({ restaurant: { ...restaurant, pixConfigured }, categories, products: enriched, promos });
}
