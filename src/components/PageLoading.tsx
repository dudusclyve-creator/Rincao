'use client';
import { Loader2 } from 'lucide-react';

// Tela de espera padrão das seções do painel.
// Existe para o operador não ver "tudo zero" enquanto a primeira busca ainda
// está voltando do servidor: nenhuma seção renderiza os números antes de ter
// os dados reais na mão.
export function PageLoading({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5 flex items-center justify-center" style={{ background: '#1a1520' }}>
      <div className="text-center">
        <div className="w-11 h-11 rounded-2xl mx-auto mb-3 flex items-center justify-center" style={{ background: 'rgba(225,29,72,0.12)', border: '1px solid rgba(225,29,72,0.25)' }}>
          <Loader2 size={20} className="animate-spin" style={{ color: '#e11d48' }} />
        </div>
        <p className="text-sm font-black text-white">Carregando {title}...</p>
        <p className="text-[11px] mt-1" style={{ color: '#8a7a6a' }}>{hint || 'Buscando os dados mais recentes'}</p>
        <div className="mt-4 space-y-2 w-56 mx-auto">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-2.5 rounded-full animate-pulse" style={{ background: 'rgba(255,255,255,0.05)', animationDelay: `${i * 120}ms` }} />
          ))}
        </div>
      </div>
    </div>
  );
}
