"""Guards run after the writer. A page that fails any check is reverted.

Checks per changed page:
  files     only the 7 page files (and harness/runs/) may change; anything else is
            reverted, new files outside harness/runs/ are removed
  html      tag balance no worse than before; same element skeleton (writer may
            reorder elements and edit text, not add/remove/restyle them)
  facts     every line of the page's ```facts block still appears on that page
  banned    no banned word in visible text or raw HTML (sha256 match, harness/banned.sha256)
  numbers   no number fragment and no number+unit token the original site lacked
  visual    1440px and 390px headless render: no new horizontal overflow or JS errors
"""

import subprocess
import sys
from collections import Counter
from html.parser import HTMLParser

import lib

INLINE_OK = {"br", "strong", "em", "b", "i"}
SIG_ATTRS = ("class", "id", "href", "src", "data-motif", "data-label", "data-lightbox",
             "rel", "target", "type", "role", "name", "property", "charset", "lang",
             "hidden", "loading", "aria-hidden", "aria-controls", "for")


def git(*args, check=True):
    r = subprocess.run(["git", *args], cwd=lib.ROOT, capture_output=True, text=True,
                       encoding="utf-8")
    if check and r.returncode:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr}")
    return r.stdout


def show(rev, page):
    return git("show", f"{rev}:{page}")


class Skeleton(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.elems = Counter()
        self.p_classes = set()
        self.code = []
        self.errors = 0
        self.stack = []
        self._code = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("script", "style"):
            self._code += 1
        if tag not in lib.VOID_TAGS:
            self.stack.append(tag)
        if tag in INLINE_OK:
            return
        sig = (tag,) + tuple((k, a.get(k)) for k in SIG_ATTRS if k in a)
        if tag in ("p", "li"):
            self.p_classes.add(sig)
        else:
            self.elems[sig] += 1

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in lib.VOID_TAGS and self.stack and self.stack[-1] == tag:
            self.stack.pop()

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self._code = max(0, self._code - 1)
        if tag in lib.VOID_TAGS:
            return
        if tag in self.stack:
            while self.stack and self.stack[-1] != tag:
                self.stack.pop()
                self.errors += 1  # implicitly closed / unclosed
            self.stack.pop()
        else:
            self.errors += 1  # stray end tag

    def handle_data(self, data):
        if self._code:
            self.code.append(data)

    def close(self):
        super().close()
        self.errors += len(self.stack)


def skeleton(html):
    s = Skeleton()
    s.feed(html)
    s.close()
    return s


def _allowed(sig, allow):
    cls = (dict(sig[1:]).get("class") or "").split()
    names = {sig[0]} | ({sig[0] + "." + cls[0]} if cls else set())
    return bool(names & set(allow))


def check_html(before, after, allow=()):
    """allow: element signatures (tag / tag.firstclass) an owner-approved change may drop,
    or add again only if the same signature already existed on the page."""
    b, a = skeleton(before), skeleton(after)
    problems = []
    if a.errors > b.errors:
        problems.append(f"tag balance errors {b.errors} -> {a.errors}")
    added = a.elems - b.elems
    removed = b.elems - a.elems
    if allow:
        added = Counter({s: c for s, c in added.items() if not (_allowed(s, allow) and s in b.elems)})
        removed = Counter({s: c for s, c in removed.items() if not _allowed(s, allow)})
    if added or removed:
        problems.append(f"element skeleton changed: added={list(added)[:4]} removed={list(removed)[:4]}")
    if not a.p_classes <= b.p_classes:
        problems.append(f"new p/li signature: {list(a.p_classes - b.p_classes)[:4]}")
    if "".join(a.code) != "".join(b.code):
        problems.append("inline script/style changed")
    return problems


def check_facts(page, after_text, facts):
    norm = lib.normalize_dates(after_text)
    return [f"fact missing: {f}" for f in facts.get(page, []) if lib.normalize_dates(f) not in norm]


def check_banned(*texts):
    """Hash-based; reports only hash prefixes so logs never contain the word."""
    try:
        hits = sorted({h for t in texts for h in lib.find_banned(t)})
    except RuntimeError as e:
        return [f"banned word check unavailable: {e}"]
    return [f"banned word (sha256 {h}…)" for h in hits]


def check_numbers(after_text, allowed):
    """allowed = (number fragments, number+unit tokens) of the original site."""
    frags, units = allowed
    problems = []
    new = sorted(lib.number_components(after_text) - frags)
    if new:
        problems.append(f"new number(s): {new}")
    new_u = sorted(lib.unit_tokens(after_text) - units)
    if new_u:
        problems.append(f"new quantity token(s): {new_u}")
    return problems


def site_numbers(rev):
    frags, units = set(), set()
    for p in lib.PAGES:
        t = lib.plain_text(show(rev, p))
        frags |= lib.number_components(t)
        units |= lib.unit_tokens(t)
    return frags, units


def changed_files(base):
    tracked = [l for l in git("diff", "--name-only", base).splitlines() if l]
    untracked = [l for l in git("ls-files", "--others", "--exclude-standard").splitlines() if l]
    return tracked, untracked


def revert(base, path):
    git("checkout", base, "--", path)


def run(base, rdir, visual_before, server_url, allowed_numbers, allow=None, targets=None):
    """Return guard report dict. Reverts failing pages/files in place.

    Assumes the harness itself is committed: anything outside the page files
    and harness/runs/ that differs from `base` is treated as a writer mistake.
    """
    import visual

    facts = lib.load_facts()
    report = {"base": base, "pages": {}, "reverted_files": [], "removed_untracked": []}
    tracked, untracked = changed_files(base)
    for f in tracked:
        if f not in lib.PAGES and not f.startswith("harness/runs"):
            revert(base, f)
            report["reverted_files"].append(f)
    for f in untracked:
        if not f.startswith("harness/runs"):
            (lib.ROOT / f).unlink(missing_ok=True)
            report["removed_untracked"].append(f)

    pages = [p for p in tracked if p in lib.PAGES]
    allowed_pages = set(targets or lib.PAGES) | set(allow or {})
    for p in [p for p in pages if p not in allowed_pages]:
        revert(base, p)
        report["pages"][p] = {"ok": False, "problems": ["page is not a target of this run"]}
    pages = [p for p in pages if p in allowed_pages]
    shots_after = visual.capture(server_url, pages, rdir / "shots" / "after") if pages else {}
    for page in pages:
        before = show(base, page)
        after = lib.read(page)
        text = lib.plain_text(after)
        problems = []
        problems += check_html(before, after, (allow or {}).get(page, ()))
        problems += check_facts(page, text, facts)
        problems += check_banned(text, after)
        problems += check_numbers(text, allowed_numbers)
        problems += visual.compare(visual_before.get(page, {}), shots_after.get(page, {}))
        ok = not problems
        if not ok:
            revert(base, page)
        report["pages"][page] = {"ok": ok, "problems": problems}
    return report


if __name__ == "__main__":
    # self-check: every page should pass against itself
    base = sys.argv[1] if len(sys.argv) > 1 else "HEAD"
    facts = lib.load_facts()
    nums = site_numbers(base)
    for p in lib.PAGES:
        h = lib.read(p)
        t = lib.plain_text(h)
        print(p, check_html(show(base, p), h), check_facts(p, t, facts), check_banned(t),
              check_numbers(t, nums))
