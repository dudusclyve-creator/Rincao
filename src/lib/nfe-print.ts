import QRCode from 'qrcode';
import { BRL } from './utils';

const escapeHtml = (s: any) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
const escapeAttr = (s: any) => escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const PAY_LABEL: Record<string, string> = {
  dinheiro: 'Dinheiro', pix: 'Pix', debito: 'Cartão de débito',
  credito: 'Cartão de crédito', cartao: 'Cartão',
};

// data no fuso de Brasília (AAAA-MM-DD -> DD/MM/AAAA)
const dataBR = (v: any): string => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10).split('-').reverse().join('/');
};

// largura do DANFE na fonte normal: 576 dots / 12 dots por caractere = 48 colunas
const DANFE_COLS = 48;

// Monta o DANFE em texto puro, do mesmo jeito que uma impressora fiscal imprime.
// A linha "[[QR]]" e trocada pelo QR Code na hora de enviar para a impressora.
export function danfeTexto(o: any): string {
  const W = DANFE_COLS;
  const L: string[] = [];
  const linha = (s = '') => L.push(String(s).slice(0, W));
  const central = (s: string) => {
    const t = String(s).slice(0, W);
    linha(' '.repeat(Math.max(0, Math.floor((W - t.length) / 2))) + t);
  };
  const par = (esq: string, dir: string) => {
    const e = String(esq);
    if (!dir) { linha(e); return; }
    if (e.length + dir.length + 1 > W) { linha(e); linha(' '.repeat(Math.max(0, W - dir.length)) + dir); return; }
    linha(e + ' '.repeat(Math.max(1, W - e.length - dir.length)) + dir);
  };
  const sep = (ch = '-') => linha(ch.repeat(W));
  const quebra = (s: string, indent = '') => {
    const largura = W - indent.length;
    const palavras = String(s).split(/\s+/).filter(Boolean);
    let atual = '';
    const out: string[] = [];
    for (const p of palavras) {
      if (!atual) atual = p;
      else if ((atual + ' ' + p).length <= largura) atual += ' ' + p;
      else { out.push(indent + atual); atual = p; }
    }
    out.push(indent + atual);
    return out;
  };

  const homolog = String(o.nfeQrCode || '').split('|')[2] === '2';

  // documento do destinatario (CPF 11 ou CNPJ 14): a nota so identifica o
  // consumidor quando o documento foi informado no pedido (vai no XML como
  // <dest><CPF>/<dest><CNPJ>). O cupom precisa mostrar o mesmo documento,
  // senao o papel sai como "consumidor nao identificado".
  const docDigits = String(o.customer?.cpf || '').replace(/\D/g, '');
  const docFmt = docDigits.length === 11
    ? docDigits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
    : docDigits.length === 14
      ? docDigits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
      : '';
  const docLabel = docDigits.length === 14 ? 'CNPJ' : 'CPF';
  const consumidorNome = String(o.customer?.name || o.customerName || '').trim();
  const nomeValido = consumidorNome && !/^(pdv|cliente)$/i.test(consumidorNome);

  sep('=');
  central('DANFE NFC-e');
  quebra('Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica').forEach((l) => central(l));
  sep('=');
  if (homolog) {
    sep('*');
    central('AMBIENTE DE HOMOLOGAÇÃO');
    central('SEM VALOR FISCAL');
    sep('*');
  }
  sep();
  central('43 - EMITENTE');
  linha('SANDRA REGINA DE MENEZES PIRES');
  linha('RINCAO LANCHES');
  linha('CNPJ: 42.462.389/0001-37');
  linha('IE: 1060172256');
  quebra('AVENIDA DOM PEDRO II, 1694 - UMBU').forEach(linha);
  quebra('SANTANA DO LIVRAMENTO/RS - CEP 97577-372').forEach(linha);
  linha('Fone: (55) 98437-5004');
  sep();

  central(`#${o.nfeNumber} - DESTINATÁRIO / CONSUMIDOR`);
  if (docFmt) {
    if (nomeValido) quebra(`${docLabel === 'CNPJ' ? 'DESTINATÁRIO' : 'CONSUMIDOR'}: ${consumidorNome}`).forEach(linha);
    linha(`${docLabel}: ${docFmt}`);
  } else {
    quebra(`CONSUMIDOR NÃO IDENTIFICADO${consumidorNome ? ' - ' + consumidorNome : ''}`).forEach(linha);
  }
  const vendaDia = dataBR(o.createdAt);
  const emissaoDia = dataBR(o.nfeIssuedAt);
  if (vendaDia) linha(`Venda: ${vendaDia}`);
  if (emissaoDia) linha(`Emissao: ${emissaoDia}`);
  sep();

  for (const it of o.items || []) {
    let addons: any[] = [];
    try { addons = JSON.parse(it.addonsJson || '[]'); } catch { addons = []; }
    const au = addons.reduce((s: number, a: any) => s + (a.price || 0) * (a.qty || 1), 0);
    const g = Math.round(it.qty * ((it.unitPrice || 0) + au) * 100) / 100;
    const nome = [it.name, ...addons.map((a: any) => a.name)].join(' + ');
    par(`${it.qty}x ${nome}`, BRL(g));
  }
  if ((o.deliveryFee || 0) > 0) par('1x Taxa de entrega', BRL(o.deliveryFee));
  sep();

  par('SUBTOTAL', BRL(o.subtotal));
  if ((o.discount || 0) > 0) par('DESCONTO', '-' + BRL(o.discount));
  par('VALOR TOTAL', BRL(o.total));
  sep();

  const payStr = String(o.payment || '');
  const payTexto = payStr.includes(',')
    ? payStr.split(',').map((p) => {
        const i = p.lastIndexOf(':');
        const m = i > 0 ? p.slice(0, i) : p;
        const v = i > 0 ? Number(p.slice(i + 1)) : 0;
        return `${PAY_LABEL[m] || m} ${BRL(v)}`;
      }).join(' + ')
    : `${PAY_LABEL[payStr] || payStr || '-'}`;
  quebra(`PAGAMENTO: ${payTexto}`).forEach(linha);
  if (payStr === 'dinheiro' && o.changeFor > 0) quebra(`Troco para ${BRL(o.changeFor)}`).forEach(linha);
  sep();

  central('CONSULTA DE AUTENTICIDADE');
  const chave = String(o.nfeKey || '').replace(/\D/g, '');
  const grupos = chave.match(/.{1,4}/g) || [];
  for (let i = 0; i < grupos.length; i += 8) linha('  ' + grupos.slice(i, i + 8).join(' '));
  quebra(`Protocolo de autorização: ${o.nfeProtocol || '-'}`).forEach(linha);
  quebra('Consulte pelo QR Code ou em www.sefaz.rs.gov.br/nfce/consulta').forEach(linha);
  linha('');
  linha('[[QR]]');
  linha('');
  sep();
  central('Rincao Lanches - Obrigado pela preferência!');
  return L.join('\n');
}

export async function printDanfe(o: any) {
  try {
    const qrTexto = String(o.nfeQrCode || '');
    const qr = qrTexto
      ? await QRCode.toDataURL(qrTexto, { width: 460, margin: 1, color: { dark: '#000000', light: '#ffffff' } })
      : '';
    const homolog = (qrTexto.split('|')[2] || '') === '2';
    const rows = (o.items || [])
      .map((it: any) => {
        const addons = JSON.parse(it.addonsJson || '[]');
        const au = addons.reduce((s: number, a: any) => s + (a.price || 0) * (a.qty || 1), 0);
        const g = Math.round((it.qty * ((it.unitPrice || 0) + au)) * 100) / 100;
        const nome = [it.name, ...addons.map((a: any) => a.name)].join(' + ');
        return `<tr><td>${it.qty}x ${escapeHtml(nome)}</td><td class="r">${BRL(g)}</td></tr>`;
      })
      .join('');
    const feeRow = (o.deliveryFee || 0) > 0 ? `<tr><td>1x Taxa de entrega</td><td class="r">${BRL(o.deliveryFee)}</td></tr>` : '';
    const payMap: any = { dinheiro: 'Dinheiro', pix: 'Pix', debito: 'Cartão de débito', credito: 'Cartão de crédito', cartao: 'Cartão' };
    const chaveFmt = (o.nfeKey || '').replace(/(\d{4})(?=\d)/g, '$1 ');
    const vendaDia = dataBR(o.createdAt);
    const emissaoDia = dataBR(o.nfeIssuedAt);

    // mesmo criterio do cupom termico: mostra CPF/CNPJ do destinatario quando
    // a nota saiu identificada (o XML leva <dest><CPF> ou <dest><CNPJ>)
    const docDigits = String(o.customer?.cpf || '').replace(/\D/g, '');
    const docFmt = docDigits.length === 11
      ? docDigits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
      : docDigits.length === 14
        ? docDigits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
        : '';
    const docLabel = docDigits.length === 14 ? 'CNPJ' : 'CPF';
    const consumidorNome = String(o.customer?.name || o.customerName || '').trim();
    const nomeValido = consumidorNome && !/^(pdv|cliente)$/i.test(consumidorNome);

    // versao em texto puro (fonte normal, 48 colunas). Fica escondida: no
    // aplicativo quem imprime e a impressora termica via ESC/POS, e o processo
    // principal le justamente este bloco. No site ela nao aparece na impressao.
    const textoCupom = danfeTexto(o);

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>DANFE NFC-e #${o.nfeNumber}</title><style>
      @page { size: 80mm auto; margin: 3mm; }
      * { box-sizing: border-box; }
      body { font-family: 'Courier New', monospace; font-size: 12.5px; font-weight: bold; width: 74mm; margin: 0 auto; color: #000; }
      h1 { font-size: 15px; text-align: center; margin: 4px 0 0; }
      .c { text-align: center; } .r { text-align: right; }
      hr { border: none; border-top: 1.5px dashed #000; margin: 4px 0; }
      table { width: 100%; border-collapse: collapse; }
      td { padding: 1.5px 0; vertical-align: top; }
      .tot { font-size: 15px; font-weight: bold; }
      .qrcode { text-align: center; margin: 6px 0; }
      .qrcode img { width: 46mm; height: 46mm; }
      .chave { font-size: 10.5px; word-break: break-all; text-align: center; }
      .homolog { border: 2px solid #000; text-align: center; font-weight: bold; padding: 2px; margin: 4px 0; font-size: 11px; }
      .small { font-size: 10.5px; }
      pre.cupom { display: none; }
    </style></head><body>
      ${homolog ? '<div class="homolog">AMBIENTE DE HOMOLOGAÇÃO<br>SEM VALOR FISCAL</div>' : ''}
      <h1>DANFE NFC-e</h1>
      <div class="c small">Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</div>
      <hr>
      <div class="c"><b>43 - EMITENTE</b></div>
      <div><b>SANDRA REGINA DE MENEZES PIRES</b><br>RINCAO LANCHES<br>CNPJ: 42.462.389/0001-37<br>IE: 1060172256<br>AVENIDA DOM PEDRO II, 1694 - UMBU<br>SANTANA DO LIVRAMENTO/RS - CEP 97577-372<br>Fone: (55) 98437-5004</div>
      <hr>
      <div class="c"><b>#${o.nfeNumber} - DESTINATÁRIO / CONSUMIDOR</b></div>
      <div class="small">${docFmt
        ? `${nomeValido ? `${docLabel === 'CNPJ' ? 'DESTINATÁRIO' : 'CONSUMIDOR'}: ${escapeHtml(consumidorNome)}<br>` : ''}${docLabel}: ${docFmt}`
        : `CONSUMIDOR NÃO IDENTIFICADO${consumidorNome ? ` - ${escapeHtml(consumidorNome)}` : ''}`}</div>
      ${vendaDia || emissaoDia ? `<div class="small">${vendaDia ? `Venda: ${vendaDia}` : ''}${vendaDia && emissaoDia ? ' | ' : ''}${emissaoDia ? `Emissao: ${emissaoDia}` : ''}</div>` : ''}
      <hr>
      <table>${rows}${feeRow}</table>
      <hr>
      <table>
        <tr><td>SUBTOTAL</td><td class="r">${BRL(o.subtotal)}</td></tr>
        ${(o.discount || 0) > 0 ? `<tr><td>DESCONTO</td><td class="r">-${BRL(o.discount)}</td></tr>` : ''}
        <tr class="tot"><td>VALOR TOTAL</td><td class="r">${BRL(o.total)}</td></tr>
      </table>
      <hr>
      <div><b>PAGAMENTO:</b> ${payMap[o.payment] || escapeHtml(o.payment)}${o.payment === 'dinheiro' && o.changeFor > 0 ? ` (troco para ${BRL(o.changeFor)})` : ''}</div>
      <hr>
      <div class="c"><b>CONSULTA DE AUTENTICIDADE</b></div>
      <div class="chave">${chaveFmt}</div>
      <div class="small c">Protocolo de autorização: ${o.nfeProtocol || '-'}<br>Consulte pelo QR Code ou em www.sefaz.rs.gov.br/nfce/consulta</div>
      <div class="qrcode">${qr ? `<img id="nfe-qr" src="${qr}">` : ''}</div>
      <hr>
      <div class="small c">Rincao Lanches - Obrigado pela preferência!</div>
      <pre class="receipt cupom" id="danfe-cupom" data-fonte="1x1" data-qr="${escapeAttr(qrTexto)}">${escapeHtml(textoCupom)}</pre>
    </body></html>`;

    const w = window.open('', '_blank', 'width=420,height=720');
    // sem alert(): no app portatil a janela do sistema travava o teclado
    if (!w) return { ok: false, error: 'Permita pop-ups para imprimir o DANFE' };
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 400);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: 'Falha ao gerar o DANFE: ' + (e?.message || e) };
  }
}

// ---------- imagem do DANFE (para enviar no WhatsApp) ----------
// Gera o cupom como PNG usando o mesmo texto do DANFE térmico, com o QR Code
// desenhado no lugar do marcador [[QR]]. Serve para mandar o "print" da nota.
export async function danfeImagemBlob(o: any): Promise<Blob> {
  const linhas = danfeTexto(o).split('\n');
  const qrTexto = String(o.nfeQrCode || '');
  const qrData = qrTexto
    ? await QRCode.toDataURL(qrTexto, { width: 640, margin: 1, color: { dark: '#000000', light: '#ffffff' } })
    : '';
  const qrImg = qrData
    ? await new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('Falha ao carregar o QR Code'));
        im.src = qrData;
      })
    : null;

  const cols = 48;
  const fontSize = 20;
  const font = `bold ${fontSize}px "Courier New", monospace`;
  const metric = document.createElement('canvas').getContext('2d');
  if (!metric) throw new Error('Canvas não disponível');
  metric.font = font;
  const charW = metric.measureText('0').width;
  const padding = fontSize;
  const W = Math.ceil(cols * charW + padding * 2);
  const lineH = Math.round(fontSize * 1.3);
  const qrSize = Math.round(W * 0.6);
  const H = padding * 2 + linhas.length * lineH + (qrImg ? qrSize : 0);

  // 2x para o texto sair nítido no celular
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas não disponível');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000000';
  ctx.font = font;
  ctx.textBaseline = 'top';

  let y = padding;
  for (const linha of linhas) {
    if (linha.trim() === '[[QR]]') {
      if (qrImg) ctx.drawImage(qrImg, (W - qrSize) / 2, y, qrSize, qrSize);
      y += qrSize + lineH * 0.4;
    } else {
      ctx.fillText(linha, padding, y);
      y += lineH;
    }
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao gerar a imagem'))), 'image/png');
  });
}

export function baixarImagemBlob(blob: Blob, nome: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function baixarDanfeImagem(o: any): Promise<{ ok: boolean; erro?: string }> {
  try {
    const blob = await danfeImagemBlob(o);
    baixarImagemBlob(blob, `danfe-${o?.nfeNumber || o?.number || 'nota'}.png`);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e?.message || 'Falha ao gerar a imagem' };
  }
}

// Tenta compartilhar a imagem direto pelo menu do sistema (celular/navegador).
// No desktop/app, copia a imagem para a área de transferência e baixa uma cópia,
// para o operador colar (Ctrl+V) ou anexar no WhatsApp.
export async function compartilharDanfeImagem(
  o: any,
  texto: string
): Promise<{ ok: boolean; modo: 'share' | 'clipboard' | 'download'; erro?: string }> {
  try {
    const blob = await danfeImagemBlob(o);
    const nome = `danfe-${o?.nfeNumber || o?.number || 'nota'}.png`;
    const file = new File([blob], nome, { type: 'image/png' });

    try {
      if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: texto });
        return { ok: true, modo: 'share' };
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') return { ok: true, modo: 'share' };
      // segue para o fallback
    }

    let copiou = false;
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        copiou = true;
      }
    } catch {}
    baixarImagemBlob(blob, nome);
    return { ok: true, modo: copiou ? 'clipboard' : 'download' };
  } catch (e: any) {
    return { ok: false, modo: 'download', erro: e?.message || 'Falha ao gerar a imagem' };
  }
}
