/**
 * Motifs — small canvas illustrations for the places that have no
 * screenshot to show (a product still under legal review, internal tools,
 * side projects). Loaded with `defer` by the pages that carry a
 * `[data-motif]` element.
 *
 * Every motif is abstract on purpose: shapes and motion stand in for the
 * idea (sentiment gathering round a keyword, a knowledge pipeline, a chat
 * room), never for a product screen.
 *
 * Rules the engine keeps:
 *   - a motif only animates while it is on screen (IntersectionObserver)
 *     and while the tab is visible; its clock pauses when it leaves
 *   - only one motif moves at a time: when several are on screen, the one
 *     showing the most of itself plays and the others hold still
 *   - prefers-reduced-motion draws one representative frame and stops
 *   - colours come from the design-system custom properties and are re-read
 *     when the theme toggles, so light and dark both follow the tokens
 *   - coarse-pointer devices (phones, tablets) run at ~30 fps
 *   - the box is sized by CSS (aspect-ratio), so nothing shifts on load
 */
(function () {
  'use strict';

  var els = Array.prototype.slice.call(document.querySelectorAll('[data-motif]'));
  if (!els.length || !window.HTMLCanvasElement) return;

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var coarse = window.matchMedia('(pointer: coarse)');
  var FONT = '"Pretendard Variable", Pretendard, "Archivo", system-ui, sans-serif';

  /* ── Helpers ─────────────────────────────────────────────────────────── */

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function prog(t, start, dur) { return clamp((t - start) / dur, 0, 1); }
  function easeOut(k) { return 1 - Math.pow(1 - k, 3); }
  function easeInOut(k) { return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; }

  // Deterministic noise so a reduced-motion frame is the same every load.
  function hash(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  function rgba(hex, a) {
    var h = hex.replace('#', '').trim();
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function readPalette() {
    var cs = getComputedStyle(document.documentElement);
    var v = function (name) { return cs.getPropertyValue(name).trim() || '#888888'; };
    return {
      bg: v('--color-bg'),
      text: v('--color-text'),
      accent: v('--color-accent'),
      accent2: v('--color-accent-2'),
      onAccent: v('--color-on-accent'),
      gold: v('--motif-gold'),
      a100: v('--color-accent-100'),
      a200: v('--color-accent-200'),
      a300: v('--color-accent-300'),
      n100: v('--color-neutral-100'),
      n200: v('--color-neutral-200'),
      n300: v('--color-neutral-300'),
      n400: v('--color-neutral-400'),
      n500: v('--color-neutral-500'),
      n600: v('--color-neutral-600'),
      n700: v('--color-neutral-700'),
      n800: v('--color-neutral-800')
    };
  }

  function font(c, px, weight) {
    c.font = (weight || 600) + ' ' + px.toFixed(1) + 'px ' + FONT;
  }

  // A square speech bubble with a small tail at the bottom-left or -right.
  function bubble(c, x, y, w, h, tailRight) {
    var tw = Math.min(8, w * 0.18), th = Math.min(6, h * 0.4);
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + w, y);
    c.lineTo(x + w, y + h);
    if (tailRight) {
      c.lineTo(x + w - 2, y + h);
      c.lineTo(x + w - 2, y + h + th);
      c.lineTo(x + w - 2 - tw, y + h);
    } else {
      c.lineTo(x + 2 + tw, y + h);
      c.lineTo(x + 2, y + h + th);
      c.lineTo(x + 2, y + h);
    }
    c.lineTo(x, y + h);
    c.closePath();
  }

  function check(c, x, y, s) {
    c.beginPath();
    c.moveTo(x - s * 0.5, y);
    c.lineTo(x - s * 0.12, y + s * 0.38);
    c.lineTo(x + s * 0.55, y - s * 0.4);
    c.stroke();
  }

  function star(c, x, y, r) {
    c.beginPath();
    for (var i = 0; i < 10; i++) {
      var rr = i % 2 ? r * 0.45 : r;
      var a = -Math.PI / 2 + i * Math.PI / 5;
      c[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath();
  }

  // The house pineapple, from the favicon's 32×32 paths.
  var PINE_LEAVES = typeof Path2D === 'function' ? new Path2D(
    'M16 1.5 C14 4.5 13.6 8 16 11.5 C18.4 8 18 4.5 16 1.5 Z' +
    'M9 4 C9.5 7.5 11.5 10 15 11.8 C14.6 8 12.6 5.2 9 4 Z' +
    'M23 4 C22.5 7.5 20.5 10 17 11.8 C17.4 8 19.4 5.2 23 4 Z') : null;

  function pineapple(c, cx, cy, size, p) {
    var k = size / 32;
    c.save();
    c.translate(cx - 16 * k, cy - 16 * k);
    c.scale(k, k);
    if (PINE_LEAVES) { c.fillStyle = p.accent; c.fill(PINE_LEAVES); }
    c.fillStyle = p.gold;
    c.beginPath();
    c.ellipse(16, 20.8, 8.2, 9, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  /* ── Scene: keyword sentiment (keyword trend SaaS) ──────────────────────
     Content fragments and comment bubbles drift in toward one keyword,
     are sorted into positive (green circle, +) or negative (ink square, −)
     and drop into a ratio strip that fills from both ends. The ring round
     the keyword tracks the running split. Nothing here resembles the
     product's interface. */

  function sceneSentiment(c, w, h, t, p) {
    var s = Math.min(w, h);
    var N = 14, SP = 0.75, TRAV = 2.4, CLS = 0.35, DROP = 0.9, CYCLE = 15;
    var cx = w * 0.5, cy = h * 0.4;
    var R = s * 0.15;
    var cyc = Math.floor(t / CYCLE), local = t - cyc * CYCLE;

    var barW = Math.min(w * 0.76, 460);
    var cellW = barW / N;
    var cellH = clamp(cellW * 0.9, 12, 24);
    var barX = cx - barW / 2, barY = h * 0.86 - cellH / 2;
    var markR = clamp(cellH * 0.36, 4.5, 8);

    // Faint orbit guides.
    c.lineWidth = 1;
    c.setLineDash([2, 5]);
    c.strokeStyle = rgba(p.n500, 0.45);
    c.beginPath(); c.arc(cx, cy, R * 1.85, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(cx, cy, R * 2.7, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);

    // Ratio strip cells.
    c.strokeStyle = p.n300;
    for (var k = 0; k < N; k++) c.strokeRect(barX + k * cellW + 0.5, barY + 0.5, cellW - 1, cellH - 1);

    function plan(cycleNo) {
      var items = [], pos = 0, neg = 0;
      for (var i = 0; i < N; i++) {
        var seed = cycleNo * 101 + i * 7;
        var positive = hash(seed) < 0.62;
        items.push({
          positive: positive,
          comment: hash(seed + 3) < 0.5,
          a0: hash(seed + 5) * Math.PI * 2,
          spin: (hash(seed + 9) < 0.5 ? -1 : 1) * (0.7 + hash(seed + 11) * 0.5),
          slot: positive ? pos++ : N - 1 - neg++,
          spawn: i * SP
        });
      }
      return items;
    }

    function mark(x, y, positive, alpha) {
      c.globalAlpha = alpha;
      if (positive) {
        c.fillStyle = p.accent;
        c.beginPath(); c.arc(x, y, markR, 0, Math.PI * 2); c.fill();
        c.strokeStyle = p.onAccent;
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(x - markR * 0.5, y); c.lineTo(x + markR * 0.5, y);
        c.moveTo(x, y - markR * 0.5); c.lineTo(x, y + markR * 0.5);
        c.stroke();
      } else {
        c.fillStyle = p.n800;
        c.fillRect(x - markR * 0.9, y - markR * 0.9, markR * 1.8, markR * 1.8);
        c.strokeStyle = p.bg;
        c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(x - markR * 0.5, y); c.lineTo(x + markR * 0.5, y); c.stroke();
      }
      c.globalAlpha = 1;
    }

    function slotXY(slot) { return [barX + (slot + 0.5) * cellW, barY + cellH / 2]; }

    // The previous cycle's strip fades out as the next one starts.
    var prev = plan(cyc - 1);
    var fade = 1 - prog(local, 0, 0.8);
    if (fade > 0 && cyc > 0) {
      prev.forEach(function (it) { var q = slotXY(it.slot); mark(q[0], q[1], it.positive, fade); });
    }

    var items = plan(cyc);
    var landedPos = 0, landedNeg = 0;
    var fly = [];

    items.forEach(function (it) {
      var age = local - it.spawn;
      if (age < 0) return;
      if (age >= TRAV + CLS) { if (it.positive) landedPos++; else landedNeg++; }
      fly.push([it, age]);
    });

    // Ring round the keyword: the running positive / negative split.
    var total = landedPos + landedNeg;
    c.lineWidth = clamp(s * 0.018, 3, 6);
    c.strokeStyle = p.n300;
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    if (total) {
      var start = -Math.PI / 2, gap = 0.06;
      var posA = Math.PI * 2 * landedPos / total;
      if (landedPos) {
        c.strokeStyle = p.accent;
        c.beginPath(); c.arc(cx, cy, R, start + gap, start + posA - gap); c.stroke();
      }
      if (landedNeg) {
        c.strokeStyle = p.n800;
        c.beginPath(); c.arc(cx, cy, R, start + posA + gap, start + Math.PI * 2 - gap); c.stroke();
      }
    }

    // The keyword itself: a golden core with a hash glyph.
    var core = R * 0.58;
    c.fillStyle = p.gold;
    c.beginPath(); c.arc(cx, cy, core, 0, Math.PI * 2); c.fill();
    c.strokeStyle = p.bg;
    c.lineWidth = clamp(core * 0.13, 1.5, 3);
    var g = core * 0.42;
    c.beginPath();
    c.moveTo(cx - g * 0.35, cy - g); c.lineTo(cx - g * 0.55, cy + g);
    c.moveTo(cx + g * 0.55, cy - g); c.lineTo(cx + g * 0.35, cy + g);
    c.moveTo(cx - g, cy - g * 0.35); c.lineTo(cx + g, cy - g * 0.35);
    c.moveTo(cx - g, cy + g * 0.35); c.lineTo(cx + g, cy + g * 0.35);
    c.stroke();

    var rStart = Math.hypot(w, h) * 0.55;
    var fw = clamp(s * 0.095, 18, 34), fh = fw * 0.66;

    fly.forEach(function (pair) {
      var it = pair[0], age = pair[1];
      var e = easeOut(clamp(age / TRAV, 0, 1));
      var ang = it.a0 + (1 - e) * it.spin;
      var rad = lerp(rStart, R * 1.2, e);
      var x = cx + Math.cos(ang) * rad, y = cy + Math.sin(ang) * rad;

      if (age < TRAV + CLS) {
        // Neutral fragment on its way in, cross-fading into its mark.
        var m = prog(age, TRAV, CLS);
        c.globalAlpha = (1 - m) * Math.min(1, age / 0.4);
        c.fillStyle = p.bg;
        c.strokeStyle = p.n500;
        c.lineWidth = 1.2;
        if (it.comment) {
          bubble(c, x - fw / 2, y - fh / 2, fw, fh * 0.8, it.a0 > Math.PI);
          c.fill(); c.stroke();
          c.fillStyle = p.n400;
          for (var d = 0; d < 3; d++) c.fillRect(x - fw * 0.22 + d * fw * 0.2, y - fh * 0.1, 2, 2);
        } else {
          c.fillRect(x - fw / 2, y - fh / 2, fw, fh);
          c.strokeRect(x - fw / 2 + 0.5, y - fh / 2 + 0.5, fw - 1, fh - 1);
          c.fillStyle = p.n300;
          c.fillRect(x - fw * 0.36, y - fh * 0.22, fw * 0.72, 2);
          c.fillRect(x - fw * 0.36, y + fh * 0.06, fw * 0.46, 2);
        }
        c.globalAlpha = 1;
        if (m > 0) mark(x, y, it.positive, m);
        return;
      }

      var q = slotXY(it.slot);
      var dk = easeInOut(prog(age, TRAV + CLS, DROP));
      mark(lerp(x, q[0], dk), lerp(y, q[1], dk) - Math.sin(dk * Math.PI) * s * 0.06, it.positive, 1);
    });
  }

  /* ── Scene: knowledge pipeline (team LLM Wiki) ──────────────────────────
     Fragments leave Confluence, Jira and GitLab, merge, get a masking bar,
     become a document, are checked, and are absorbed by search. Below, a
     question gets an answer bubble whose source chips trace back up to the
     tools the knowledge came from. */

  var WIKI_STAGES = ['수집', '마스킹', '문서 생성', '검토·승인', '검색'];
  var WIKI_SOURCES = ['Confluence', 'Jira', 'GitLab'];

  function sceneWiki(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.04, 9.5, 12);
    var trackY = h * 0.3;
    var srcX = w * 0.05;
    var srcY = [h * 0.13, h * 0.3, h * 0.47];
    var x0 = w * 0.3, x1 = w * 0.92;
    var stX = WIKI_STAGES.map(function (_, i) { return lerp(x0, x1, i / 4); });
    var st = clamp(s * 0.075, 16, 30);
    var node = clamp(s * 0.03, 6, 10);
    var CYCLE = 12;
    var lt = t % CYCLE;

    // Chat phase timings (cycle-local).
    var traceK = prog(lt, 5.0, 1.0);
    var chatFade = 1 - prog(lt, 10.5, 1.0);

    // Faint links between the tools: knowledge that will be connected.
    c.lineWidth = 1;
    c.strokeStyle = rgba(p.n500, 0.35);
    c.beginPath();
    c.moveTo(srcX, srcY[0]); c.quadraticCurveTo(srcX - node * 2.2, srcY[1], srcX, srcY[2]);
    c.stroke();

    // Feed lines from each tool into the first station, then the track.
    c.strokeStyle = p.n300;
    c.lineWidth = 1.5;
    srcY.forEach(function (y) {
      c.beginPath();
      c.moveTo(srcX + node, y);
      c.bezierCurveTo(lerp(srcX, x0, 0.55), y, lerp(srcX, x0, 0.45), trackY, x0 - st / 2, trackY);
      c.stroke();
    });
    c.beginPath(); c.moveTo(x0, trackY); c.lineTo(x1, trackY); c.stroke();

    // Fragments: spawn every 0.5 s, 0.9 s on the feed, 3 s along the track.
    var SP = 0.5, FEED = 0.9, RUN = 3.0;
    var parts = [];
    var nowI = Math.floor(t / SP);
    for (var i = nowI; i > nowI - Math.ceil((FEED + RUN + 0.4) / SP) - 1; i--) {
      if (i < 0) break;
      var age = t - i * SP;
      if (age < 0 || age > FEED + RUN + 0.4) continue;
      parts.push({ src: i % 3, age: age });
    }

    function partPos(pt) {
      if (pt.age < FEED) {
        var k = easeInOut(pt.age / FEED);
        var y0 = srcY[pt.src];
        // Point on the same bezier as the feed line.
        var ax = srcX + node, bx = lerp(srcX, x0, 0.55), cxp = lerp(srcX, x0, 0.45), dx = x0 - st / 2;
        var mt = 1 - k;
        return {
          x: mt * mt * mt * ax + 3 * mt * mt * k * bx + 3 * mt * k * k * cxp + k * k * k * dx,
          y: mt * mt * mt * y0 + 3 * mt * mt * k * y0 + 3 * mt * k * k * trackY + k * k * k * trackY,
          stage: -1
        };
      }
      // Along the track with a short dwell at each station.
      var u = clamp((pt.age - FEED) / RUN, 0, 1) * 4;
      var seg = Math.min(3, Math.floor(u)), fr = u - seg;
      var eased = seg + easeInOut(clamp(fr / 0.8, 0, 1));
      return { x: lerp(x0, x1, eased / 4), y: trackY, stage: u };
    }

    // Stations light as fragments pass through them.
    var glow = [0, 0, 0, 0, 0];
    var positions = parts.map(function (pt) {
      var q = partPos(pt);
      stX.forEach(function (sx, k) {
        glow[k] = Math.max(glow[k], Math.exp(-Math.abs(q.x - sx) / (st * 0.5)) * (q.stage >= 0 || k === 0 ? 1 : 0.6));
      });
      return q;
    });

    stX.forEach(function (sx, k) {
      var gk = glow[k];
      c.fillStyle = p.bg;
      c.fillRect(sx - st / 2, trackY - st / 2, st, st);
      c.lineWidth = 1.5;
      c.strokeStyle = gk > 0.35 ? p.accent : p.n500;
      c.strokeRect(sx - st / 2 + 0.75, trackY - st / 2 + 0.75, st - 1.5, st - 1.5);
      if (gk > 0.05) {
        c.fillStyle = rgba(p.accent, 0.12 * gk);
        c.fillRect(sx - st / 2, trackY - st / 2, st, st);
      }
      // Station glyphs.
      var gx = sx, gy = trackY, gs = st * 0.32;
      c.strokeStyle = p.n700;
      c.fillStyle = p.n700;
      c.lineWidth = 1.3;
      c.beginPath();
      if (k === 0) { // merge: three lines into one
        c.moveTo(gx - gs, gy - gs * 0.8); c.lineTo(gx, gy);
        c.moveTo(gx - gs, gy); c.lineTo(gx + gs, gy);
        c.moveTo(gx - gs, gy + gs * 0.8); c.lineTo(gx, gy);
        c.stroke();
      } else if (k === 1) { // masking: a line and a redaction block
        c.moveTo(gx - gs, gy - gs * 0.45); c.lineTo(gx + gs, gy - gs * 0.45); c.stroke();
        c.fillRect(gx - gs, gy + gs * 0.1, gs * 1.4, gs * 0.6);
      } else if (k === 2) { // document
        c.moveTo(gx - gs * 0.7, gy - gs); c.lineTo(gx + gs * 0.3, gy - gs); c.lineTo(gx + gs * 0.7, gy - gs * 0.6);
        c.lineTo(gx + gs * 0.7, gy + gs); c.lineTo(gx - gs * 0.7, gy + gs); c.closePath();
        c.moveTo(gx - gs * 0.4, gy - gs * 0.2); c.lineTo(gx + gs * 0.4, gy - gs * 0.2);
        c.moveTo(gx - gs * 0.4, gy + gs * 0.3); c.lineTo(gx + gs * 0.4, gy + gs * 0.3);
        c.stroke();
      } else if (k === 3) { // review and approve
        c.strokeStyle = gk > 0.35 ? p.accent : p.n700;
        c.lineWidth = 2;
        check(c, gx, gy, gs * 1.6);
      } else { // search
        c.arc(gx - gs * 0.2, gy - gs * 0.2, gs * 0.6, 0, Math.PI * 2);
        c.moveTo(gx + gs * 0.25, gy + gs * 0.25); c.lineTo(gx + gs * 0.85, gy + gs * 0.85);
        c.stroke();
      }
      // Station label.
      font(c, f, 600);
      c.fillStyle = p.n700;
      c.textAlign = 'center';
      c.textBaseline = 'top';
      c.fillText(WIKI_STAGES[k], sx, trackY + st / 2 + 6);
    });

    // Fragments themselves, changing shape stage by stage.
    var ps = clamp(s * 0.03, 6, 11);
    parts.forEach(function (pt, idx) {
      var q = positions[idx];
      var u = q.stage;
      // Fade in at the tool, fade out as search takes the document in.
      var alpha = Math.min(1, pt.age / 0.25) * (1 - prog(pt.age, FEED + RUN - 0.35, 0.6));
      if (alpha <= 0) return;
      // Keep fragments off the station faces: lift them just above the track.
      var y = q.y - (u >= 0 ? st * 0.5 + ps * 0.9 : 0);
      c.globalAlpha = alpha;
      if (u < 2) {
        c.fillStyle = p.n500;
        c.fillRect(q.x - ps / 2, y - ps / 2, ps, ps);
        if (u >= 1) { // masked
          c.fillStyle = p.n800;
          c.fillRect(q.x - ps / 2 - 1, y - ps * 0.12, ps + 2, ps * 0.34);
        }
      } else {
        var dw = ps * 0.95, dh = ps * 1.25;
        c.fillStyle = p.bg;
        c.strokeStyle = u >= 3 ? p.accent : p.n600;
        c.lineWidth = u >= 3 ? 1.6 : 1.2;
        c.beginPath();
        c.moveTo(q.x - dw / 2, y - dh / 2); c.lineTo(q.x + dw * 0.15, y - dh / 2);
        c.lineTo(q.x + dw / 2, y - dh * 0.2); c.lineTo(q.x + dw / 2, y + dh / 2);
        c.lineTo(q.x - dw / 2, y + dh / 2); c.closePath();
        c.fill(); c.stroke();
        c.fillStyle = u >= 3 ? p.accent : p.n400;
        c.fillRect(q.x - dw * 0.28, y - dh * 0.05, dw * 0.56, 1.5);
        c.fillRect(q.x - dw * 0.28, y + dh * 0.2, dw * 0.4, 1.5);
      }
      c.globalAlpha = 1;
    });

    // Source chips cited by the answer, and their trace lines.
    var cited = [0, 2];
    // The chat sits on the bottom edge: chips, then answer, then question.
    var qH = clamp(h * 0.085, 16, 28);
    var chipH = clamp(f * 1.75, 17, 22);
    var chipY = h - chipH - Math.max(8, h * 0.04);
    var aX = w * 0.05, aW = Math.min(w * 0.7, 520), aH = clamp(h * 0.14, 30, 52);
    var aY = chipY - Math.max(8, h * 0.035) - aH;
    var chatTop = aY - Math.max(10, h * 0.05) - qH;
    font(c, f, 600);
    var chipX = aX;
    var chips = cited.map(function (si) {
      var tw = c.measureText(WIKI_SOURCES[si]).width + f * 1.8 + 8;
      var chip = { si: si, x: chipX, w: tw };
      chipX += tw + 8;
      return chip;
    });

    // Tool nodes, ringed when an answer cites them.
    srcY.forEach(function (y, k) {
      var citedNow = cited.indexOf(k) >= 0 && traceK > 0 ? traceK * chatFade : 0;
      c.fillStyle = p.bg;
      c.strokeStyle = citedNow > 0.5 ? p.accent : p.n600;
      c.lineWidth = 1.5;
      c.fillRect(srcX - node, y - node, node * 2, node * 2);
      c.strokeRect(srcX - node + 0.75, y - node + 0.75, node * 2 - 1.5, node * 2 - 1.5);
      if (citedNow > 0) {
        c.strokeStyle = rgba(p.accent, 0.5 * citedNow);
        c.strokeRect(srcX - node - 4, y - node - 4, node * 2 + 8, node * 2 + 8);
      }
      font(c, f * 0.95, 600);
      c.fillStyle = p.n700;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(WIKI_SOURCES[k], srcX + node + 6, y - node - f * 0.75);
    });

    if (chatFade <= 0) return;
    c.save();
    c.globalAlpha = chatFade;

    // Question (right) and answer (left).
    var qk = easeOut(prog(lt, 1.0, 0.45));
    if (qk > 0) {
      var qW = Math.min(w * 0.42, 300);
      var qx = w * 0.95 - qW, qy = chatTop + (1 - qk) * 8;
      c.globalAlpha = chatFade * qk;
      c.fillStyle = p.n200;
      bubble(c, qx, qy, qW, qH, true);
      c.fill();
      c.fillStyle = p.n500;
      c.fillRect(qx + 10, qy + qH / 2 - 1, qW * 0.6, 2);
    }

    var ak = easeOut(prog(lt, 2.4, 0.45));
    if (ak > 0) {
      var ay = aY + (1 - ak) * 8;
      c.globalAlpha = chatFade * ak;
      c.fillStyle = p.bg;
      c.strokeStyle = p.accent;
      c.lineWidth = 1.5;
      bubble(c, aX, ay, aW, aH, false);
      c.fill(); c.stroke();
      // Answer lines type in.
      var lines = [0.86, 0.7, 0.42];
      var lh = aH / (lines.length + 1);
      lines.forEach(function (len, li) {
        var lk = prog(lt, 2.7 + li * 0.6, 0.6);
        if (lk <= 0) return;
        c.fillStyle = p.n400;
        c.fillRect(aX + 12, ay + lh * (li + 1) - 1, (aW - 24) * len * lk, 2);
      });
    }

    // Chips appear, then dashed traces climb back to the tools.
    chips.forEach(function (chip, ci) {
      var ck = easeOut(prog(lt, 4.7 + ci * 0.3, 0.35));
      if (ck <= 0) return;
      c.globalAlpha = chatFade * ck;
      c.fillStyle = p.a100;
      c.fillRect(chip.x, chipY, chip.w, chipH);
      c.strokeStyle = p.accent2;
      c.lineWidth = 1;
      c.strokeRect(chip.x + 0.5, chipY + 0.5, chip.w - 1, chipH - 1);
      // A tiny link glyph, then the tool name.
      var lx = chip.x + f * 0.9, ly = chipY + chipH / 2;
      c.strokeStyle = p.accent;
      c.lineWidth = 1.3;
      c.strokeRect(lx - f * 0.35, ly - f * 0.2, f * 0.45, f * 0.4);
      c.strokeRect(lx - f * 0.05, ly - f * 0.2, f * 0.45, f * 0.4);
      font(c, f * 0.95, 600);
      c.fillStyle = p.n800;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(WIKI_SOURCES[chip.si], chip.x + f * 1.6, ly + 0.5);

      if (traceK > 0) {
        var sx0 = chip.x + chip.w * 0.25, sy0 = chipY;
        var tx = srcX, ty = srcY[chip.si] + node + 3;
        c.save();
        c.setLineDash([3, 4]);
        c.strokeStyle = rgba(p.accent, 0.75);
        c.lineWidth = 1.2;
        c.beginPath();
        var steps = 24, lim = Math.round(steps * traceK);
        for (var sI = 0; sI <= lim; sI++) {
          var k = sI / steps, mk = 1 - k;
          var c1x = sx0 - w * 0.04, c1y = sy0 - h * 0.18, c2x = tx, c2y = ty + h * 0.16;
          var bx = mk * mk * mk * sx0 + 3 * mk * mk * k * c1x + 3 * mk * k * k * c2x + k * k * k * tx;
          var by = mk * mk * mk * sy0 + 3 * mk * mk * k * c1y + 3 * mk * k * k * c2y + k * k * k * ty;
          c[sI ? 'lineTo' : 'moveTo'](bx, by);
        }
        c.stroke();
        c.restore();
      }
    });
    c.restore();
  }

  /* ── Scene: common rules (workflow standardisation, act two) ────────────
     Twenty repositories are read column by column; what they show feeds
     four common criteria, which are discussed with front-end and back-end
     groups. The links to the groups stay dashed: the rules are being
     designed and prepared, not yet rolled out. */

  var RULES = ['업무 기록', '코드 리뷰', '품질 검증', '정보 보호'];

  function sceneRules(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.05, 9.5, 13);

    // Repositories: a 5×4 grid.
    var gx0 = w * 0.05, gW = w * 0.24;
    var cell = Math.min(gW / 5, h * 0.6 / 4);
    var gap = cell * 0.28, sq = cell - gap;
    var gH = cell * 4;
    var gy0 = h * 0.47 - gH / 2;
    var scanCol = Math.floor((t * 1.1) % 7);
    for (var r = 0; r < 4; r++) {
      for (var col = 0; col < 5; col++) {
        var x = gx0 + col * cell, y = gy0 + r * cell;
        var lit = col === scanCol;
        var seen = scanCol > col ? 0.5 : 0;
        c.fillStyle = lit ? p.a200 : seen ? p.a100 : p.bg;
        c.fillRect(x, y, sq, sq);
        c.strokeStyle = lit ? p.accent : p.n500;
        c.lineWidth = 1.2;
        c.strokeRect(x + 0.6, y + 0.6, sq - 1.2, sq - 1.2);
      }
    }
    font(c, f, 600);
    c.fillStyle = p.n700;
    c.textAlign = 'left';
    c.textBaseline = 'top';
    c.fillText('저장소 20개', gx0, gy0 + gH + 6);

    // Criteria block.
    var bx = w * 0.4, bW = w * 0.24;
    var bh = clamp(h * 0.12, 18, 34), bgap = bh * 0.35;
    var bH = bh * 4 + bgap * 3;
    var by0 = h * 0.47 - bH / 2;
    var gridRight = gx0 + cell * 5 - gap;

    // Flow from the repositories into the criteria.
    c.strokeStyle = p.n300;
    c.lineWidth = 1.2;
    for (var lk = 0; lk < 4; lk++) {
      var fy0 = gy0 + lk * cell + sq / 2, fy1 = by0 + lk * (bh + bgap) + bh / 2;
      c.beginPath();
      c.moveTo(gridRight + 4, fy0);
      c.bezierCurveTo(lerp(gridRight, bx, 0.5), fy0, lerp(gridRight, bx, 0.5), fy1, bx - 2, fy1);
      c.stroke();
      // A dot travelling each link.
      var dk = ((t * 0.45 + lk * 0.27) % 1);
      var mk = 1 - dk;
      var dx = mk * mk * mk * (gridRight + 4) + 3 * mk * mk * dk * lerp(gridRight, bx, 0.5) + 3 * mk * dk * dk * lerp(gridRight, bx, 0.5) + dk * dk * dk * (bx - 2);
      var dy = mk * mk * mk * fy0 + 3 * mk * mk * dk * fy0 + 3 * mk * dk * dk * fy1 + dk * dk * dk * fy1;
      c.fillStyle = p.accent2;
      c.fillRect(dx - 2, dy - 2, 4, 4);
    }

    var focus = Math.floor((t / 1.3) % 4);
    RULES.forEach(function (label, i) {
      var y = by0 + i * (bh + bgap);
      var on = i === focus;
      var k = on ? Math.sin(prog((t / 1.3) % 1, 0, 1) * Math.PI) : 0;
      c.fillStyle = p.n100;
      c.fillRect(bx, y, bW, bh);
      if (k > 0) {
        c.fillStyle = rgba(p.accent, 0.14 * k);
        c.fillRect(bx, y, bW, bh);
      }
      c.strokeStyle = on ? p.accent : p.n500;
      c.lineWidth = 1.2;
      c.strokeRect(bx + 0.6, y + 0.6, bW - 1.2, bh - 1.2);
      c.fillStyle = p.accent;
      c.fillRect(bx, y, 4, bh);
      font(c, f, 600);
      if (c.measureText(label).width < bW - 18) {
        c.fillStyle = p.n800;
        c.textAlign = 'left';
        c.textBaseline = 'middle';
        c.fillText(label, bx + 12, y + bh / 2 + 0.5);
      }
    });

    // Front-end and back-end groups, linked by dashed (planned) lines.
    var groups = [
      { label: '프론트엔드', cy: h * 0.27 },
      { label: '백엔드', cy: h * 0.69 }
    ];
    var gxL = w * 0.76;
    var pr = clamp(s * 0.03, 4, 8);
    groups.forEach(function (gr, gi) {
      var lx0 = bx + bW + 2, ly0 = h * 0.47, lx1 = gxL - pr * 2, ly1 = gr.cy;
      c.save();
      c.setLineDash([4, 5]);
      c.strokeStyle = p.n500;
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(lx0, ly0);
      c.bezierCurveTo(lerp(lx0, lx1, 0.5), ly0, lerp(lx0, lx1, 0.5), ly1, lx1, ly1);
      c.stroke();
      c.restore();
      // Two-way traffic: opinions in, drafts out.
      [0, 1].forEach(function (dir) {
        var k = (t * 0.32 + gi * 0.5 + dir * 0.5) % 1;
        if (dir) k = 1 - k;
        var mk = 1 - k;
        var mx = lerp(lx0, lx1, 0.5);
        var px = mk * mk * mk * lx0 + 3 * mk * mk * k * mx + 3 * mk * k * k * mx + k * k * k * lx1;
        var py = mk * mk * mk * ly0 + 3 * mk * mk * k * ly0 + 3 * mk * k * k * ly1 + k * k * k * ly1;
        c.fillStyle = dir ? p.gold : p.accent;
        c.beginPath(); c.arc(px, py, 2.6, 0, Math.PI * 2); c.fill();
      });
      // People in the group: 3 × 2 circles.
      for (var pi = 0; pi < 6; pi++) {
        var px2 = gxL + (pi % 3) * pr * 3.1, py2 = gr.cy - pr * 1.6 + Math.floor(pi / 3) * pr * 3.1;
        c.fillStyle = p.bg;
        c.strokeStyle = p.n600;
        c.lineWidth = 1.2;
        c.beginPath(); c.arc(px2, py2, pr, 0, Math.PI * 2); c.fill(); c.stroke();
      }
      font(c, f, 600);
      c.fillStyle = p.n700;
      c.textAlign = 'left';
      c.textBaseline = 'bottom';
      c.fillText(gr.label, gxL - pr, gr.cy - pr * 2.8 - 4);
    });
  }

  /* ── Scene: agent chat room (side project) ──────────────────────────────
     One person (the pineapple) and three agents. Messages arrive in turn;
     some open with a mention chip, and the read ticks under each
     participant follow the newest message. */

  function avatar(c, who, x, y, size, p) {
    if (who === 0) { pineapple(c, x, y, size * 1.15, p); return; }
    var fill = who === 1 ? p.accent : who === 2 ? p.accent2 : p.n700;
    c.fillStyle = fill;
    c.fillRect(x - size / 2, y - size / 2, size, size);
    c.fillStyle = p.bg;
    var e = Math.max(1.5, size * 0.13);
    c.fillRect(x - size * 0.22 - e / 2, y - size * 0.08, e, e);
    c.fillRect(x + size * 0.22 - e / 2, y - size * 0.08, e, e);
  }

  function sceneChat(c, w, h, t, p) {
    var stripH = h * 0.24;
    var av = clamp(stripH * 0.44, 12, 26);
    var SP = 1.7;
    var n = Math.floor(t / SP);
    var authors = function (i) { return i % 3 === 0 ? 0 : 1 + Math.floor(hash(i * 13) * 3); };
    var mentionOf = function (i) {
      if (hash(i * 29) > 0.55) return -1;
      var m = 1 + Math.floor(hash(i * 31) * 3);
      return m === authors(i) ? (m % 3) + 1 : m;
    };

    // Participant strip.
    var newest = n, age = t - n * SP;
    var author = authors(newest), ment = mentionOf(newest);
    for (var k = 0; k < 4; k++) {
      var ax = w * (0.2 + k * 0.2), ay = stripH * 0.46;
      if (k === ment) {
        var pk = Math.sin(clamp(age / 1.2, 0, 1) * Math.PI);
        c.strokeStyle = rgba(p.accent, 0.8 * pk);
        c.lineWidth = 1.5;
        c.strokeRect(ax - av * 0.85, ay - av * 0.85, av * 1.7, av * 1.7);
      }
      avatar(c, k, ax, ay, av, p);
      // Read tick for the newest message.
      var order = (k - author + 4) % 4;
      if (k !== author && age > 0.5 + order * 0.25) {
        c.strokeStyle = p.accent;
        c.lineWidth = 1.5;
        check(c, ax, ay + av * 0.95, av * 0.45);
      }
    }
    c.strokeStyle = p.n300;
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(w * 0.06, stripH + 0.5); c.lineTo(w * 0.94, stripH + 0.5); c.stroke();

    // Log, newest at the bottom, sliding up as each message lands.
    c.save();
    c.beginPath(); c.rect(0, stripH + 1, w, h - stripH - 1); c.clip();
    var bottom = h - h * 0.06;
    var lh = clamp(h * 0.05, 5, 9);
    var small = av * 0.72;
    var slide = easeOut(clamp(age / 0.45, 0, 1));
    var heights = function (i) { return (hash(i * 17) < 0.45 ? 2 : 1) * lh * 1.5 + lh * 1.6; };
    var y = bottom + (1 - slide) * (heights(newest) + 10);
    for (var i = newest; i >= 0 && y > stripH; i--) {
      var who = authors(i);
      var bh = heights(i);
      var bw = w * (0.42 + hash(i * 19) * 0.2);
      y -= bh + 10;
      var right = who === 0;
      var bx = right ? w * 0.94 - small - 8 - bw : w * 0.06 + small + 8;
      c.globalAlpha = i === newest ? slide : 1;
      avatar(c, who, right ? w * 0.94 - small / 2 : w * 0.06 + small / 2, y + bh - small / 2, small, p);
      c.fillStyle = right ? rgba(p.gold, 0.22) : p.n100;
      c.strokeStyle = right ? p.gold : p.n400;
      c.lineWidth = 1.2;
      bubble(c, bx, y, bw, bh, right);
      c.fill(); c.stroke();
      var tx = bx + 8;
      var m = mentionOf(i);
      if (m > 0) {
        c.fillStyle = p.accent;
        c.fillRect(tx, y + lh * 0.8, lh * 2.2, lh * 1.1);
        c.fillStyle = p.onAccent;
        c.fillRect(tx + lh * 0.5, y + lh * 1.3, lh * 1.2, 1.5);
        tx += lh * 2.8;
      }
      c.fillStyle = p.n400;
      var rows = bh > lh * 4 ? 2 : 1;
      for (var rr = 0; rr < rows; rr++) {
        var lw = (bx + bw - 8 - (rr ? bx + 8 : tx)) * (rr ? 0.6 : 0.9);
        c.fillRect(rr ? bx + 8 : tx, y + lh * 1.2 + rr * lh * 1.5, Math.max(4, lw), 2);
      }
      c.globalAlpha = 1;
    }
    c.restore();
  }

  /* ── Scene: escape-log (side project) ───────────────────────────────────
     A door with a keyhole, ringed by a loop of three checkpoints that the
     work goes round (diagnose, fix, independent re-check). After two laps
     the door opens a crack and a row of review stars fills. */

  function sceneEscape(c, w, h, t, p) {
    var CYCLE = 9;
    var lt = t % CYCLE;
    var cx = w * 0.5, cy = h * 0.43;
    var R = Math.min(w * 0.3, h * 0.33);

    // Loop and checkpoints.
    c.save();
    c.setLineDash([2, 5]);
    c.strokeStyle = p.n400;
    c.lineWidth = 1.2;
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    c.restore();

    var lap = clamp(lt / 6, 0, 1) * 2;
    var ang = -Math.PI / 2 + lap * Math.PI * 2;
    var cps = [-Math.PI / 2, Math.PI / 6, Math.PI * 5 / 6];
    var cs = clamp(R * 0.14, 6, 12);
    cps.forEach(function (a) {
      var x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      var d = Math.abs(((ang - a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
      var lit = lt < 6.2 ? Math.exp(-d * 3) : 0;
      c.fillStyle = lit > 0.3 ? p.a200 : p.bg;
      c.strokeStyle = lit > 0.3 ? p.accent : p.n600;
      c.lineWidth = 1.5;
      c.fillRect(x - cs, y - cs, cs * 2, cs * 2);
      c.strokeRect(x - cs + 0.75, y - cs + 0.75, cs * 2 - 1.5, cs * 2 - 1.5);
    });
    if (lt < 6.2) {
      c.fillStyle = p.accent;
      c.beginPath(); c.arc(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R, clamp(R * 0.06, 3, 5), 0, Math.PI * 2); c.fill();
    }

    // Door: frame, light in the gap, panel narrowing as it swings open.
    var dH = R * 1.05, dW = dH * 0.55;
    var dx = cx - dW / 2, dy = cy - dH / 2;
    var open = easeInOut(prog(lt, 6.0, 1.2)) * (1 - easeInOut(prog(lt, 8.3, 0.6)));
    c.fillStyle = rgba(p.gold, 0.25 + 0.45 * open);
    c.fillRect(dx, dy, dW, dH);
    var pw = dW * (1 - 0.42 * open);
    c.fillStyle = p.n100;
    c.strokeStyle = p.n700;
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(dx, dy); c.lineTo(dx + pw, dy + dH * 0.04 * open);
    c.lineTo(dx + pw, dy + dH - dH * 0.04 * open); c.lineTo(dx, dy + dH); c.closePath();
    c.fill(); c.stroke();
    c.strokeRect(dx - 3, dy - 3, dW + 6, dH + 3);
    // Keyhole.
    var kx = dx + pw * 0.72, ky = dy + dH * 0.52, kr = dW * 0.08;
    c.fillStyle = p.n700;
    c.beginPath(); c.arc(kx, ky, kr, 0, Math.PI * 2); c.fill();
    c.beginPath();
    c.moveTo(kx - kr * 0.5, ky); c.lineTo(kx + kr * 0.5, ky); c.lineTo(kx + kr * 0.8, ky + kr * 2.4); c.lineTo(kx - kr * 0.8, ky + kr * 2.4);
    c.closePath(); c.fill();

    // Review stars.
    var sr = clamp(h * 0.04, 5, 10);
    var sy = h * 0.9;
    var fadeOut = 1 - prog(lt, 8.3, 0.6);
    for (var i = 0; i < 5; i++) {
      var sx = cx + (i - 2) * sr * 2.8;
      var fk = prog(lt, 6.4 + i * 0.25, 0.25) * fadeOut;
      star(c, sx, sy, sr);
      c.fillStyle = p.bg;
      c.fill();
      c.strokeStyle = p.n500;
      c.lineWidth = 1.2;
      c.stroke();
      if (fk > 0) {
        c.globalAlpha = fk;
        star(c, sx, sy, sr * (0.7 + 0.3 * fk));
        c.fillStyle = p.gold;
        c.fill();
        c.globalAlpha = 1;
      }
    }
  }

  /* ── Section motifs (detail pages 05 and 06) ────────────────────────────
     Six smaller scenes that sit beside a section's paragraph. Each plays a
     short story from its start the first time it becomes the active motif,
     holds the finished state, then fades and repeats. Every word drawn is
     one the page already uses. */

  function label(c, str, x, y, px, color, align, base, weight) {
    font(c, px, weight);
    c.fillStyle = color;
    c.textAlign = align || 'left';
    c.textBaseline = base || 'middle';
    c.fillText(str, x, y);
  }

  // Shrink a label until it fits maxW (never below min px).
  function fitPx(c, str, px, min, maxW, weight) {
    font(c, px, weight);
    var tw = c.measureText(str).width;
    return tw > maxW ? Math.max(min, px * maxW / tw) : px;
  }

  // Cycle fade: in over the first 0.5 s, out over the last `out` seconds.
  function cycleAlpha(lt, cycle, out) {
    return Math.min(1, lt / 0.5) * (1 - prog(lt, cycle - out, out));
  }

  // Positive: green circle with a plus. Negative: ink square with a minus.
  // Shape carries the meaning as well as colour.
  function sentMark(c, x, y, r, positive, p) {
    c.lineWidth = Math.max(1.3, r * 0.28);
    if (positive) {
      c.fillStyle = p.accent;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      c.strokeStyle = p.onAccent;
      c.beginPath();
      c.moveTo(x - r * 0.5, y); c.lineTo(x + r * 0.5, y);
      c.moveTo(x, y - r * 0.5); c.lineTo(x, y + r * 0.5);
      c.stroke();
    } else {
      c.fillStyle = p.n800;
      c.fillRect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
      c.strokeStyle = p.bg;
      c.beginPath(); c.moveTo(x - r * 0.5, y); c.lineTo(x + r * 0.5, y); c.stroke();
    }
  }

  function hashGlyph(c, cx, cy, g, color) {
    c.strokeStyle = color;
    c.lineWidth = Math.max(1.2, g * 0.28);
    c.beginPath();
    c.moveTo(cx - g * 0.35, cy - g); c.lineTo(cx - g * 0.55, cy + g);
    c.moveTo(cx + g * 0.55, cy - g); c.lineTo(cx + g * 0.35, cy + g);
    c.moveTo(cx - g, cy - g * 0.35); c.lineTo(cx + g, cy - g * 0.35);
    c.moveTo(cx - g, cy + g * 0.35); c.lineTo(cx + g, cy + g * 0.35);
    c.stroke();
  }

  /* A. Keyword digest: comments land in a feed on the right; each one
     lengthens its keyword's bar on the left, positive from the left end
     (solid, circle mark), negative after it (hatched, square mark). */

  var DIGEST_KW = [0, 1, 2, 0, 2, 1, 1, 0, 2, 2, 1, 0];
  var DIGEST_POS = [1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1];

  function sceneDigest(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.045, 10, 12.5);
    var CYCLE = 13, lt = t % CYCLE;
    var A = cycleAlpha(lt, CYCLE, 0.9);
    var SP = 0.8, T0 = 0.6, LAND = 0.35;
    c.globalAlpha = A;

    // The window: a header strip and a body.
    var x0 = w * 0.05, y0 = h * 0.08, W = w * 0.9, H = h * 0.84;
    var th = f * 2.3;
    c.fillStyle = p.bg;
    c.fillRect(x0, y0, W, H);
    c.fillStyle = p.n200;
    c.fillRect(x0, y0, W, th);
    c.strokeStyle = p.n400;
    c.lineWidth = 1;
    c.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, H - 1);
    label(c, '키워드 다이제스트', x0 + 10, y0 + th / 2 + 0.5, f, p.n700, 'left', 'middle', 600);

    // Left: three keyword rows.
    var bodyY = y0 + th, bodyH = H - th;
    var lx = x0 + 12, lw = W * 0.56 - 12;
    var rowH = bodyH / 3;
    var cs = clamp(rowH * 0.42, 14, 24);
    var bx = lx + cs + 10, bw = lx + lw - bx;
    var bh = cs * 0.62;
    var unit = bw / 4.6;
    var mr = clamp(bh * 0.36, 4, 7);

    var n = Math.floor((lt - T0) / SP) + 1;
    if (lt < T0) n = 0;
    n = Math.min(n, DIGEST_KW.length);

    for (var k = 0; k < 3; k++) {
      var ry = bodyY + rowH * (k + 0.5);
      var posW = 0, negW = 0, flash = 0;
      for (var i = 0; i < n; i++) {
        if (DIGEST_KW[i] !== k) continue;
        var g = easeOut(prog(lt, T0 + i * SP + LAND, 0.45));
        if (DIGEST_POS[i]) posW += g * unit; else negW += g * unit;
        var age = lt - (T0 + i * SP + LAND);
        if (age > 0 && age < 0.9) flash = Math.max(flash, Math.sin(age / 0.9 * Math.PI));
      }
      if (flash > 0) {
        c.fillStyle = rgba(p.accent, 0.09 * flash * A);
        c.fillRect(x0 + 1, ry - rowH / 2 + 2, W * 0.56, rowH - 4);
      }
      // Keyword chip.
      c.fillStyle = p.gold;
      c.fillRect(lx, ry - cs / 2, cs, cs);
      hashGlyph(c, lx + cs / 2, ry, cs * 0.24, p.bg);
      // Empty track, then positive and negative segments.
      c.fillStyle = p.n200;
      c.fillRect(bx, ry - bh / 2, bw, bh);
      if (posW > 0) {
        c.fillStyle = p.accent;
        c.fillRect(bx, ry - bh / 2, posW, bh);
      }
      if (negW > 0) {
        var nx = bx + posW;
        c.fillStyle = p.n800;
        c.fillRect(nx, ry - bh / 2, negW, bh);
        c.save();
        c.beginPath(); c.rect(nx, ry - bh / 2, negW, bh); c.clip();
        c.strokeStyle = p.bg;
        c.lineWidth = 1.2;
        c.beginPath();
        for (var hx = nx - bh; hx < nx + negW + bh; hx += 5) {
          c.moveTo(hx, ry + bh / 2); c.lineTo(hx + bh, ry - bh / 2);
        }
        c.stroke();
        c.restore();
      }
      // End marks, once a segment has something in it.
      if (posW > mr * 2.4) sentMark(c, bx + mr + 2, ry, mr, true, p);
      if (negW > mr * 2.4) sentMark(c, bx + posW + negW - mr - 2, ry, mr, false, p);
    }

    // Right: the comment feed, newest at the bottom.
    var fx = x0 + W * 0.6, fw = W * 0.4 - 12;
    var top = bodyY + 8, bottom = y0 + H - 8;
    c.strokeStyle = p.n300;
    c.beginPath(); c.moveTo(fx - 8.5, bodyY + 6); c.lineTo(fx - 8.5, y0 + H - 6); c.stroke();
    c.save();
    c.beginPath(); c.rect(fx - 4, top, fw + 8, bottom - top); c.clip();
    var bbh = clamp(h * 0.1, 20, 32), gap = 8;
    var slide = n ? 1 - easeOut(prog(lt, T0 + (n - 1) * SP, 0.4)) : 0;
    for (var j = n - 1; j >= 0; j--) {
      var from = n - 1 - j;
      var by = bottom - (from + 1) * (bbh + gap) + gap + slide * (bbh + gap);
      if (by + bbh < top) break;
      var ia = j === n - 1 ? 1 - slide : 1;
      c.globalAlpha = A * ia;
      c.fillStyle = p.n100;
      c.strokeStyle = p.n400;
      c.lineWidth = 1;
      bubble(c, fx, by, fw, bbh - 5, false);
      c.fill(); c.stroke();
      var mr2 = clamp(bbh * 0.2, 4, 6.5);
      sentMark(c, fx + 6 + mr2, by + (bbh - 5) / 2, mr2, !!DIGEST_POS[j], p);
      c.fillStyle = p.n400;
      var tx = fx + 12 + mr2 * 2;
      c.fillRect(tx, by + (bbh - 5) * 0.36, (fx + fw - 8 - tx) * (0.6 + hash(j * 3) * 0.4), 2);
      c.fillRect(tx, by + (bbh - 5) * 0.62, (fx + fw - 8 - tx) * (0.3 + hash(j * 5) * 0.3), 2);
    }
    c.restore();
    c.globalAlpha = 1;
  }

  /* B. Design system: scattered, mismatched component tiles move one by
     one into an even grid in one style; 26 marks fill below as they do. */

  function compTile(c, kind, tw, th, stroke, fill, ink) {
    c.fillStyle = fill;
    c.fillRect(-tw / 2, -th / 2, tw, th);
    c.strokeStyle = stroke;
    c.lineWidth = 1.3;
    c.strokeRect(-tw / 2 + 0.65, -th / 2 + 0.65, tw - 1.3, th - 1.3);
    c.fillStyle = ink;
    var u = tw / 10;
    if (kind === 0) { // button
      c.fillRect(-u * 2.2, -1, u * 4.4, 2);
    } else if (kind === 1) { // input with caret
      c.fillRect(-tw / 2 + u * 1.2, -th * 0.22, 1.5, th * 0.44);
      c.fillRect(-tw / 2 + u * 2, -1, u * 4, 2);
    } else if (kind === 2) { // card
      c.fillRect(-tw / 2, -th / 2, tw, th * 0.26);
      c.fillRect(-u * 3.4, th * 0.02, u * 6.8, 1.6);
      c.fillRect(-u * 3.4, th * 0.24, u * 4.2, 1.6);
    } else { // toggle
      c.fillRect(-u * 3, -th * 0.18, u * 6, th * 0.36);
      c.fillStyle = fill;
      c.fillRect(u * 0.4, -th * 0.12, u * 2.2, th * 0.24);
    }
  }

  function sceneSystem(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.045, 10, 12.5);
    var CYCLE = 11.5, lt = t % CYCLE;
    var A = cycleAlpha(lt, CYCLE, 0.9);
    var N = 12, COLS = 4, ROWS = 3;
    c.globalAlpha = A;

    // After: an even grid on the right, titled.
    var gx0 = w * 0.55, gx1 = w * 0.95, gy0 = h * 0.2, gy1 = h * 0.7;
    var cell = Math.min((gx1 - gx0) / COLS, (gy1 - gy0) / ROWS);
    var tw = cell * 0.82, th = tw * 0.62;
    var gox = gx1 - cell * COLS, goy = gy0 + ((gy1 - gy0) - cell * ROWS) / 2;
    label(c, '디자인 시스템 2.0', gx1, h * 0.1, fitPx(c, '디자인 시스템 2.0', f, 9, gx1 - gx0, 700), p.n700, 'right', 'middle', 700);
    c.strokeStyle = p.n300;
    c.lineWidth = 1;
    for (var gi = 0; gi < N; gi++) {
      var ex = gox + (gi % COLS + 0.5) * cell, ey = goy + (Math.floor(gi / COLS) + 0.5) * cell;
      c.save(); c.setLineDash([2, 3]);
      c.strokeRect(ex - tw / 2 + 0.5, ey - th / 2 + 0.5, tw - 1, th - 1);
      c.restore();
    }

    // The arrow between before and after.
    var ax = w * 0.49, ay = h * 0.45, as = clamp(s * 0.04, 6, 11);
    c.strokeStyle = p.n500;
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(ax - as, ay); c.lineTo(ax + as, ay);
    c.moveTo(ax + as * 0.3, ay - as * 0.65); c.lineTo(ax + as, ay); c.lineTo(ax + as * 0.3, ay + as * 0.65);
    c.stroke();

    var beforeInk = [p.n500, p.gold, p.accent2, p.n700];
    // Faint outlines keep the scattered "before" readable after the move.
    c.save();
    c.setLineDash([2, 3]);
    c.strokeStyle = rgba(p.n500, 0.55);
    c.lineWidth = 1;
    for (var gh = 0; gh < N; gh++) {
      var gz = 0.7 + hash(gh * 7 + 4) * 0.55, gth = th * gz * (0.8 + hash(gh * 7 + 6) * 0.5);
      c.save();
      c.translate(w * (0.07 + hash(gh * 7 + 1) * 0.3), h * (0.18 + hash(gh * 7 + 2) * 0.56));
      c.rotate((hash(gh * 7 + 3) - 0.5) * 0.9);
      c.strokeRect(-tw * gz / 2, -gth / 2, tw * gz, gth);
      c.restore();
    }
    c.restore();
    for (var i = 0; i < N; i++) {
      var kind = i % 4;
      var sx = w * (0.07 + hash(i * 7 + 1) * 0.3), sy = h * (0.18 + hash(i * 7 + 2) * 0.56);
      var rot = (hash(i * 7 + 3) - 0.5) * 0.9;
      var sc = 0.7 + hash(i * 7 + 4) * 0.55;
      var tx = gox + (i % COLS + 0.5) * cell, ty = goy + (Math.floor(i / COLS) + 0.5) * cell;
      var k = easeInOut(prog(lt, 0.6 + i * 0.42, 0.85));
      var lift = Math.sin(k * Math.PI) * h * 0.05;
      c.save();
      c.translate(lerp(sx, tx, k), lerp(sy, ty, k) - lift);
      c.rotate(rot * (1 - k));
      var z = lerp(sc, 1, k);
      var col = beforeInk[Math.floor(hash(i * 7 + 5) * 4)];
      if (k < 0.5) compTile(c, kind, tw * z, th * z * (0.8 + hash(i * 7 + 6) * 0.5), col, p.bg, col);
      else compTile(c, kind, tw, th, p.accent, p.a100, p.accent);
      c.restore();
    }

    // 26 improvement marks, two rows of 13, filling as the tiles settle.
    var dr = clamp(s * 0.013, 2.4, 4);
    var dgap = (gx1 - gx0) / 13;
    var dy0 = h * 0.8, dy1 = dy0 + dr * 3.2;
    for (var d = 0; d < 26; d++) {
      var dx = gx0 + (d % 13 + 0.5) * dgap, dyy = d < 13 ? dy0 : dy1;
      var on = prog(lt, 0.8 + d * (5.4 / 26), 0.2);
      c.fillStyle = on > 0 ? p.accent : p.n300;
      c.beginPath(); c.arc(dx, dyy, dr * (on > 0 ? 0.8 + 0.2 * on : 0.8), 0, Math.PI * 2); c.fill();
    }
    var lk = prog(lt, 6.6, 0.5);
    if (lk > 0) {
      c.globalAlpha = A * lk;
      var lp = fitPx(c, '개선 사항 26건', f * 1.05, 9, gx0 - w * 0.09, 700);
      label(c, '개선 사항 26건', gx0 - w * 0.04, (dy0 + dy1) / 2, lp, p.n800, 'right', 'middle', 700);
    }
    c.globalAlpha = 1;
  }

  /* C. Launch timeline: the user service lane runs from 2026.03, the
     admin lane joins at 2026.10 and ends in a gold mark at 2026.12.11;
     afterwards the user lane keeps a pulse running (운영 중). */

  function sceneLaunch(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.045, 10, 12.5);
    var CYCLE = 12, lt = t % CYCLE;
    var A = cycleAlpha(lt, CYCLE, 0.9);
    c.globalAlpha = A;

    var xa = w * 0.08, xb = w * 0.9;
    var M0 = 3, M1 = 12.9;
    var X = function (m) { return lerp(xa, xb, (m - M0) / (M1 - M0)); };
    var mOct = 10, mOpen = 12 + 10 / 31, mNow = M1;
    var yU = h * 0.3, yA = h * 0.56, yAx = h * 0.8;
    var lw = clamp(s * 0.022, 3, 6);

    // Playhead sweeps Mar → end over 6 s.
    var head = lerp(M0, mNow, easeInOut(prog(lt, 0.4, 6)));

    // Axis and the three dated ticks.
    c.strokeStyle = p.n400;
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(xa, yAx + 0.5); c.lineTo(xb, yAx + 0.5); c.stroke();
    var ticks = [[M0, '2026.03'], [mOct, '2026.10'], [mOpen, '2026.12.11']];
    var fd = fitPx(c, '2026.12.11', f * 0.95, 8.5, (X(mOpen) - X(mOct)) * 1.05, 600);
    ticks.forEach(function (tk, ti) {
      var x = X(tk[0]);
      var reached = head >= tk[0] - 0.01;
      c.strokeStyle = reached ? p.n700 : p.n400;
      c.beginPath(); c.moveTo(x + 0.5, yAx - 4); c.lineTo(x + 0.5, yAx + 4); c.stroke();
      var al = ti === 0 ? 'left' : ti === 2 ? 'right' : 'center';
      if (ti === 2 && x + 30 < w * 0.97) al = 'center';
      label(c, tk[1], ti === 0 ? x - 2 : x, yAx + 8 + fd * 0.6, fd, reached ? p.n800 : p.n500, al, 'middle', 600);
    });

    // Faint vertical guides from each date up to the lanes.
    c.save(); c.setLineDash([2, 4]); c.strokeStyle = rgba(p.n500, 0.5);
    [mOct, mOpen].forEach(function (m) {
      if (head < m) return;
      c.beginPath(); c.moveTo(X(m) + 0.5, yU); c.lineTo(X(m) + 0.5, yAx - 5); c.stroke();
    });
    c.restore();

    // Lane labels.
    var fl = fitPx(c, '관리자 서비스', f, 9, X(mOct) - xa - lw * 1.3 - 10, 700);
    label(c, '사용자 서비스', xa, yU - lw - f * 0.9, fl, p.n800, 'left', 'middle', 700);
    if (head >= mOct) {
      c.globalAlpha = A * prog(lt, 0.4 + 6 * 0.62, 0.5);
      label(c, '관리자 서비스', X(mOct) - lw * 1.3 - 8, yA, fl, p.n800, 'right', 'middle', 700);
      c.globalAlpha = A;
    }

    // Tracks (unfilled), then the filled part up to the playhead.
    c.lineCap = 'butt';
    c.strokeStyle = p.n300;
    c.lineWidth = lw;
    c.beginPath(); c.moveTo(xa, yU); c.lineTo(xb, yU); c.stroke();
    c.beginPath(); c.moveTo(X(mOct), yA); c.lineTo(X(mOpen), yA); c.stroke();
    c.strokeStyle = p.accent;
    c.beginPath(); c.moveTo(xa, yU); c.lineTo(X(head), yU); c.stroke();
    if (head > mOct) {
      c.beginPath(); c.moveTo(X(mOct), yA); c.lineTo(X(Math.min(head, mOpen)), yA); c.stroke();
    }
    // Start nodes.
    [[xa, yU, head >= M0], [X(mOct), yA, head >= mOct]].forEach(function (n) {
      c.fillStyle = n[2] ? p.accent : p.bg;
      c.strokeStyle = n[2] ? p.accent : p.n500;
      c.lineWidth = 1.5;
      c.beginPath(); c.arc(n[0], n[1], lw * 1.3, 0, Math.PI * 2); c.fill(); c.stroke();
    });

    // Arrow head at the end of the user lane once the playhead is there.
    if (head >= mNow - 0.05) {
      c.fillStyle = p.accent;
      c.beginPath();
      c.moveTo(xb + lw * 2.4, yU); c.lineTo(xb - 1, yU - lw * 1.6); c.lineTo(xb - 1, yU + lw * 1.6);
      c.closePath(); c.fill();
    }

    // The open: a gold diamond with a ring that expands once.
    var openAt = 0.4 + 6 * easeInOutInv((mOpen - M0) / (mNow - M0));
    var ok = prog(lt, openAt, 0.35);
    if (ok > 0) {
      var ox = X(mOpen), r = lw * 2.4 * easeOut(ok);
      var ring = prog(lt, openAt, 1.1);
      if (ring < 1) {
        c.strokeStyle = rgba(p.gold, 0.8 * (1 - ring));
        c.lineWidth = 2;
        c.beginPath(); c.arc(ox, yA, lw * 2.4 + ring * s * 0.12, 0, Math.PI * 2); c.stroke();
      }
      c.fillStyle = p.gold;
      c.beginPath();
      c.moveTo(ox, yA - r); c.lineTo(ox + r, yA); c.lineTo(ox, yA + r); c.lineTo(ox - r, yA);
      c.closePath(); c.fill();
      c.globalAlpha = A * ok;
      var fo = fitPx(c, '상용 오픈', f, 9, w * 0.3, 700);
      var oxL = Math.min(ox, w * 0.97 - c.measureText('상용 오픈').width / 2);
      label(c, '상용 오픈', oxL, yA + r + f * 1.1, fo, p.n800, 'center', 'middle', 700);
      c.globalAlpha = A;
    }

    // 운영 중: pulses running along the user lane after the sweep.
    var opK = prog(lt, 6.5, 0.5);
    if (opK > 0) {
      for (var q = 0; q < 3; q++) {
        var u = ((lt - 6.5) * 0.22 + q / 3) % 1;
        var px = lerp(X(mOpen), xb, u);
        c.fillStyle = rgba(p.gold, opK * Math.sin(u * Math.PI));
        c.beginPath(); c.arc(px, yU, lw * 0.9, 0, Math.PI * 2); c.fill();
      }
      c.globalAlpha = A * opK;
      label(c, '운영 중', xb, yU + lw + f * 1.1, f, p.accent, 'right', 'middle', 700);
      c.globalAlpha = A;
    }
    c.globalAlpha = 1;
  }

  // Inverse of easeInOut on [0, 1], by bisection (used once per frame).
  function easeInOutInv(y) {
    var lo = 0, hi = 1;
    for (var i = 0; i < 18; i++) { var mid = (lo + hi) / 2; if (easeInOut(mid) < y) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  /* D. Architecture comparison: development knowledge goes down three
     branches (RAG, Wiki, 혼합), each is checked in turn; RAG and Wiki then
     fade back and only 혼합 carries on into the selected architecture. */

  var ARCH = ['RAG', 'Wiki', '혼합'];
  var ARCH_PICK = 2;

  function sceneArch(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.045, 10, 12.5);
    var CYCLE = 12, lt = t % CYCLE;
    var A = cycleAlpha(lt, CYCLE, 0.9);
    c.globalAlpha = A;

    var sx = w * 0.11, sy = h * 0.47;
    var cx = w * 0.47, cw = clamp(w * 0.24, 64, 130), ch = clamp(h * 0.17, 30, 48);
    var cys = [h * 0.17, h * 0.47, h * 0.77];
    var ex = w * 0.86, ey = sy;
    var node = clamp(s * 0.05, 9, 16);

    // Source: a small stack of documents.
    for (var d = 2; d >= 0; d--) {
      c.fillStyle = p.bg;
      c.strokeStyle = d ? p.n500 : p.n700;
      c.lineWidth = 1.3;
      c.fillRect(sx - node + d * 3, sy - node * 1.2 - d * 3, node * 2, node * 2.4);
      c.strokeRect(sx - node + d * 3 + 0.65, sy - node * 1.2 - d * 3 + 0.65, node * 2 - 1.3, node * 2.4 - 1.3);
    }
    c.fillStyle = p.n400;
    c.fillRect(sx - node * 0.6, sy - node * 0.5, node * 1.2, 1.5);
    c.fillRect(sx - node * 0.6, sy, node * 0.9, 1.5);
    var fs = fitPx(c, '개발 지식', f, 9, sx * 2 - 4, 600);
    label(c, '개발 지식', sx, sy + node * 1.2 + fs * 1.1, fs, p.n700, 'center', 'middle', 600);

    function branch(y0, y1, xA, xB) {
      c.beginPath();
      c.moveTo(xA, y0);
      c.bezierCurveTo(lerp(xA, xB, 0.5), y0, lerp(xA, xB, 0.5), y1, xB, y1);
    }
    function bez(y0, y1, xA, xB, k) {
      var mk = 1 - k, xm = lerp(xA, xB, 0.5);
      return [mk * mk * mk * xA + 3 * mk * mk * k * xm + 3 * mk * k * k * xm + k * k * k * xB,
              mk * mk * mk * y0 + 3 * mk * mk * k * y0 + 3 * mk * k * k * y1 + k * k * k * y1];
    }

    var merge = prog(lt, 6.6, 1.2);
    var sel = prog(lt, 7.8, 0.4);
    var drop = easeOut(prog(lt, 6.3, 0.6));

    cys.forEach(function (cy, i) {
      var picked = i === ARCH_PICK;
      // Candidates that were compared but not chosen fade back.
      var dim = picked ? 1 : 1 - 0.6 * drop;
      c.globalAlpha = A * dim;
      // Branch out.
      c.strokeStyle = p.n300;
      c.lineWidth = 1.5;
      branch(sy, cy, sx + node + 6, cx - cw / 2);
      c.stroke();
      // Pulse travelling out to the candidate.
      var pk = prog(lt, 0.6 + i * 0.35, 1.2);
      if (pk > 0 && pk < 1) {
        var q = bez(sy, cy, sx + node + 6, cx - cw / 2, easeInOut(pk));
        c.fillStyle = p.accent2;
        c.fillRect(q[0] - 3, q[1] - 3, 6, 6);
      }
      // Branch in to the selection: only the chosen one lights up.
      if (picked) {
        c.strokeStyle = merge > 0 ? rgba(p.accent, 0.35 + 0.65 * merge) : p.n300;
        c.lineWidth = merge > 0 ? 2.2 : 1.5;
      } else {
        c.save(); c.setLineDash([2, 4]);
        c.strokeStyle = p.n300;
      }
      branch(cy, ey, cx + cw / 2, ex - node - 4);
      c.stroke();
      if (!picked) c.restore();
      if (picked && merge > 0 && merge < 1) {
        var q2 = bez(cy, ey, cx + cw / 2, ex - node - 4, easeInOut(merge));
        c.fillStyle = p.accent;
        c.fillRect(q2[0] - 3, q2[1] - 3, 6, 6);
      }

      // Candidate card: checked in turn by a scanning frame.
      var arrive = prog(lt, 0.6 + i * 0.35 + 1.1, 0.3);
      var scanStart = 3.2 + i * 1.05;
      var scan = prog(lt, scanStart, 1.0);
      var inScan = lt >= scanStart && lt < scanStart + 1.0;
      var chosen = picked ? sel : 0;
      c.fillStyle = chosen > 0 ? p.a100 : arrive > 0 ? p.bg : p.n100;
      c.fillRect(cx - cw / 2, cy - ch / 2, cw, ch);
      c.strokeStyle = inScan || chosen > 0 ? p.accent : scan >= 1 ? p.n700 : p.n500;
      c.lineWidth = inScan || chosen > 0 ? 2 : 1.3;
      c.strokeRect(cx - cw / 2 + 0.65, cy - ch / 2 + 0.65, cw - 1.3, ch - 1.3);
      if (inScan) {
        c.fillStyle = rgba(p.accent, 0.1);
        c.fillRect(cx - cw / 2, cy - ch / 2, cw * easeOut(scan), ch);
      }
      var fc = fitPx(c, ARCH[i], f * 1.05, 9, cw * 0.55, 700);
      label(c, ARCH[i], cx - cw / 2 + 9, cy, fc, p.n800, 'left', 'middle', 700);
      // Three check rows on the right of the card.
      for (var r = 0; r < 3; r++) {
        var rk = prog(lt, scanStart + 0.15 + r * 0.25, 0.2);
        var rx = cx + cw / 2 - 10, ry = cy - ch * 0.28 + r * ch * 0.28;
        c.fillStyle = p.n300;
        c.fillRect(rx - cw * 0.3, ry - 1, cw * 0.22, 2);
        if (rk > 0) {
          c.strokeStyle = p.accent;
          c.lineWidth = 1.4;
          c.globalAlpha = A * dim * rk;
          check(c, rx - 2, ry, clamp(ch * 0.2, 5, 9));
          c.globalAlpha = A * dim;
        }
      }
      c.globalAlpha = A;
    });

    // The selected architecture.
    c.fillStyle = sel > 0 ? p.gold : p.bg;
    c.strokeStyle = sel > 0 ? p.gold : p.n500;
    c.lineWidth = 1.5;
    c.beginPath(); c.arc(ex, ey, node * (1 + 0.15 * Math.sin(sel * Math.PI)), 0, Math.PI * 2); c.fill(); c.stroke();
    if (sel > 0) {
      c.strokeStyle = p.bg;
      c.lineWidth = 2;
      c.globalAlpha = A * sel;
      check(c, ex, ey, node * 1.0);
    }
    c.globalAlpha = A * (0.45 + 0.55 * sel);
    var fe = fitPx(c, '아키텍처 선정', f, 9, (w - ex) * 2 - 6, 700);
    label(c, '아키텍처 선정', ex, ey + node + fe * 1.2, fe, p.n800, 'center', 'middle', 700);
    c.globalAlpha = 1;
  }

  /* E. Protection and quality: a scan masks parts of a document's lines,
     then a Golden Questions list is checked row by row. */

  var GUARD_LINES = [
    [[0, 0.9]], [[0, 0.3], [0.32, 0.6, 1], [0.62, 0.84]], [[0, 0.72]],
    [[0, 0.18], [0.2, 0.46, 1], [0.48, 0.9]], [[0, 0.55], [0.57, 0.8, 1]], [[0, 0.64]]
  ];

  function sceneGuard(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.045, 10, 12.5);
    var CYCLE = 11.5, lt = t % CYCLE;
    var A = cycleAlpha(lt, CYCLE, 0.9);
    c.globalAlpha = A;

    // Left: the document being masked.
    var dx = w * 0.05, dw = w * 0.46, dy = h * 0.2, dh = h * 0.72;
    var fm = fitPx(c, '민감정보 마스킹', f, 9, dw, 700);
    label(c, '민감정보 마스킹', dx, h * 0.1, fm, p.n800, 'left', 'middle', 700);
    c.fillStyle = p.bg;
    c.fillRect(dx, dy, dw, dh);
    c.strokeStyle = p.n400;
    c.lineWidth = 1;
    c.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
    var pad = clamp(dw * 0.08, 8, 16);
    var lx = dx + pad, lw = dw - pad * 2;
    var lh = (dh - pad * 2) / GUARD_LINES.length;
    var scanY = lerp(dy, dy + dh, easeInOut(prog(lt, 0.5, 3.4)));
    var scanning = lt > 0.5 && lt < 3.9;
    var barH = clamp(lh * 0.32, 4, 8);

    GUARD_LINES.forEach(function (segs, li) {
      var ly = dy + pad + lh * (li + 0.5);
      segs.forEach(function (sg) {
        var x0 = lx + sg[0] * lw, x1 = lx + sg[1] * lw;
        if (!sg[2]) {
          c.fillStyle = p.n400;
          c.fillRect(x0, ly - 1, x1 - x0, 2);
          return;
        }
        // A sensitive span: text first, then a mask sliding across it.
        var mk = scanY > ly ? easeOut(prog(lt, 0.5 + 3.4 * ((ly - dy) / dh) * 0.85, 0.45)) : 0;
        c.fillStyle = p.gold;
        c.fillRect(x0, ly - 1, x1 - x0, 2);
        if (mk > 0) {
          c.fillStyle = p.n800;
          c.fillRect(x0 - 1, ly - barH / 2, (x1 - x0 + 2) * mk, barH);
        }
      });
    });
    if (scanning) {
      c.strokeStyle = rgba(p.accent, 0.8);
      c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(dx + 2, scanY); c.lineTo(dx + dw - 2, scanY); c.stroke();
      c.fillStyle = rgba(p.accent, 0.08);
      c.fillRect(dx + 1, Math.max(dy + 1, scanY - lh), dw - 2, Math.min(lh, scanY - dy - 1));
    }

    // Right: the Golden Questions list.
    var gx = w * 0.57, gw = w * 0.38;
    var fg = fitPx(c, 'Golden Questions', f, 9, gw, 700);
    label(c, 'Golden Questions', gx, h * 0.1, fg, p.n800, 'left', 'middle', 700);
    var rows = 5, rh = dh / rows;
    var box = clamp(rh * 0.42, 10, 18);
    for (var r = 0; r < rows; r++) {
      var ry = dy + rh * (r + 0.5);
      var ck = prog(lt, 4.2 + r * 0.55, 0.3);
      c.fillStyle = ck > 0 ? p.a100 : p.bg;
      c.fillRect(gx, ry - box / 2, box, box);
      c.strokeStyle = ck > 0 ? p.accent : p.n500;
      c.lineWidth = 1.3;
      c.strokeRect(gx + 0.65, ry - box / 2 + 0.65, box - 1.3, box - 1.3);
      if (ck > 0) {
        c.strokeStyle = p.accent;
        c.lineWidth = 2;
        c.globalAlpha = A * ck;
        check(c, gx + box / 2, ry, box * 0.7);
        c.globalAlpha = A;
      }
      c.fillStyle = ck >= 1 ? p.n600 : p.n400;
      c.fillRect(gx + box + 8, ry - 1, (gw - box - 8) * (0.55 + hash(r * 11) * 0.45), 2);
    }
    // A thin rule ties the finished list together.
    var done = prog(lt, 4.2 + rows * 0.55 + 0.2, 0.5);
    if (done > 0) {
      c.fillStyle = p.accent;
      c.fillRect(gx - 8, dy, 3, dh * easeOut(done));
    }
    c.globalAlpha = 1;
  }

  /* F. Pilot then wider use: fourteen dots (two weeks) light up in the
     pilot project, then travel over to 아이리플랫 and settle there. */

  function sceneSpread(c, w, h, t, p) {
    var s = Math.min(w, h);
    var f = clamp(s * 0.045, 10, 12.5);
    var CYCLE = 12, lt = t % CYCLE;
    var A = cycleAlpha(lt, CYCLE, 0.9);
    c.globalAlpha = A;

    var R = Math.min(w * 0.19, h * 0.27);
    var ax = w * 0.26, bx = w * 0.76, cy = h * 0.47;
    var dr = clamp(R * 0.07, 2.6, 5);

    // Pilot dots: 7 × 2 grid inside the left circle.
    function pilotXY(i) {
      var col = i % 7, row = Math.floor(i / 7);
      var gw = R * 1.3;
      return [ax - gw / 2 + col * gw / 6, cy - R * 0.14 + row * R * 0.28];
    }
    // Destination dots: a small sunflower inside the right circle.
    function destXY(i) {
      var a = i * 2.39996, rr = R * 0.72 * Math.sqrt((i + 0.6) / 14);
      return [bx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
    }

    var dest = prog(lt, 5.2, 0.4);
    // Circles.
    [[ax, true], [bx, false]].forEach(function (cc) {
      var on = cc[1] ? prog(lt, 0.4, 0.4) : dest;
      c.fillStyle = p.bg;
      c.beginPath(); c.arc(cc[0], cy, R, 0, Math.PI * 2); c.fill();
      c.strokeStyle = on > 0.5 ? p.accent : p.n500;
      c.lineWidth = 1.5;
      if (!cc[1] && on < 0.5) { c.save(); c.setLineDash([3, 4]); }
      c.beginPath(); c.arc(cc[0], cy, R, 0, Math.PI * 2); c.stroke();
      if (!cc[1] && on < 0.5) c.restore();
    });

    // The arc between them, and its label.
    var midX = (ax + bx) / 2, arcY = cy - R * 1.05;
    var peakY = (2 * (cy - R * 0.72) + 2 * (arcY - R * 0.35)) / 4;
    c.save(); c.setLineDash([3, 5]);
    c.strokeStyle = p.n400;
    c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(ax + R * 0.7, cy - R * 0.72); c.quadraticCurveTo(midX, arcY - R * 0.35, bx - R * 0.7, cy - R * 0.72); c.stroke();
    c.restore();
    var fx = fitPx(c, '적용 확대', f, 9, (bx - ax) * 0.6, 700);
    c.globalAlpha = A * (0.4 + 0.6 * dest);
    label(c, '적용 확대', midX, peakY - 6, fx, dest > 0 ? p.accent : p.n600, 'center', 'bottom', 700);
    c.globalAlpha = A;

    // Day dots fill one by one, then each crosses over.
    for (var i = 0; i < 14; i++) {
      var on = prog(lt, 0.8 + i * 0.28, 0.2);
      var a = pilotXY(i);
      c.fillStyle = on > 0 ? p.accent : p.n300;
      c.beginPath(); c.arc(a[0], a[1], dr, 0, Math.PI * 2); c.fill();
      var mk = prog(lt, 5.4 + i * 0.16, 1.1);
      if (mk > 0) {
        var b = destXY(i), k = easeInOut(mk), mk1 = 1 - k;
        var hx = midX, hy = arcY - R * 0.35;
        var px = mk1 * mk1 * a[0] + 2 * mk1 * k * hx + k * k * b[0];
        var py = mk1 * mk1 * a[1] + 2 * mk1 * k * hy + k * k * b[1];
        c.fillStyle = mk < 1 ? p.gold : p.accent;
        c.beginPath(); c.arc(px, py, dr, 0, Math.PI * 2); c.fill();
      }
    }

    // Labels under each circle.
    var maxL = Math.min(ax, midX - ax) * 2 - 6;
    var fp = fitPx(c, '키워드 트렌드 분석 SaaS', f, 8.5, maxL, 700);
    label(c, '키워드 트렌드 분석 SaaS', ax, cy + R + fp * 1.2, fp, p.n800, 'center', 'middle', 700);
    var lp = prog(lt, 0.8 + 14 * 0.28, 0.4);
    c.globalAlpha = A * (0.45 + 0.55 * lp);
    var f2 = fitPx(c, '2주 시범 운영', f * 0.95, 8.5, maxL, 600);
    label(c, '2주 시범 운영', ax, cy + R + fp * 1.2 + f2 * 1.45, f2, lp > 0 ? p.accent : p.n600, 'center', 'middle', 600);
    c.globalAlpha = A * (0.45 + 0.55 * dest);
    label(c, '아이리플랫', bx, cy + R + fp * 1.2, fitPx(c, '아이리플랫', f, 8.5, maxL, 700), p.n800, 'center', 'middle', 700);
    c.globalAlpha = 1;
  }

  // `start`: where the clock begins the first time the motif plays, for
  // scenes that tell a story from the beginning. `still` is the reduced-
  // motion frame and the frame shown before a motif has played.
  var SCENES = {
    sentiment: { draw: sceneSentiment, still: 9.6 },
    wiki: { draw: sceneWiki, still: 7.6 },
    rules: { draw: sceneRules, still: 2.3 },
    chat: { draw: sceneChat, still: 9.5 },
    escape: { draw: sceneEscape, still: 7.5 },
    digest: { draw: sceneDigest, still: 10.5, start: 0 },
    system: { draw: sceneSystem, still: 8.5, start: 0 },
    launch: { draw: sceneLaunch, still: 9.5, start: 0 },
    arch: { draw: sceneArch, still: 9.5, start: 0 },
    guard: { draw: sceneGuard, still: 8.5, start: 0 },
    spread: { draw: sceneSpread, still: 9.5, start: 0 }
  };

  /* ── Engine ──────────────────────────────────────────────────────────── */

  var palette = readPalette();
  var items = [];

  function size(item) {
    var rect = item.el.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    item.w = rect.width;
    item.h = rect.height;
    item.dpr = dpr;
    var cw = Math.max(1, Math.round(rect.width * dpr)), ch = Math.max(1, Math.round(rect.height * dpr));
    if (item.canvas.width !== cw || item.canvas.height !== ch) {
      item.canvas.width = cw;
      item.canvas.height = ch;
    }
  }

  function paint(item) {
    if (!item.w || !item.h) return;
    var c = item.ctx;
    c.setTransform(item.dpr, 0, 0, item.dpr, 0, 0);
    c.clearRect(0, 0, item.w, item.h);
    c.save();
    var t = reduce.matches || !item.played ? item.scene.still : item.clock;
    item.scene.draw(c, item.w, item.h, t, palette);
    c.restore();
  }

  els.forEach(function (el) {
    var scene = SCENES[el.getAttribute('data-motif')];
    if (!scene) return;
    var canvas = el.querySelector('canvas') || el.appendChild(document.createElement('canvas'));
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var item = { el: el, canvas: canvas, ctx: ctx, scene: scene, clock: scene.still, played: false, visible: false, w: 0, h: 0, dpr: 1 };
    items.push(item);
    size(item);
  });

  var raf = 0, last = 0;

  function frame(now) {
    raf = 0;
    var dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    // Phones and tablets run at about 30 fps, everything else at most 60:
    // high-refresh screens gain nothing at this pace of motion.
    if (dt && dt < (coarse.matches ? 1 / 32 : 1 / 64)) { raf = requestAnimationFrame(frame); return; }
    last = now;
    // One moving motif per screen: of those on screen, the one showing the
    // most of itself plays; the rest hold the frame they had.
    var item = pickActive();
    if (item) {
      if (!item.played) {
        item.played = true;
        item.clock = item.scene.start != null ? item.scene.start : item.scene.still;
      } else {
        item.clock += dt;
      }
      paint(item);
    }
    // Keep ticking while anything is near the viewport (an item inside the
    // observer's margin is "visible" but shows nothing yet).
    if (items.some(function (i) { return i.visible; })) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  function pickActive() {
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var best = null, bestShown = 0, bestDist = Infinity;
    items.forEach(function (item) {
      if (!item.visible) return;
      var r = item.el.getBoundingClientRect();
      var shown = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)) / (r.height || 1);
      var dist = Math.abs((r.top + r.bottom) / 2 - vh / 2);
      if (shown > bestShown + 0.05 || (Math.abs(shown - bestShown) <= 0.05 && dist < bestDist)) {
        best = item; bestShown = shown; bestDist = dist;
      }
    });
    return bestShown > 0 ? best : null;
  }

  function kick() {
    if (reduce.matches || document.hidden || raf) return;
    if (items.some(function (i) { return i.visible; })) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  function repaintAll() { items.forEach(function (item) { size(item); paint(item); }); }

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var item = items.filter(function (i) { return i.el === entry.target; })[0];
        if (!item) return;
        item.visible = entry.isIntersecting;
        if (item.visible) paint(item);
      });
      kick();
    }, { rootMargin: '60px 0px' });
    items.forEach(function (item) { io.observe(item.el); });
  } else {
    items.forEach(function (item) { item.visible = true; });
    kick();
  }

  if ('ResizeObserver' in window) {
    var ro = new ResizeObserver(function (entries) {
      entries.forEach(function (entry) {
        var item = items.filter(function (i) { return i.el === entry.target; })[0];
        if (item) { size(item); paint(item); }
      });
    });
    items.forEach(function (item) { ro.observe(item.el); });
  } else {
    window.addEventListener('resize', repaintAll);
  }

  // Theme toggle flips data-theme on <html>: re-read the tokens.
  new MutationObserver(function () {
    palette = readPalette();
    repaintAll();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  var onReduce = function () {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    repaintAll();
    kick();
  };
  if (reduce.addEventListener) reduce.addEventListener('change', onReduce);
  else if (reduce.addListener) reduce.addListener(onReduce);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (raf) { cancelAnimationFrame(raf); raf = 0; } }
    else kick();
  });

  // Labels are drawn with the web font; repaint once it has arrived.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(repaintAll);
  repaintAll();
})();
