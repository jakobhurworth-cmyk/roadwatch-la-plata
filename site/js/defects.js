// Shared lists and settings. The defect ids and severity ids here must match
// the checks in supabase/schema.sql.
window.RW = window.RW || {};

// Loose box around La Plata County, Colorado (not the exact county line).
RW.BOUNDS = { south: 36.99, west: -108.45, north: 37.70, east: -107.35 };
RW.CENTER = [37.2753, -107.8801]; // Durango
RW.START_ZOOM = 10;

RW.COUNTY_FORM_URL = "https://www.lpcgov.org/departments/road_and_bridge/repair_request_form.php";

RW.DEFECTS = [
  { cat: "Road surface", items: [
    { id: "pothole", label: "Pothole" },
    { id: "cracking", label: "Cracking" },
    { id: "uneven_pavement", label: "Sunken or uneven pavement" },
    { id: "gravel_washboard", label: "Washboard or loose gravel" },
    { id: "edge_breakup", label: "Edge or shoulder breakup" },
    { id: "ruts_soft", label: "Ruts or soft spots" },
    { id: "dust", label: "Dust on gravel road" }
  ]},
  { cat: "Water", items: [
    { id: "flooding", label: "Flooding or standing water" },
    { id: "washout", label: "Washout or erosion" },
    { id: "blocked_culvert", label: "Blocked culvert or ditch" }
  ]},
  { cat: "Mountain, weather and wildlife", items: [
    { id: "rockfall", label: "Rockfall or slide debris" },
    { id: "tree_debris", label: "Fallen tree or debris" },
    { id: "snow_ice", label: "Snow or ice not cleared" },
    { id: "mud_slump", label: "Road edge slumping or sliding" },
    { id: "dead_animal", label: "Dead animal on the road" }
  ]},
  { cat: "Signs, signals and visibility", items: [
    { id: "sign_damaged", label: "Missing or damaged sign" },
    { id: "striping_faded", label: "Faded or missing striping" },
    { id: "signal_out", label: "Traffic signal out or not working" },
    { id: "brush_sightline", label: "Brush or trees blocking the view" }
  ]},
  { cat: "Safety structures", items: [
    { id: "guardrail", label: "Guardrail damage" },
    { id: "bridge_concern", label: "Bridge concern" }
  ]},
  { cat: "Something else", items: [
    { id: "other", label: "Other" }
  ]}
];

RW.SEVERITY = [
  { id: "minor", label: "Minor", hint: "Annoying, but not urgent", color: "#1D6FB8", tint: "#EAF3FB", shape: "circle" },
  { id: "moderate", label: "Moderate", hint: "Should be fixed soon", color: "#B85C00", tint: "#FDF1E3", shape: "triangle" },
  { id: "dangerous", label: "Dangerous right now", hint: "Could cause a crash or injury", color: "#A61B1B", tint: "#FBEAEA", shape: "diamond" }
];

RW.STATUS_LABEL = { reported: "Reported", reviewed: "Under review", fixed: "Fixed" };

RW.defectLabel = function (id) {
  for (const g of RW.DEFECTS) for (const d of g.items) if (d.id === id) return d.label;
  return id;
};
RW.severity = function (id) {
  return RW.SEVERITY.find(function (s) { return s.id === id; }) || RW.SEVERITY[0];
};
RW.inBounds = function (lat, lng) {
  const b = RW.BOUNDS;
  return lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east;
};
RW.shapeSvg = function (shape, color, size) {
  const s = size || 28;
  let g;
  if (shape === "circle") g = '<circle cx="14" cy="14" r="11" fill="' + color + '"/>';
  else if (shape === "triangle") g = '<path d="M14 3 L26 25 H2 Z" fill="' + color + '"/>';
  else g = '<path d="M14 2 L26 14 L14 26 L2 14 Z" fill="' + color + '"/>';
  return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 28 28" aria-hidden="true">' + g + "</svg>";
};
