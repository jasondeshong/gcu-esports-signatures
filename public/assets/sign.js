(function () {
  "use strict";
  var cfg = window.SIG_CONFIG;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- details ----------
  var info = { first: "", last: "", tag: "", team: "" };
  var teamSel = $("team");
  cfg.teams.forEach(function (t) {
    var o = document.createElement("option");
    o.value = t; o.textContent = t;
    teamSel.appendChild(o);
  });

  function clean(s) {
    return String(s || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  }

  var steps = ["step1", "step2", "step3", "done", "closed"];
  function show(id) {
    steps.forEach(function (s) { $(s).hidden = s !== id; });
    window.scrollTo(0, 0);
    if (id === "step3") { requestAnimationFrame(function () { sizePad(); drawPhoto(); drawPreview($("preview")); }); }
    if (id === "done") { requestAnimationFrame(function () { drawPreview($("preview2")); }); }
  }

  function showErr(el, text) { el.textContent = text; el.hidden = !text; }

  $("infoForm").addEventListener("submit", function (e) {
    e.preventDefault();
    info.first = clean($("first").value);
    info.last = clean($("last").value);
    info.tag = clean($("tag").value);
    info.team = teamSel.value;
    var missing = [];
    if (!info.first) missing.push("first name");
    if (!info.last) missing.push("last name");
    if (!info.tag) missing.push("gamertag");
    if (!info.team) missing.push("team");
    if (missing.length) { showErr($("err1"), "Still needed: " + missing.join(", ") + "."); return; }
    showErr($("err1"), "");
    document.querySelectorAll("[data-tag]").forEach(function (n) { n.textContent = info.tag; });
    document.querySelectorAll("[data-team]").forEach(function (n) { n.textContent = info.team; });
    show("step2");
  });
  $("back2").addEventListener("click", function () { show("step1"); });
  $("next2").addEventListener("click", function () { show("step3"); });
  $("back3").addEventListener("click", function () { show("step2"); });
  $("again").addEventListener("click", function () {
    strokes = []; clearPhoto(); $("agree").checked = false; refresh(); show("step3");
  });

  // ---------- signature pad ----------
  // Points are stored as fractions of the pad's width, so the signature can be
  // redrawn sharp at any size (the pad, the card preview, the print file).
  var pad = $("pad"), pctx = pad.getContext("2d");
  var strokes = [];
  var active = null, activeId = null;
  var padW = 0, padH = 0;
  var BASE = 0.0115; // pen width as a fraction of pad width
  var INK = "#000000";

  // Two ways to sign: draw on screen, or upload a photo of a marker signature on paper.
  var mode = "draw";
  var photoSrc = null, photoOut = null;

  function sizePad() {
    var r = pad.getBoundingClientRect();
    if (!r.width) return;
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    padW = r.width; padH = r.height;
    pad.width = Math.round(r.width * dpr);
    pad.height = Math.round(r.height * dpr);
    drawPad();
  }

  function addPoint(st, x, y, t) {
    var pts = st.pts, last = pts[pts.length - 1];
    if (!last) { pts.push({ x: x, y: y, t: t, w: BASE }); return; }
    var d = Math.hypot(x - last.x, y - last.y);
    if (d < 0.0012) return;
    var v = d / Math.max(1, t - last.t);
    st.v = st.v == null ? v : st.v * 0.7 + v * 0.3;
    var w = BASE * (1.3 - (st.v / 0.004) * 0.75);
    w = Math.max(BASE * 0.55, Math.min(BASE * 1.3, w));
    pts.push({ x: x, y: y, t: t, w: last.w * 0.65 + w * 0.35 });
  }

  function render(c, list, ox, oy, s, color) {
    c.lineCap = "round"; c.lineJoin = "round";
    c.strokeStyle = color; c.fillStyle = color;
    for (var k = 0; k < list.length; k++) {
      var p = list[k].pts;
      if (!p.length) continue;
      if (p.length === 1) {
        c.beginPath(); c.arc(ox + p[0].x * s, oy + p[0].y * s, p[0].w * s * 0.6, 0, Math.PI * 2); c.fill();
        continue;
      }
      var px = p[0].x, py = p[0].y;
      for (var i = 1; i < p.length; i++) {
        var a = p[i - 1], b = p[i];
        var mx = i === p.length - 1 ? b.x : (a.x + b.x) / 2;
        var my = i === p.length - 1 ? b.y : (a.y + b.y) / 2;
        c.beginPath();
        c.moveTo(ox + px * s, oy + py * s);
        c.quadraticCurveTo(ox + a.x * s, oy + a.y * s, ox + mx * s, oy + my * s);
        c.lineWidth = Math.max(0.5, ((a.w + b.w) / 2) * s);
        c.stroke();
        px = mx; py = my;
      }
    }
  }

  function bounds(list) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, len: 0, n: 0 };
    list.forEach(function (st) {
      st.pts.forEach(function (p, i) {
        var h = p.w / 2;
        b.x0 = Math.min(b.x0, p.x - h); b.y0 = Math.min(b.y0, p.y - h);
        b.x1 = Math.max(b.x1, p.x + h); b.y1 = Math.max(b.y1, p.y + h);
        if (i) b.len += Math.hypot(p.x - st.pts[i - 1].x, p.y - st.pts[i - 1].y);
        b.n++;
      });
    });
    b.w = b.x1 - b.x0; b.h = b.y1 - b.y0;
    return b;
  }

  function drawPad() {
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, pad.width, pad.height);
    var s = pad.width; // 1 unit = pad width in device pixels
    // baseline guide (not part of the exported file)
    pctx.strokeStyle = "#e4def0"; pctx.lineWidth = Math.max(1, pad.width / 400);
    pctx.setLineDash([pad.width / 60, pad.width / 60]);
    pctx.beginPath(); pctx.moveTo(pad.width * 0.06, pad.height * 0.72); pctx.lineTo(pad.width * 0.94, pad.height * 0.72); pctx.stroke();
    pctx.setLineDash([]);
    render(pctx, strokes, 0, 0, s, INK);
  }

  // Draws the trimmed signature to fit inside a canvas (card preview).
  function drawPreview(cv) {
    var r = cv.getBoundingClientRect();
    if (!r.width) return;
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    var c = cv.getContext("2d");
    c.clearRect(0, 0, cv.width, cv.height);
    if (mode === "photo") { window.SigPhoto.fit(cv, photoOut); return; }
    if (!strokes.length) return;
    var b = bounds(strokes);
    var m = cv.height * 0.1;
    var s = Math.min((cv.width - 2 * m) / Math.max(b.w, 1e-6), (cv.height - 2 * m) / Math.max(b.h, 1e-6));
    var ox = (cv.width - b.w * s) / 2 - b.x0 * s;
    var oy = (cv.height - b.h * s) / 2 - b.y0 * s;
    render(c, strokes, ox, oy, s, INK);
  }

  // Print file: trimmed to the ink, transparent background, up to 3000 px wide.
  function exportCanvas() {
    var b = bounds(strokes);
    var m = Math.max(b.w, b.h) * 0.04;
    var W = b.w + 2 * m, H = b.h + 2 * m;
    var s = Math.min(3000 / W, 1500 / H);
    var cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(W * s)); cv.height = Math.max(1, Math.round(H * s));
    render(cv.getContext("2d"), strokes, (m - b.x0) * s, (m - b.y0) * s, s, INK);
    return cv;
  }

  var raf = 0;
  function refresh() {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      drawPad();
      drawPreview($("preview"));
      var drawn = strokes.length > 0;
      $("padhint").hidden = drawn;
      $("undo").disabled = !drawn; $("clear").disabled = !drawn;
      var small = false;
      if (drawn && !active) { var b = bounds(strokes); small = b.w < 0.45 && b.h < 0.2; }
      $("sizehint").hidden = !small;
      var has = mode === "photo" ? !!photoOut : drawn;
      $("submit").disabled = !(has && $("agree").checked);
    });
  }

  function pos(e) {
    var r = pad.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.width };
  }

  pad.addEventListener("pointerdown", function (e) {
    if (active || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch (x) {}
    activeId = e.pointerId;
    active = { pts: [], v: null };
    var p = pos(e);
    addPoint(active, p.x, p.y, e.timeStamp);
    strokes.push(active);
    showErr($("err3"), "");
    refresh();
  });
  pad.addEventListener("pointermove", function (e) {
    if (!active || e.pointerId !== activeId) return;
    e.preventDefault();
    var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    if (!evs || !evs.length) evs = [e];
    for (var i = 0; i < evs.length; i++) {
      var p = pos(evs[i]);
      addPoint(active, p.x, p.y, evs[i].timeStamp || e.timeStamp);
    }
    refresh();
  });
  function endStroke(e) {
    if (!active || e.pointerId !== activeId) return;
    active = null; activeId = null;
    refresh();
  }
  pad.addEventListener("pointerup", endStroke);
  pad.addEventListener("pointercancel", endStroke);
  pad.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  // Older iOS: stop the page from scrolling while signing.
  pad.addEventListener("touchstart", function (e) { e.preventDefault(); }, { passive: false });
  pad.addEventListener("touchmove", function (e) { e.preventDefault(); }, { passive: false });

  $("undo").addEventListener("click", function () { strokes.pop(); refresh(); });
  $("clear").addEventListener("click", function () { strokes = []; refresh(); });
  $("agree").addEventListener("change", refresh);
  window.addEventListener("resize", function () { if (!$("step3").hidden) { sizePad(); drawPhoto(); drawPreview($("preview")); } });

  // ---------- photo of a signature on paper ----------
  function drawPhoto() {
    if (mode !== "photo") return;
    window.SigPhoto.fit($("photoPrev"), photoOut);
    $("photohint").hidden = !!photoOut;
  }
  function clearPhoto() {
    photoSrc = null; photoOut = null;
    $("photoFile").value = ""; $("photoInk").value = 50;
    $("inkWrap").hidden = true; $("photoPickText").textContent = "Choose a photo";
    showErr($("photoMsg"), "");
  }
  function renderPhoto() {
    if (!photoSrc) return;
    photoOut = photoSrc.render($("photoInk").value / 100);
    showErr($("photoMsg"), photoOut ? "" : "Couldn't find a signature in that photo. Use a black marker on plain white paper, fill the photo with the paper and try again.");
    drawPhoto(); refresh();
  }
  function setMode(m) {
    mode = m;
    $("modeDraw").classList.toggle("on", m === "draw"); $("modeDraw").setAttribute("aria-pressed", m === "draw");
    $("modePhoto").classList.toggle("on", m === "photo"); $("modePhoto").setAttribute("aria-pressed", m === "photo");
    $("drawBox").hidden = m !== "draw"; $("photoBox").hidden = m !== "photo";
    showErr($("err3"), "");
    requestAnimationFrame(function () { if (m === "draw") sizePad(); else drawPhoto(); refresh(); });
  }
  $("modeDraw").addEventListener("click", function () { setMode("draw"); });
  $("modePhoto").addEventListener("click", function () { setMode("photo"); });
  $("photoFile").addEventListener("change", function () {
    var f = $("photoFile").files && $("photoFile").files[0];
    if (!f) return;
    photoSrc = null; photoOut = null;
    showErr($("photoMsg"), "Reading your photo...");
    drawPhoto(); refresh();
    window.SigPhoto.load(f).then(function (src) {
      photoSrc = src;
      $("inkWrap").hidden = false; $("photoPickText").textContent = "Choose another photo";
      renderPhoto();
    }).catch(function (err) {
      showErr($("photoMsg"), (err && err.message) || "Couldn't read that photo. Try another one.");
    });
  });
  var inkTimer = 0;
  $("photoInk").addEventListener("input", function () {
    clearTimeout(inkTimer); inkTimer = setTimeout(renderPhoto, 120);
  });

  // ---------- submit ----------
  function toBase64(buf) {
    var bytes = new Uint8Array(buf), out = "", step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) out += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    return btoa(out);
  }

  var sending = false;
  $("submit").addEventListener("click", function () {
    if (sending) return;
    if (mode === "photo") {
      if (!photoOut) { showErr($("err3"), "Choose a photo of your signature first."); return; }
    } else {
      var b = bounds(strokes);
      if (!strokes.length || b.len < 0.25 || (b.w < 0.15 && b.h < 0.1)) {
        showErr($("err3"), "That's too small to print. Clear it and sign larger.");
        return;
      }
    }
    if (!$("agree").checked) { showErr($("err3"), "Tick the box to agree before you submit."); return; }
    sending = true;
    var btn = $("submit"); btn.disabled = true; btn.textContent = "Sending...";
    showErr($("err3"), "");
    window.SigPhoto.toPng(mode === "photo" ? photoOut : exportCanvas()).then(function (blob) {
      return blob.arrayBuffer().then(function (buf) {
        return fetch(cfg.api + "/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            first_name: info.first, last_name: info.last, gamertag: info.tag, team: info.team,
            agreed: true, png_base64: toBase64(buf)
          })
        });
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (!res.ok) throw new Error(j.error || "Something went wrong. Try again.");
          sending = false; btn.textContent = "Submit my signature";
          $("doneline").textContent = "Thanks, " + info.first + ". Your signature is in for " + info.team + ".";
          show("done");
        });
      });
    }).catch(function (err) {
      fail(err && err.message && !/fetch|network/i.test(err.message) ? err.message : "Couldn't send it. Check your connection and try again.");
    });
    function fail(text) {
      sending = false; btn.textContent = "Submit my signature"; btn.disabled = false;
      showErr($("err3"), text);
    }
  });

  // ---------- open or closed ----------
  fetch(cfg.api + "/status").then(function (r) { return r.json(); }).then(function (j) {
    if (j && j.open === false) show("closed");
  }).catch(function () { /* if the check fails, let them try; submit will report errors */ });
})();
