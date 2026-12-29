import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';
import { prisma } from '@/lib/db';
import bcrypt from 'bcryptjs';
import { signSession } from '@/lib/auth';
import { slugNick } from '@/lib/nick';

export const dynamic = 'force-dynamic';

// Entra com o nick (sem e-mail). Ainda aceita o e-mail completo para quem já
// tinha o hábito, mas a tela pede só o nick.
async function findUserByNick(ident: string) {
  const termo = String(ident || '').trim();
  if (!termo) return null;

  // 1) veio o e-mail completo
  if (termo.includes('@')) {
    return prisma.user.findFirst({ where: { email: { equals: termo, mode: 'insensitive' } } });
  }

  const slug = slugNick(termo);
  if (!slug) return null;

  return (
    // 2) contas antigas: nick@rincao.com
    (await prisma.user.findFirst({ where: { email: { equals: `${slug}@rincao.com`, mode: 'insensitive' } } })) ||
    // 3) contas novas: nick@rincao.local
    (await prisma.user.findFirst({ where: { email: { equals: `${slug}@rincao.local`, mode: 'insensitive' } } })) ||
    // 4) cadastro cujo nome é o próprio nick (ex.: Ender)
    (await prisma.user.findFirst({ where: { name: { equals: termo, mode: 'insensitive' } }, orderBy: { active: 'desc' } })) ||
    // 5) qualquer domínio antigo (ex.: cozinha@test.com)
    (await prisma.user.findFirst({ where: { email: { startsWith: `${slug}@`, mode: 'insensitive' } }, orderBy: { active: 'desc' } }))
  );
}

export async function POST(req: Request) {
  const body = await lerCorpo(req).catch(() => ({}));
  const ident = String(body.nick ?? body.username ?? body.email ?? '').trim();
  const password = String(body.password ?? '');
  const user = await findUserByNick(ident);
  if (!user || !user.active) return NextResponse.json({ error: 'Nick ou senha inválidos' }, { status: 401 });
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return NextResponse.json({ error: 'Nick ou senha inválidos' }, { status: 401 });
  const token = await signSession({ id: user.id, name: user.name, email: user.email, role: user.role });
  const res = NextResponse.json({ ok: true, name: user.name, role: user.role });
  res.cookies.set('session', token, { httpOnly: true, path: '/', maxAge: 60 * 60 * 12 });
  return res;
}
