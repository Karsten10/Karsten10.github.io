// physics.js - signal model of the SKAPA chain. No DOM access, also runs in node (tools/test_physics.js).
//
// Everything is computed on one time grid: 8192 samples of 0.625 ns (1.6 GS/s), t = 0 is the first muon.
// An event (muons, photons, noise seeds) is drawn once by makeEvent(); simulate() then sends that same
// event through the chain, so changing a setting shows the same muon under different conditions.
(function (root) {
  "use strict";
  var D = typeof SKAPA_DATA !== "undefined" ? SKAPA_DATA : require("./data.js");

  var N = 8192, DT = 0.625, T0 = -800;            // ns
  var FS = 1e9 / DT, DF = FS / N;
  var R0 = 50, KB = 1.380649e-23, QE = 1.602e-19;

  var C = {
    photonsPerMeV: 10000,      // 23,700 photons/cm at 2.37 MeV/cm, prototype paper (Bray et al. 2020)
    tauScint: 4.0,             // BC-416 decay [ns]
    thickness: 3.0, side: 0.9, // panel 90 x 90 x 3 cm
    landauXi: 0.08579,         // Landau width per cm: K/2 * Z/A * density = 0.15354 * 0.54141 * 1.032 [MeV/cm]
    plasma: 21.54,             // plasma energy of the plastic [eV]
    sigCollect: D.tower.spread,    // muon-to-muon spread of collected light, fitted to the muon tower
    ovRef: 2.16, tRef: 25,
    pe: D.tower.npe,           // photoelectrons of the median vertical muon at 2.16 V, fitted to the muon tower
    background: D.tower.bg * 1e6,  // single photons per second that are not from the muon, muon tower
    cells: 4 * 18980, tauCell: 95,
    pde: 0.31,                 // at 2.5 V overvoltage
    cCell: 192e-15,            // C_d + C_q [F]
    dark: 4 * 1.2e6,           // dark counts per second at 21 C, 2.5 V (datasheet, four sensors)
    crosstalk: 0.07,           // at 2.5 V
    ampNf: 2.1, ampP1: 3.2,    // MAR-6SM+ datasheet [dB, dBm], compression interpolated to 15 mA
    nfRfof: 14,                // paper, section III-C; the muon-tower noise above 120 MHz agrees
    gTx: 30,                   // assumed split of the measured end-to-end gain [dB]
    eta: 0.1, resp: 1.0, pBias: 2.0,   // laser mW/mA, photodiode mA/mW (Perini et al.), bias power [mW]
    alphaX: 0.4, alphaY: 0.4,          // fibre loss [dB/km], Perini et al.
    dsaVna: 8,                 // attenuator setting assumed for the VNA runs (60 dB maximum - 52 dB)
    lpf: 375e6,
    adcFs: 1.7                 // AD9680 default full scale [V peak-to-peak]
  };

  // ---------- helpers ----------
  function rng(seed) {                             // mulberry32
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }
  function expo(r) { return -Math.log(1 - r()); }
  function poisson(r, m) {
    if (m <= 0) return 0;
    if (m > 60) return Math.max(0, Math.round(m + Math.sqrt(m) * gauss(r)));
    var l = Math.exp(-m), k = 0, p = 1;
    do { k++; p *= r(); } while (p > l);
    return k - 1;
  }
  // Landau distribution in its standard form: most probable value -0.2228, median 1.3558 (a stable law with index 1)
  function landau(r) {
    var u = (Math.min(Math.max(r(), 1e-9), 1 - 1e-9) - 0.5) * Math.PI, e = expo(r) + 1e-300, h = Math.PI / 2;
    return (h + u) * Math.tan(u) - Math.log(h * e * Math.cos(u) / (h + u)) + Math.log(h);
  }
  function db(x) { return Math.pow(10, x / 20); }
  function interp(x, xs, ys) {
    if (x <= xs[0]) return ys[0];
    for (var i = 1; i < xs.length; i++)
      if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return ys[ys.length - 1];
  }

  // in-place radix-2 FFT; dir = -1 forward, +1 inverse (scaled)
  var cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2), rev = new Uint16Array(N);
  (function () {
    var i, b = Math.log2(N);
    for (i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = Math.sin(2 * Math.PI * i / N); }
    for (i = 0; i < N; i++) { var x = i, y = 0; for (var j = 0; j < b; j++) { y = (y << 1) | (x & 1); x >>= 1; } rev[i] = y; }
  })();
  function fft(re, im, dir) {
    var i, j, k, t;
    for (i = 0; i < N; i++) { j = rev[i]; if (j > i) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (var len = 2; len <= N; len <<= 1) {
      var h = len >> 1, st = N / len;
      for (i = 0; i < N; i += len)
        for (j = 0, k = 0; j < h; j++, k += st) {
          var wr = cosT[k], wi = dir * sinT[k], a = i + j, b = a + h;
          var xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
    }
    if (dir > 0) for (i = 0; i < N; i++) { re[i] /= N; im[i] /= N; }
  }
  // Apply a transfer function H(f) -> [re, im] (stored for bins 0..N/2) to a real signal
  function tabulate(H) {
    var r = new Float64Array(N / 2 + 1), m = new Float64Array(N / 2 + 1);
    for (var i = 0; i <= N / 2; i++) { var h = H(i * DF); r[i] = h[0]; m[i] = h[1]; }
    return { re: r, im: m };
  }
  function filter(x, H) {
    var re = Float64Array.from(x), im = new Float64Array(N), i, a, b;
    fft(re, im, -1);
    for (i = 0; i <= N / 2; i++) {
      a = re[i] * H.re[i] - im[i] * H.im[i]; b = re[i] * H.im[i] + im[i] * H.re[i];
      re[i] = a; im[i] = b;
      if (i > 0 && i < N / 2) { re[N - i] = a; im[N - i] = -b; }
    }
    im[0] = 0; im[N / 2] = 0;
    fft(re, im, 1);
    return re;
  }

  // complex numbers as [re, im]
  function mul(a, b) { return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
  function div(a, b) { var d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; }
  function cexp(mag, ph) { return [mag * Math.cos(ph), mag * Math.sin(ph)]; }
  function pole(w, tau) { return div([1, 0], [1, w * tau]); }            // 1 / (1 + jwt)

  // ---------- transfer functions ----------
  // One photoelectron at the output of the SiPM board: fast pulse plus the slow tail of the board, fitted to the muon tower
  function boardRaw(f) {
    var w = 2 * Math.PI * f * 1e-9, t = D.tower, q = t.slow;                    // rad/ns
    return add(mul(mul(pole(w, t.tf), pole(w, t.t2)), div([0, w * t.hp], [1, w * t.hp])),
      mul(pole(w, q[1]), cexp(q[0] * Math.exp(-0.5 * Math.pow(q[2] * w, 2)), -w * q[3])));
  }
  // Arrival times of the light: scintillator, shifter and path lengths together, as solved from the muon-tower pulse
  var LIGHT = (function () { var c = [0], s = 0; D.tower.light.forEach(function (v) { s += v; c.push(s); }); return c.map(function (v) { return v / s; }); })();
  function arrival(u) {                            // inverse of the cumulative distribution [ns]
    var a = 0, b = LIGHT.length - 1;
    while (b - a > 1) { var m = (a + b) >> 1; if (LIGHT[m] <= u) a = m; else b = m; }
    return (a + (u - LIGHT[a]) / (LIGHT[b] - LIGHT[a])) * D.tower.step;
  }
  // RFoF input filter: gain and phase measured with the VNA, 1 in the 50-200 MHz band. Below 20 MHz, where the VNA only
  // sees noise, the gain goes on with the slope just above it; above 200 MHz it stays constant.
  function rfofFilter(ch, f) {
    var t = D.rfof.filter, a = t[ch], b = t["ph" + ch], n = a.length - 1, x = (f / 1e6 - t.f0) / t.df, i, w;
    if (f < 1e5) return [0, 0];
    if (x >= n) return cexp(db(a[n]), b[n]);
    if (x < 0) return cexp(db(a[0] + 160 * Math.log10(f / 1e6 / t.f0)), b[0]);
    i = Math.floor(x); w = x - i; return cexp(db(a[i] + w * (a[i + 1] - a[i])), b[i] + w * (b[i + 1] - b[i]));
  }
  function butter(f) {                             // 5th-order low-pass
    var s = f / C.lpf, h = [1, 0];
    h = div(h, [1, s]);
    h = div(h, [1 - s * s, 0.618034 * s]);
    return div(h, [1 - s * s, 1.618034 * s]);
  }
  var H_LPF = tabulate(butter), H_BOARD = tabulate(boardRaw), H_RFOF = {};
  ["X", "Y"].forEach(function (c) { H_RFOF[c] = tabulate(function (f) { return rfofFilter(c, f); }); });
  (function () {                                   // scale: one photoelectron of an average muon peaks at 1
    var x = new Float64Array(N), k = Math.round(-T0 / DT), i, m = 0, p;
    for (i = 0; k + i < N && i * DT < (LIGHT.length - 1) * D.tower.step; i++) x[k + i] = lightPdf((i + 0.5) * DT) * DT;
    p = filter(x, H_BOARD);
    for (i = 0; i < N; i++) m = Math.max(m, p[i]);
    for (i = 0; i <= N / 2; i++) { H_BOARD.re[i] /= m; H_BOARD.im[i] /= m; }
  })();
  function lightPdf(t) { var i = Math.floor(t / D.tower.step); return i >= 0 && i < LIGHT.length - 1 ? (LIGHT[i + 1] - LIGHT[i]) / D.tower.step : 0; }   // [1/ns]

  // ---------- operating point ----------
  function ampGain(T, mode) { var a = D.amp[mode]; return interp(T, a.T, a.G); }
  function vbr(T) { return D.sipm.vbr + D.sipm.dvbr * (T - D.sipm.tref); }
  // comp: constant overvoltage p.ov, or, when a slope [V/C] is given, p.vbias at 25 C plus slope * (T - 25)
  function overvoltage(p) {
    if (p.biasMode === "comp" && p.slope === undefined) return p.ov;
    return Math.max(0, p.vbias + (p.biasMode === "comp" ? p.slope * (p.T - 25) : 0) - vbr(p.T));
  }
  function relAmp(ov) { var a = D.sipm.ampOv, v = function (x) { return a[0] * x * x + a[1] * x; }; return v(ov) / v(C.ovRef); }
  function relGain(ov) { return ov / C.ovRef; }
  // mV at the SMA per photoelectron (peak) at 2.16 V, so that the typical muon has the pulse height of the muon tower
  C.ampPerPe = D.tower.peak / C.pe / (1 + C.crosstalk * C.ovRef / 2.5);
  function crosstalk(ov) { return C.crosstalk * ov / 2.5; }
  // The measured amplitude contains gain, detection efficiency and crosstalk, so divide the other two out.
  function relPde(ov) { return ov > 0 ? relAmp(ov) / relGain(ov) * (1 + crosstalk(C.ovRef)) / (1 + crosstalk(ov)) : 0; }
  function rfofGain(ch, T) { var c = D.rfof["poly" + ch], x = T - 25; return c[0] * x * x + c[1] * x + c[2]; }
  function opPoint(p) {
    var ov = overvoltage(p), o = {
      ov: ov, vbr: vbr(p.T), vbias: vbr(p.T) + ov, gain: C.cCell * ov / QE, pde: relPde(ov) / relPde(2.5) * C.pde,
      ampDb: ampGain(p.T, p.ampMode),
      dark: C.dark * Math.pow(2, (p.T - 21) / 10) * Math.max(0, ov) / 2.5
    };
    ["X", "Y"].forEach(function (c) {
      var Tx = p.txStable ? 25 : p.T, tot = rfofGain(c, Tx), link = 20 * Math.log10(C.eta * C.resp / 2);
      o["total" + c] = tot + C.dsaVna - p.dsa - 2 * C["alpha" + c] * p.km;
      o["tx" + c] = C.gTx + tot - rfofGain(c, 25);          // the transmitter sits outside
      o["rx" + c] = rfofGain(c, 25) + C.dsaVna - p.dsa - C.gTx - link;
      o["fib" + c] = C["alpha" + c] * p.km;
    });
    return o;
  }

  // ---------- events ----------
  var MAX_REL_PDE = relPde(6);

  function greisen(r) {                            // muon density at r [m], per muon in the shower [1/m2]
    return 0.2575 * Math.pow(320, -1.25) * Math.pow(Math.max(r, 1), -0.75) * Math.pow(1 + r / 320, -2.5);
  }
  function showerMuons(logE, iron) {               // Heitler-Matthews: N = A (E / A xi)^0.85, xi = 20 GeV
    var A = iron ? 56 : 1;
    return A * Math.pow(Math.pow(10, logE) / A / 20e9, 0.85);
  }
  // Most probable energy loss in MeV over a path in cm (PDG review, eq. 34.13)
  function mostProbable(path) {
    var xi = C.landauXi * path;
    return xi * (Math.log(2 * 0.510999e6 * xi * 1e6 / (C.plasma * C.plasma)) + 0.2);
  }
  // Median loss of a vertical muon. Light is counted relative to this.
  var E_TYP = mostProbable(C.thickness) + (1.3558 + 0.2228) * C.landauXi * C.thickness;
  function light(m) { return m.E / E_TYP * m.eff; }
  function oneMuon(r, t, cosT) {
    var path = C.thickness / cosT;
    var E = Math.min(60, Math.max(0.3, mostProbable(path) + C.landauXi * path * (landau(r) + 0.2228)));
    return { t: t, x: r() * C.side, y: r() * C.side, cos: cosT, E: E,
             eff: Math.exp(C.sigCollect * gauss(r)), phi: 2 * Math.PI * r() };
  }
  // o: {mode: "single"|"shower", zenith, random, logE, core, iron, pe}
  function makeEvent(o, seed) {
    var r = rng(seed), mus = [], ev = { seed: seed, mode: o.mode, o: Object.assign({}, o) };
    if (o.mode === "single") {
      mus.push(oneMuon(r, 0, Math.cos(o.zenith * Math.PI / 180)));
    } else {
      var cz = Math.cos(o.zenith * Math.PI / 180);
      ev.nShower = showerMuons(o.logE, o.iron);
      ev.density = ev.nShower * greisen(o.core);
      ev.expected = ev.density * C.side * C.side * cz;
      ev.sigma = 2.6 * Math.pow(1 + o.core / 30, 1.5);                    // Linsley front thickness [ns]
      var n = Math.min(3000, poisson(r, ev.expected)), i;
      for (i = 0; i < n; i++) mus.push(oneMuon(r, Math.min(3000, ev.sigma * (expo(r) + expo(r)) / Math.SQRT2), cz));
      mus.sort(function (a, b) { return a.t - b.t; });
      if (n) { var t0 = mus[0].t; mus.forEach(function (m) { m.t -= t0; }); }
      // a sample of the footprint for the map (radius drawn from the Greisen law by rejection)
      ev.map = [];
      while (ev.map.length < 1400) {
        var rad = 600 * r(), w = rad * greisen(rad) / (110 * greisen(110));
        if (r() * 1.4 < w) { var ph = 2 * Math.PI * r(); ev.map.push([rad * Math.cos(ph), rad * Math.sin(ph)]); }
      }
    }
    ev.muons = mus;
    // candidate photoelectrons: drawn at the highest detection efficiency, thinned in simulate()
    ev.cand = [0, 1].map(function (c) {
      var rc = rng(seed * 7 + 101 + c), out = [];
      mus.forEach(function (m) {
        var mean = light(m) * o.pe * MAX_REL_PDE, k = poisson(rc, mean);
        for (var j = 0; j < k; j++)
          out.push([m.t + arrival(rc()), rc(), rc(), (rc() * C.cells) | 0]);
      });
      out.sort(function (a, b) { return a[0] - b[0]; });
      return out;
    });
    return ev;
  }

  // ---------- chain ----------
  function rapp(x, vs, n) { return x / Math.pow(1 + Math.pow(Math.abs(x / vs), n), 1 / n); }
  var AMP_VS = (function () {                      // saturation level that gives 1 dB compression at P1dB, n = 2
    var a = Math.sqrt(2 * R0 * 1e-3 * Math.pow(10, (C.ampP1 + 1) / 10)), lo = a / 4, hi = a * 8;
    for (var it = 0; it < 50; it++) {
      var vs = Math.sqrt(lo * hi), s = 0;
      for (var i = 0; i < 200; i++) { var th = 2 * Math.PI * i / 200; s += rapp(a * Math.sin(th), vs, 2) * Math.sin(th); }
      if (20 * Math.log10(2 * s / 200 / a) < -1) lo = vs; else hi = vs;
    }
    return vs * 1e3;                               // mV
  })();
  var E_N = Math.sqrt(KB * 290 * R0 * FS / 2) * 1e3;                      // thermal noise, matched 50 ohm [mV]
  // noise of an amplifier referred to its input; own = only what it adds, when the source noise is already there
  function noiseAdd(nf, own) { return E_N * Math.sqrt(Math.pow(10, nf / 10) - (own ? 1 : 0)); }

  function idx(t) { return Math.round((t - T0) / DT); }
  function lightCurve(ev, atSensor) {               // deterministic light pulses: photons / ns, or photoelectrons / ns at the sensors
    var x = new Float64Array(N), i, j, n = Math.ceil((LIGHT.length - 1) * D.tower.step / DT), a = Math.exp(-DT / C.tauScint), s = 0;
    ev.muons.forEach(function (m) {
      i = idx(m.t); if (i >= N) return;
      if (!atSensor) x[i] += m.E * C.photonsPerMeV / DT;
      else for (j = 0; j < n && i + j < N; j++) x[i + j] += light(m) * ev.o.pe * lightPdf((j + 0.5) * DT);
    });
    if (!atSensor) for (i = 0; i < N; i++) { s = s * a + x[i] * (1 - a); x[i] = s; }
    return x;
  }

  function simulate(ev, p) {
    var op = opPoint(p), out = { op: op, X: {}, Y: {} }, i;
    out.light = lightCurve(ev, false);
    out.wls = lightCurve(ev, true);
    var kw = 1 / (relPde(C.ovRef) / relPde(2.5) * C.pde);                 // photoelectrons -> photons at the sensor
    for (i = 0; i < N; i++) out.wls[i] *= kw;

    ["X", "Y"].forEach(function (ch, c) {
      var S = out[ch], r = rng(ev.seed * 13 + 7 + c), keep = relPde(op.ov) / MAX_REL_PDE;
      var x = new Float64Array(N), fired = [], busy = 0, last = -1e9, nPe = 0;
      var pe = ev.cand[c].filter(function (q) { return q[1] < keep; });
      var rd = rng(ev.seed * 17 + 3 + c), span = N * DT, nd = poisson(rd, op.dark * span * 1e-9), dk = [];
      for (i = 0; i < nd; i++) dk.push([T0 + rd() * span, 0, rd(), (rd() * C.cells) | 0, 1]);
      pe.concat(dk).sort(function (a, b) { return a[0] - b[0]; }).forEach(function (q) {
        busy *= Math.exp(-(q[0] - last) / C.tauCell); last = q[0];
        var w = Math.max(0, 1 - busy / C.cells);                          // fraction of recharged cells
        var m = q[2] < crosstalk(op.ov) ? 2 : 1, j = idx(q[0]);
        busy += m * w;
        if (j >= 0 && j < N) x[j] += m * w;
        fired.push([q[0], q[3], q[4] ? 1 : 0]);
        if (!q[4]) nPe += m * w;
      });
      S.fired = fired; S.nPe = nPe; S.nDark = nd;
      // background light of the panel: a steady rain of single photons, so only its noise is left behind the coupling capacitors
      var bg = Math.sqrt(C.background * relPde(op.ov) * DT * 1e-9 * (1 + 3 * crosstalk(op.ov)));
      for (i = 0; i < N; i++) x[i] += bg * gauss(rd);
      var gRef = db(ampGain(C.tRef, "cc")), scale = -C.ampPerPe / gRef * relGain(op.ov);
      var s = filter(x, H_BOARD);
      for (i = 0; i < N; i++) s[i] *= scale;
      S.sipm = s;                                                         // mV, before the amplifier

      var a = new Float64Array(N), g = db(op.ampDb), en = noiseAdd(C.ampNf);
      for (i = 0; i < N; i++) a[i] = rapp((s[i] + en * gauss(r)) * g, AMP_VS, 2);
      S.amp = a;
      // p.pad: loss in front of the RFoF module [dB], 6 for the splitter of the muon tower; it adds its own thermal noise
      var sm = a, pg = db(-(p.pad || 0)), ep = E_N * Math.sqrt(1 - pg * pg);
      if (p.pad) { sm = new Float64Array(N); for (i = 0; i < N; i++) sm[i] = a[i] * pg + ep * gauss(r); }
      S.sma = sm;

      S.hpf = p.noFilter ? sm : filter(sm, H_RFOF[ch]);
      var tx = new Float64Array(N), las = new Float64Array(N), fib = new Float64Array(N), pd = new Float64Array(N), rx = new Float64Array(N);
      var gt = db(op["tx" + ch]), en2 = noiseAdd(C.nfRfof, true), fo = Math.pow(10, -op["fib" + ch] / 10);
      var gr = db(op["rx" + ch]), sat = D.rfof["sat" + ch], clipL = false;
      for (i = 0; i < N; i++) {
        tx[i] = (S.hpf[i] + en2 * gauss(r)) * gt;                         // mV
        las[i] = C.pBias + C.eta * tx[i] / R0;                            // mW (mV / ohm = mA)
        if (las[i] < 0) { las[i] = 0; clipL = true; }
        fib[i] = las[i] * fo;
        pd[i] = (fib[i] - C.pBias * fo) * C.resp / 2 * R0;                // mV, AC-coupled into 50 ohm
        rx[i] = rapp(pd[i] * gr / 1e3, sat[0], sat[1]);                   // V
      }
      S.tx = tx; S.laser = las; S.fibre = fib; S.pd = pd; S.rx = rx; S.laserClip = clipL;
      S.lpf = filter(rx, H_LPF);
      var M = N / 2, adc = new Float64Array(M), clip = 0, shift = p.bits === 8 ? 64 : 1;
      for (i = 0; i < M; i++) {
        var code = Math.round(S.lpf[2 * i] / (C.adcFs / 2) * 8192);
        if (code > 8191 || code < -8192) { clip++; code = Math.max(-8192, Math.min(8191, code)); }
        adc[i] = Math.floor(code / shift);
      }
      S.adc = adc; S.clipped = clip;
    });
    return out;
  }

  // ---------- measurements on a trace ----------
  function measure(x, dt, tEnd) {
    var n0 = Math.floor((-60 - T0) / dt), i, m = 0, v = 0, pk = 0, at = 0, lo = Infinity, hi = -Infinity;
    for (i = 8; i < n0; i++) m += x[i]; m /= n0 - 8;
    for (i = 8; i < n0; i++) v += (x[i] - m) * (x[i] - m);
    var last = Math.min(x.length, Math.floor((tEnd - T0) / dt));
    for (i = n0; i < last; i++) {
      var d = x[i] - m;
      if (Math.abs(d) > Math.abs(pk)) { pk = d; at = i; }
      if (d < lo) lo = d; if (d > hi) hi = d;
    }
    var a = at, b = at;
    while (a > 0 && (x[a] - m) / pk > 0.5) a--;
    while (b < x.length - 1 && (x[b] - m) / pk > 0.5) b++;
    return { mean: m, noise: Math.sqrt(v / (n0 - 8)), peak: pk, at: at, t: T0 + at * dt, pp: hi - lo, width: (b - a) * dt };
  }
  function spectrum(x, t0, t1, dt) {               // Hann window, amplitude of the equivalent sine
    var re = new Float64Array(N), im = new Float64Array(N), a = Math.max(0, Math.floor((t0 - T0) / dt)),
        b = Math.min(x.length, Math.floor((t1 - T0) / dt)), n = b - a, m = 0, i;
    for (i = a; i < b; i++) m += x[i]; m /= n;
    for (i = 0; i < n; i++) re[i] = (x[a + i] - m) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
    fft(re, im, -1);
    var o = new Float64Array(N / 2);
    for (i = 0; i < N / 2; i++) o[i] = 4 / n * Math.hypot(re[i], im[i]);
    return { df: 1e3 / (N * dt), a: o };           // MHz
  }
  function dbm(mv) { return 10 * Math.log10(mv * mv * 1e-6 / (2 * R0) / 1e-3); }   // sine with this peak

  var api = { N: N, DT: DT, T0: T0, C: C, DATA: D, makeEvent: makeEvent, simulate: simulate, opPoint: opPoint, measure: measure,
    spectrum: spectrum, dbm: dbm, crosstalk: crosstalk, E_N: E_N, butter: butter, fft: fft, rfofFilter: function (ch, f) { return Math.hypot.apply(null, rfofFilter(ch, f)); },
    lpf: function (f) { return Math.hypot.apply(null, butter(f)); }, rfofGain: rfofGain, ampGain: ampGain, vbr: vbr,
    relAmp: relAmp, light: light, mostProbable: mostProbable, E_TYP: E_TYP, rapp: rapp, rng: rng, showerMuons: showerMuons, greisen: greisen, AMP_VS: AMP_VS, landau: landau, arrival: arrival };
  if (typeof module !== "undefined") module.exports = api; else root.SKAPA = api;
})(this);
