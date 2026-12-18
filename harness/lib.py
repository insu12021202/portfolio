"""Shared helpers: page list, text/outline extraction, fact tokens.

The reviewer only ever sees `outline()` output: headings, body text and
section order. CSS, JS, SVG and images are stripped to save tokens.
"""

import hashlib
import json
import os
import re
import sys
import unicodedata
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HARNESS = ROOT / "harness"
RUNS = HARNESS / "runs"

PAGES = [
    "index.html",
    "work-01-inova.html",
    "work-02-ai-workflow.html",
    "work-03-ux-ai-hub.html",
    "work-04-campaign-report.html",
    "work-05-keyword-saas.html",
    "work-06-team-llm-wiki.html",
]


BANNED_HASHES = HARNESS / "banned.sha256"
BANNED_LOCAL = HARNESS / "banned.local.txt"  # gitignored, optional


def _h(word):
    return hashlib.sha256(unicodedata.normalize("NFC", word).encode("utf-8")).hexdigest()


def _local_words():
    words = [w.strip() for w in os.environ.get("PORTFOLIO_BANNED_WORDS", "").split(",")]
    if BANNED_LOCAL.exists():
        words += [l.strip() for l in BANNED_LOCAL.read_text(encoding="utf-8").splitlines()
                  if l.strip() and not l.startswith("#")]
    return [w for w in words if w]


def banned_hashes():
    """{(length, sha256)} of banned words. The words themselves never live in the repo.

    Source: harness/banned.sha256 (committed hashes) plus any words from
    PORTFOLIO_BANNED_WORDS / harness/banned.local.txt. Raises if the list is empty,
    so the guard fails closed.
    """
    out = set()
    if BANNED_HASHES.exists():
        for line in BANNED_HASHES.read_text(encoding="utf-8").splitlines():
            parts = line.split("#", 1)[0].split()
            if len(parts) == 2:
                out.add((int(parts[0]), parts[1].lower()))
    out |= {(len(unicodedata.normalize("NFC", w)), _h(w)) for w in _local_words()}
    if not out:
        raise RuntimeError("banned word list is empty: harness/banned.sha256 missing or empty")
    return out


def find_banned(text):
    """Return the hashes of banned words found in text (also with whitespace removed)."""
    hashes = banned_hashes()
    text = unicodedata.normalize("NFC", text)
    hits = set()
    for t in (text, re.sub(r"\s+", "", text)):
        for length in {n for n, _ in hashes}:
            for i in range(len(t) - length + 1):
                hv = _h(t[i:i + length])
                if (length, hv) in hashes:
                    hits.add(hv[:12])
    return sorted(hits)


SKIP_TAGS = {"script", "style", "svg", "head", "noscript", "template"}
VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "source", "track", "wbr",
}
BLOCK_TAGS = {
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "tr", "figcaption",
    "blockquote", "dt", "dd", "caption", "a", "div", "span", "td", "th",
}
HEADINGS = {"h1": 0, "h2": 1, "h3": 2, "h4": 3}


def read(page, root=None):
    return ((root or ROOT) / page).read_text(encoding="utf-8")


class _Outline(HTMLParser):
    """Collects text runs tagged with the nearest heading level/role."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = 0
        self.stack = []
        self.lines = []
        self.buf = []
        self.level = 0
        self.title = ""
        self.meta_desc = ""
        self._in_title = False

    def _flush(self):
        text = re.sub(r"\s+", " ", "".join(self.buf)).strip()
        self.buf = []
        if not text:
            return
        tag, cls = self._role()
        indent = "  " * self.level
        if tag in HEADINGS:
            self.level = HEADINGS[tag] + 1
            indent = "  " * HEADINGS[tag]
            self.lines.append(f"{indent}[{tag}] {text}")
        else:
            label = tag + (("." + cls) if cls else "")
            self.lines.append(f"{indent}[{label}] {text}")

    def _role(self):
        for tag, attrs in reversed(self.stack):
            if tag in BLOCK_TAGS or tag in HEADINGS:
                cls = (attrs.get("class") or "").split()
                return tag, (cls[0] if cls else "")
        return "text", ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "title":
            self._in_title = True
        if tag == "meta" and a.get("name") == "description":
            self.meta_desc = a.get("content", "")
        if tag in SKIP_TAGS:
            if tag != "head":
                self.skip += 1
            return
        if self.skip:
            return
        if tag == "br":
            self.buf.append(" / ")
            return
        if tag in VOID_TAGS:
            if tag == "img":
                self._flush()
                self.lines.append("  " * self.level + "[이미지]")
            return
        cls = a.get("class") or ""
        if "motif" in cls.split():
            self._flush()
            self.lines.append("  " * self.level + "[그래픽]")
        if tag in BLOCK_TAGS or tag in HEADINGS:
            self._flush()
        self.stack.append((tag, a))

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        if tag in SKIP_TAGS:
            if tag != "head":
                self.skip = max(0, self.skip - 1)
            return
        if self.skip or tag in VOID_TAGS:
            return
        if tag in BLOCK_TAGS or tag in HEADINGS:
            self._flush()
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        if self._in_title:
            self.title += data
            return
        if self.skip:
            return
        self.buf.append(data)


def outline(html):
    p = _Outline()
    p.feed(html)
    p._flush()
    head = [f"[title] {p.title.strip()}", f"[meta description] {p.meta_desc}"]
    # drop chrome that is identical on every page
    body = [l for l in p.lines if l.strip() not in {"[button.lightbox__close] 닫기 ESC"}]
    return "\n".join(head + body)


def plain_text(html):
    """All human-visible text incl. title/meta/alt/captions, whitespace-collapsed."""
    parts = []

    class P(HTMLParser):
        skip = 0

        def handle_starttag(self, tag, attrs):
            a = dict(attrs)
            if tag in ("script", "style", "svg"):
                self.skip += 1
            for k in ("alt", "content", "data-cap", "aria-label", "title"):
                if a.get(k):
                    parts.append(a[k])

        def handle_endtag(self, tag):
            if tag in ("script", "style", "svg"):
                self.skip = max(0, self.skip - 1)

        def handle_data(self, data):
            if not self.skip:
                parts.append(data)

    P(convert_charrefs=True).feed(html)
    return re.sub(r"\s+", " ", " ".join(parts))


def normalize_dates(text):
    text = re.sub(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일",
                  lambda m: f"{m[1]}.{int(m[2]):02d}.{int(m[3]):02d}", text)
    text = re.sub(r"(\d{4})년\s*(\d{1,2})월",
                  lambda m: f"{m[1]}.{int(m[2]):02d}", text)
    text = re.sub(r"(\d{4})-(\d{2})-(\d{2})", r"\1.\2.\3", text)
    return text


UNIT = r"(?:건|개|명|시간|주|%|년|월|일|배|분|초|회|종|만|천|억|원|차|단계|가지|팀|위|곳|줄)"
FACT_RE = re.compile(r"(?:약\s?)?\d+(?:[.,:]\d+)*(?:" + UNIT + r"(?!포|발|선|용))?")
UNIT_RE = re.compile(r"\d+(?:[.,:]\d+)*" + UNIT + r"(?!포|발|선|용)")
NUM_RE = re.compile(r"\d+(?:[.,:]\d+)*")


def fact_tokens(text):
    """Number-bearing facts worth pinning: has a unit, is a date/decimal, or >= 3 digits."""
    text = normalize_dates(text)
    out = set()
    for m in FACT_RE.finditer(text):
        tok = re.sub(r"\s+", " ", m.group(0)).strip()
        if tok == "12021202" or re.fullmatch(r"\d{1,2}", tok):
            continue  # e-mail handle, section numbers
        out.add(tok)
    return out


def unit_tokens(text):
    """Every number+unit token, e.g. '26건', '약' stripped. Used to block new quantities."""
    return {m.group(0) for m in UNIT_RE.finditer(normalize_dates(text))}


def number_components(text):
    text = normalize_dates(text)
    comps = set()
    for m in NUM_RE.finditer(text):
        comps.add(m.group(0))
        comps.update(re.split(r"[.,:]", m.group(0)))
    return comps


def load_facts():
    """Parse ```facts blocks from facts.md -> {page: [literal, ...]}."""
    md = (HARNESS / "facts.md").read_text(encoding="utf-8")
    facts = {}
    for m in re.finditer(r"^### (\S+)\n+```facts\n(.*?)```", md, re.S | re.M):
        facts[m[1]] = [l.strip() for l in m[2].splitlines() if l.strip()]
    return facts


def load_approvals():
    """```approve lines in decisions.md: `<issue-id> | allow: tag.class, tag, ...`.

    An approved major issue is written once by the loop. `allow` lists element
    signatures (tag or tag.class) the guard lets that page drop or re-use, so
    sections can be merged; every other element must survive unchanged.
    """
    md = (HARNESS / "decisions.md").read_text(encoding="utf-8")
    out = []
    for m in re.finditer(r"```approve\n(.*?)```", md, re.S):
        for line in m[1].splitlines():
            if not line.strip():
                continue
            iid, _, rest = line.partition("|")
            allow = rest.split("allow:", 1)[1] if "allow:" in rest else ""
            out.append({"id": iid.strip(),
                        "allow": [a.strip() for a in allow.split(",") if a.strip()]})
    return out


def dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")


def load(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


if __name__ == "__main__" and sys.argv[1:2] == ["hash"]:
    # print hash lines for local banned words (never prints the words)
    for w in _local_words():
        print(len(unicodedata.normalize("NFC", w)), _h(w))
