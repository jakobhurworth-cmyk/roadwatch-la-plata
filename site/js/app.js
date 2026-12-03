(function () {
  "use strict";
  const B = RW.BOUNDS;
  const $ = function (s) { return document.querySelector(s); };
  const VIEWS = ["sheet-home", "sheet-place", "screen-defect", "screen-severity", "screen-done"];

  let map, layer, view = "sheet-home";
  let reports = [];
  const draft = { lat: null, lng: null, road: null, defect: null, sev: null };
  let lookupTimer = null, lookupAbort = null, lookupSeq = 0;

  // ---------- helpers ----------
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function banner(msg) {
    const b = $("#banner");
    if (!msg) { b.hidden = true; b.textContent = ""; return; }
    b.textContent = msg;
    b.hidden = false;
  }
  function fmtDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  // ---------- views ----------
  function show(id) {
    view = id;
    VIEWS.forEach(function (v) { $("#" + v).hidden = v !== id; });
    $("#crosshair").hidden = id !== "sheet-place";
    layout();
  }
  function layout() {
    const wrap = $("#mapwrap");
    if (view === "sheet-place") {
      wrap.style.bottom = $("#sheet-place").offsetHeight + "px";
    } else {
      wrap.style.bottom = "0";
    }
    if (map) map.invalidateSize();
  }

  // ---------- pins ----------
  function pinIcon(sevId, status) {
    const s = RW.severity(sevId);
    const inner = s.shape === "circle"
      ? '<circle cx="12" cy="10" r="3.2" fill="#fff"/>'
      : s.shape === "triangle"
        ? '<path d="M12 6.6 L15.7 12.8 H8.3 Z" fill="#fff"/>'
        : '<path d="M12 6.2 L15.5 10 L12 13.8 L8.5 10 Z" fill="#fff"/>';
    const svg = '<svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C7.6 2 4 5.5 4 9.9 4 15.5 12 22 12 22s8-6.5 8-12.1C20 5.5 16.4 2 12 2z" fill="' + s.color + '" stroke="#fff" stroke-width="1.5"/>' + inner + "</svg>";
    return L.divIcon({
      className: "rw-pin" + (status === "fixed" ? " fixed" : ""),
      html: svg, iconSize: [34, 34], iconAnchor: [17, 32], popupAnchor: [0, -28]
    });
  }
  function popupFor(r) {
    const box = el("div", "rw-pop");
    box.appendChild(el("div", "ttl", RW.defectLabel(r.defect)));
    const sev = RW.severity(r.severity);
    const rows = [
      ["How bad", sev.label],
      ["Status", RW.STATUS_LABEL[r.status] || "Reported"],
      ["Near", r.road_name || "Road not identified"],
      ["Reported", fmtDate(r.created_at)]
    ];
    rows.forEach(function (p) {
      const row = el("div", "row");
      row.appendChild(document.createTextNode(p[0] + ": "));
      row.appendChild(el("b", null, p[1]));
      box.appendChild(row);
    });
    return box;
  }
  function addMarker(r) {
    if (typeof r.lat !== "number" || typeof r.lng !== "number") return;
    L.marker([r.lat, r.lng], { icon: pinIcon(r.severity, r.status), title: RW.defectLabel(r.defect), keyboard: true })
      .bindPopup(popupFor(r))
      .addTo(layer);
  }
  function renderCount() {
    const n = reports.length;
    $("#count").textContent = n === 1 ? "1 report on the map." : n + " reports on the map.";
  }
  async function loadReports() {
    try {
      reports = await RW.data.list();
      layer.clearLayers();
      reports.forEach(addMarker);
      renderCount();
      banner(RW.data.mode === "demo" ? "Demo mode: reports are saved only in this browser." : "");
    } catch (e) {
      $("#count").textContent = "Couldn't load reports.";
      banner("Couldn't load existing reports. Check your connection and refresh.");
    }
  }

  // ---------- nearest road lookup ----------
  function pointSegMeters(lat, lng, a, b) {
    const k = Math.cos(lat * Math.PI / 180);
    const px = lng * 111320 * k, py = lat * 110540;
    const ax = a.lon * 111320 * k, ay = a.lat * 110540;
    const bx = b.lon * 111320 * k, by = b.lat * 110540;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx, cy = ay + t * dy;
    return Math.hypot(px - cx, py - cy);
  }
  function roadLabel(tags) {
    const name = (tags.name || "").trim();
    const ref = (tags.ref || "").trim();
    let label = name && ref && name !== ref ? name + " (" + ref + ")" : (name || ref);
    return label ? label.slice(0, 80) : null;
  }
  // Abort when either the outer signal fires or `ms` passes.
  function withTimeout(signal, ms) {
    const c = new AbortController();
    const t = setTimeout(function () { c.abort(); }, ms);
    if (signal) {
      if (signal.aborted) c.abort();
      else signal.addEventListener("abort", function () { c.abort(); }, { once: true });
    }
    return { signal: c.signal, done: function () { clearTimeout(t); } };
  }
  // Try Overpass first (nearest named road within 80 m). The free Overpass
  // server is often overloaded, so if it fails, ask OpenStreetMap's Nominatim
  // service instead.
  async function lookupRoad(lat, lng, signal) {
    try {
      return await lookupOverpass(lat, lng, signal);
    } catch (e) {
      if (signal && signal.aborted) throw e;
      return await lookupNominatim(lat, lng, signal);
    }
  }
  async function lookupOverpass(lat, lng, signal) {
    const q = "[out:json][timeout:8];way(around:80," + lat.toFixed(5) + "," + lng.toFixed(5) + ")[highway];out tags geom 40;";
    const t = withTimeout(signal, 4000);
    let r;
    try { r = await fetch("https://overpass-api.de/api/interpreter?data=" + encodeURIComponent(q), { signal: t.signal }); }
    finally { t.done(); }
    if (!r.ok) throw new Error("overpass " + r.status);
    const j = await r.json();
    const skip = { footway: 1, path: 1, steps: 1, cycleway: 1, pedestrian: 1, bridleway: 1, corridor: 1 };
    let best = null, bestD = Infinity;
    (j.elements || []).forEach(function (w) {
      if (!w.tags || skip[w.tags.highway] || !w.geometry) return;
      const label = roadLabel(w.tags);
      if (!label) return;
      for (let i = 0; i < w.geometry.length - 1; i++) {
        const d = pointSegMeters(lat, lng, w.geometry[i], w.geometry[i + 1]);
        if (d < bestD) { bestD = d; best = label; }
      }
    });
    return best;
  }
  // Nominatim's usage policy allows at most one request per second.
  let lastNominatim = 0;
  async function lookupNominatim(lat, lng, signal) {
    const wait = lastNominatim + 1100 - Date.now();
    if (wait > 0) await new Promise(function (res) { setTimeout(res, wait); });
    if (signal && signal.aborted) throw new Error("aborted");
    lastNominatim = Date.now();
    const url = "https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&layer=address" +
      "&lat=" + encodeURIComponent(lat.toFixed(5)) + "&lon=" + encodeURIComponent(lng.toFixed(5));
    const r = await fetch(url, { signal: signal, headers: { "Accept": "application/json" } });
    if (!r.ok) throw new Error("nominatim " + r.status);
    const j = await r.json();
    const road = j && j.address && typeof j.address.road === "string" ? j.address.road.trim() : "";
    if (!road) return null;
    // Only trust it if the road it found is close to the pin, as with Overpass.
    const plat = parseFloat(j.lat), plng = parseFloat(j.lon);
    if (j.category === "highway" && isFinite(plat) && isFinite(plng)) {
      if (pointSegMeters(lat, lng, { lat: plat, lon: plng }, { lat: plat, lon: plng }) > 150) return null;
    }
    return road.slice(0, 80);
  }
  function updatePlace() {
    const c = map.getCenter();
    const msg = $("#place-msg"), line = $("#road-line"), ok = RW.inBounds(c.lat, c.lng);
    msg.textContent = ok ? "" : "That spot looks outside La Plata County. Please move the pin.";
    $("#btn-confirm").disabled = !ok;
    draft.lat = c.lat; draft.lng = c.lng; draft.road = null;
    if (!ok) { line.textContent = ""; return; }
    line.textContent = "Looking up the nearest road…";
    clearTimeout(lookupTimer);
    if (lookupAbort) lookupAbort.abort();
    const seq = ++lookupSeq;
    lookupTimer = setTimeout(async function () {
      lookupAbort = new AbortController();
      const timeout = setTimeout(function () { lookupAbort.abort(); }, 8000);
      try {
        const label = await lookupRoad(c.lat, c.lng, lookupAbort.signal);
        if (seq !== lookupSeq) return;
        draft.road = label;
        line.textContent = "";
        line.appendChild(document.createTextNode(label ? "Nearest road: " : "No named road found nearby. You can still report."));
        if (label) line.appendChild(el("b", null, label));
      } catch (e) {
        if (seq !== lookupSeq) return;
        line.textContent = "Couldn't look up the road name. You can still report.";
      } finally {
        clearTimeout(timeout);
      }
    }, 500);
  }

  // ---------- screens ----------
  function buildDefectList() {
    const root = $("#defect-list");
    root.textContent = "";
    RW.DEFECTS.forEach(function (g) {
      root.appendChild(el("div", "cat", g.cat));
      const grid = el("div", "grid");
      g.items.forEach(function (d) {
        const b = el("button", "opt", d.label);
        b.type = "button";
        b.addEventListener("click", function () {
          draft.defect = d.id; draft.sev = null;
          $("#sev-defect").textContent = d.label;
          renderSeverity();
          $("#submit-msg").textContent = "";
          show("screen-severity");
        });
        grid.appendChild(b);
      });
      root.appendChild(grid);
    });
  }
  function renderSeverity() {
    const root = $("#sev-list");
    root.textContent = "";
    RW.SEVERITY.forEach(function (s) {
      const b = el("button", "sev" + (draft.sev === s.id ? " on" : ""));
      b.type = "button";
      b.setAttribute("aria-pressed", draft.sev === s.id ? "true" : "false");
      if (draft.sev === s.id) { b.style.borderColor = s.color; b.style.background = s.tint; }
      const ico = el("span", "ico");
      ico.innerHTML = RW.shapeSvg(s.shape, s.color, 30); // constant markup, no user data
      const txt = el("span");
      txt.appendChild(el("span", "t", s.label));
      txt.appendChild(el("span", "h", s.hint));
      b.appendChild(ico); b.appendChild(txt);
      b.addEventListener("click", function () { draft.sev = s.id; renderSeverity(); });
      root.appendChild(b);
    });
    $("#btn-submit").disabled = !draft.sev;
  }

  // ---------- submit ----------
  function validContact(v) {
    if (!v) return true;
    const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
    const phone = /^[0-9+(). -]{7,20}$/.test(v) && (v.match(/\d/g) || []).length >= 7;
    return email || phone;
  }
  function throttled() {
    try {
      const now = Date.now();
      const log = JSON.parse(localStorage.getItem("rw_submits") || "[]").filter(function (t) { return now - t < 3600000; });
      if (log.length && now - log[log.length - 1] < 15000) return "Please wait a few seconds before sending another report.";
      if (log.length >= 10) return "You've sent several reports in the last hour. Please try again later.";
      log.push(now);
      localStorage.setItem("rw_submits", JSON.stringify(log));
    } catch (e) { /* storage unavailable: server limits still apply */ }
    return "";
  }
  async function submit() {
    const msg = $("#submit-msg");
    msg.textContent = "";
    if ($("#hp-website").value) { show("screen-done"); return; } // bots fill hidden fields: pretend success
    if (!draft.defect || !draft.sev || draft.lat == null) { msg.textContent = "Please finish the earlier steps."; return; }
    const name = $("#c-name").value.trim();
    const contact = $("#c-contact").value.trim();
    if (!validContact(contact)) { msg.textContent = "Please enter a valid email address or phone number, or leave it blank."; $("#contact-details").open = true; return; }
    const t = throttled();
    if (t) { msg.textContent = t; return; }
    const btn = $("#btn-submit");
    btn.disabled = true; btn.textContent = "Sending…";
    try {
      const row = await RW.data.submit({
        lat: Math.round(draft.lat * 1e6) / 1e6, lng: Math.round(draft.lng * 1e6) / 1e6,
        defect: draft.defect, severity: draft.sev, road_name: draft.road,
        contact_name: name, contact: contact
      });
      reports.push(row); addMarker(row); renderCount();
      $("#d-defect").textContent = RW.defectLabel(draft.defect);
      $("#d-sev").textContent = RW.severity(draft.sev).label;
      $("#d-road").textContent = draft.road || "Road not identified";
      $("#done-lead").textContent = (name || contact)
        ? "Your report is now on the map for everyone to see. Your contact info stays private."
        : "Your report is now on the map for everyone to see.";
      $("#c-name").value = ""; $("#c-contact").value = "";
      show("screen-done");
    } catch (e) {
      msg.textContent = e.message || "Couldn't send your report. Please try again.";
    } finally {
      btn.textContent = "Submit report";
      btn.disabled = !draft.sev;
    }
  }

  // ---------- init ----------
  function init() {
    map = L.map("map", {
      center: RW.CENTER, zoom: RW.START_ZOOM, minZoom: 8, maxZoom: 19,
      maxBounds: [[B.south - 0.6, B.west - 0.6], [B.north + 0.6, B.east + 0.6]],
      zoomControl: false
    });
    L.control.zoom({ position: "topright" }).addTo(map);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    }).addTo(map);
    layer = L.layerGroup().addTo(map);
    map.on("moveend", function () { if (view === "sheet-place") updatePlace(); });

    RW.SEVERITY.forEach(function (s) {
      const n = $("#lg-" + s.id);
      n.innerHTML = RW.shapeSvg(s.shape, s.color, 16); // constant markup, no user data
      n.appendChild(document.createTextNode(s.label.replace(" right now", "")));
    });

    buildDefectList();
    $("#btn-report").addEventListener("click", function () { show("sheet-place"); updatePlace(); });
    $("#btn-cancel").addEventListener("click", function () { show("sheet-home"); });
    $("#btn-confirm").addEventListener("click", function () { if (!$("#btn-confirm").disabled) show("screen-defect"); });
    $("#back-to-place").addEventListener("click", function () { show("sheet-place"); updatePlace(); });
    $("#back-to-defect").addEventListener("click", function () { show("screen-defect"); });
    $("#btn-submit").addEventListener("click", submit);
    $("#btn-another").addEventListener("click", function () { draft.defect = null; draft.sev = null; show("sheet-place"); updatePlace(); });
    $("#btn-home").addEventListener("click", function () { show("sheet-home"); });
    $("#btn-locate").addEventListener("click", function () {
      const msg = $("#place-msg");
      if (!navigator.geolocation) { msg.textContent = "Your browser can't share its location. Drag the map instead."; return; }
      msg.textContent = "";
      navigator.geolocation.getCurrentPosition(function (p) {
        map.setView([p.coords.latitude, p.coords.longitude], 17);
      }, function () {
        msg.textContent = "Couldn't get your location. Drag the map instead.";
      }, { enableHighAccuracy: true, timeout: 10000 });
    });
    window.addEventListener("resize", layout);
    show("sheet-home");
    loadReports();
  }
  init();
})();
