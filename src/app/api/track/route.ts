import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { checkTrackToken } from '@/lib/track';
import { notaVisivel } from '@/lib/utils';

export const dynamic = 'force-dynamic';

// Pagina publica de acompanhamento: nao expoe telefone, CPF nem dados internos.
// O acesso e liberado pelo token do link (HMAC do id do pedido).
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '');
    const token = searchParams.get('t');

    if (!id || !checkTrackToken(id, token)) {
      return NextResponse.json({ error: 'Link invalido ou expirado.' }, { status: 403 });
    }

    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        items: true,
        driver: { select: { name: true } },
      },
    });
    if (!order) return NextResponse.json({ error: 'Pedido nao encontrado.' }, { status: 404 });

    const restaurant = await prisma.restaurant.findUnique({ where: { id: 'single' } }).catch(() => null);

    const prep = Math.max(1, Number(restaurant?.prepTimeMin || 30));
    const deliveryBuffer = order.type === 'entrega' ? 15 : 0;
    const created = new Date(order.createdAt).getTime();
    const etaAt = new Date(created + (prep + deliveryBuffer) * 60_000);
    const ended = order.status === 'concluido' || order.status === 'cancelado';
    const etaMinutes = ended ? null : Math.max(0, Math.round((etaAt.getTime() - Date.now()) / 60_000));

    return NextResponse.json(
      {
        order: {
          id: order.id,
          number: order.number,
          status: order.status,
          type: order.type,
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
          customerName: order.customerName,
          addressText: order.addressText,
          payment: order.payment,
          changeFor: order.changeFor,
          total: order.total,
          deliveryFee: order.deliveryFee,
          driverName: order.driver?.name || '',
          note: notaVisivel(order.note),
          items: order.items.map((it) => ({
            name: it.name,
            qty: it.qty,
            unitPrice: it.unitPrice,
            addonsJson: it.addonsJson,
            note: it.note,
          })),
        },
        restaurant: {
          name: restaurant?.name || 'Rincao Lanches',
          logoUrl: restaurant?.logoUrl || '',
          whatsapp: restaurant?.whatsapp || '',
          phone: restaurant?.phone || '',
          address: restaurant?.address || '',
          prepTimeMin: prep,
        },
        etaAt: ended ? null : etaAt.toISOString(),
        etaMinutes,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Nao foi possivel carregar o pedido.' }, { status: 500 });
  }
}
