'use client';

// Escolha da moeda dos preços no cardápio. As bandeiras são desenhadas em SVG
// (nada de emoji): Brasil e Uruguai, os dois lados da loja.

import type { ReactNode } from 'react';
import { useMoeda, type Moeda } from '@/lib/moeda';

export function BandeiraBrasil() {
  return (
    <svg viewBox="0 0 28 20" className="w-[18px] h-[13px] shrink-0" aria-hidden focusable="false">
      <rect width="28" height="20" rx="2.5" fill="#009c3b" />
      <path d="M14 3.2 25.2 10 14 16.8 2.8 10z" fill="#ffdf00" />
      <circle cx="14" cy="10" r="4.1" fill="#002776" />
      <path d="M10 9.3c2.7 1.1 5.6 1.1 7.9.4" stroke="#ffffff" strokeWidth="1.1" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function BandeiraUruguai() {
  // 9 faixas (5 brancas e 4 azuis) + cantão branco com o sol.
  const faixas = [2.22, 6.66, 11.1, 15.54];
  return (
    <svg viewBox="0 0 28 20" className="w-[18px] h-[13px] shrink-0" aria-hidden focusable="false">
      <rect width="28" height="20" rx="2.5" fill="#ffffff" />
      {faixas.map((y) => (
        <rect key={y} y={y} width="28" height="2.22" fill="#0038a8" />
      ))}
      <rect width="12" height="11.1" rx="1" fill="#ffffff" />
      <circle cx="6" cy="5.55" r="2.4" fill="#fcd116" />
      <circle cx="6" cy="5.55" r="1.15" fill="#7a5900" />
      <g stroke="#fcd116" strokeWidth="0.7" strokeLinecap="round">
        <path d="M6 1.1v1.1M6 8.9v1.1M1.5 5.55h1.1M9.4 5.55h1.1M2.8 2.4l.8.8M8.4 8l.8.8M9.2 2.4l-.8.8M3.6 8l-.8.8" />
      </g>
    </svg>
  );
}

const OPCOES: { id: Moeda; sigla: string; nome: string; bandeira: ReactNode }[] = [
  { id: 'BRL', sigla: 'R$', nome: 'Real', bandeira: <BandeiraBrasil /> },
  { id: 'UYU', sigla: '$U', nome: 'Pesos', bandeira: <BandeiraUruguai /> },
];

export default function MoedaSelector() {
  const { moeda, setMoeda, uyuPorReal } = useMoeda();

  return (
    <div
      role="group"
      aria-label="Moeda dos preços"
      className="inline-flex items-center gap-1 rounded-full p-1 shrink-0"
      style={{
        background: 'rgba(8,8,8,0.62)',
        border: '1px solid rgba(255,255,255,0.26)',
        boxShadow: '0 6px 18px rgba(0,0,0,0.40), inset 0 1px 0 rgba(255,255,255,0.12)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
      }}
    >
      {OPCOES.map((o) => {
        const ativo = moeda === o.id;
        const titulo = o.id === 'BRL'
          ? 'Mostrar os preços em reais'
          : `Mostrar os preços em pesos uruguaios (1 R$ = ${uyuPorReal} $U)`;
        return (
          <button
            key={o.id}
            type="button"
            onClick={() => setMoeda(o.id)}
            aria-pressed={ativo}
            title={titulo}
            className="inline-flex items-center gap-1.5 rounded-full pl-1.5 pr-2.5 py-1.5 text-[11px] font-black leading-none transition-all duration-200 hover:brightness-110 active:scale-95"
            style={ativo
              ? { background: '#ffffff', color: '#0a0a0a', boxShadow: '0 2px 12px rgba(255,255,255,0.30)' }
              : { color: 'rgba(255,255,255,0.82)' }}
          >
            {o.bandeira}
            <span className="hidden sm:inline">{o.nome}</span>
            <span className="sm:hidden">{o.sigla}</span>
          </button>
        );
      })}
    </div>
  );
}
