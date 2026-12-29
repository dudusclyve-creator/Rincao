// Validacao na hora dos formularios (cliente).
// Cada funcao devolve '' quando o valor passa, ou a mensagem para mostrar
// embaixo do campo. O servidor continua tolerante (lei de Postel em entrada.ts)
// e normaliza o que chega; aqui o cliente avisa antes de enviar.

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** Nome: obrigatorio, ao menos 2 caracteres. */
export function validarNome(v: string): string {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Informe seu nome';
  if (s.length < 2) return 'Nome muito curto';
  return '';
}

/** Nick de acesso ao painel (login por nick, nao e-mail). */
export function validarNick(v: string): string {
  const s = String(v || '').trim();
  if (!s) return 'Informe seu nick';
  if (s.length < 2) return 'Nick muito curto';
  return '';
}

/** Endereco: rua/bairro/cidade e numero (aceita "s/n"). CEP e opcional, mas
 * quando preenchido precisa ter os 8 digitos. */
export function validarRua(v: string): string {
  return String(v || '').trim().length >= 2 ? '' : 'Informe a rua';
}
export function validarNumero(v: string): string {
  const s = String(v || '').trim();
  if (!s) return 'Informe o número (ou s/n)';
  if (/^(s\s*\/?\s*n|sn|s\.n\.?)$/i.test(s)) return '';
  if (!/\d/.test(s)) return 'Número inválido — use o número ou s/n';
  return '';
}
export function validarCep(v: string): string {
  const s = String(v || '').trim();
  if (!s) return '';
  return digitos(s).length === 8 ? '' : 'CEP incompleto — informe os 8 dígitos';
}
export function validarBairro(v: string): string {
  return String(v || '').trim() ? '' : 'Escolha o bairro';
}
export function validarCidade(v: string): string {
  return String(v || '').trim() ? '' : 'Escolha a cidade';
}

/**
 * Telefone: Brasil com DDD (10 ou 11 digitos), Brasil com +55 (12 ou 13),
 * Uruguai com +598 (8 digitos) ou Uruguai local 09xx xxx xxx (9 digitos).
 */
export function validarTelefone(v: string): string {
  const bruto = String(v || '').trim();
  const d = digitos(bruto);
  if (!d) return 'Informe seu telefone';
  const comDdi = /^\s*\+/.test(bruto);
  if (d.startsWith('598')) {
    const faltam = 8 - (d.length - 3);
    return faltam > 0 ? `Telefone do Uruguai incompleto — faltam ${faltam} dígito${faltam > 1 ? 's' : ''}` : '';
  }
  if ((comDdi && d.startsWith('55')) || (!comDdi && d.startsWith('55') && d.length > 11)) {
    const n = d.length - 2;
    if (n >= 10 && n <= 11) return '';
    return n < 10 ? `Telefone do Brasil incompleto — faltam ${10 - n} dígito${10 - n > 1 ? 's' : ''}` : 'Telefone com dígitos a mais';
  }
  if (d.startsWith('09') && d.length <= 10) {
    const faltam = 9 - d.length;
    return faltam > 0 ? `Telefone incompleto — faltam ${faltam} dígito${faltam > 1 ? 's' : ''}` : '';
  }
  if (comDdi) return d.length >= 8 ? '' : 'Telefone incompleto';
  if (d.length === 10 || d.length === 11) return '';
  if (d.length < 10) return `Telefone incompleto — informe DDD + número (faltam ${10 - d.length} dígito${10 - d.length > 1 ? 's' : ''})`;
  return 'Telefone com dígitos a mais';
}

/** CPF: opcional; quando preenchido precisa ter 11 digitos e ser valido. */
export function validarCpf(v: string): string {
  const d = digitos(v);
  if (!d) return '';
  if (d.length !== 11) return `CPF incompleto — ${d.length} de 11 dígitos`;
  if (/^(\d)\1{10}$/.test(d)) return 'CPF inválido';
  const calc = (len: number) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += Number(d[i]) * (len + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  if (calc(9) !== Number(d[9]) || calc(10) !== Number(d[10])) return 'CPF inválido — confira os números';
  return '';
}

/** E-mail: obrigatorio e com formato basico valido. */
export function validarEmail(v: string): string {
  const s = String(v || '').trim();
  if (!s) return 'Informe seu e-mail';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return 'E-mail incompleto — use o formato nome@dominio.com';
  return '';
}

/** Senha: obrigatoria (o tamanho e conferido pelo servidor no cadastro). */
export function validarSenha(v: string): string {
  return String(v || '').length > 0 ? '' : 'Informe sua senha';
}
