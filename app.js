/* BeMoreFab impact page.
   Reads one small counts-only file (data/public-feed.json) and draws the page from it.
   Nothing here talks to Beacon or to any other system. */
(function () {
  'use strict';

  // A page in a sub-folder says where the file is with <html data-feed="../data/public-feed.json">
  var FEED_URL = document.documentElement.getAttribute('data-feed') || 'data/public-feed.json';
  var SMALL = 5; // a count of children below this is never shown
  var SMALL_TEXT = 'Fewer than 5';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var nf = new Intl.NumberFormat('en-GB');
  var nfCompact = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 });
  var gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
  // pages in a sub-folder reach the shared folders (assets, data) through the same path as the feed
  var BASE = FEED_URL.replace(/data\/[^\/]+$/, '');

  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text; // feed text is data: never innerHTML
    return n;
  }

  function svg(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    for (var k in attrs) { if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]); }
    return n;
  }

  function pick(obj, path) {
    return path.split('.').reduce(function (o, k) { return (o === null || o === undefined) ? undefined : o[k]; }, obj);
  }

  function isNumber(v) { return typeof v === 'number' && isFinite(v); }

  // Hidden = left out of the feed (null) or, for a count of people or items, a real value under 5.
  function hidden(v, isCount) { return !isNumber(v) || (isCount && v > 0 && v < SMALL); }

  function longDate(iso) {
    var d = new Date(iso + 'T12:00:00');
    if (isNaN(d)) return '';
    // brand style: month, day, year ("December 14, 2026")
    return new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  }
  function monthDay(iso) {
    var d = new Date(iso + 'T12:00:00');
    return isNaN(d) ? '' : new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'long' }).format(d);
  }

  // ---------- headline figures ----------
  function fillFigures(feed) {
    all('[data-figure]').forEach(function (node) {
      var v = pick(feed, node.getAttribute('data-figure'));
      node.textContent = isNumber(v) ? nf.format(v) : (typeof v === 'string' && v ? v : '–');
    });
    // the four tile figures share one size, chosen so the longest still fits
    var tiles = document.querySelector('.tiles');
    if (tiles) {
      var longest = all('.tile__figure', tiles).reduce(function (m, n) { return Math.max(m, n.textContent.length); }, 3);
      tiles.style.setProperty('--chars', String(longest));
    }
    var when = longDate(feed.as_of || '');
    all('[data-date]').forEach(function (node) { node.textContent = when ? 'on ' + when : 'recently'; });
  }

  // ---------- bar rows: a name, a bar and a figure per line ----------
  function drawRows(host, items, unit) {
    host.textContent = '';
    var shown = [], small = [];
    items.forEach(function (it) { (hidden(it.value, true) ? small : shown).push(it); });
    if (host.hasAttribute('data-hide-small')) small = []; // lines under 5 are left out here (the map still marks the region)
    shown.sort(function (a, b) { return b.value - a.value; });
    var max = shown.reduce(function (m, it) { return Math.max(m, it.value); }, 0) || 1;

    var list = el('div', 'rows');
    list.setAttribute('role', 'table');
    list.setAttribute('aria-label', host.getAttribute('data-label') || (unit ? 'Number of ' + unit : 'Figures'));

    shown.concat(small).forEach(function (it) {
      var isSmall = hidden(it.value, true);
      var row = el('div', 'rows__row' + (isSmall ? ' rows__row--small' : ''));
      row.setAttribute('role', 'row');
      var name = el('div', 'rows__name', it.label);
      name.setAttribute('role', 'rowheader');
      var track = el('div', 'rows__track');
      track.setAttribute('aria-hidden', 'true');
      if (!isSmall && it.value > 0) {
        var bar = el('span', 'rows__bar');
        bar.style.width = Math.max(1, (it.value / max) * 100) + '%';
        track.appendChild(bar);
      }
      var val = el('div', 'rows__val', isSmall ? SMALL_TEXT : nf.format(it.value));
      val.setAttribute('role', 'cell');
      row.appendChild(name); row.appendChild(track); row.appendChild(val);
      list.appendChild(row);
    });
    host.appendChild(list);
  }

  // ---------- column charts ----------
  function niceScale(max, target) {
    if (max <= 0) return { max: 1, step: 1 };
    var rough = max / target;
    var pow = Math.pow(10, Math.floor(Math.log10(rough)));
    var n = rough / pow;
    var step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
    if (step < 1) step = 1;
    return { step: step, max: Math.ceil(max / step) * step };
  }

  function topRounded(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    return 'M' + x + ',' + (y + h) + ' V' + (y + r) + ' Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
      ' H' + (x + w - r) + ' Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + ' V' + (y + h) + ' Z';
  }

  function drawColumns(host, items, opts) {
    var unit = opts.unit || '';
    var isCount = !!opts.isCount;
    var title = opts.title || '';
    var peakOnly = !!opts.peakOnly;
    var width = Math.max(260, Math.floor(host.clientWidth));
    // everything in the chart grows with the page's text size (bigger on wide screens)
    var k = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
    host.textContent = '';

    var values = items.map(function (it) { return hidden(it.value, isCount) ? null : it.value; });
    var top = values.reduce(function (m, v) { return v === null ? m : Math.max(m, v); }, 0);
    var scale = niceScale(top, 4);
    var compact = scale.max >= 10000;
    var tick = function (v) { return compact ? nfCompact.format(v) : nf.format(v); };
    var ticks = [];
    for (var t = 0; t <= scale.max + 1e-9; t += scale.step) ticks.push(t);

    var m = { t: 26 * k, r: 14 * k, b: 30 * k, l: Math.max(26, tick(scale.max).length * 7.6 + 12) * k };
    var plotH = Math.min(250 * k, Math.max(200 * k, width * 0.16)), H = m.t + plotH + m.b;
    var plotW = width - m.l - m.r;
    var n = items.length;
    var band = plotW / n;
    var bw = Math.max(4, Math.min(40 * k, band * 0.58, band - 2));
    var y = function (v) { return m.t + plotH - (v / scale.max) * plotH; };

    var root = svg('svg', { width: width, height: H, viewBox: '0 0 ' + width + ' ' + H, role: 'img', tabindex: '0' });
    var last = n - 1;
    var summary = title + '. ' + n + ' bars.';
    if (peakOnly) { var pk = values.indexOf(top); if (pk >= 0 && top > 0) summary += ' Most often, ' + items[pk].label + ': ' + nf.format(top) + ' ' + unit + '.'; }
    else if (n && values[last] !== null) summary += ' Latest, ' + items[last].label + ': ' + nf.format(values[last]) + ' ' + unit + '.';
    summary += ' Use the left and right arrow keys to read each value, or open the table below.';
    root.setAttribute('aria-label', summary);

    // gridlines and y ticks (solid hairlines, recessive)
    ticks.forEach(function (tv) {
      root.appendChild(svg('line', { 'class': 'c-grid', x1: m.l, x2: width - m.r, y1: y(tv) + 0.5, y2: y(tv) + 0.5 }));
      var tx = svg('text', { x: m.l - 8 * k, y: y(tv) + 4 * k, 'text-anchor': 'end' });
      tx.textContent = tick(tv);
      root.appendChild(tx);
    });

    // x labels: skip some when they would collide
    var longest = items.reduce(function (mx, it) { return Math.max(mx, shortLabel(it.label).length); }, 0);
    var every = Math.max(1, Math.ceil((longest * 7.4 + 10) * k / band));
    items.forEach(function (it, i) {
      if ((last - i) % every !== 0) return; // always keep the latest
      var tx = svg('text', { x: m.l + band * i + band / 2, y: m.t + plotH + 20 * k, 'text-anchor': 'middle' });
      tx.textContent = shortLabel(it.label);
      root.appendChild(tx);
    });

    // bars (in one group, so a page can style or filter them together)
    var bars = [];
    var barGroup = svg('g', { 'class': 'c-bars' });
    root.appendChild(barGroup);
    var peak = values.indexOf(top);
    items.forEach(function (it, i) {
      var cx = m.l + band * i + band / 2;
      var v = values[i];
      var bar = null;
      if (v === null) {
        if (band < 22 * k) {
          // too narrow for "<5": a small ring, explained by the note under the chart and in the table
          root.appendChild(svg('circle', { 'class': 'c-small-dot', cx: cx, cy: m.t + plotH - 6 * k, r: 3 * k }));
        } else {
          var s = svg('text', { 'class': 'c-small', x: cx, y: m.t + plotH - 6 * k, 'text-anchor': 'middle' });
          s.textContent = '<5';
          root.appendChild(s);
        }
      } else if (v > 0) {
        var h = Math.max(1, m.t + plotH - y(v));
        bar = svg('path', { 'class': 'c-bar', d: topRounded(cx - bw / 2, m.t + plotH - h, bw, h, 4 * k) });
        barGroup.appendChild(bar);
      }
      bars.push({ cx: cx, top: v === null || v === 0 ? m.t + plotH : y(v), node: bar });
    });

    // direct labels: the latest bar, and the tallest if it is somewhere else and has room
    function label(i) {
      if (i < 0 || values[i] === null) return;
      var tx = svg('text', { 'class': 'c-val', x: bars[i].cx, y: bars[i].top - 7 * k, 'text-anchor': 'middle' });
      tx.textContent = nf.format(values[i]);
      root.appendChild(tx);
    }
    if (peakOnly) { label(peak); }
    else label(last);
    var room = (nf.format(top).length * 8 + 8) * k;
    if (!peakOnly && peak !== last && values[peak] !== values[last] && (last - peak) * band > room) label(peak);

    // hit areas: the whole slot, top to bottom, so nobody has to land on a thin bar
    items.forEach(function (it, i) {
      var hit = svg('rect', { 'class': 'c-hit', x: m.l + band * i, y: m.t - 20 * k, width: band, height: plotH + 20 * k });
      hit.addEventListener('pointerenter', function () { show(i); });
      hit.addEventListener('pointerdown', function () { show(i); });
      root.appendChild(hit);
    });

    var tip = el('div', 'chart__tip');
    tip.hidden = true;
    tip.setAttribute('role', 'status');
    tip.setAttribute('aria-live', 'polite');
    var tipValue = el('strong');
    var tipLabel = el('span');
    tip.appendChild(tipValue); tip.appendChild(tipLabel);

    var active = -1;
    function show(i) {
      if (active >= 0 && bars[active].node) bars[active].node.classList.remove('is-active');
      active = i;
      if (bars[i].node) bars[i].node.classList.add('is-active');
      tipValue.textContent = values[i] === null ? SMALL_TEXT : nf.format(values[i]) + (unit ? ' ' + unit : '');
      tipLabel.textContent = items[i].label;
      tip.hidden = false;
      var tw = tip.offsetWidth, th = tip.offsetHeight;
      var left = Math.min(Math.max(0, bars[i].cx - tw / 2), width - tw);
      var topPx = Math.max(0, bars[i].top - th - 26 * k);
      tip.style.left = left + 'px';
      tip.style.top = topPx + 'px';
    }
    function hide() {
      if (active >= 0 && bars[active].node) bars[active].node.classList.remove('is-active');
      active = -1;
      tip.hidden = true;
    }
    host.addEventListener('pointerleave', hide);
    root.addEventListener('focus', function () { if (active < 0 && n) show(last); });
    root.addEventListener('blur', hide);
    root.addEventListener('keydown', function (e) {
      if (!n) return;
      var i = active < 0 ? last : active;
      if (e.key === 'ArrowRight') i = Math.min(last, i + 1);
      else if (e.key === 'ArrowLeft') i = Math.max(0, i - 1);
      else if (e.key === 'Home') i = 0;
      else if (e.key === 'End') i = last;
      else if (e.key === 'Escape') { hide(); return; }
      else return;
      e.preventDefault();
      show(i);
    });

    host.appendChild(root);
    host.appendChild(tip);
  }

  // "Dec 2025" -> "Dec" on the axis; the year stays in the tooltip and the table
  function shortLabel(label) {
    if (label === 'Under 1') return '<1';
    if (/^Aged \d+$/.test(label)) return label.slice(5);
    var mth = /^([A-Z][a-z]{2}) \d{4}$/.exec(label);
    return mth ? mth[1] : label.replace(/ so far$/, '');
  }

  function tableView(items, opts) {
    var details = el('details', 'table-view');
    details.appendChild(el('summary', null, 'Show these numbers as a table'));
    var table = el('table');
    var cap = el('caption', 'vh', opts.title || 'Figures');
    table.appendChild(cap);
    var body = el('tbody');
    items.forEach(function (it) {
      var tr = el('tr');
      var th = el('th', null, it.label);
      th.setAttribute('scope', 'row');
      tr.appendChild(th);
      tr.appendChild(el('td', null, hidden(it.value, opts.isCount) ? SMALL_TEXT : nf.format(it.value)));
      body.appendChild(tr);
    });
    table.appendChild(body);
    details.appendChild(table);
    details.addEventListener('toggle', postHeight);
    return details;
  }

  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function longMonth(label) {
    var m = /^([A-Z][a-z]{2}) (\d{4})$/.exec(label || '');
    if (!m) return label;
    for (var i = 0; i < 12; i++) if (MONTHS_LONG[i].slice(0, 3) === m[1]) return MONTHS_LONG[i];
    return label;
  }

  // "From 15 in January to 77 in December": shown when the latest month is at least half as big again as the first
  function growthLine(items) {
    var shown = items.filter(function (it) { return isNumber(it.value) && it.value >= SMALL; });
    if (shown.length < 3) return '';
    var a = shown[0], b = shown[shown.length - 1];
    if (b !== items[items.length - 1]) return ''; // only when the latest month is shown
    if (b.value < a.value * 1.5) return '';
    var times = b.value / a.value;
    var how = times >= 2 ? (times >= 3 ? Math.floor(times) + ' times as many' : 'more than double') : 'up by ' + Math.round((times - 1) * 100) + '%';
    return 'From ' + nf.format(a.value) + ' in ' + longMonth(a.label) + ' to ' + nf.format(b.value) + ' in ' + longMonth(b.label) + ': ' + how + '.';
  }

  // monthly counts turned into a running total, starting from the all-time figure less the months shown
  function runningTotal(items, total) {
    if (!isNumber(total)) return null;
    var sum = 0, ok = true;
    items.forEach(function (it) { if (isNumber(it.value)) sum += it.value; else ok = false; });
    if (!ok) return null; // a hidden month would make the running total wrong
    var run = total - sum;
    return items.map(function (it) { run += it.value; return { label: it.label, value: run }; });
  }

  function setUpColumns(feed) {
    all('[data-columns]').forEach(function (host) {
      var items = pick(feed, host.getAttribute('data-columns'));
      if (!Array.isArray(items) || !items.length) { host.textContent = ''; return; }
      // data-scale="60" shows minutes as hours
      var scale = +host.getAttribute('data-scale') || 1;
      var scaled = function (list) { return scale === 1 ? list : list.map(function (it) { return { label: it.label, value: isNumber(it.value) ? Math.round(it.value / scale) : it.value }; }); };
      var raw = items;
      items = scaled(raw);
      var heading = host.parentNode.querySelector('h3');
      var opts = {
        unit: host.getAttribute('data-unit') || '',
        isCount: host.getAttribute('data-count') === 'true',
        peakOnly: host.hasAttribute('data-peak'),
        title: heading ? heading.textContent : ''
      };
      var views = [{ name: host.getAttribute('data-view-name') || 'Each month', items: items, opts: opts }];
      var totalPath = host.getAttribute('data-running');
      if (totalPath) {
        var run = runningTotal(raw, pick(feed, totalPath));
        if (run) run = scaled(run);
        if (run) {
          var before = run[0].value - items[0].value;
          var yr = (/\d{4}$/.exec(raw[0].label || '') || [''])[0];
          views.push({ name: 'Running total', items: run, opts: { unit: opts.unit + ' in total', isCount: opts.isCount, title: opts.title + ' (running total)' },
            note: 'The total at the end of each month' + (before > 0 ? ', counting the ' + nf.format(before) + ' from before ' + (yr ? 'January ' + yr : 'the first month') : '') + '.' });
        }
      }
      var canvas = el('div', 'chart__canvas');
      host.textContent = '';
      var current = 0;
      if (views.length > 1) {
        var bar = el('div', 'chart__switch');
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', 'Show');
        views.forEach(function (v, i) {
          var b = el('button', 'chart__btn', v.name);
          b.type = 'button';
          b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
          b.addEventListener('click', function () {
            current = i; lastWidth = 0;
            all('.chart__btn', bar).forEach(function (x, j) { x.setAttribute('aria-pressed', j === i ? 'true' : 'false'); });
            render(); swapTable();
          });
          bar.appendChild(b);
        });
        host.appendChild(bar);
      }
      host.appendChild(canvas);
      canvas.style.position = 'relative';
      var growthAt = (host.hasAttribute('data-growth') || views.length > 1) ? el('p', 'chart__growth') : null;
      var table = null;
      function swapTable() {
        if (table) table.parentNode.removeChild(table);
        table = tableView(views[current].items, views[current].opts);
        host.parentNode.insertBefore(table, host.nextSibling);
        if (growthAt) {
          var g = views[current].note || (current === 0 && host.hasAttribute('data-growth') ? growthLine(views[0].items) : '');
          growthAt.textContent = g;
          growthAt.hidden = !g;
          host.parentNode.insertBefore(growthAt, host);
        }
      }
      swapTable();

      var lastWidth = 0, queued = false;
      function render() {
        queued = false;
        var w = Math.floor(canvas.clientWidth);
        if (!w || w === lastWidth) return;
        lastWidth = w;
        drawColumns(canvas, views[current].items, views[current].opts);
        postHeight();
      }
      render();
      if ('ResizeObserver' in window) {
        new ResizeObserver(function () { if (!queued) { queued = true; requestAnimationFrame(render); } }).observe(canvas);
      } else {
        window.addEventListener('resize', render);
      }
    });
  }

  function setUpRows(feed) {
    all('[data-rows]').forEach(function (host) {
      var items = pick(feed, host.getAttribute('data-rows'));
      if (!Array.isArray(items) || !items.length) { host.textContent = ''; return; }
      var heading = host.parentNode.querySelector('h3');
      if (heading) host.setAttribute('data-label', heading.textContent);
      drawRows(host, items, host.getAttribute('data-unit') || '');
    });
  }

  // ---------- register / refer buttons ----------
  function safeLink(url) { return typeof url === 'string' && /^https:\/\//i.test(url) ? url : ''; }

  function setUpButtons(feed) {
    var section = document.getElementById('act');
    var box = document.getElementById('act-buttons');
    if (!section || !box) return;
    var links = feed.links || {};
    var wanted = [['register', 'Register a child'], ['refer', 'Refer a family']];
    var made = 0;
    wanted.forEach(function (w) {
      var url = safeLink(links[w[0]]);
      if (url) {
        var a = el('a', 'act__btn', w[1]);
        a.href = url;
        a.target = '_top'; // leave the frame and open in the main site
        box.appendChild(a);
        made += 1;
      } else if (feed.draft) {
        box.appendChild(el('span', 'act__btn act__btn--todo', w[1]));
      }
    });
    if (made || feed.draft) section.hidden = false;
    if (!made && feed.draft) box.appendChild(el('p', 'act__note', 'Draft: these buttons need their links adding.'));
  }

  // ---------- let the host page (WordPress) size the frame ----------
  function postHeight() {
    if (window.parent === window) return;
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
    window.parent.postMessage({ type: 'bmf-impact-height', height: h }, '*'); // carries a height only
  }

  // minutes shown as hours and minutes, e.g. 7253 -> "120h 53m" and "120 hours 53 minutes"
  function hm(m, long) {
    if (!isNumber(m)) return null;
    m = Math.floor(m);
    var h = Math.floor(m / 60), r = m % 60;
    return long ? nf.format(h) + (h === 1 ? ' hour ' : ' hours ') + r + (r === 1 ? ' minute' : ' minutes') : nf.format(h) + 'h ' + r + 'm';
  }

  // ---------- the years: all time and finished years on one side, this year on its own ----------
  var YEAR_LINES = [
    ['children_supported', 'children and young people supported'],
    ['children_registered', 'children and young people registered'],
    ['education_children', 'children supported with their learning'],
    ['gifts_sent', 'gifts and items sent'],
    ['mmf_boxes', 'Make More FAB boxes given out'],
    ['pvs_minutes', 'of Primary Virtual School teaching', true]
  ];

  function figureList(block, lines) {
    var dl = el('dl', 'yr__list');
    lines.forEach(function (ln) {
      if (!(ln[0] in block)) return; // not held: leave the line out rather than show a gap
      var v = block[ln[0]];
      var text = ln[2] ? hm(v, false) : (hidden(v, true) ? '<5' : nf.format(v));
      if (text === null) return;
      var row = el('div');
      row.appendChild(el('dt', null, text));
      row.appendChild(el('dd', null, ln[1]));
      dl.appendChild(row);
    });
    return dl;
  }

  function yearCard(title, sub, block, cls) {
    var card = el('article', 'plaque yr ' + cls);
    card.appendChild(el('h3', 'yr__title', title));
    if (sub) card.appendChild(el('p', 'yr__sub', sub));
    card.appendChild(figureList(block, YEAR_LINES));
    return card;
  }

  function setUpYears(feed) {
    var host = document.querySelector('[data-years]');
    if (!host || !feed.all_time) return;
    var years = Array.isArray(feed.years) ? feed.years.filter(function (y) { return y && isNumber(y.year); }) : [];
    var thisYear = +(feed.as_of || '').slice(0, 4);
    var past = el('div', 'years__past'), now = el('div', 'years__now');
    years.sort(function (a, b) { return b.year - a.year; }).forEach(function (y) {
      if (y.year === thisYear) now.appendChild(yearCard(y.year + ' so far', 'January 1 to ' + longDate(feed.as_of), y, 'yr--now'));
      else past.appendChild(yearCard(y.year + ' in review', 'January 1 to December 31, ' + y.year, y, 'yr--done'));
    });
    past.appendChild(yearCard('Since our records began', 'Every year added together', feed.all_time, 'yr--all'));
    host.textContent = '';
    host.appendChild(past);
    if (now.childNodes.length) host.appendChild(now);
    else host.classList.add('years--one');
    if (past.childNodes.length > 1) host.classList.add('years--wide'); // room for a finished year beside all time
  }

  // ---------- partners: their own logo when we hold the file, otherwise their name ----------
  function partnerMark(name, logo) {
    var box = el('span', 'mark');
    box.appendChild(el('span', 'mark__name', name));
    if (typeof logo === 'string' && /^assets\/partner-[a-z0-9-]+\.(png|svg|webp)$/.test(logo)) {
      var img = new Image();
      img.onload = function () {
        img.className = 'mark__logo';
        if (img.naturalWidth >= img.naturalHeight * 1.6) {
          // a wide logo already spells the name out, so it stands in for the text
          img.alt = name; box.textContent = ''; box.appendChild(img); box.classList.add('mark--logo');
          if (img.naturalWidth < img.naturalHeight * 2.8) box.classList.add('mark--tall'); // two-line logos need more height
        } else {
          // a square badge sits beside the name
          img.alt = ''; box.insertBefore(img, box.firstChild); box.classList.add('mark--badge');
        }
        postHeight();
      };
      img.src = BASE + logo;
    }
    return box;
  }

  function setUpMarks() {
    all('[data-mark]').forEach(function (n) {
      n.textContent = '';
      n.appendChild(partnerMark(n.getAttribute('data-mark'), n.getAttribute('data-logo')));
    });
  }

  // secondary learning: one card for each partner, from counts kept by hand
  function setUpProviders(feed) {
    var host = document.querySelector('[data-providers]');
    var sec = feed.secondary;
    if (!host || !sec || !Array.isArray(sec.providers)) return;
    host.textContent = '';
    sec.providers.forEach(function (p) {
      var card = el('article', 'plaque provider');
      var head = el('h3', 'provider__name');
      head.appendChild(partnerMark(p.name, p.logo));
      card.appendChild(head);
      if (p.what) card.appendChild(el('p', 'provider__what', p.what));
      card.appendChild(figureList(p, [['young_people', 'young people supported'], ['lessons_delivered', 'lessons delivered']]));
      host.appendChild(card);
    });
    all('[data-secondary-period]').forEach(function (n) { if (sec.period_label) n.textContent = sec.period_label; });
  }

  // partners who refer families to us: chosen by hand, with a number only when it is 5 or more
  // Approved quotes from families and partners, by section. Nothing is shown until the figures file has some.
  function setUpQuotes(feed) {
    all('[data-quotes]').forEach(function (host) {
      var list = pick(feed, 'quotes.' + host.getAttribute('data-quotes'));
      list = Array.isArray(list) ? list.filter(function (q) { return q && typeof q.quote === 'string' && q.quote; }) : [];
      host.textContent = '';
      host.hidden = !list.length;
      list.forEach(function (q) {
        var fig = el('figure', 'quote');
        fig.appendChild(el('blockquote', 'quote__words', q.quote));
        if (typeof q.by === 'string' && q.by) fig.appendChild(el('figcaption', 'quote__by', q.by));
        host.appendChild(fig);
      });
    });
  }

  function setUpPartners(feed) {
    var host = document.querySelector('[data-partners]');
    var list = pick(feed, 'referrals.partners');
    if (!host || !Array.isArray(list)) return;
    host.textContent = '';
    // two kinds of partner: charities who refer families to us, and those we run a project with
    [['refers', 'Charities who refer families to us'], ['with', 'Working in partnership']].forEach(function (grp) {
      var items = list.filter(function (p) { return (p.kind === 'with' ? 'with' : 'refers') === grp[0]; });
      if (!items.length) return;
      host.appendChild(el('h3', 'partners__title', grp[1]));
      var grid = el('div', 'partners__grid');
      items.forEach(function (p) {
        var url = safeLink(p.url);
        var card = el(url ? 'a' : 'div', 'plaque partner');
        if (url) { card.href = url; card.target = '_top'; card.rel = 'noopener'; }
        card.appendChild(partnerMark(p.name, p.logo));
        if (typeof p.note === 'string' && p.note) card.appendChild(el('span', 'partner__note', p.note));
        if (isNumber(p.value) && p.value >= SMALL) {
          // the count is shown as large as the other figures on the page
          var count = el('span', 'partner__n');
          count.appendChild(el('strong', 'partner__big', nf.format(p.value)));
          count.appendChild(el('span', 'partner__unit', 'children and young people referred'));
          card.appendChild(count);
          card.className += ' partner--count';
        }
        grid.appendChild(card);
      });
      host.appendChild(grid);
    });
  }

  // ---------- the map: a rainbow on every UK region where we have supported a child ----------
  function setUpMap(feed) {
    var host = document.querySelector('[data-map]');
    var items = feed.regions;
    if (!host || !Array.isArray(items) || !items.length) return;
    fetch(BASE + 'assets/uk-regions.json')
      .then(function (r) { if (!r.ok) throw new Error('map ' + r.status); return r.json(); })
      .then(function (geo) {
        var by = {};
        items.forEach(function (it) { by[it.label] = it.value; });
        var root = svg('svg', { viewBox: geo.viewBox, role: 'img', 'class': 'ukmap__svg' });
        root.setAttribute('aria-label', 'Map of the UK. A rainbow marks each region where we have supported children and young people. The numbers are in the list.');
        var land = svg('g', {}), marks = svg('g', {});
        geo.regions.forEach(function (rg) {
          var v = by[rg.name];
          var on = v === null || (isNumber(v) && v > 0); // null means fewer than 5: marked, but no number
          land.appendChild(svg('path', { d: rg.d, 'class': 'ukmap__region' + (on ? ' is-on' : '') }));
          if (!on) return;
          var g = svg('g', { transform: 'translate(' + rg.x + ',' + rg.y + ')' });
          // the real #bemorefab rainbow, cut from our own logo (never redrawn)
          g.appendChild(svg('image', { href: BASE + 'assets/rainbow.png', x: -17, y: -15, width: 34, height: 18.4, 'class': 'ukmap__rainbow' }));
          if (isNumber(v) && v >= SMALL) {
            var t = svg('text', { 'class': 'ukmap__n', x: 0, y: 22, 'text-anchor': 'middle' });
            t.textContent = nf.format(v);
            g.appendChild(t);
          }
          marks.appendChild(g);
        });
        root.appendChild(land); root.appendChild(marks);
        host.textContent = '';
        host.appendChild(root);
        host.parentNode.classList.add('has-map');
        if (geo.credit) all('[data-map-credit]').forEach(function (n) { n.textContent = geo.credit; n.hidden = false; });
        postHeight();
      })
      .catch(function () { host.hidden = true; });
  }

  // ---------- our community: followers and standout posts, kept by hand from Buffer in data/social.json ----------
  var PLATFORMS = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', tiktok: 'TikTok' };
  function socialIcon(platform, cls) {
    var img = el('img', cls || 'soc__icon');
    img.src = BASE + 'assets/social/' + platform + '.svg';
    img.alt = '';
    img.width = 40; img.height = 40;
    return img;
  }
  // big counts shown in full up to 99,999, then as "260k"
  function socialNumber(v) { return v >= 100000 ? Math.round(v / 1000) + 'k' : nf.format(v); }
  function pct(now, start) { return start > 0 ? Math.round((now - start) / start * 100) : null; }
  function dayMonth(iso) {
    var d = new Date(iso + 'T12:00:00Z');
    return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  }
  function growthText(now, start, since) {
    if (!isNumber(start) || now <= start) return '';
    var p = pct(now, start);
    return 'Up ' + nf.format(now - start) + (p !== null ? ' (' + p + '%)' : '') + ' since ' + since;
  }

  function setUpSocial() {
    var sec = document.querySelector('[data-social]');
    var body = sec && sec.querySelector('[data-social-body]');
    if (!body) return;
    fetch(BASE + 'data/social.json?d=' + new Date().toISOString().slice(0, 10), { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('social ' + r.status); return r.json(); })
      .then(function (s) {
        var chans = Array.isArray(s.channels) ? s.channels.filter(function (c) { return c && PLATFORMS[c.platform] && isNumber(c.followers); }) : [];
        if (!chans.length) return;
        var since = s.period && s.period.start ? dayMonth(s.period.start) : '';
        body.textContent = '';

        // followers: the total, then one card per platform linking to our page there
        var top = el('div', 'soc__top');
        var total = chans.reduce(function (m, c) { return m + c.followers; }, 0);
        var totalStart = chans.every(function (c) { return isNumber(c.followers_start); }) ? chans.reduce(function (m, c) { return m + c.followers_start; }, 0) : null;
        var tot = el('div', 'plaque soc__total');
        tot.appendChild(el('p', 'soc__big', nf.format(total)));
        tot.appendChild(el('p', 'soc__unit', 'people follow us on ' + chans.map(function (c) { return PLATFORMS[c.platform]; }).join(', ').replace(/, ([^,]*)$/, ' and $1')));
        var tg = growthText(total, totalStart, since);
        if (tg) tot.appendChild(el('p', 'soc__growth', tg));
        top.appendChild(tot);
        chans.forEach(function (c) {
          var url = safeLink(c.url);
          var card = el(url ? 'a' : 'div', 'plaque soc__chan soc__chan--' + c.platform);
          if (url) {
            card.href = url; card.target = '_blank'; card.rel = 'noopener';
            card.setAttribute('aria-label', 'BeMoreFab on ' + PLATFORMS[c.platform] + ': ' + nf.format(c.followers) + ' followers. Opens our ' + PLATFORMS[c.platform] + ' page.');
          }
          var head = el('span', 'soc__head');
          head.appendChild(socialIcon(c.platform));
          var names = el('span', 'soc__names');
          names.appendChild(el('span', 'soc__name', PLATFORMS[c.platform]));
          if (c.handle) names.appendChild(el('span', 'soc__handle', c.handle));
          head.appendChild(names);
          card.appendChild(head);
          card.appendChild(el('span', 'soc__n', nf.format(c.followers)));
          card.appendChild(el('span', 'soc__label', 'followers'));
          var g = growthText(c.followers, c.followers_start, since);
          if (g) card.appendChild(el('span', 'soc__growth', g));
          if (isNumber(c.followers_start) && c.followers > c.followers_start) {
            // then and now, as two bars on one scale
            var bars = el('span', 'soc__bars');
            bars.setAttribute('aria-hidden', 'true');
            var then = el('span', 'soc__bar soc__bar--then'); then.style.width = Math.round(c.followers_start / c.followers * 100) + '%';
            var now = el('span', 'soc__bar soc__bar--now'); now.style.width = '100%';
            bars.appendChild(then); bars.appendChild(now);
            card.appendChild(bars);
          }
          if (url) card.appendChild(el('span', 'soc__go', 'Visit our page'));
          top.appendChild(card);
        });
        body.appendChild(top);
        if (typeof s.milestone === 'string' && s.milestone) body.appendChild(el('p', 'soc__milestone', s.milestone));

        // the past 30 days, all platforms together
        var t = s.totals || {};
        var rows = [['reach', 'times our posts reached someone'], ['posts', 'posts shared'], ['reactions', 'likes and reactions'], ['shares', 'times people shared our posts']]
          .filter(function (r) { return isNumber(t[r[0]]); });
        if (rows.length) {
          var block = el('div', 'soc__block');
          block.appendChild(el('h3', 'side__title', 'In ' + ((s.period && s.period.short) || 'the past 30 days')));
          var dl = el('dl', 'notes soc__totals');
          rows.forEach(function (r) {
            var d = el('div', 'plaque note');
            d.appendChild(el('dt', '', socialNumber(t[r[0]])));
            d.appendChild(el('dd', '', r[1]));
            dl.appendChild(d);
          });
          block.appendChild(dl);
          body.appendChild(block);
        }

        // standout posts
        var posts = Array.isArray(s.highlights) ? s.highlights.filter(function (h) { return h && h.title && isNumber(h.big); }) : [];
        if (posts.length) {
          var pb = el('div', 'soc__block');
          pb.appendChild(el('h3', 'side__title', 'Standout posts'));
          var grid = el('div', 'soc__posts');
          posts.forEach(function (h) {
            var card = el('article', 'poster soc__post');
            if (h.label) card.appendChild(el('p', 'soc__tag', h.label));
            card.appendChild(el('h4', 'soc__title', h.title));
            var meta = el('p', 'soc__meta');
            if (h.date) meta.appendChild(el('span', 'soc__date', dayMonth(h.date)));
            var on = (Array.isArray(h.platforms) ? h.platforms : []).filter(function (p) { return PLATFORMS[p]; });
            if (on.length) {
              var icons = el('span', 'soc__on');
              icons.appendChild(el('span', 'vh', 'Posted on ' + on.map(function (p) { return PLATFORMS[p]; }).join(', ')));
              on.forEach(function (p) { icons.appendChild(socialIcon(p, 'soc__mini')); });
              meta.appendChild(icons);
            }
            card.appendChild(meta);
            var big = el('p', 'soc__stat');
            big.appendChild(el('strong', '', socialNumber(h.big)));
            big.appendChild(el('span', '', ' ' + (h.big_unit || '')));
            card.appendChild(big);
            var extra = (Array.isArray(h.stats) ? h.stats : []).filter(function (x) { return x && isNumber(x.value); });
            if (extra.length) card.appendChild(el('p', 'soc__more', extra.map(function (x) { return socialNumber(x.value) + ' ' + x.unit; }).join(' · ')));
            if (h.text) card.appendChild(el('p', 'soc__text', h.text));
            var link = h.link && safeLink(h.link.url);
            if (link) {
              var a = el('a', 'soc__link', h.link.text || 'See the post');
              a.href = link; a.target = '_blank'; a.rel = 'noopener';
              card.appendChild(a);
            }
            grid.appendChild(card);
          });
          pb.appendChild(grid);
          body.appendChild(pb);
        }

        // follow us: every page we have, TikTok included
        var follow = el('div', 'soc__follow');
        follow.appendChild(el('p', 'soc__follow-words', 'Follow us'));
        chans.concat(Array.isArray(s.also) ? s.also : []).forEach(function (c) {
          var url = c && PLATFORMS[c.platform] && safeLink(c.url);
          if (!url) return;
          var a = el('a', 'soc__btn');
          a.href = url; a.target = '_blank'; a.rel = 'noopener';
          a.appendChild(socialIcon(c.platform, 'soc__mini'));
          a.appendChild(el('span', '', PLATFORMS[c.platform]));
          follow.appendChild(a);
        });
        body.appendChild(follow);

        var period = s.period && s.period.label ? ' They cover ' + s.period.label + '.' : '';
        body.appendChild(el('p', 'poster__note soc__note', 'Figures from Buffer, the tool we use to share our posts.' + period + ' Reach is added up post by post, so one person can be counted more than once.'));
        sec.hidden = false;
        postHeight();
      })
      .catch(function () { /* the section simply stays hidden */ });
  }

  function start(feed) {
    var mins = pick(feed, 'headline.pvs_minutes_school_year');
    var share = pick(feed, 'pvs.wellbeing_min_share');
    // a third of Primary Virtual School time is always wellbeing; rounded down so the claim holds
    var well = isNumber(mins) && isNumber(share) ? Math.floor(mins * share) : null;
    feed.computed = {
      pvs_time: hm(mins, false), pvs_time_long: hm(mins, true),
      pvs_wellbeing_time: hm(well, false), pvs_wellbeing_time_long: hm(well, true),
      pvs_time_since_start: hm(pick(feed, 'pvs.minutes_since_records_began'), false)
    };
    var fund = feed.fundraising;
    if (fund && isNumber(fund.raised_all_time)) {
      feed.computed.fund_all = gbp.format(fund.raised_all_time);
      feed.computed.fund_year = isNumber(fund.raised_year) ? gbp.format(fund.raised_year) : null;
      feed.computed.fund_year_label = String(fund.year || '');
    }
    // Primary Virtual School wording: "child" when each child's own time is counted, "lesson" when a lesson counts once
    var basis = pick(feed, 'pvs.basis') === 'child' ? 'child' : 'lesson';
    all('[data-basis]').forEach(function (n) { if (n.getAttribute('data-basis') !== basis) n.parentNode.removeChild(n); });
    if (typeof feed.school_year_start === 'string' && feed.school_year_start) {
      all('[data-sy-start]').forEach(function (n) { n.textContent = feed.school_year_start; });
    }
    // "since February 2026": the month the Pencil Spaces records begin
    var began = pick(feed, 'pvs.records_began');
    if (typeof began === 'string' && /^\d{4}-\d{2}$/.test(began)) {
      var mNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      all('[data-began]').forEach(function (n) { n.textContent = mNames[+began.slice(5, 7) - 1] + ' ' + began.slice(0, 4); });
    }
    feed.draft = !!(feed.draft || feed.sample);
    if (feed.draft) {
      var note = document.getElementById('sample-note');
      var words = feed.draft_note || feed.sample_note;
      if (note && typeof words === 'string' && words) note.textContent = words;
      document.getElementById('sample-banner').hidden = false;
    }
    // a section that names the figures it needs is left out until the file has them
    all('[data-needs]').forEach(function (node) {
      var v = pick(feed, node.getAttribute('data-needs'));
      if (v === undefined || v === null || (Array.isArray(v) && !v.length)) node.hidden = true;
    });
    fillFigures(feed);
    // wording for exactly one: "1 hospital visited", not "1 hospitals visited"
    all('[data-one]').forEach(function (node) {
      if (pick(feed, node.getAttribute('data-count') || '') === 1) node.textContent = node.getAttribute('data-one');
    });
    setUpRows(feed);
    setUpColumns(feed);
    setUpYears(feed);
    setUpMarks();
    setUpProviders(feed);
    setUpPartners(feed);
    setUpQuotes(feed);
    setUpMap(feed);
    setUpButtons(feed);
    postHeight();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(postHeight);
    window.addEventListener('resize', postHeight);
    window.addEventListener('load', postHeight);
  }

  setUpSocial();

  // The date in the address means each day's visitors fetch that day's file, not an old copy.
  fetch(FEED_URL + '?d=' + new Date().toISOString().slice(0, 10), { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error('feed ' + r.status); return r.json(); })
    .then(start)
    .catch(function () {
      document.getElementById('load-error').hidden = false;
      postHeight();
    });
})();
