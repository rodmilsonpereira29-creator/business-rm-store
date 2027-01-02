/* =====================================================================
   Vendedores · extensão do site
   - Administrador principal: separador "Vendedores" (adicionar, mensalidades, bloquear).
   - Vendedor: entra em /admin e só vê os seus produtos, reservas e finanças.
   - Clientes: os produtos de um vendedor mostram o nome dele, e a reserva
     vai para o WhatsApp do vendedor.
   Carrega depois do app.js, sale.js e push.js.
   ===================================================================== */
(function(){
  if(typeof S === "undefined" || typeof db === "undefined" || !db) return;
  S.role = null; S.seller = null; S.sellers = []; S.fees = []; S.sellerMap = {}; S.sellersError = "";

  const staff = () => !!(S.session && S.role);
  const own = all => S.role === "admin" ? all.filter(p => !p.seller_id) : all.filter(p => S.seller && p.seller_id === S.seller.id);
  const swapProducts = fn => { const all = S.products; S.products = own(all); try{ return fn(); } finally { S.products = all; } };
  const sumKz = list => list.reduce((a, f) => a + f.amount_kz, 0);

  /* os vendedores entram como "equipa": o is_admin responde sim para eles (os dados continuam protegidos no Supabase) */
  const _rpc = db.rpc.bind(db);
  db.rpc = function(name, args){
    if(name === "is_admin" && S.session && S.role === "seller") return Promise.resolve({data: true, error: null});
    return _rpc(name, args);
  };

  /* ---------- quem entrou ---------- */
  async function refreshSelf(){
    const r = await _rpc("whoami");
    if(!r.error && r.data && r.data.role === "seller") S.seller = r.data.seller;
  }
  async function loadSellers(){
    if(S.role !== "admin") return;
    const [a, b] = await Promise.all([
      db.from("sellers").select("*").order("id", {ascending: true}),
      db.from("seller_fees").select("*").order("id", {ascending: false})
    ]);
    S.sellersError = a.error ? "Falta executar o SQL dos vendedores no Supabase." : "";
    S.sellers = a.data || []; S.fees = b.data || [];
  }
  const _afterAuth = afterAuth;
  afterAuth = async function(){
    S.role = null; S.seller = null;
    if(S.session){
      try{
        const r = await _rpc("whoami");
        if(!r.error && r.data){ S.role = r.data.role === "none" ? null : r.data.role; S.seller = r.data.seller || null; }
      }catch(e){}
    }
    await _afterAuth();
    if(S.role === "admin"){ try{ await loadSellers(); }catch(e){} render(); }
  };

  /* o administrador principal não mistura as reservas e pagamentos dos vendedores com os dele */
  const _loadAdmin = loadAdmin;
  loadAdmin = async function(){
    await _loadAdmin();
    if(staff() && S.role === "admin"){
      S.reservations = S.reservations.filter(r => !r.seller_id);
      S.payments = S.payments.filter(p => !p.seller_id);
    }
  };

  /* contactos dos vendedores em dia + dados do próprio vendedor */
  const _loadPublic = loadPublic;
  loadPublic = async function(){
    await _loadPublic();
    try{
      const r = await db.from("sellers_public").select("*");
      S.sellerMap = {};
      (r.data || []).forEach(x => { S.sellerMap[x.id] = x; });
    }catch(e){}
    if(staff() && S.role === "seller" && S.seller){
      S.settings = Object.assign({}, S.settings, {
        whatsapp: S.seller.whatsapp || S.settings.whatsapp,
        phone: S.seller.phone || S.settings.phone,
        pay_info: S.seller.pay_info
      });
    }
  };

  /* ---------- cliente ---------- */
  const _productRow = productRow;
  productRow = function(p){
    const m = p.seller_id ? S.sellerMap[p.seller_id] : null;
    if(!m) return _productRow(p);
    return _productRow(Object.assign({}, p, {description: (p.description ? p.description + " · " : "") + "Vendido por " + m.name}));
  };
  const _renderDone = renderDone;
  renderDone = function(v){
    const p = S.products.find(x => x.id === S.selected);
    const m = p && p.seller_id ? S.sellerMap[p.seller_id] : null;
    if(!m) return _renderDone(v);
    const saved = S.settings;
    S.settings = Object.assign({}, saved, {whatsapp: m.whatsapp || saved.whatsapp, phone: m.phone || saved.phone, pay_info: m.pay_info});
    try{ return _renderDone(v); } finally { S.settings = saved; }
  };

  /* ---------- painel: cada um vê só o que é seu ---------- */
  const _parseInput = parseInput;
  parseInput = function(t){ return staff() ? swapProducts(() => _parseInput(t)) : _parseInput(t); };

  function sellerSelfForm(s){
    const late = !s.active || s.paid_until < addDays(0);
    return `<h2>Os teus dados de vendedor</h2>
    <form id="sellerSelfForm" novalidate>
      <label>Nome da tua loja<input name="name" maxlength="100" value="${esc(s.name)}"></label>
      <div class="row2">
        <label>WhatsApp<input name="wa" type="tel" inputmode="tel" value="${esc(s.whatsapp)}"></label>
        <label>Telefone para chamadas<input name="ph" type="tel" inputmode="tel" value="${esc(s.phone)}"></label>
      </div>
      <label>Como o cliente paga a entrada
        <input name="pay" value="${esc(s.pay_info)}" placeholder="Ex.: IBAN ou Multicaixa Express e nome do titular">
        <span class="hint">Aparece ao cliente depois de reservar um produto teu por encomenda.</span>
      </label>
      <p class="hint" style="margin:0">Mensalidade paga até ${fmtDate(s.paid_until)}.${late ? " Os teus produtos estão escondidos dos clientes até a mensalidade ser regularizada." : ""}</p>
      <p class="err" id="selfErr" role="alert"></p>
      <button class="btn ghost" type="submit">Guardar</button>
    </form>`;
  }
  const _productsHtml = productsHtml;
  productsHtml = function(){
    let h = _productsHtml();
    if(S.role === "seller" && S.seller){
      const i = h.indexOf("<h2>Pagamento e contactos</h2>");
      if(i > -1) h = h.slice(0, i) + sellerSelfForm(S.seller);
    }
    return h;
  };

  const _financeHtml = financeHtml;
  financeHtml = function(){
    let h = _financeHtml();
    if(S.role === "admin" && S.fees.length){
      const m = addDays(0).slice(0, 7);
      const note = `<p class="hint" style="margin:10px 0 0">Mensalidades de vendedores (não entram nos totais acima): este mês <b>${kz(sumKz(S.fees.filter(f => f.paid_on.slice(0, 7) === m)))}</b> · total <b>${kz(sumKz(S.fees))}</b></p>`;
      h = h.replace("<h2>Detalhe</h2>", note + "<h2>Detalhe</h2>");
    }
    return h;
  };

  function sellerStatus(s){
    if(!s.active) return {txt: "Bloqueado", cls: "off"};
    if(s.paid_until < addDays(0)) return {txt: "Mensalidade vencida", cls: "off"};
    return {txt: "Ativo", cls: "ok"};
  }
  function tabsHtml(active){
    const t = (k, label) => `<button data-act="tab" data-tab="${k}" aria-pressed="${active === k}">${label}</button>`;
    return `<div class="tabs" role="group" aria-label="Administração">${t("orders", "Entregas")}${t("products", "Produtos")}${t("finance", "Finanças")}${t("sellers", "Vendedores")}</div>`;
  }
  function renderSellers(v){
    const m = addDays(0).slice(0, 7);
    const flash = S.flash ? `<div class="flash ${S.flashBad ? "bad" : ""}" role="status">${esc(S.flash)}</div>` : "";
    const list = S.sellers.map(s => {
      const st = sellerStatus(s), n = S.products.filter(p => p.seller_id === s.id).length;
      return `<li class="res solo"><div>
        <h3>${esc(s.name)} <span class="tag ${st.cls}">${st.txt}</span></h3>
        <p class="info">WhatsApp ${esc(fmtPhone(s.whatsapp))} · ${n} ${n === 1 ? "produto" : "produtos"}<br>Mensalidade ${kz(s.monthly_fee_kz)} · paga até ${fmtDate(s.paid_until)}</p>
        <div class="actions">
          <button class="btn ghost small" data-act="sellerFee" data-id="${s.id}">Registar mensalidade</button>
          <button class="btn ${s.active ? "danger" : "ghost"} small" data-act="sellerToggle" data-id="${s.id}">${s.active ? "Bloquear" : "Desbloquear"}</button>
          <button class="btn ghost small" data-act="sellerEdit" data-id="${s.id}">Editar</button>
        </div></div></li>`;
    }).join("");
    v.innerHTML = tabsHtml("sellers") + flash + `
      <h1>Vendedores</h1>
      <p class="lead">Quem hospeda produtos no teu site. Se um vendedor for bloqueado, ou a mensalidade vencer, os produtos dele desaparecem dos clientes.</p>
      ${S.sellersError ? `<div class="empty">${esc(S.sellersError)}</div>` : `
      <p class="hint" style="margin:0 0 12px">Mensalidades recebidas: este mês <b>${kz(sumKz(S.fees.filter(f => f.paid_on.slice(0, 7) === m)))}</b> · total <b>${kz(sumKz(S.fees))}</b></p>
      <ul class="list">${list || `<li class="empty">Ainda não adicionaste vendedores.</li>`}</ul>`}

      <h2>Adicionar vendedor</h2>
      <p class="hint" style="margin:0 0 10px">1) No Supabase, em Authentication, Add user: cria o e-mail e a senha do vendedor. 2) Escreve aqui o mesmo e-mail. 3) Dá ao vendedor o endereço <b>business-rm-store.pages.dev/admin</b>, o e-mail e a senha. Ele fica ativo 30 dias; depois registas a mensalidade.</p>
      <form id="sellerForm" novalidate>
        <label>E-mail do vendedor<input name="email" type="email" inputmode="email" autocomplete="off" placeholder="vendedor@exemplo.com"></label>
        <label>Nome da loja ou do vendedor<input name="name" maxlength="100"></label>
        <div class="row2">
          <label>WhatsApp<input name="wa" type="tel" inputmode="tel"></label>
          <label>Telefone<input name="ph" type="tel" inputmode="tel"></label>
        </div>
        <label>Mensalidade (Kz)<input name="fee" type="number" inputmode="numeric" min="0" placeholder="Ex.: 5000"></label>
        <p class="err" id="sellerErr" role="alert"></p>
        <button class="btn primary" type="submit">Adicionar vendedor</button>
      </form>`;
    S.flash = ""; S.flashBad = false;
  }

  const _renderAdminRoute = renderAdminRoute;
  renderAdminRoute = function(){
    const v = $("view");
    if(!staff() || !S.isAdmin){ _renderAdminRoute(); return; }
    if(S.role === "admin" && S.tab === "sellers" && !S.importMode && !S.saleMode){ renderSellers(v); return; }
    swapProducts(() => _renderAdminRoute());
    if(S.role === "admin"){
      v.innerHTML = v.innerHTML.replace('Finanças</button></div>', 'Finanças</button><button data-act="tab" data-tab="sellers" aria-pressed="false">Vendedores</button></div>');
    } else if(S.role === "seller" && S.seller){
      const st = sellerStatus(S.seller);
      if(st.cls !== "ok") v.insertAdjacentHTML("afterbegin", `<div class="flash bad" role="status">Os teus produtos estão escondidos dos clientes (${st.txt.toLowerCase()}). Fala com o administrador para regularizar a mensalidade.</div>`);
    }
  };

  /* ---------- ações ---------- */
  async function sact(fn, okMsg){
    if(S.busy) return;
    S.busy = true;
    try{ await fn(); S.flash = okMsg; S.flashBad = false; }
    catch(e){ S.flash = "Erro: " + ((e && e.message) || "não foi possível concluir."); S.flashBad = true; }
    try{ await Promise.all([loadSellers(), loadPublic(), loadAdmin()]); }catch(e){}
    S.busy = false;
    rerender();
  }
  const call = async (name, args) => { const r = await db.rpc(name, args); if(r.error) throw r.error; return r.data; };

  const view = $("view");
  view.addEventListener("click", e => {
    const b = e.target.closest("[data-act]"); if(!b) return;
    const a = b.dataset.act, id = Number(b.dataset.id);
    if(a !== "sellerFee" && a !== "sellerToggle" && a !== "sellerEdit") return;
    const s = S.sellers.find(x => x.id === id); if(!s) return;
    if(a === "sellerToggle"){
      if(s.active && !confirm(`Bloquear ${s.name}? Os produtos dele desaparecem dos clientes.`)) return;
      sact(() => call("set_seller_active", {p_id: id, p_active: !s.active}), s.active ? "Vendedor bloqueado." : "Vendedor desbloqueado.");
    } else if(a === "sellerFee"){
      const amount = prompt(`Valor da mensalidade recebida de ${s.name} (Kz):`, s.monthly_fee_kz); if(amount === null) return;
      const months = prompt("Quantos meses pagou?", "1"); if(months === null) return;
      const n = Math.round(Number(String(amount).replace(/\s|\./g, "").replace(",", "."))), mo = Math.round(Number(months));
      if(!(n >= 0) || !(mo >= 1 && mo <= 12)){ S.flash = "Valor ou meses inválidos."; S.flashBad = true; rerender(); return; }
      sact(() => call("register_seller_fee", {p_id: id, p_amount: n, p_months: mo}), "Mensalidade registada.");
    } else {
      const name = prompt("Nome:", s.name); if(name === null) return;
      const wa_ = prompt("WhatsApp:", s.whatsapp); if(wa_ === null) return;
      const ph = prompt("Telefone para chamadas:", s.phone); if(ph === null) return;
      const fee = prompt("Mensalidade (Kz):", s.monthly_fee_kz); if(fee === null) return;
      const n = Math.round(Number(String(fee).replace(/\s|\./g, "").replace(",", ".")));
      if(!name.trim() || !(n >= 0)){ S.flash = "Dados inválidos."; S.flashBad = true; rerender(); return; }
      sact(() => call("update_seller", {p_id: id, p_name: name, p_whatsapp: wa_, p_phone: ph, p_fee: n}), "Vendedor atualizado.");
    }
  });
  view.addEventListener("submit", e => {
    const f = e.target;
    if(f.id === "sellerForm"){
      const d = new FormData(f), err = $("sellerErr");
      const email = String(d.get("email")).trim(), name = String(d.get("name")).trim(), wa_ = String(d.get("wa")).trim();
      const fee = Math.round(Number(d.get("fee") || 0));
      if(!/^\S+@\S+\.\S+$/.test(email)) return err.textContent = "Escreve um e-mail válido.";
      if(!name) return err.textContent = "Escreve o nome do vendedor.";
      if(wa_.replace(/\D/g, "").length < 9) return err.textContent = "Escreve o WhatsApp com 9 dígitos.";
      if(!(fee >= 0)) return err.textContent = "A mensalidade é inválida.";
      sact(() => call("add_seller", {p_email: email, p_name: name, p_whatsapp: wa_, p_phone: String(d.get("ph") || "").trim(), p_fee: fee}), "Vendedor adicionado. Já pode entrar em /admin.");
    } else if(f.id === "sellerSelfForm"){
      const d = new FormData(f), err = $("selfErr");
      const wa_ = String(d.get("wa")).trim();
      if(wa_.replace(/\D/g, "").length < 9) return err.textContent = "Escreve o teu WhatsApp com 9 dígitos.";
      sact(async () => {
        await call("update_my_seller", {p_name: String(d.get("name")).trim(), p_whatsapp: wa_, p_phone: String(d.get("ph") || "").trim(), p_pay_info: String(d.get("pay") || "").trim()});
        await refreshSelf();
      }, "Guardado.");
    }
  });
})();
