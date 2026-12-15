(function () {
  "use strict";
  var cfg = window.SIG_CONFIG;
  var $ = function (id) { return document.getElementById(id); };
  var STORE = "gcuSigStaffKey";
  var key = null;
  var entries = [];       // everything the server has, newest first
  var roster = [];        // the team lists, for "still to sign"
  var blobs = {};         // id -> Blob (PNG)

  var base = location.origin + location.pathname.replace(/staff\/?(index\.html)?$/, "");
  var staffUrl = function () { return base + "staff/#k=" + key; };

  function show(id) {
    ["loading", "setup", "locked", "dash"].forEach(function (s) { $(s).hidden = s !== id; });
  }
  function msg(el, text) { el.textContent = text || ""; el.hidden = !text; }

  function api(path, opts) {
    opts = opts || {};
    var headers = { "Content-Type": "application/json" };
    if (key) headers["x-staff-key"] = key;
    return fetch(cfg.api + path, { method: opts.method || "GET", headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
      .then(function (res) {
        if (opts.raw) { if (!res.ok) throw Object.assign(new Error("Download failed"), { status: res.status }); return res.blob(); }
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (!res.ok) throw Object.assign(new Error(j.error || "Something went wrong."), { status: res.status });
          return j;
        });
      });
  }

  // ---------- key handling ----------
  function keyFromText(t) {
    var m = /[#&?]k=([A-Za-z0-9_-]{20,})/.exec(t || "");
    return m ? m[1] : null;
  }
  function saveKey(k) { key = k; try { localStorage.setItem(STORE, k); } catch (e) {} }
  function forgetKey() { key = null; try { localStorage.removeItem(STORE); } catch (e) {} }

  function start() {
    var fromHash = keyFromText(location.hash);
    if (fromHash) {
      saveKey(fromHash);
      history.replaceState(null, "", location.pathname);
    } else {
      try { key = localStorage.getItem(STORE); } catch (e) {}
    }
    if (key) return load(true);
    api("/status").then(function (j) {
      if (j.open) { show("locked"); } else { show("setup"); }
    }).catch(function () {
      show("locked"); msg($("lockedErr"), "Couldn't reach the server. Check your connection and reload.");
    });
  }

  $("claim").addEventListener("click", function () {
    $("claim").disabled = true;
    api("/staff/claim", { method: "POST", body: {} }).then(function (j) {
      saveKey(j.key);
      $("newLink").value = staffUrl(); $("newLinkCard").hidden = false;
      load(true);
    }).catch(function (e) {
      $("claim").disabled = false;
      msg($("setupErr"), e.status === 409 ? "Staff access is already set up. Ask Jay for the staff link." : e.message);
    });
  });
  $("newLinkDone").addEventListener("click", function () { $("newLinkCard").hidden = true; });

  $("useLink").addEventListener("click", function () {
    var k = keyFromText($("pasteLink").value.trim());
    if (!k) { msg($("lockedErr"), "That doesn't look like the staff link. It ends with #k= and a long code."); return; }
    saveKey(k); msg($("lockedErr"), ""); load(true);
  });

  // ---------- data ----------
  var TZ = "America/Phoenix";
  function fmtDate(iso) {
    return new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  }
  function csvDate(iso) {
    var p = {};
    new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(iso)).forEach(function (x) { p[x.type] = x.value; });
    return p.year + "-" + p.month + "-" + p.day + " " + p.hour + ":" + p.minute;
  }
  function today() { return csvDate(new Date().toISOString()).slice(0, 10); }

  // "<Team> <Gamertag>.png", minus the few characters Windows and Mac refuse in file names.
  function safeName(s) {
    return s.replace(/[\\/:*?"<>|'\u0000-\u001f]/g, "").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim() || "Signature";
  }
  function assignNames(list) {
    var used = {};
    list.forEach(function (e) {
      var stem = safeName(e.team + " " + e.gamertag), name = stem, n = 2;
      while (used[name.toLowerCase()]) { name = stem + " " + n; n++; }
      used[name.toLowerCase()] = true;
      e.file = name + ".png";
    });
  }
  // Newest entry per team + gamertag is the one that counts.
  function markCurrent() {
    var seen = {};
    entries.forEach(function (e) {
      var k = e.team + "|" + e.gamertag.toLowerCase();
      e.current = !seen[k]; seen[k] = true;
    });
    assignNames(entries.filter(function (e) { return e.current; }));
    entries.filter(function (e) { return !e.current; }).forEach(function (e) { e.file = safeName(e.team + " " + e.gamertag) + " (older).png"; });
  }
  function current() { return entries.filter(function (e) { return e.current; }); }

  // ---------- who still has to sign ----------
  function norm(v) { return String(v || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }
  // Pairs each signature with the player on the team list it belongs to.
  function matchRoster() {
    roster.forEach(function (r) { r.entry = null; });
    current().forEach(function (e) {
      e.onList = false;
      var list = roster.filter(function (r) { return r.team === e.team && !r.entry; });
      var tag = norm(e.gamertag), name = norm(e.first_name + e.last_name), first = norm(e.first_name);
      var hit = list.filter(function (r) { return r.gamertag && norm(r.gamertag) === tag; })[0]
        || list.filter(function (r) { return r.last_name && norm(r.first_name + r.last_name) === name; })[0]
        || list.filter(function (r) { return !r.last_name && !r.gamertag && norm(r.first_name) === first; })[0];
      if (hit) { hit.entry = e; e.onList = true; }
    });
  }
  function missing(team) {
    return roster.filter(function (r) { return !r.entry && !r.signed_elsewhere && (!team || r.team === team); });
  }
  function who(r) {
    var name = (r.first_name + " " + r.last_name).trim();
    return r.gamertag ? r.gamertag + (name ? " (" + name + ")" : "") : name;
  }
  function chaseText() {
    var out = [];
    cfg.teams.forEach(function (t) {
      var m = missing(t);
      if (m.length) out.push(t + ": " + m.map(who).join(", "));
    });
    return out.length ? "Still to sign for the trading cards\n" + out.join("\n") : "Everyone on the list has signed.";
  }

  function load(first) {
    if (first) show("loading");
    msg($("dashErr"), "");
    return api("/staff/list").then(function (j) {
      entries = j.entries || [];
      roster = j.roster || [];
      markCurrent();
      matchRoster();
      $("studentLink").value = base;
      show("dash");
      draw();
      loadThumbs();
    }).catch(function (e) {
      if (e.status === 401) {
        forgetKey(); show("locked");
        msg($("lockedErr"), "That staff link doesn't work any more. It may have been reset. Ask Jay for the new one.");
      } else if (first) {
        show("locked"); msg($("lockedErr"), "Couldn't load the signatures. Check your connection and reload.");
      } else {
        msg($("dashErr"), "Couldn't refresh. Check your connection and try again.");
      }
    });
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function draw() {
    var cur = current();
    var left = missing().length;
    $("updated").textContent = (roster.length ? left + (left === 1 ? " player still has" : " players still have") + " to sign. " : "")
      + cur.length + (cur.length === 1 ? " has" : " have") + " signed on this page. Checked " + fmtDate(new Date().toISOString()) + " Arizona time.";
    var stats = $("stats"); stats.textContent = "";
    var tot = el("div", "stat total"); tot.appendChild(el("b", null, String(left))); tot.appendChild(el("span", null, "Still to sign")); stats.appendChild(tot);
    cfg.teams.forEach(function (t) {
      var s = el("div", "stat");
      s.appendChild(el("b", null, String(missing(t).length)));
      s.appendChild(el("span", null, t));
      stats.appendChild(s);
    });
    $("chase").disabled = !roster.length;

    var wrap = $("teams"); wrap.textContent = "";
    cfg.teams.forEach(function (t) {
      var list = entries.filter(function (e) { return e.team === t; })
        .sort(function (a, b) { return a.gamertag.localeCompare(b.gamertag, undefined, { sensitivity: "base" }) || (a.created_at < b.created_at ? 1 : -1); });
      var team = roster.filter(function (r) { return r.team === t; });
      var miss = missing(t);
      var paper = team.filter(function (r) { return r.signed_elsewhere && !r.entry; });
      var sec = el("div", "team");
      var h = el("h2", null, t);
      var n = list.filter(function (e) { return e.current; }).length;
      h.appendChild(el("small", null, team.length ? (team.length - miss.length) + " of " + team.length + " signed" : n + " signed"));
      sec.appendChild(h);

      if (miss.length) {
        sec.appendChild(el("h3", "sub miss", "Still to sign (" + miss.length + ")"));
        miss.forEach(function (r) { sec.appendChild(rosterRow(r, false)); });
      } else if (team.length) {
        sec.appendChild(el("div", "empty", "Everyone on this team's list has signed."));
      }
      if (list.length) {
        sec.appendChild(el("h3", "sub", "Signed on this page (" + n + ")"));
        list.forEach(function (e) { sec.appendChild(row(e)); });
      } else if (!team.length) {
        sec.appendChild(el("div", "empty", "Nobody from this team has signed yet."));
      }
      if (paper.length) {
        sec.appendChild(el("h3", "sub", "Already signed before this page (" + paper.length + ")"));
        paper.forEach(function (r) { sec.appendChild(rosterRow(r, true)); });
      }
      sec.appendChild(addForm(t));
      wrap.appendChild(sec);
    });
    var has = cur.length > 0;
    $("zip").disabled = !has; $("csv").disabled = !has;
  }

  function rosterCall(path, body, btn) {
    if (btn) btn.disabled = true;
    return api(path, { method: "POST", body: body }).then(function () { return load(false); })
      .catch(function (err) { if (btn) btn.disabled = false; msg($("dashErr"), err.message); });
  }
  function rosterRow(r, paper) {
    var line = el("div", "rline");
    var name = (r.first_name + " " + r.last_name).trim();
    var w = el("div", "who");
    w.appendChild(el("b", null, r.gamertag || name));
    if (r.gamertag && name) w.appendChild(el("span", null, name));
    line.appendChild(w);
    var acts = el("div", "acts");
    var mark = el("button", "btn ghost sm", paper ? "Not signed after all" : "Already signed"); mark.type = "button";
    mark.addEventListener("click", function () { rosterCall("/staff/roster/mark", { id: r.id, signed_elsewhere: !paper }, mark); });
    acts.appendChild(mark);
    if (!paper) {
      var rm = el("button", "btn ghost sm", "Take off list"); rm.type = "button";
      var timer = 0, armedAt = 0;
      rm.addEventListener("click", function () {
        if (!rm.classList.contains("armed")) {
          rm.classList.add("armed"); rm.textContent = "Tap again to take off"; armedAt = Date.now();
          timer = setTimeout(function () { rm.classList.remove("armed"); rm.textContent = "Take off list"; }, 8000);
          return;
        }
        if (Date.now() - armedAt < 600) return;
        clearTimeout(timer);
        rosterCall("/staff/roster/remove", { id: r.id }, rm);
      });
      acts.appendChild(rm);
    }
    line.appendChild(acts);
    return line;
  }
  function addForm(team) {
    var d = el("details", "addp");
    d.appendChild(el("summary", null, "Add a player to this list"));
    var f = el("form", "addrow");
    var inputs = [["First name", 40], ["Last name", 40], ["Gamertag", 32]].map(function (x) {
      var i = el("input"); i.type = "text"; i.placeholder = x[0]; i.setAttribute("aria-label", x[0]); i.maxLength = x[1]; i.autocomplete = "off";
      f.appendChild(i); return i;
    });
    var b = el("button", "btn ghost sm", "Add"); b.type = "submit"; f.appendChild(b);
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!inputs[0].value.trim() && !inputs[2].value.trim()) { msg($("dashErr"), "Add a first name or a gamertag."); return; }
      rosterCall("/staff/roster/add", { team: team, first_name: inputs[0].value, last_name: inputs[1].value, gamertag: inputs[2].value }, b);
    });
    d.appendChild(f);
    return d;
  }

  function row(e) {
    var r = el("div", "entry" + (e.current ? "" : " old"));
    var th = el("div", "thumb"); th.id = "thumb-" + e.id; r.appendChild(th);
    if (blobs[e.id]) setThumb(e.id);
    var who = el("div", "who");
    var b = el("b", null, e.gamertag);
    who.appendChild(b);
    if (!e.current) who.appendChild(el("span", "tag", "Older, replaced"));
    else if (roster.length && !e.onList) who.appendChild(el("span", "tag", "Not on the team list"));
    who.appendChild(el("div", null, e.first_name + " " + e.last_name));
    who.appendChild(el("div", null, "Signed " + fmtDate(e.created_at)));
    r.appendChild(who);
    var acts = el("div", "acts");
    var dl = el("button", "btn ghost sm", "Download PNG"); dl.type = "button";
    dl.addEventListener("click", function () {
      getBlob(e.id).then(function (bl) { saveBlob(bl, e.file); }).catch(function () { msg($("dashErr"), "Couldn't download that signature. Try again."); });
    });
    var rm = el("button", "btn danger sm", "Remove"); rm.type = "button";
    var timer = 0, armedAt = 0;
    rm.addEventListener("click", function () {
      if (!rm.classList.contains("armed")) {
        rm.classList.add("armed"); rm.textContent = "Tap again to remove"; armedAt = Date.now();
        timer = setTimeout(function () { rm.classList.remove("armed"); rm.textContent = "Remove"; }, 8000);
        return;
      }
      if (Date.now() - armedAt < 600) return;
      clearTimeout(timer); rm.disabled = true;
      api("/staff/delete", { method: "POST", body: { id: e.id } }).then(function () {
        delete blobs[e.id]; return load(false);
      }).catch(function (err) { rm.disabled = false; msg($("dashErr"), err.message); });
    });
    acts.appendChild(dl); acts.appendChild(rm);
    r.appendChild(acts);
    return r;
  }

  function getBlob(id) {
    if (blobs[id]) return Promise.resolve(blobs[id]);
    return api("/staff/png/" + id, { raw: true }).then(function (b) { blobs[id] = b; return b; });
  }
  function setThumb(id) {
    var box = $("thumb-" + id);
    if (!box || box.firstChild) return;
    var img = new Image(); img.alt = "";
    img.src = URL.createObjectURL(blobs[id]);
    box.appendChild(img);
  }
  // Runs jobs a few at a time.
  function pool(items, n, fn) {
    var i = 0, fails = 0;
    function next() {
      if (i >= items.length) return Promise.resolve();
      var it = items[i++];
      return fn(it).catch(function () { fails++; }).then(next);
    }
    var runners = [];
    for (var k = 0; k < Math.min(n, items.length); k++) runners.push(next());
    return Promise.all(runners).then(function () { return fails; });
  }
  function loadThumbs() {
    return pool(entries.slice(), 4, function (e) { return getBlob(e.id).then(function () { setThumb(e.id); }); });
  }

  // ---------- downloads ----------
  function saveBlob(blob, name) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  function csvCell(v) {
    v = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; // keep Excel from reading a cell as a formula
    return '"' + v.replace(/"/g, '""') + '"';
  }
  function buildCsv() {
    var rows = [["First name", "Last name", "Gamertag", "Team", "Date signed (Arizona time)", "File name"]];
    var cur = current().slice().sort(function (a, b) {
      return cfg.teams.indexOf(a.team) - cfg.teams.indexOf(b.team) || a.gamertag.localeCompare(b.gamertag, undefined, { sensitivity: "base" });
    });
    cur.forEach(function (e) { rows.push([e.first_name, e.last_name, e.gamertag, e.team, csvDate(e.created_at), e.file]); });
    return "﻿" + rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n") + "\r\n";
  }
  $("csv").addEventListener("click", function () {
    saveBlob(new Blob([buildCsv()], { type: "text/csv;charset=utf-8" }), "GCU Esports Signature List " + today() + ".csv");
  });

  // Minimal zip writer (no compression; PNGs are already compressed).
  var crcTable = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(u8) {
    var c = 0xffffffff;
    for (var i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function makeZip(files) { // files: [{name, data: Uint8Array}]
    var enc = new TextEncoder(), parts = [], central = [], offset = 0;
    var d = new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (f) {
      var name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, f.data);
      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true);
      ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + size;
    });
    var csize = central.reduce(function (s, p) { return s + p.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: "application/zip" });
  }

  $("zip").addEventListener("click", function () {
    var cur = current();
    var btn = $("zip"); btn.disabled = true;
    var done = 0;
    msg($("work"), "Getting signatures: 0 of " + cur.length);
    pool(cur.slice(), 4, function (e) {
      return getBlob(e.id).then(function () { done++; msg($("work"), "Getting signatures: " + done + " of " + cur.length); });
    }).then(function (fails) {
      if (fails) throw new Error("Couldn't get " + fails + " of the signatures. Check your connection and try again.");
      return Promise.all(cur.map(function (e) {
        return blobs[e.id].arrayBuffer().then(function (buf) { return { name: e.file, data: new Uint8Array(buf) }; });
      }));
    }).then(function (files) {
      files.sort(function (a, b) { return a.name.localeCompare(b.name); });
      files.push({ name: "Signature List.csv", data: new TextEncoder().encode(buildCsv()) });
      saveBlob(makeZip(files), "GCU Esports Signatures " + today() + ".zip");
      msg($("work"), "Downloaded " + cur.length + (cur.length === 1 ? " signature" : " signatures") + " and the list.");
    }).catch(function (e) { msg($("work"), ""); msg($("dashErr"), e.message); })
      .then(function () { btn.disabled = false; });
  });

  $("reload").addEventListener("click", function () { msg($("work"), ""); load(false); });
  $("chase").addEventListener("click", function () { copy(chaseText(), $("chase")); });

  // ---------- sharing and access ----------
  function copy(text, btn) {
    var label = btn.textContent;
    var ok = function () { btn.textContent = "Copied"; setTimeout(function () { btn.textContent = label; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok, fallback);
    } else fallback();
    function fallback() {
      var t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); ok(); } catch (e) {}
      t.remove();
    }
  }
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () { copy(b.getAttribute("data-copy") === "staff" ? staffUrl() : base, b); });
  });

  $("feedShow").addEventListener("click", function () {
    $("feedShow").disabled = true;
    api("/staff/feed", { method: "POST", body: {} }).then(function (j) {
      $("feedLink").value = j.url; $("feedLink").hidden = false;
      $("feedCopy").hidden = false; $("feedShow").hidden = true;
    }).catch(function (e) { $("feedShow").disabled = false; msg($("dashErr"), e.message); });
  });
  $("feedCopy").addEventListener("click", function () { copy($("feedLink").value, $("feedCopy")); });

  var resetBtn = $("reset"), resetTimer = 0, resetArmedAt = 0;
  resetBtn.addEventListener("click", function () {
    if (!resetBtn.classList.contains("armed")) {
      resetBtn.classList.add("armed"); resetBtn.textContent = "Tap again: old link stops working"; resetArmedAt = Date.now();
      resetTimer = setTimeout(function () { resetBtn.classList.remove("armed"); resetBtn.textContent = "Reset staff link"; }, 8000);
      return;
    }
    if (Date.now() - resetArmedAt < 600) return;
    clearTimeout(resetTimer); resetBtn.disabled = true;
    api("/staff/reset", { method: "POST", body: {} }).then(function (j) {
      saveKey(j.key);
      $("newLink").value = staffUrl(); $("newLinkCard").hidden = false;
      msg($("accessMsg"), "New staff link created. The old one no longer works. Copy the new link from the top of this page and send it to staff.");
      window.scrollTo(0, 0);
    }).catch(function (e) { msg($("accessMsg"), ""); msg($("dashErr"), e.message); })
      .then(function () { resetBtn.disabled = false; resetBtn.classList.remove("armed"); resetBtn.textContent = "Reset staff link"; });
  });

  start();
})();
