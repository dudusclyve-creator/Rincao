'use client';
import { useEffect, useState } from 'react';
import { Settings, Save, Clock, MapPin, Phone, Printer, QrCode, Truck, Store, Globe, Power, CreditCard, CheckCircle2, AlertTriangle, Coins, Bell } from 'lucide-react';
import { printReceiptText, playNotificationSound, showToast } from '@/lib/utils';

const DAYS = [
  { key: 'dom', label: 'Dom' }, { key: 'seg', label: 'Seg' }, { key: 'ter', label: 'Ter' },
  { key: 'qua', label: 'Qua' }, { key: 'qui', label: 'Qui' }, { key: 'sex', label: 'Sex' }, { key: 'sab', label: 'Sáb' },
];

export default function Config() {
  const [r, setR] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [mpAccessToken, setMpAccessToken] = useState('');
  const [mpEnabled, setMpEnabled] = useState(false);
  const [mpSaving, setMpSaving] = useState(false);
  const [mpTesting, setMpTesting] = useState(false);
  const [mpMsg, setMpMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/settings').then((x) => x.json()).then((d) => {
      setR(d);
      setMpEnabled(!!d.pixEnabled);
      if (d.mpAccount) setMpMsg({ kind: 'ok', text: `Conta conectada: ${d.mpAccount}` });
    });
  }, []);

  const set = (k: string, v: any) => setR({ ...r, [k]: v });

  // via curta para conferir a impressora; se ela estiver offline, o app avisa
  // e nao deixa a via presa na fila de reimpressao
  const testarImpressao = () => {
    const texto = [
      'TESTE DE IMPRESSAO',
      '',
      String(r?.name || 'Rincão Lanches'),
      new Date().toLocaleString('pt-BR'),
      '',
      'Se esta via saiu, a impressora',
      'esta pronta para os pedidos.',
    ].join('\n');
    printReceiptText(texto, r?.printerWidth === '58mm' ? '58mm' : '80mm', { teste: true });
  };

  const parseHours = () => {
    try { return JSON.parse(r.hoursJson || '{}'); } catch { return {}; }
  };

  const setHour = (day: string, ranges: string[]) => {
    const h = parseHours();
    h[day] = ranges;
    set('hoursJson', JSON.stringify(h));
  };

  const addRange = (day: string) => {
    const h = parseHours();
    const cur = h[day] || [];
    h[day] = [...cur, '09:00-12:00'];
    set('hoursJson', JSON.stringify(h));
  };

  const removeRange = (day: string, idx: number) => {
    const h = parseHours();
    h[day] = (h[day] || []).filter((_: string, i: number) => i !== idx);
    set('hoursJson', JSON.stringify(h));
  };

  const updateRange = (day: string, idx: number, val: string) => {
    const h = parseHours();
    h[day] = (h[day] || []).map((r: string, i: number) => i === idx ? val : r);
    set('hoursJson', JSON.stringify(h));
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(r),
      });
      if (res.ok) setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {}
    setSaving(false);
  };

  // Mercado Pago: o token é validado no servidor antes de salvar, então o
  // painel consegue dizer se foi aceito (conta) ou recusado (motivo).
  const saveMpToken = async () => {
    const token = mpAccessToken.trim();
    if (!token) { setMpMsg({ kind: 'err', text: 'Cole o Access Token antes de salvar.' }); return; }
    setMpSaving(true);
    setMpMsg(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mpAccessToken: token, mpEnabled: true }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        setMpMsg({ kind: 'err', text: d?.error || 'O Mercado Pago recusou este token.' });
        return;
      }
      setMpAccessToken('');
      setMpEnabled(true);
      setR((prev: any) => ({ ...prev, pixConfigured: true, pixEnabled: true }));
      setMpMsg({ kind: 'ok', text: `Token aceito pelo Mercado Pago — conta: ${d?.mpAccount || 'conectada'}` });
    } catch {
      setMpMsg({ kind: 'err', text: 'Sem conexão para validar o token. Tente de novo.' });
    } finally {
      setMpSaving(false);
    }
  };

  const toggleMp = async (v: boolean) => {
    setMpEnabled(v);
    setMpMsg(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mpEnabled: v }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        setMpEnabled(!v);
        setMpMsg({ kind: 'err', text: d?.error || 'Não foi possível salvar' });
        return;
      }
      setR((prev: any) => ({ ...prev, pixEnabled: v }));
      setMpMsg({ kind: 'ok', text: v ? 'PIX automático ligado.' : 'PIX automático desligado.' });
    } catch {
      setMpEnabled(!v);
      setMpMsg({ kind: 'err', text: 'Sem conexão' });
    }
  };

  const testMp = async () => {
    setMpTesting(true);
    setMpMsg(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mpAction: 'test' }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) setMpMsg({ kind: 'err', text: d?.error || 'Token recusado pelo Mercado Pago.' });
      else setMpMsg({ kind: 'ok', text: `Conexão OK — conta: ${d?.mpAccount || 'Mercado Pago'}` });
    } catch {
      setMpMsg({ kind: 'err', text: 'Sem conexão para testar.' });
    } finally {
      setMpTesting(false);
    }
  };

  // switches de liga/desliga salvam na hora (não dependem do botão Salvar)
  const saveFlag = async (k: string, v: boolean) => {
    set(k, v);
    try {
      const res = await fetch('/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: v }) });
      if (!res.ok) throw new Error();
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch {
      set(k, !v);
    }
  };

  // taxas do cartão: salva ao sair do campo
  const saveFee = async (k: 'cardFeeCredit' | 'cardFeeDebit', raw: any) => {
    const v = Math.max(0, Number(String(raw ?? '').replace(',', '.')) || 0);
    set(k, v);
    try {
      const res = await fetch('/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: v }) });
      if (!res.ok) throw new Error();
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch {}
  };

  // cambio do peso uruguaio (quantos $U vale R$ 1): salva ao sair do campo
  const saveCambio = async (raw: any) => {
    const v = Math.min(1000, Math.max(0.01, Math.round((Number(String(raw ?? '').replace(',', '.')) || 0) * 100) / 100));
    if (!Number.isFinite(v) || v <= 0) return;
    set('uyuPorReal', v);
    try {
      const res = await fetch('/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uyuPorReal: v }) });
      if (!res.ok) throw new Error();
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch {}
  };

  if (!r) return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5" style={{ background: '#1a1520' }}>
      <div className="flex items-center gap-3 mb-5">
        <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}><Settings size={18} className="text-white" /></div>
        <div><h1 className="text-lg font-black text-white">Configurações</h1><p className="text-[10px] text-gray-500">Carregando...</p></div>
      </div>
    </div>
  );

  const hours = parseHours();

  return (
    <div className="min-h-[calc(100vh-48px)] rounded-2xl p-4 md:p-5" style={{ background: '#1a1520', color: '#f0e8e0' }}>
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>
            <Settings size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-lg font-black text-white">Configurações</h1>
            <p className="text-[10px] text-gray-500">Dados do restaurante e preferências</p>
          </div>
        </div>
        <button onClick={save} disabled={saving}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-[12px] font-bold transition-all duration-200 disabled:opacity-50"
          style={{ background: saved ? 'rgba(34,197,94,0.15)' : 'linear-gradient(135deg, #e11d48, #be123c)', color: saved ? '#22c55e' : '#fff', boxShadow: saved ? 'none' : '0 4px 16px rgba(225,29,72,0.3)' }}>
          {saving ? 'Salvando...' : saved ? '✓ Salvo!' : <><Save size={14} /> Salvar</>}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Dados do Restaurante */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 mb-3">
            <Store size={14} className="text-rose-400" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-rose-400/60">Restaurante</p>
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Nome</label>
            <input className="input w-full" value={r.name || ''} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">WhatsApp</label>
              <input className="input w-full" value={r.whatsapp || ''} onChange={(e) => set('whatsapp', e.target.value)} />
            </div>
            <div>
              <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Telefone</label>
              <input className="input w-full" value={r.phone || ''} onChange={(e) => set('phone', e.target.value)} />
            </div>
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Endereço</label>
            <input className="input w-full" value={r.address || ''} onChange={(e) => set('address', e.target.value)} />
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Chave Pix</label>
            <input className="input w-full" value={r.pixKey || ''} onChange={(e) => set('pixKey', e.target.value)} />
            <p className="text-[9px] text-gray-500 mt-1">Usada no QR de PIX manual (Pedidos) — CNPJ/CPF, telefone, e-mail ou chave aleatória.</p>
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Banner URL</label>
            <input className="input w-full" value={r.bannerUrl || ''} onChange={(e) => set('bannerUrl', e.target.value)} />
          </div>
        </div>

        {/* Delivery & Pedido */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 mb-3">
            <Truck size={14} className="text-green-400" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-green-400/60">Delivery & Pedido</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Taxa de entrega (R$)</label>
              <input className="input w-full" type="number" step="0.50" value={r.deliveryFee || ''} onChange={(e) => set('deliveryFee', Number(e.target.value))} />
            </div>
            <div>
              <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Pedido mínimo (R$)</label>
              <input className="input w-full" type="number" step="0.50" value={r.minOrder || ''} onChange={(e) => set('minOrder', Number(e.target.value))} />
            </div>
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Tempo de preparo (min)</label>
            <input className="input w-full" type="number" value={r.prepTimeMin || ''} onChange={(e) => set('prepTimeMin', Number(e.target.value))} />
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Status manual</label>
            <div className="flex gap-1">
              {[
                { v: '', label: 'Automático', icon: <Clock size={12} /> },
                { v: 'true', label: 'Aberto', icon: <Power size={12} className="text-green-500" /> },
                { v: 'false', label: 'Fechado', icon: <Power size={12} className="text-red-500" /> },
              ].map(({ v, label, icon }) => (
                <button key={v} onClick={() => set('isOpenManual', v === '' ? null : v === 'true')}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-[10px] font-bold transition-all"
                  style={{
                    background: (r.isOpenManual === null ? v === '' : String(r.isOpenManual) === v) ? 'rgba(225,29,72,0.12)' : 'rgba(255,255,255,0.03)',
                    color: (r.isOpenManual === null ? v === '' : String(r.isOpenManual) === v) ? '#f0e8e0' : '#6b7280',
                    border: (r.isOpenManual === null ? v === '' : String(r.isOpenManual) === v) ? '1px solid rgba(225,29,72,0.2)' : '1px solid transparent',
                  }}>
                  {icon} {label}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-start gap-2.5 cursor-pointer rounded-lg p-2.5 transition-all"
            style={{
              background: r.autoAccept ? 'rgba(59,130,246,0.10)' : 'rgba(255,255,255,0.03)',
              border: r.autoAccept ? '1px solid rgba(59,130,246,0.25)' : '1px solid rgba(255,255,255,0.06)',
            }}>
            <input type="checkbox" checked={!!r.autoAccept} onChange={(e) => saveFlag('autoAccept', e.target.checked)}
              className="w-4 h-4 rounded mt-0.5" style={{ accentColor: '#3b82f6' }} />
            <span className="min-w-0">
              <span className="block text-[11px] font-bold text-gray-200">Aceitar pedidos automaticamente</span>
              <span className="block text-[9px] leading-snug text-gray-500 mt-0.5">
                Pedidos do cardápio entram já como <b>confirmados</b> e vão direto pra cozinha, sem passar pela etapa “Aceitar”.
              </span>
            </span>
          </label>
        </div>

        {/* Horário de Funcionamento */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 mb-3">
            <Clock size={14} className="text-blue-400" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-blue-400/60">Horário de Funcionamento</p>
          </div>
          {DAYS.map(({ key, label }) => (
            <div key={key} className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-gray-400 w-8">{label}</span>
              <div className="flex-1 flex items-center gap-1.5 flex-wrap">
                {(hours[key] || []).map((range: string, idx: number) => (
                  <div key={idx} className="flex items-center gap-1">
                    <input className="input py-1 w-20 text-center text-[10px]" value={range.split('-')[0] || ''}
                      onChange={(e) => updateRange(key, idx, `${e.target.value}-${range.split('-')[1] || ''}`)} placeholder="09:00" />
                    <span className="text-[10px] text-gray-600">-</span>
                    <input className="input py-1 w-20 text-center text-[10px]" value={range.split('-')[1] || ''}
                      onChange={(e) => updateRange(key, idx, `${range.split('-')[0] || ''}-${e.target.value}`)} placeholder="18:00" />
                    <button onClick={() => removeRange(key, idx)} className="text-[10px] text-red-500 hover:text-red-400 px-0.5">✕</button>
                  </div>
                ))}
                <button onClick={() => addRange(key)} className="text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ color: '#3b82f6', background: 'rgba(59,130,246,0.1)' }}>+</button>
              </div>
            </div>
          ))}
          <p className="text-[9px] text-gray-600 mt-2">Deixe vazio para dia sem funcionamento. Horários que cruzam a meia-noite funcionam (ex: 22:00-02:00).</p>
        </div>

        {/* Impressora */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 mb-3">
            <Printer size={14} className="text-purple-400" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-purple-400/60">Impressora</p>
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Nome da impressora</label>
            <div className="flex gap-2">
              <input className="input flex-1 min-w-0" value={r.printerName || ''} onChange={(e) => set('printerName', e.target.value)} />
              <button type="button" onClick={testarImpressao}
                className="shrink-0 flex items-center gap-1.5 px-3 rounded-lg text-[10px] font-bold transition-all hover:brightness-110 active:scale-95"
                style={{ background: 'rgba(168,85,247,0.15)', color: '#c4b5fd', border: '1px solid rgba(168,85,247,0.3)' }}>
                <Printer size={12} /> Testar
              </button>
            </div>
            <p className="text-[9px] mt-1 text-gray-600">Precisa ser igual ao nome da impressora no Windows.</p>
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Largura</label>
            <div className="flex gap-1">
              {['58mm', '80mm'].map((w) => (
                <button key={w} onClick={() => set('printerWidth', w)}
                  className="flex-1 py-2 rounded-lg text-[11px] font-bold transition-all"
                  style={{
                    background: r.printerWidth === w ? 'rgba(168,85,247,0.15)' : 'rgba(255,255,255,0.03)',
                    color: r.printerWidth === w ? '#a855f7' : '#6b7280',
                    border: r.printerWidth === w ? '1px solid rgba(168,85,247,0.3)' : '1px solid transparent',
                  }}>
                  {w}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={!!r.printerAuto} onChange={(e) => saveFlag('printerAuto', e.target.checked)}
              className="w-4 h-4 rounded" style={{ accentColor: '#e11d48' }} />
            <span className="text-[11px] text-gray-400">Impressão automática ao receber pedido</span>
          </label>
          <p className="text-[9px] leading-snug text-gray-600">
            Imprime 2 vias assim que o pedido do cardápio chega. Funciona no app instalado (impressão silenciosa);
            no navegador use o botão Imprimir do pedido.
          </p>
          <div>
            <button type="button" onClick={() => { playNotificationSound(`teste:${Date.now()}`); showToast('Aviso de novo pedido tocado — nenhum pedido foi criado', 'success'); }}
              className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-[10px] font-bold transition-all hover:brightness-110 active:scale-95"
              style={{ background: 'rgba(168,85,247,0.15)', color: '#c4b5fd', border: '1px solid rgba(168,85,247,0.3)' }}>
              <Bell size={12} /> Testar aviso de novo pedido
            </button>
            <p className="text-[9px] mt-1 text-gray-600">Só toca o som do aviso. Não cria pedido nem ocupa numeração de comanda.</p>
          </div>
        </div>

        {/* Taxas do cartão */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 mb-3">
            <CreditCard size={14} className="text-amber-400" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400/60">Taxas do Cartão</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Crédito (%)</label>
              <input className="input w-full" inputMode="decimal" value={r.cardFeeCredit ?? ''}
                onChange={(e) => set('cardFeeCredit', e.target.value)}
                onBlur={(e) => saveFee('cardFeeCredit', e.target.value)} />
            </div>
            <div>
              <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Débito (%)</label>
              <input className="input w-full" inputMode="decimal" value={r.cardFeeDebit ?? ''}
                onChange={(e) => set('cardFeeDebit', e.target.value)}
                onBlur={(e) => saveFee('cardFeeDebit', e.target.value)} />
            </div>
          </div>
          <p className="text-[9px] leading-snug text-gray-600">
            Percentual repassado ao cliente quando ele paga no cartão. Vale no PDV, nas mesas, no cardápio e na edição de pedido.
            Coloque <b>0</b> pra não cobrar. Salva sozinho ao sair do campo.
          </p>
        </div>

        {/* Moeda: real x peso uruguaio */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 mb-3">
            <Coins size={14} className="text-sky-400" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-sky-400/60">Moeda do Cardápio</p>
          </div>
          <div>
            <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">1 Real vale quantos pesos ($U)</label>
            <input className="input w-full" inputMode="decimal" value={r.uyuPorReal ?? ''}
              onChange={(e) => set('uyuPorReal', e.target.value)}
              onBlur={(e) => saveCambio(e.target.value)} />
          </div>
          <p className="text-[9px] leading-snug text-gray-600">
            O cliente escolhe no cardápio se quer ver os preços em reais ou em pesos uruguaios. O pedido continua sendo
            gravado em reais; a conversão é só de exibição. Salva sozinho ao sair do campo.
          </p>
        </div>
      </div>

      {/* PIX automático (Mercado Pago) */}
      <div className="rounded-xl p-4 mt-4 space-y-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <QrCode size={14} className="text-emerald-400 shrink-0" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400/60 truncate">PIX automático (Mercado Pago)</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[9px] font-bold px-2 py-0.5 rounded-full" style={r.pixConfigured
              ? (mpEnabled ? { background: 'rgba(16,185,129,0.15)', color: '#34d399' } : { background: 'rgba(245,158,11,0.15)', color: '#fbbf24' })
              : { background: 'rgba(255,255,255,0.06)', color: '#9ca3af' }}>
              {r.pixConfigured ? (mpEnabled ? 'ATIVO' : 'DESLIGADO') : 'SEM TOKEN'}
            </span>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={mpEnabled} onChange={(e) => toggleMp(e.target.checked)}
                className="w-4 h-4 rounded" style={{ accentColor: '#10b981' }} />
              <span className="text-[11px] text-gray-400">{mpEnabled ? 'Ligado' : 'Desligado'}</span>
            </label>
          </div>
        </div>
        <div>
          <label className="text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Access Token de produção</label>
          <input
            className="input w-full"
            type="password"
            autoComplete="off"
            value={mpAccessToken}
            onChange={(e) => { setMpAccessToken(e.target.value); if (mpMsg?.kind === 'err') setMpMsg(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') saveMpToken(); }}
            placeholder={r.pixConfigured ? '•••••••••••• (já configurado — cole outro para trocar)' : 'Cole o Access Token do Mercado Pago'}
          />
        </div>
        <div className="flex items-center gap-2">
          <button onClick={saveMpToken} disabled={mpSaving || !mpAccessToken.trim()}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold text-white transition-all disabled:opacity-30"
            style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}>
            {mpSaving ? 'Validando no Mercado Pago...' : 'Salvar e validar token'}
          </button>
          {r.pixConfigured && (
            <button onClick={testMp} disabled={mpTesting}
              className="px-3 py-2.5 rounded-xl text-xs font-bold transition-all disabled:opacity-40"
              style={{ background: 'rgba(255,255,255,0.06)', color: '#d1d5db', border: '1px solid rgba(255,255,255,0.08)' }}>
              {mpTesting ? 'Testando...' : 'Testar conexão'}
            </button>
          )}
        </div>
        {mpMsg && (
          <div className="rounded-lg px-3 py-2 text-[11px] font-semibold leading-snug" style={mpMsg.kind === 'ok'
            ? { background: 'rgba(16,185,129,0.12)', color: '#34d399' }
            : { background: 'rgba(239,68,68,0.12)', color: '#f87171' }}>
            <span className="inline-flex items-center gap-1.5">{mpMsg.kind === 'ok' ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}{mpMsg.text}</span>
          </div>
        )}
        <p className="text-[9px] leading-snug text-gray-600">
          Gera o QR Code com o valor e confirma sozinho quando o cliente paga. Vale no cardápio (retirada e consumo no local),
          no PDV (balcão e retirada) e na <b>mesa do PDV</b> — ali o operador escolhe entre “Gerar QR Code PIX” (cliente
          escaneia na hora) e “Só finalizar o pedido” (registra a venda sem cobrança automática). Entrega e mesa do cardápio
          continuam como antes. O pedido só cai na cozinha depois da confirmação do banco e a venda entra no caixa na hora.
          O token fica salvo no banco e nunca aparece no site.
        </p>
      </div>

      {/* QR Code */}
      <div className="rounded-xl p-4 mt-4 flex items-center gap-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(59,130,246,0.12)' }}>
          <QrCode size={18} className="text-blue-400" />
        </div>
        <div className="flex-1">
          <p className="text-[11px] font-bold text-white">QR Code do Cardápio</p>
          <p className="text-[10px] text-gray-500">{typeof window !== 'undefined' ? `${location.origin}/cardapio` : '/cardapio'}</p>
        </div>
        <img src={`https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${encodeURIComponent(typeof window !== 'undefined' ? `${location.origin}/cardapio` : '')}`} alt="QR" className="rounded-lg" />
      </div>
    </div>
  );
}
