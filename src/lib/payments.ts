// Formas de pagamento do pedido: "pix:20,dinheiro:30" ->
// [{method:'pix',amount:20},{method:'dinheiro',amount:30}]
// Forma simples ("pix") -> [{method:'pix',amount:total}]
// A soma sempre fecha com o total: a diferenca (para mais ou para menos) e
// ajustada nas ultimas parcelas, sem deixar nenhuma negativa.
export function parsePayments(payment: string, total: number): { method: string; amount: number }[] {
  const raw = String(payment || 'pix');
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const parsed: { method: string; amount: number }[] = [];
  for (const p of parts) {
    const i = p.lastIndexOf(':');
    if (i > 0) {
      const amount = Number(p.slice(i + 1));
      if (Number.isFinite(amount) && amount > 0) { parsed.push({ method: p.slice(0, i), amount: Math.round(amount * 100) / 100 }); continue; }
    }
    parsed.push({ method: p, amount: 0 });
  }
  if (parsed.length === 0) return [{ method: 'pix', amount: total }];
  if (parsed.every((x) => x.amount === 0)) return [{ method: parsed[0].method, amount: total }];
  const sum = parsed.reduce((s, x) => s + x.amount, 0);
  let diff = Math.round((total - sum) * 100) / 100;
  if (diff < 0) {
    // remove a diferenca das ultimas parcelas sem deixar nenhuma negativa
    for (let i = parsed.length - 1; i >= 0 && diff < -0.005; i--) {
      const take = Math.min(parsed[i].amount, Math.round(-diff * 100) / 100);
      parsed[i].amount = Math.round((parsed[i].amount - take) * 100) / 100;
      diff = Math.round((diff + take) * 100) / 100;
    }
  } else if (diff > 0.005 && parsed.length) {
    parsed[parsed.length - 1].amount = Math.round((parsed[parsed.length - 1].amount + diff) * 100) / 100;
  }
  return parsed.filter((x) => x.amount > 0);
}

// Quanto do pedido e PIX (0 quando nao tem parte em PIX)
export function pixPartOf(payment: string, total: number): number {
  const pix = parsePayments(payment, total)
    .filter((p) => p.method === 'pix')
    .reduce((s, p) => s + p.amount, 0);
  return Math.round(pix * 100) / 100;
}
