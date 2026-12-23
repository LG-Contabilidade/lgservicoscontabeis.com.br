// Gera o sitemap.xml: páginas fixas, artigos e notícias do Radar (noticias.json, artigos.json e planilha assinada).
// Usa a mesma regra do main.js: só entram linhas com assinatura válida e saem os itens com "remover".
// Uso: node .github/scripts/mapa-do-site.mjs
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {webcrypto as crypto} from 'node:crypto';

const SITE = 'https://lgservicoscontabeis.com.br/';
const FIXAS = ['', 'noticias.html', 'artigos.html', 'agenda.html', 'links.html', 'privacidade.html'];
const mainJs = readFileSync('main.js', 'utf8');
// Planilha e chave pública são lidas do próprio main.js, para não ficarem em dois lugares
const pega = nome => {
  const m = mainJs.match(new RegExp(`var ${nome}='([^']+)'`));
  if (!m) throw new Error(`${nome} não encontrado no main.js`);
  return m[1];
};

function csv(t) {
  const L = []; let R = [], v = '', q = false;
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if (q) { if (c === '"') { if (t[k + 1] === '"') { v += '"'; k++; } else q = false; } else v += c; }
    else if (c === '"') q = true;
    else if (c === ',') { R.push(v); v = ''; }
    else if (c === '\n') { R.push(v); L.push(R); R = []; v = ''; }
    else if (c !== '\r') v += c;
  }
  if (v || R.length) { R.push(v); L.push(R); }
  return L;
}

function dataPlanilha(t = '') {
  let m = t.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : '';
}

async function publicacoes() {
  const r = await fetch(`https://docs.google.com/spreadsheets/d/${pega('PLANILHA')}/gviz/tq?tqx=out:csv&t=${Date.now()}`, {signal: AbortSignal.timeout(30000)});
  if (!r.ok) throw new Error(`Planilha respondeu ${r.status}`);
  const chave = await crypto.subtle.importKey('raw', Buffer.from(pega('CHAVE_PUB'), 'base64'), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
  const saida = [];
  for (const [quando, dados, ass] of csv(await r.text()).slice(1)) {
    const sig = (ass || '').trim();
    if (!dados || !/^[A-Za-z0-9+/]{86}==$/.test(sig)) continue;
    if (!await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, chave, Buffer.from(sig, 'base64'), Buffer.from(dados))) continue;
    try { saida.push({...JSON.parse(dados), _pub: dataPlanilha(quando)}); } catch { /* linha estragada: ignora */ }
  }
  return saida;
}

const P = await publicacoes();
const fixo = JSON.parse(readFileSync('noticias.json', 'utf8'));
const artigos = JSON.parse(readFileSync('artigos.json', 'utf8'));
const noticias = new Map(), dinamicos = new Map();
for (const i of fixo.itens || []) if (i.id) noticias.set(i.id, i.data);
for (const p of P) {
  if (!p.id) continue;
  if (p.tipo === 'noticia') noticias.set(p.id, p._pub || p.data);
  if (p.tipo === 'artigo' && (p.parte || 1) === 1) dinamicos.set(p.id, p._pub || p.data);
}
for (const p of P) if (p.tipo === 'remover') { noticias.delete(p.id); dinamicos.delete(p.id); }

const linha = (caminho, data) => ` <url><loc>${SITE}${caminho}</loc>${/^\d{4}-\d{2}-\d{2}$/.test(data || '') ? `<lastmod>${data}</lastmod>` : ''}</url>`;
const lista = (mapa, pagina) => [...mapa].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : a[0] < b[0] ? -1 : 1))
  .map(([id, data]) => linha(`${pagina}?id=${encodeURIComponent(id)}`, data));
const urls = [...FIXAS.map(f => linha(f)), ...artigos.map(a => linha(a.url, a.data)), ...lista(dinamicos, 'artigo.html'), ...lista(noticias, 'noticia.html')];

// Trava: se a planilha vier incompleta, mantém o mapa anterior em vez de publicar um pela metade
const antes = existsSync('sitemap.xml') ? (readFileSync('sitemap.xml', 'utf8').match(/<loc>/g) || []).length : 0;
if (urls.length < antes * 0.8) throw new Error(`Só ${urls.length} páginas (antes eram ${antes}). O mapa anterior foi mantido.`);

writeFileSync('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
console.log(`sitemap.xml: ${urls.length} páginas (${noticias.size} notícias, ${dinamicos.size + artigos.length} artigos)`);
