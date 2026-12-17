// App do conferente: escolhe inventário e nome, lê códigos às cegas, trabalha offline.
(() => {
  const tela = document.getElementById('tela');
  const LS = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
    del: (k) => localStorage.removeItem(k),
  };
  let disp = LS.get('dispositivo');
  if (!disp) { disp = 'CEL-' + uuid().slice(0, 8).toUpperCase(); LS.set('dispositivo', disp); }

  let sessao = LS.get('sessao');      // {inv, invNome, conf, nome, contagem}
  let carga = null;                   // {prod: Map, cod: Map, recontagem: Set}
  let scanner = null;
  let ultimo = { c: '', t: 0 };

  const chaveLeituras = () => `leituras_${sessao.inv}_${sessao.conf}_${sessao.contagem}`;
  const leituras = () => LS.get(chaveLeituras(), []);
  const salvarLeituras = (l) => { LS.set(chaveLeituras(), l); atualizarSync(); };

  function cabecalho(t, s) {
    document.getElementById('t-titulo').textContent = t;
    document.getElementById('t-sub').textContent = s || '';
  }

  function atualizarSync() {
    const b = document.getElementById('sync');
    if (!sessao) { b.className = 'sync'; b.textContent = ''; return; }
    const pend = leituras().filter((l) => l.pend).length;
    b.className = 'sync ' + (pend ? 'pend' : 'ok');
    b.textContent = pend ? `${pend} a enviar` : 'enviado';
  }

  // ---------- Envio ----------
  let enviando = false;
  async function enviar() {
    if (!sessao || enviando || !navigator.onLine) return;
    const todas = leituras();
    const pend = todas.filter((l) => l.pend);
    if (!pend.length) return;
    enviando = true;
    try {
      const corpo = pend.map((l) => ({ ...l, pend: undefined, rej: undefined,
        inventario_id: sessao.inv, conferente_id: sessao.conf, contagem: sessao.contagem, dispositivo: disp }));
      const r = await rpc('conf_salvar', { p_leituras: corpo });
      const ok = new Set(r.ok || []), rej = new Set(r.rejeitadas || []);
      const atual = leituras().map((l) => (ok.has(l.id) ? { ...l, pend: false } : rej.has(l.id) ? { ...l, pend: false, rej: true } : l));
      salvarLeituras(atual);
      if (rej.size) aviso('Algumas leituras foram recusadas: esta contagem já foi encerrada ou reaberta para outra pessoa. Fale com o supervisor.');
    } catch (e) {
      // sem sinal ou erro temporário: tenta de novo depois
    } finally { enviando = false; }
  }
  setInterval(enviar, 15000);
  window.addEventListener('online', enviar);

  function aviso(msg) {
    const a = el(`<div class="aviso">${esc(msg)}</div>`);
    document.body.appendChild(a);
    setTimeout(() => a.remove(), 4500);
  }

  // ---------- Telas ----------
  async function telaInicio() {
    pararCamera();
    cabecalho('Contagem cega', 'Escolha o inventário');
    tela.innerHTML = '<p class="muted">Carregando inventários…</p>';
    let invs;
    try { invs = await rpc('conf_inventarios'); LS.set('cache_invs', invs); }
    catch { invs = LS.get('cache_invs', []); }
    if (!invs.length) {
      tela.innerHTML = '<div class="card"><p>Nenhum inventário em contagem agora.</p><p class="muted">Peça ao supervisor para iniciar a contagem e toque em Atualizar.</p><button class="btn" id="b-at">Atualizar</button></div>';
      tela.querySelector('#b-at').onclick = telaInicio;
      return;
    }
    tela.innerHTML = '<div class="lista"></div>';
    const lista = tela.querySelector('.lista');
    invs.forEach((i) => {
      const b = el(`<button class="item"><b>${esc(i.nome)}</b><span>${i.status === 'EM_RECONTAGEM' ? 'Recontagem' : 'Contagem'}</span></button>`);
      b.onclick = () => telaNome(i);
      lista.appendChild(b);
    });
  }

  function telaNome(inv) {
    cabecalho(inv.nome, 'Toque no seu nome');
    const confs = inv.conferentes || [];
    tela.innerHTML = '<div class="lista"></div><button class="btn sec" id="b-volta">Voltar</button>';
    const lista = tela.querySelector('.lista');
    if (!confs.length) lista.innerHTML = '<p class="muted">Ninguém com contagem aberta neste inventário.</p>';
    confs.forEach((c) => {
      const rot = c.contagem === 3 ? 'Recontagem' : `Usuário ${c.contagem}`;
      const b = el(`<button class="item"><b>${esc(c.nome)}</b><span>${rot}</span></button>`);
      b.onclick = () => entrar(inv, c);
      lista.appendChild(b);
    });
    tela.querySelector('#b-volta').onclick = telaInicio;
  }

  async function entrar(inv, c) {
    tela.innerHTML = '<p class="muted">Baixando a lista de produtos…</p>';
    try {
      const dados = await rpc('conf_carga', { p_inv: inv.id });
      LS.set('carga_' + inv.id, dados);
    } catch {
      if (!LS.get('carga_' + inv.id)) { aviso('Sem internet e sem lista de produtos salva. Conecte e tente de novo.'); return telaInicio(); }
    }
    sessao = { inv: inv.id, invNome: inv.nome, conf: c.id, nome: c.nome, contagem: c.contagem };
    LS.set('sessao', sessao);
    if (!leituras().length) {
      try {
        const srv = await rpc('conf_minhas', { p_inv: inv.id, p_conf: c.id });
        salvarLeituras(srv.map((l) => ({ ...l, pend: false })));
      } catch { /* offline */ }
    }
    telaContagem();
  }

  function carregarCarga() {
    const d = LS.get('carga_' + sessao.inv, { produtos: [], codigos: [], recontagem: [] });
    carga = {
      prod: new Map(d.produtos.map((p) => [p.p, p])),
      cod: new Map(d.codigos.map((c) => [String(c.c), c])),
      recontagem: d.recontagem || [],
    };
    carga.recChaves = new Set(carga.recontagem.map((r) => r.chave));
  }

  function rotuloContagem() {
    return sessao.contagem === 3 ? 'Recontagem' : `Usuário ${sessao.contagem}`;
  }

  function telaContagem() {
    carregarCarga();
    cabecalho(sessao.invNome, `${sessao.nome} · ${rotuloContagem()}`);
    tela.innerHTML = `
      <div id="leitor" class="leitor"></div>
      <div class="linha">
        <button class="btn" id="b-cam">Abrir câmera</button>
      </div>
      <form id="f-manual" class="linha">
        <input id="i-cod" inputmode="numeric" autocomplete="off" placeholder="Digite ou use o leitor">
        <button class="btn sec">OK</button>
      </form>
      <div id="painel-leitura"></div>
      ${sessao.contagem === 3 ? '<details class="card"><summary>Itens para recontar (' + carga.recontagem.length + ')</summary><ul class="rec">' + carga.recontagem.map((r) => { const p = r.codprod ? carga.prod.get(r.codprod) : null; return '<li><b>' + esc(r.descricao) + '</b>' + (p && p.e ? ' · ' + esc(p.e) : '') + (r.codbarras ? ' · cód. ' + esc(r.codbarras) : '') + '</li>'; }).join('') + '</ul></details>' : ''}
      <div class="linha">
        <button class="btn sec" id="b-semcod">Produto sem código</button>
      </div>
      <div class="linha">
        <button class="btn sec" id="b-minhas">Minhas leituras</button>
        <button class="btn perigo" id="b-enc">Encerrar minha contagem</button>
      </div>
      <button class="link" id="b-sair">Trocar inventário ou pessoa</button>`;
    tela.querySelector('#b-cam').onclick = alternarCamera;
    tela.querySelector('#f-manual').onsubmit = (e) => {
      e.preventDefault();
      const v = tela.querySelector('#i-cod').value;
      tela.querySelector('#i-cod').value = '';
      if (v.trim()) lido(v, 'MANUAL');
    };
    tela.querySelector('#b-semcod').onclick = () => formCadastrar(null);
    tela.querySelector('#b-minhas').onclick = telaMinhas;
    tela.querySelector('#b-enc').onclick = encerrar;
    tela.querySelector('#b-sair').onclick = () => { sessao = null; LS.del('sessao'); atualizarSync(); telaInicio(); };
    atualizarSync();
    enviar();
  }

  // ---------- Câmera ----------
  async function alternarCamera() {
    if (scanner) return pararCamera();
    if (!window.isSecureContext || !navigator.mediaDevices) {
      return aviso('Este navegador não libera a câmera. Abra o link no Chrome (Android) ou no Safari (iPhone), não dentro do WhatsApp.');
    }
    const div = document.getElementById('leitor');
    div.classList.add('ativo');            // precisa estar visível antes de iniciar (largura > 0)
    const F = Html5QrcodeSupportedFormats;
    scanner = new Html5Qrcode('leitor', { formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODE_128], verbose: false });
    const largura = Math.min(320, Math.floor(div.clientWidth * 0.9) || 280);
    const cfg = { fps: 10, qrbox: { width: largura, height: Math.floor(largura / 2) } };
    try {
      await scanner.start({ facingMode: 'environment' }, cfg, (txt) => lido(txt, null));
    } catch (e1) {
      try {   // alguns aparelhos não aceitam facingMode: tenta a última câmera da lista (normalmente a traseira)
        const cams = await Html5Qrcode.getCameras();
        if (!cams.length) throw e1;
        await scanner.start(cams[cams.length - 1].id, cfg, (txt) => lido(txt, null));
      } catch (e2) {
        scanner = null; div.classList.remove('ativo');
        const m = String((e2 && (e2.message || e2.name)) || e2 || '');
        return aviso(/NotAllowed|Permission/i.test(m)
          ? 'A câmera foi bloqueada. Toque no cadeado ao lado do endereço e permita a câmera para este site.'
          : 'Não consegui abrir a câmera: ' + m);
      }
    }
    document.getElementById('b-cam').textContent = 'Fechar câmera';
  }
  function pararCamera() {
    if (scanner) { scanner.stop().catch(() => {}); scanner = null; }
    const d = document.getElementById('leitor');
    if (d) d.classList.remove('ativo');
    const b = document.getElementById('b-cam');
    if (b) b.textContent = 'Abrir câmera';
  }
  function pausar(p) { try { if (scanner) p ? scanner.pause(true) : scanner.resume(); } catch { /* ignore */ } }

  // ---------- Leitura ----------
  function lido(bruto, tipoForcado) {
    const c = normCodigo(bruto);
    const agora = Date.now();
    if (!c || (c === ultimo.c && agora - ultimo.t < 1500)) return;
    ultimo = { c, t: agora };
    if (navigator.vibrate) navigator.vibrate(60);
    pausar(true);
    const cod = carga.cod.get(c);
    if (!cod) return naoEncontrado(c);
    const p = carga.prod.get(cod.p);
    if (sessao.contagem === 3 && !carga.recChaves.has('P' + cod.p)) {
      aviso('Este produto não está na lista de recontagem.');
      return pausar(false);
    }
    const caixa = Number(cod.f) > 1;
    const tipo = tipoForcado || cod.o;
    mostrarLeitura({
      titulo: p ? p.d + (p.e ? ' · ' + p.e : '') : 'Produto ' + cod.p,
      selo: caixa ? `CAIXA · ${Number(cod.f)} ${esc(p && p.u ? p.u : 'UN')}` : `UNIDADE · ${esc(p && p.u ? p.u : 'UN')}`,
      classe: caixa ? 'cx' : 'un',
      base: { codbarras: c, tipo, codprod: cod.p, fator: Number(cod.f), a_cadastrar: false },
    });
  }

  function mostrarLeitura({ titulo, selo, classe, base }) {
    const pl = document.getElementById('painel-leitura');
    pl.innerHTML = `
      <div class="card leitura">
        <div class="selo ${classe}">${selo}</div>
        <div class="desc">${esc(titulo)}</div>
        <div class="qtd">
          <button type="button" class="btn sec" data-d="-1">−</button>
          <input id="i-qtd" type="number" inputmode="decimal" min="0" step="1" value="1">
          <button type="button" class="btn sec" data-d="1">+</button>
        </div>
        <div class="linha">
          <button class="btn" id="b-conf">Confirmar</button>
          <button class="btn sec" id="b-canc">Cancelar</button>
        </div>
      </div>`;
    const q = pl.querySelector('#i-qtd');
    pl.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => { q.value = Math.max(0, Number(q.value || 0) + Number(b.dataset.d)); }; });
    q.focus(); q.select();
    pl.querySelector('#b-conf').onclick = () => {
      const qtd = Number(String(q.value).replace(',', '.'));
      if (!(qtd > 0)) return aviso('Informe uma quantidade maior que zero.');
      registrar({ ...base, quantidade: qtd });
      pl.innerHTML = `<div class="ok">✓ ${esc(titulo)}: ${qtd}</div>`;
      pausar(false);
    };
    pl.querySelector('#b-canc').onclick = () => { pl.innerHTML = ''; pausar(false); };
  }

  function registrar(l) {
    const nova = { id: uuid(), ...l, excluida: false, lido_em: new Date().toISOString(), pend: true };
    salvarLeituras([nova, ...leituras()]);
    enviar();
  }

  function naoEncontrado(c) {
    const pl = document.getElementById('painel-leitura');
    if (sessao.contagem === 3 && !carga.recChaves.has('B' + c)) {
      aviso('Código não encontrado e fora da lista de recontagem.');
      return pausar(false);
    }
    pl.innerHTML = `
      <div class="card alerta">
        <b>Produto não cadastrado</b>
        <p>Código ${esc(c)} não está na lista do WinThor.</p>
        <div class="linha">
          <button class="btn" id="b-acad">Contar como A CADASTRAR</button>
          <button class="btn sec" id="b-canc">Cancelar</button>
        </div>
      </div>`;
    pl.querySelector('#b-acad').onclick = () => formCadastrar(c);
    pl.querySelector('#b-canc').onclick = () => { pl.innerHTML = ''; pausar(false); };
  }

  function formCadastrar(c) {
    pausar(true);
    const semCodigo = !c;
    // Item igual já lido por esta pessoa: reaproveita descrição/embalagem
    const anterior = c && leituras().find((l) => l.a_cadastrar && l.codbarras === c);
    const pl = document.getElementById('painel-leitura');
    pl.innerHTML = `
      <form class="card" id="f-cad">
        <div class="selo acad">A CADASTRAR${semCodigo ? ' · SEM CÓDIGO' : ''}</div>
        ${c ? `<p class="muted">Código ${esc(c)}</p>` : ''}
        <label>Descrição<input id="c-desc" required maxlength="80" value="${esc(anterior ? anterior.descricao_informada : '')}"></label>
        <label>Embalagem (ex.: CX 12 UN)<input id="c-emb" maxlength="30" value="${esc(anterior ? anterior.embalagem_informada : '')}"></label>
        <label>Contando em
          <select id="c-tipo"><option value="UN">Unidades</option><option value="CX">Caixas</option></select></label>
        <label>Quantidade<input id="c-qtd" type="number" inputmode="decimal" min="0" value="1" required></label>
        <div class="linha">
          <button class="btn">Confirmar</button>
          <button type="button" class="btn sec" id="b-canc">Cancelar</button>
        </div>
      </form>`;
    pl.querySelector('#b-canc').onclick = () => { pl.innerHTML = ''; pausar(false); };
    pl.querySelector('#f-cad').onsubmit = (e) => {
      e.preventDefault();
      const qtd = Number(pl.querySelector('#c-qtd').value);
      if (!(qtd > 0)) return aviso('Informe uma quantidade maior que zero.');
      const desc = pl.querySelector('#c-desc').value.trim().toUpperCase();
      let codigo = c;
      if (semCodigo) {
        const n = (LS.get('seq_sc', 0) + 1); LS.set('seq_sc', n);
        codigo = `SC-${disp.slice(4)}-${String(n).padStart(4, '0')}`;
      }
      registrar({
        codbarras: codigo, tipo: semCodigo ? 'SEM_CODIGO' : (pl.querySelector('#c-tipo').value === 'CX' ? 'DUN' : 'EAN'),
        codprod: null, fator: 1, a_cadastrar: true, quantidade: qtd,
        descricao_informada: desc, embalagem_informada: pl.querySelector('#c-emb').value.trim().toUpperCase(),
        // caixas ou unidades ficam no tipo; a conversão é feita no cadastro
      });
      pl.innerHTML = `<div class="ok">✓ A CADASTRAR: ${esc(desc)} · ${qtd}</div>`;
      pausar(false);
    };
  }

  // ---------- Minhas leituras ----------
  function telaMinhas() {
    pararCamera();
    carregarCarga();
    cabecalho('Minhas leituras', `${sessao.nome} · ${rotuloContagem()}`);
    const ls = leituras().filter((l) => !l.excluida);
    tela.innerHTML = `<button class="btn sec" id="b-volta">Voltar para a leitura</button><div class="lista"></div>`;
    tela.querySelector('#b-volta').onclick = telaContagem;
    const lista = tela.querySelector('.lista');
    if (!ls.length) lista.innerHTML = '<p class="muted">Nenhuma leitura ainda.</p>';
    ls.forEach((l) => {
      const p = l.codprod ? carga.prod.get(l.codprod) : null;
      const nome = p ? p.d : (l.descricao_informada || l.codbarras) + ' (A CADASTRAR)';
      const und = l.a_cadastrar ? (l.tipo === 'DUN' ? 'CX' : 'UN') : (Number(l.fator) > 1 ? 'CX' : 'UN');
      const it = el(`<div class="item leit ${l.rej ? 'rej' : ''}">
        <div><b>${esc(nome)}</b><span>${fmtData(l.lido_em)} · ${l.pend ? 'a enviar' : l.rej ? 'recusada' : 'enviada'}</span></div>
        <div class="acoes"><span class="q">${l.quantidade} ${und}</span>
        <button class="btn mini sec" data-a="ed">Editar</button><button class="btn mini perigo" data-a="ex">Excluir</button></div></div>`);
      it.querySelector('[data-a=ed]').onclick = () => {
        const v = prompt('Nova quantidade', l.quantidade);
        if (v === null) return;
        const q = Number(String(v).replace(',', '.'));
        if (!(q > 0)) return aviso('Quantidade inválida.');
        salvarLeituras(leituras().map((x) => (x.id === l.id ? { ...x, quantidade: q, alterado_em: new Date().toISOString(), pend: true } : x)));
        enviar(); telaMinhas();
      };
      it.querySelector('[data-a=ex]').onclick = () => {
        if (!confirm('Excluir esta leitura?')) return;
        salvarLeituras(leituras().map((x) => (x.id === l.id ? { ...x, excluida: true, alterado_em: new Date().toISOString(), pend: true } : x)));
        enviar(); telaMinhas();
      };
      lista.appendChild(it);
    });
  }

  // ---------- Encerrar ----------
  async function encerrar() {
    await enviar();
    const pend = leituras().filter((l) => l.pend).length;
    if (pend) return aviso(`Ainda há ${pend} leitura(s) sem enviar. Procure um lugar com sinal e tente de novo.`);
    if (!confirm('Encerrar sua contagem? Depois disso você não poderá ler nem alterar mais nada.')) return;
    try {
      const r = await rpc('conf_encerrar', { p_inv: sessao.inv, p_conf: sessao.conf });
      if (r !== 'OK') aviso('Esta contagem já estava encerrada.');
      LS.del(chaveLeituras());
      sessao = null; LS.del('sessao'); atualizarSync();
      pararCamera();
      cabecalho('Contagem encerrada', '');
      tela.innerHTML = '<div class="card"><p><b>Pronto!</b> Sua contagem foi encerrada e enviada.</p><button class="btn" id="b-ini">Início</button></div>';
      tela.querySelector('#b-ini').onclick = telaInicio;
    } catch {
      aviso('Sem conexão. Tente encerrar de novo quando tiver sinal.');
    }
  }

  if (sessao) telaContagem(); else telaInicio();
})();
