/* =====================================================================
   Avisos (notificações) · extensão do site
   - Clientes: depois da 1.ª visita, podem guardar o site e ativar avisos.
   - Administrador: ativa os avisos de novas reservas na aba Entregas.
   Carrega depois do app.js e do sale.js.
   ===================================================================== */
(function(){
  if(typeof S === "undefined" || typeof db === "undefined" || !db) return;

  const VAPID_PUBLIC = "BEMhCvuBGgnx8z951rIqh9GPcjXR4XdkH2dt_3rP6JE2GvuwSIETl_kFVtfxj-84e72pltXVdGEW0LdAJ05t6x8";
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const store = {
    get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
    set(k, v){ try{ localStorage.setItem(k, v); }catch(e){} }
  };
  const firstVisit = !store.get("rm_seen");
  store.set("rm_seen", "1");
  let installEvent = null;

  /* manifesto certo (cliente ou administração) e service worker */
  function setManifest(){
    const l = document.getElementById("manifestLink");
    if(l) l.setAttribute("href", isAdminRoute() ? "manifest-admin.webmanifest" : "manifest.webmanifest");
  }
  setManifest();
  window.addEventListener("hashchange", setManifest);
  if("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvent = e; refreshBanner(); });

  /* ---------- subscrição ---------- */
  function keyBytes(b64){
    const p = "=".repeat((4 - b64.length % 4) % 4);
    const raw = atob((b64 + p).replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(raw.length);
    for(let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function ready(){
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, rej) => setTimeout(() => rej(new Error("O serviço de avisos não arrancou. Atualiza a página e tenta outra vez.")), 6000))
    ]);
  }
  async function currentSub(){
    if(!supported) return null;
    try{ return await (await ready()).pushManager.getSubscription(); }catch(e){ return null; }
  }
  async function subscribe(role){
    if(!supported) throw new Error("Este navegador não suporta avisos.");
    const perm = await Notification.requestPermission();
    if(perm !== "granted") throw new Error("Os avisos estão bloqueados. Ativa-os nas definições do navegador.");
    const reg = await ready();
    let sub = await reg.pushManager.getSubscription();
    if(!sub) sub = await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC)});
    const j = sub.toJSON();
    const r = await db.rpc("save_push_subscription", {p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_role: role});
    if(r.error) throw r.error;
    return sub;
  }
  async function unsubscribe(){
    const sub = await currentSub();
    if(!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await db.rpc("remove_push_subscription", {p_endpoint: endpoint});
  }
  const niceError = e => (e && e.message) ? e.message : "Não foi possível ativar os avisos.";

  /* ---------- aviso aos clientes ---------- */
  function bannerInfo(){
    if(isAdminRoute() || S.done || !S.ready) return null;
    if(firstVisit && !standalone) return null;
    if(store.get("rm_push_on") === "1") return null;
    const no = Number(store.get("rm_push_no") || 0);
    if(no && Date.now() - no < 14 * 864e5) return null;
    if(isIOS && !standalone) return {kind: "ios"};
    if(!supported) return null;
    if(Notification.permission === "denied") return null;
    return {kind: "push"};
  }
  function bannerHtml(info){
    if(info.kind === "ios") return `<div class="notice" id="pushBanner" style="margin-bottom:16px"><b>Guarda o site no ecrã principal 📲</b><br>Toca em <b>Partilhar</b> e depois em <b>Adicionar ao ecrã principal</b>. Abrindo por lá, podes ativar os avisos de produtos novos.<div class="actions" style="margin-top:10px"><button class="btn ghost small" data-act="pushLater">Agora não</button></div></div>`;
    const inst = installEvent ? `<button class="btn ghost small" data-act="pushInstall">Guardar no ecrã principal</button>` : "";
    return `<div class="notice" id="pushBanner" style="margin-bottom:16px"><b>Recebe avisos de produtos novos 🔔</b><br>Avisamos-te quando chegarem novidades ou voltarem ao stock.<div class="actions" style="margin-top:10px"><button class="btn primary small" data-act="pushOn">Ativar avisos</button>${inst}<button class="btn ghost small" data-act="pushLater">Agora não</button></div><p class="err" id="pushMsg" role="alert"></p></div>`;
  }
  function refreshBanner(){
    const old = document.getElementById("pushBanner");
    if(old) old.remove();
    const info = bannerInfo();
    const v = $("view");
    if(info && v) v.insertAdjacentHTML("afterbegin", bannerHtml(info));
  }
  const _renderClient = renderClient;
  renderClient = function(){ _renderClient(); refreshBanner(); };

  /* ---------- cartão do administrador (aba Entregas) ---------- */
  function adminCard(){
    return `<div class="box" style="padding:14px;margin:0 0 16px">
      <b>🔔 Avisos de novas reservas</b>
      <p class="hint" id="pushAdminStatus" style="margin:6px 0 10px">A verificar…</p>
      <div class="actions" id="pushAdminBtns"></div>
    </div>`;
  }
  async function adminStatus(){
    const st = document.getElementById("pushAdminStatus"), bt = document.getElementById("pushAdminBtns");
    if(!st || !bt) return;
    if(!supported){
      st.textContent = isIOS && !standalone
        ? "No iPhone: abre o painel no Safari, toca em Partilhar e depois em Adicionar ao ecrã principal. Abre o ícone novo, entra no painel e ativa aqui."
        : "Este navegador não suporta avisos.";
      bt.innerHTML = ""; return;
    }
    if(Notification.permission === "denied"){
      st.textContent = "Os avisos estão bloqueados neste telemóvel. Ativa-os nas definições do navegador.";
      bt.innerHTML = ""; return;
    }
    const sub = await currentSub();
    if(sub){
      st.textContent = "✅ Ativos neste telemóvel. Recebes um aviso de cada reserva nova feita no site.";
      bt.innerHTML = `<button class="btn ghost small" data-act="pushAdminTest">Enviar aviso de teste</button><button class="btn ghost small" data-act="pushAdminOff">Desativar</button>`;
    } else {
      st.textContent = "Ainda não ativados neste telemóvel.";
      bt.innerHTML = `<button class="btn primary small" data-act="pushAdminOn">Ativar neste telemóvel</button>`;
    }
  }
  const _ordersHtml = ordersHtml;
  ordersHtml = function(){
    setTimeout(adminStatus, 0);
    return _ordersHtml().replace('<div class="actions" style="margin:0 0 18px">', adminCard() + '<div class="actions" style="margin:0 0 18px">');
  };

  /* ---------- botões ---------- */
  $("view").addEventListener("click", async e => {
    const b = e.target.closest("[data-act]"); if(!b) return;
    const a = b.dataset.act;
    if(a === "pushLater"){
      store.set("rm_push_no", String(Date.now())); refreshBanner();
    } else if(a === "pushInstall"){
      if(installEvent){ installEvent.prompt(); installEvent = null; refreshBanner(); }
    } else if(a === "pushOn"){
      const msg = document.getElementById("pushMsg"); b.disabled = true;
      try{
        await subscribe("customer");
        store.set("rm_push_on", "1");
        const box = document.getElementById("pushBanner");
        if(box) box.innerHTML = "<b>Avisos ativados ✅</b><br>Vamos avisar-te quando houver novidades.";
      }catch(err){ if(msg) msg.textContent = niceError(err); b.disabled = false; }
    } else if(a === "pushAdminOn"){
      const st = document.getElementById("pushAdminStatus"); b.disabled = true;
      try{ await subscribe("admin"); await adminStatus(); }
      catch(err){ if(st) st.textContent = niceError(err); b.disabled = false; }
    } else if(a === "pushAdminTest"){
      const st = document.getElementById("pushAdminStatus"); b.disabled = true;
      const r = await db.rpc("push_test");
      if(st) st.textContent = r.error ? "Não foi possível enviar o teste: " + (r.error.message || "") : "Teste enviado. O aviso deve chegar dentro de alguns segundos.";
      b.disabled = false;
    } else if(a === "pushAdminOff"){
      try{ await unsubscribe(); }catch(err){}
      await adminStatus();
    }
  });
})();
