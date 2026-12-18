// scene.js - the detector drawing left of the signal chain: muons, the panel, and the light on its way to the SiPMs.
// Times are in ns, panel coordinates x, y run from 0 to 1 over the 90 cm panel, heights are in metres.
// The panel is four optically separated tiles with the shifter bars in the cross between them. The light spreads at its real speed. Where the shifter bars and SiPMs sit is simplified.
(function (root) {
  "use strict";
  var W = 376, H = 346;                                   // drawing units, the same as in the chain figure
  var CX = 150, CY = 226, A = 100, B = 40, UP = 125, THICK = 6;
  var SIDE = 0.9, C = 0.2998, N_PLASTIC = 1.58, V = C / N_PLASTIC / SIDE;   // light in plastic, panels per ns
  var GREEN = "#12a05a", muons = [];
  var END = { X: [[200, 249], [308, 249], [308, 74], [376, 74]], Y: [[100, 249], [100, 296], [328, 296], [328, 194], [376, 194]] };   // from the two front ends of the cross

  function pt(x, y, z) { return [CX + (x - y) * A, CY + (x + y - 1) * B - (z || 0) * UP]; }
  function path(c, p) { c.beginPath(); p.forEach(function (q, i) { if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }); }
  function line(c, p, col, w, al) { path(c, p); c.strokeStyle = col; c.lineWidth = w; c.globalAlpha = al === undefined ? 1 : al; c.stroke(); c.globalAlpha = 1; }
  // point on a muon track, s metres after (or before) it crosses the panel
  function on(m, s) { var sn = Math.sqrt(1 - m.cos * m.cos) / SIDE; return pt(m.x + Math.cos(m.phi) * sn * s, m.y + Math.sin(m.phi) * sn * s, -m.cos * s); }
  function build(ev) { muons = ev.muons.slice(0, 400).map(function (m) { return { t: m.t, x: m.x / SIDE, y: m.y / SIDE, cos: m.cos, phi: m.phi }; }); }
  // green light in the bars: shifted with a 12 ns decay, a few ns after the hit
  function green(t) { return t < 3 ? 0 : (1 - Math.exp(-(t - 3) / 4)) * Math.exp(-(t - 3) / 25); }

  // o: {t: time since the first muon (Infinity: finished), text: [lines]}
  function draw(cv, o) {
    var r = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; if (!w) return;
    if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    var c = cv.getContext("2d"), k = w * r / W; c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, W, H); c.lineJoin = c.lineCap = "round";
    var done = o.t === Infinity, few = muons.length < 13, lw = few ? 1.3 : 0.7, g = 0;
    if (!done) muons.forEach(function (m) { g = Math.max(g, green(o.t - m.t)); });
    c.save(); c.beginPath(); c.rect(0, 20, W, H); c.clip();
    // tracks below the panel
    muons.forEach(function (m) { var s = done ? 0.4 : Math.min(0.4, (o.t - m.t) * C); if (s > 0) line(c, [on(m, 0), on(m, s)], "#000", lw, 0.3); });
    // light guides to the SiPMs
    ["X", "Y"].forEach(function (b) { line(c, END[b], "#000", 2); if (g > 0) line(c, END[b], GREEN, 2, g); });
    // the panel
    var p = [pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)], dn = function (q) { return [q[0], q[1] + THICK]; };
    path(c, [p[3], p[2], p[1], dn(p[1]), dn(p[2]), dn(p[3])]); c.closePath(); c.fillStyle = "#e8eef0"; c.fill(); line(c, [p[3], dn(p[3]), dn(p[2]), dn(p[1]), p[1]], "#000", 1.8);
    path(c, p); c.closePath(); c.fillStyle = "#fff"; c.fill();
    // blue light: one soft ring spreading from each hit
    if (!done) {
      muons.slice(0, 40).forEach(function (m) {
        var t = o.t - m.t, R = t * V, al = 0.3 * Math.exp(-t / 5); if (t <= 0 || al < 0.01) return;
        var q = pt(m.x, m.y), a = m.x < 0.5 ? 0 : 0.5, b = m.y < 0.5 ? 0 : 0.5;
        c.save(); path(c, [pt(a, b), pt(a + 0.5, b), pt(a + 0.5, b + 0.5), pt(a, b + 0.5)]); c.closePath(); c.clip(); c.translate(q[0], q[1]); c.scale(1, B / A); var e = R * A * Math.SQRT2 + 4, f = c.createRadialGradient(0, 0, 0, 0, 0, e);
        f.addColorStop(0, "rgba(42,107,255," + al * 0.4 + ")"); f.addColorStop(0.75, "rgba(42,107,255," + al + ")"); f.addColorStop(1, "rgba(42,107,255,0)");
        c.fillStyle = f; c.beginPath(); c.arc(0, 0, e, 0, 7); c.fill(); c.restore();
      });
    }
    // wavelength shifter bars in a cross between the tiles
    c.lineCap = "butt"; [[[0, 0.5], [1, 0.5]], [[0.5, 0], [0.5, 1]]].forEach(function (b) {
      var q = b.map(function (v) { return pt(v[0], v[1]); }); line(c, q, "#000", 5.4); line(c, q, "#fff", 3.2);
    });
    c.beginPath(); [[[0, 0.5], [1, 0.5]], [[0.5, 0], [0.5, 1]]].forEach(function (b) { b.forEach(function (v, i) { var q = pt(v[0], v[1]); if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }); });
    c.strokeStyle = "#fff"; c.lineWidth = 3.2; c.stroke(); c.strokeStyle = GREEN; c.globalAlpha = 0.35 + 0.6 * g; c.stroke(); c.globalAlpha = 1; c.lineCap = "round";
    line(c, p.concat([p[0]]), "#000", 1.8);
    // tracks above the panel
    muons.forEach(function (m) {
      var d = done ? 1 : (o.t - m.t) * C, z = on(m, Math.min(0, d));
      line(c, [on(m, -3), z], "#000", lw, done ? 0.35 : 0.7);
      c.beginPath(); c.arc(z[0], z[1], few ? 2.6 : 1.4, 0, 7); c.fillStyle = "#000"; c.fill();
    });
    c.restore();
    c.textAlign = "left"; c.textBaseline = "alphabetic"; c.lineWidth = 4; c.strokeStyle = "#fff"; c.fillStyle = "#000";
    o.text.forEach(function (s, i) { c.font = (i ? "11.5" : "bold 13") + "px Arial, Helvetica, sans-serif"; c.strokeText(s, 27, 44 + 16 * i); c.fillText(s, 27, 44 + 16 * i); });
  }
  // which of the first three stages is drawn at this place (fractions of the canvas)
  function hit(fx, fy) {
    var u = (fx * W - CX) / A, v = (fy * H - CY) / B + 1, x = (u + v) / 2, y = (v - u) / 2;
    if (x < -0.05 || x > 1.05 || y < -0.06 || y > 1.06) return 0;
    return Math.abs(x - 0.5) < 0.07 || Math.abs(y - 0.5) < 0.07 ? 2 : 1;
  }
  root.SCENE = { build: build, draw: draw, hit: hit, C: C };
})(this);
