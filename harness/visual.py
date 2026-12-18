"""Headless render checks and screenshots at 1440px and 390px (system Chrome)."""

import contextlib
import socket
import subprocess
import sys
import time
from collections import Counter

import lib

VIEWPORTS = {"desktop": (1440, 900), "mobile": (390, 844)}

PROBE = r"""
() => {
  const W = window.innerWidth;
  const out = [];
  const de = document.documentElement;
  if (de.scrollWidth > W + 1) out.push('page scrolls horizontally: ' + de.scrollWidth + 'px');
  const clipped = el => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true;
    }
    return false;
  };
  const sel = 'h1,h2,h3,p,td,th,li,figcaption,.btn,.stat__value,.metric__value,.hero-metric__value,.factbar span';
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if ((r.right > W + 1 || r.left < -1) && !clipped(el)) out.push('off-screen ' + el.tagName.toLowerCase() + '.' + (el.className || ''));
    else if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'visible' && el.tagName !== 'TD')
      out.push('text overflow ' + el.tagName.toLowerCase() + '.' + (el.className || ''));
  }
  return out;
}
"""


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@contextlib.contextmanager
def server(root=None):
    port = free_port()
    proc = subprocess.Popen([sys.executable, str(lib.ROOT / "devserver.py"), str(port)],
                            cwd=root or lib.ROOT,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}/"
    for _ in range(50):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                break
        except OSError:
            time.sleep(0.1)
    try:
        yield url
    finally:
        proc.terminate()


def _browser(p):
    for ch in ("chrome", "msedge", None):
        try:
            return p.chromium.launch(channel=ch) if ch else p.chromium.launch()
        except Exception:
            continue
    raise RuntimeError("no headless chromium/chrome/edge available")


def capture(url, pages, outdir, full=True):
    """Screenshot each page at both viewports; return {page: {vp: [problems]}}."""
    from playwright.sync_api import sync_playwright

    outdir.mkdir(parents=True, exist_ok=True)
    result = {}
    with sync_playwright() as p:
        b = _browser(p)
        for page in pages:
            result[page] = {}
            for vp, (w, h) in VIEWPORTS.items():
                ctx = b.new_context(viewport={"width": w, "height": h}, reduced_motion="reduce",
                                    color_scheme="light")
                pg = ctx.new_page()
                errors = []
                pg.on("pageerror", lambda e: errors.append(f"js error: {e}"))
                pg.goto(url + page, wait_until="networkidle")
                pg.wait_for_timeout(400)
                probs = pg.evaluate(PROBE) + errors
                pg.screenshot(path=str(outdir / f"{page[:-5]}-{vp}.jpg"), full_page=full,
                              type="jpeg", quality=60)
                result[page][vp] = probs
                ctx.close()
        b.close()
    return result


def compare(before, after):
    problems = []
    for vp, probs in after.items():
        new = Counter(probs) - Counter(before.get(vp, []))
        if new:
            problems.append(f"{vp}: {list(new.elements())[:5]}")
    return problems
