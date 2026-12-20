// Turns a photo of a marker signature on white paper into black ink on a clear background.
// Used by the student page (upload a photo) and the staff page (add signatures from photos).
(function (root) {
  "use strict";

  // rgba: Uint8ClampedArray of w*h*4. strength: 0 (pick up less) to 1 (pick up more).
  // Returns { alpha: Uint8ClampedArray(w*h), box: {x0,y0,x1,y1} } or { alpha, box: null } when no ink is found.
  function clean(rgba, w, h, strength) {
    var n = w * h, i, x, y;
    if (strength == null) strength = 0.5;
    var lum = new Float32Array(n);
    for (i = 0; i < n; i++) lum[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];

    // The paper's brightness around each spot, so shadows and uneven light don't read as ink.
    var c = Math.max(8, Math.round(Math.max(w, h) / 40));
    var gw = Math.ceil(w / c), gh = Math.ceil(h / c);
    var grid = new Float32Array(gw * gh), hist = new Uint32Array(256);
    var gx, gy;
    for (gy = 0; gy < gh; gy++) {
      for (gx = 0; gx < gw; gx++) {
        hist.fill(0);
        var cnt = 0, x1 = Math.min(w, (gx + 1) * c), y1 = Math.min(h, (gy + 1) * c);
        for (y = gy * c; y < y1; y += 2) for (x = gx * c; x < x1; x += 2) { hist[lum[y * w + x] | 0]++; cnt++; }
        var want = cnt * 0.15, acc = 0, v = 255;
        for (; v > 0; v--) { acc += hist[v]; if (acc >= want) break; }
        grid[gy * gw + gx] = Math.max(v, 1);
      }
    }
    // A stroke can fill a whole cell: take the brightest neighbour, then smooth.
    var g2 = new Float32Array(gw * gh), g3 = new Float32Array(gw * gh), dx, dy, m, s, k;
    for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) {
      m = 0;
      for (dy = -1; dy <= 1; dy++) for (dx = -1; dx <= 1; dx++) {
        var yy = gy + dy, xx = gx + dx;
        if (yy < 0 || xx < 0 || yy >= gh || xx >= gw) continue;
        if (grid[yy * gw + xx] > m) m = grid[yy * gw + xx];
      }
      g2[gy * gw + gx] = m;
    }
    for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) {
      s = 0; k = 0;
      for (dy = -1; dy <= 1; dy++) for (dx = -1; dx <= 1; dx++) {
        var y2 = gy + dy, x2 = gx + dx;
        if (y2 < 0 || x2 < 0 || y2 >= gh || x2 >= gw) continue;
        s += g2[y2 * gw + x2]; k++;
      }
      g3[gy * gw + gx] = s / k;
    }

    // How much darker than the paper each pixel is, 0 to 1.
    var d = new Float32Array(n);
    for (y = 0; y < h; y++) {
      var fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / c - 0.5));
      var y0 = Math.floor(fy), ya = Math.min(gh - 1, y0 + 1), ty = fy - y0;
      for (x = 0; x < w; x++) {
        var fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / c - 0.5));
        var x0 = Math.floor(fx), xa = Math.min(gw - 1, x0 + 1), tx = fx - x0;
        var bg = (g3[y0 * gw + x0] * (1 - tx) + g3[y0 * gw + xa] * tx) * (1 - ty) + (g3[ya * gw + x0] * (1 - tx) + g3[ya * gw + xa] * tx) * ty;
        var dv = 1 - lum[y * w + x] / bg;
        d[y * w + x] = dv < 0 ? 0 : dv > 1 ? 1 : dv;
      }
    }

    // How dark the ink gets, read from the middle of the photo (edges are often table or shadow).
    var dh = new Uint32Array(101), tot = 0;
    var mx = Math.round(w * 0.1), my = Math.round(h * 0.1);
    for (y = my; y < h - my; y++) for (x = mx; x < w - mx; x++) { dh[(d[y * w + x] * 100) | 0]++; tot++; }
    var need = Math.max(20, tot * 0.002), seen = 0, peak = 100;
    for (; peak > 0; peak--) { seen += dh[peak]; if (seen >= need) break; }
    var ink = peak / 100;
    var alpha = new Uint8ClampedArray(n);
    if (ink < 0.18) return { alpha: alpha, box: null };
    var f = 1.5 - strength; // 0.5 picks up more, 1.5 picks up less
    var hi = Math.min(0.9, Math.max(0.16, ink * 0.6 * f)), lo = hi * 0.5, mid = (lo + hi) / 2;

    // Ink shapes: drop specks and anything that runs off the edge of the photo.
    var label = new Int32Array(n), stack = new Int32Array(n), keep = new Uint8Array(n);
    var minArea = Math.max(10, Math.round(n * 0.000012)), next = 0;
    for (i = 0; i < n; i++) {
      if (label[i] || d[i] < mid) continue;
      next++;
      var top = 0, area = 0, edge = false, start = i;
      stack[top++] = i; label[i] = next;
      while (top) {
        var p = stack[--top]; area++;
        var px = p % w, py = (p - px) / w;
        if (px === 0 || py === 0 || px === w - 1 || py === h - 1) edge = true;
        if (px > 0 && !label[p - 1] && d[p - 1] >= mid) { label[p - 1] = next; stack[top++] = p - 1; }
        if (px < w - 1 && !label[p + 1] && d[p + 1] >= mid) { label[p + 1] = next; stack[top++] = p + 1; }
        if (py > 0 && !label[p - w] && d[p - w] >= mid) { label[p - w] = next; stack[top++] = p - w; }
        if (py < h - 1 && !label[p + w] && d[p + w] >= mid) { label[p + w] = next; stack[top++] = p + w; }
      }
      if (!edge && area >= minArea) {
        // second pass over the same shape to mark it as kept
        top = 0; stack[top++] = start; keep[start] = 1;
        while (top) {
          var q = stack[--top], qx = q % w, qy = (q - qx) / w;
          if (qx > 0 && !keep[q - 1] && label[q - 1] === next) { keep[q - 1] = 1; stack[top++] = q - 1; }
          if (qx < w - 1 && !keep[q + 1] && label[q + 1] === next) { keep[q + 1] = 1; stack[top++] = q + 1; }
          if (qy > 0 && !keep[q - w] && label[q - w] === next) { keep[q - w] = 1; stack[top++] = q - w; }
          if (qy < h - 1 && !keep[q + w] && label[q + w] === next) { keep[q + w] = 1; stack[top++] = q + w; }
        }
      }
    }
    // Soft edges only count next to a kept shape.
    var near = keep, pass;
    for (pass = 0; pass < 2; pass++) {
      var grown = new Uint8Array(n);
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
        i = y * w + x;
        if (near[i] || (x > 0 && near[i - 1]) || (x < w - 1 && near[i + 1]) || (y > 0 && near[i - w]) || (y < h - 1 && near[i + w])) grown[i] = 1;
      }
      near = grown;
    }
    var bx0 = w, by0 = h, bx1 = -1, by1 = -1;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      if (!near[i]) continue;
      var t = (d[i] - lo) / (hi - lo);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      var a = Math.round(t * t * (3 - 2 * t) * 255);
      alpha[i] = a;
      if (a > 24) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
    }
    if (bx1 < 0) return { alpha: alpha, box: null };
    return { alpha: alpha, box: { x0: bx0, y0: by0, x1: bx1, y1: by1 } };
  }

  // ---------- browser side ----------
  function decode(file) {
    var viaImg = function () {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file), img = new Image();
        img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("That file isn't a photo this browser can read. Use a JPG or PNG.")); };
        img.src = url;
      });
    };
    if (typeof createImageBitmap === "function") {
      return createImageBitmap(file, { imageOrientation: "from-image" }).catch(viaImg);
    }
    return viaImg();
  }

  // Resolves to { render(strength) }. render returns the print canvas (trimmed, clear background, up to 3000 px wide) or null.
  function load(file) {
    if (!file || (file.type && file.type.indexOf("image/") !== 0)) return Promise.reject(new Error("Choose a photo (JPG or PNG)."));
    if (file.size > 30 * 1024 * 1024) return Promise.reject(new Error("That photo is too big. Use one under 30 MB."));
    return decode(file).then(function (img) {
      var iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight;
      if (!iw || !ih) throw new Error("That file isn't a photo this browser can read. Use a JPG or PNG.");
      var s = Math.min(1, 1800 / Math.max(iw, ih));
      var w = Math.max(1, Math.round(iw * s)), h = Math.max(1, Math.round(ih * s));
      var src = document.createElement("canvas"); src.width = w; src.height = h;
      var sc = src.getContext("2d", { willReadFrequently: true });
      sc.fillStyle = "#ffffff"; sc.fillRect(0, 0, w, h);
      sc.imageSmoothingQuality = "high";
      sc.drawImage(img, 0, 0, w, h);
      if (img.close) img.close();
      var data = sc.getImageData(0, 0, w, h).data;
      return {
        render: function (strength) {
          var r = clean(data, w, h, strength == null ? 0.5 : strength);
          if (!r.box) return null;
          var b = r.box, bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
          if (bw < 24 || bh < 8) return null;
          var m = Math.round(Math.max(bw, bh) * 0.04);
          var tw = bw + 2 * m, th = bh + 2 * m;
          var trim = document.createElement("canvas"); trim.width = tw; trim.height = th;
          var tc = trim.getContext("2d"), out = tc.createImageData(tw, th), od = out.data, x, y;
          for (y = 0; y < bh; y++) for (x = 0; x < bw; x++) {
            var a = r.alpha[(b.y0 + y) * w + b.x0 + x];
            if (a) od[((y + m) * tw + x + m) * 4 + 3] = a; // black ink: r, g, b stay 0
          }
          tc.putImageData(out, 0, 0);
          var k = Math.min(3000 / tw, 1500 / th, 3);
          var cv = document.createElement("canvas");
          cv.width = Math.max(1, Math.round(tw * k)); cv.height = Math.max(1, Math.round(th * k));
          var cc = cv.getContext("2d");
          cc.imageSmoothingEnabled = true; cc.imageSmoothingQuality = "high";
          cc.drawImage(trim, 0, 0, cv.width, cv.height);
          return cv;
        }
      };
    });
  }

  // Canvas -> PNG blob that fits the server's size limit (shrinks once or twice if it has to).
  function toPng(cv) {
    return new Promise(function (resolve, reject) {
      var tries = 0;
      (function attempt(c) {
        c.toBlob(function (blob) {
          if (!blob) { reject(new Error("Your browser couldn't save the signature. Try another browser.")); return; }
          if (blob.size <= 2300000 || tries >= 3) { resolve(blob); return; }
          tries++;
          var s = document.createElement("canvas");
          s.width = Math.max(1, Math.round(c.width * 0.7)); s.height = Math.max(1, Math.round(c.height * 0.7));
          var sx = s.getContext("2d"); sx.imageSmoothingQuality = "high";
          sx.drawImage(c, 0, 0, s.width, s.height);
          attempt(s);
        }, "image/png");
      })(cv);
    });
  }

  // Draws a print canvas to fit inside a preview canvas.
  function fit(cv, img) {
    var r = cv.getBoundingClientRect();
    if (!r.width) return;
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    var c = cv.getContext("2d");
    c.clearRect(0, 0, cv.width, cv.height);
    if (!img) return;
    var m = cv.height * 0.1;
    var s = Math.min((cv.width - 2 * m) / img.width, (cv.height - 2 * m) / img.height);
    c.imageSmoothingQuality = "high";
    c.drawImage(img, (cv.width - img.width * s) / 2, (cv.height - img.height * s) / 2, img.width * s, img.height * s);
  }

  var api = { clean: clean, load: load, toPng: toPng, fit: fit };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SigPhoto = api;
})(typeof window !== "undefined" ? window : this);
