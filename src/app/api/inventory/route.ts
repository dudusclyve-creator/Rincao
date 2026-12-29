import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';

export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/db';
import { readCostData, saveInventoryCost, removeInventoryCost } from '@/lib/costs';

export async function GET() {
  const items = await prisma.inventoryItem.findMany({ include: { movements: { orderBy: { createdAt: 'desc' }, take: 10 } } });
  // custo medio por unidade vem do Setting (mesma fonte do CMV)
  const data = await readCostData();
  return NextResponse.json(items.map((i) => ({ ...i, cost: data.inventoryCosts[i.id] || 0 })));
}
export async function POST(req: Request) {
  const b = await lerCorpo(req);
  if (b.action === 'create') {
    const item = await prisma.inventoryItem.create({ data: { name: b.name, unit: b.unit || 'un', qty: Number(b.qty || 0), minQty: Number(b.minQty || 0) } });
    if (b.cost !== undefined) await saveInventoryCost(item.id, Number(b.cost));
    return NextResponse.json({ ...item, cost: Number(b.cost || 0) });
  }
  if (b.action === 'update') {
    const item = await prisma.inventoryItem.update({ where: { id: b.id }, data: { name: b.name, unit: b.unit, qty: Number(b.qty), minQty: Number(b.minQty) } });
    if (b.cost !== undefined) await saveInventoryCost(item.id, Number(b.cost));
    return NextResponse.json(item);
  }
  if (b.action === 'cost') {
    if (!b.itemId) return NextResponse.json({ error: 'item?' }, { status: 400 });
    await saveInventoryCost(String(b.itemId), Number(b.cost));
    return NextResponse.json({ ok: true, cost: Number(b.cost) || 0 });
  }
  if (b.action === 'move') {
    const item = await prisma.inventoryItem.findUnique({ where: { id: b.itemId } });
    if (!item) return NextResponse.json({ error: 'item?' }, { status: 404 });
    let qty = Number(b.qty);
    let newQty = b.kind === 'entrada' ? item.qty + qty : b.kind === 'saida' ? item.qty - qty : qty;
    await prisma.inventoryItem.update({ where: { id: b.itemId }, data: { qty: newQty } });
    return NextResponse.json(await prisma.inventoryMovement.create({ data: { itemId: b.itemId, kind: b.kind, qty, reason: b.reason || '' } }));
  }
  return NextResponse.json({ error: 'x' }, { status: 400 });
}
export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id?' }, { status: 400 });
  await prisma.inventoryMovement.deleteMany({ where: { itemId: id } });
  await prisma.inventoryItem.delete({ where: { id } });
  await removeInventoryCost(id).catch(() => null);
  return NextResponse.json({ ok: true });
}
