/* Thrive and Freddie's Friends. Reads data/thrive-feed.json and fills the page.
   Freddie's Friends figures on this page are shown in full (no "fewer than 5" rule), as agreed for Thrive's page.
   Each gift shows only: girl or boy, age today, UK region and the month it was sent. Never a name, town or date. */
(function () {
  'use strict';
  var feedUrl = document.documentElement.getAttribute('data-feed');
  var nf = new Intl.NumberFormat('en-GB');
  var gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var SVGNS = 'http://www.w3.org/2000/svg';

  function longDate(iso) { var p = iso.split('-'); return MONTHS[Number(p[1]) - 1] + ' ' + Number(p[2]) + ', ' + p[0]; }
  function monthYear(iso) { var p = iso.split('-'); return MONTHS[Number(p[1]) - 1] + ' ' + p[0]; }
  function pick(obj, path) { return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, obj); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function show(v, kind) {
    if (v === null) return 'fewer than 5';
    if (v === undefined) return '';
    return kind === 'gbp' ? gbp.format(v) : nf.format(v);
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svg(tag, attrs) { var e = document.createElementNS(SVGNS, tag); Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); }); return e; }

  // ---------- one gift, in words ----------
  function who(g) {
    var noun = g.gender === 'girl' ? 'A girl' : g.gender === 'boy' ? 'A boy' : 'A child';
    if (isNum(g.age)) return noun + (g.age < 1 ? ' under 1' : ' aged ' + g.age);
    return noun + ' (age not recorded yet)';
  }
  function where(g) { return g.region ? g.region : 'UK region not recorded yet'; }
  function when(g) { return /^\d{4}-\d{2}$/.test(g.month || '') ? 'Sent in ' + monthYear(g.month + '-01') : ''; }
  function sentence(g, n) { return 'Gift ' + n + ': ' + who(g) + ', ' + where(g) + (when(g) ? '. ' + when(g) : '') + '.'; }

  function rows(host, items, unit) {
    var max = Math.max.apply(null, [1].concat(items.map(function (r) { return r.value || 0; })));
    var wrap = el('div', 'rows');
    items.forEach(function (r) {
      var row = el('div', 'rows__row' + (r.value === null ? ' rows__row--small' : ''));
      row.appendChild(el('span', 'rows__name', r.label));
      var track = el('span', 'rows__track');
      if (r.value) { var bar = el('span', 'rows__bar'); bar.style.width = Math.max(3, r.value / max * 100) + '%'; track.appendChild(bar); }
      row.appendChild(track);
      row.appendChild(el('span', 'rows__val', r.value === null ? 'fewer than 5' : nf.format(r.value)));
      row.setAttribute('aria-label', r.label + ': ' + (r.value === null ? 'fewer than 5' : nf.format(r.value)) + ' ' + unit);
      wrap.appendChild(row);
    });
    host.replaceChildren(wrap);
  }

  // ---------- the gift board, with a label for every wrapped gift ----------
  function board(d) {
    var goal = d.pledge.gifts_goal, sent = d.totals.gifts_sent || 0;
    var gifts = Array.isArray(d.gifts) ? d.gifts : [];
    var host = document.getElementById('board');
    var tip = document.getElementById('gift-tip');
    host.setAttribute('aria-label', nf.format(sent) + ' of ' + goal + ' gifts sent');
    var boxes = [];
    for (var i = 0; i < Math.max(goal, sent); i++) {
      var g = gifts[i];
      if (i < sent && g) {
        var b = el('button', 'gift gift--sent');
        b.type = 'button';
        b.setAttribute('aria-label', sentence(g, i + 1));
        b.dataset.n = i + 1;
        boxes.push(b);
      } else {
        var s = el('span', 'gift' + (i < sent ? ' gift--sent' : ''));
        s.setAttribute('aria-hidden', 'true');
        boxes.push(s);
      }
    }
    host.replaceChildren.apply(host, boxes);
    if (!gifts.length) return;

    var poster = host.parentNode, current = null;
    function open(btn) {
      var n = Number(btn.dataset.n), g = gifts[n - 1];
      tip.replaceChildren(el('strong', 'gift-tip__n', 'Gift ' + n), el('span', 'gift-tip__who', who(g)), el('span', null, where(g)), el('span', 'gift-tip__when', when(g)));
      tip.hidden = false;
      var pb = poster.getBoundingClientRect(), bb = btn.getBoundingClientRect();
      var w = tip.offsetWidth, left = bb.left - pb.left + bb.width / 2 - w / 2;
      left = Math.max(8, Math.min(left, pb.width - w - 8));
      var top = bb.top - pb.top - tip.offsetHeight - 10;
      tip.classList.toggle('is-below', top < 0);
      if (top < 0) top = bb.bottom - pb.top + 10;
      tip.style.left = left + 'px'; tip.style.top = top + 'px';
      if (current) current.classList.remove('is-active');
      current = btn; btn.classList.add('is-active');
    }
    function close() { tip.hidden = true; if (current) current.classList.remove('is-active'); current = null; }
    host.addEventListener('pointerover', function (e) { var b = e.target.closest('button.gift'); if (b) open(b); });
    host.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') close(); });
    host.addEventListener('click', function (e) { var b = e.target.closest('button.gift'); if (b) open(b); });   // tap elsewhere or Escape to close
    host.addEventListener('focusin', function (e) { var b = e.target.closest('button.gift'); if (b) open(b); });
    host.addEventListener('focusout', function (e) { if (!host.contains(e.relatedTarget)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    document.addEventListener('pointerdown', function (e) { if (!host.contains(e.target)) close(); });
    window.addEventListener('resize', close);

    // the same gifts as a plain list, for anyone who would rather read than hover
    var list = document.getElementById('gift-list-items');
    list.replaceChildren.apply(list, gifts.slice(0, sent).map(function (g, j) {
      return el('li', null, who(g) + ', ' + where(g) + (when(g) ? '. ' + when(g) : ''));
    }));
    document.getElementById('gift-list').hidden = false;
  }

  // ---------- the map: every region a Thrive gift has reached is coloured in. No counts. ----------
  function map(d) {
    var reached = Array.isArray(d.regions_reached) ? d.regions_reached.filter(function (r) { return typeof r === 'string' && r; }) : [];
    if (!reached.length) return;
    document.getElementById('where').hidden = false;
    var list = document.getElementById('regions-list');
    list.replaceChildren.apply(list, reached.map(function (r) { return el('li', 'reached__item', r); }));
    document.getElementById('regions-n').textContent = String(reached.length);
    fetch('../assets/uk-regions.json')
      .then(function (r) { if (!r.ok) throw new Error('map ' + r.status); return r.json(); })
      .then(function (geo) {
        var on = {}; reached.forEach(function (r) { on[r] = true; });
        var root = svg('svg', { viewBox: geo.viewBox, role: 'img', 'class': 'giftmap' });
        root.setAttribute('aria-label', 'Map of the UK. Regions coloured in have received at least one gift from Thrive: ' + reached.join(', ') + '.');
        var land = svg('g'), marks = svg('g', { 'class': 'giftmap__marks' });
        geo.regions.forEach(function (rg) {
          var isOn = !!on[rg.name];
          var path = svg('path', { d: rg.d, 'class': 'giftmap__region' + (isOn ? ' is-on' : '') });
          var t = svg('title'); t.textContent = rg.name + (isOn ? ': Thrive gifts have reached here' : ''); path.appendChild(t);
          land.appendChild(path);
          if (!isOn) return;
          // a little wrapped gift with a ribbon
          var g = svg('g', { transform: 'translate(' + rg.x + ',' + rg.y + ')' });
          g.appendChild(svg('rect', { x: -9, y: -9, width: 18, height: 18, rx: 2.5, 'class': 'giftmap__box' }));
          g.appendChild(svg('rect', { x: -2.4, y: -9, width: 4.8, height: 18, 'class': 'giftmap__ribbon' }));
          g.appendChild(svg('rect', { x: -9, y: -2.4, width: 18, height: 4.8, 'class': 'giftmap__ribbon' }));
          marks.appendChild(g);
        });
        root.appendChild(land); root.appendChild(marks);
        document.getElementById('gift-map').replaceChildren(root);
        if (geo.credit) { var c = document.getElementById('map-credit'); c.textContent = geo.credit; c.hidden = false; }
      })
      .catch(function () { document.getElementById('gift-map').hidden = true; });
  }

  function render(d) {
    var banner = document.getElementById('sample-banner');
    banner.hidden = !d.draft;
    if (d.draft && d.draft_note) document.getElementById('sample-note').textContent = d.draft_note;

    document.querySelectorAll('[data-figure]').forEach(function (n) {
      n.textContent = show(pick(d, n.getAttribute('data-figure')), n.getAttribute('data-format'));
    });
    document.querySelectorAll('[data-date]').forEach(function (n) { n.textContent = longDate(d.as_of); });
    document.querySelectorAll('[data-launched]').forEach(function (n) { n.textContent = monthYear(d.programme.launched + '-01'); });

    board(d);
    rows(document.getElementById('by-month'), d.by_month, 'gifts');

    var stories = (d.stories || []).filter(function (x) { return x && x.quote; });
    if (stories.length) {
      var list = document.getElementById('stories-list');
      list.replaceChildren.apply(list, stories.map(function (x) {
        var fig = el('figure', 'plaque story');
        fig.appendChild(el('blockquote', null, x.quote));
        fig.appendChild(el('figcaption', null, x.by || 'A Freddie\'s Friends family'));
        return fig;
      }));
      document.getElementById('stories').hidden = false;
    }

    map(d);
  }

  fetch(feedUrl + '?d=' + new Date().toISOString().slice(0, 10), { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(render)
    .catch(function () { document.getElementById('load-error').hidden = false; });
})();
