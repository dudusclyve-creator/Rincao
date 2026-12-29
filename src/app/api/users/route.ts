import { NextResponse } from 'next/server';
import { lerCorpo } from '@/lib/entrada';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { nickOf, slugNick, emailForNick } from '@/lib/nick';
import bcrypt from 'bcryptjs';

export const dynamic = 'force-dynamic';

const CAMPOS = { id: true, name: true, email: true, role: true, active: true, createdAt: true } as const;

// O nick (login) é a parte antes do @ do cadastro. A tela mostra/edita o nick;
// o e-mail de verdade nunca é usado para entrar.
const comNick = (u: any) => ({ ...u, nick: nickOf(u) });

async function nickEmUso(nick: string, exceptId?: string) {
  const alvo = slugNick(nick);
  if (!alvo) return false;
  const users = await prisma.user.findMany({ select: { id: true, name: true, email: true } });
  return users.some((u) => u.id !== exceptId && (nickOf(u) === alvo || slugNick(u.name || '') === alvo));
}

// Entregador da equipe tambem tem que existir na lista de entregadores usada no
// despacho do pedido (/api/drivers). Sem isso, cadastrar o motoboy em "Equipe"
// nao fazia ele aparecer na hora de despachar.
async function syncDriverFromUser(user: { name: string; role: string; active: boolean }, eraEntregador = false, nomeAntigo?: string) {
  try {
    const nome = String(user.name || '').trim();
    if (!nome) return;
    const acha = (n: string) => prisma.driver.findFirst({ where: { name: { equals: n.trim(), mode: 'insensitive' } } });
    const atual = await acha(nome);
    if (user.role === 'entregador' && user.active) {
      if (atual) return;
      const antigo = nomeAntigo && nomeAntigo.trim().toLowerCase() !== nome.toLowerCase() ? await acha(nomeAntigo) : null;
      if (antigo) await prisma.driver.update({ where: { id: antigo.id }, data: { name: nome } });
      else await prisma.driver.create({ data: { name: nome, phone: '' } });
      return;
    }
    // saiu da equipe de entregadores (ou foi desativado): para de aparecer no despacho
    if (atual && (eraEntregador || user.active === false)) {
      await prisma.driver.update({ where: { id: atual.id }, data: { status: 'offline' } });
    }
  } catch {}
}

export async function GET() {
  const users = await prisma.user.findMany({ select: CAMPOS });
  return NextResponse.json(users.map(comNick));
}

export async function POST(req: Request) {
  const b = await lerCorpo(req);

  // atualizar membro existente
  if (b.id) {
    const data: any = {};
    if (b.name !== undefined) {
      const nome = String(b.name).trim();
      if (!nome) return NextResponse.json({ error: 'Informe o nome' }, { status: 400 });
      data.name = nome;
    }
    if (b.nick !== undefined) {
      const nick = slugNick(b.nick);
      if (!nick) return NextResponse.json({ error: 'Informe o nick (sem espaços nem símbolos)' }, { status: 400 });
      if (await nickEmUso(nick, b.id)) return NextResponse.json({ error: 'Já existe outro membro com esse nick' }, { status: 400 });
      data.email = emailForNick(nick);
    } else if (b.email !== undefined) {
      const email = String(b.email).trim().toLowerCase();
      if (!email) return NextResponse.json({ error: 'Informe o nick' }, { status: 400 });
      data.email = email;
    }
    if (b.role !== undefined) data.role = String(b.role);
    if (b.active !== undefined) data.active = !!b.active;
    if (b.permissions !== undefined) data.permissions = JSON.stringify(b.permissions);
    // senha: sempre salvamos o hash (bcrypt). Em branco = mantem a atual.
    if (b.password) {
      const senha = String(b.password);
      if (senha.length < 4) return NextResponse.json({ error: 'A senha precisa ter pelo menos 4 caracteres' }, { status: 400 });
      data.passwordHash = await bcrypt.hash(senha, 10);
    }
    try {
      const antes = await prisma.user.findUnique({ where: { id: b.id }, select: { name: true, role: true, active: true } }).catch(() => null);
      const user = await prisma.user.update({ where: { id: b.id }, data, select: CAMPOS });
      await syncDriverFromUser(user, antes?.role === 'entregador', antes?.name);
      return NextResponse.json(comNick(user));
    } catch (e: any) {
      if (e?.code === 'P2002') return NextResponse.json({ error: 'Já existe outro membro com esse nick' }, { status: 400 });
      return NextResponse.json({ error: 'Não foi possível salvar o membro' }, { status: 400 });
    }
  }

  // criar novo membro
  const nome = String(b.name || '').trim();
  const nick = slugNick(b.nick ?? b.email ?? '');
  const senha = String(b.password || '');
  if (!nome || !nick || !senha) return NextResponse.json({ error: 'Preencha nome, nick e senha' }, { status: 400 });
  if (senha.length < 4) return NextResponse.json({ error: 'A senha precisa ter pelo menos 4 caracteres' }, { status: 400 });
  if (await nickEmUso(nick)) return NextResponse.json({ error: 'Já existe um membro com esse nick' }, { status: 400 });
  try {
    const user = await prisma.user.create({
      data: { name: nome, email: emailForNick(nick), passwordHash: await bcrypt.hash(senha, 10), role: b.role || 'caixa' },
      select: CAMPOS,
    });
    await syncDriverFromUser(user, false, undefined);
    return NextResponse.json(comNick(user));
  } catch (e: any) {
    if (e?.code === 'P2002') return NextResponse.json({ error: 'Já existe um membro com esse nick' }, { status: 400 });
    return NextResponse.json({ error: 'Não foi possível criar o membro' }, { status: 400 });
  }
}

// Excluir membro da equipe (definitivo). Quem estava como entregador sai tambem
// da lista de despacho, senao continuaria aparecendo para o motoboy.
export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Informe o membro' }, { status: 400 });

  const alvo = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, role: true, active: true } });
  if (!alvo) return NextResponse.json({ error: 'Membro nao encontrado' }, { status: 404 });

  const sessao = await getSession();
  if (sessao?.id === id) return NextResponse.json({ error: 'Voce nao pode excluir o seu proprio usuario' }, { status: 400 });
  if (alvo.role === 'admin') {
    const admins = await prisma.user.count({ where: { role: 'admin', active: true } });
    if (admins <= 1) return NextResponse.json({ error: 'A equipe precisa ter pelo menos um admin ativo' }, { status: 400 });
  }

  if (alvo.role === 'entregador') {
    try {
      const drv = await prisma.driver.findFirst({ where: { name: { equals: alvo.name.trim(), mode: 'insensitive' } } });
      if (drv) {
        // se ja tem pedidos ligados ao entregador, so tira da lista (nao apaga o historico)
        await prisma.driver.delete({ where: { id: drv.id } }).catch(async () => {
          await prisma.driver.update({ where: { id: drv.id }, data: { status: 'offline' } });
        });
      }
    } catch {}
  }

  await prisma.user.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
