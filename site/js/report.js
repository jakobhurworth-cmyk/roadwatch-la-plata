// County report: a printable summary of community reports for county officials.
// Built only from data the admin page already loaded. Reporter contact details
// are never included, and hidden reports are always left out.
window.RW = window.RW || {};

(function () {
  "use strict";
  const DAY = 86400000;
  const SEV_ORDER = { dangerous: 0, moderate: 1, minor: 2 };

  function mapLink(r) {
    return "https://www.openstreetmap.org/?mlat=" + encodeURIComponent(r.lat) + "&mlon=" + encodeURIComponent(r.lng) +
      "#map=17/" + encodeURIComponent(r.lat) + "/" + encodeURIComponent(r.lng);
  }
  function ownerOf(r) { return RW.owner(r.road_name, r.lat, r.lng); }
  function roadOf(r) { return (r.road_name || "").trim() || "Road name not found"; }
  function daysOpen(r, now) { return Math.max(0, Math.floor((now - new Date(r.created_at)) / DAY)); }
  function fmtDate(d) { return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }

  // Pure: pick and sort the reports for the report, and count them up.
  // opts: { range: "all" | number of days, includeFixed: bool, owner: "all" | an RW.OWNER_GROUPS id, now: Date }
  function summarize(rows, opts) {
    const now = opts.now || new Date();
    const from = opts.range === "all" ? null : new Date(now - Number(opts.range) * DAY);
    const group = opts.owner && opts.owner !== "all" ? RW.OWNER_GROUPS.find(function (g) { return g.id === opts.owner; }) : null;
    const list = rows.filter(function (r) {
      if (r.hidden) return false;
      if (!opts.includeFixed && r.status === "fixed") return false;
      if (from && new Date(r.created_at) < from) return false;
      if (group && group.ids.indexOf(ownerOf(r).id) === -1) return false;
      return true;
    }).sort(function (a, b) {
      return (SEV_ORDER[a.severity] - SEV_ORDER[b.severity]) ||
        ((b.confirmations || 0) - (a.confirmations || 0)) ||
        roadOf(a).localeCompare(roadOf(b)) ||
        (new Date(a.created_at) - new Date(b.created_at));
    });

    const bySeverity = { dangerous: 0, moderate: 0, minor: 0 };
    const defects = {}, roads = {};
    let fixed = 0, confirmations = 0, fixDays = 0, fixTimed = 0;
    const owners = {};
    list.forEach(function (r) {
      if (r.severity in bySeverity) bySeverity[r.severity]++;
      const d = RW.defectLabel(r.defect);
      defects[d] = (defects[d] || 0) + 1;
      const k = roadOf(r);
      roads[k] = roads[k] || { road: k, count: 0, dangerous: 0 };
      roads[k].count++;
      if (r.severity === "dangerous") roads[k].dangerous++;
      if (r.status === "fixed") fixed++;
      confirmations += r.confirmations || 0;
      if (r.status === "fixed" && r.fixed_at) { fixDays += Math.max(0, (new Date(r.fixed_at) - new Date(r.created_at)) / DAY); fixTimed++; }
      const o = ownerOf(r).label;
      owners[o] = (owners[o] || 0) + 1;
    });
    const byDefect = Object.keys(defects).map(function (k) { return { label: k, count: defects[k] }; })
      .sort(function (a, b) { return b.count - a.count || a.label.localeCompare(b.label); });
    const byRoad = Object.keys(roads).map(function (k) { return roads[k]; })
      .sort(function (a, b) { return b.count - a.count || b.dangerous - a.dangerous || a.road.localeCompare(b.road); });

    const byOwner = Object.keys(owners).map(function (k) { return { label: k, count: owners[k] }; })
      .sort(function (a, b) { return b.count - a.count || a.label.localeCompare(b.label); });
    return {
      now: now, from: from, includeFixed: !!opts.includeFixed, ownerGroup: group, byOwner: byOwner,
      avgFixDays: fixTimed ? fixDays / fixTimed : null, list: list, total: list.length,
      open: list.length - fixed, fixed: fixed, confirmations: confirmations, bySeverity: bySeverity, byDefect: byDefect, byRoad: byRoad,
      oldestDays: list.reduce(function (m, r) { return r.status === "fixed" ? m : Math.max(m, daysOpen(r, now)); }, 0)
    };
  }

  function seenText(r) {
    const n = 1 + (r.confirmations || 0);
    return n > 1 ? ", seen by " + n + " people" : "";
  }

  function periodText(s) {
    const scope = (s.includeFixed ? "all reports, including fixed" : "open problems only") + (s.ownerGroup ? "; " + s.ownerGroup.label : "");
    return (s.from ? fmtDate(s.from) + " to " + fmtDate(s.now) : "All reports through " + fmtDate(s.now)) + " (" + scope + ")";
  }

  // Pure: plain-text summary for the body of an email.
  function emailText(s, siteUrl) {
    const L = [];
    L.push("RoadWatch La Plata: community road problem report");
    L.push("Period: " + periodText(s));
    L.push("");
    L.push(plural(s.total, "report") + ": " + s.bySeverity.dangerous + " dangerous right now, " +
      s.bySeverity.moderate + " moderate, " + s.bySeverity.minor + " minor." +
      (s.includeFixed ? " " + s.fixed + " already marked fixed." : "") +
      (s.confirmations ? " Residents added " + plural(s.confirmations, "\"me too\"", "\"me too\"s") + " to existing reports." : ""));
    const danger = s.list.filter(function (r) { return r.severity === "dangerous" && r.status !== "fixed"; });
    if (danger.length) {
      L.push("");
      L.push("Dangerous right now:");
      danger.forEach(function (r) {
        L.push("- " + RW.defectLabel(r.defect) + " on " + roadOf(r) + ", reported " + fmtDate(r.created_at) +
          " (" + plural(daysOpen(r, s.now), "day") + " ago" + seenText(r) + "): " + mapLink(r));
      });
    }
    if (s.byRoad.length) {
      L.push("");
      L.push("Roads with the most reports: " + s.byRoad.slice(0, 5).map(function (x) { return x.road + " (" + x.count + ")"; }).join(", "));
    }
    L.push("");
    L.push("The full report is attached. RoadWatch La Plata is a community project, not run by La Plata County or CDOT. " +
      "Reports are unverified submissions from residents, and locations are approximate.");
    if (siteUrl) L.push("Live map: " + siteUrl);
    return L.join("\n");
  }

  // ---- Page ----
  const $ = function (q) { return document.querySelector(q); };
  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function siteUrl() { return new URL(".", location.href).href; }
  let source = [], current = null;

  function sevBadge(id) {
    const sv = RW.severity(id);
    const b = el("span", sv.label, "sev");
    b.style.color = sv.color; b.style.borderColor = sv.color; b.style.background = sv.tint;
    return b;
  }
  function stat(n, label, color) {
    const box = el("div", null, "stat");
    const num = el("b", String(n));
    if (color) num.style.color = color;
    box.appendChild(num); box.appendChild(el("span", label));
    return box;
  }
  function table(head, rows) {
    const t = el("table"); const th = el("thead"); const tr = el("tr");
    head.forEach(function (h) { tr.appendChild(el("th", h)); });
    th.appendChild(tr); t.appendChild(th);
    const tb = el("tbody"); rows.forEach(function (r) { tb.appendChild(r); }); t.appendChild(tb);
    return t;
  }
  function reportRow(r, i, now) {
    const tr = el("tr");
    tr.appendChild(el("td", String(i + 1)));
    tr.appendChild(el("td", fmtDate(r.created_at)));
    tr.appendChild(el("td", roadOf(r)));
    tr.appendChild(el("td", ownerOf(r).short));
    tr.appendChild(el("td", RW.defectLabel(r.defect)));
    const sv = el("td"); sv.appendChild(sevBadge(r.severity)); tr.appendChild(sv);
    tr.appendChild(el("td", String(1 + (r.confirmations || 0))));
    tr.appendChild(el("td", RW.STATUS_LABEL[r.status] || r.status));
    tr.appendChild(el("td", r.status === "fixed" ? "–" : String(daysOpen(r, now))));
    const loc = el("td"); const a = el("a", r.lat.toFixed(5) + ", " + r.lng.toFixed(5));
    a.href = mapLink(r); a.target = "_blank"; a.rel = "noopener";
    loc.appendChild(a); tr.appendChild(loc);
    return tr;
  }

  function draw() {
    const s = current = summarize(source, { range: $("#rep-range").value, includeFixed: $("#rep-fixed").checked, owner: $("#rep-owner").value });
    const doc = $("#report-doc");
    doc.textContent = "";

    const head = el("div", null, "rhead");
    head.appendChild(el("h2", "Community Road Problem Report"));
    head.appendChild(el("p", "RoadWatch La Plata · La Plata County, Colorado", "rsub"));
    head.appendChild(el("p", "Period: " + periodText(s)));
    head.appendChild(el("p", "Prepared " + fmtDate(s.now) + (($("#rep-by").value || "").trim() ? " by " + $("#rep-by").value.trim() : "")));
    doc.appendChild(head);

    const stats = el("div", null, "stats");
    stats.appendChild(stat(s.total, s.includeFixed ? "reports" : "open reports"));
    stats.appendChild(stat(s.bySeverity.dangerous, "dangerous right now", RW.severity("dangerous").color));
    stats.appendChild(stat(s.bySeverity.moderate, "moderate", RW.severity("moderate").color));
    stats.appendChild(stat(s.bySeverity.minor, "minor", RW.severity("minor").color));
    if (s.includeFixed) {
      stats.appendChild(stat(s.fixed, "marked fixed"));
      if (s.avgFixDays != null) stats.appendChild(stat(Math.round(s.avgFixDays * 10) / 10, "days to fix, on average"));
    }
    else stats.appendChild(stat(s.oldestDays, "days, oldest open report"));
    doc.appendChild(stats);

    if (!s.total) {
      doc.appendChild(el("p", "No reports match this period.", "empty"));
    } else {
      const two = el("div", null, "two");
      const roadsBox = el("section");
      roadsBox.appendChild(el("h3", "Roads with the most reports"));
      roadsBox.appendChild(table(["Road", "Reports", "Dangerous"], s.byRoad.slice(0, 10).map(function (x) {
        const tr = el("tr"); tr.appendChild(el("td", x.road)); tr.appendChild(el("td", String(x.count))); tr.appendChild(el("td", String(x.dangerous)));
        return tr;
      })));
      const typeBox = el("section");
      typeBox.appendChild(el("h3", "Problem types"));
      typeBox.appendChild(table(["Problem", "Reports"], s.byDefect.map(function (x) {
        const tr = el("tr"); tr.appendChild(el("td", x.label)); tr.appendChild(el("td", String(x.count)));
        return tr;
      })));
      two.appendChild(roadsBox); two.appendChild(typeBox);
      doc.appendChild(two);
      if (!s.ownerGroup && s.byOwner.length > 1) {
        const ownBox = el("section");
        ownBox.appendChild(el("h3", "Likely road owner"));
        ownBox.appendChild(table(["Owner", "Reports"], s.byOwner.map(function (x) {
          const tr = el("tr"); tr.appendChild(el("td", x.label)); tr.appendChild(el("td", String(x.count)));
          return tr;
        })));
        doc.appendChild(ownBox);
      }

      doc.appendChild(el("h3", "All reports, most serious first"));
      const wrap = el("div", null, "tscroll");
      wrap.appendChild(table(["#", "Reported", "Road", "Likely owner", "Problem", "How bad", "Seen by", "Status", "Days open", "Location (map link)"],
        s.list.map(function (r, i) { return reportRow(r, i, s.now); })));
      doc.appendChild(wrap);
    }

    const foot = el("div", null, "rfoot");
    foot.appendChild(el("p", "About this report: RoadWatch La Plata is a community project. It is not run by La Plata County or CDOT. " +
      "Reports are unverified submissions from residents, who pick from a fixed list of problems. Locations are approximate. " +
      "\"Seen by\" counts the original reporter plus anyone who tapped \"Me too\" (each internet connection counts once). " +
      "\"Likely owner\" is a best guess from the road's name (CR = county; US or CO = state highway) and rough town limits, so please check it. " +
      "Reporter contact details are private and not included."));
    foot.appendChild(el("p", "Live map: " + siteUrl()));
    doc.appendChild(foot);
    $("#rep-msg").textContent = "";
  }

  async function copyEmail() {
    if (!current) return;
    try { await navigator.clipboard.writeText(emailText(current, siteUrl())); $("#rep-msg").textContent = "Email summary copied. Paste it into your email and attach the PDF."; }
    catch (e) { $("#rep-msg").textContent = "Couldn't copy. Your browser blocked clipboard access."; }
  }

  function open(rows) {
    source = rows || [];
    $("#panel").hidden = true;
    $("#report").hidden = false;
    draw();
    window.scrollTo(0, 0);
  }
  function back() { $("#report").hidden = true; $("#panel").hidden = false; }

  function wire() {
    if (!$("#report")) return;
    $("#rep-back").addEventListener("click", back);
    $("#rep-range").addEventListener("change", draw);
    $("#rep-fixed").addEventListener("change", draw);
    $("#rep-owner").addEventListener("change", draw);
    $("#rep-by").addEventListener("input", draw);
    $("#rep-print").addEventListener("click", function () { window.print(); });
    $("#rep-copy").addEventListener("click", copyEmail);
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire); else wire();
  }

  RW.countyReport = { summarize: summarize, emailText: emailText, open: open };
})();
