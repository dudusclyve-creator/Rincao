import { NextRequest, NextResponse } from 'next/server';

// Consulta de CEP (ViaCEP) feita pelo servidor: evita bloqueio/CORS no celular
// e deixa o cardápio preencher rua/bairro/cidade com um toque.
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const cep = String(req.nextUrl.searchParams.get('cep') || '').replace(/\D/g, '');
  if (cep.length !== 8) {
    return NextResponse.json({ error: 'CEP inválido' }, { status: 400 });
  }
  try {
    const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, {
      headers: { Accept: 'application/json' },
      // CEP não muda: pode guardar por um dia
      next: { revalidate: 86400 },
    });
    if (!r.ok) return NextResponse.json({ error: 'CEP não encontrado' }, { status: 404 });
    const d: any = await r.json().catch(() => null);
    if (!d || d.erro) return NextResponse.json({ error: 'CEP não encontrado' }, { status: 404 });
    return NextResponse.json({
      cep: d.cep || cep,
      street: String(d.logradouro || ''),
      district: String(d.bairro || ''),
      city: String(d.localidade || ''),
      state: String(d.uf || ''),
    });
  } catch {
    return NextResponse.json({ error: 'Não consegui consultar o CEP agora' }, { status: 502 });
  }
}
