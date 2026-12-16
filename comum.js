// Funções compartilhadas pelo app do conferente e pelo painel do supervisor.
const C = window.CONFIG;

function normCodigo(c) {
  return String(c || '').replace(/\D/g, '').replace(/^0+/, '');
}

async function api(caminho, { metodo = 'GET', corpo, token, prefer } = {}) {
  const headers = { apikey: C.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
  // Chave publishable (sb_publishable_...) não é JWT: só vai no apikey. Chave anon antiga (JWT) também vai no Authorization.
  if (token) headers.Authorization = 'Bearer ' + token;
  else if (C.SUPABASE_ANON_KEY.split('.').length === 3) headers.Authorization = 'Bearer ' + C.SUPABASE_ANON_KEY;
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(C.SUPABASE_URL + caminho, {
    method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const txt = await r.text();
  const dados = txt ? JSON.parse(txt) : null;
  if (!r.ok) throw new Error((dados && (dados.message || dados.error_description || dados.msg)) || r.statusText);
  return dados;
}

const rpc = (fn, args, token) => api('/rest/v1/rpc/' + fn, { metodo: 'POST', corpo: args || {}, token });

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function fmtData(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Se a página guardada em cache for mais velha que a publicada, recarrega sozinha.
(async function verificarVersao() {
  try {
    const minha = (document.querySelector('script[src*="comum.js"]').getAttribute('src').match(/v=(\d+)/) || [])[1];
    const url = location.pathname + '?nocache=' + Date.now();
    const html = await (await fetch(url, { cache: 'no-store' })).text();
    const pub = (html.match(/comum\.js\?v=(\d+)/) || [])[1];
    if (minha && pub && Number(pub) > Number(minha)) location.replace(location.pathname + '?v=' + pub);
  } catch (e) { /* offline: segue com a versão atual */ }
})();
