// Painel do supervisor: cadastros, andamento, comparação, recontagem e exportação.
(() => {
  const tela = document.getElementById('tela');
  const menu = document.getElementById('menu');
  const STATUS = {
    ABERTO: 'Aberto', EM_CONTAGEM: 'Em contagem', COMPARADO: 'Comparado',
    EM_RECONTAGEM: 'Em recontagem', CONFERIDO: 'Conferido', EXPORTADO: 'Exportado',
  };
  let token = sessionStorage.getItem('token');

  // ---------- Acesso ao banco ----------
  const db = (caminho, op = {}) => api('/rest/v1/' + caminho, { ...op, token }).catch((e) => {
    if (/JWT|expired|401/i.test(e.message)) { sair(); }
    throw e;
  });
  async function todos(caminho) {
    const sep = caminho.includes('?') ? '&' : '?';
    let out = [], off = 0;
    for (;;) {
      const lote = await db(`${caminho}${sep}limit=1000&offset=${off}`);
      out = out.concat(lote);
      if (lote.length < 1000) return out;
      off += 1000;
    }
  }
  function sair() { sessionStorage.removeItem('token'); token = null; menu.hidden = true; telaLogin(); }
  document.getElementById('b-sair').onclick = sair;
  menu.querySelectorAll('[data-aba]').forEach((b) => {
    b.onclick = () => seguro(({ inventarios: telaInventarios, conferentes: telaConferentes, carga: telaCarga })[b.dataset.aba]);
  });
  // Mostra na tela qualquer erro ao abrir uma aba, em vez de deixar a página em branco
  async function seguro(fn, ...args) {
    try { await fn(...args); } catch (e) {
      tela.innerHTML = `<div class="card"><p class="erro">Não consegui carregar: ${esc(e.message || e)}</p><button class="btn" id="b-tenta">Tentar de novo</button></div>`;
      tela.querySelector('#b-tenta').onclick = () => seguro(fn, ...args);
    }
  }

  function erro(e) { alert('Erro: ' + (e.message || e)); }

  // ---------- Login ----------
  function telaLogin() {
    tela.innerHTML = `
      <form class="card estreito" id="f-login">
        <h2>Entrar</h2>
        <label>E-mail<input id="l-email" type="email" required></label>
        <label>Senha<input id="l-senha" type="password" required></label>
        <button class="btn">Entrar</button>
        <div class="erro" id="l-erro"></div>
      </form>`;
    tela.querySelector('#f-login').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/auth/v1/token?grant_type=password', { metodo: 'POST',
          corpo: { email: tela.querySelector('#l-email').value, password: tela.querySelector('#l-senha').value } });
        token = r.access_token; sessionStorage.setItem('token', token);
        iniciar();
      } catch (er) {
        const m = er.message || String(er);
        tela.querySelector('#l-erro').textContent = /Invalid login/i.test(m) ? 'E-mail ou senha incorretos.'
          : /not confirmed/i.test(m) ? 'E-mail ainda não confirmado: no Supabase, confirme o usuário.'
          : /fetch/i.test(m) ? 'Sem conexão com o banco. Atualize a página com Ctrl+F5.' : 'Erro: ' + m;
      }
    };
  }

  function iniciar() { menu.hidden = false; seguro(telaInventarios); }

  // ---------- Carga ----------
  async function telaCarga() {
    const n = await todos('produtos?select=codfornec');
    const forns = await db('fornecedores?select=*&order=nome');
    const por = {};
    n.forEach((p) => { por[p.codfornec] = (por[p.codfornec] || 0) + 1; });
    tela.innerHTML = `
      <div class="card">
        <h2>Carga de produtos do WinThor</h2>
        <p>Produtos no banco: <b>${n.length}</b> · Fornecedores: <b>${forns.length}</b></p>
        <table><thead><tr><th>Cód.</th><th>Fornecedor</th><th>Produtos</th></tr></thead><tbody>
        ${forns.map((f) => `<tr><td>${f.codfornec}</td><td>${esc(f.nome)}</td><td>${por[f.codfornec] || 0}</td></tr>`).join('')}</tbody></table>
        <p class="muted">Importe o arquivo <code>carga_winthor_*.json</code> gerado a partir da rotina 860 (PCPRODUT + PCEMBALAGEM). Produtos e códigos existentes são atualizados.</p>
        <input type="file" id="arq" accept=".json">
        <div id="msg"></div>
      </div>`;
    tela.querySelector('#arq').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const msg = tela.querySelector('#msg');
      try {
        const d = JSON.parse(await f.text());
        const forns = (d.fornecedores || []).map((f) => ({ codfornec: f.c, nome: f.n }));
        if (forns.length) await db('fornecedores', { metodo: 'POST', corpo: forns, prefer: 'resolution=merge-duplicates' });
        const prods = d.produtos.map((p) => ({ codprod: p.p, codfornec: p.fo, descricao: p.d, embalagem: p.e, unidade: p.u, qtunitcx: p.q }));
        const cods = d.codigos.map((c) => ({ codbarras: String(c.c), codprod: c.p, fator: c.f, origem: c.o }));
        for (let i = 0; i < prods.length; i += 500) {
          msg.textContent = `Produtos ${i}/${prods.length}…`;
          await db('produtos', { metodo: 'POST', corpo: prods.slice(i, i + 500), prefer: 'resolution=merge-duplicates' });
        }
        for (let i = 0; i < cods.length; i += 500) {
          msg.textContent = `Códigos ${i}/${cods.length}…`;
          await db('codigos', { metodo: 'POST', corpo: cods.slice(i, i + 500), prefer: 'resolution=merge-duplicates' });
        }
        msg.textContent = `Importado: ${prods.length} produtos e ${cods.length} códigos de barras.`;
        setTimeout(() => { if (tela.querySelector('#arq')) telaCarga(); }, 1500);
      } catch (er) { erro(er); }
    };
  }

  // ---------- Conferentes ----------
  async function telaConferentes() {
    const cs = await db('conferentes?select=*&order=nome');
    tela.innerHTML = `
      <div class="card">
        <h2>Conferentes</h2>
        <form id="f-conf" class="linha">
          <input id="c-nome" placeholder="Nome" required>
          <input id="c-mat" placeholder="Matrícula WinThor (opcional)" inputmode="numeric">
          <button class="btn">Adicionar</button>
        </form>
        <table><thead><tr><th>Nome</th><th>Matrícula</th><th>Ativo</th><th></th></tr></thead><tbody></tbody></table>
      </div>`;
    const tb = tela.querySelector('tbody');
    cs.forEach((c) => {
      const tr = el(`<tr><td>${esc(c.nome)}</td><td>${c.matricula ?? ''}</td><td>${c.ativo ? 'Sim' : 'Não'}</td>
        <td><button class="btn mini sec" data-a="ed">Editar</button> <button class="btn mini sec" data-a="at">${c.ativo ? 'Desativar' : 'Ativar'}</button></td></tr>`);
      tr.querySelector('[data-a=ed]').onclick = async () => {
        const nome = prompt('Nome', c.nome); if (nome === null) return;
        const mat = prompt('Matrícula WinThor (vazio = sem matrícula)', c.matricula ?? ''); if (mat === null) return;
        await db(`conferentes?id=eq.${c.id}`, { metodo: 'PATCH', corpo: { nome: nome.trim().toUpperCase(), matricula: mat.trim() ? Number(mat) : null } }).catch(erro);
        telaConferentes();
      };
      tr.querySelector('[data-a=at]').onclick = async () => {
        await db(`conferentes?id=eq.${c.id}`, { metodo: 'PATCH', corpo: { ativo: !c.ativo } }).catch(erro);
        telaConferentes();
      };
      tb.appendChild(tr);
    });
    tela.querySelector('#f-conf').onsubmit = async (e) => {
      e.preventDefault();
      const mat = tela.querySelector('#c-mat').value.trim();
      await db('conferentes', { metodo: 'POST', corpo: { nome: tela.querySelector('#c-nome').value.trim().toUpperCase(), matricula: mat ? Number(mat) : null } }).catch(erro);
      telaConferentes();
    };
  }

  // ---------- Inventários ----------
  async function telaInventarios() {
    const invs = await db('inventarios?select=*&order=id.desc');
    const forns = await db('fornecedores?select=*&order=nome');
    tela.innerHTML = `
      <div class="card">
        <h2>Novo inventário</h2>
        <form id="f-inv" class="linha">
          <input id="i-nome" placeholder="Nome (ex.: Depósito 1 - YPE)" required>
          <select id="i-ind" required><option value="">Indústria (fornecedor)…</option>${forns.map((f) => `<option value="${f.codfornec}">${esc(f.nome)} (${f.codfornec})</option>`).join('')}</select>
          <input id="i-forn" placeholder="CODFORNEC (vírgula)">
          <input id="i-num" placeholder="NUMINVENT da 1147" inputmode="numeric">
          <button class="btn">Criar</button>
        </form>
      </div>
      ${forns.length ? '' : '<p class="erro">A lista de indústrias está vazia: importe primeiro a carga em <b>Carga WinThor</b>.</p>'}
      <div class="grade"></div>`;
    const sel = tela.querySelector('#i-ind');
    const fornMap = new Map(forns.map((f) => [String(f.codfornec), f]));
    sel.onchange = () => {
      const f = fornMap.get(sel.value);
      tela.querySelector('#i-forn').value = f ? f.codfornec : '';
      const nm = tela.querySelector('#i-nome');
      if (f && !nm.value) nm.value = 'Depósito - ' + f.nome.split(' ')[0];
    };
    tela.querySelector('#f-inv').onsubmit = async (e) => {
      e.preventDefault();
      const num = tela.querySelector('#i-num').value.trim();
      await db('inventarios', { metodo: 'POST', corpo: {
        nome: tela.querySelector('#i-nome').value.trim(), industria: fornMap.get(sel.value).nome,
        codfornecs: tela.querySelector('#i-forn').value.split(',').map((x) => Number(x.trim())).filter(Boolean),
        numinvent: num ? Number(num) : null,
      } }).catch(erro);
      telaInventarios();
    };
    const g = tela.querySelector('.grade');
    if (!invs.length) g.innerHTML = '<p class="muted">Nenhum inventário criado.</p>';
    invs.forEach((i) => {
      const b = el(`<button class="item"><b>${esc(i.nome)}</b><span>${esc(i.industria)} · NUMINVENT ${i.numinvent ?? '—'} · <span class="st st-${i.status}">${STATUS[i.status]}</span></span></button>`);
      b.onclick = () => seguro(telaInventario, i.id);
      g.appendChild(b);
    });
  }

  // Totais por item de uma contagem
  function totais(leituras, prods) {
    const m = new Map();
    for (const l of leituras) {
      if (l.excluida) continue;
      let k, it;
      if (l.codprod) {
        k = 'P' + l.codprod;
        const p = prods.get(l.codprod) || { qtunitcx: 1 };
        it = m.get(k) || { chave: k, codprod: l.codprod, descricao: p.descricao, fator: Number(p.qtunitcx) || 1, cx: 0, total: 0, n: 0 };
        it.total += Number(l.quantidade) * Number(l.fator);
        if (Number(l.fator) > 1 && Number(l.fator) === it.fator) it.cx += Number(l.quantidade);
      } else {
        k = (l.tipo === 'SEM_CODIGO' ? 'S' : 'B') + l.codbarras;
        it = m.get(k) || { chave: k, codbarras: l.codbarras, a_cadastrar: true, sem_codigo: l.tipo === 'SEM_CODIGO',
          descricao: l.descricao_informada, embalagem: l.embalagem_informada, cx: 0, un: 0, n: 0 };
        if (l.tipo === 'DUN') it.cx += Number(l.quantidade); else it.un += Number(l.quantidade);
      }
      it.n++;
      it.ultima = !it.ultima || l.lido_em > it.ultima ? l.lido_em : it.ultima;
      m.set(k, it);
    }
    for (const it of m.values()) if (it.codprod) it.un = +(it.total - it.cx * it.fator).toFixed(3);
    return m;
  }
  const igual = (a, b) => (a.codprod ? Math.abs(a.total - b.total) < 1e-9 : a.cx === b.cx && a.un === b.un);
  const qtdTxt = (t) => (!t ? '0' : t.codprod ? String(+t.total.toFixed(3)) : `${t.cx} CX + ${t.un} UN`);

  async function carregar(id) {
    const [inv] = await db(`inventarios?id=eq.${id}&select=*`);
    const confs = await db('conferentes?select=*&order=nome');
    const prodsArr = await todos(`produtos?select=*&codfornec=in.(${inv.codfornecs.join(',')})&order=codprod`);
    const leit = await todos(`leituras?select=*&inventario_id=eq.${id}&order=lido_em`);
    const prods = new Map(prodsArr.map((p) => [p.codprod, p]));
    const porC = [1, 2, 3].map((c) => leit.filter((l) => l.contagem === c));
    const t = porC.map((ls) => totais(ls, prods));
    return { inv, confs, confMap: new Map(confs.map((c) => [c.id, c])), prodsArr, prods, leit, porC, t };
  }

  function divergentes(d) {
    const [t1, t2] = d.t;
    const ch = new Set([...t1.keys(), ...t2.keys()].filter((k) => k[0] !== 'S'));
    const out = [];
    for (const k of ch) {
      const a = t1.get(k), b = t2.get(k);
      if (!a || !b || !igual(a, b)) {
        const x = a || b;
        const pr = x.codprod ? d.prods.get(x.codprod) : null;
        out.push({ chave: k, codprod: x.codprod || null, codbarras: x.codbarras || null,
          descricao: x.descricao || (x.codbarras + ' (A CADASTRAR)'),
          embalagem: (pr && pr.embalagem) || x.embalagem || '', q1: qtdTxt(a), q2: qtdTxt(b) });
      }
    }
    return out.sort((x, y) => x.descricao.localeCompare(y.descricao));
  }

  async function telaInventario(id) {
    let d;
    try { d = await carregar(id); } catch (e) { return erro(e); }
    const { inv, confs, confMap } = d;
    const ativos = confs.filter((c) => c.ativo);
    const nome = (cid) => (cid && confMap.get(cid) ? confMap.get(cid).nome : '—');
    const opts = (sel) => '<option value="">—</option>' + ativos.map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.nome)}</option>`).join('');
    const salvar = async (corpo) => { await db(`inventarios?id=eq.${id}`, { metodo: 'PATCH', corpo }).catch(erro); telaInventario(id); };
    const enc = (n) => inv['enc' + n];
    const andamento = (n) => `<tr><td>${n === 3 ? 'Recontagem' : 'Contagem ' + n}</td><td>${esc(nome(n === 3 ? inv.recontador : inv['usuario' + n]))}</td>
      <td>${d.porC[n - 1].filter((l) => !l.excluida).length}</td><td>${enc(n) ? 'Encerrou ' + fmtData(enc(n)) : 'Contando'}</td>
      <td>${enc(n) && ['EM_CONTAGEM', 'EM_RECONTAGEM'].includes(inv.status) ? `<button class="btn mini sec" data-reabre="${n}">Reabrir</button>` : ''}</td></tr>`;

    let corpo = '';
    if (inv.status === 'ABERTO') {
      corpo = `
        <div class="linha"><label>NUMINVENT (1147)<input id="d-num" value="${inv.numinvent ?? ''}" inputmode="numeric"></label>
        <label>Usuário 1<select id="d-u1">${opts(inv.usuario1)}</select></label>
        <label>Usuário 2<select id="d-u2">${opts(inv.usuario2)}</select></label></div>
        <div class="linha"><button class="btn sec" id="b-salvar">Salvar</button><button class="btn" id="b-iniciar">Iniciar contagem</button></div>
        <p class="muted">Produtos na carga deste inventário: ${d.prodsArr.length}</p>`;
    } else if (inv.status === 'EM_CONTAGEM') {
      corpo = `<table><thead><tr><th></th><th>Conferente</th><th>Leituras</th><th>Situação</th><th></th></tr></thead><tbody>${andamento(1)}${andamento(2)}</tbody></table>
        <div class="linha"><button class="btn" id="b-comparar" ${enc(1) && enc(2) ? '' : 'disabled'}>Comparar ${esc(nome(inv.usuario1))} x ${esc(nome(inv.usuario2))}</button>
        <button class="btn sec" id="b-atual">Atualizar</button></div>
        <p class="muted">A comparação libera quando os dois encerrarem.</p>`;
    } else if (inv.status === 'COMPARADO') {
      const div = divergentes(d);
      corpo = `<p><b>${div.length}</b> item(ns) divergente(s). Escolha quem reconta e libere. O recontador não vê nenhuma quantidade.</p>
        ${tabelaDiv(div, nome(inv.usuario1), nome(inv.usuario2))}
        <div class="linha"><label>Recontador<select id="d-rec">${opts(inv.recontador)}</select></label>
        <button class="btn" id="b-recontar">Liberar recontagem</button></div>`;
    } else if (inv.status === 'EM_RECONTAGEM') {
      corpo = `<table><thead><tr><th></th><th>Conferente</th><th>Leituras</th><th>Situação</th><th></th></tr></thead><tbody>${andamento(3)}</tbody></table>
        <p>${inv.divergentes.length} item(ns) em recontagem.</p>
        <div class="linha"><button class="btn" id="b-concluir" ${enc(3) ? '' : 'disabled'}>Concluir (QT3 é o valor final)</button>
        <button class="btn sec" id="b-atual">Atualizar</button></div>`;
    } else {
      corpo = resumoFinal(d) + `
        <div class="linha">
          <button class="btn" id="b-exp-sql">Script de UPDATE (.sql)</button>
          <button class="btn sec" id="b-exp-csv">Consolidado final (.csv)</button>
          <button class="btn sec" id="b-exp-leit">Leituras (auditoria)</button>
          <button class="btn sec" id="b-exp-acad">A CADASTRAR</button>
        </div>
        ${inv.status === 'CONFERIDO' ? '<button class="btn sec" id="b-exportado">Marcar como exportado</button>' : ''}`;
    }

    tela.innerHTML = `
      <button class="link" id="b-volta">← Inventários</button>
      <div class="card">
        <h2>${esc(inv.nome)}</h2>
        <p>${esc(inv.industria)} · CODFORNEC ${inv.codfornecs.join(', ')} · NUMINVENT ${inv.numinvent ?? '—'} · <span class="st st-${inv.status}">${STATUS[inv.status]}</span></p>
        ${corpo}
      </div>
      <button class="btn mini perigo" id="b-excluir">Excluir inventário</button>`;
    const $ = (s) => tela.querySelector(s);
    $('#b-volta').onclick = telaInventarios;
    $('#b-excluir').onclick = async () => {
      const n = d.leit.length;
      const msg = `Excluir o inventário "${inv.nome}"?` + (n ? `\n\nATENÇÃO: ${n} leitura(s) deste inventário serão apagadas junto e não podem ser recuperadas.` : '');
      if (!confirm(msg)) return;
      if (n && prompt('Para confirmar, digite EXCLUIR') !== 'EXCLUIR') return;
      try { await db(`inventarios?id=eq.${id}`, { metodo: 'DELETE' }); seguro(telaInventarios); } catch (e) { erro(e); }
    };
    tela.querySelectorAll('[data-reabre]').forEach((b) => {
      b.onclick = () => confirm('Reabrir esta contagem? A pessoa volta a poder ler e alterar.') && salvar({ ['enc' + b.dataset.reabre]: null });
    });
    if ($('#b-atual')) $('#b-atual').onclick = () => telaInventario(id);
    if ($('#b-salvar')) $('#b-salvar').onclick = () => salvar(lerAberto());
    function lerAberto() {
      const num = $('#d-num').value.trim();
      return { numinvent: num ? Number(num) : null, usuario1: $('#d-u1').value || null, usuario2: $('#d-u2').value || null };
    }
    if ($('#b-iniciar')) $('#b-iniciar').onclick = () => {
      const v = lerAberto();
      if (!v.numinvent) return alert('Informe o NUMINVENT gerado na montagem da 1147.');
      if (!v.usuario1 || !v.usuario2 || v.usuario1 === v.usuario2) return alert('Escolha dois conferentes diferentes.');
      salvar({ ...v, status: 'EM_CONTAGEM' });
    };
    if ($('#b-comparar')) $('#b-comparar').onclick = () => {
      const div = divergentes(d);
      salvar({ status: div.length ? 'COMPARADO' : 'CONFERIDO',
        divergentes: div.map(({ chave, codprod, codbarras, descricao, embalagem }) => ({ chave, codprod, codbarras, descricao, embalagem })) });
    };
    if ($('#b-recontar')) $('#b-recontar').onclick = () => {
      const rec = $('#d-rec').value;
      if (!rec) return alert('Escolha o recontador.');
      salvar({ recontador: rec, enc3: null, status: 'EM_RECONTAGEM' });
    };
    if ($('#b-concluir')) $('#b-concluir').onclick = () => salvar({ status: 'CONFERIDO' });
    if ($('#b-exportado')) $('#b-exportado').onclick = () => salvar({ status: 'EXPORTADO' });
    if ($('#b-exp-sql')) {
      $('#b-exp-sql').onclick = () => baixar(nomeArq(inv, 'UPDATE', 'sql'), scriptUpdate(d), 'text/plain');
      $('#b-exp-csv').onclick = () => baixar(nomeArq(inv, 'CONSOLIDADO', 'csv'), csv(consolidadoFinal(d)));
      $('#b-exp-leit').onclick = () => baixar(nomeArq(inv, 'LEITURAS', 'csv'), csv(leiturasCsv(d)));
      $('#b-exp-acad').onclick = () => baixar(nomeArq(inv, 'A_CADASTRAR', 'csv'), csv(aCadastrar(d)));
    }
  }

  function tabelaDiv(div, n1, n2) {
    if (!div.length) return '';
    return `<table><thead><tr><th>Item</th><th>Embalagem</th><th>${esc(n1)}</th><th>${esc(n2)}</th></tr></thead><tbody>
      ${div.map((x) => `<tr><td>${esc(x.descricao)}</td><td>${esc(x.embalagem)}</td><td>${esc(x.q1)}</td><td>${esc(x.q2)}</td></tr>`).join('')}</tbody></table>`;
  }

  // Valor final por produto: QT1 = QT2, ou QT3 nos divergentes
  function finais(d) {
    const recont = new Set(d.inv.divergentes.map((x) => x.chave));
    return d.prodsArr.map((p) => {
      const k = 'P' + p.codprod;
      const q = d.t.map((t) => t.get(k));
      const div = recont.has(k);
      return { p, q, div, final: div ? (q[2] ? q[2].total : 0) : (q[0] ? q[0].total : 0) };
    });
  }

  function resumoFinal(d) {
    const f = finais(d);
    const lidos = f.filter((x) => x.final > 0).length;
    const acad = [...d.t[0].values(), ...d.t[1].values(), ...d.t[2].values()].filter((x) => x.a_cadastrar);
    return `<p>Produtos da carga: <b>${f.length}</b> · com quantidade: <b>${lidos}</b> · zerados: <b>${f.length - lidos}</b> · recontados: <b>${d.inv.divergentes.length}</b> · itens A CADASTRAR: <b>${new Set(acad.map((x) => x.chave)).size}</b></p>`;
  }

  // ---------- Exportação ----------
  const num = (v) => String(+Number(v || 0).toFixed(3)).replace('.', ',');
  const sqlNum = (v) => String(+Number(v || 0).toFixed(3));
  const sqlData = (iso) => `TO_DATE('${fmtData(iso)}','DD/MM/YYYY HH24:MI:SS')`;
  function carimbo() {
    const d = new Date(); const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
  }
  const nomeArq = (inv, suf, ext) => `INV_${C.FILIAL}_${inv.numinvent}_${inv.industria.split(' ')[0].replace(/[^A-Za-z0-9]/g, '')}_${suf}_${carimbo()}.${ext}`;
  function csv(linhas) {
    return '﻿' + linhas.map((l) => l.map((v) => String(v ?? '').replace(/[;\r\n]/g, ' ')).join(';')).join('\r\n');
  }
  function baixar(nome, conteudo, tipo = 'text/csv') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([conteudo], { type: tipo + ';charset=utf-8' }));
    a.download = nome; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function quem(d, n) {
    const cid = n === 3 ? d.inv.recontador : d.inv['usuario' + n];
    return d.confMap.get(cid) || {};
  }

  function consolidado(d, c) {
    const inv = d.inv, conf = quem(d, c);
    const ini = d.porC[c - 1].length ? d.porC[c - 1][0].lido_em : null;
    const cab = ['CODFILIAL', 'NUMINVENT', 'CONTAGEM', 'CODFORNEC', 'INDUSTRIA', 'CODPROD', 'DESCRICAO', 'QT_CAIXAS', 'QT_UNIDADES', 'FATOR_CX', 'QT_TOTAL', 'CONFERENTE', 'DT_INICIO', 'DT_FIM'];
    const recont = new Set(inv.divergentes.map((x) => x.chave));
    const out = [cab];
    for (const p of d.prodsArr) {
      if (c === 3 && !recont.has('P' + p.codprod)) continue;
      const t = d.t[c - 1].get('P' + p.codprod);
      out.push([C.FILIAL, inv.numinvent, c, p.codfornec, inv.industria, p.codprod, p.descricao,
        num(t ? t.cx : 0), num(t ? t.un : 0), num(p.qtunitcx), num(t ? t.total : 0),
        `${conf.matricula ?? ''}/${conf.nome ?? ''}`, fmtData(ini), fmtData(inv['enc' + c])]);
    }
    return out;
  }

  // Quem fez a 3ª contagem do produto: autor das leituras da recontagem; sem leitura, o recontador escolhido
  function quemRecontou(d, codprod) {
    const ls = d.porC[2].filter((l) => !l.excluida && l.codprod === codprod);
    const cid = ls.length ? ls[ls.length - 1].conferente_id : d.inv.recontador;
    return d.confMap.get(cid) || quem(d, 3);
  }

  // Um produto por linha com o valor final: QT3 nos recontados, QT1 (= QT2) nos demais
  function consolidadoFinal(d) {
    const inv = d.inv;
    const cab = ['CODFILIAL', 'NUMINVENT', 'CODFORNEC', 'INDUSTRIA', 'CODPROD', 'DESCRICAO', 'EMBALAGEM', 'FATOR_CX',
      'QT1', 'QT2', 'QT3', 'RECONTADO', 'QT_FINAL_CAIXAS', 'QT_FINAL_UNIDADES', 'QT_FINAL', 'ORIGEM_FINAL', 'CONFERENTE_FINAL', 'MATRICULA_FINAL'];
    const out = [cab];
    for (const x of finais(d)) {
      const p = x.p, tf = x.div ? x.q[2] : x.q[0], quemF = x.div ? quemRecontou(d, p.codprod) : quem(d, 1);
      out.push([C.FILIAL, inv.numinvent, p.codfornec, inv.industria, p.codprod, p.descricao, p.embalagem ?? '', num(p.qtunitcx),
        num(x.q[0] ? x.q[0].total : 0), num(x.q[1] ? x.q[1].total : 0), x.div ? num(x.q[2] ? x.q[2].total : 0) : '',
        x.div ? 'S' : 'N', num(tf ? tf.cx : 0), num(tf ? tf.un : 0), num(x.final), x.div ? 'QT3 (recontagem)' : 'QT1 = QT2',
        quemF.nome ?? '', quemF.matricula ?? '']);
    }
    return out;
  }

  function scriptUpdate(d) {
    const inv = d.inv;
    const L = [
      `-- Inventário cego · ${inv.nome} · NUMINVENT ${inv.numinvent} · gerado em ${fmtData(new Date().toISOString())}`,
      '-- 1) Faça backup antes:',
      `--    CREATE TABLE BKP_INV_${inv.numinvent} AS SELECT * FROM PCINVENTROT WHERE NUMINVENT = ${inv.numinvent};`,
      '-- 2) Rode SEM COMMIT, confira as linhas afetadas e o relatório de divergência da 1147.',
      '-- 3) Só então COMMIT. Nunca altere QTESTGER, PCEST ou o status do inventário.',
      '-- Itens A CADASTRAR não estão aqui (arquivo separado).',
      '',
    ];
    for (const x of finais(d)) {
      const sets = [];
      for (const n of [1, 2, 3]) {
        if (n === 3 && !x.div) continue;
        const t = x.q[n - 1], conf = quem(d, n);
        sets.push(`QT${n} = ${sqlNum(t ? t.total : 0)}`, `QT${n}CX = ${sqlNum(t ? t.cx : 0)}`, `QT${n}UN = ${sqlNum(t ? t.un : 0)}`);
        if (inv['enc' + n]) sets.push(`DATACONT${n} = ${sqlData(inv['enc' + n])}`);
        if (conf.matricula) sets.push(`CODFUNCCONT${n} = ${conf.matricula}`);
      }
      L.push(`UPDATE PCINVENTROT SET ${sets.join(', ')} WHERE NUMINVENT = ${inv.numinvent} AND CODFILIAL = '${C.FILIAL}' AND CODPROD = ${x.p.codprod};`);
    }
    L.push('', `-- ${d.prodsArr.length} comandos. Confira: SELECT COUNT(*) FROM PCINVENTROT WHERE NUMINVENT = ${inv.numinvent} AND CODFILIAL = '${C.FILIAL}';`);
    return L.join('\r\n');
  }

  function leiturasCsv(d) {
    const out = [['CODFILIAL', 'NUMINVENT', 'CONTAGEM', 'CODBARRAS', 'TIPO', 'CODPROD', 'QTD', 'FATOR', 'EXCLUIDA', 'A_CADASTRAR', 'DESCRICAO_INFORMADA', 'CONFERENTE', 'DATAHORA', 'ALTERADO_EM', 'DISPOSITIVO']];
    for (const l of d.leit) {
      const c = d.confMap.get(l.conferente_id) || {};
      out.push([C.FILIAL, d.inv.numinvent, l.contagem, l.codbarras, l.tipo, l.codprod ?? '', num(l.quantidade), num(l.fator),
        l.excluida ? 'S' : 'N', l.a_cadastrar ? 'S' : 'N', l.descricao_informada ?? '', `${c.matricula ?? ''}/${c.nome ?? ''}`,
        fmtData(l.lido_em), fmtData(l.alterado_em), l.dispositivo ?? '']);
    }
    return out;
  }

  function aCadastrar(d) {
    const out = [['CODFILIAL', 'NUMINVENT', 'CONTAGEM', 'INDUSTRIA', 'CODBARRAS', 'TIPO_CODIGO', 'DESCRICAO_INFORMADA', 'EMBALAGEM_INFORMADA', 'QT_CAIXAS', 'QT_UNIDADES', 'OBS', 'CONFERENTE', 'DATAHORA']];
    [1, 2, 3].forEach((n) => {
      const conf = quem(d, n);
      for (const t of d.t[n - 1].values()) {
        if (!t.a_cadastrar) continue;
        out.push([C.FILIAL, d.inv.numinvent, n, d.inv.industria, t.codbarras, t.sem_codigo ? 'SEM CÓDIGO' : (t.cx && !t.un ? 'DUN' : 'EAN'),
          t.descricao, t.embalagem, num(t.cx), num(t.un), 'A CADASTRAR', `${conf.matricula ?? ''}/${conf.nome ?? ''}`, fmtData(t.ultima)]);
      }
    });
    return out;
  }

  if (token) iniciar(); else telaLogin();
})();
