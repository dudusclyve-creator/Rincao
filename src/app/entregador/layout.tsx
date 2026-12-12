import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Minha rota | Rincão Lanches',
  robots: { index: false, follow: false },
};

export default function EntregadorLayout({ children }: { children: React.ReactNode }) {
  return children;
}
