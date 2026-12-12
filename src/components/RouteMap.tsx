'use client';
import { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';
import type { Map as LeafletMap } from 'leaflet';

export type RouteCoords = { lat: number; lng: number };
export type RouteMapStop = {
  orderId: string;
  number: number;
  customerName: string;
  addressText: string;
  coords: RouteCoords | null;
  /** hora em que o entregador marcou a entrega (pino verde) */
  entregueEm?: string | null;
};

type Props = {
  origin?: RouteCoords | null;
  stops: RouteMapStop[];
  height?: number;
  /** chamado ao tocar num pino (útil para destacar a parada na lista) */
  onPick?: (orderId: string) => void;
};

const CENTER: RouteCoords = { lat: -30.8908, lng: -55.5328 };

// Mapa da rota: loja + paradas numeradas na ordem atual. A linha é reta (guia
// visual); a navegação curva fica no link do Google Maps.
export default function RouteMap({ origin = null, stops, height = 240, onPick }: Props) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const onPickRef = useRef(onPick);
  useEffect(() => { onPickRef.current = onPick; }, [onPick]);

  const pointsKey = stops.map((s) => `${s.orderId}:${s.coords ? `${s.coords.lat},${s.coords.lng}` : ''}:${s.entregueEm ? 'd' : ''}`).join('|');
  const originKey = origin ? `${origin.lat},${origin.lng}` : '';

  useEffect(() => {
    let alive = true;
    let map: LeafletMap | null = null;
    (async () => {
      const L = (await import('leaflet')).default;
      if (!alive || !boxRef.current) return;
      const pts: { coords: RouteCoords; label: string; n: string; orderId?: string; origin?: boolean; done?: boolean }[] = [];
      if (origin) pts.push({ coords: origin, label: 'Loja', n: 'L', origin: true });
      // Endereços da mesma rua caem no mesmo ponto aproximado do mapa. Sem
      // deslocar, o pino de cima esconde o outro e só um número aparece.
      const placed = new Map<string, number>();
      for (let i = 0; i < stops.length; i++) {
        const s = stops[i];
        if (!s.coords) continue;
        const key = `${s.coords.lat.toFixed(5)},${s.coords.lng.toFixed(5)}`;
        const dup = placed.get(key) || 0;
        placed.set(key, dup + 1);
        let coords = s.coords;
        if (dup > 0) {
          const ang = (dup * 137.5 * Math.PI) / 180;
          const rad = 0.00018 * Math.ceil(dup / 8);
          coords = { lat: s.coords.lat + Math.sin(ang) * rad, lng: s.coords.lng + Math.cos(ang) * rad };
        }
        pts.push({ coords, label: `${i + 1}. #${s.number} ${s.customerName}`, n: String(i + 1), orderId: s.orderId, done: !!s.entregueEm });
      }

      map = L.map(boxRef.current, { zoomControl: true, scrollWheelZoom: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);

      const line = pts.map((p) => [p.coords.lat, p.coords.lng] as [number, number]);
      // Trecho até uma parada já entregue fica cinza; o resto segue amarelo.
      for (let i = 1; i < line.length; i++) {
        const done = !!pts[i].done;
        L.polyline([line[i - 1], line[i]], {
          color: done ? '#6b7280' : '#f59e0b',
          weight: 3,
          opacity: done ? 0.7 : 0.85,
          dashArray: '7 8',
        }).addTo(map);
      }

      for (const p of pts) {
        const html = p.origin
          ? `<div style="width:24px;height:24px;border-radius:7px;background:#ffffff;color:#0a0a0a;font:900 11px/20px system-ui;text-align:center;border:2px solid #0a0a0a;box-shadow:0 4px 10px rgba(0,0,0,0.55)">L</div>`
          : p.done
            ? `<div style="width:24px;height:24px;border-radius:50%;background:#22c55e;color:#052e16;font:800 11px/20px system-ui;text-align:center;border:2px solid #ffffff;box-shadow:0 4px 10px rgba(0,0,0,0.55)">${p.n}</div>`
            : `<div style="width:24px;height:24px;border-radius:50%;background:#f59e0b;color:#111111;font:800 11px/20px system-ui;text-align:center;border:2px solid #ffffff;box-shadow:0 4px 10px rgba(0,0,0,0.55)">${p.n}</div>`;
        const icon = L.divIcon({ className: '', html, iconSize: [24, 24], iconAnchor: [12, 12] });
        const marker = L.marker([p.coords.lat, p.coords.lng], { icon, title: p.label }).addTo(map);
        if (p.orderId) marker.on('click', () => onPickRef.current?.(p.orderId as string));
      }

      if (line.length === 1) {
        map.setView(line[0], 16);
      } else if (line.length > 1) {
        map.fitBounds(L.latLngBounds(line), { padding: [28, 28], maxZoom: 16 });
      } else {
        map.setView([CENTER.lat, CENTER.lng], 14);
      }
      setTimeout(() => { if (alive) map?.invalidateSize(); }, 120);
    })();

    return () => {
      alive = false;
      map?.remove();
      map = null;
    };
    // o mapa é montado de novo quando muda a ordem ou algum ponto
  }, [pointsKey, originKey, height]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="relative rounded-xl overflow-hidden" style={{ border: '1px solid rgba(255,255,255,0.1)', background: '#0d0d0d' }}>
      <div ref={boxRef} className="map-dark" style={{ height }} />
    </div>
  );
}
