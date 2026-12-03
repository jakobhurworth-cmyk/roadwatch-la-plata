(function () {
  "use strict";
  const $ = function (s) { return document.querySelector(s); };
  const cfg = window.RW_CONFIG || {};
  const COLS = "id,created_at,lat,lng,defect,severity,road_name,status,hidden,confirmations,fixed_at,report_contacts(contact_name,contact)";
  let client = null, rows = [];

  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function msg(t) { $("#panel-msg").textContent = t || ""; }

  function showOnly(id) {
    ["setup", "login", "panel", "report"].forEach(function (x) { $("#" + x).hidden = x !== id; });
    $("#btn-signout").hidden = id !== "panel";
  }

  async function checkSession() {
    const s = await client.auth.getSession();
    if (s.data && s.data.session) {
      $("#who").textContent = s.data.session.user.email || "";
      showOnly("panel");
      load();
    } else {
      $("#who").textContent = "";
      showOnly("login");
    }
  }

  async function load() {
    msg("");
    const res = await client.from("reports").select(COLS).order("created_at", { ascending: false }).limit(2000);
    if (res.error) { msg("Couldn't load reports: " + res.error.message + ". Are you added to the admins table?"); return; }
    rows = res.data || [];
    render();
  }

  function contactOf(r) {
    const c = Array.isArray(r.report_contacts) ? r.report_contacts[0] : r.report_contacts;
    if (!c) return "";
    return [c.contact_name, c.contact].filter(Boolean).join(" / ");
  }

  function filtered() {
    const st = $("#f-status").value, hd = $("#f-hidden").value;
    return rows.filter(function (r) {
      if (st !== "all" && r.status !== st) return false;
      if (hd === "visible" && r.hidden) return false;
      if (hd === "hidden" && !r.hidden) return false;
      return true;
    });
  }

  async function update(id, patch) {
    msg("");
    const res = await client.from("reports").update(patch).eq("id", id).select("id");
    if (res.error) { msg("Update failed: " + res.error.message); return; }
    if (!res.data || !res.data.length) { msg("Update didn't apply. You may not be an admin."); return; }
    const r = rows.find(function (x) { return x.id === id; });
    if (r) Object.assign(r, patch);
    render();
  }
  async function remove(id) {
    if (!window.confirm("Delete this report permanently? This can't be undone.")) return;
    msg("");
    const res = await client.from("reports").delete().eq("id", id).select("id");
    if (res.error) { msg("Delete failed: " + res.error.message); return; }
    if (!res.data || !res.data.length) { msg("Delete didn't apply. You may not be an admin."); return; }
    rows = rows.filter(function (x) { return x.id !== id; });
    render();
  }

  function render() {
    const body = $("#rows");
    body.textContent = "";
    const list = filtered();
    $("#count").textContent = list.length + " of " + rows.length + " reports";
    list.forEach(function (r) {
      const tr = el("tr", null, r.hidden ? "hid" : "");
      tr.appendChild(el("td", new Date(r.created_at).toLocaleString()));
      tr.appendChild(el("td", RW.defectLabel(r.defect)));
      tr.appendChild(el("td", RW.severity(r.severity).label));
      tr.appendChild(el("td", r.road_name || ""));
      tr.appendChild(el("td", RW.owner(r.road_name, r.lat, r.lng).short));
      tr.appendChild(el("td", String(r.confirmations || 0)));
      const loc = el("td");
      const a = el("a", r.lat.toFixed(5) + ", " + r.lng.toFixed(5));
      a.href = "https://www.openstreetmap.org/?mlat=" + encodeURIComponent(r.lat) + "&mlon=" + encodeURIComponent(r.lng) + "#map=17/" + encodeURIComponent(r.lat) + "/" + encodeURIComponent(r.lng);
      a.target = "_blank"; a.rel = "noopener";
      loc.appendChild(a); tr.appendChild(loc);
      tr.appendChild(el("td", contactOf(r)));

      const st = el("td");
      const sel = el("select");
      sel.setAttribute("aria-label", "Status");
      ["reported", "reviewed", "fixed"].forEach(function (s) {
        const o = el("option", RW.STATUS_LABEL[s]); o.value = s; if (s === r.status) o.selected = true; sel.appendChild(o);
      });
      sel.addEventListener("change", function () { update(r.id, { status: sel.value }); });
      st.appendChild(sel); tr.appendChild(st);

      const act = el("td"); const box = el("div", null, "acts");
      const hide = el("button", r.hidden ? "Unhide" : "Hide");
      hide.addEventListener("click", function () { update(r.id, { hidden: !r.hidden }); });
      const del = el("button", "Delete", "danger");
      del.addEventListener("click", function () { remove(r.id); });
      box.appendChild(hide); box.appendChild(del); act.appendChild(box); tr.appendChild(act);
      body.appendChild(tr);
    });
  }

  function csvCell(v) {
    let s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheets from running pasted text as a formula
    return '"' + s.replace(/"/g, '""') + '"';
  }
  async function copyCsv() {
    const head = ["created_at", "problem", "severity", "road", "likely_owner", "me_too", "lat", "lng", "status", "hidden", "contact"];
    const lines = [head.join(",")].concat(filtered().map(function (r) {
      return [r.created_at, RW.defectLabel(r.defect), r.severity, r.road_name, RW.owner(r.road_name, r.lat, r.lng).label, r.confirmations || 0, r.lat, r.lng, r.status, r.hidden, contactOf(r)].map(csvCell).join(",");
    }));
    try { await navigator.clipboard.writeText(lines.join("\n")); msg(""); $("#count").textContent = "CSV copied to the clipboard."; }
    catch (e) { msg("Couldn't copy. Your browser blocked clipboard access."); }
  }

  function init() {
    if (!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase)) { showOnly("setup"); return; }
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    $("#login-form").addEventListener("submit", async function (ev) {
      ev.preventDefault();
      $("#login-msg").textContent = "";
      const res = await client.auth.signInWithPassword({ email: $("#email").value.trim(), password: $("#password").value });
      if (res.error) { $("#login-msg").textContent = "Sign in failed. Check your email and password."; return; }
      $("#password").value = "";
      checkSession();
    });
    $("#btn-signout").addEventListener("click", async function () { await client.auth.signOut(); checkSession(); });
    $("#btn-refresh").addEventListener("click", load);
    $("#btn-csv").addEventListener("click", copyCsv);
    $("#btn-report").addEventListener("click", function () { RW.countyReport.open(rows); });
    $("#f-status").addEventListener("change", render);
    $("#f-hidden").addEventListener("change", render);
    checkSession();
  }
  init();
})();
