export const BRL = (v: number) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

import { notaSemMoeda, moedaDaNota, formatarPesoUruguaio } from './moeda-nota';

// Ponto exato da entrega (mapa). Coordenadas ficam no pedido como "GPS lat,lng"
// dentro da observação, assim o motoboy abre o ponto sem depender de string.
export type Coords = { lat: number; lng: number };
export const formatCoords = (c: Coords) => `${Number(c.lat).toFixed(6)},${Number(c.lng).toFixed(6)}`;
// Extrai o "GPS lat,lng" gravado na observação do pedido (null quando não tem).
export function coordsFromNote(note?: string | null): Coords | null {
  const m = String(note || '').match(/GPS\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
// Tira o "GPS lat,lng" da observação: é marcador interno (o mapa já usa as
// coordenadas), não pode sair na comanda nem para o cliente.
export function notaSemGps(nota?: string | null): string {
  return String(nota || '')
    .replace(/(?:^|\s*\|\s*)GPS\s*-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?(?=\s*$|\s*\|)/gi, ' ')
    .replace(/\s*\|\s*\|/g, ' | ')
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
// Observação como pode aparecer para o cliente/cozinha/comanda: sem marcador
// de moeda e sem as coordenadas.
export const notaVisivel = (nota?: string | null) => notaSemGps(notaSemMoeda(nota));
// Link do Google Maps: usa o ponto exato quando existe, senão o endereço digitado.
export const mapsRouteLink = (destination?: string | null, coords?: Coords | null) => {
  const q = coords ? formatCoords(coords) : String(destination || '').trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
};

// Navegação até uma parada. O pino do mapa vem do OpenStreetMap, que muitas
// ruas não têm número: nesse caso a coordenada cai no meio da rua e o Google
// mostra outro número. Por isso o endereço escrito tem prioridade, e a
// coordenada só vai quando ela veio de um pino do cliente (exact = true).
export const mapsDirectionsLink = (destination?: string | null, coords?: Coords | null, exact = false) => {
  const txt = String(destination || '').trim();
  const q = exact && coords ? formatCoords(coords) : txt || (coords ? formatCoords(coords) : '');
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}` : '';
};

export type MapStop = { coords?: Coords | null; text?: string; exact?: boolean };

// Uma parada para o Google: endereço escrito quando o ponto é aproximado; a
// coordenada só quando é um pino real.
const stopQuery = (p: MapStop) => {
  if (p.exact && p.coords) return formatCoords(p.coords);
  const txt = String(p.text || '').trim();
  return txt || (p.coords ? formatCoords(p.coords) : '');
};

// Rota com várias paradas no Google Maps. Aceita a origem (loja) e até 9
// pontos intermediários; o último ponto vira o destino.
export const mapsStopsLink = (points: (Coords | MapStop)[], origin?: Coords | null) => {
  const q = points.map((p) => (p && 'lat' in p ? formatCoords(p) : stopQuery(p as MapStop))).filter(Boolean);
  if (!q.length) return '';
  const params = new URLSearchParams({ api: '1', travelmode: 'driving', destination: q[q.length - 1] });
  if (origin) params.set('origin', formatCoords(origin));
  const way = q.slice(0, -1).slice(0, 9);
  if (way.length) params.set('waypoints', way.join('|'));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
};

// Busca sem frescura: ignora acento e maiúscula/minúscula.
// "xin" acha "Xis", "calabresa" acha "Calabrêsa", "pao" acha "Pão".
export const norm = (s: any) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Cardápio: primeira letra de cada palavra em maiúscula, com os conectivos
// (de, da, do, e, com, para...) em minúscula — "xis bagual" -> "Xis Bagual",
// "calabresa com requeijão" -> "Calabresa com Requeijão".
// Palavra com número (2L, 600ml, 0%) fica como está para não virar "2l".
const LOW_WORDS = new Set([
  'a', 'à', 'ao', 'aos', 'as', 'às', 'com', 'da', 'das', 'de', 'do', 'dos',
  'e', 'em', 'entre', 'na', 'nas', 'no', 'nos', 'o', 'os', 'ou', 'para', 'por', 'sem',
  'sob', 'sobre', 'um', 'uma', 'até', 'ate', 'após', 'apos',
  // nomes de bairro em espanhol (Rivera): "Paso de la Hormiga", "Cerro del Marco"
  'del', 'el', 'la', 'las', 'los', 'y',
]);

export function titleCase(input: any): string {
  const s = String(input ?? '');
  if (!s) return s;
  const parts = s.split(/(\s+)/);
  let firstWord = true;
  // proxima palavra (pula os espacos) — usada para nao estragar a marca "Del Valle"
  const nextWordCore = (i: number): string => {
    for (let j = i; j < parts.length; j++) {
      if (!parts[j].trim()) continue;
      return parts[j].toLowerCase().replace(/^[^a-zà-ÿ]+|[^a-zà-ÿ]+$/g, '');
    }
    return '';
  };
  return parts
    .map((token, idx) => {
      if (!token.trim()) return token;
      const wasFirst = firstWord;
      firstWord = false;
      if (/\d/.test(token)) return token;
      const plain = token.replace(/^[^A-Za-zÀ-ÿ]+|[^A-Za-zÀ-ÿ]+$/g, '');
      // "c/" (com) e "s/" (sem) ficam minúsculos
      if (/^[cs]\/$/i.test(token)) return token.toLowerCase();
      // tamanhos (G, GG, XG, P, M, XL) não viram "Gg"
      if (/^(G|GG|XG|P|M|XL|XXL)$/.test(plain)) return token;
      const after = nextWordCore(idx + 1);
      let firstPiece = wasFirst;
      return token
        .split(/([-/])/)
        .map((piece) => {
          if (piece === '-' || piece === '/') return piece;
          const cap = piece
            .toLowerCase()
            .replace(/(^|[.,:;'"+()])([a-zà-ÿ])/g, (_m, pre: string, ch: string) => pre + ch.toUpperCase());
          const core = piece.toLowerCase().replace(/^[^a-zà-ÿ]+|[^a-zà-ÿ]+$/g, '');
          // marca "Del Valle" mantem o "Del" maiusculo
          const low = !firstPiece && LOW_WORDS.has(core) && !(core === 'del' && after === 'valle');
          firstPiece = false;
          return low ? piece.toLowerCase() : cap;
        })
        .join('');
    })
    .join('');
}

// Percentual da taxa do cartão que foi realmente cobrado no pedido.
// Usado no cupom: se o operador editou a taxa na mão, o cupom mostra o
// percentual certo em vez do padrão das configurações.
export const cardFeePctFromOrder = (o: any): number => {
  const fee = Number(o?.cardFee || 0);
  if (!(fee > 0)) return 0;
  const base = Number(o?.total || 0) - fee;
  if (!(base > 0)) return 0;
  return Math.round((fee / base) * 100 * 100) / 100;
};

export const ORDER_STATUS: Record<string, string> = {
  novo: 'NOVOS',
  confirmado: 'CONFIRMADOS',
  preparo: 'EM PREPARAÇÃO',
  pronto: 'PRONTO',
  entrega: 'SAIU PARA ENTREGA',
  concluido: 'CONCLUÍDO',
  cancelado: 'CANCELADO',
};

export const STATUS_ORDER = ['novo','confirmado','preparo','pronto','entrega','concluido','cancelado'];

export function isOpenNow(hoursJson: string, manual?: boolean | null, ref = new Date()): boolean {
  if (manual === true) return true;
  if (manual === false) return false;
  try {
    const h = JSON.parse(hoursJson || '{}');
    if (!Object.keys(h).length) return true; // sem config = aberto
    const keys = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    const t = (s: string) => { const [hh, mm] = s.split(':').map(Number); return hh * 60 + mm; };
    const inRanges = (ranges: string[], cur: number) =>
      (ranges || []).some((r) => {
        const [a, b] = r.split('-');
        const s = t(a), e = t(b);
        if (e <= s) return cur >= s || cur <= e; // atravessa a meia-noite
        return cur >= s && cur <= e;
      });
    const cur = ref.getHours() * 60 + ref.getMinutes();
    const today = keys[ref.getDay()];
    if (inRanges(h[today] || [], cur)) return true;
    // madrugada: vale o turno da véspera que atravessa a meia-noite
    if (cur < 6 * 60) {
      const prev = keys[(ref.getDay() + 6) % 7];
      if ((h[prev] || []).some((r: string) => {
        const [a, b] = r.split('-');
        return t(b) <= t(a) && cur <= t(b);
      })) return true;
    }
    return false;
  } catch { return true; }
}

export type CartAddon = { name: string; price: number; qty?: number };
export type CartItem = {
  key: string;
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
  note: string;
  addons: CartAddon[];
};

export function buildWhatsMessage(o: {
  number: number; customerName: string; customerPhone: string;
  items: { qty: number; name: string; addons: CartAddon[] }[];
  note: string; addressText: string; payment: string;
  subtotal: number; deliveryFee: number; discount: number; total: number; cardFee?: number;
  coords?: Coords | null;
}) {
  const L: string[] = [];
  L.push(`*NOVO PEDIDO #${o.number}*`);
  L.push('');
  L.push(`Cliente: ${o.customerName}`);
  L.push(`Telefone: ${o.customerPhone}`);
  L.push('');
  L.push('*ITENS:*');
  o.items.forEach((it) => {
    L.push(`${it.qty}x ${titleCase(it.name)}`);
    it.addons.forEach((a) => L.push(`• ${(a.qty || 1) > 1 ? `${a.qty}x ` : ''}${titleCase(a.name)}${a.price ? ` (+${BRL(a.price * (a.qty || 1))})` : ''}`));
    L.push('');
  });
  const obsWhats = notaVisivel(o.note);
  if (obsWhats) { L.push('*OBSERVAÇÃO:*'); L.push(obsWhats); L.push(''); }
  L.push('*ENTREGA:*');
  L.push(o.addressText || 'Retirada / consumo no local');
  if (o.coords) L.push(`Ponto exato: ${mapsRouteLink(o.addressText, o.coords)}`);
  L.push('');
  L.push(`*PAGAMENTO:* ${o.payment.toUpperCase()}`);
  L.push('');
  L.push(`Subtotal: ${BRL(o.subtotal)}`);
  L.push(`Entrega: ${BRL(o.deliveryFee)}`);
  if (o.discount) L.push(`Desconto: -${BRL(o.discount)}`);
  if (o.cardFee) L.push(`Taxa do cartão: ${BRL(o.cardFee)}`);
  L.push(`*TOTAL: ${BRL(o.total)}*`);
  const emPesos = moedaDaNota(o.note);
  if (emPesos) L.push(`*PAGAR EM PESOS: ${formatarPesoUruguaio(emPesos.totalUyu)}* (cambio ${emPesos.rate})`);
  return L.join('\n');
}

// ---- Impressão térmica (ESC/POS texto + HTML) ----
// mascara de documento fiscal: CPF (000.000.000-00) ou CNPJ (00.000.000/0000-00)
export function maskCpf(v: string) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length <= 11) {
    if (d.length <= 3) return d;
    if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
    if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  }
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

// documento do destinatario da nota: 11 = CPF, 14 = CNPJ
export function docDigits(v?: string) {
  return String(v || '').replace(/\D/g, '');
}
export function docValido(v?: string) {
  const d = docDigits(v);
  return d.length === 11 || d.length === 14;
}
export function docLabel(v?: string) {
  return docDigits(v).length === 14 ? 'CNPJ' : 'CPF';
}
export function docFmt(v?: string) {
  const d = docDigits(v);
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return d;
}

// ---- Telefone (Brasil DDI 55 e Uruguai +598) ----
function fmtBR(d: string) {
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

// mascara de telefone: aceita BR ((DD) 99999-9999 / +55 ...) e UY (+598 99 123 456)
export function maskPhone(v: string) {
  const raw = String(v || '');
  const plus = /^\s*\+/.test(raw);
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  // Uruguai: 598..., 00598... (00 ja removido) ou 09xx xxx xxx (formato local)
  if (d.startsWith('598') || (d.startsWith('09') && d.length <= 10)) {
    const n = (d.startsWith('598') ? d.slice(3) : d.slice(1)).slice(0, 8);
    let out = '+598';
    if (n.length > 0) out += ' ' + n.slice(0, 2);
    if (n.length > 2) out += ' ' + n.slice(2, 5);
    if (n.length > 5) out += ' ' + n.slice(5, 8);
    return out;
  }
  // Brasil com DDI (+55 ... ou 55 + DDD + numero = 12+ digitos)
  if ((plus && d.startsWith('55')) || (d.startsWith('55') && d.length > 11)) {
    const n = d.slice(2, 13);
    return n ? `+55 ${fmtBR(n)}` : '+55';
  }
  if (plus) return '+' + d.slice(0, 15);
  return fmtBR(d.slice(0, 11));
}

// normaliza para o formato internacional do wa.me (sem +)
export function waNumber(phone: string) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('598')) return d.slice(0, 11);
  if (d.startsWith('09') && d.length <= 10) return ('598' + d.slice(1)).slice(0, 11);
  if (d.startsWith('55') && d.length >= 12) return d.slice(0, 13);
  if (d.length === 8) return '598' + d;
  if (d.length >= 10) return '55' + d;
  return d;
}

// exibicao amigavel: BR (DD) 99999-9999 / +55 (DD) ... / UY +598 99 123 456
export function formatPhone(p: string) {
  const raw = String(p || '');
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('598') && d.length >= 10) {
    const n = d.slice(3, 11);
    let out = '+598 ' + n.slice(0, 2);
    if (n.length > 2) out += ' ' + n.slice(2, 5);
    if (n.length > 5) out += ' ' + n.slice(5, 8);
    return out;
  }
  if (d.startsWith('55') && d.length >= 12) return `+55 ${fmtBR(d.slice(2, 13))}`;
  if (d.length === 10 || d.length === 11) return fmtBR(d);
  return raw || '—';
}

export function receiptText(o: {
  store: string; number: number; date: string; customerName: string;
  customerPhone: string; items: { qty: number; name: string; unitPrice: number; addons: CartAddon[]; note?: string }[];
  payment: string; subtotal: number; fee: number; discount: number; total: number;
  cardFee?: number; cardFeeLabel?: string;
  addressText?: string; driverName?: string; motoboy?: string; changeFor?: number | null;
  // troco devolvido pelo PIX (transferência): sai do PIX e o dinheiro fica na gaveta
  trocoPix?: number;
  type?: string; note?: string;
  // pedido cancelado: a comanda sai com aviso grande (reimpressao/consulta)
  cancelled?: boolean;
  width?: '58mm' | '80mm';
}) {
  const cols = o.width === '58mm' ? 22 : 24;               // largura da comanda (fonte 2x)
  const line = '-'.repeat(cols);
  const c = (s: string, w = cols) => s.slice(0, w);
  const center = (s: string, w = cols) => { const t = c(s, w); return ' '.repeat(Math.max(0, Math.floor((w - t.length) / 2))) + t; };
  const row = (l: string, r: string, w = cols) => {
    const sp = Math.max(1, w - l.length - r.length);
    return c(l + ' '.repeat(sp) + r, w);
  };
  // quebra texto longo em varias linhas (nunca corta no meio)
  const wrapWords = (s: string, indent = '', w = cols): string[] => {
    const parts: string[] = [];
    let remaining = s;
    let first = true;
    while (remaining.length > (first ? w : w - indent.length)) {
      const limit = first ? w : w - indent.length;
      let breakAt = remaining.lastIndexOf(', ', limit);
      const spaceAt = remaining.lastIndexOf(' ', limit);
      if (spaceAt > breakAt) breakAt = spaceAt;
      if (breakAt <= 0) breakAt = limit;
      parts.push((first ? '' : indent) + remaining.slice(0, breakAt).trimEnd());
      remaining = remaining.slice(breakAt).replace(/^[, ]+/, '');
      first = false;
    }
    if (remaining || first) parts.push((first ? '' : indent) + remaining);
    return parts;
  };
  const rowWrap = (l: string, r: string, w = cols) => {
    if (!r) return wrapWords(l, '', w);
    if (l.length + r.length + 1 <= w) return [row(l, r, w)];
    return [...wrapWords(l, '  ', w), row('', r, w)];
  };

  const formatPayment = (pay: string) => {
    if (!pay) return ['A definir'];
    const map: Record<string, string> = { pix: 'PIX', dinheiro: 'Dinheiro', debito: 'Debito', credito: 'Credito', em_aberto: 'A receber' };
    if (pay.includes(',')) {
      return pay.split(',').map(p => {
        const [method, amount] = p.split(':');
        return `${map[method] || method} ${BRL(Number(amount))}`;
      });
    }
    return [`${map[pay] || pay} ${BRL(o.total)}`];
  };

  const troco = (() => {
    if (!o.changeFor || o.changeFor <= 0) return 0;
    if (o.payment?.includes(',')) {
      const cashAmount = o.payment.split(',').filter(p => p.startsWith('dinheiro:')).reduce((s, p) => s + Number(p.split(':')[1] || 0), 0);
      return Math.max(0, o.changeFor - cashAmount);
    }
    return o.payment === 'dinheiro' ? Math.max(0, o.changeFor - o.total) : 0;
  })();

  // endereco: separa em partes ("rua" / "numero + complemento" / "bairro, cidade")
  const partesEndereco = (addr: string): string[] => {
    const txt = addr.trim();
    const m = txt.match(/^(.+?),\s*([^,]+?)(?:\s*-\s*([^,]+?))?\s*-\s*(.+)$/);
    if (m) {
      const numero = m[2].trim();
      const complemento = (m[3] || '').trim();
      return [m[1].trim(), complemento ? `${numero} - ${complemento}` : numero, m[4].trim()].filter(Boolean);
    }
    const partes = txt.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
    return partes.length > 1 ? partes : [txt];
  };
  // quebra um texto em linhas de ate "cols" colunas; as continuacoes levam recuo
  const linhasComRecuo = (txt: string, recuo: string, indentarPrimeira = false): string[] => {
    const res: string[] = [];
    let resto = txt.trim();
    let primeira = true;
    const prefixo = () => (primeira && !indentarPrimeira ? '' : recuo);
    while (resto.length > cols - prefixo().length) {
      const limite = cols - prefixo().length;
      let corte = resto.lastIndexOf(', ', limite);
      const espaco = resto.lastIndexOf(' ', limite);
      if (espaco > corte) corte = espaco;
      if (corte <= 0) corte = limite;
      res.push(prefixo() + resto.slice(0, corte).trimEnd());
      resto = resto.slice(corte).replace(/^[, ]+/, '');
      primeira = false;
    }
    if (resto.length) res.push(prefixo() + resto);
    return res;
  };

  const out: string[] = [];
  // retirada / consumo no local / balcao: sem linha de endereco e sem taxa de entrega
  const addrUp = (o.addressText || '').toUpperCase();
  const tipo = (o.type || '').toLowerCase();
  const semEndereco = tipo === 'retirada' || tipo === 'local' || tipo === 'balcao' || tipo === 'mesa' || /RETIRADA|CONSUMO NO LOCAL/.test(addrUp);
  // banner do tipo logo abaixo da logo
  const tipoTxt = tipo === 'mesa'
    ? (/^\d+$/.test((o.addressText || '').trim()) ? `MESA ${o.addressText}` : ((o.addressText || '').trim() ? o.addressText!.toUpperCase() : 'MESA'))
    : tipo === 'entrega' ? 'ENTREGA'
    : tipo === 'retirada' ? 'RETIRADA'
    : tipo === 'balcao' ? 'BALCÃO'
    : tipo === 'local' ? 'CONSUMO NO LOCAL'
    : tipo ? o.type!.toUpperCase() : '';
  if (tipoTxt) out.push(center(`=== ${tipoTxt} ===`));
  out.push(center(`*** ${o.store.toUpperCase()} ***`));
  out.push(c(o.date));
  out.push('='.repeat(cols));

  // Pedido cancelado: aviso grande logo no topo, antes dos itens. Assim quem
  // reimprime (ou encontra a via na cozinha) ve na hora que nao deve preparar
  // nem entregar. Cabe tanto em 58mm (22 colunas) quanto em 80mm (24).
  if (o.cancelled) {
    out.push('*'.repeat(cols));
    out.push(center('PEDIDO CANCELADO'));
    out.push(center('NAO PREPARAR'));
    out.push(center('NAO ENTREGAR'));
    out.push('*'.repeat(cols));
  }

  // cliente: o WhatsApp dele vem logo abaixo do nome (antes ficava depois do
  // entregador e parecia ser o numero do motoboy)
  wrapWords(`Cliente: ${o.customerName}`, '  ').forEach((l) => out.push(l));
  if (o.customerPhone) {
    // numero na MESMA linha do rotulo: sem o espaco depois do DDD ele cabe
    const wa = `WhatsApp: ${formatPhone(o.customerPhone).replace(/\)\s+/, ')')}`;
    if (wa.length <= cols) out.push(c(wa));
    else { out.push(c('WhatsApp:')); out.push(c(`  ${formatPhone(o.customerPhone)}`)); }
  }

  // endereco: "End: Rua X, 123" na mesma linha; o resto alinhado embaixo
  if (o.addressText && !semEndereco) {
    const partes = partesEndereco(o.addressText);
    linhasComRecuo(`End: ${partes[0] || ''}`, '  ').forEach((l) => out.push(c(l)));
    partes.slice(1).forEach((parte) => {
      linhasComRecuo(parte, '  ', true).forEach((l) => out.push(c(l)));
    });
  }

  const entregador = (o.driverName || o.motoboy || '').trim();
  if (entregador) wrapWords(`Entregador: ${entregador}`, '  ').forEach((l) => out.push(l));

  // itens e valores na mesma letra da comanda (2x), menos o numero do pedido
  out.push(line);
  o.items.forEach((it) => {
    rowWrap(`${it.qty}x ${titleCase(it.name)}`, BRL(it.unitPrice * it.qty)).forEach((l) => out.push(l));
    it.addons.forEach((a) => {
      const left = `  + ${a.qty && a.qty > 1 ? `${a.qty}x ` : ''}${titleCase(a.name)}`;
      rowWrap(left, a.price ? BRL(a.price * (a.qty || 1)) : '').forEach((l) => out.push(l));
    });
    if (it.note) wrapWords(`  obs: ${it.note}`, '  ').forEach((l) => out.push(l));
  });
  const obsPrint = notaVisivel(o.note);
  if (obsPrint) wrapWords(`OBS: ${obsPrint}`, '  ').forEach((l) => out.push(l));
  out.push(line);
  rowWrap('Subtotal', BRL(o.subtotal)).forEach((l) => out.push(l));
  if (!semEndereco && (tipo === 'entrega' || o.fee > 0)) rowWrap('Entrega', BRL(o.fee)).forEach((l) => out.push(l));
  if (o.discount) rowWrap('Desconto', '-' + BRL(o.discount)).forEach((l) => out.push(l));
  if (o.cardFee && o.cardFee > 0) rowWrap(o.cardFeeLabel || 'Taxa cartao', BRL(o.cardFee)).forEach((l) => out.push(l));
  rowWrap('TOTAL', BRL(o.total)).forEach((l) => out.push(l));
  const pesosComanda = moedaDaNota(o.note);
  if (pesosComanda) rowWrap('PAGAR EM PESOS', formatarPesoUruguaio(pesosComanda.totalUyu)).forEach((l) => out.push(l));
  const pagamentos = formatPayment(o.payment);
  const rotuloPag = o.payment?.includes(',') ? 'PAGAMENTO DIVIDIDO:' : 'PAGAMENTO:';
  if (pagamentos.length === 1) {
    // tudo na mesma linha ("PAGAMENTO: PIX R$ 72,90")
    linhasComRecuo(`${rotuloPag} ${pagamentos[0]}`, '  ').forEach((l) => out.push(c(l)));
  } else {
    out.push(c(rotuloPag));
    pagamentos.forEach((l) => out.push(c(`  ${l}`)));
  }
  const trocoPixVal = Math.round(Number(o.trocoPix || 0) * 100) / 100;
  if (troco > 0 || trocoPixVal > 0) {
    if (o.changeFor && o.changeFor > 0) rowWrap('Recebido', BRL(o.changeFor)).forEach((l) => out.push(l));
    if (trocoPixVal > 0 && trocoPixVal >= troco - 0.005) {
      // troco inteiro saiu pelo PIX: deixa claro na comanda
      rowWrap('TROCO EM PIX', BRL(trocoPixVal)).forEach((l) => out.push(l));
    } else {
      if (troco > 0) rowWrap('TROCO', BRL(troco)).forEach((l) => out.push(l));
      if (trocoPixVal > 0) rowWrap('TROCO EM PIX', BRL(trocoPixVal)).forEach((l) => out.push(l));
    }
  }
  out.push(line);
  const bye = o.cancelled ? 'PEDIDO CANCELADO' : 'Obrigado pela preferencia!';
  if (bye.length <= cols) out.push(center(bye));
  else { out.push(center('Obrigado pela')); out.push(center('preferencia!')); }
  // numero do pedido em destaque, no rodape: a impressora termica reconhece esta
  // ultima linha ("PEDIDO #123") e imprime em letra grande, centralizada.
  out.push('');
  out.push(center(`PEDIDO #${o.number}`));
  return out.join('\n');
}

export function cashReceiptText(o: {
  store: string; operator: string; openedAt: string; closedAt: string;
  initial: number; vendas: number; entradas: number; saidas: number; expected: number;
  totalExpected?: number;
  taxas?: number;
  // troco enviado em PIX: saiu do PIX e o dinheiro ficou na gaveta
  trocosPix?: number;
  informed: number; diff: number; byMethod: Record<string, number>; width?: '58mm' | '80mm';
  // gaveta separada por moeda (pesos uruguaios) e contagem informada em pesos
  cashReais?: number;
  cashPesos?: number;
  // reais e pesos contabilizados separadamente (sem converter um no outro)
  initialBrl?: number;
  initialUyu?: number;
  expectedBrl?: number;
  expectedUyu?: number;
  informedBrl?: number;
  informedUyu?: number;
  diffBrl?: number;
  diffUyu?: number;
  // dinheiro das formas de pagamento separado por moeda
  dinheiroReais?: number;
  dinheiroPesos?: number;
  // vendas por forma de pagamento (bruto, antes de sangrias/trocos/taxas)
  salesByMethod?: Record<string, number>;
  // vendas em dinheiro separadas por moeda (bruto)
  vendasDinheiroReais?: number;
  vendasDinheiroPesos?: number;
  // gaveta PIX = vendas PIX − sangrias PIX − trocos PIX − taxas Mercado Pago
  // e a conferência do PIX informada no fechamento
  expectedPix?: number;
  informedPix?: number;
  diffPix?: number;
  uyuPorReal?: number;
  driverTotal?: number;
  orderNumbers?: number[];
  driverBreakdown?: { name: string; total: number; paid: number; remaining: number }[];
  deliveryDayCount?: number;
  driverDay?: { label: string; count: number; fee: number }[];
  // sangrias e suprimentos lançados no caixa: saem listados com a justificativa
  movements?: { kind: string; method?: string; amount: number; reason?: string; createdAt?: string | Date }[];
}) {
  const cols = o.width === '58mm' ? 22 : 24;
  const line = '-'.repeat(cols);
  const c = (s: string) => s.slice(0, cols);
  const center = (s: string) => { const t = c(s); return ' '.repeat(Math.max(0, Math.floor((cols - t.length) / 2))) + t; };
  const row = (l: string, r: string) => {
    const sp = Math.max(1, cols - l.length - r.length);
    return c(l + ' '.repeat(sp) + r);
  };
  // valor nunca corta: se nao couber na linha, sai inteiro na linha seguinte
  const rowWrap = (l: string, r: string): string[] => {
    if (!r) return [c(l)];
    if (l.length + r.length + 1 <= cols) return [row(l, r)];
    return [c(l), c(`  ${r}`)];
  };
  // quebra um texto (justificativa) em várias linhas, sem cortar o motivo
  const pushWrapped = (text: string, indent: string) => {
    const width = Math.max(8, cols - indent.length);
    const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    let cur = '';
    const flush = () => { if (cur) { out.push(c(indent + cur)); cur = ''; } };
    for (const w of words) {
      if (w.length > width) {
        flush();
        for (let i = 0; i < w.length; i += width) out.push(c(indent + w.slice(i, i + width)));
        continue;
      }
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= width) cur += ` ${w}`;
      else { flush(); cur = w; }
    }
    flush();
  };
  const methodName = (raw: string) => {
    const nomes: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'PIX', debito: 'Débito', credito: 'Crédito', outro: 'Outro' };
    const labels: string[] = [];
    for (const p of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const i = p.lastIndexOf(':');
      const key = i > 0 ? p.slice(0, i) : p;
      const label = nomes[key] || key;
      if (!labels.includes(label)) labels.push(label);
    }
    return labels.join(' + ');
  };
  const out: string[] = [];
  out.push(center(`*** ${o.store.toUpperCase()} ***`));
  out.push(center('FECHAMENTO DE CAIXA'));
  out.push('='.repeat(cols));
  rowWrap('Operador:', o.operator).forEach((l) => out.push(l));
  out.push(c('Abertura:'));
  out.push(c(`  ${o.openedAt}`));
  out.push(c('Fechamento:'));
  out.push(c(`  ${o.closedAt}`));
  out.push(line);
  if (o.initialBrl !== undefined || o.initialUyu !== undefined) {
    rowWrap('Valor inicial em reais', BRL(o.initialBrl ?? 0)).forEach((l) => out.push(l));
    if ((o.initialUyu || 0) > 0) rowWrap('Valor inicial em pesos', formatarPesoUruguaio(o.initialUyu || 0)).forEach((l) => out.push(l));
  } else {
    rowWrap('Valor inicial', BRL(o.initial)).forEach((l) => out.push(l));
  }
  // lista cada sangria/suprimento com valor, forma e justificativa
  const movsOrdenados = (o.movements || []).slice().sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
  const listarMovs = (lista: typeof movsOrdenados, sinal: string) => {
    lista.forEach((m) => {
      const metodo = methodName(m.method || '');
      const r = `(${metodo})`;
      rowWrap(`  ${sinal}${BRL(Number(m.amount || 0))}`, metodo ? r : '').forEach((l) => out.push(l));
      pushWrapped(m.reason || 'sem justificativa', '    ');
    });
  };
  // itens primeiro e o total por ultimo, para o total nao parecer mais um
  // item da lista (ex.: -R$ 30,00 e -R$ 17,00 em cima, total -R$ 47,00 embaixo)
  if (o.entradas > 0) {
    listarMovs(movsOrdenados.filter((m) => m.kind === 'suprimento' || m.kind === 'entrada'), '+');
    rowWrap('Suprimentos', BRL(o.entradas)).forEach((l) => out.push(l));
  }
  if (o.saidas > 0) {
    listarMovs(movsOrdenados.filter((m) => m.kind === 'sangria' || m.kind === 'saida'), '-');
    rowWrap('Sangrias/Trocos', '-' + BRL(o.saidas)).forEach((l) => out.push(l));
  }
  if (o.trocosPix && o.trocosPix > 0) rowWrap('Troco em PIX (gaveta)', BRL(o.trocosPix)).forEach((l) => out.push(l));
  if (o.taxas && o.taxas > 0) rowWrap('Taxas Mercado Pago', '-' + BRL(o.taxas)).forEach((l) => out.push(l));
  if (o.orderNumbers && o.orderNumbers.length > 0) {
    out.push(c(`  Pedidos (#${o.orderNumbers[0]}-${o.orderNumbers[o.orderNumbers.length - 1]})`));
    out.push(c(`  Qtd: ${o.orderNumbers.length} pedido(s)`));
  }
  if (o.deliveryDayCount !== undefined) rowWrap('Entregas do dia', String(o.deliveryDayCount)).forEach((l) => out.push(l));
  if (o.driverDay && o.driverDay.length > 0) {
    out.push(c('  Por motoboy (hoje):'));
    o.driverDay.forEach((d) => rowWrap(`    ${d.label}`, `${d.count}x ${BRL(d.fee)}`).forEach((l) => out.push(l)));
  }
  // "Vendas" (total) fica depois das movimentações/sangrias e antes das
  // gavetas, para não parecer que o total é mais uma movimentação
  const salesByMethod: Record<string, number> = o.salesByMethod || o.byMethod || {};
  if (Object.keys(salesByMethod).length > 0) {
    out.push(c('Vendas por pagamento:'));
    Object.entries(salesByMethod).forEach(([k, v]) => {
      // dinheiro pode ter entrado em reais e em pesos: linhas separadas, sem somar
      if (k === 'dinheiro' && o.vendasDinheiroPesos && o.vendasDinheiroPesos > 0) {
        const rate = o.uyuPorReal && o.uyuPorReal > 0 ? o.uyuPorReal : 10;
        const reais = o.vendasDinheiroReais !== undefined ? o.vendasDinheiroReais : Math.max(0, Number(v) - o.vendasDinheiroPesos / rate);
        rowWrap('  DINHEIRO EM REAIS', BRL(reais)).forEach((l) => out.push(l));
        rowWrap('  DINHEIRO EM PESOS', formatarPesoUruguaio(o.vendasDinheiroPesos)).forEach((l) => out.push(l));
        return;
      }
      rowWrap(`  ${k.toUpperCase()}`, BRL(Number(v))).forEach((l) => out.push(l));
    });
  }
  rowWrap('Vendas', BRL(o.vendas)).forEach((l) => out.push(l));
  out.push(line);
  // Gavetas: o que deve estar em cada gaveta no fechamento, já descontadas
  // sangrias, trocos e (no PIX) as taxas do Mercado Pago
  const byMethod = o.byMethod || {};
  const pixEsperado = o.expectedPix !== undefined
    ? Number(o.expectedPix || 0)
    : Math.round(((Number(byMethod['pix']) || 0) - Number(o.taxas || 0)) * 100) / 100;
  out.push(center('GAVETAS'));
  if (o.expectedBrl !== undefined || o.expectedUyu !== undefined) {
    rowWrap('  Dinheiro (R$)', BRL(o.expectedBrl ?? 0)).forEach((l) => out.push(l));
    rowWrap('  Dinheiro ($U)', formatarPesoUruguaio(o.expectedUyu ?? 0)).forEach((l) => out.push(l));
  } else {
    rowWrap('  Dinheiro (R$)', BRL(o.expected)).forEach((l) => out.push(l));
    if (o.cashPesos && o.cashPesos > 0) {
      rowWrap('  em reais', BRL(o.cashReais || 0)).forEach((l) => out.push(l));
      rowWrap('  em pesos', formatarPesoUruguaio(o.cashPesos)).forEach((l) => out.push(l));
    }
  }
  rowWrap('  PIX', BRL(pixEsperado)).forEach((l) => out.push(l));
  if (o.totalExpected !== undefined) rowWrap('Total geral', BRL(o.totalExpected)).forEach((l) => out.push(l));
  if (o.informedBrl !== undefined || o.informedUyu !== undefined) {
    rowWrap('INFORMADO EM REAIS', BRL(o.informedBrl ?? 0)).forEach((l) => out.push(l));
    rowWrap('INFORMADO EM PESOS', formatarPesoUruguaio(o.informedUyu ?? 0)).forEach((l) => out.push(l));
    if (o.informedPix !== undefined) rowWrap('INFORMADO PIX', BRL(o.informedPix ?? 0)).forEach((l) => out.push(l));
  } else {
    rowWrap('INFORMADO', BRL(o.informed)).forEach((l) => out.push(l));
    if (o.informedUyu && o.informedUyu > 0) {
      rowWrap('  contado em pesos', formatarPesoUruguaio(o.informedUyu)).forEach((l) => out.push(l));
    }
    if (o.informedPix !== undefined) rowWrap('  contado PIX', BRL(o.informedPix ?? 0)).forEach((l) => out.push(l));
  }
  if (o.diffBrl !== undefined || o.diffUyu !== undefined) {
    const dBrl = Number(o.diffBrl || 0);
    const dUyu = Number(o.diffUyu || 0);
    rowWrap('DIFERENCA EM REAIS', `${dBrl >= 0 ? '+' : ''}${BRL(dBrl)}`).forEach((l) => out.push(l));
    rowWrap('DIFERENCA EM PESOS', `${dUyu >= 0 ? '+' : '-'}${formatarPesoUruguaio(Math.abs(dUyu))}`).forEach((l) => out.push(l));
  } else {
    rowWrap('DIFERENCA', (o.diff >= 0 ? '+' : '') + BRL(o.diff)).forEach((l) => out.push(l));
  }
  if (o.informedPix !== undefined || o.diffPix !== undefined) {
    const dPix = Number(o.diffPix ?? (Number(o.informedPix || 0) - pixEsperado));
    rowWrap('DIFERENCA EM PIX', `${dPix >= 0 ? '+' : '-'}${BRL(Math.abs(dPix))}`).forEach((l) => out.push(l));
  }
  if (o.driverTotal && o.driverTotal > 0) {
    const pend = o.driverBreakdown && o.driverBreakdown.length > 0
      ? o.driverBreakdown.reduce((s, d) => s + Number(d.remaining || 0), 0)
      : Number(o.driverTotal);
    out.push(c('Taxas motoboy (a pagar):'));
    rowWrap('  pendente', BRL(pend)).forEach((l) => out.push(l));
    (o.driverBreakdown || []).filter((d) => (d.remaining || 0) > 0).forEach((d) => {
      rowWrap(`    ${d.name}`, BRL(d.remaining)).forEach((l) => out.push(l));
    });
  }
  out.push(line);
  out.push(center('Obrigado pela preferencia!'));
  return out.join('\n');
}

export function printReceiptText(
  text: string | string[],
  width: '58mm' | '80mm' = '80mm',
  // fonte usada na termica (o app le o data-fonte da 1a via). 2x2 = letra grande.
  // orderId: vai no aviso se a impressora estiver offline (fila de reimpressao).
  // teste: via de teste das configuracoes; nao entra na fila.
  opts: { fonte?: '1x1' | '2x1' | '1x2' | '2x2'; orderId?: number | string; teste?: boolean } = {},
) {
  try {
    const pages = Array.isArray(text) ? text : [text];
    const fonte = opts.fonte || '';
    const alta = fonte.endsWith('2');
    const w = window.open('', '_blank', 'width=420,height=700');
    if (!w) return;
    // a linha "PEDIDO #123" sai grande e centralizada tambem no navegador. Na
    // impressora termica quem faz isso e o scripts/rawprint.ps1 (o texto
    // continua sendo "PEDIDO #123", so muda o visual aqui).
    const marcarPedido = (p: string) => p.split('\n').map((l) => {
      const t = l.trim();
      return /^PEDIDO\s*#?\s*\d+$/i.test(t) ? `<span class="pedido">${t}</span>` : l;
    }).join('\n');
    // troca as marcas de fonte do cupom por trechos menores no navegador
    const trocarFonte = (p: string) => p
      .replace(/^[ \t]*\[\[FONTE:1\]\][ \t]*(?:\r?\n|$)/gm, '<span class="miudo">')
      .replace(/^[ \t]*\[\[FONTE:2\]\][ \t]*(?:\r?\n|$)/gm, '</span>');
    const pagesHtml = pages.map((p, i) =>
      `<div class="pg"${i < pages.length - 1 ? ' style="page-break-after: always;"' : ''}><pre class="receipt${alta ? ' alta' : ''}"${fonte ? ` data-fonte="${fonte}"` : ''}>${marcarPedido(trocarFonte(p))}</pre></div>`
    ).join('\n');
    w.document.write(`<!doctype html>
<html><head><meta charset="utf-8"><title>Impressao</title>
<style>
  @page { size: ${width} auto; margin: 4mm; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .logobox { text-align: center; margin: 0 0 2mm; }
  #logo { display: none; max-width: 55mm; max-height: 24mm; margin: 0 auto; }
  pre.receipt {
    font-family: 'Courier New', 'Liberation Mono', monospace;
    font-size: ${width === '58mm' ? 14 : 18}px;
    font-weight: 700;
    line-height: 1.5;
    margin: 0;
    padding: 0;
    white-space: pre;
    color: #000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  pre.receipt .pedido {
    display: block;
    font-size: 1.6em;
    line-height: 1.2;
    font-weight: 900;
    text-align: center;
    letter-spacing: 1px;
  }
  /* fonte 2x2 na termica: mesma largura, o dobro de altura */
  pre.receipt.alta { line-height: 2.15; }
  pre.receipt .miudo {
    font-size: 0.56em;
    line-height: 2.6;
  }
  @media screen {
    body { padding: 12px; background: #f0f0f0; }
    .logobox, pre.receipt { background: #fff; width: 330px; margin-left: auto; margin-right: auto; }
    pre.receipt { padding: 12px; white-space: pre-wrap; box-shadow: 0 1px 6px rgba(0,0,0,0.2); }
    .logobox { padding-top: 12px; box-shadow: 0 1px 6px rgba(0,0,0,0.2); }
    div.pg { margin-bottom: 14px; }
  }
</style></head>
<body${opts.orderId ? ` data-pedido="${String(opts.orderId).replace(/"/g, '&quot;')}"` : ''}${opts.teste ? ' data-teste="1"' : ''}>
<div class="logobox"><img id="logo" alt="" /></div>
${pagesHtml}
</body></html>`);
    w.document.close();

    const doPrint = () => {
      if (!(w as any).__printed) { (w as any).__printed = true; setTimeout(() => { try { w.print(); } catch {} }, 150); }
    };
    // fallback: imprime mesmo que o logo demore
    const fallback = setTimeout(doPrint, 1400);
    // O cupom usa a versao clara da logo (public/logo-cupom.png): a logo colorida
    // sairia como um bloco escuro no papel termico.
    const img = w.document.getElementById('logo') as HTMLImageElement | null;
    if (img) {
      img.onload = () => { img.style.display = 'block'; clearTimeout(fallback); setTimeout(doPrint, 250); };
      img.onerror = () => { try { img.remove(); } catch {} };
      img.src = window.location.origin + '/logo-cupom.png';
    }
  } catch {}
}

export function playNewOrderSound() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    [523, 659, 784].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = f;
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.16);
    });
  } catch {}
}

// Som de novo pedido: um único áudio compartilhado, com trava por pedido e
// entre abas/janelas abertas. Sem isso, o painel e a tela de Pedidos (ou duas
// abas do admin) tocavam o mesmo aviso várias vezes para o mesmo pedido.
let _notifAudio: HTMLAudioElement | null = null;
export function playNotificationSound(key: string) {
  try {
    const now = Date.now();
    const lastKey = localStorage.getItem('rincao_notif_sound_key') || '';
    const lastAt = Number(localStorage.getItem('rincao_notif_sound_at') || 0);
    if (key && lastKey === key && now - lastAt < 60000) return false;
    if (now - lastAt < 1500) return false; // duas abas tocando juntas
    localStorage.setItem('rincao_notif_sound_key', key || '');
    localStorage.setItem('rincao_notif_sound_at', String(now));
    if (!_notifAudio) {
      _notifAudio = new Audio('/notification.mp3');
      _notifAudio.volume = 0.8;
      _notifAudio.preload = 'auto';
    }
    _notifAudio.pause();
    _notifAudio.currentTime = 0;
    _notifAudio.play().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

let _dropAudio: HTMLAudioElement | null = null;
let _menuAudio: HTMLAudioElement | null = null;
let _cashAudio: HTMLAudioElement | null = null;
let _storeCloseAudio: HTMLAudioElement | null = null;

function getAudio(cache: HTMLAudioElement | null, src: string, vol: number): HTMLAudioElement {
  if (!cache) {
    cache = new Audio(src);
    cache.volume = vol;
    cache.preload = 'auto';
    cache.load();
  }
  cache.currentTime = 0;
  return cache;
}

export function preloadSounds() {
  try {
    _dropAudio = getAudio(null, '/drop.mp3', 0.6);
    _menuAudio = getAudio(null, '/menu-click.mp3', 0.5);
    _cashAudio = getAudio(null, '/cash-register.mp3', 0.7);
    _storeCloseAudio = getAudio(null, '/store-closed.mp3', 0.7);
  } catch {}
}

export function playDropSound() {
  try {
    _dropAudio = getAudio(_dropAudio, '/drop.mp3', 0.6);
    _dropAudio.play().catch(() => {});
  } catch {}
}

export function playMenuClick() {
  try {
    _menuAudio = getAudio(_menuAudio, '/menu-click.mp3', 0.5);
    _menuAudio.play().catch(() => {});
  } catch {}
}

export function playCashSound() {
  try {
    _cashAudio = getAudio(_cashAudio, '/cash-register.mp3', 0.7);
    _cashAudio.play().catch(() => {});
  } catch {}
}

export function playStoreCloseSound() {
  try {
    _storeCloseAudio = getAudio(_storeCloseAudio, '/store-closed.mp3', 0.7);
    _storeCloseAudio.play().catch(() => {});
  } catch {}
}

// Abre a conversa no WhatsApp.
// - No app portátil (Electron) abre direto no WhatsApp Desktop, pelo processo
//   principal; se o app não estiver instalado, cai no wa.me (navegador).
// - No site (navegador) mantém o wa.me, que já oferece abrir o app instalado.
export function openWhatsApp(phone: string, text?: string) {
  const digits = waNumber(phone);
  if (!digits) return;
  const api = typeof window !== 'undefined' ? (window as any).rincao : null;
  if (api && typeof api.openWhatsApp === 'function') {
    api.openWhatsApp(digits, text);
    return;
  }
  const url = `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
  window.open(url, '_blank', 'noopener');
}

// Endereço público do site. O link de acompanhamento precisa abrir no celular
// do cliente mesmo quando o painel está rodando no app portátil (localhost).
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://rincao.vercel.app').replace(/\/+$/, '');

export function absoluteUrl(path?: string | null): string {
  const p = String(path || '').trim();
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p;
  return `${SITE_URL}${p.startsWith('/') ? '' : '/'}${p}`;
}

// Link oficial de consulta da NFC-e (o mesmo QR Code impresso na nota).
// O QR carrega "|" no parâmetro: codificar evita que o link quebre no WhatsApp.
export function notaWhatsLink(o: any): string {
  const qr = String(o?.nfeQrCode || '').trim();
  return qr ? qr.replace(/\|/g, '%7C') : '';
}

// Mensagem pronta para enviar a nota ao cliente no WhatsApp.
export function notaWhatsText(o: any): string {
  const L: string[] = [];
  L.push(`*Nota fiscal - Pedido #${o?.number ?? ''}*`);
  L.push(`NFC-e ${o?.nfeNumber ?? ''} - ${BRL(Number(o?.total || 0))}`);
  if (o?.customerName) L.push(String(o.customerName));
  const key = String(o?.nfeKey || '').replace(/\D/g, '');
  if (key) L.push(`Chave: ${key.replace(/(\d{4})(?=\d)/g, '$1 ').trim()}`);
  const link = notaWhatsLink(o);
  if (link) { L.push(''); L.push('Abra a nota:'); L.push(link); }
  return L.join('\n');
}

// Toast system
type ToastType = 'success' | 'error' | 'info' | 'warning';
let _toastTimeout: ReturnType<typeof setTimeout> | null = null;

export function showToast(msg: string, type: ToastType = 'info', duration = 3000) {
  if (_toastTimeout) clearTimeout(_toastTimeout);
  const existing = document.getElementById('global-toast');
  if (existing) existing.remove();

  const colors: Record<ToastType, { bg: string; border: string; text: string; icon: string }> = {
    success: { bg: 'rgba(34,197,94,0.12)', border: 'rgba(34,197,94,0.3)', text: '#22c55e', icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>' },
    error: { bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.3)', text: '#ef4444', icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>' },
    info: { bg: 'rgba(59,130,246,0.12)', border: 'rgba(59,130,246,0.3)', text: '#3b82f6', icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>' },
    warning: { bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', text: '#f59e0b', icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m10.3 3.9-8 14A1.5 1.5 0 0 0 3.6 20h16.8a1.5 1.5 0 0 0 1.3-2.1l-8-14a1.5 1.5 0 0 0-2.6 0Z"/><path d="M12 9v4M12 17h.01"/></svg>' },
  };
  const c = colors[type];

  const el = document.createElement('div');
  el.id = 'global-toast';
  el.style.cssText = `position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:9999;background:${c.bg};border:1px solid ${c.border};color:${c.text};padding:10px 20px;border-radius:12px;font-size:12px;font-weight:700;display:flex;align-items:center;gap:8px;backdrop-filter:blur(12px);box-shadow:0 8px 32px rgba(0,0,0,0.3);animation:slideDown 0.3s ease;font-family:'Rincao Sans','Segoe UI',system-ui,sans-serif;font-variant-numeric:tabular-nums;`;
  el.innerHTML = `<span style="display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">${c.icon}</span>${msg}`;
  document.body.appendChild(el);

  _toastTimeout = setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.3s'; setTimeout(() => el.remove(), 300); }, duration);
}
