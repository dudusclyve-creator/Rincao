// Estado da impressora termica e fila de impressao que nao saiu.
//
// So funciona no app instalado (Electron). No navegador as funcoes viram no-op,
// entao o painel continua igual.

export type StatusImpressora = {
  ok: boolean;
  nome?: string;
  status?: string;
  offline?: boolean;
  fila?: number;
  travados?: number;
  erro?: string;
};

export type Pendente = {
  id: string;
  pedido: string;
  motivo: string;
  pages: string[];
  fonte?: string;
  criadoEm: number;
};

const CHAVE = 'rincao:print-pendentes';
const EVENTO = 'rincao:print-pendentes';
const MAX_PENDENTES = 30;

export function apiImpressao(): any {
  return typeof window !== 'undefined' ? (window as any).rincao : null;
}

// Estado real da impressora: null quando nao da para consultar (navegador).
export async function statusDaImpressora(nome?: string): Promise<StatusImpressora | null> {
  const api = apiImpressao();
  if (!api?.printerStatus) return null;
  try {
    return (await api.printerStatus(String(nome || ''))) as StatusImpressora;
  } catch {
    return { ok: false, erro: 'nao consegui consultar a impressora' };
  }
}

// null = pode imprimir; texto = motivo para segurar a impressao.
export function problemaDaImpressora(st: StatusImpressora | null): string | null {
  if (!st) return null;
  if (!st.ok) {
    const erro = String(st.erro || '');
    // sem impressora de verdade: segura. Falha da consulta (permissao etc.):
    // deixa imprimir, para nao travar o painel por causa do diagnostico.
    return /sem impressora|nao instalada/i.test(erro) ? erro : null;
  }
  if (st.offline) return 'offline';
  const s = String(st.status || '').toLowerCase();
  if (/offline|error|paused|not ?available|paper|jam|door|toner/.test(s)) {
    return st.status || 'com problema';
  }
  return null;
}

export function lerPendentes(): Pendente[] {
  if (typeof window === 'undefined') return [];
  try {
    const bruto = window.localStorage.getItem(CHAVE);
    const lista = bruto ? JSON.parse(bruto) : [];
    return Array.isArray(lista)
      ? lista.filter((p) => p && Array.isArray(p.pages) && p.pages.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function gravarPendentes(lista: Pendente[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CHAVE, JSON.stringify(lista.slice(-MAX_PENDENTES)));
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENTO));
}

// Guarda o que nao saiu. O id evita duplicar o mesmo pedido/impressora quando o
// aviso chega mais de uma vez.
export function adicionarPendente(dados: {
  pedido?: string | number;
  motivo?: string;
  pages: string[];
  fonte?: string;
}): Pendente {
  const pedido = String(dados.pedido || '').trim();
  const pages = (dados.pages || []).filter((p) => String(p || '').trim().length > 0);
  const id = `${pedido}|${pages.length}|${String(pages[0] || '').slice(0, 40)}`;
  const atual = lerPendentes();
  const jaTem = atual.find((p) => p.id === id);
  if (jaTem) return jaTem;
  const novo: Pendente = {
    id,
    pedido,
    motivo: String(dados.motivo || ''),
    pages,
    fonte: dados.fonte,
    criadoEm: Date.now(),
  };
  gravarPendentes([...atual, novo]);
  return novo;
}

export function removerPendente(id: string) {
  gravarPendentes(lerPendentes().filter((p) => p.id !== id));
}

export function limparPendentes() {
  gravarPendentes([]);
}

export function aoMudarPendentes(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(EVENTO, cb);
  return () => window.removeEventListener(EVENTO, cb);
}
