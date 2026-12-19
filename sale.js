/* =====================================================================
   Registar venda por telefone · extensão do painel de administração
   Carrega depois do app.js e acrescenta o botão "Registar venda".
   ===================================================================== */
(function(){
  if(typeof S === "undefined" || typeof db === "undefined" || !db) return;
  S.saleMode = false;

  /* botão na aba Entregas */
  const _ordersHtml = ordersHtml;
  ordersHtml = function(){
    return _ordersHtml().replace('<div class="actions" style="margin:0 0 18px">',
      '<div class="actions" style="margin:0 0 18px"><button class="btn primary" data-act="saleOpen">Registar venda</button>');
  };

  /* etiqueta "Telefone" e sem botões de contacto quando não há telefone */
  const _resCard = resCard;
  resCard = function(r){
    let h = _resCard(r);
    if(r.source === "telefone") h = h.replace("</h3>", ' <span class="tag off">Telefone</span></h3>');
    if(!r.customer_phone) h = h.replace(/<a [^>]*href="(?:tel:\+|https:\/\/wa\.me\/\?text=[^"]*)"[^>]*>[^<]*<\/a>\s*/g, "");
    return h;
  };

  /* ecrã de registar venda */
  const _renderAdminRoute = renderAdminRoute;
  renderAdminRoute = function(){
    if(S.saleMode && S.session && S.isAdmin){ renderSale($("view")); return; }
    _renderAdminRoute();
  };
  const _rerender = rerender;
  rerender = function(){ if(S.saleMode) return; _rerender(); };

  function renderSale(v){
    const prods = S.products.filter(p => p.active);
    v.innerHTML = `
      <button class="link" data-act="saleClose">Voltar às entregas</button>
      <h1 style="margin-top:12px">Registar venda</h1>
      <p class="lead">Para vendas fechadas por telefone ou pessoalmente. O site regista como se fosse uma reserva.</p>
      <form id="saleForm" novalidate>
        <label>Produto
          <select name="product">${prods.length ? prods.map(p => `<option value="${p.id}" data-price="${p.price_kz}">${esc(p.name)} · ${kz(p.price_kz)}</option>`).join("") : `<option value="">Sem produtos visíveis</option>`}</select>
        </label>
        <label>Preço da venda (Kz) <span class="hint">Muda se deste desconto.</span>
          <input name="total" type="number" inputmode="numeric" min="1" value="${prods[0] ? prods[0].price_kz : ""}">
        </label>
        <label style="display:flex;align-items:center;gap:10px">
          <input type="checkbox" name="delivered" checked style="width:auto;min-height:0">
          Já entreguei o produto e recebi tudo
        </label>
        <div id="saleLater" style="display:none;gap:14px">
          <label>Valor já recebido (Kz) <span class="hint">Entrada ou pagamento adiantado. Deixa 0 se ainda não recebeste nada.</span>
            <input name="received" type="number" inputmode="numeric" min="0" value="0">
          </label>
          <div class="row2">
            <label>Dia da entrega<input name="date" type="date" min="${addDays(0)}" value="${addDays(0)}"></label>
            <label>Hora<input name="time" type="time" value="10:00"></label>
          </div>
          <label>Localização<input name="place" maxlength="300" placeholder="Bairro, rua ou ponto de referência"></label>
        </div>
        <label>Nome do cliente <span class="hint">Opcional.</span><input name="name" maxlength="100" autocomplete="off"></label>
        <label>Telefone do cliente <span class="hint">Opcional.</span><input name="phone" type="tel" inputmode="tel" maxlength="30" autocomplete="off"></label>
        <p class="hint" id="saleHint" style="margin:0"></p>
        <p class="err" id="saleErr" role="alert"></p>
        <button class="btn primary" type="submit" id="saleBtn">Registar venda</button>
      </form>`;
    saleHint();
  }

  function saleHint(){
    const f = $("saleForm"); if(!f) return;
    const total = Math.round(Number(f.elements.total.value)) || 0;
    const delivered = f.elements.delivered.checked;
    const rec = delivered ? total : (Math.round(Number(f.elements.received.value)) || 0);
    $("saleLater").style.display = delivered ? "none" : "grid";
    $("saleHint").textContent = !(total > 0) ? "" : delivered
      ? `Fica em "Já entregues" e entram ${kz(total)} nas finanças hoje.`
      : `Fica em "Por entregar". Já recebido: ${kz(rec)}. Resta ${kz(Math.max(0, total - rec))} na entrega.`;
  }

  async function submitSale(f){
    if(S.busy) return;
    const d = new FormData(f), err = $("saleErr"), btn = $("saleBtn");
    const delivered = f.elements.delivered.checked;
    const total = Math.round(Number(d.get("total")));
    const received = delivered ? total : (Math.round(Number(d.get("received") || 0)));
    const pid = Number(d.get("product"));
    if(!pid) return err.textContent = "Escolhe o produto.";
    if(!(total > 0)) return err.textContent = "Escreve o preço da venda.";
    if(!(received >= 0 && received <= total)) return err.textContent = "O valor recebido não pode ser maior que o preço da venda.";
    if(!delivered){
      if(!d.get("date") || !d.get("time")) return err.textContent = "Escolhe o dia e a hora da entrega.";
      if(!String(d.get("place") || "").trim()) return err.textContent = "Diz onde vais entregar.";
    }
    err.textContent = ""; S.busy = true; btn.disabled = true; btn.textContent = "A registar…";
    const res = await db.rpc("register_sale", {
      p_product_id: pid, p_name: String(d.get("name") || "").trim(), p_phone: String(d.get("phone") || "").trim(),
      p_total: total, p_received: received, p_delivered: delivered,
      p_date: delivered ? null : d.get("date"), p_time: delivered ? null : d.get("time"),
      p_place: String(d.get("place") || "").trim()
    });
    S.busy = false;
    if(res.error){
      const missing = res.error.code === "PGRST202" || /register_sale/i.test(res.error.message || "") && res.error.code !== "P0001";
      err.textContent = missing ? "Falta executar o código SQL da venda por telefone no Supabase." : friendly(res.error);
      btn.disabled = false; btn.textContent = "Registar venda"; return;
    }
    S.saleMode = false; S.tab = "orders";
    try{ await Promise.all([loadAdmin(), loadPublic()]); }catch(e){}
    S.flash = delivered ? "Venda registada. Já aparece em Já entregues e nas finanças." : "Venda registada. Aparece em Por entregar.";
    S.flashBad = false;
    render();
  }

  /* eventos (listeners próprios, independentes do app.js) */
  const view = $("view");
  view.addEventListener("click", e => {
    const b = e.target.closest("[data-act]"); if(!b) return;
    if(b.dataset.act === "saleOpen"){ S.saleMode = true; render(); }
    else if(b.dataset.act === "saleClose"){ S.saleMode = false; render(); }
  });
  view.addEventListener("change", e => {
    const f = e.target.form; if(!f || f.id !== "saleForm") return;
    if(e.target.name === "product"){
      const opt = e.target.options[e.target.selectedIndex];
      if(opt && opt.dataset.price) f.elements.total.value = opt.dataset.price;
    }
    saleHint();
  });
  view.addEventListener("input", e => { if(e.target.form && e.target.form.id === "saleForm") saleHint(); });
  view.addEventListener("submit", e => { if(e.target.id === "saleForm") submitSale(e.target); });
  window.addEventListener("hashchange", () => { S.saleMode = false; });
})();
