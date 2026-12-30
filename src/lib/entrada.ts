// Lei de Postel nos formularios: aceita variacoes na entrada (espacos,
// maiusculas, virgula/ponto, "R$", "sim"/"true"/"1", JSON em camadas, corpo
// vazio, form-urlencoded) e grava em formato canonico (conservador na saida).
//
// Todas as rotas leem o corpo com lerCorpo(req) em vez de req.json(). Assim a
// tolerancia vale para qualquer formulario (cardapio, admin, entregador) sem
// precisar repetir regras em cada tela.

const SENHA = /^(password|senha|currentPassword|newPassword)$/i;
const EMAIL = /^e-?mail$/i;
const CPF = /cpf$/i;
// "action" fica de fora: varias rotas usam acoes com maiusculas no meio
// (addItem, removeItem, addItems, clearDone...) e nao podem ser minusculadas.
const ENUM = /^(status|role|type|tier|kind|method|payment|dir|channel|period)$/i;
const MOEDA = /^(currency|moeda)$/i;
const BOOLEANAS = /^(available|featured|bestSeller|newArrival|active|required|isOpenManual|manual|hiddenFromMenu|enabled|open|exact|printerAuto|autoAccept|emitRequested|emitNota|test|demoMode)$/i;
const NUMEROS = /^(price|promoPrice|fee|value|amount|qty|quantity|initial|informed|informedBrl|informedUyu|initialBrl|expected|deliveryFee|minOrder|discount|cardFee|subtotal|total|changeFor|cardFeeCredit|cardFeeDebit|cost|minSel|maxSel|order|sortOrder|prepTimeMin|uyuTotal|uyuPorReal|rate|lat|lng|weight|stock|minStock|count|paid|unitPrice|score|portions|grams)$/i;
// Campos que podem ter varias linhas ou JSON: mantem o conteudo, so limpam as pontas.
const PRESERVAR = /^(note|notes|obs|observacao|observação|observation|description|descricao|descrição|message|msg|reason|justification|justificativa|text|texto|body|content|html|template|markdown|layout|.*json|relatedIds|permissions|payments|zones|printers)$/i;
// Nomes e enderecos: colapsa espacos internos.
const COLAPSAR = /^(name|nome|customerName|street|number|complement|district|city|bairro|rua|numero|tableNumber|title|label|pixKey)$/i;

const textoBase = (v: string) => v.replace(/\s+/g, ' ').trim();

/** Aceita number, "12.50", "12,50", "1.234,56", "R$ 12,90". Retorna undefined se nao for numero. */
export function numero(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string') return undefined;
  let s = v.trim().replace(/r\$/gi, '').replace(/\$/g, '').replace(/\s+/g, '');
  if (!s) return undefined;
  if (s.includes(',') && s.includes('.')) {
    // o separador decimal e o ultimo que aparece
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    // "1.234" / "1.234.567" no formato brasileiro: ponto e milhar
    s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** Aceita true/false, 1/0, "true"/"false", "sim"/"nao", "on"/"off", "s"/"n". */
export function booleano(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : undefined;
  if (typeof v !== 'string') return undefined;
  const s = v.trim().toLowerCase();
  if (['true', '1', 'sim', 's', 'on', 'yes', 'y'].includes(s)) return true;
  if (['false', '0', 'nao', 'não', 'n', 'off', 'no'].includes(s)) return false;
  return undefined;
}

function normalizarValor(valor: unknown, chave = ''): unknown {
  if (Array.isArray(valor)) return valor.map((v) => normalizarValor(v, ''));
  if (valor && typeof valor === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) out[k] = normalizarValor(v, k);
    return out;
  }
  if (typeof valor === 'number') {
    if (NUMEROS.test(chave) && !Number.isFinite(valor)) return valor;
    return valor;
  }
  if (typeof valor === 'boolean') return valor;
  if (typeof valor !== 'string') return valor;

  if (SENHA.test(chave)) return valor; // senha nao se mexe: espaco pode ser proposital

  if (BOOLEANAS.test(chave)) {
    const b = booleano(valor);
    if (b !== undefined) return b;
  }
  if (NUMEROS.test(chave)) {
    const n = numero(valor);
    if (n !== undefined) return n;
  }
  if (EMAIL.test(chave)) return valor.trim().toLowerCase();
  if (CPF.test(chave)) return valor.replace(/\D/g, '');
  if (MOEDA.test(chave)) {
    const s = valor.trim().toUpperCase();
    return s || valor.trim();
  }
  if (ENUM.test(chave)) return valor.trim().toLowerCase();
  if (PRESERVAR.test(chave)) {
    return valor
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((l) => l.replace(/[ \t]+$/g, ''))
      .join('\n')
      .trim();
  }
  if (COLAPSAR.test(chave)) return textoBase(valor);
  return textoBase(valor);
}

/** Normaliza qualquer estrutura vinda de um formulario (objeto, array ou folha). */
export function normalizar<T = any>(dados: T): T {
  return normalizarValor(dados) as T;
}

/**
 * Le o corpo da requisicao de forma tolerante:
 * - JSON normal, JSON vazio, JSON em camadas (string dentro de string) e BOM;
 * - form-urlencoded (formulario HTML comum) e multipart (campos de texto);
 * - aplica normalizar() nos valores.
 * JSON invalido continua rejeitando, como req.json(), para as rotas que
 * tratam o erro (ex.: responder 400).
 */
export async function lerCorpo<T = any>(req: Request): Promise<T> {
  const ct = String(req.headers.get('content-type') || '').toLowerCase();
  let dados: any;

  if (ct.includes('multipart/form-data')) {
    const fd = await req.formData();
    const obj: Record<string, any> = {};
    fd.forEach((v, k) => { if (typeof v === 'string') obj[k] = v; });
    dados = obj;
  } else {
    const bruto = await req.text();
    const limpo = bruto.replace(/^\uFEFF/, '').trim();
    if (!limpo) return {} as T;
    if (ct.includes('application/x-www-form-urlencoded')) {
      dados = Object.fromEntries(new URLSearchParams(limpo));
    } else {
      let v: any = limpo;
      for (let i = 0; i < 3 && typeof v === 'string'; i++) {
        try { v = JSON.parse(v); } catch { throw new SyntaxError('JSON invalido'); }
      }
      dados = v;
    }
  }
  return normalizar(dados) as T;
}
