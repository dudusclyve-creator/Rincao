// Login por nick, sem migração de banco: o nick é a parte antes do @ do
// cadastro. Contas antigas (admin@rincao.com) e novas (ender@rincao.local)
// entram do mesmo jeito, digitando só o nick.
export function slugNick(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '')
    .slice(0, 32);
}

export function nickOf(user: { name?: string | null; email?: string | null }): string {
  const local = String(user.email || '').split('@')[0];
  if (local) return local.toLowerCase();
  return slugNick(user.name || '');
}

export function emailForNick(nick: string): string {
  const slug = slugNick(nick);
  return slug ? `${slug}@rincao.local` : '';
}
