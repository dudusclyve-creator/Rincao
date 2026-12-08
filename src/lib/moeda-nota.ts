// Moeda escolhida pelo cliente gravada no pedido sem migração de banco.
// Vai como marcador no campo `note` (mesmo esquema do GPS) e é retirada do
// texto que aparece na comanda e nos avisos.
// Formato: "MOEDA:UYU=<total em pesos>@<câmbio usado>"
// Ex.: "sem cebola | MOEDA:UYU=400.00@10"

export type PedidoMoeda = { moeda: 'UYU'; totalUyu: number; rate: number };

const RE = /MOEDA:UYU=(\d+(?:\.\d+)?)@(\d+(?:\.\d+)?)/i;

/** Acrescenta (ou atualiza) o marcador de moeda no fim da observação. */
export function notaComMoeda(nota: string, totalUyu: number, rate: number): string {
  const limpa = notaSemMoeda(nota);
  const valor = Math.round(Math.max(0, Number(totalUyu) || 0) * 100) / 100;
  const cambio = Math.round((Number(rate) || 0) * 100) / 100;
  if (!(valor > 0) || !(cambio > 0)) return limpa;
  return [limpa, `MOEDA:UYU=${valor.toFixed(2)}@${cambio}`].filter(Boolean).join(' | ');
}

/** Lê a moeda e o total em pesos gravados no pedido (null = pedido em reais). */
export function moedaDaNota(nota?: string | null): PedidoMoeda | null {
  const m = String(nota || '').match(RE);
  if (!m) return null;
  const totalUyu = Number(m[1]);
  const rate = Number(m[2]);
  if (!(totalUyu > 0) || !(rate > 0)) return null;
  return { moeda: 'UYU', totalUyu, rate };
}

/** Tira o marcador de moeda da observação que aparece para o cliente/cozinha. */
export function notaSemMoeda(nota?: string | null): string {
  return String(nota || '')
    .replace(RE, ' ')
    .replace(/\s*\|\s*\|/g, ' | ')
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Valor em pesos anotado num texto livre (ex.: motivo "Compra de gelo (500 $U)"). */
export function pesosDoTexto(texto?: string | null): number {
  const m = String(texto || '').match(/(\d+(?:[.,]\d+)?)\s*\$U/i);
  if (!m) return 0;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Texto do valor em pesos: "$U 1.234,50". */
export function formatarPesoUruguaio(valor: number): string {
  return `$U ${(Number(valor) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
