// app.js - page: the chain figure, the plots and the controls. All physics is in physics.js.
(function () {
  "use strict";
  var S = SKAPA, D = S.DATA, $ = function (id) { return document.getElementById(id); };
  var COL = { X: "#0050e6", Y: "#e00000" }, GREY = "#777", FONT = "13px Arial, Helvetica, 'Liberation Sans', FreeSans, sans-serif";
  var CALM = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- state ----------
  var par = { T: 25, biasMode: "fixed", vbias: 27.13, slope: 0.0215, ampMode: "cc", noFilter: false, txStable: false, dsa: 14, km: 0.5, bits: 8 };
  var evo = { mode: "single", zenith: 20, logE: 17.5, core: 40, iron: false, pe: S.C.pe };
  var seed = 20, ev, sim, stage = 6, view = { t0: -60, t1: 460 }, freq = false, anim = null, hover = null, many = null;

  function fmt(v, n) { if (!isFinite(v)) return "–"; return v.toFixed(n === undefined ? 1 : n).replace("-", "−"); }
  function sig(v) { var a = Math.abs(v); if (a >= 1e4) return Math.round(v).toLocaleString("en").replace("-", "−"); return fmt(v, a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : a >= 0.01 ? 3 : 4); }
  function big(v) { return v >= 1e6 ? fmt(v / 1e6) + " million" : Math.round(v).toLocaleString("en"); }

  // ---------- stages, in the order of the figure ----------
  var QTY = { "photons/ns": "Rate", mV: "Voltage", V: "Voltage", mW: "Power", counts: "Value" };
  function elec(key, unit) { return { get: function (c) { return sim[c][key]; }, unit: unit, dt: S.DT }; }
  var SIG = {
    muon: { stems: true, unit: "MeV", label: "Energy left in the scintillator" },
    light: { get: function () { return sim.light; }, unit: "photons/ns", dt: S.DT, shared: true, label: "Blue light in the scintillator, 434 nm" },
    wls: { get: function () { return sim.wls; }, unit: "photons/ns", dt: S.DT, shared: true, label: "Green light at the SiPMs of one channel, 494 nm" },
    sipm: elec("sipm", "mV"), amp: elec("amp", "mV"), sma: elec("sma", "mV"), hpf: elec("hpf", "mV"), tx: elec("tx", "mV"),
    laser: elec("laser", "mW"), fibre: elec("fibre", "mW"), pd: elec("pd", "mV"), rx: elec("rx", "V"), lpf: elec("lpf", "V"), adc: elec("adc", "counts")
  };
  SIG.adc.dt = 2 * S.DT;
  var LABEL = { sipm: "SiPM pulse", amp: "Amplified pulse", sma: "Pulse on the cable", hpf: "After the high-pass filter", tx: "Laser drive signal",
    laser: "Light out of the laser", fibre: "Light at the end of the fibre", pd: "Photodiode signal", rx: "Receiver output", lpf: "After the anti-aliasing filter", adc: "Stored samples" };
  Object.keys(LABEL).forEach(function (k) { SIG[k].label = LABEL[k]; });

  var STAGES = [
    { sig: "muon", name: "Muon", text: function () {
        return evo.mode === "single" ? "A muon crosses the 90 × 90 × 3 cm scintillator panel and usually loses about 1.8 MeV per centimetre, sometimes much more. A slanted track is longer, so it leaves more energy."
          : "A cosmic ray hits the atmosphere and the muons it creates arrive together. Near the core they are dense and arrive within nanoseconds; further out there are fewer, spread over a longer time."; }, mech: mMuon },
    { sig: "light", name: "Scintillator", text: "The plastic (BC-416) turns the lost energy into blue light, roughly 10,000 photons per MeV, and fades with a 4 ns decay time. Only a small part ever reaches a sensor.", mech: mScint },
    { sig: "wls", name: "Wavelength shifter", text: "It absorbs the blue light and re-emits it as green, which can be guided to the SiPMs. Re-emission and the different path lengths stretch the flash to tens of nanoseconds. The shape is solved from the pulses measured in the muon tower.", mech: mWls },
    { sig: "sipm", name: "SiPM", text: function () { return "Four sensors with 18,980 microcells each. Every detected photon fires one cell, and all cells add up. The breakdown voltage rises 21.5 mV per °C" + (par.biasMode === "comp" ? "; the stabilised supply raises the bias by " + fmt(par.slope * 1e3) + " mV per °C to follow it." : ", so at a fixed bias the pulse shrinks when it gets warm."); }, mech: mSipm },
    { sig: "amp", name: "SiPM board amplifier", text: "The MAR-6SM+ lifts the pulse by about 16 dB and adds little noise. Fed from a constant voltage its gain drifts about 1 dB with temperature; from a constant current it hardly moves. Large showers push it into compression.", mech: mAmp },
    { sig: "sma", name: "SMA connection", text: "A 50 Ω cable to the RFoF module. Nothing happens to the pulse here, so this is the place to measure it. The figure shows how its peak compares with what is left after the next filter.", mech: mSma },
    { sig: "hpf", name: "RFoF input filter", text: function () { return par.noFilter ? "The filter is bypassed, so the whole pulse goes on to the transmitter. The real module always has it." : "The filter is designed for the radio signals of SKA-Low and passes 33 MHz and up. Nearly all of the pulse lies below that, so only a short ringing burst remains."; }, mech: mHpf },
    { sig: "tx", name: "Transmitter amplifier", text: function () { return "It amplifies what is left to drive the laser. " + (par.txStable ? "Here it is held at 25 °C, so its gain stays the same whatever the weather. The real module has no such control." : "The module sits outdoors, and its gain falls as it warms up: more on X than on Y."); }, mech: mTx },
    { sig: "laser", name: "Laser", text: "The signal varies the laser current around a fixed bias, so it travels as a small ripple on steady light. X uses 1270 nm and Y uses 1330 nm.", mech: mLaser },
    { sig: "fibre", name: "Optical fibre", text: "Both colours share one fibre. A decibel of lost light costs two decibels of signal, because the photodiode current follows optical power.", mech: mFibre },
    { sig: "pd", name: "Photodiode", text: "The pre-ADU splits the two colours and turns each back into a current, 1 mA per mW. Matching to 50 Ω halves it. Electricity to light and back costs about 26 dB.", mech: mPd },
    { sig: "rx", name: "Receiver amplifier", text: "It compensates for the losses in the link. A digital attenuator sets the level for the ADC. The measured compression depends on output level at every temperature, so the model places it here.", mech: mRx },
    { sig: "lpf", name: "Anti-aliasing filter", text: "It removes everything above 375 MHz so the ADC cannot fold it back. Together with the input filter it leaves a 33 to 375 MHz band, shown here against the spectrum of the SiPM pulse.", mech: mLpf },
    { sig: "adc", name: "ADC", text: "The AD9680 takes 800 million samples per second with 14 bits, of which the station stored the top 8. These samples are the only record of the muon.", mech: mAdc }
  ];

  // ---------- canvas helpers ----------
  function ctxOf(cv) {
    var r = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    var c = cv.getContext("2d"); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, h);
    c.font = FONT; c.lineJoin = "round"; c.W = w; c.H = h; return c;
  }
  function nice(a, b, n) {
    var s = (b - a) / n, p = Math.pow(10, Math.floor(Math.log10(s))), f = s / p; s = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
    var o = []; for (var v = Math.ceil(a / s - 1e-9) * s; v <= b + s * 1e-9; v += s) o.push(Math.abs(v) < s * 1e-6 ? 0 : v);
    o.dec = Math.max(0, -Math.floor(Math.log10(s) + 1e-9)); return o;
  }
  // Text with *italic* and _{subscript}; halo clears the lines behind it.
  function rich(c, s, x, y, al, halo) {
    var parts = [], re = /\*([^*]+)\*|_\{([^}]+)\}|([^*_]+)/g, m, w = 0, it = "italic " + FONT, sub = FONT.replace("13px", "9px");
    while ((m = re.exec(s))) { var p = { t: m[1] || m[2] || m[3], f: m[1] ? it : m[2] ? sub : FONT, dy: m[2] ? 4 : 0 }; c.font = p.f; p.x = w; w += c.measureText(p.t).width; parts.push(p); }
    x -= al === "center" ? w / 2 : al === "right" ? w : 0; c.textAlign = "left";
    if (halo) { c.lineWidth = 4; c.strokeStyle = "#fff"; parts.forEach(function (p) { c.font = p.f; c.strokeText(p.t, x + p.x, y + p.dy); }); }
    c.fillStyle = "#000"; parts.forEach(function (p) { c.font = p.f; c.fillText(p.t, x + p.x, y + p.dy); });
    c.font = FONT; return w;
  }
  function note(c, s, x, y, al) { c.textBaseline = "middle"; return rich(c, s, x, y, al, true); }
  function px(v) { return Math.round(v) + 0.5; }
  // axes: o = {x:[a,b], y:[a,b], log, xl, yl, left, tag}; thin frame with ticks pointing inward on all sides, like the paper figures
  function axes(c, o) {
    var L = o.left || 56, R = 10, T = o.top || 8, B = o.nox ? 6 : 42, x0 = px(L), x1 = px(c.W - R - 1), y0 = px(c.H - B), y1 = px(T), lg = Math.log10;
    var X = o.log ? function (v) { return x0 + (lg(v) - lg(o.x[0])) / (lg(o.x[1]) - lg(o.x[0])) * (x1 - x0); }
                  : function (v) { return x0 + (v - o.x[0]) / (o.x[1] - o.x[0]) * (x1 - x0); };
    var Y = function (v) { return y0 + (v - o.y[0]) / (o.y[1] - o.y[0]) * (y1 - y0); };
    c.lineWidth = 1; c.strokeStyle = "#000"; c.fillStyle = "#000"; c.textBaseline = "middle"; c.textAlign = "right"; c.beginPath();
    function tx(v, l) { var q = px(X(v) - 0.5); if (q <= x0 || q >= x1) return; c.moveTo(q, y0); c.lineTo(q, y0 - l); c.moveTo(q, y1); c.lineTo(q, y1 + l); }
    function ty(v, l) { var q = px(Y(v) - 0.5); if (q >= y0 || q <= y1) return; c.moveTo(x0, q); c.lineTo(x0 + l, q); c.moveTo(x1, q); c.lineTo(x1 - l, q); }
    function minor(t, r, f) { var d = t[1] - t[0]; for (var v = t[0] - d / 2; v <= r; v += d) f(v, 3); }
    var yt = nice(o.y[0], o.y[1], Math.max(2, (y0 - y1) / 36));
    var xt = o.log ? [1, 2, 5, 10, 20, 50, 100, 200, 400].filter(function (v) { return v >= o.x[0] && v <= o.x[1] && (c.W > 420 || [2, 5, 20, 200].indexOf(v) < 0); }) : o.xt || nice(o.x[0], o.x[1], Math.max(2, (x1 - x0) / 80));
    c.save(); c.strokeStyle = "#d4d9da"; c.setLineDash([3, 2]);
    yt.forEach(function (v) { var q = px(Y(v) - 0.5); c.moveTo(x0, q); c.lineTo(x1, q); }); xt.forEach(function (v) { var q = px(X(v) - 0.5); c.moveTo(q, y0); c.lineTo(q, y1); });
    c.stroke(); c.restore(); c.beginPath();
    yt.forEach(function (v) { ty(v, 6); c.fillText(fmt(v, yt.dec), x0 - 6, Y(v)); }); if (yt.length > 1) minor(yt, o.y[1], ty);
    c.textAlign = "center"; c.textBaseline = "top";
    xt.forEach(function (v, i) { tx(v, 6); if (!o.nox) c.fillText(o.xn ? o.xn[i] : fmt(v, xt.dec || 0), X(v), y0 + 5); });
    if (o.log) { for (var d = 1; d < 1000; d *= 10) for (var k = 2; k < 10; k++) if (d * k < o.x[1]) tx(d * k, 3); } else if (!o.xt && xt.length > 1) minor(xt, o.x[1], tx);
    c.stroke(); c.strokeRect(x0, y1, x1 - x0, y0 - y1);
    if (o.xl && !o.nox) rich(c, o.xl, (x0 + x1) / 2, y0 + 23, "center");
    c.save(); c.translate(9, (y0 + y1) / 2); c.rotate(-Math.PI / 2); c.textBaseline = "middle"; rich(c, c.measureText(o.yl).width > y0 - y1 + 16 ? (/\[.*\]/.exec(o.yl) || [o.yl])[0].replace("photons", "ph") : o.yl, 0, 0, "center"); c.restore();
    return { X: X, Y: Y, x0: x0, x1: x1, y0: y0, y1: y1, inv: function (p) { return o.x[0] + (p - x0) / (x1 - x0) * (o.x[1] - o.x[0]); },
      clip: function (f) { c.save(); c.beginPath(); c.rect(x0, y1, x1 - x0, y0 - y1); c.clip(); f(); c.restore(); } };
  }
  function poly(c, pts, col, w, dash) {
    c.beginPath(); pts.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
    c.strokeStyle = col; c.lineWidth = w || 1.2; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]);
  }
  function dot(c, x, y, col, r, hollow) { c.beginPath(); c.arc(x, y, r || 3, 0, 7); c.fillStyle = hollow ? "#fff" : col; c.fill(); if (hollow) { c.lineWidth = 1; c.strokeStyle = col; c.stroke(); } }
  function arrow(c, x0, y0, x1, y1, both) {                                 // straight arrow with a slim filled head
    var a = Math.atan2(y1 - y0, x1 - x0); poly(c, [[x0, y0], [x1, y1]], "#000", 1);
    (both ? [[x1, y1, a], [x0, y0, a + Math.PI]] : [[x1, y1, a]]).forEach(function (q) { c.save(); c.translate(q[0], q[1]); c.rotate(q[2]); c.beginPath(); c.moveTo(0, 0); c.lineTo(-8, -2.6); c.lineTo(-8, 2.6); c.closePath(); c.fillStyle = "#000"; c.fill(); c.restore(); });
  }
  function legend(c, items, x, y) {
    items.forEach(function (it) {
      if (it.dot) dot(c, x + 11, y, it.col, 2.5, it.hollow); else poly(c, [[x, y], [x + 22, y]], it.col, it.w || 1.3, it.dash);
      x += 27 + note(c, it.t, x + 27, y) + 16;
    });
  }
  // Band-limited interpolation (Lanczos) of samples x at sample position p; w >= 1 is the kernel width in samples.
  function lanczos(x, p, w) {
    var a = Math.ceil(p - 3 * w), b = Math.floor(p + 3 * w), s = 0, k = 0;
    for (var i = a; i <= b; i++) {
      var u = (i - p) / w * Math.PI, h = Math.abs(u) < 1e-6 ? 1 : 3 * Math.sin(u) * Math.sin(u / 3) / (u * u);
      s += h * x[i < 0 ? 0 : i >= x.length ? x.length - 1 : i]; k += h;
    }
    return s / k;
  }
  // Points of a smooth curve through a trace between t0 and t1, over a width of n drawing units. Detail finer than
  // the line itself is averaged out. When a ringing period gets too narrow to draw, the outline {hi, lo} is returned.
  function curve(x, dt, t0, t1, n, sharp, fine) {
    var p0 = (t0 - S.T0) / dt, per = (t1 - t0) / dt / n, pts = [], i, k, hi = [], lo = [];
    if (per * dt > 8 && !sharp) {
      for (i = 0; i <= n; i += 2) {
        var h = -Infinity, l = Infinity;
        for (k = Math.max(0, Math.floor(p0 + (i - 2) * per)); k <= Math.min(x.length - 1, p0 + (i + 2) * per); k++) { if (x[k] > h) h = x[k]; if (x[k] < l) l = x[k]; }
        hi.push([i, h]); lo.push([i, l]);
      }
      return { hi: hi, lo: lo };
    }
    var w = Math.max(1, (fine || 1.5) * per), r = range(x, dt, t0, t1);
    for (i = 0; i <= n; i += 0.5) {
      var p = p0 + i * per, q = Math.floor(p), v;
      if (sharp) { v = x[Math.max(0, q)] + (p - q) * ((x[Math.min(x.length - 1, q + 1)] || 0) - x[Math.max(0, q)]); for (k = q + 1; k < p + per / 2 && k < x.length; k++) v = Math.max(v, x[k]); } else v = Math.max(r[0], Math.min(r[1], lanczos(x, p, w)));
      pts.push([i, v]);
    }
    return { pts: pts };
  }
  function trace(c, ax, x, dt, col, w, t0, t1, sharp) {
    if (t1 <= t0) return;
    var g = curve(x, dt, t0, t1, ax.X(t1) - ax.X(t0), sharp), at = function (q) { return [ax.X(t0) + q[0], ax.Y(q[1])]; };
    if (g.pts) return poly(c, g.pts.map(at), col, w);
    poly(c, g.hi.concat(g.lo.reverse()).map(at), col, 1); c.fillStyle = col; c.fill();
  }
  function smoothDb(q, ref) {
    var out = [], sum = [0], i, g = Math.pow(2, 1 / 24); for (i = 0; i < q.a.length; i++) sum.push(sum[i] + q.a[i] * q.a[i]);
    for (var f = 0.95; f <= 400; f *= 1.004) {
      var a = f / g / q.df, b = f * g / q.df, at = function (p) { p = Math.min(q.a.length - 0.001, p + 0.5); var k = Math.floor(p); return sum[k] + (p - k) * (sum[k + 1] - sum[k]); };
      out.push([f, 10 * Math.log10((at(b) - at(a)) / (b - a) / (ref || 1) + 1e-30)]);
    }
    return out;
  }
  function range(x, dt, t0, t1) {
    var a = Math.max(0, Math.floor((t0 - S.T0) / dt)), b = Math.min(x.length, Math.ceil((t1 - S.T0) / dt)), lo = Infinity, hi = -Infinity;
    for (var i = a; i < b; i++) { if (x[i] < lo) lo = x[i]; if (x[i] > hi) hi = x[i]; } return [lo, hi];
  }
  // While only the temperature changes the axes keep their largest range, so a shrinking pulse looks smaller.
  var held = {};
  function hold(id, lo, hi) { var h = held[id]; if (h) { lo = Math.min(lo, h[0]); hi = Math.max(hi, h[1]); } held[id] = [lo, hi]; return held[id]; }
  function chans() { return ["X", "Y"].filter(function (c) { return $("show" + c).checked; }); }

  // ---------- main plots ----------
  var axIn, axOut;
  function plot(cv, key, nox) {
    var s = SIG[key], c = ctxOf(cv), ch = s.shared ? ["X"] : chans(), now = nowAt(STAGES.findIndex(function (q) { return q.sig === key; })), run = now !== Infinity, ax;
    if (freq && !s.stems) {
      var sp = ch.map(function (k) { return S.spectrum(s.get(k), view.t0, view.t1, s.dt); }), top = -300;
      var dB = function (v) { return 20 * Math.log10(v + 1e-15); };
      sp.forEach(function (q) { for (var i = 1; i < q.a.length; i++) if (i * q.df >= 1) top = Math.max(top, dB(q.a[i])); });
      if (top < -200) top = 0;
      top = Math.ceil(top / 10) * 10 + 5;
      ax = axes(c, { x: [1, 400], log: true, y: [top - 85, top], nox: nox, xl: "Frequency [MHz]", yl: "Amplitude [" + ({ mV: "dBmV", V: "dBV", counts: "dB" }[s.unit] || "dB re 1 " + s.unit) + "]" });
      ax.clip(function () {
        poly(c, [[ax.X(33), ax.y0], [ax.X(33), ax.y1]], GREY, 1, [4, 3]);
        sp.forEach(function (q, j) {
          poly(c, smoothDb(q).map(function (p) { return [ax.X(p[0]), ax.Y(p[1])]; }), s.shared ? "#000" : COL[ch[j]], 1.7);
        });
      });
      note(c, "33 MHz", ax.X(33) + 5, ax.y1 + 17, "left");
      ax.freq = true; return ax;
    }
    if (s.stems) {
      var m = Math.max(8, Math.max.apply(null, ev.muons.map(function (q) { return q.E; }).concat(0)) * 1.1);
      ax = axes(c, { x: [view.t0, view.t1], y: [0, m], nox: nox, xl: "Time [ns]", yl: "Energy [MeV]" });
      ax.clip(function () { ev.muons.forEach(function (q) { if (q.t > now) return; poly(c, [[ax.X(q.t), ax.Y(0)], [ax.X(q.t), ax.Y(q.E)]], "#000", 1); dot(c, ax.X(q.t), ax.Y(q.E), "#000", 2.6); }); });
      return ax;
    }
    var lo = Infinity, hi = -Infinity, dc = key === "laser" || key === "fibre";
    ch.forEach(function (k) { var r = range(s.get(k), s.dt, view.t0, view.t1); lo = Math.min(lo, r[0]); hi = Math.max(hi, r[1]); });
    var meas = $("showM").checked && measured(key);
    if (meas) meas.y.forEach(function (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); });
    if (!isFinite(lo)) { lo = -1; hi = 1; }
    if (!dc) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    var hh = hold(key + view.t0 + view.t1 + ch, lo, hi); lo = hh[0]; hi = hh[1];
    var pad = (hi - lo) * 0.07 || 0.5; lo -= s.shared ? 0 : pad; hi += pad;
    ax = axes(c, { x: [view.t0, view.t1], y: [lo, hi], nox: nox, xl: "Time [ns]", yl: QTY[s.unit] + " [" + s.unit + "]" });
    ax.clip(function () {
      ch.forEach(function (k) {
        var col = s.shared ? "#000" : COL[k], x = s.get(k);
        trace(c, ax, x, s.dt, col, 1.7, view.t0, Math.min(now, view.t1), s.shared);
        if (key === "adc" && !run && ax.X(1.25) - ax.X(0) > 7) for (var i = Math.ceil((view.t0 - S.T0) / s.dt); S.T0 + i * s.dt <= view.t1; i++) dot(c, ax.X(S.T0 + i * s.dt), ax.Y(x[i]), col, 2.6);
      });
      if (meas) poly(c, meas.y.map(function (v, i) { return [ax.X(meas.t[i]), ax.Y(v)]; }), "#000", 1.3, [6, 4]);
      if (run && now > 0) poly(c, [[ax.X(now), ax.y0], [ax.X(now), ax.y1]], "#000", 1);
      if (hover !== null) poly(c, [[ax.X(hover), ax.y0], [ax.X(hover), ax.y1]], GREY, 1);
      if (drag) { c.fillStyle = "rgba(0,0,0,.08)"; c.fillRect(ax.X(drag[0]), ax.y1, ax.X(drag[1]) - ax.X(drag[0]), ax.y0 - ax.y1); }
    });
    if (meas) legend(c, [{ col: "#000", dash: [6, 4], t: meas.label }], ax.x1 - 48 - c.measureText(meas.label).width, ax.y0 - 18);
    return ax;
  }
  // Mean muon-tower pulse, placed on the present pulse. Before the RFoF: same peak. After: own level, best time shift.
  function measured(key) {
    if (evo.mode !== "single" || (key !== "sma" && key !== "lpf" && key !== "amp") || !ev.muons.length) return null;
    var w = D.tower, ch = chans()[0] || "X", m = S.measure(sim[ch].sma, S.DT, 400), at = S.T0 + m.at * S.DT, i, y, t;
    t = w.before.map(function (_, k) { return at + (k - w.pre) * w.dt; });
    if (key !== "lpf") { var p = Math.min.apply(null, w.before); return { t: t, y: w.before.map(function (v) { return v / p * m.peak; }), label: "Muon-tower mean, scaled to this pulse" }; }
    var g = Math.pow(10, (sim.op["total" + ch] - S.rfofGain(ch, 25)) / 20) / 1e3, best = 0, sh = 0, x = sim[ch].lpf;
    for (var d = -40; d <= 60; d += 0.625) { var q = 0; for (i = 0; i < 160; i++) q += w.after[i] * x[Math.round((t[i] + d - S.T0) / S.DT)]; if (q > best) { best = q; sh = d; } }
    y = w.after.map(function (v) { return v * g; });
    return { t: t.map(function (v) { return v + sh; }), y: y, label: "Muon-tower mean, shifted in time to line up" };
  }

  // ---------- the inside views ----------
  function chLegend(c, ax, extra) { legend(c, [{ col: COL.X, t: "X" }, { col: COL.Y, t: "Y" }].concat(extra || []), ax.x0, 11); }
  function frameRect(c, x, y, w, h) { c.lineWidth = 1; c.strokeStyle = "#000"; c.fillStyle = "#fff"; c.fillRect(px(x), px(y), Math.round(w), Math.round(h)); c.strokeRect(px(x), px(y), Math.round(w), Math.round(h)); }
  function mMuon(cv) {
    var c = ctxOf(cv), shower = evo.mode === "shower", pw = Math.min(c.H - 40, c.W * (shower ? 0.42 : 0.6)), px0 = shower ? c.W - pw - 4 : (c.W - pw) / 2, py = shower ? (c.H - pw) / 2 - 4 : 4;
    if (shower) {
      var R = 320, q = (c.W - pw - 34) / 2, cx = q + 1, cy = py + pw / 2, k = q / R;
      c.save(); c.beginPath(); c.arc(cx, cy, q, 0, 7); c.clip();
      c.fillStyle = "#000"; ev.map.forEach(function (m) { c.fillRect(cx + m[0] * k - 0.5, cy + m[1] * k - 0.5, 1, 1); });
      c.restore(); c.beginPath(); c.arc(cx, cy, q, 0, 7); c.strokeStyle = "#000"; c.lineWidth = 1; c.stroke();
      frameRect(c, cx + Math.min(evo.core, R) * k - 5, cy - 5, 9, 9);
      var by = Math.max(cy + q, py + pw) + 13; arrow(c, cx - q, by, cx + q, by, true); note(c, "640 m", cx, by, "center");
    }
    frameRect(c, px0, py, pw, pw);
    poly(c, [[px0 + pw / 2, py], [px0 + pw / 2, py + pw]], "#12a05a", 3); poly(c, [[px0, py + pw / 2], [px0 + pw, py + pw / 2]], "#12a05a", 3);   // shifter bars
    var yy = shower ? by : py + pw + 13; arrow(c, px0, yy, px0 + pw, yy, true); note(c, "90 cm", px0 + pw / 2, yy, "center");
    c.save(); c.beginPath(); c.rect(px0 + 1, py + 1, pw - 2, pw - 2); c.clip();
    ev.muons.slice(0, 600).forEach(function (m) {
      var x = px0 + 6 + m.x / 0.9 * (pw - 12), y = py + 6 + m.y / 0.9 * (pw - 12), tail = 80 * Math.sqrt(1 - m.cos * m.cos), n = ev.muons.length;
      if (tail > 1) poly(c, [[x, y], [x - tail * Math.cos(m.phi), y - tail * Math.sin(m.phi)]], "#000", n > 80 ? 0.5 : 1);
      dot(c, x, y, "#000", n > 80 ? 1.4 : n > 1 ? 2.2 : 3);
    });
    c.restore();
    if (ev.muons.length === 1) { var m = ev.muons[0]; note(c, "*μ*", px0 + 6 + m.x / 0.9 * (pw - 12) + (m.x > 0.8 ? -14 : 8), py + 6 + m.y / 0.9 * (pw - 12) + (Math.sin(m.phi) > 0 ? 8 : -8)); }
    return shower ? "Left: the muons on the ground around the shower core, with the panel as a square. Right: the hits on the panel. The shower has " + big(ev.nShower) + " muons, " + sig(ev.density) + " per m² at the panel, and their arrival times spread over about " + fmt(ev.sigma, 0) + " ns."
      : "The panel seen from above, with the shifter bars in green. The dot is the point of impact and the line shows the direction the muon came from.";
  }
  function mScint(cv) {
    var c = ctxOf(cv), h = 60, y = c.H / 2 - h / 2, x0 = 4, w = c.W - 50, n = Math.min(ev.muons.length, 12);
    frameRect(c, x0, y, w, h);
    for (var i = 0; i < n; i++) {
      var m = ev.muons[i], x = x0 + 30 + m.x / 0.9 * (w - 60), tn = Math.sqrt(1 / (m.cos * m.cos) - 1) * (Math.cos(m.phi) > 0 ? 1 : -1);
      c.save(); c.beginPath(); c.rect(x0 + 1, y + 1, w - 2, h - 2); c.clip();
      for (var j = 0, rays = n > 4 ? 4 : 8; j < rays; j++) {
        var a = (j + 0.5) / rays * 6.283, bx = x, by = y + h / 2, l = n > 4 ? 50 : 130, p = [[bx, by]], dx = Math.cos(a), dy = Math.sin(a);
        while (l > 0) { var s = Math.min(l, 1); bx += dx * s; by += dy * s; if (by < y + 2 || by > y + h - 2) dy = -dy; l -= s; p.push([bx, by]); }
        poly(c, p, "#999", 0.7);
      }
      c.restore();
      arrow(c, x - tn * 82, y + h / 2 - 82, x + tn * 82, y + h / 2 + 82); if (n === 1) note(c, "*μ*", x - tn * 82 + 8, y + h / 2 - 78);
    }
    arrow(c, x0 + w + 12, y, x0 + w + 12, y + h, true); note(c, "3 cm", x0 + w + 12, y + h / 2, "center");
    var E = ev.muons.reduce(function (q, m) { return q + m.E; }, 0);
    return "Cross-section of the panel, with the muon track and a few light paths (grey). The muon energy loss of " + fmt(E) + " MeV gives about " + big(E * S.C.photonsPerMeV) + " photons.";
  }
  function mWls(cv) {
    var c = ctxOf(cv), ax = axes(c, { x: [380, 620], y: [0, 1.2], xl: "Wavelength [nm]", yl: "Relative intensity" });
    function curve(m, a, b) { var p = []; for (var l = 380; l <= 620; l += 2) p.push([ax.X(l), ax.Y(Math.exp(-0.5 * Math.pow((l - m) / (l < m ? a : b), 2)))]); return p; }
    ax.clip(function () { poly(c, curve(434, 10, 22), "#000", 1.3); poly(c, curve(494, 11, 26), "#000", 1.3, [6, 4]); });
    note(c, "434 nm", ax.X(434), ax.Y(1.09), "center"); note(c, "494 nm", ax.X(496), ax.Y(1.09), "center");
    return "Light from the scintillator (solid) and light re-emitted by the shifter (dashed). The band shapes are schematic.";
  }
  function mSipm(cv) {
    var c = ctxOf(cv), ch = chans()[0] || "X", now = Math.min(nowAt(3), view.t1), g = 10, w = Math.max(30, Math.min((c.W - 3 * g - 2) / 4, 120, c.H - 112)), n = 138, k, y = 2, cnt = 0, dk = 0;
    for (k = 0; k < 4; k++) frameRect(c, k * (w + g), y, w, w);
    sim[ch].fired.forEach(function (f) {
      if (f[0] < view.t0 || f[0] > now) return;
      var s = Math.floor(f[1] / 18980), i = f[1] % 18980, x = s * (w + g) + 4 + (i % n) / n * (w - 8), yy = y + 4 + Math.floor(i / n) / n * (w - 8), r = cnt > 4000 ? 1 : 2;
      if (f[2]) { dk++; poly(c, [[x - 3, yy - 3], [x + 3, yy + 3]], "#000", 1); poly(c, [[x - 3, yy + 3], [x + 3, yy - 3]], "#000", 1); } else { cnt++; c.fillStyle = "#000"; c.fillRect(x - r / 2, yy - r / 2, r, r); }
    });
    var by = px(y + w + 68), o = sim.op, X = function (v) { return px(12 + (v - 23.5) / 7 * (c.W - 24)); }, v, bv = par.biasMode === "fixed" ? par.vbias : o.vbias;
    poly(c, [[X(23.5), by], [X(30.5), by]], "#000", 1);
    for (v = 24; v <= 30; v++) { poly(c, [[X(v), by], [X(v), by - 5]], "#000", 1); note(c, String(v), X(v), by + 12, "center"); }
    note(c, "Voltage [V]", c.W / 2, by + 31, "center");
    poly(c, [[X(o.vbr), by], [X(o.vbr), by - 34]], "#000", 1); poly(c, [[X(bv), by], [X(bv), by - 34]], "#000", 1);
    var low = bv < o.vbr; note(c, "*V*_{BR}", X(o.vbr) + (low ? 5 : -5), by - 30, low ? "left" : "right"); note(c, "*V*_{bias}", X(bv) + (low ? -5 : 5), by - 30, low ? "right" : "left");
    if (X(bv) - X(o.vbr) > 18) { arrow(c, X(o.vbr), by - 20, X(bv), by - 20, true); if (X(bv) - X(o.vbr) > 50) note(c, "Δ*V*", (X(o.vbr) + X(bv)) / 2, by - 20, "center"); }
    return "Top: microcells of the four sensors of channel " + ch + " fired by light (" + cnt.toLocaleString("en") + ", dots) and by dark counts (" + dk + ", crosses). Bottom: the overvoltage is " + fmt(o.ov, 2) + " V, which gives a gain of " + fmt(o.gain / 1e6) + " million.";
  }
  function tCurve(cv, sets, yl, y) {
    var c = ctxOf(cv), ax = axes(c, { x: [-15, 67], y: y, xl: "Temperature [°C]", yl: yl, top: 24 });
    ax.clip(function () {
      poly(c, [[ax.X(par.T), ax.y0], [ax.X(par.T), ax.y1]], GREY, 1, [4, 3]);
      sets.forEach(function (s) {
        var p = []; for (var t = -15; t <= 67; t++) p.push([ax.X(t), ax.Y(s.f(t))]); poly(c, p, s.col, s.faint ? 0.9 : 1.4, s.dash);
        s.T.forEach(function (t, i) { dot(c, ax.X(t), ax.Y(s.G[i]), s.col, 2.6, true); });
        if (!s.faint) dot(c, ax.X(par.T), ax.Y(s.f(par.T)), s.col, 3.6);
      });
    });
    legend(c, sets.map(function (s) { return { col: s.col, t: s.t, dash: s.dash }; }), ax.x0, 11); return ax;
  }
  function mAmp(cv) {
    tCurve(cv, ["cc", "cv"].map(function (m) { return { f: function (t) { return S.ampGain(t, m); }, T: D.amp[m].T, G: D.amp[m].G, col: "#000", dash: m === "cv" ? [6, 4] : null, faint: par.ampMode !== m, t: m === "cc" ? "Constant current" : "Constant voltage" }; }), "Gain [dB]", [15.6, 17.1]);
    return "Gain at 10 MHz against temperature, measured (circles). At the present temperature (dot) it is " + fmt(sim.op.ampDb, 2) + " dB.";
  }
  function mTx(cv) {
    tCurve(cv, ["X", "Y"].map(function (k) { return { f: function (t) { return S.rfofGain(k, t) - S.rfofGain(k, 25); }, T: D.rfof.T, G: D.rfof["gain" + k].map(function (v) { return v - S.rfofGain(k, 25); }), col: COL[k], t: k }; }), "Gain change [dB]", [-3.3, 1.1]);
    return "Gain of the whole link relative to 25 °C, measured with only the transmitter heated (circles), and the fit used in the model (lines).";
  }
  function mSma(cv) {
    var c = ctxOf(cv), X = function (v) { return px(14 + (v + 75) / 85 * (c.W - 28)); }, y = px(c.H / 2), v;
    poly(c, [[X(-75), y], [X(10), y]], "#000", 1);
    for (v = -70; v <= 10; v += 10) { poly(c, [[X(v), y], [X(v), y + (v % 20 ? 6 : 3)]], "#000", 1); if (v % 20) note(c, fmt(v, 0), X(v), y + 17, "center"); }
    note(c, "Peak level [dBm]", c.W / 2, y + 38, "center");
    var ch = chans()[0] || "X", a = S.dbm(stat(ch, "sma").peak), b = S.dbm(stat(ch, "hpf").peak);
    poly(c, [[X(-45), y], [X(-45), y - 84]], GREY, 1, [4, 3]); arrow(c, X(-45), y - 76, X(-45) - 34, y - 76); note(c, "linear range", X(-45) - 40, y - 76, "right");
    [[a, "at the cable", 26], [b, "after the filter", 50]].forEach(function (q) { if (!isFinite(q[0])) return; var x = X(q[0]); poly(c, [[x, y], [x, y - q[2] + 9]], "#000", 1); dot(c, x, y, COL[ch], 3.6); note(c, q[1] + ", " + fmt(q[0], 0), x + (x < c.W - 130 ? -4 : 4), y - q[2], x < c.W - 130 ? "left" : "right"); });
    return "Peak of the pulse on channel " + ch + " before and after the RFoF input filter. The link was measured to be linear up to −45 dBm at mid-band. Only the part that passes the filter counts against that limit.";
  }
  function energy(x) {                                                      // of the pulse, with the noise before it taken off
    var a = Math.round((-60 - S.T0) / S.DT), b = Math.min(x.length, Math.round((2000 - S.T0) / S.DT)), m = 0, n = 0, e = 0, i;
    for (i = 8; i < a; i++) m += x[i]; m /= a - 8; for (i = 8; i < a; i++) n += (x[i] - m) * (x[i] - m); n /= a - 8;
    for (i = a; i < b; i++) e += (x[i] - m) * (x[i] - m) - n; return Math.max(0, e);
  }
  function bode(cv, full) {
    var c = ctxOf(cv), ax = axes(c, { x: [1, 400], log: true, y: [-85, 8], xl: "Frequency [MHz]", yl: "Relative level [dB]", top: 24 }), ch = chans()[0] || "X";
    var q = S.spectrum(sim[ch].sma, view.t0, view.t1, S.DT), m = 0, i, p = [], h = [], v = D.rfof.vna, ref = 0, n = 0, f;
    for (i = 1; i < q.a.length; i++) if (i * q.df >= 1) m = Math.max(m, q.a[i]);
    p = smoothDb(q, m * m).map(function (v) { return [ax.X(v[0]), ax.Y(v[1])]; });
    for (f = 1; f <= 400; f *= 1.012) h.push([ax.X(f), ax.Y(20 * Math.log10((par.noFilter ? 1 : S.rfofFilter(ch, f * 1e6)) * (full ? S.lpf(f * 1e6) : 1) + 1e-9))]);
    v.f.forEach(function (x, k) { if (x > 60) { ref += v[ch][k]; n++; } }); ref /= n;
    ax.clip(function () {
      poly(c, p.concat([[ax.x1, ax.y0], [ax.X(1), ax.y0]]), "rgba(0,0,0,0)", 0.1); c.fillStyle = "rgba(0,0,0,.09)"; c.fill(); poly(c, p, "#888", 0.8);
      poly(c, h, "#000", 1.4);
      if (!par.noFilter) v.f.forEach(function (x, k) { if (x >= 1 && k % (x > 60 ? 8 : 1) === 0 && v[ch][k] - ref > -62) dot(c, ax.X(x), ax.Y(v[ch][k] - ref), COL[ch], 2.2, true); });
      if (full) poly(c, [[ax.X(375), ax.y0], [ax.X(375), ax.y1]], GREY, 1, [4, 3]);
    });
    legend(c, [{ col: "#ccc", w: 8, t: "Pulse" }, { col: "#000", t: "Filter" }].concat(par.noFilter ? [] : [{ col: COL[ch], dot: 1, hollow: 1, t: "Measured " + ch }]), ax.x0, 11);
    return ev.muons.length && sim.op.ov > 0 ? "Response of the " + (full ? "two filters" : "filter") + " and spectrum of the SiPM pulse, each relative to its maximum." + (par.noFilter ? "" : " Of the energy of this pulse, " + fmt(100 * energy(sim[ch].hpf) / energy(sim[ch].sma), 3) + " % passes.") : "No pulse to compare with the filter.";
  }
  function mHpf(cv) { return bode(cv, false); }
  function mLpf(cv) { return bode(cv, true); }
  function mLaser(cv) {
    var c = ctxOf(cv), C = S.C, b = C.pBias / C.eta, ax = axes(c, { x: [0, 40], y: [0, 4], xl: "Current above threshold [mA]", yl: "Optical power [mW]", top: 24 });
    poly(c, [[ax.X(0), ax.Y(0)], [ax.X(40), ax.Y(4)]], "#000", 1.2);
    var sl = Math.atan2(ax.Y(4) - ax.Y(0), ax.X(40) - ax.X(0)), nx = -Math.sin(sl), ny = Math.cos(sl);
    ["X", "Y"].forEach(function (k, i) { var r = range(sim[k].laser, S.DT, view.t0, view.t1), q = r.map(function (v) { return [ax.X(v / C.eta), ax.Y(v)]; }), at = function (p, d) { d *= i ? 1 : -1; return [p[0] + nx * d, p[1] + ny * d]; };
      poly(c, [at(q[0], 9), at(q[1], 9)], COL[k], 1.4); q.forEach(function (p) { poly(c, [at(p, 5), at(p, 13)], COL[k], 1.4); }); });
    dot(c, ax.X(b), ax.Y(C.pBias), "#000", 3.2); note(c, "bias point", ax.X(b) + 18, ax.Y(C.pBias) + 22); chLegend(c, ax);
    var w = range(sim.X.laser, S.DT, view.t0, view.t1);
    return "Light output against current. The bars show the swing of this event, " + sig(w[1] - w[0]) + " mW on X. Slope and bias point are typical values, not measured.";
  }
  function mFibre(cv) {
    var c = ctxOf(cv), ax = axes(c, { x: [0, 10], y: [0, 7.5], xl: "Fibre length [km]", yl: "Signal loss [dB]", top: 24 });
    ["X", "Y"].forEach(function (k) { var a = 2 * S.C["alpha" + k]; poly(c, [[ax.X(0), ax.Y(0)], [ax.X(10), ax.Y(10 * a)]], COL[k], 1.4, k === "Y" ? [6, 4] : null); dot(c, ax.X(par.km), ax.Y(par.km * a), COL[k], 3.6); });
    legend(c, [{ col: COL.X, t: "X, " + fmt(S.C.alphaX, 2) + " dB/km" }, { col: COL.Y, t: "Y, " + fmt(S.C.alphaY, 2) + " dB/km", dash: [6, 4] }], ax.x0, 11);
    return "At " + fmt(par.km) + " km the signal loses " + fmt(2 * S.C.alphaX * par.km, 2) + " dB on X and " + fmt(2 * S.C.alphaY * par.km, 2) + " dB on Y, and arrives " + fmt(4.9 * par.km) + " µs later.";
  }
  function mPd(cv) {
    var c = ctxOf(cv), o = sim.op, opt = 20 * Math.log10(S.C.eta * S.C.resp / 2), end = {};
    var ax = axes(c, { x: [-0.4, 4.4], y: [-5, 65], xt: [0, 1, 2, 3, 4], xn: ["Input", "Transmitter", "Laser, PD", "Fibre", "Receiver"], yl: "Cumulative gain [dB]", top: 24 });
    ["X", "Y"].forEach(function (ch, i) { var g = [0, o["tx" + ch], opt, -2 * o["fib" + ch], o["rx" + ch]], s = 0, p = g.map(function (v, k) { s += v; return [ax.X(k), ax.Y(s)]; }); end[ch] = s; ax.clip(function () { poly(c, p, COL[ch], 1.3); p.forEach(function (q) { dot(c, q[0], q[1], COL[ch], i ? 4.6 : 2.6, !!i); if (i) dot(c, q[0], q[1], COL.X, 2.6); }); }); });
    chLegend(c, ax);
    return "Gain from the RFoF input up to each stage, " + fmt(end.X) + " dB on X and " + fmt(end.Y) + " dB on Y in total. The total is measured; how it divides between the two amplifiers is assumed.";
  }
  function mRx(cv) {
    var c = ctxOf(cv), M = 3, ax = axes(c, { x: [0, M], y: [0, 2.5], xl: "Output without compression [V]", yl: "Output [V]", top: 24 }), w = [];
    ax.clip(function () {
      poly(c, [[ax.x0, ax.Y(0.85)], [ax.x1, ax.Y(0.85)]], GREY, 1, [4, 3]);
      poly(c, [[ax.X(0), ax.Y(0)], [ax.X(M), ax.Y(M)]], GREY, 1, [4, 3]);
      ["X", "Y"].forEach(function (k) { var s = D.rfof["sat" + k], p = []; for (var v = 0; v <= M; v += 0.03) p.push([ax.X(v), ax.Y(S.rapp(v, s[0], s[1]))]); poly(c, p, COL[k], 1.4);
        var r = range(sim[k].pd, S.DT, view.t0, view.t1), a = Math.max(-r[0], r[1]) * Math.pow(10, sim.op["rx" + k] / 20) / 1e3; w.push(k + " " + sig(S.rapp(a, s[0], s[1])) + " V"); dot(c, ax.X(Math.min(a, M)), ax.Y(S.rapp(a, s[0], s[1])), COL[k], 3.6); });
    });
    note(c, "ADC full scale", ax.x1 - 10, ax.Y(0.85) + 13, "right"); chLegend(c, ax);
    return "Compression of the receiver. The dots mark the peak of this event, " + w.join(" and ") + ". The ADC reaches full scale well before the amplifier compresses.";
  }
  function mAdc(cv) {
    var ch = chans()[0] || "X", c = ctxOf(cv), m = S.measure(sim[ch].adc, SIG.adc.dt, view.t1), t = m.t, full = par.bits === 8 ? 128 : 8192;
    var ax = axes(c, { x: [t - 26, t + 34], y: [-full * 1.06, full * 1.06], xl: "Time [ns]", yl: "Counts", left: 60 });
    ax.clip(function () {
      [-full, full].forEach(function (v) { poly(c, [[ax.x0, ax.Y(v)], [ax.x1, ax.Y(v)]], GREY, 1, [4, 3]); });
      trace(c, ax, sim[ch].lpf.map(function (v) { return v / 0.85 * full; }), S.DT, "#999", 1.3, t - 26, t + 34);
      var a = Math.ceil((t - 26 - S.T0) / 1.25), b = a + 48; for (var i = a; i < b; i++) { var x = ax.X(S.T0 + i * 1.25), y = ax.Y(sim[ch].adc[i]); poly(c, [[x, ax.Y(0)], [x, y]], COL[ch], 0.8); dot(c, x, y, COL[ch], 2.2); }
    });
    return "The largest swing on channel " + ch + ": the voltage (grey) and the stored samples, 1.25 ns apart (dots). The dashed lines mark full scale.";
  }

  // ---------- numbers ----------
  function stat(ch, key) { var s = SIG[key]; return S.measure(s.get(ch), s.dt, view0().t1); }
  function stats() {
    var s = SIG[STAGES[stage].sig], t = $("stats"), h = "";
    if (s.stems) {
      h = "<tbody><tr><th>Muons on the panel</th><td>" + ev.muons.length + "</td></tr><tr><th>Total energy</th><td>" + fmt(ev.muons.reduce(function (a, m) { return a + m.E; }, 0)) + " MeV</td></tr><tr><th>Last one arrives after</th><td>" + fmt(ev.muons.length ? ev.muons[ev.muons.length - 1].t : 0, 0) + " ns</td></tr></tbody>";
    } else {
      var ch = s.shared ? ["X"] : ["X", "Y"], m = ch.map(function (c) { return stat(c, STAGES[stage].sig); });
      var row = function (n, f) { return "<tr><th>" + n + "</th>" + m.map(function (q, i) { return "<td>" + f(q, ch[i]) + "</td>"; }).join("") + "</tr>"; };
      h = (s.shared ? "" : "<thead><tr><th></th>" + ch.map(function (c) { return "<th><span class='key' style='background:" + COL[c] + "'></span>" + c + "</th>"; }).join("") + "</tr></thead>") + "<tbody>" +
        row("Peak", function (q) { return sig(q.peak) + " " + s.unit; });
      if (!s.shared) h += row(STAGES[stage].sig === "sipm" ? "Dark counts, rms" : "Noise, rms", function (q) { return sig(q.noise) + " " + s.unit; }) + (STAGES[stage].sig === "sipm" ? "" : row("Peak / noise", function (q) { return q.noise ? fmt(Math.abs(q.peak) / q.noise) : "–"; }));
      if (evo.mode === "single") h += row("Width at half height", function (q) { return fmt(q.width) + " ns"; });
      if (s.unit === "mV" || s.unit === "V") h += row("Equivalent sine", function (q) { return fmt(S.dbm(q.peak * (s.unit === "V" ? 1e3 : 1))) + " dBm"; });
      h += "</tbody>";
    }
    t.innerHTML = h;
  }
  function levels() {
    var c = ctxOf($("levels")), keys = [["sipm", "SiPM"], ["amp", "Amplifier"], ["hpf", "Filter"], ["tx", "Transmitter"], ["pd", "Photodiode"], ["rx", "Receiver"]];
    var ax = axes(c, { x: [-0.5, 5.5], y: [-110, 35], xt: [0, 1, 2, 3, 4, 5], xn: keys.map(function (q, i) { return c.W < 520 && i % 2 ? "" : q[1]; }), yl: "Level [dBm]", top: 24 }), at = {};
    ["X", "Y"].forEach(function (ch, j) {
      var p = [], n = []; keys.forEach(function (q, i) { var s = SIG[q[0]], m = stat(ch, q[0]), f = s.unit === "V" ? 1e3 : 1; p.push([ax.X(i), ax.Y(Math.max(-110, S.dbm(m.peak * f)))]); n.push([ax.X(i), ax.Y(Math.max(-110, S.dbm(m.noise * f * Math.SQRT2)))]); });
      at[ch] = p; poly(c, n, COL[ch], 1, [5, 3]); poly(c, p, COL[ch], 1.3); p.forEach(function (q) { dot(c, q[0], q[1], COL[ch], j ? 4.6 : 2.6, !!j); });
    });
    at.X.forEach(function (q, i) { dot(c, q[0], q[1], COL.X, 2.6); var v = S.dbm(stat("X", keys[i][0]).peak * (SIG[keys[i][0]].unit === "V" ? 1e3 : 1)), up = i === 2 || i === 4 ? 1 : -1; if (isFinite(v)) note(c, fmt(v, 0), q[0], (up < 0 ? Math.min : Math.max)(q[1], at.Y[i][1]) + up * 16, "center"); });
    var pk = c.W < 420 ? "" : ", peak"; legend(c, [{ col: COL.X, t: "X" + pk }, { col: COL.Y, t: "Y" + pk }, { col: COL.X, dash: [5, 3], t: "X, noise" }, { col: COL.Y, dash: [5, 3], t: "Y, noise" }], ax.x0, 11);
  }
  function corr(a, i, j) { var n = a.length, mi = 0, mj = 0, x = 0, y = 0, z = 0; a.forEach(function (q) { mi += q[i] / n; mj += q[j] / n; }); a.forEach(function (q) { x += (q[i] - mi) * (q[j] - mj); y += (q[i] - mi) * (q[i] - mi); z += (q[j] - mj) * (q[j] - mj); }); return x / Math.sqrt(y * z); }
  function scatter() {
    var c0 = ctxOf($("scatter")), W = c0.W / 2, a = many ? many.pts : [], mx = [1, 1, 1];
    if (!a.length) { note(c0, "No muons simulated yet.", c0.W / 2, c0.H / 2, "center"); return; }
    a.forEach(function (q) { for (var i = 0; i < 3; i++) mx[i] = Math.max(mx[i], q[i] * 1.05); });
    [[1, "SiPM board peak [mV]"], [2, "ADC swing [counts]"]].forEach(function (p, k) {
      c0.save(); c0.translate(k * W, 0); c0.W = W; var ax = axes(c0, { x: [0, Math.min(5, mx[0])], y: [0, mx[p[0]]], xl: "Relative light", yl: p[1], top: 24, left: 56 });
      ax.clip(function () { c0.globalAlpha = 0.6; c0.lineWidth = 0.8; c0.strokeStyle = "#000"; a.forEach(function (q) { c0.beginPath(); c0.arc(ax.X(q[0]), ax.Y(q[p[0]]), 2, 0, 7); c0.stroke(); }); c0.globalAlpha = 1; });
      if (a.length > 20) note(c0, "*r* = " + fmt(corr(a, 0, p[0]), 2), ax.x0, 11, "left"); c0.restore();
    });
  }
  function runMany() {
    var b = $("many"), o = Object.assign({}, evo, { mode: "single" }), p = Object.assign({}, par), tag = many = { pts: [], clip: 0 }, s0 = (Math.random() * 1e9) | 0; b.disabled = true;
    (function step() {
      if (many !== tag) { b.disabled = false; return; }
      for (var i = 0; i < (anim ? 1 : 4); i++) {
        o.zenith = zenith() * 180 / Math.PI; var e = S.makeEvent(o, s0 + many.pts.length * 37), r = S.simulate(e, p), m = e.muons[0];
        many.pts.push([S.light(m), Math.abs(S.measure(r.X.sma, S.DT, 460).peak), S.measure(r.X.adc, 2 * S.DT, 460).pp]); if (r.X.clipped) many.clip++;
      }
      if (!$("tabLight").hidden && many.pts.length % 8 < 4) scatter(); $("manyText").textContent = many.pts.length + " of 400";
      if (many.pts.length < 400) setTimeout(step, 0);
      else { b.disabled = false; $("manyText").textContent = many.clip ? many.clip + " of 400 clipped the ADC on X." : "Channel X, none clipped."; }
    })();
  }

  // ---------- the chain figure ----------
  var NX = [75, 203, 307, 411, 515, 619, 723, 827, 931, 1035, 1140, 1244, 1348, 1466], YX = 152, YY = 272, YM = 212;
  function box(x, y, f) { return "<rect class='box' x='" + (x - 35) + "' y='" + (y - 35) + "' width='70' height='70' rx='9' fill='" + f + "'/>"; }
  function tri(x, y, f) { return "<path class='box' fill='" + f + "' d='M" + (x - 35) + " " + (y - 35) + "L" + (x + 35) + " " + y + "L" + (x - 35) + " " + (y + 35) + "Z'/>"; }
  function g(x, y, d) { return "<path class='glyph' transform='translate(" + x + " " + y + ")' d='" + d + "'/>"; }
  var DIODE = "M-25 0H25M-13 -12V12L12 0ZM12 -13V13", WAVES = "M-26 -18q13 -11 26 0t26 0M-26 2q13 -11 26 0t26 0M-26 22q13 -11 26 0t26 0";
  var RAYI = "M-23 -25l8 8m0 -5v5h-5M-14 -27l8 8m0 -5v5h-5", RAYO = "M0 -18l8 -8m-5 0h5v5M9 -18l8 -8m-5 0h5v5";
  function glyph(i, x, y, top) {
    var t = top ? 0 : 1, f = { 3: "#ccccff", 4: "#ccccff", 5: "#fff", 6: ["#00ccff", "#99ffff"][t], 7: ["#00ccff", "#99ffff"][t], 8: ["#00ccff", "#99ffff"][t], 10: ["#669999", "#99cccc"][t], 11: ["#669999", "#99cccc"][t], 12: ["#669999", "#99cccc"][t], 13: ["#669999", "#99cccc"][t] }[i];
    if (i === 3 || i === 10) return box(x, y, f) + g(x, y, DIODE + RAYI);
    if (i === 8) return box(x, y, f) + g(x, y, DIODE + RAYO);
    if (i === 4 || i === 7 || i === 11) return tri(x, y, f);
    if (i === 5) return box(x, y, f) + g(x, y, "M-25 0H-16M16 0H25M-16 -8H16V8H-16Z");
    if (i === 6) return box(x, y, f) + g(x, y, WAVES + "M-6 -5l12 12M-6 15l12 12");
    if (i === 12) return box(x, y, f) + g(x, y, WAVES + "M-6 -25l12 12M-6 -5l12 12");
    if (i === 13) return "<path class='box' fill='" + f + "' d='M" + (x - 45) + " " + y + "l38 -38h58v76h-58Z'/><text class='ttl' x='" + (x + 12) + "' y='" + (y + 6) + "'>ADC</text>";
    return "";
  }
  // Small screen behind each trace: 8 by 4 divisions, like an oscilloscope
  var SCREEN = (function () {
    var d = "", i; for (i = 1; i < 8; i++) d += "M" + i * 12 + " 0V56"; for (i = 1; i < 4; i++) d += "M0 " + i * 14 + "H96";
    return "<rect class='scr' width='96' height='56'/><path class='grd' d='" + d + "'/><rect class='scr edge' width='96' height='56'/>";
  })();
  function build() {
    var h = "<svg viewBox='0 -16 1520 456' role='group'><defs><marker id='ar' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto'><path d='M1 1L9 5L1 9' fill='none' stroke='#000' stroke-width='1.6'/></marker>" +
      "<clipPath id='now' clipPathUnits='objectBoundingBox'><rect id='nowR' x='0' y='-5' width='1' height='11'/></clipPath></defs>";
    function wire(d) { h += "<path class='wire' marker-end='url(#ar)' d='" + d + "'/>"; }
    STAGES.forEach(function (s, i) {
      var x = NX[i], w = i ? 102 : 136, shared = i < 3 || i === 9;
      h += "<g class='node' data-i='" + i + "' tabindex='0' role='button' aria-label='" + s.name + "'><rect class='sel' x='" + (x - w / 2) + "' y='-14' width='" + w + "' height='" + (i < 3 ? 112 : shared ? 306 : 452) + "' rx='10'/>";
      (shared ? [["X", YM, 1]] : [["X", YX, 1], ["Y", YY, 0]]).forEach(function (r) {
        if (i < 3) h += "";
        else if (i === 9) h += box(x, YM, "#fff") + g(x, YM, "M-26 0H-16M16 0H26M-16 -8H16V8H-16ZM-10 17L14 -23m-8 2l8 -2l1 8");
        else h += glyph(i, x, r[1], r[2]);
        var sy = r[2] ? 4 : 364;
        h += "<g transform='translate(" + (x - 48) + " " + sy + ")'>" + SCREEN + "<path class='sp' id='s" + i + r[0] + "' stroke='" + (i < 3 ? "#000" : COL[r[0]]) + "'/></g>";
        h += "<text class='pk' id='p" + i + r[0] + "' x='" + x + "' y='" + (r[2] ? -1 : 433) + "'></text><text class='div' id='d" + i + r[0] + "' x='" + x + "' y='" + (r[2] ? 72 : 359) + "'></text>";
        if (!shared) h += "<text class='par' id='a" + i + r[0] + "' x='" + (x - (i === 4 || i === 7 || i === 11 ? 4 : 0)) + "' y='" + (r[1] + 51) + "'></text>";
      });
      var tt = { 0: "Muon", 1: "Scintillator", 2: "λ-Shift", 9: "Fibre" }[i]; if (tt) h += "<text class='ttl' x='" + x + "' y='" + (i < 3 ? 91 : YM - 44) + "'>" + tt + "</text>";
      if (i === 9) h += "<text class='par' id='a9' x='" + x + "' y='262'></text>";
      if (i === 3 || i === 5) h += [YX, YY].map(function (y) { return "<text class='ttl' x='" + x + "' y='" + (y - 42) + "'>" + (i === 3 ? "SiPM" : "SMA") + "</text>"; }).join("");
      h += "</g>";
    });
    [[152], [272]].forEach(function (r) { var y = r[0]; [[448, 476], [553, 580], [656, 684], [760, 788], [865, 892], [1177, 1205], [1282, 1309], [1385, 1418]].forEach(function (q) { wire("M" + q[0] + " " + y + "H" + q[1]); }); wire("M968 " + y + "H983V212H996"); wire("M1072 212H1087V" + y + "H1101"); });
    h += "<path class='wire' d='M880 105V97H1191V105'/><path class='wire' d='M880 334V342H1191V334'/><text class='ttl' x='1035' y='92'>λ = 1270 nm</text><text class='ttl' x='1035' y='360'>λ = 1330 nm</text><text class='scale' x='27' y='433'>All screens <tspan id='tdiv'></tspan>; laser and fibre without steady light</text><circle class='pkt' id='kX' r='4.5' fill='" + COL.X + "'/><circle class='pkt' id='kY' r='4.5' fill='" + COL.Y + "'/></svg>";
    $("fig").insertAdjacentHTML("afterbegin", h);
    $("chain").addEventListener("click", function (e) { var n = e.target.closest(".node"); if (n) select(+n.dataset.i); });
    $("chain").addEventListener("keydown", function (e) {
      var n = e.target.closest(".node"); if (!n) return; var i = +n.dataset.i;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(i); }
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); i = Math.max(0, Math.min(STAGES.length - 1, i + (e.key === "ArrowRight" ? 1 : -1))); select(i); $("chain").querySelector("[data-i='" + i + "']").focus(); }
    });
  }
  var SW = 96, SH = 56;
  // Time base of the small screens: 8 divisions, trigger one division from the left.
  function base() { var last = ev.muons.length ? ev.muons[ev.muons.length - 1].t : 0, d = [50, 100, 200, 500].filter(function (q) { return 7 * q >= last + 300; })[0] || 500; return { t0: -d, t1: 7 * d, div: d }; }
  // Vertical scale: the smallest 1-2-2.5-5 step that fits the trace in 4 divisions. Zero is on a grid line: the
  // centre for ringing signals, one division from the top for the negative SiPM pulses, the bottom for light.
  function scale(lo, hi, ring) {
    if (ring) { hi = Math.max(-lo, hi); lo = -hi; }
    var zero = ring ? 2 : lo < 0 ? 1 : 0, down = ring ? hi / 2 : lo < 0 ? -lo / 3 : hi / 4;
    for (var e = Math.floor(Math.log10(down || 1)) - 1; ; e++) for (var k = 0; k < 4; k++) {
      var d = [1, 2, 2.5, 5][k] * Math.pow(10, e); if (d * 1.04 < down || (zero === 1 && hi > d)) continue;
      return { div: d, Y: function (v) { return (zero ? zero * SH / 4 - v / d * SH / 4 : SH - v / d * SH / 4).toFixed(2); } };
    }
  }
  function per(d, u) { d = +d.toPrecision(3); return (d >= 1 ? d.toLocaleString("en") : String(d)) + " " + u + "/div"; }
  function sparks() {
    var op = sim.op;
    STAGES.forEach(function (st, i) {
      var s = SIG[st.sig];
      (i < 3 || i === 9 ? ["X"] : ["X", "Y"]).forEach(function (ch) {
        var d = "", k, r, p;
        var v = base(), q, unit = s.unit.replace("photons", "ph").replace("counts", "cts");
        if (s.stems) {
          q = scale(0, Math.max.apply(null, ev.muons.map(function (m) { return m.E; }).concat(1))); d = "M0 " + q.Y(0) + "H" + SW;
          ev.muons.slice(0, 400).forEach(function (m) { var x = (m.t - v.t0) / (v.t1 - v.t0) * SW; if (x <= SW) d += "M" + x.toFixed(1) + " " + q.Y(0) + "V" + q.Y(m.E); });
          $("p0X").textContent = ev.muons.length + (ev.muons.length === 1 ? " muon" : " muons");
        } else {
          var x = s.get(ch), dc = st.sig === "laser" || st.sig === "fibre" ? stat(ch, st.sig).mean : 0;   // light on the fibre: shown without its steady level
          r = range(x, s.dt, v.t0, v.t1); r = hold("s" + i + ch, Math.min(r[0] - dc, 0), Math.max(r[1] - dc, 0)); q = scale(s.shared ? 0 : r[0], r[1], i > 5);
          var cv = curve(x, s.dt, v.t0, v.t1, SW, s.shared, 0.6), P = function (z, j) { return (j ? "L" : "M") + z[0] + " " + q.Y(z[1] - dc); };
          d = cv.pts ? cv.pts.map(P).join("") : cv.hi.concat(cv.lo.reverse()).map(P).join("") + "Z"; $("s" + i + ch).style.fill = cv.pts ? "" : "currentColor"; $("s" + i + ch).style.color = COL[ch];
          p = stat(ch, st.sig); $("p" + i + ch).textContent = sig(p.peak) + " " + unit;
        }
        $("d" + i + ch).textContent = per(q.div, unit);
        $("s" + i + ch).setAttribute("d", d);
      });
    });
    ["X", "Y"].forEach(function (c) {
      $("a3" + c).textContent = "OV = " + fmt(op.ov, 2) + " V"; $("a4" + c).textContent = "G = " + fmt(op.ampDb) + " dB"; $("a5" + c).textContent = "50 Ω"; $("a6" + c).textContent = par.noFilter ? "Bypassed" : "Fc = 33 MHz";
      $("a7" + c).textContent = "G = " + fmt(op["tx" + c]) + " dB"; $("a11" + c).textContent = "G = " + fmt(op["rx" + c]) + " dB"; $("a12" + c).textContent = "Fc = 375 MHz"; $("a13" + c).textContent = par.bits + " bit";
    });
    $("a9").textContent = fmt(par.km) + " km"; $("tdiv").textContent = base().div + " ns/div";
  }
  // ---------- animation ----------
  // One event: the muon falls at 4 ns per second, the light moves at 5 and later 12 ns per second, and the electrical stages
  // follow one after another. The delays between the stages are longer than in reality, so that the eye can follow.
  var GO = [0, 0.1, 0.7, 1.8], STEP = 0.36, DRAW = 1.9;
  function fall() { var last = ev.muons.length ? ev.muons[ev.muons.length - 1].t : 0; return { sec: 1.3 + Math.min(2.5, last / 25), last: last }; }
  function startOf(i) { return 1.3 + (i < 4 ? GO[i] : GO[3] + (i - 3) * STEP); }
  function sceneT() {                                                        // ns since the first muon
    if (!anim) return Infinity; var f = fall(), u = anim.tau; if (u < 1.3) return -5.2 + 4 * u;
    return u < f.sec ? (u - 1.3) / (f.sec - 1.3) * f.last : f.last + Math.min(3, u - f.sec) * 5 + Math.max(0, u - f.sec - 3) * 12;
  }
  function nowAt(i) {                                                        // how far the screen of stage i has been drawn, in ns
    if (!anim) return Infinity; if (i === 0) return sceneT();
    var t1 = base().t1, u = (anim.tau - startOf(i)) / (DRAW + fall().sec - 1.3); return u <= 0 ? 0 : u >= 1 ? Infinity : u * t1;
  }
  var ROUTE = { X: [], Y: [] };                                              // places and times of the moving dots
  ["X", "Y"].forEach(function (c) {
    var y = c === "X" ? YX : YY, d = c === "X" ? -3 : 3;
    for (var i = 3; i < 14; i++) { var t = startOf(i); if (i === 9) ROUTE[c].push([t - STEP * 0.62, 983, y], [t - STEP * 0.45, 983, YM + d]); if (i === 10) ROUTE[c].push([t - STEP * 0.55, 1087, YM + d], [t - STEP * 0.38, 1087, y]); ROUTE[c].push([t, NX[i], i === 9 ? YM + d : y]); }
  });
  function frame() {
    var b = base();
    STAGES.forEach(function (st, i) {
      var n = nowAt(i), f = Math.max(0, Math.min(1, (n - b.t0) / (b.t1 - b.t0))) * 100;
      (i < 3 || i === 9 ? ["X"] : ["X", "Y"]).forEach(function (ch) {
        $("s" + i + ch).style.clipPath = anim ? "polygon(-5% -50%, " + f + "% -50%, " + f + "% 150%, -5% 150%)" : "";
        $("p" + i + ch).style.opacity = !anim || anim.tau > startOf(i) - (i ? 0 : 0.01) ? 1 : 0;
      });
    });
    ["X", "Y"].forEach(function (c) {
      var k = $("k" + c), q = ROUTE[c], u = anim ? anim.tau : -1, i = 1; if (u < q[0][0] || u > q[q.length - 1][0] + 0.15 || !ev.muons.length || sim.op.ov <= 0) { k.style.display = "none"; return; }
      while (i < q.length - 1 && u > q[i][0]) i++; var f = Math.min(1, (u - q[i - 1][0]) / (q[i][0] - q[i - 1][0])); k.style.display = "";
      k.setAttribute("cx", q[i - 1][1] + (q[i][1] - q[i - 1][1]) * f); k.setAttribute("cy", q[i - 1][2] + (q[i][2] - q[i - 1][2]) * f);
    });
    scene();
  }
  // The arrivals run at a fraction of real speed; when a muon hits the panel the clock stops and the hit is shown slowly.
  var RATE = 1 / 60 * 8100, SPEEDS = [0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01];   // 1 per cm2 per minute at sea level (PDG)
  var live = { on: !CALM, speed: 3, clock: 0, hits: 0, next: 0, slow: 1, hold: 0 };   // hold: no new muon before this time, so that a changed setting can be seen
  function scene() {
    var t = sceneT();
    var txt = anim ? ["Slow motion", "1 second = " + fmt((anim.tau < 1.3 ? 4 : anim.tau < fall().sec ? fall().last / (fall().sec - 1.3) : anim.tau < fall().sec + 3 ? 5 : 12) * live.slow, live.slow < 1 ? 1 : 0) + " ns"]
      : sweep ? ["Temperature sweep", "New muons wait until it is done"] : evo.mode === "shower" ? ["Muon shower", "Press Fire for another"] : live.on ? ["Live at " + SPEEDS[live.speed] + "× speed", "Waiting for the next hit"] : ["Paused", "Press Fire or Resume"];
    SCENE.draw($("scene"), { t: t, text: txt });
  }
  function begin(slow) { endSweep(); live.slow = slow || 1; anim = { tau: 0 }; frame(); plots(); wake(); }
  function finish() { anim = null; frame(); detail(); if (many) scatter(); }
  function zenith() { var c; do { c = Math.pow(Math.random(), 0.25); } while (c < 0.5); return Math.acos(c); }   // cos^2 law through a flat panel
  function arrive() {
    evo.zenith = Math.round(zenith() * 180 / Math.PI); document.querySelectorAll("input[data-k=zenith]").forEach(function (q) { q.value = evo.zenith; q.dispatchEvent(new Event("sync")); });
    live.hits++; live.next = live.clock - Math.log(1 - Math.random()) / RATE; newEvent();
  }
  function newEvent() { var z = zoomed && evo.mode === "single" ? view : null; seed = (Math.random() * 1e9) | 0; redraw(true); if (z) { view = z; detail(); } if (CALM) frame(); else begin(1); }
  var zoomed = false, loop = 0, then = 0, shown = 0;
  function wake() { if (!loop) { then = performance.now(); loop = requestAnimationFrame(tick); } }
  function tick(now) {
    var dt = Math.max(0, Math.min(0.05, (now - then) / 1000)); then = now; loop = 0;
    if (anim) {
      anim.tau += dt * live.slow;
      if (anim.tau > startOf(13) + DRAW + fall().sec - 1.3) finish();
      else { frame(); plots(); if (stage === 3) $("cap").textContent = mSipm($("mech")); }
    } else if (live.on && evo.mode === "single" && hover === null && !drag && now > live.hold) {
      live.clock += dt * SPEEDS[live.speed];
      if (live.clock >= live.next) arrive(); else scene();
    } else scene();
    if (now - shown > 200) { shown = now; count(); }
    if (anim || live.on && evo.mode === "single") loop = requestAnimationFrame(tick);
  }
  function count() { $("liveText").textContent = evo.mode === "single" ? !live.hits ? "On average 135 muons per second cross the panel. At " + SPEEDS[live.speed] + "× speed that is one every " + fmt(1 / RATE / SPEEDS[live.speed], 1 / RATE / SPEEDS[live.speed] < 10 ? 1 : 0) + " s." : live.hits + (live.hits === 1 ? " muon" : " muons") + " through the panel in " + fmt(live.clock, 3) + " s of detector time. On average 135 per second." : "Showers this large are far too rare to wait for."; }

  // ---------- controls ----------
  function controls(el, list) {
    el.innerHTML = "";
    list.filter(function (c) { return !c.when || c.when(); }).forEach(function (c) {
      var o = c.of || (c.ev ? evo : par), l = document.createElement("label"), i; l.className = "sl" + (c.opts || c.f ? " wide" : "");
      if (c.opts) {
        l.textContent = c.label; i = document.createElement("select"); c.opts.forEach(function (q) { var p = document.createElement("option"); p.value = q[0]; p.textContent = q[1]; p.selected = String(o[c.key]) === String(q[0]); i.appendChild(p); });
        i.addEventListener("change", function () { var v = c.opts[i.selectedIndex][0]; o[c.key] = v; c.ev ? redraw(true) : redraw(); sliders(); }); l.appendChild(i);
      } else {
        var b = document.createElement("b"), show = function () { b.textContent = (c.f ? c.f(o[c.key]) : fmt(o[c.key], c.n === undefined ? (c.step < 1 ? 1 : 0) : c.n)) + (c.unit ? " " + c.unit : ""); };
        i = document.createElement("input"); i.type = "range"; i.min = c.min; i.max = c.max; i.step = c.step; i.value = o[c.key]; show();
        i.addEventListener("input", function () { o[c.key] = +i.value; show(); i.setAttribute("aria-valuetext", b.textContent); if (!c.of) queue(!!c.ev);
          document.querySelectorAll("input[data-k='" + c.key + "']").forEach(function (q) { if (q !== i) { q.value = i.value; q.dispatchEvent(new Event("sync")); } }); });
        i.addEventListener("sync", show); i.dataset.k = c.key; l.append(b, c.label, i);
      }
      el.appendChild(l);
    });
  }
  function exp10(v) { var e = Math.floor(v), m = Math.pow(10, v - e), sup = "⁰¹²³⁴⁵⁶⁷⁸⁹"; return fmt(m) + " × 10" + String(e).split("").map(function (d) { return sup[d]; }).join(""); }
  function sliders() {
    var z = { ev: 1, key: "zenith", label: "Angle from vertical", min: 0, max: 60, step: 1, unit: "°" };
    var sp = { key: "speed", of: live, label: "Live speed", min: 0, max: SPEEDS.length - 1, step: 1, f: function (v) { return SPEEDS[v] + "×"; } };
    controls($("event-sliders"), (evo.mode === "single" ? [sp, z] : [{ ev: 1, key: "logE", label: "Primary energy", min: 15, max: 19, step: 0.1, unit: "eV", f: exp10 }, { ev: 1, key: "core", label: "Distance to core", min: 5, max: 300, step: 5, unit: "m" }, z,
      { ev: 1, key: "iron", label: "Primary", opts: [[false, "Proton"], [true, "Iron"]] }]));
  }

  // ---------- update ----------
  function view0() { var last = ev.muons.length ? ev.muons[ev.muons.length - 1].t : 0; return { t0: -60, t1: Math.min(4300, 460 + last) }; }
  var pend = 0;
  function queue(e, keep) { if (!keep) held = {}; pend = Math.max(pend, e ? 2 : 1); if (queue.on) return; queue.on = true; requestAnimationFrame(function () { queue.on = false; var p = pend; pend = 0; redraw(p === 2, true); }); }
  // For the drawings only: the muons of one shower travel in nearly the same direction.
  function dress() {
    if (evo.mode === "shower") { var q = S.rng(seed + 5), phi = 2 * Math.PI * q(); ev.muons.forEach(function (m) { m.phi = phi + 0.12 * (q() - 0.5); }); }
    SCENE.build(ev);
  }
  function redraw(newEvent, keep) {
    anim = null; live.hold = performance.now() + 3000;   // a changed setting shows the whole signal at once
    if (!keep) held = {};
    if (newEvent || !ev) { ev = S.makeEvent(evo, seed); view = view0(); zoomed = false; dress(); }
    sim = S.simulate(ev, par);
    sparks(); detail(); status(); drift(); frame();
  }
  function detail() {
    var st = STAGES[stage], prev = stage ? STAGES[stage - 1].sig : null;
    $("name").textContent = st.name; $("text").textContent = typeof st.text === "function" ? st.text() : st.text;
    $("inTitle").hidden = $("plotIn").hidden = !prev;
    if (prev) $("inTitle").textContent = "In: " + SIG[prev].label.toLowerCase().replace("sipm", "SiPM");
    $("outTitle").textContent = (prev ? "Out: " : "") + SIG[st.sig].label.charAt(0)[prev ? "toLowerCase" : "toUpperCase"]() + SIG[st.sig].label.slice(1).replace(/^iPM/, "iPM");
    if (prev && /^s?iPM|^SiPM/.test(SIG[st.sig].label)) $("outTitle").textContent = "Out: " + SIG[st.sig].label;
    $("measWrap").hidden = evo.mode !== "single" || freq || ["amp", "sma", "lpf"].indexOf(st.sig) < 0 && ["amp", "sma", "lpf"].indexOf(prev) < 0;
    $("reset").hidden = !zoomed; plots(); $("cap").textContent = st.mech($("mech")); stats(); if (!$("tabValues").hidden) levels();
    document.querySelectorAll(".node").forEach(function (n, i) { n.classList.toggle("on", i === stage); n.setAttribute("aria-pressed", i === stage); });
  }
  function plots() { if (stage) axIn = plot($("plotIn"), STAGES[stage - 1].sig, !SIG[STAGES[stage - 1].sig].stems || !freq); axOut = plot($("plotOut"), STAGES[stage].sig); }
  function status() {
    var s = [], n = ev.muons.length, w = [];
    if (sim.X.laserClip || sim.Y.laserClip) w.push("The pulse switches the laser off for a moment, so its shape is lost.");
    if (evo.mode === "shower") s.push(n ? n + (n === 1 ? " muon" : " muons") + " hit the panel (" + sig(ev.expected) + " expected)." : "No muon hit the panel (" + sig(ev.expected) + " expected). Move closer to the core, raise the energy, or fire again.");
    if (sim.op.ov <= 0) w.push("The bias is below breakdown, so the SiPM is off. Raise the bias voltage.");
    if (sim.X.clipped || sim.Y.clipped) w.push("The ADC clips. Raise the attenuator to see the full signal.");
    var el = $("status"); el.textContent = s.join(" ") + " "; if (w.length) { var b = document.createElement("span"); b.className = "warn"; b.textContent = w.join(" "); el.appendChild(b); }
    if (!s.length && !w.length) el.textContent = "One muon, " + fmt(ev.muons[0].E) + " MeV. Change a setting to send this same muon through again.";
  }
  function select(i) { stage = i; mark(); detail(); scene(); }

  // ---------- settings per module ----------
  function on(k, yes, no) { return { get: function () { return par[k] === yes; }, set: function (v) { par[k] = v ? yes : no; } }; }
  var MODULES = [
    { name: "λ-shifter", stage: 2, rows: [{ o: evo, key: "pe", label: "Light", title: "Photoelectrons for a typical muon", min: 50, max: 900, step: 1, unit: "pe" }] },
    { name: "SiPM", stage: 3, rows: [{ sw: on("biasMode", "comp", "fixed"), label: "Temperature stabilised", title: "Raise the bias voltage as the SiPM gets warmer" },
      { o: par, key: "vbias", label: "Bias", title: "Bias voltage, at 25 °C when stabilised", min: 25, max: 30, step: 0.01, unit: "V", n: 2 },
      { o: par, key: "slope", label: "Slope", title: "Change of the bias with temperature", min: 0.018, max: 0.035, step: 0.0005, unit: "mV/°C", k: 1e3, n: 1, when: function () { return par.biasMode === "comp"; } }] },
    { name: "Amplifier", stage: 4, rows: [{ sw: on("ampMode", "cc", "cv"), label: "Constant current", title: "Constant current of 15 mA, otherwise constant voltage of 5 V" }] },
    { name: "RFoF filter", stage: 6, rows: [{ sw: on("noFilter", false, true), label: "33 MHz high-pass", title: "Switch off to send the whole pulse to the transmitter" }] },
    { name: "Transmitter", stage: 7, rows: [{ sw: on("txStable", true, false), label: "Temperature stabilised", title: "Hold the transmitter at 25 °C" }] },
    { name: "Fibre", stage: 9, rows: [{ o: par, key: "km", label: "Length", min: 0, max: 10, step: 0.1, unit: "km", n: 1 }] },
    { name: "Receiver", stage: 11, rows: [{ o: par, key: "dsa", label: "Atten.", title: "Attenuator", min: 0, max: 31, step: 1, unit: "dB" }] },
    { name: "ADC", stage: 13, rows: [{ sw: on("bits", 14, 8), label: "Store all 14 bits", title: "Otherwise only the 8 most significant bits" }] }
  ];
  function modules() {
    var box = $("modules"); box.innerHTML = "";
    MODULES.forEach(function (m) {
      var d = document.createElement("div"), b = document.createElement("button"), q = document.createElement("div"); d.className = "mod"; d.dataset.stage = m.stage;
      b.type = "button"; b.textContent = m.name; b.addEventListener("click", function () { select(m.stage); }); d.append(b, q); box.appendChild(d);
      m.rows.forEach(function (w) {
        var l = document.createElement("label"), i = document.createElement("input"), t = document.createElement("span"), v; l.title = w.title || w.label; t.textContent = w.label;
        if (w.sw) {
          l.className = "sw"; i.type = "checkbox"; i.setAttribute("role", "switch"); i.checked = w.sw.get(); l.append(t, i);
          i.addEventListener("change", function () { w.sw.set(i.checked); rows(); changed(); });
        } else {
          v = document.createElement("b"); l.className = "rg"; i.type = "range"; i.min = w.min; i.max = w.max; i.step = w.step; i.value = w.o[w.key]; l.append(t, i, v);
          var show = function () { v.textContent = fmt(w.o[w.key] * (w.k || 1), w.n || 0) + " " + w.unit; i.setAttribute("aria-valuetext", v.textContent); }; show();
          i.addEventListener("input", function () { w.o[w.key] = +i.value; show(); changed(w.o === evo); });
        }
        w.el = l; q.appendChild(l);
      });
    });
    function rows() { MODULES.forEach(function (m) { m.rows.forEach(function (w) { if (w.when) w.el.hidden = !w.when(); }); }); }
    rows(); mark();
  }
  function changed(event) { if (many) $("manyText").textContent = "Settings changed, fire again."; queue(!!event); }
  function mark() { document.querySelectorAll(".mod").forEach(function (d) { d.classList.toggle("on", +d.dataset.stage === stage); }); }

  // ---------- temperature ----------
  var sweep = null;
  function setT(v) { par.T = v; $("temp").value = v; drift(); queue(false, true); }
  function drift() {
    $("tempV").textContent = fmt(par.T, par.T % 1 ? 1 : 0) + " °C"; $("temp").setAttribute("aria-valuetext", $("tempV").textContent);
    var o = S.opPoint(par), q = S.opPoint(Object.assign({}, par, { T: 25 })), pm = function (v, n) { v = Math.abs(v) < 0.005 ? 0 : v; return (v > 0 ? "+" : "") + fmt(v, n); };
    var rel = q.ov > 0 ? 100 * (S.relAmp(Math.max(0, o.ov)) / S.relAmp(q.ov) - 1) : 0;
    $("drift").innerHTML = [["SiPM pulse", pm(rel, 0) + " %"], ["Amplifier", pm(o.ampDb - q.ampDb, 2) + " dB"], ["RFoF link, X", pm(o.totalX - q.totalX, 2) + " dB"], ["RFoF link, Y", pm(o.totalY - q.totalY, 2) + " dB"]]
      .map(function (d) { return "<div><dt>" + d[0] + "</dt><dd>" + d[1] + "</dd></div>"; }).join("");
  }
  function endSweep() { if (sweep) cancelAnimationFrame(sweep); sweep = null; $("sweep").textContent = "Sweep cold to hot"; }
  $("temp").addEventListener("input", function () { endSweep(); setT(+$("temp").value); });
  $("sweep").addEventListener("click", function () {
    if (sweep) return endSweep(); var t0 = performance.now(); $("sweep").textContent = "Stop"; held = {};
    (function go(now) { var f = Math.min(1, Math.max(0, (now || t0) - t0) / 7000); setT(Math.round((-10 + 75 * f) * 2) / 2); if (f < 1) sweep = requestAnimationFrame(go); else { endSweep(); } })();
  });
  document.querySelector(".ticks").innerHTML = [-10, 0, 10, 20, 30, 40, 50, 60].map(function (t) { return "<span style='left:" + (t + 10) / 75 * 100 + "%'>" + fmt(t, 0) + "</span>"; }).join("");

  // ---------- events ----------
  $("fire").addEventListener("click", newEvent);
  $("play").addEventListener("click", function () { begin(0.35); });
  function liveButton() { $("live").textContent = live.on ? "Pause" : "Resume"; $("live").hidden = evo.mode !== "single"; count(); }
  $("live").addEventListener("click", function () { live.on = !live.on; liveButton(); scene(); wake(); });
  $("scene").addEventListener("click", function (e) { var b = e.currentTarget.getBoundingClientRect(); select(SCENE.hit((e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height)); });
  document.querySelectorAll("input[name=mode]").forEach(function (r) { r.addEventListener("change", function () { anim = null; evo.mode = r.value; evo.zenith = 20; sliders(); liveButton(); redraw(true); if (!CALM) begin(1); }); });
  document.querySelectorAll("input[name=tab]").forEach(function (r) { r.addEventListener("change", function () {
    ["Values", "Light"].forEach(function (k) { $("tab" + k).hidden = k !== r.value; });
    if (r.value === "Values") { stats(); levels(); } if (r.value === "Light") { scatter(); if (!many) runMany(); }
  }); });
  document.querySelectorAll("input[name=view]").forEach(function (r) { r.addEventListener("change", function () { freq = r.value === "freq"; hover = null; $("readout").textContent = ""; detail(); hint(); }); });
  ["showX", "showY", "showM"].forEach(function (i) { $(i).addEventListener("change", detail); });
  $("reset").addEventListener("click", function () { view = view0(); zoomed = false; detail(); });
  $("many").addEventListener("click", runMany);
  function hint() { $("readout").textContent = freq ? "Hover to read values. Curves are averaged over 1/12 octave." : "Hover to read values, drag to zoom in time."; }
  var drag = null;
  [["plotIn", -1], ["plotOut", 0]].forEach(function (q) {
    var cv = $(q[0]), ax = function () { return q[1] ? axIn : axOut; }, at = function (e) { return ax().inv(e.clientX - cv.getBoundingClientRect().left); };
    cv.addEventListener("pointermove", function (e) {
      if (anim) return; var a = ax(), s = SIG[STAGES[stage + q[1]].sig], px = e.clientX - cv.getBoundingClientRect().left;
      if (px < a.x0 || px > a.x1) return;
      if (a.freq) {
        var f = Math.pow(400, (px - a.x0) / (a.x1 - a.x0)); $("readout").textContent = fmt(f) + " MHz: " + (s.shared ? ["X"] : chans()).map(function (k) { var sp = S.spectrum(s.get(k), view.t0, view.t1, s.dt); return (s.shared ? "" : k + " ") + sig(sp.a[Math.round(f / sp.df)]) + " " + s.unit; }).join(", "); return;
      }
      if (freq) return;
      hover = at(e); if (drag) drag[1] = hover;
      $("readout").textContent = fmt(hover) + " ns: " + (s.stems ? ev.muons.filter(function (m) { return m.t <= hover; }).length + " muons so far" : (s.shared ? ["X"] : chans()).map(function (k) { return (s.shared ? "" : k + " ") + sig(s.get(k)[Math.max(0, Math.round((hover - S.T0) / s.dt))]) + " " + s.unit; }).join(", "));
      plots();
    });
    cv.addEventListener("pointerdown", function (e) { if (freq || anim || e.pointerType === "touch") return; var t = at(e); drag = [t, t]; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointerup", function () { if (!drag) return; var a = Math.min(drag[0], drag[1]), b = Math.max(drag[0], drag[1]); drag = null; if (b - a > 5) view = { t0: Math.max(view.t0, a), t1: Math.min(view.t1, b) }, zoomed = true; detail(); });
    cv.addEventListener("dblclick", function () { view = view0(); zoomed = false; detail(); });
    cv.addEventListener("pointerleave", function () { if (drag) return; hover = null; hint(); if (!anim) plots(); });
  });
  $("csv").addEventListener("click", function () {
    var k = Object.keys(LABEL).filter(function (x) { return x !== "adc"; }), v = view0(), a = Math.floor((v.t0 - S.T0) / S.DT), b = Math.floor((v.t1 - S.T0) / S.DT), o = [["time_ns", "scintillator_ph_per_ns", "wls_ph_per_ns"].concat(k.map(function (x) { return x + "_X_" + SIG[x].unit; }), k.map(function (x) { return x + "_Y_" + SIG[x].unit; }), ["adc_X_counts", "adc_Y_counts"]).join(",")];
    for (var i = a; i < b; i++) o.push([(S.T0 + i * S.DT).toFixed(3), sim.light[i].toPrecision(5), sim.wls[i].toPrecision(5)].concat(k.map(function (x) { return sim.X[x][i].toPrecision(6); }), k.map(function (x) { return sim.Y[x][i].toPrecision(6); }), i % 2 ? ["", ""] : [sim.X.adc[i / 2], sim.Y.adc[i / 2]]).join(","));
    var l = document.createElement("a"); l.href = URL.createObjectURL(new Blob([o.join("\n")], { type: "text/csv" })); l.download = "skapa-event.csv"; l.click(); setTimeout(function () { URL.revokeObjectURL(l.href); }, 1000);
  });
  var rs; window.addEventListener("resize", function () { clearTimeout(rs); rs = setTimeout(function () { if (!$("tabLight").hidden) scatter(); detail(); frame(); }, 80); });


  $("temp").value = par.T;
  build(); sliders(); modules(); redraw(true); hint();
  liveButton(); if (!CALM) begin(1);
})();
