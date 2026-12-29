'use client';
import { useState } from 'react';
import { validarNick, validarSenha } from '@/lib/validacao';

export default function Login() {
  const [nick, setNick] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  // validação na hora: o erro aparece no campo enquanto o usuário digita
  const [tocados, setTocados] = useState({ nick: false, password: false });
  const [focado, setFocado] = useState('');
  const tocar = (campo: 'nick' | 'password') => setTocados((t) => (t[campo] ? t : { ...t, [campo]: true }));
  const erroNick = (tocados.nick || (focado === 'nick' && nick.length > 0)) ? validarNick(nick) : '';
  const erroSenha = (tocados.password || (focado === 'password' && password.length > 0)) ? validarSenha(password) : '';
  const borda = (erro: boolean, ok: boolean) => ({
    border: `1px solid ${erro ? 'rgba(248,113,113,0.80)' : ok ? 'rgba(74,222,128,0.55)' : 'rgba(255,255,255,0.10)'}`,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setTocados({ nick: true, password: true });
    const eNick = validarNick(nick);
    if (eNick) { document.getElementById('login-nick')?.focus(); return; }
    const eSenha = validarSenha(password);
    if (eSenha) { document.getElementById('login-pass')?.focus(); return; }
    setLoading(true);
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nick: nick.trim(), password }),
      }).then((x) => x.json());
      if (r.ok) location.href = '/admin';
      else setErr(r.error || 'Nick ou senha inválidos');
    } catch { setErr('Erro de conexão'); }
    setLoading(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: '#0f0c14' }}>
      <form onSubmit={handleSubmit} className="w-full max-w-sm" style={{ animation: 'slideUp 0.5s ease' }}>
        <div className="rounded-2xl p-8" style={{ background: '#1a1520', border: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)' }}>
              <span className="text-white text-lg font-black">R</span>
            </div>
            <div>
              <h1 className="text-lg font-black text-white">Rincão <span style={{ color: '#e11d48' }}>Gestor</span></h1>
              <p className="text-[10px] text-gray-500">Acesso administrativo</p>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Nick</label>
              <input
                id="login-nick"
                className="input w-full"
                style={borda(!!erroNick, !!nick.trim() && !erroNick)}
                aria-invalid={!!erroNick}
                value={nick}
                onChange={(e) => setNick(e.target.value)}
                onFocus={() => setFocado('nick')}
                onBlur={() => { setFocado(''); tocar('nick'); }}
                placeholder="seu nick"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
                spellCheck={false}
                required
                autoFocus
              />
              {erroNick
                ? <p className="text-[10px] mt-1.5" style={{ color: '#fca5a5' }}>{erroNick}</p>
                : <p className="text-[9px] text-gray-600 mt-1">Entre com o nick cadastrado na equipe — não precisa de e-mail.</p>}
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1 block">Senha</label>
              <input
                id="login-pass"
                className="input w-full"
                style={borda(!!erroSenha, password.length > 0 && !erroSenha)}
                aria-invalid={!!erroSenha}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={() => setFocado('password')}
                onBlur={() => { setFocado(''); tocar('password'); }}
                placeholder="••••••"
                autoComplete="current-password"
                required
              />
              {erroSenha && <p className="text-[10px] mt-1.5" style={{ color: '#fca5a5' }}>{erroSenha}</p>}
            </div>
          </div>

          {err && (
            <div className="mt-3 px-3 py-2 rounded-lg text-[11px] font-medium" style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.2)' }}>
              {err}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-5 py-2.5 rounded-xl text-[13px] font-bold text-white transition-all duration-200 disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg, #e11d48, #be123c)', boxShadow: '0 4px 16px rgba(225,29,72,0.3)' }}>
            {loading ? 'Entrando...' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  );
}
