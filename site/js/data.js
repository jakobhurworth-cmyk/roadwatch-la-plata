// Data layer: talks to Supabase when configured, otherwise runs a local demo
// that keeps reports in this browser only.
window.RW = window.RW || {};

(function () {
  "use strict";
  const cfg = window.RW_CONFIG || {};
  const live = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const DEMO_KEY = "rw_demo_reports_v1";

  let client = null;
  if (live) {
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  }

  function friendly(err) {
    const m = (err && (err.message || err.details || "")) + "";
    if (m.indexOf("rate_limit") !== -1) return "Too many reports from this connection. Please try again in a few minutes.";
    if (m.indexOf("check constraint") !== -1 || m.indexOf("violates") !== -1) return "That report didn't pass our checks. Please review it and try again.";
    return "Couldn't send your report. Please check your connection and try again.";
  }

  function readDemo() {
    try { return JSON.parse(localStorage.getItem(DEMO_KEY) || "[]"); } catch (e) { return []; }
  }
  function writeDemo(rows) {
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(rows)); } catch (e) { /* storage may be unavailable */ }
  }

  RW.data = {
    mode: live ? "live" : "demo",
    client: client,

    // Returns every public report: id, created_at, lat, lng, defect, severity, road_name, status.
    list: async function () {
      if (!live) return readDemo();
      const res = await client.rpc("public_reports");
      if (res.error) throw res.error;
      return res.data || [];
    },

    // report: { lat, lng, defect, severity, road_name, contact_name, contact }
    submit: async function (report) {
      if (!live) {
        const rows = readDemo();
        const row = {
          id: "demo-" + Date.now() + "-" + Math.floor(Math.random() * 1e6),
          created_at: new Date().toISOString(),
          lat: report.lat, lng: report.lng,
          defect: report.defect, severity: report.severity,
          road_name: report.road_name || null,
          status: "reported"
        };
        rows.push(row);
        writeDemo(rows);
        return row;
      }
      const res = await client.rpc("submit_report", {
        p_lat: report.lat,
        p_lng: report.lng,
        p_defect: report.defect,
        p_severity: report.severity,
        p_road_name: report.road_name || null,
        p_contact_name: report.contact_name || null,
        p_contact: report.contact || null
      });
      if (res.error) {
        const e = new Error(friendly(res.error));
        e.raw = res.error;
        throw e;
      }
      return {
        id: res.data,
        created_at: new Date().toISOString(),
        lat: report.lat, lng: report.lng,
        defect: report.defect, severity: report.severity,
        road_name: report.road_name || null,
        status: "reported"
      };
    }
  };
})();
