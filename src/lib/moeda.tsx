'use client';

// Moeda dos preços do cardápio: real ou peso uruguaio. A loja fica na fronteira
// (Santana do Livramento/Rivera), então o cliente escolhe como quer ver os
// valores. O câmbio ($U por R$ 1) é definido no painel; o padrão é 10. Todo
// valor continua guardado e enviado ao servidor em reais — a conversão é só de
// exibição.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export const UYU_PADRAO = 10;

export type Moeda = 'BRL' | 'UYU';

const STORAGE_KEY = 'rincao:moeda';

const numero = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Arredonda o câmbio para 2 casas e mantém dentro de uma faixa sensata. */
export function cambioValido(valor: any): number | null {
  const n = Number(String(valor ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(1000, Math.max(0.01, Math.round(n * 100) / 100));
}

export function formatarMoeda(valorEmReais: number, moeda: Moeda, uyuPorReal = UYU_PADRAO): string {
  const v = Number(valorEmReais) || 0;
  if (moeda === 'UYU') return `$U ${numero.format(v * uyuPorReal)}`;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

type MoedaContexto = {
  moeda: Moeda;
  setMoeda: (m: Moeda) => void;
  /** Quantos pesos uruguaios vale 1 real (definido no painel). */
  uyuPorReal: number;
  setUyuPorReal: (n: number) => void;
  /** Formata um valor em reais na moeda escolhida pelo cliente. */
  fmt: (valorEmReais: number) => string;
};

const MoedaContext = createContext<MoedaContexto>({
  moeda: 'BRL',
  setMoeda: () => {},
  uyuPorReal: UYU_PADRAO,
  setUyuPorReal: () => {},
  fmt: (v: number) => formatarMoeda(v, 'BRL'),
});

export function MoedaProvider({ children }: { children: ReactNode }) {
  const [moeda, setMoedaState] = useState<Moeda>('BRL');
  const [uyuPorReal, setEstado] = useState(UYU_PADRAO);

  // Lembra a escolha do cliente entre visitas (só no navegador dele).
  useEffect(() => {
    try {
      const salvo = localStorage.getItem(STORAGE_KEY);
      if (salvo === 'BRL' || salvo === 'UYU') setMoedaState(salvo);
    } catch {}
  }, []);

  const setMoeda = useCallback((m: Moeda) => {
    setMoedaState(m);
    try {
      localStorage.setItem(STORAGE_KEY, m);
    } catch {}
  }, []);

  const setUyuPorReal = useCallback((n: number) => {
    const v = cambioValido(n);
    if (v) setEstado(v);
  }, []);

  const valor = useMemo<MoedaContexto>(
    () => ({
      moeda,
      setMoeda,
      uyuPorReal,
      setUyuPorReal,
      fmt: (v: number) => formatarMoeda(v, moeda, uyuPorReal),
    }),
    [moeda, setMoeda, uyuPorReal, setUyuPorReal],
  );

  return <MoedaContext.Provider value={valor}>{children}</MoedaContext.Provider>;
}

export const useMoeda = () => useContext(MoedaContext);
