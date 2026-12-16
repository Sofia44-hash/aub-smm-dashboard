/* SMM-дашборд АУБ: читає JSON із /data і малює 6 розділів. Без бібліотек. */
(function () {
  "use strict";

  var FILES = ["stats", "posts", "today", "ideas", "suggestions", "competitors", "trends"];
  var D = {};
  var app = document.getElementById("app");
  var tip = document.getElementById("tip");
  var state = { range: "30" };

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function kyivToday() {
    var p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return p; // YYYY-MM-DD
  }
  function dayNum(iso) { var a = iso.slice(0, 10).split("-"); return Date.UTC(+a[0], +a[1] - 1, +a[2]) / 864e5; }
  function isoFromNum(n) { return new Date(n * 864e5).toISOString().slice(0, 10); }
  function fd(iso) { if (!iso) return "—"; var a = iso.slice(0, 10).split("-"); return a[2] + "." + a[1] + "." + a[0]; }
  function fdShort(iso) { var a = iso.slice(0, 10).split("-"); return a[2] + "." + a[1]; }
  function kyivDate(ts) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
  }
  function kyivTime(ts) {
    return new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit" }).format(new Date(ts));
  }
  function n(v) { return v == null ? "—" : Number(v).toLocaleString("uk-UA"); }
  function sum(arr, f) { var t = 0, any = false; arr.forEach(function (x) { var v = f(x); if (v != null) { t += v; any = true; } }); return any ? t : null; }
  function interactions(p) {
    var parts = [p.reactions, p.comments, p.shares, p.saves].filter(function (v) { return v != null; });
    return parts.length ? parts.reduce(function (a, b) { return a + b; }, 0) : null;
  }
  function head(title, updated, lead) {
    return '<div class="sec-head"><h1>' + esc(title) + '</h1><span class="updated">Оновлено: ' + fd(updated) + "</span></div>" +
      (lead ? '<p class="lead">' + lead + "</p>" : "");
  }
  function delta(cur, prev, label) {
    if (cur == null || prev == null) return '<span>' + esc(label) + ': <span class="nodata">немає даних</span></span>';
    var d = cur - prev;
    var cls = d > 0 ? "d-up" : d < 0 ? "d-down" : "";
    var sign = d > 0 ? "+" : d < 0 ? "−" : "±";
    var pct = prev ? " (" + sign + Math.abs(Math.round(d / prev * 100)) + "%)" : "";
    return '<span>' + esc(label) + ': <span class="' + cls + '">' + sign + n(Math.abs(d)) + pct + "</span></span>";
  }

  /* value of a metric on/before a given day from history */
  function valueAt(hist, key, dayN) {
    var best = null;
    hist.forEach(function (h) { if (h[key] != null && dayNum(h.date) <= dayN && (!best || dayNum(h.date) > dayNum(best.date))) best = h; });
    return best;
  }
  function latest(hist, key) {
    var best = null;
    hist.forEach(function (h) { if (h[key] != null && (!best || h.date > best.date)) best = h; });
    return best;
  }
  function followerDelta(hist, days, first) {
    var last = latest(hist, "followers");
    if (!last) return '<span>' + days + ' дн.: <span class="nodata">немає даних</span></span>';
    var target = dayNum(last.date) - days;
    var base = valueAt(hist, "followers", target);
    if (base) return delta(last.followers, base.followers, "За " + days + " дн.");
    var firstRec = hist.filter(function (h) { return h.followers != null; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; })[0];
    return '<span>За ' + days + ' дн.: <span class="nodata">з\'явиться ' + fd(isoFromNum(dayNum(firstRec.date) + days)) + "</span></span>";
  }
  function followerSinceFirst(hist) {
    var recs = hist.filter(function (h) { return h.followers != null; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (recs.length < 2) return "";
    return delta(recs[recs.length - 1].followers, recs[0].followers, "З першого запису " + fd(recs[0].date));
  }

  /* ---------- tooltip ---------- */
  function showTip(html, x, y) {
    tip.innerHTML = html; tip.style.opacity = 1;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var left = Math.min(window.innerWidth - w - 8, Math.max(8, x + 12));
    var top = y - h - 12; if (top < 8) top = y + 16;
    tip.style.left = left + "px"; tip.style.top = top + "px";
  }
  function hideTip() { tip.style.opacity = 0; }
  function bindTips(root) {
    root.querySelectorAll("[data-tip]").forEach(function (el) {
      function on(e) { var p = e.touches ? e.touches[0] : e; showTip(el.getAttribute("data-tip"), p.clientX, p.clientY); }
      el.addEventListener("mousemove", on); el.addEventListener("mouseleave", hideTip);
      el.addEventListener("touchstart", on, { passive: true }); el.addEventListener("touchend", function () { setTimeout(hideTip, 1500); });
    });
  }

  /* ---------- charts (SVG) ---------- */
  function niceMax(v) { if (v <= 0) return 1; var p = Math.pow(10, Math.floor(Math.log10(v))); var m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
  function yAxis(W, H, L, T, ph, max) {
    var s = "";
    for (var i = 0; i <= 4; i++) {
      var v = max / 4 * i, y = T + ph - ph * i / 4;
      s += '<line class="gridline" x1="' + L + '" x2="' + (W - 8) + '" y1="' + y + '" y2="' + y + '"/>';
      s += '<text x="' + (L - 8) + '" y="' + (y + 4) + '" text-anchor="end">' + n(Math.round(v)) + "</text>";
    }
    return s;
  }
  function lineChart(points, label, fromN, toN, W) {
    // points: [{date, value}] sorted
    var H = 220, L = 44, T = 14, B = 30, pw = W - L - 16, ph = H - T - B;
    var max = niceMax(Math.max.apply(null, points.map(function (p) { return p.value; })) * 1.1);
    var span = Math.max(1, toN - fromN);
    function X(d) { return L + (dayNum(d) - fromN) / span * pw; }
    function Y(v) { return T + ph - v / max * ph; }
    var s = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(label) + '">';
    s += yAxis(W, H, L, T, ph, max);
    s += '<line class="axis" x1="' + L + '" x2="' + (W - 8) + '" y1="' + (T + ph) + '" y2="' + (T + ph) + '"/>';
    s += '<text x="' + L + '" y="' + (H - 8) + '">' + fdShort(isoFromNum(fromN)) + "</text>";
    s += '<text x="' + (L + pw) + '" y="' + (H - 8) + '" text-anchor="end">' + fdShort(isoFromNum(toN)) + "</text>";
    if (points.length > 1) s += '<polyline class="series" points="' + points.map(function (p) { return X(p.date) + "," + Y(p.value); }).join(" ") + '"/>';
    points.forEach(function (p) {
      var x = X(p.date), y = Y(p.value);
      s += '<circle class="pt" cx="' + x + '" cy="' + y + '" r="4.5"/>';
      s += '<rect class="hit" x="' + (x - 14) + '" y="' + T + '" width="28" height="' + ph + '" data-tip="<b>' + fd(p.date) + "</b><br>" + esc(label) + ": " + n(p.value) + '"/>';
    });
    var last = points[points.length - 1];
    s += '<text x="' + Math.min(X(last.date) + 8, W - 40) + '" y="' + (Y(last.value) - 10) + '" style="fill:var(--text);font-weight:500">' + n(last.value) + "</text>";
    return s + "</svg>";
  }
  function barChart(posts, fromN, toN, W) {
    var H = 220, L = 44, T = 14, B = 30, pw = W - L - 16, ph = H - T - B;
    var vals = posts.map(function (p) { return p.viewers || 0; });
    var max = niceMax(Math.max.apply(null, vals.concat([1])) * 1.1);
    var span = Math.max(1, toN - fromN);
    var bw = Math.max(8, Math.min(26, pw / (span + 1) * 0.7));
    var s = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Глядачі постів за датою публікації">';
    s += yAxis(W, H, L, T, ph, max);
    s += '<line class="axis" x1="' + L + '" x2="' + (W - 8) + '" y1="' + (T + ph) + '" y2="' + (T + ph) + '"/>';
    s += '<text x="' + L + '" y="' + (H - 8) + '">' + fdShort(isoFromNum(fromN)) + "</text>";
    s += '<text x="' + (L + pw) + '" y="' + (H - 8) + '" text-anchor="end">' + fdShort(isoFromNum(toN)) + "</text>";
    posts.forEach(function (p) {
      var d = kyivDate(p.published);
      var cx = L + (dayNum(d) - fromN) / span * pw;
      var v = p.viewers;
      var h = v == null ? 0 : v / max * ph;
      var x = Math.max(L, Math.min(L + pw - bw, cx - bw / 2)), y = T + ph - h, r = Math.min(4, h / 2);
      if (v != null && h > 0) {
        s += '<path class="bar" d="M' + x + "," + (T + ph) + "V" + (y + r) + "Q" + x + "," + y + " " + (x + r) + "," + y + "H" + (x + bw - r) + "Q" + (x + bw) + "," + y + " " + (x + bw) + "," + (y + r) + "V" + (T + ph) + 'Z"/>';
      }
      var tipHtml = "<b>" + fd(d) + "</b> · " + esc(p.format) + "<br>" + esc(p.title) + "<br>Глядачі: " + n(v) + " · Поширення: " + n(p.shares);
      s += '<rect class="hit" x="' + (x - 4) + '" y="' + T + '" width="' + (bw + 8) + '" height="' + ph + '" data-tip="' + esc(tipHtml) + '"/>';
    });
    return s + "</svg>";
  }

  /* ---------- windows over posts ---------- */
  function postsIn(network, fromN, toN) {
    return D.posts.posts.filter(function (p) {
      if (p.network !== network) return false;
      var d = dayNum(kyivDate(p.published));
      return d > fromN && d <= toN;
    });
  }
  function windowStats(network, days, todayN) {
    var cur = postsIn(network, todayN - days, todayN);
    var prev = postsIn(network, todayN - 2 * days, todayN - days);
    return {
      cur: { count: cur.length, viewers: sum(cur, function (p) { return p.viewers; }), inter: sum(cur, interactions) },
      prev: { count: prev.length, viewers: sum(prev, function (p) { return p.viewers; }), inter: sum(prev, interactions) }
    };
  }
  function postLink(p) {
    var label = esc(p.title);
    return '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + label + "</a>" + (p.url_exact === false ? ' <span class="muted small">(посилання на сторінку)</span>' : "");
  }

  /* ---------- sections ---------- */
  function renderOverview() {
    var t = D.today, s = D.stats, todayN = dayNum(kyivToday());
    var out = head("Огляд", s.updated);
    out += '<div class="card action"><div class="action__label">Головна дія на сьогодні · ' + fd(t.date) + "</div>" +
      '<p class="action__text">' + esc(t.action) + '</p><p class="action__why">' + esc(t.why) + "</p></div>";

    Object.keys(s.networks).forEach(function (key) {
      var net = s.networks[key];
      out += '<div class="netname"><span class="dot"></span>' + esc(net.label) + ' <a class="small" href="' + esc(net.url) + '" target="_blank" rel="noopener">відкрити</a></div>';
      var hist = net.history || [];
      var hasPosts = D.posts.posts.some(function (p) { return p.network === key; });
      if (!hist.length && !hasPosts) {
        out += '<div class="card"><p class="nodata" style="margin:0 0 10px">Немає даних</p><div class="needs">Що потрібно: ' + esc(net.needs) + "</div></div>";
        return;
      }
      var lf = latest(hist, "followers");
      if (!hasPosts) {
        var lm = latest(hist, "media_count");
        out += '<div class="grid g4">';
        out += '<div class="card"><div class="tile__label">Підписники</div><div class="tile__value">' + (lf ? n(lf.followers) : '<span class="nodata">немає даних</span>') + '</div><div class="tile__delta">' +
          followerDelta(hist, 7) + followerDelta(hist, 30) + followerSinceFirst(hist) + "</div></div>";
        out += '<div class="card"><div class="tile__label">Дописів усього</div><div class="tile__value">' + (lm ? n(lm.media_count) : '<span class="nodata">немає даних</span>') + '</div><div class="tile__delta"><span>на ' + (lm ? fd(lm.date) : "—") + "</span></div></div>";
        out += "</div>";
        return;
      }
      var w7 = windowStats(key, 7, todayN), w30 = windowStats(key, 30, todayN);
      out += '<div class="grid g4">';
      out += '<div class="card"><div class="tile__label">Підписники</div><div class="tile__value">' + (lf ? n(lf.followers) : '<span class="nodata">немає даних</span>') + '</div><div class="tile__delta">' +
        followerDelta(hist, 7) + followerDelta(hist, 30) + followerSinceFirst(hist) + "</div></div>";
      out += '<div class="card"><div class="tile__label">Охоплення: глядачі постів за 30 дн.</div><div class="tile__value">' + n(w30.cur.viewers) + '</div><div class="tile__delta">' +
        delta(w7.cur.viewers, w7.prev.viewers, "7 дн. до попер. 7") + delta(w30.cur.viewers, w30.prev.viewers, "30 дн. до попер. 30") + "</div></div>";
      out += '<div class="card"><div class="tile__label">Залученість: взаємодії за 30 дн.</div><div class="tile__value">' + n(w30.cur.inter) + '</div><div class="tile__delta">' +
        delta(w7.cur.inter, w7.prev.inter, "7 дн. до попер. 7") + delta(w30.cur.inter, w30.prev.inter, "30 дн. до попер. 30") + "</div></div>";
      out += '<div class="card"><div class="tile__label">Пости за 30 дн.</div><div class="tile__value">' + n(w30.cur.count) + '</div><div class="tile__delta">' +
        "<span>За 7 дн.: " + n(w7.cur.count) + "</span>" + delta(w30.cur.count, w30.prev.count, "30 дн. до попер. 30") + "</div></div>";
      out += "</div>";
      if (net.status !== "api" && net.needs) out += '<p class="small muted" style="margin-top:10px">Дані внесено вручну. ' + esc(net.needs) + "</p>";
    });
    app.innerHTML = out;
  }

  function renderStats() {
    var s = D.stats, todayN = dayNum(kyivToday()), charts = [];
    var out = head("Статистика", s.updated, "Перемикайте період. Наведіть на точку чи стовпчик (на телефоні — торкніться), щоб побачити цифри.");
    out += '<div class="seg" role="group" aria-label="Період">' +
      [["7", "7 днів"], ["30", "30 днів"], ["all", "Весь час"]].map(function (r) {
        return '<button type="button" data-range="' + r[0] + '" class="' + (state.range === r[0] ? "on" : "") + '">' + r[1] + "</button>";
      }).join("") + "</div>";

    Object.keys(s.networks).forEach(function (key) {
      var net = s.networks[key];
      var posts = D.posts.posts.filter(function (p) { return p.network === key; });
      var hist = (net.history || []).filter(function (h) { return h.followers != null; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      out += "<h2>" + esc(net.label) + "</h2>";
      if (!hist.length && !posts.length) {
        out += '<div class="card"><p class="nodata" style="margin:0 0 10px">Немає даних</p><div class="needs">Що потрібно: ' + esc(net.needs) + "</div></div>";
        return;
      }
      var allDays = hist.map(function (h) { return dayNum(h.date); }).concat(posts.map(function (p) { return dayNum(kyivDate(p.published)); }));
      var fromN = state.range === "all" ? Math.min.apply(null, allDays) - 1 : todayN - Number(state.range);
      var toN = todayN;

      out += '<div class="grid">';
      var hp = hist.filter(function (h) { return dayNum(h.date) >= fromN; }).map(function (h) { return { date: h.date, value: h.followers }; });
      if (hp.length) charts.push({ kind: "line", data: hp, label: "Підписники", fromN: fromN, toN: toN });
      out += '<div class="card"><h3>Підписники</h3>' + (hp.length ? '<div class="chart-slot" data-chart="' + (charts.length - 1) + '"></div>' : '<p class="nodata">Немає записів за цей період</p>') +
        '<div class="chart-cap">Записів: ' + hist.length + ", перший — " + (hist[0] ? fd(hist[0].date) : "—") + ". Ріст рахуємо від першого запису.</div></div>";
      var pp = posts.filter(function (p) { var d = dayNum(kyivDate(p.published)); return d >= fromN && d <= toN; });
      if (posts.length) {
        if (pp.length) charts.push({ kind: "bar", data: pp, fromN: fromN, toN: toN });
        out += '<div class="card"><h3>Глядачі постів за датою публікації</h3>' + (pp.length ? '<div class="chart-slot" data-chart="' + (charts.length - 1) + '"></div>' : '<p class="nodata">Постів за цей період немає</p>') +
          '<div class="chart-cap">' + esc(D.posts.note || "") + "</div></div>";
      }
      out += "</div>";

      if (posts.length) {
        var ranked = posts.filter(function (p) { return p.viewers != null; }).slice().sort(function (a, b) { return b.viewers - a.viewers; });
        var top = ranked.slice(0, 3), bottom = ranked.filter(function (p) { return todayN - dayNum(kyivDate(p.published)) >= 3; }).slice(-3).reverse().filter(function (p) { return top.indexOf(p) < 0; });
        function li(p, i) {
          return '<li><span class="rank">' + (i + 1) + "</span>" + postLink(p) + '<div class="meta">' + fd(kyivDate(p.published)) + " · " + esc(p.format) +
            " · глядачі " + n(p.viewers) + " · поширення " + n(p.shares) + " · реакції " + n(p.reactions) + (p.link_clicks != null ? " · кліки на форму " + n(p.link_clicks) : "") + "</div></li>";
        }
        out += '<div class="grid g2" style="margin-top:14px">';
        out += '<div class="card"><h3>Найкращі пости</h3><p class="small muted" style="margin:0">За кількістю глядачів, весь час</p><ul class="plist">' + top.map(li).join("") + "</ul></div>";
        out += '<div class="card"><h3>Найслабші пости</h3><p class="small muted" style="margin:0">За кількістю глядачів, весь час; без постів, молодших за 3 дні</p><ul class="plist">' + bottom.map(li).join("") + "</ul></div>";
        out += "</div>";

        out += '<details class="arch" style="margin-top:14px"><summary>Усі пости таблицею</summary><div class="tbl-wrap" style="padding:8px 12px"><table><thead><tr><th>Дата</th><th>Пост</th><th>Формат</th>' +
          '<th class="num">Глядачі</th><th class="num">Перегляди</th><th class="num">Реакції</th><th class="num">Коментарі</th><th class="num">Поширення</th><th class="num">Збереження</th><th class="num">Кліки</th></tr></thead><tbody>' +
          posts.slice().sort(function (a, b) { return a.published < b.published ? 1 : -1; }).map(function (p) {
            return "<tr><td>" + fd(kyivDate(p.published)) + "</td><td>" + postLink(p) + "</td><td>" + esc(p.format) + '</td><td class="num">' + n(p.viewers) + '</td><td class="num">' + n(p.views) +
              '</td><td class="num">' + n(p.reactions) + '</td><td class="num">' + n(p.comments) + '</td><td class="num">' + n(p.shares) + '</td><td class="num">' + n(p.saves) + '</td><td class="num">' + n(p.link_clicks) + "</td></tr>";
          }).join("") + "</tbody></table></div></details>";
      }
    });
    if (s.errors && s.errors.length) {
      out += '<h2>Що не вдалося отримати з API</h2><div class="card"><ul>' + s.errors.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul></div>";
    }
    app.innerHTML = out;
    app.querySelectorAll("[data-range]").forEach(function (b) {
      b.addEventListener("click", function () { state.range = b.getAttribute("data-range"); renderStats(); });
    });
    drawCharts(charts);
  }
  function drawCharts(charts) {
    app.querySelectorAll(".chart-slot").forEach(function (slot) {
      var c = charts[+slot.getAttribute("data-chart")];
      var W = Math.max(280, Math.round(slot.clientWidth));
      slot.innerHTML = c.kind === "line" ? lineChart(c.data, c.label, c.fromN, c.toN, W) : barChart(c.data, c.fromN, c.toN, W);
    });
    bindTips(app);
  }

  function ideaCard(it, key) {
    var title = it.titles && it.titles[0] ? it.titles[0] : "";
    var alts = (it.titles || []).slice(1);
    return '<div class="card idea"><span class="chip">' + esc(it.format) + "</span><h3>" + esc(title) + "</h3>" +
      (alts.length ? '<ul class="idea__alts">' + alts.map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("") + "</ul>" : "") +
      '<p class="idea__text">' + esc(it.text) + "</p>" +
      '<p class="idea__vis"><b>Фото / відео:</b> ' + esc(it.visual) + "</p>" +
      '<button type="button" class="btn" data-copy="' + key + '">Скопіювати</button></div>';
  }
  function renderIdeas() {
    var days = D.ideas.days.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var out = head("Ідеї", D.ideas.updated, "Три нові ідеї щодня. Кнопка «Скопіювати» бере заголовок і готовий текст. Старі ідеї — в архіві нижче.");
    var copyMap = {};
    if (!days.length) { app.innerHTML = out + '<p class="nodata">Немає даних</p>'; return; }
    var d0 = days[0];
    out += "<h2>" + fd(d0.date) + (d0.note ? ' <span class="muted small">· ' + esc(d0.note) + "</span>" : "") + '</h2><div class="grid g3">';
    d0.items.forEach(function (it, i) { var k = d0.date + "-" + i; copyMap[k] = it; out += ideaCard(it, k); });
    out += "</div>";
    if (days.length > 1) {
      out += "<h2>Архів</h2>";
      days.slice(1).forEach(function (d) {
        out += '<details class="arch"><summary>' + fd(d.date) + " · " + d.items.length + " ідей" + (d.note ? " · " + esc(d.note) : "") + '</summary><div class="arch__body">';
        d.items.forEach(function (it, i) { var k = d.date + "-" + i; copyMap[k] = it; out += ideaCard(it, k); });
        out += "</div></details>";
      });
    }
    app.innerHTML = out;
    app.querySelectorAll("[data-copy]").forEach(function (b) {
      b.addEventListener("click", function () {
        var it = copyMap[b.getAttribute("data-copy")];
        var txt = (it.titles && it.titles[0] ? it.titles[0] + "\n\n" : "") + it.text;
        copyText(txt).then(function () { b.textContent = "Скопійовано"; b.classList.add("done"); setTimeout(function () { b.textContent = "Скопіювати"; b.classList.remove("done"); }, 2000); });
      });
    });
  }
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise(function (res) {
      var ta = document.createElement("textarea"); ta.value = t; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch (e) {} document.body.removeChild(ta); res();
    });
  }

  function renderTips() {
    var s = D.suggestions;
    var out = head("Пропозиції", s.updated);
    out += "<h2>Наші помилки і як виправити</h2><div class=\"grid g3\">";
    s.mistakes.forEach(function (m) {
      out += '<div class="card"><h3>' + esc(m.title) + '</h3><p class="small" style="margin:0 0 6px"><a href="' + esc(m.example_url) + '" target="_blank" rel="noopener">' + esc(m.example_label) + "</a></p>" +
        "<p style=\"margin:0\">" + esc(m.detail) + '</p><div class="mist__fix"><b>Як виправити:</b> ' + esc(m.fix) + "</div></div>";
    });
    out += "</div>";
    out += '<h2>Коли публікувати</h2><div class="card"><p style="margin:0 0 8px">' + esc(s.when_to_post.text) + '</p><p class="small muted" style="margin:0">' + esc(s.when_to_post.caveat) + "</p></div>";
    [["instagram", "Як рости безкоштовно: Instagram", "https://www.instagram.com/aub.ai.center/"], ["facebook", "Як рости безкоштовно: Facebook", "https://www.facebook.com/AubCenter"]].forEach(function (g) {
      var block = s.growth && s.growth[g[0]];
      if (!block) return;
      out += "<h2>" + g[1] + ' <a class="small" href="' + g[2] + '" target="_blank" rel="noopener">відкрити</a></h2>';
      if (block.summary) out += '<p class="lead" style="margin-top:-4px">' + esc(block.summary) + "</p>";
      out += '<div class="grid g2">';
      block.items.forEach(function (it, i) {
        out += '<div class="card"><h3><span class="rank">' + (i + 1) + "</span>" + esc(it.title) + '</h3><p style="margin:0 0 8px">' + esc(it.detail) + '</p><p class="small muted" style="margin:0">На чому базується: ' + esc(it.basis) + "</p></div>";
      });
      out += "</div>";
    });
    app.innerHTML = out;
  }

  function renderCompetitors() {
    var c = D.competitors;
    var out = head("Конкуренти", c.updated, esc(c.note));
    out += '<div class="grid g2">';
    c.items.forEach(function (it) {
      out += '<div class="card"><h3>' + esc(it.name) + '</h3><div class="links">' + it.links.map(function (l) { return '<a href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label) + "</a>"; }).join("") + "</div>" +
        '<dl class="kv"><dt>Що публікували</dt><dd>' + esc(it.published) + "</dd><dt>Що зайшло</dt><dd>" + esc(it.worked) + "</dd><dt>Що слабко</dt><dd>" + esc(it.weak) + "</dd><dt>Що можемо взяти</dt><dd>" + esc(it.take) + "</dd></dl></div>";
    });
    out += "</div>";
    app.innerHTML = out;
  }

  function renderTrends() {
    var t = D.trends;
    var items = t.items.slice().sort(function (a, b) { return a.added < b.added ? 1 : a.added > b.added ? -1 : 0; });
    var out = head("Тренди", t.updated, "Теми й формати, що зараз набирають і підходять банківській аудиторії.");
    out += '<div class="grid g2">';
    items.forEach(function (it) {
      out += '<div class="card"><span class="chip">' + esc(it.kind) + "</span><h3 style=\"margin-top:10px\">" + esc(it.title) + '</h3><p style="margin:0 0 8px">' + esc(it.summary) + '</p><div class="mist__fix"><b>Для нас:</b> ' + esc(it.for_us) + "</div>" +
        '<div class="trend__src">Джерело: <a href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.source) + "</a> · дата: " + (it.date ? fd(it.date) : "не вказана") + " · додано " + fd(it.added) + "</div></div>";
    });
    out += "</div>";
    app.innerHTML = out;
  }

  var VIEWS = { overview: renderOverview, stats: renderStats, ideas: renderIdeas, tips: renderTips, competitors: renderCompetitors, trends: renderTrends };
  function route() {
    var key = (location.hash || "#overview").slice(1);
    if (!VIEWS[key]) key = "overview";
    document.querySelectorAll(".tabs a").forEach(function (a) { a.classList.toggle("on", a.getAttribute("data-tab") === key); });
    hideTip();
    try { VIEWS[key](); } catch (e) { app.innerHTML = '<p class="nodata">Не вдалося показати розділ: ' + esc(e.message) + "</p>"; }
    window.scrollTo(0, 0);
  }

  Promise.all(FILES.map(function (f) {
    return fetch("data/" + f + ".json?v=" + Date.now()).then(function (r) { if (!r.ok) throw new Error(f + ".json: " + r.status); return r.json(); });
  })).then(function (res) {
    FILES.forEach(function (f, i) { D[f] = res[i]; });
    window.addEventListener("hashchange", route);
    var rt, lastW = window.innerWidth;
    window.addEventListener("resize", function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        if (window.innerWidth !== lastW && (location.hash || "#overview") === "#stats") { lastW = window.innerWidth; var y = window.scrollY; renderStats(); window.scrollTo(0, y); }
      }, 200);
    });
    route();
  }).catch(function (e) {
    app.innerHTML = '<p class="nodata">Немає даних: ' + esc(e.message) + "</p>";
  });
})();
