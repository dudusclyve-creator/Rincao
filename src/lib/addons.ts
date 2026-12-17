export type ChosenAddon = { name: string; price: number; qty: number };
export type PickedAddon = { name: string; price: number; qty?: number };

// maxSel vem do cadastro do grupo (ex.: "Turbinar Lanche" = 8). Sem valor
// valido, deixa o limite bem alto em vez de travar em 1.
export function addonMax(group: any): number {
  const n = Math.floor(Number(group?.maxSel));
  return Number.isFinite(n) && n > 0 ? n : 99;
}

export function groupAddonCount(list: PickedAddon[] | undefined): number {
  return (list || []).reduce((s, a) => s + Math.max(1, Number(a.qty || 1)), 0);
}

// delta +1 seleciona o adicional ou soma mais uma unidade do mesmo adicional;
// delta -1 tira uma unidade e desmarca quando chega a zero. `blocked` avisa
// quando o grupo ja atingiu o maximo de selecoes.
export function stepAddon(
  cur: PickedAddon[] | undefined,
  group: any,
  addon: PickedAddon,
  delta: number,
): { next: ChosenAddon[]; blocked: boolean } {
  const list = cur || [];
  const max = addonMax(group);
  const i = list.findIndex((x) => x.name === addon.name);
  if (delta > 0) {
    if (groupAddonCount(list) >= max) return { next: list as ChosenAddon[], blocked: true };
    if (i >= 0) {
      return {
        next: list.map((x, k) => (k === i
          ? { name: x.name, price: Number(x.price || 0), qty: Math.max(1, Number(x.qty || 1)) + delta }
          : { name: x.name, price: Number(x.price || 0), qty: Math.max(1, Number(x.qty || 1)) })),
        blocked: false,
      };
    }
    return {
      next: [
        ...list.map((x) => ({ name: x.name, price: Number(x.price || 0), qty: Math.max(1, Number(x.qty || 1)) })),
        { name: addon.name, price: Number(addon.price || 0), qty: 1 },
      ],
      blocked: false,
    };
  }
  if (i < 0) return { next: list as ChosenAddon[], blocked: false };
  const qty = Math.max(1, Number(list[i].qty || 1)) + delta;
  if (qty <= 0) {
    return {
      next: list.filter((_, k) => k !== i).map((x) => ({ name: x.name, price: Number(x.price || 0), qty: Math.max(1, Number(x.qty || 1)) })),
      blocked: false,
    };
  }
  return {
    next: list.map((x, k) => (k === i
      ? { name: x.name, price: Number(x.price || 0), qty }
      : { name: x.name, price: Number(x.price || 0), qty: Math.max(1, Number(x.qty || 1)) })),
    blocked: false,
  };
}
