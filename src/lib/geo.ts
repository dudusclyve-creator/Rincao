import { prisma } from '@/lib/db';
import { parseAddress, type AddressZone, type ParsedAddress } from '@/lib/address';

// Geocodificação do endereço de entrega para o montador de rota.
// Regras do Nominatim (gratuito): 1 chamada por segundo, identificação no
// User-Agent e cache obrigatório. O cache fica na tabela Setting (chave
// geoCache), então a rota do dia não repete consulta e funciona sem internet
// para os endereços já vistos.

export type Coords = { lat: number; lng: number };
export type GeoHit = { coords: Coords; exact: boolean };

const CACHE_KEY = 'geoCache';
const CACHE_MAX = 1200;
// versão do cache: endereço "não encontrado" gravado por uma busca antiga (sem
// o recurso de cair para o bairro) é ignorado e consultado de novo
const CACHE_VERSION = 2;
const NEGATIVE_TTL = 24 * 60 * 60 * 1000;
const USER_AGENT = 'RincaoLanches/1.0 (cardapio; rota de entrega)';
// Centro de Sant'Ana do Livramento, usado só para aproximar a busca.
const VIEWBOX = '-55.65,-30.77,-55.41,-31.01';

// Guarda o ponto achado ou só o "não achei" (sem coords), sempre com a data
// para o cache antigo ser descartado quando encher.
type CacheEntry = { coords?: Coords; exact?: boolean; at: number; v?: number };
type CacheMap = Record<string, CacheEntry>;

let lastCall = 0;
// Cache em memória por alguns segundos: a montagem da rota consulta o cache
// uma vez por parada e, no banco remoto, cada leitura custa ~0,7 s. O TTL curto
// evita 9 idas ao banco na mesma abertura sem deixar o dado velho por muito tempo.
let cacheMemo: { at: number; data: CacheMap } | null = null;
const CACHE_MEMO_MS = 30000;

const dig = (s: any) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function readCache(): Promise<CacheMap> {
  if (cacheMemo && Date.now() - cacheMemo.at < CACHE_MEMO_MS) return cacheMemo.data;
  try {
    const row = await prisma.setting.findUnique({ where: { key: CACHE_KEY } });
    const data = row ? JSON.parse(row.value) : {};
    const parsed = data && typeof data === 'object' ? data : {};
    cacheMemo = { at: Date.now(), data: parsed };
    return parsed;
  } catch {
    return {};
  }
}

async function writeCache(cache: CacheMap) {
  const keys = Object.keys(cache);
  if (keys.length > CACHE_MAX) {
    keys
      .sort((a, b) => Number((cache[b] as any)?.at || 0) - Number((cache[a] as any)?.at || 0))
      .slice(CACHE_MAX)
      .forEach((k) => delete cache[k]);
  }
  const value = JSON.stringify(cache);
  await prisma.setting.upsert({
    where: { key: CACHE_KEY },
    update: { value },
    create: { key: CACHE_KEY, value },
  });
  cacheMemo = { at: Date.now(), data: cache };
}

// rua sem número/no final (o parser às vezes deixa o número colado no nome:
// "Clementino fernandes de castro 165") — número não existe no mapa
const streetName = (s: string) => String(s || '').replace(/\s+\d{1,6}[A-Za-z]?$/, '').trim();

function buildQueries(p: ParsedAddress, full: string): string[] {
  const list: string[] = [];
  const push = (q: string) => {
    const v = String(q || '').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    if (v && !list.some((x) => x.toLowerCase() === v.toLowerCase())) list.push(v);
  };
  const rua = streetName(p.street);
  if (!p.street) {
    push(full);
  } else {
    if (p.number && p.city) push(`${rua}, ${p.number}, ${p.city}`);
    if (p.city) push(`${rua}, ${p.city}`);
    if (p.district && p.city) push(`${rua}, ${p.district}, ${p.city}`);
    if (!p.city) push(rua);
  }
  return list.slice(0, 3);
}

// distância de edição curta, só para aceitar erro de digitação no nome da rua
// ("Artur"/"Arthur", "Dorneles"/"Dornelles", "Miquel"/"Miguel")
function dist1(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const [s, t] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let erros = 0;
  while (i < s.length && j < t.length) {
    if (s[i] === t[j]) { i += 1; j += 1; continue; }
    erros += 1;
    if (erros > 1) return false;
    if (s.length === t.length) { i += 1; j += 1; } else { j += 1; }
  }
  return true;
}

function streetScore(road: string, street: string) {
  const a = dig(road);
  const b = dig(street);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.includes(b) || b.includes(a)) return 85;
  const ta = new Set(a.split(' ').filter((w) => w.length > 2));
  const tb = new Set(b.split(' ').filter((w) => w.length > 2));
  if (!tb.size) return 0;
  let hit = 0;
  tb.forEach((t) => {
    for (const x of ta) {
      if (t === x || (t.length >= 4 && x.length >= 4 && (t.includes(x) || x.includes(t) || dist1(t, x)))) {
        hit += 1;
        break;
      }
    }
  });
  return Math.round((hit / tb.size) * 70);
}

// Escolhe o resultado com a rua certa e, quando dá, o número exato.
function pickBest(list: any[], p: ParsedAddress): GeoHit | null {
  let best: { hit: GeoHit; score: number } | null = null;
  for (const item of list) {
    const a = item?.address || {};
    const road = a.road || a.pedestrian || a.footway || a.path || a.residential || '';
    const sim = streetScore(road, p.street);
    if (sim < 40) continue;
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const wanted = String(p.number || '').replace(/\D/g, '');
    const found = String(a.house_number || '').replace(/\D/g, '');
    const exact = !!wanted && !!found && wanted === found;
    let score = sim;
    if (exact) score += 60;
    else if (found) score += 10;
    const city = dig(p.city);
    const hitCity = dig([a.city, a.town, a.village, a.municipality].filter(Boolean).join(' '));
    if (city && hitCity.includes(city)) score += 20;
    const hit: GeoHit = { coords: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }, exact };
    if (!best || score > best.score) best = { hit, score };
  }
  return best?.hit || null;
}

async function searchNominatim(query: string): Promise<any[]> {
  // 1 chamada por segundo no máximo, contando entre requisições do servidor.
  const wait = Math.max(0, 1100 - (Date.now() - lastCall));
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=br,uy&viewbox=${VIEWBOX}&bounded=0&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

// O Nominatim (OpenStreetMap) não tem boa parte das ruas de Livramento — a rua
// existe, mas não está mapeada, e a parada fica sem ponto. O geocodificador da
// Esri (ArcGIS World) acha essas ruas e números sem chave, então ele é tentado
// primeiro; o Nominatim continua como reserva e o bairro como último recurso.
const ARCGIS_URL = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';

async function searchArcGIS(query: string): Promise<any[]> {
  const params = new URLSearchParams({
    f: 'json',
    singleLine: query,
    maxLocations: '5',
    outFields: 'Match_addr,Addr_type,Score',
    countryCode: 'BRA',
    location: '-30.88,-55.50',
    distance: '20000',
  });
  const res = await fetch(`${ARCGIS_URL}?${params.toString()}`, { signal: AbortSignal.timeout(7000) });
  if (!res.ok) throw new Error(`arcgis ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.candidates) ? data.candidates : [];
}

function pickArcGIS(list: any[], p: ParsedAddress): GeoHit | null {
  let best: { hit: GeoHit; score: number } | null = null;
  const numero = String(p.number || '').replace(/\D/g, '');
  for (const item of list) {
    const addr = String(item?.address || '');
    if (!addr) continue;
    const sim = streetScore(addr, streetName(p.street));
    if (sim < 40) continue;
    let score = Math.min(100, Number(item.score) || 0);
    if (score < 88) continue;
    // confere o número na primeira parte do endereço (rua + número); o CEP e o
    // bairro vêm depois da vírgula e não valem como número da casa
    const linha = addr.split(',')[0] || '';
    const temNumero = !!numero && new RegExp(`\\b${numero}\\b`).test(linha);
    const outroNumero = !!numero && !temNumero && /\b\d{1,6}\b/.test(linha);
    if (outroNumero) continue; // rua certa, casa errada
    // rua sem número no mapa ainda serve como ponto aproximado
    if (!temNumero) score -= 6;
    score += sim / 10;
    const lat = Number(item?.location?.y);
    const lng = Number(item?.location?.x);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const hit: GeoHit = { coords: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }, exact: temNumero };
    if (!best || score > best.score) best = { hit, score };
  }
  return best?.hit || null;
}

async function geocodeArcGIS(p: ParsedAddress): Promise<GeoHit | null> {
  const rua = streetName(p.street);
  if (!rua) return null;
  const cidade = p.city || "Sant'Ana do Livramento";
  const base = p.number ? `${rua} ${p.number}` : rua;
  // o bairro ajuda, mas quando vem errado/escrito diferente a busca sem bairro
  // ainda acha a rua; tenta as duas formas
  const queries = [
    p.district ? `${base}, ${p.district}, ${cidade}, RS` : '',
    `${base}, ${cidade}, RS`,
  ].filter(Boolean);
  for (const q of queries) {
    try {
      const hit = pickArcGIS(await searchArcGIS(q), p);
      if (hit) return hit;
    } catch { /* tenta a próxima forma */ }
  }
  return null;
}

// Resultado de bairro/cidade: não é o endereço exato, mas serve para o mapa
// mostrar a parada e calcular a ordem. O Nominatim costuma ter o contorno do
// bairro mesmo quando a rua não está mapeada.
async function searchPlace(query: string): Promise<GeoHit | null> {
  try {
    const list = await searchNominatim(query);
    for (const item of list) {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      return { coords: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }, exact: false };
    }
  } catch { /* segue sem ponto */ }
  return null;
}

// Só lê o cache, sem chamar o Nominatim. Usado ao abrir a aba Rota, que não
// pode esperar uma consulta por parada.
export async function cachedAddress(text: string): Promise<GeoHit | null> {
  const full = String(text || '').replace(/\s+/g, ' ').trim();
  if (!full) return null;
  const key = dig(full).slice(0, 180);
  const cache = await readCache();
  const hit = key in cache ? cache[key] : null;
  return hit?.coords ? { coords: hit.coords, exact: !!hit.exact } : null;
}

// Geocodifica um texto de endereço. Usa o cache e grava o resultado (inclusive
// o "não achei", para não repetir a consulta). Devolve null quando não achou.
export async function geocodeAddress(text: string, zones?: AddressZone[]): Promise<GeoHit | null> {
  const full = String(text || '').replace(/\s+/g, ' ').trim();
  if (!full) return null;
  const key = dig(full).slice(0, 180);
  const cache = await readCache();
  const salvo = key in cache ? cache[key] : null;
  if (salvo?.coords) return { coords: salvo.coords, exact: !!salvo.exact };
  // "não achei" antigo (de antes do fallback de bairro) é ignorado; o recente
  // só vale por 24 h, porque o mapa da cidade ganha ruas novas aos poucos
  if (salvo && !salvo.coords && salvo.v === CACHE_VERSION && Date.now() - salvo.at < NEGATIVE_TTL) {
    return null;
  }

  const parsed = parseAddress(full, zones);
  let best: GeoHit | null = null;

  // 1) Esri: melhor cobertura das ruas da cidade
  best = await geocodeArcGIS(parsed);

  // 2) OpenStreetMap/Nominatim
  if (!best) {
    for (const q of buildQueries(parsed, full)) {
      let list: any[] = [];
      try {
        list = await searchNominatim(q);
      } catch {
        list = [];
      }
      const hit = pickBest(list, parsed);
      if (hit) {
        best = hit;
        if (hit.exact) break;
      }
    }
  }

  // rua não mapeada: usa o centro do bairro (ponto aproximado, não exato)
  if (!best && parsed.district) {
    const cidade = parsed.city || "Sant'Ana do Livramento";
    best = await searchPlace(`${parsed.district}, ${cidade}`);
  }

  cache[key] = best
    ? { coords: best.coords, exact: best.exact, at: Date.now(), v: CACHE_VERSION }
    : { at: Date.now(), v: CACHE_VERSION };
  try { await writeCache(cache); } catch { /* cache é só otimização */ }
  return best;
}

// Coordenada da loja (origem da rota). Fica em Setting (storeCoords) para não
// depender de migração e para o entregador não precisar esperar a busca.
export async function getStoreCoords(): Promise<Coords | null> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: 'storeCoords' } });
    if (row?.value) {
      const [lat, lng] = String(row.value).split(',').map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
  } catch { /* sem banco agora */ }
  return null;
}

// Ponto real da loja (Rincão Lanches, Av. Dom Pedro II, 1694). O Nominatim
// acha essa avenida em vários trechos e escolhe o errado, por isso a Setting
// storeCoords manda; este ponto é o último recurso se a Setting for apagada.
const STORE_POINT: Coords = { lat: -30.873403, lng: -55.505774 };

export async function findStoreCoords(): Promise<Coords | null> {
  const cached = await getStoreCoords();
  if (cached) return cached;
  const restaurant = await prisma.restaurant.findUnique({ where: { id: 'single' }, select: { address: true } });
  const address = String(restaurant?.address || '').trim();
  if (!address) return STORE_POINT;
  const hit = await geocodeAddress(address);
  // resultado muito longe do ponto conhecido = a busca pegou outro trecho da
  // avenida; a rota precisa sair do lugar certo
  if (!hit || distanceKm(hit.coords, STORE_POINT) > 0.8) return STORE_POINT;
  const value = `${hit.coords.lat},${hit.coords.lng}`;
  await prisma.setting.upsert({
    where: { key: 'storeCoords' },
    update: { value },
    create: { key: 'storeCoords', value },
  });
  return hit.coords;
}

// Distância em km (linha reta). Serve só para sugerir a ordem das paradas.
export function distanceKm(a: Coords, b: Coords): number {
  const R = 6371;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Ordem por vizinho mais próximo, saindo da loja. Paradas sem coordenada vão
// para o fim, na ordem em que chegaram.
export function nearestOrder<T extends { coords: Coords | null }>(stops: T[], origin: Coords | null): T[] {
  const pool = stops.filter((s) => s.coords);
  const semPonto = stops.filter((s) => !s.coords);
  const out: T[] = [];
  let cur = origin || pool[0]?.coords || null;
  if (!origin && pool.length) {
    out.push(pool.shift() as T);
    cur = out[0].coords as Coords;
  }
  while (pool.length) {
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < pool.length; i++) {
      const d = cur ? distanceKm(cur, pool[i].coords as Coords) : 0;
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    const next = pool.splice(bestIdx, 1)[0];
    out.push(next);
    cur = next.coords as Coords;
  }
  return [...out, ...semPonto];
}
