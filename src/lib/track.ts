import crypto from 'crypto';

// Link publico de acompanhamento do pedido. O cliente abre sem login, mas o
// link nao pode ser adivinhado: o token e um HMAC do id do pedido. Quem tem o
// link ve o pedido; sem o token a API responde 403.
// O token precisa ser validado tanto no site quanto no app portatil. Por isso
// usamos o mesmo segredo do proxy da nota (NFE_PROXY_SECRET), que ja existe nos
// dois ambientes; TRACK_SECRET permite trocar sem mexer no restante.
const SECRET =
  process.env.TRACK_SECRET ||
  process.env.NFE_PROXY_SECRET ||
  process.env.JWT_SECRET ||
  'rincao-track-dev';

export function makeTrackToken(orderId: string): string {
  return crypto.createHmac('sha256', SECRET).update(`order:${orderId}`).digest('hex').slice(0, 40);
}

export function checkTrackToken(orderId: string, token?: string | null): boolean {
  try {
    const expected = Buffer.from(makeTrackToken(orderId));
    const received = Buffer.from(String(token || ''));
    return expected.length === received.length && crypto.timingSafeEqual(expected, received);
  } catch {
    return false;
  }
}

// Caminho relativo: funciona no site, no app portatil e em qualquer dominio.
export function trackUrl(orderId: string): string {
  return `/pedido/${orderId}?t=${makeTrackToken(orderId)}`;
}
