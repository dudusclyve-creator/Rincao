'use client';
// Mapa do ponto exato da entrega (Leaflet + OpenStreetMap, sem chave de API).
//
// O cliente toca no mapa para marcar a entrada do prédio; as coordenadas vão
// junto do pedido ("GPS lat,lng") e o motoboy abre direto no Google Maps.
// Carregado só no navegador (dynamic import), então não pesa no primeiro load.
import { useCallback, useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type { Map as LeafletMap, Marker as LeafletMarker, LeafletMouseEvent } from 'leaflet';
import { MapPin } from 'lucide-react';

export type Coords = { lat: number; lng: number };

// Centro de referência: Santana do Livramento/RS. Usado só quando o endereço
// ainda não foi encontrado no mapa.
const DEFAULT_CENTER: Coords = { lat: -30.8908, lng: -55.5328 };

type Props = {
  address?: string;
  value?: Coords | null;
  onChange: (c: Coords) => void;
  height?: number;
  /** Partes do endereço (quando disponíveis) ajudam a busca a ignorar o bairro. */
  street?: string;
  number?: string;
  district?: string;
  city?: string;
  /** abre direto no cartão ampliado */
  startExpanded?: boolean;
  /** avisa quando o cliente fecha o cartão, para o pai desmontar o mapa */
  onCollapse?: () => void;
};

type AddressParts = { street: string; number: string; district: string; city: string };

type GeocodeHit = { coords: Coords; exact: boolean; score: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const stripAccents = (s: string) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// remove acentos e cedilha mantendo o resto do texto (usado na consulta ao mapa)
const deaccent = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// "Rua X, 123 - Complemento - Bairro, Cidade"
function parseAddress(address: string): AddressParts {
  const clean = String(address || '').trim();
  if (!clean) return { street: '', number: '', district: '', city: '' };
  const chunks = clean.split(', ');
  const city = chunks.length > 1 ? chunks[chunks.length - 1].trim() : '';
  let rest = chunks.length > 1 ? chunks.slice(0, -1).join(', ') : chunks[0];
  let district = '';
  const dash = rest.lastIndexOf(' - ');
  if (dash > -1) {
    district = rest.slice(dash + 3).trim();
    rest = rest.slice(0, dash).trim();
  }
  const comma = rest.indexOf(', ');
  return {
    street: comma > -1 ? rest.slice(0, comma).trim() : rest.trim(),
    number: comma > -1 ? rest.slice(comma + 2).trim() : '',
    district,
    city,
  };
}

function streetSimilarity(road: string, street: string) {
  const a = stripAccents(road);
  const b = stripAccents(street);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.includes(b) || b.includes(a)) return 85;
  const ta = new Set(a.split(' ').filter((w) => w.length > 2));
  const tb = new Set(b.split(' ').filter((w) => w.length > 2));
  if (!tb.size) return 0;
  let hit = 0;
  tb.forEach((t) => { if (ta.has(t)) hit += 1; });
  return Math.round((hit / tb.size) * 70);
}

// Dá prioridade para o nome da rua e para o número; o bairro só desempata.
function scoreHit(hit: any, parts: AddressParts) {
  const a = hit?.address || {};
  const road = a.road || a.pedestrian || a.footway || a.path || a.residential || '';
  const sim = streetSimilarity(road, parts.street);
  if (sim < 40) return null;

  const wanted = String(parts.number || '').replace(/\D/g, '');
  const found = String(a.house_number || '').replace(/\D/g, '');
  let exact = false;
  let numberScore = 0;
  if (wanted && found) {
    if (wanted === found) {
      exact = true;
      numberScore = 60;
    } else {
      const diff = Math.abs(Number(wanted) - Number(found));
      numberScore = Number.isFinite(diff) ? Math.max(0, 50 - Math.min(50, diff)) : 0;
    }
  }

  const city = stripAccents(parts.city);
  const hitCity = stripAccents([a.city, a.town, a.village, a.municipality].filter(Boolean).join(' '));
  const cityScore = city && hitCity.includes(city) ? 20 : 0;

  const district = stripAccents(parts.district);
  const hitDistrict = stripAccents([a.suburb, a.neighbourhood, a.city_district, a.district].filter(Boolean).join(' '));
  const districtScore = district && hitDistrict.includes(district) ? 6 : 0;

  const typeScore = exact ? 12 : found ? 6 : 0;
  return { score: sim + numberScore + cityScore + districtScore + typeScore, exact };
}

function pickBest(list: any[], parts: AddressParts): GeocodeHit | null {
  let best: GeocodeHit | null = null;
  for (const hit of list) {
    const scored = scoreHit(hit, parts);
    if (!scored) continue;
    const lat = Number(hit.lat);
    const lng = Number(hit.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (!best || scored.score > best.score) {
      best = {
        coords: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
        exact: scored.exact,
        score: scored.score,
      };
    }
  }
  return best;
}

// Da consulta mais específica para a mais ampla: o bairro nunca é obrigatório.
function buildQueries(parts: AddressParts, address: string) {
  const list: string[] = [];
  const push = (q: string) => {
    const v = deaccent(String(q || '').trim());
    if (v && !list.some((x) => x.toLowerCase() === v.toLowerCase())) list.push(v);
  };
  push(address);
  if (parts.street) {
    if (parts.number && parts.city) push(`${parts.street}, ${parts.number}, ${parts.city}`);
    if (parts.city) push(`${parts.street}, ${parts.city}`);
    if (!parts.city) push(parts.street);
  }
  return list.slice(0, 3);
}

export default function MapPinPicker({ address = '', value = null, onChange, height = 150, street, number, district, city, startExpanded = false, onCollapse }: Props) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const LRef = useRef<any>(null);
  const iconRef = useRef<any>(null);
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);
  const cacheRef = useRef<Map<string, GeocodeHit | null>>(new Map());
  const lastQueryRef = useRef<string | null>(null);
  const hadValueAtMountRef = useRef(!!value);
  const [status, setStatus] = useState<'idle' | 'loading' | 'found' | 'approx' | 'notfound' | 'error'>('idle');
  const [locating, setLocating] = useState(false);
  const [expanded, setExpanded] = useState(!!startExpanded);
  const expandedRef = useRef(!!startExpanded);
  const wasExpandedRef = useRef(!!startExpanded);
  const onCollapseRef = useRef(onCollapse);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => { valueRef.current = value; }, [value]);
  useEffect(() => { expandedRef.current = expanded; }, [expanded]);
  useEffect(() => { onCollapseRef.current = onCollapse; }, [onCollapse]);
  useEffect(() => {
    if (wasExpandedRef.current && !expanded) onCollapseRef.current?.();
    wasExpandedRef.current = expanded;
  }, [expanded]);

  // Ao ampliar/recolher o container muda de tamanho: o Leaflet recalcula e
  // recentraliza o pino. Também trava o scroll do fundo.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const map = mapRef.current;
      if (!map) return;
      map.invalidateSize();
      const v = valueRef.current;
      if (v) map.panTo([v.lat, v.lng]);
    }, 180);
    let prevOverflow = '';
    if (expanded) {
      prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    document.body.classList.toggle('map-expanded', expanded);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false); };
    if (expanded) window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      if (expanded) document.body.style.overflow = prevOverflow;
      document.body.classList.remove('map-expanded');
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  const placePin = useCallback((c: Coords, fly = false) => {
    const map = mapRef.current;
    const L = LRef.current;
    const icon = iconRef.current;
    if (!map || !L || !icon) return;
    if (!markerRef.current) {
      const marker = L.marker([c.lat, c.lng], { icon, draggable: true, autoPan: true }).addTo(map);
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        const next = { lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) };
        onChangeRef.current(next);
        setStatus('found');
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLatLng([c.lat, c.lng]);
    }
    if (fly) map.flyTo([c.lat, c.lng], 17, { duration: 0.6 });
    else map.panTo([c.lat, c.lng]);
  }, []);

  // Cria o mapa (Leaflet só roda no navegador).
  useEffect(() => {
    let alive = true;
    let map: LeafletMap | null = null;
    (async () => {
      const L = (await import('leaflet')).default;
      if (!alive || !boxRef.current) return;
      LRef.current = L;
      const start = valueRef.current || DEFAULT_CENTER;
      map = L.map(boxRef.current, {
        center: [start.lat, start.lng],
        zoom: valueRef.current ? 17 : 15,
        scrollWheelZoom: false,
        zoomControl: true,
      });
      mapRef.current = map;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);
      iconRef.current = L.divIcon({
        className: 'map-pin-picker',
        html: '<div class="map-pin"><span class="map-pin-halo"></span><span class="map-pin-body"><i></i></span></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 22],
      });
      map.on('click', (e: LeafletMouseEvent) => {
        // No mapa pequeno o toque só amplia (não move o pino sem querer).
        // No ampliado, tocar marca o ponto.
        if (!expandedRef.current) { setExpanded(true); return; }
        const next = { lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) };
        placePin(next);
        onChangeRef.current(next);
        setStatus('found');
      });
      if (valueRef.current) placePin(valueRef.current);
      await sleep(80);
      if (alive) map.invalidateSize();
    })();
    return () => {
      alive = false;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [placePin]);

  // Quando o pai define/limpa a coordenada (busca do endereço, localização).
  useEffect(() => {
    if (value) placePin(value);
  }, [value?.lat, value?.lng, placePin]);

  // Busca o endereço no OpenStreetMap/Nominatim (sem chave). Tenta do mais
  // específico ao mais amplo e prioriza rua + número; se achar só a rua,
  // marca como aproximado e o cliente arrasta o pino até a entrada.
  // Roda de novo sempre que rua/número/bairro/cidade mudam (ex.: ao digitar o
  // número da casa o pino vai para o ponto exato), mas preserva o ponto que o
  // cliente já tinha salvo/ajustado quando nada mudou.
  useEffect(() => {
    const parsed = parseAddress(address);
    const parts: AddressParts = {
      street: String(street || parsed.street || '').trim(),
      number: String(number || parsed.number || '').trim(),
      district: String(district || parsed.district || '').trim(),
      city: String(city || parsed.city || '').trim(),
    };
    const q = String(address || '').trim();
    if (!parts.street) return;

    // chave só com as partes: complemento e outros textos não forçam nova busca
    const queryKey = [parts.street, parts.number, parts.district, parts.city]
      .map((v) => stripAccents(v))
      .join('|');
    if (lastQueryRef.current === null) {
      lastQueryRef.current = queryKey;
      // ponto já salvo: mantém o ajuste do cliente
      if (hadValueAtMountRef.current) return;
    } else {
      if (lastQueryRef.current === queryKey) return;
      lastQueryRef.current = queryKey;
    }

    const cacheKey = queryKey || stripAccents(q) || stripAccents(parts.street);
    const cached = cacheRef.current.get(cacheKey);
    if (cached !== undefined) {
      if (cached) { setStatus(cached.exact ? 'found' : 'approx'); onChangeRef.current(cached.coords); }
      else setStatus('notfound');
      return;
    }

    let alive = true;
    const t = window.setTimeout(async () => {
      setStatus('loading');
      const queries = buildQueries(parts, q);
      let best: GeocodeHit | null = null;
      try {
        for (let i = 0; i < queries.length; i++) {
          if (!alive) return;
          // viewbox em volta de Sant'Ana do Livramento: aproxima resultados
          // daqui sem impedir endereços de outras cidades (bounded=0)
          const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=br,uy&viewbox=-55.65,-30.77,-55.41,-31.01&bounded=0&q=${encodeURIComponent(queries[i])}`;
          const res = await fetch(url, { headers: { Accept: 'application/json' } });
          if (!res.ok) throw new Error(String(res.status));
          const arr = await res.json();
          if (!alive) return;
          const picked = pickBest(Array.isArray(arr) ? arr : [], parts);
          if (picked && (!best || picked.score > best.score)) best = picked;
          if (picked?.exact) break;
          if (i < queries.length - 1) await sleep(1000);
        }
        if (!alive) return;
        if (!best) {
          cacheRef.current.set(cacheKey, null);
          setStatus('notfound');
          return;
        }
        cacheRef.current.set(cacheKey, best);
        onChangeRef.current(best.coords);
        setStatus(best.exact ? 'found' : 'approx');
      } catch {
        if (alive) setStatus('error');
      }
    }, 700);
    return () => { alive = false; window.clearTimeout(t); };
  }, [address, street, number, district, city]);

  const useMyLocation = () => {
    if (!navigator.geolocation) { setStatus('error'); return; }
    setLocating(true);
    setStatus('idle');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = { lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) };
        placePin(next, true);
        onChangeRef.current(next);
        setStatus('found');
        setLocating(false);
      },
      () => { setStatus('error'); setLocating(false); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  };

  const hint = locating ? 'Obtendo sua localização...'
    : status === 'loading' ? 'Localizando o endereço no mapa...'
    : status === 'approx' ? 'Achei a rua, mas não o número exato — arraste o pino até a entrada.'
    : status === 'notfound' ? 'Não achei a rua — toque no mapa no ponto certo.'
    : status === 'error' ? 'Não consegui localizar — toque no mapa no ponto certo.'
    : expanded
      ? (status === 'found' ? 'Arraste o pino até a entrada exata.' : 'Toque no mapa ou arraste o pino até a entrada.')
      : (status === 'found' ? 'Ponto marcado. Toque no mapa para ampliar e ajustar.' : 'Toque no mapa para ampliar e marcar o ponto.');

  return (
    <div className={expanded ? 'fixed inset-0 z-[95] flex items-end sm:items-center justify-center sm:p-6' : 'relative'}>
      {expanded && (
        <button
          type="button"
          aria-label="Fechar mapa"
          onClick={() => setExpanded(false)}
          className="absolute inset-0 w-full h-full cursor-default"
          style={{ background: 'rgba(0,0,0,0.66)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
        />
      )}

      <div
        className={expanded
          ? 'map-expand-in relative w-full sm:max-w-[520px] rounded-t-3xl sm:rounded-3xl flex flex-col p-3.5 sm:p-4'
          : 'relative w-full'}
        style={expanded
          ? {
              background: '#0b0b0b',
              border: '1px solid rgba(255,255,255,0.14)',
              boxShadow: '0 26px 70px rgba(0,0,0,0.6)',
              height: 'min(60dvh, 500px)',
              paddingBottom: 'calc(0.875rem + env(safe-area-inset-bottom))',
            }
          : undefined}
      >
        <div className={expanded ? 'flex items-center justify-between gap-3 mb-2.5 shrink-0' : 'hidden'}>
          <div className="min-w-0">
            <p className="text-[9px] font-black uppercase tracking-[0.18em]" style={{ color: 'rgba(255,255,255,0.45)' }}>Ponto de entrega</p>
            <p className="text-[12px] font-bold truncate" style={{ color: '#f5f5f5' }}>{address || 'Arraste o pino até a entrada'}</p>
          </div>
          <button type="button" onClick={() => setExpanded(false)} className="shrink-0 rounded-xl px-3.5 py-2 text-[12px] font-black transition-all hover:brightness-110 active:scale-95" style={{ background: '#f0e6d8', color: '#3a2010' }}>Concluir</button>
        </div>

        <div className={expanded ? 'relative rounded-xl overflow-hidden flex-1 min-h-0' : 'relative rounded-xl overflow-hidden'} style={{ border: '1px solid rgba(255,255,255,0.12)', background: '#0d0d0d' }}>
          <div ref={boxRef} className="map-dark" style={{ height: expanded ? '100%' : height }} />
          {!expanded && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              aria-label="Ampliar mapa"
              className="absolute top-2 right-2 z-[600] w-8 h-8 rounded-lg flex items-center justify-center transition-all hover:brightness-125 active:scale-95"
              style={{ background: 'rgba(0,0,0,0.55)', color: '#ffffff', border: '1px solid rgba(255,255,255,0.22)', backdropFilter: 'blur(4px)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
            </button>
          )}
        </div>

        <div className={expanded ? 'flex items-start justify-between gap-3 mt-2.5 shrink-0' : 'flex items-start justify-between gap-2 mt-1.5'}>
          <p className="text-[10px] leading-snug inline-flex items-start gap-1" style={{ color: status === 'approx' || status === 'notfound' || status === 'error' ? '#fbbf24' : 'rgba(255,255,255,0.50)' }}><MapPin size={11} className="mt-[1px] shrink-0" /> {hint}</p>
          <button type="button" onClick={useMyLocation} disabled={locating} className="shrink-0 rounded-lg px-2 py-1 text-[10px] font-bold transition-all hover:brightness-125 active:scale-95 disabled:opacity-60" style={{ background: 'rgba(255,255,255,0.08)', color: '#ffffff', border: '1px solid rgba(255,255,255,0.14)' }}>Usar minha localização</button>
        </div>
      </div>
    </div>
  );
}
