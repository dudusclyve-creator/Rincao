// Chave canonica de telefone usada no cadastro de clientes (Customer.phone e unico).
// Brasil: 55 + DDD + numero (celular sempre com o 9; fixo com 8 digitos)
// Uruguai: 598 + 8 digitos
// Numeros curtos/invalidos voltam vazios e o chamador decide o fallback.
export function canonicalPhone(phone?: string | null): string {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  // Uruguai
  if (d.startsWith('598')) {
    const r = d.slice(3).replace(/^0+/, '');
    return r.length === 8 ? '598' + r : '';
  }
  if (d.startsWith('09') && d.length === 9) return '598' + d.slice(1);
  // Brasil com DDI (+55 ...)
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length === 11 && d[0] === '0') d = d.slice(1);
  // numero antigo sem o 9 do celular (DDD + 8 digitos comecando em 6-9)
  if (d.length === 10 && /[6-9]/.test(d[2])) d = d.slice(0, 2) + '9' + d.slice(2);
  if (d.length === 10 || d.length === 11) return '55' + d;
  return '';
}

// Chave pratica para gravar/procurar: canonica quando reconhecida; senao os digitos crus.
export function phoneKey(phone?: string | null): string {
  return canonicalPhone(phone) || String(phone ?? '').replace(/\D/g, '');
}
