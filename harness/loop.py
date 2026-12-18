"""Review -> stop check -> write -> guard -> commit, up to MAX_ROUNDS.

Every phase writes its output under harness/runs/NN/ before moving on, so a
re-run skips what is already done and resumes at the same round/phase.

Exit codes: 0 finished, 75 usage limit hit (re-run after reset), 1 error.
"""

import argparse
import datetime
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import lib
import guard
import visual

MODEL = "gpt-6.3-astra"
REVIEW_EFFORT = "medium"
WRITE_EFFORT = "low"
MAX_ROUNDS = 4
TOP_N = 5
LIMIT_MARKERS = ("usage limit", "rate limit", "rate_limit", "429", "hit your limit",
                 "quota", "too many requests")
EXIT_LIMIT = 75
SITE_ORDER = ["index.html", "work-02-ai-workflow.html", "work-05-keyword-saas.html",
              "work-06-team-llm-wiki.html", "work-03-ux-ai-hub.html", "work-01-inova.html",
              "work-04-campaign-report.html"]
TRAILER = "\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"

STATE = lib.RUNS / "state.json"
TARGETS = list(lib.PAGES)  # pages this run reviews and writes (--pages)


class UsageLimit(Exception):
    pass


def log(msg):
    print(f"[{datetime.datetime.now():%H:%M:%S}] {msg}", flush=True)


def git(*a):
    return guard.git(*a)


def tmpl(name, **kw):
    s = (lib.HARNESS / "prompts" / name).read_text(encoding="utf-8")
    for k, v in kw.items():
        s = s.replace("{{" + k + "}}", v)
    return s


def context():
    return dict(
        RUBRIC=(lib.HARNESS / "rubric.md").read_text(encoding="utf-8"),
        FACTS=(lib.HARNESS / "facts.md").read_text(encoding="utf-8"),
        DECISIONS=(lib.HARNESS / "decisions.md").read_text(encoding="utf-8"),
    )


def codex(prompt, schema, out, effort, sandbox, cwd, usage_log, label):
    """One fresh, ephemeral codex session. Returns parsed JSON of the final message.

    --ignore-user-config keeps the call lean and predictable: no fast/priority
    service tier, no plugins, hooks or MCP servers. Web search is disabled.
    """
    cmd = [
        "codex", "exec",
        "-m", MODEL,
        "-c", f"model_reasoning_effort={effort}",
        "-c", "web_search=disabled",
        "-c", "approval_policy=never",
        "-c", "windows.sandbox=elevated",
        "-s", sandbox,
        "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check",
        "--json",
        "--output-schema", str(lib.HARNESS / "schemas" / schema),
        "-o", str(out),
        "-C", str(cwd),
        "-",
    ]
    Path(out).unlink(missing_ok=True)
    r = subprocess.run(cmd, input=prompt, capture_output=True, text=True, encoding="utf-8",
                       errors="replace", shell=(sys.platform == "win32"))
    usage, thread = None, None
    for line in r.stdout.splitlines():
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if ev.get("type") == "turn.completed":
            usage = ev.get("usage")
        if ev.get("type") == "thread.started":
            thread = ev.get("thread_id")
    with open(usage_log, "a", encoding="utf-8") as f:
        f.write(json.dumps({"at": datetime.datetime.now().isoformat(timespec="seconds"),
                            "label": label, "effort": effort, "sandbox": sandbox,
                            "thread": thread, "usage": usage, "rc": r.returncode},
                           ensure_ascii=False) + "\n")
    blob = (r.stdout[-4000:] + r.stderr[-4000:]).lower()
    failed = r.returncode != 0 or not Path(out).exists()
    if failed and any(m in blob for m in LIMIT_MARKERS):
        raise UsageLimit(blob[-1500:])
    if failed:
        raise RuntimeError(f"codex {label} failed rc={r.returncode}\n{r.stderr[-2000:]}\n{r.stdout[-2000:]}")
    return json.loads(Path(out).read_text(encoding="utf-8"))


def avg(scores):
    vals = [v for persp in scores.values() for v in persp.values()]
    return round(sum(vals) / len(vals), 3)


def site_avg(page_scores):
    return round(sum(avg(s) for s in page_scores.values()) / len(page_scores), 3)


def all_at_least(page_scores, n=4):
    return all(v >= n for s in page_scores.values() for p in s.values() for v in p.values())


def review_pages(rdir, pages):
    ctx = context()
    empty = rdir / "_empty"
    empty.mkdir(exist_ok=True)  # reviewer runs read-only in an empty dir
    out = {}
    for page in pages:
        dest = rdir / "review" / f"{page[:-5]}.json"
        if dest.exists():
            out[page] = lib.load(dest)
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        log(f"review {page}")
        prompt = tmpl("reviewer.md", PAGE=page, PAGE_ID=page[:-5],
                      OUTLINE=lib.outline(lib.read(page)), PREVIOUS="", **ctx)
        res = codex(prompt, "review.schema.json", dest.with_suffix(".tmp"), REVIEW_EFFORT,
                    "read-only", empty, rdir / "usage.jsonl", f"review:{page}")
        res["page"] = page
        lib.dump(dest, res)
        dest.with_suffix(".tmp").unlink(missing_ok=True)
        out[page] = res
    return out


def pick_issues(open_issues, page_scores):
    """open_issues: {page: [issue]} from each page's latest review, minus ones already sent
    to the writer. Pages that were not re-reviewed keep their open issues in the pool."""
    minor, major = [], []
    for page, items in open_issues.items():
        for it in items:
            it = dict(it, page=page)
            (major if it["scope"] == "major" else minor).append(it)
    minor.sort(key=lambda i: (i["priority"], avg(page_scores[i["page"]])))
    return minor[:TOP_N], major


def fmt_issues(issues):
    return "\n\n".join(
        f"### {i['id']} · 파일 {i['page']} · 우선순위 {i['priority']}\n- 위치: {i['location']}\n"
        f"- 문제: {i['problem']}\n- 이유: {i['reason']}\n- 제안: {i['suggestion']}"
        for i in issues)


def find_issue(iid):
    for q in sorted(lib.RUNS.glob("*/questions.json")):
        for it in lib.load(q, []):
            if it["id"] == iid:
                return it
    return None


def apply_decisions(st, rdir):
    """Write owner-approved major issues once, before this round's review.

    Returns the pages that changed and passed the guard.
    """
    todo = [a for a in lib.load_approvals() if a["id"] not in st.setdefault("decisions_applied", [])]
    if not todo:
        return []
    ddir = rdir / "decision"
    ddir.mkdir(parents=True, exist_ok=True)
    issues, allow = [], {}
    for a in todo:
        it = find_issue(a["id"])
        if not it:
            raise RuntimeError(f"approved issue {a['id']} not found in runs/*/questions.json")
        issues.append(it)
        allow.setdefault(it["page"], []).extend(a["allow"])
    base = git("rev-parse", "HEAD").strip()
    if not (ddir / "guard.json").exists():
        if not (ddir / "writer.json").exists():
            for p in lib.PAGES:
                guard.revert(base, p)
            extra = ("## owner가 승인한 구조 변경\n아래 고칠 점은 owner 결정 사항에 따라 승인됐다. "
                     "들어가는 내용(문단·표·그래픽·이미지·결과 카드)은 모두 그대로 두고 순서와 글만 바꾼다. "
                     "섹션을 합칠 때만 빈 섹션 껍데기와 그 제목·번호를 지울 수 있다. "
                     f"지울 수 있는 요소: {json.dumps(allow, ensure_ascii=False)}. 섹션 번호는 화면 순서대로 다시 매긴다.")
            lib.dump(ddir / "selected.json", issues)
            log(f"owner decision: write {[i['id'] for i in issues]}")
            res = codex(tmpl("writer.md", ISSUES=fmt_issues(issues), EXTRA=extra, **context()),
                        "writer.schema.json", ddir / "writer.tmp", WRITE_EFFORT, "workspace-write",
                        lib.ROOT, ddir / "usage.jsonl", "writer:decision")
            lib.dump(ddir / "writer.json", res)
            (ddir / "writer.tmp").unlink(missing_ok=True)
        with visual.server() as url:
            # baseline render of the current committed pages, then put the writer's edits back
            stash = {p: lib.read(p) for p in allow}
            for p in allow:
                guard.revert(base, p)
            vb = visual.capture(url, list(allow), ddir / "shots" / "before")
            for p, html in stash.items():
                (lib.ROOT / p).write_text(html, encoding="utf-8", newline="")
            rep = guard.run(base, ddir, vb, url, guard.site_numbers(st["origin"]), allow=allow)
        lib.dump(ddir / "guard.json", rep)
        for p, r in rep["pages"].items():
            log(f"guard(decision) {p}: {'ok' if r['ok'] else 'REVERTED ' + '; '.join(r['problems'])}")
    rep = lib.load(ddir / "guard.json")
    changed = [p for p, r in rep["pages"].items() if r["ok"]]
    (ddir / "diff.patch").write_text(git("diff", base, "--", *lib.PAGES), encoding="utf-8")
    st["decisions_applied"] += [a["id"] for a in todo]
    st["changed_last"] = sorted(set(st["changed_last"]) | set(changed))
    lib.dump(STATE, st)
    commit(f"harness: owner 결정 반영 ({', '.join(a['id'] for a in todo)})\n\n"
           f"통과 {', '.join(changed) or '없음'}", *lib.PAGES, str(lib.RUNS))
    return changed


def write_round(rdir, issues, base):
    out = rdir / "writer.json"
    if out.exists():
        return lib.load(out)
    for p in lib.PAGES:  # resume safety: discard half-finished writer edits
        guard.revert(base, p)
    listing = fmt_issues(issues)
    log(f"write {len(issues)} issue(s) on {sorted({i['page'] for i in issues})}")
    res = codex(tmpl("writer.md", ISSUES=listing, EXTRA="", **context()), "writer.schema.json",
                rdir / "writer.tmp", WRITE_EFFORT, "workspace-write", lib.ROOT,
                rdir / "usage.jsonl", "writer")
    lib.dump(out, res)
    (rdir / "writer.tmp").unlink(missing_ok=True)
    return res


def commit(msg, *paths):
    git("add", "--", *paths)
    if git("diff", "--cached", "--name-only").strip():
        git("commit", "-m", msg + TRAILER)


def run_rounds(st, max_rounds):
    while not st["stop"]:
        n = st["round"]
        rdir = lib.RUNS / f"{n:02d}"
        rdir.mkdir(parents=True, exist_ok=True)

        # 0. owner-approved major changes (decisions.md ```approve) go in first
        if n > 1:
            apply_decisions(st, rdir)

        # 1. review: round 1 all pages, later only pages changed last round
        to_review = list(st["changed_last"]) if n > 1 else list(TARGETS)
        reviews = review_pages(rdir, to_review)
        scores = dict(st["page_scores"])
        for p, rv in reviews.items():
            scores[p] = rv["scores"]
        lib.dump(rdir / "review.json", {"round": n, "reviewed": to_review, "reviews": reviews})
        entry = {"round": n, "avg": site_avg(scores), "reviewed": to_review,
                 "pages": {p: avg(s) for p, s in scores.items()}}
        lib.dump(rdir / "scores.json", {**entry, "scores": scores})
        st["page_scores"] = scores
        st["history"] = [h for h in st["history"] if h["round"] != n] + [entry]
        lib.dump(STATE, st)
        log(f"round {n} avg {entry['avg']}")

        # 2. stop check
        avgs = [h["avg"] for h in st["history"]]
        if all_at_least(scores):
            st["stop"] = "모든 항목 4점 이상"
        elif len(avgs) >= 3 and avgs[-1] <= avgs[-2] <= avgs[-3]:
            st["stop"] = "평균 점수가 2회 연속 오르지 않음"
        elif n >= max_rounds:
            st["stop"] = f"최대 {max_rounds}회차 도달"
        if st["stop"]:
            lib.dump(STATE, st)
            commit(f"harness: 검수 루프 {n:02d}회차 검수 (정지: {st['stop']})", str(lib.RUNS))
            return

        # 3. write top-N minor issues; major ones become owner questions
        pool = st.setdefault("open_issues", {})
        for p, rv in reviews.items():
            pool[p] = rv["issues"]  # a fresh review replaces that page's open issues
        if (rdir / "selected.json").exists():  # resume: keep the selection made before
            issues, major = lib.load(rdir / "selected.json"), lib.load(rdir / "questions.json", [])
        else:
            issues, major = pick_issues(pool, scores)
            lib.dump(rdir / "selected.json", issues)
            lib.dump(rdir / "questions.json", major)
            sent = {i["id"] for i in issues} | {i["id"] for i in major}
            for p in pool:
                pool[p] = [i for i in pool[p] if i["id"] not in sent]
            lib.dump(STATE, st)
        if major:
            log(f"{len(major)} major issue(s) need owner decision -> {rdir / 'questions.json'}")
        base = git("rev-parse", "HEAD").strip()
        guard_out = rdir / "guard.json"
        if not guard_out.exists():
            with visual.server() as url:
                vb = lib.load(rdir / "visual_before.json")
                if vb is None:
                    vb = visual.capture(url, TARGETS, rdir / "shots" / "before")
                    lib.dump(rdir / "visual_before.json", vb)
                if issues:
                    write_round(rdir, issues, base)
                # 4. guard
                rep = guard.run(base, rdir, vb, url, guard.site_numbers(st["origin"]),
                                targets=TARGETS)
            lib.dump(guard_out, rep)
            for p, r in rep["pages"].items():
                log(f"guard {p}: {'ok' if r['ok'] else 'REVERTED ' + '; '.join(r['problems'])}")
        rep = lib.load(guard_out)
        changed = [p for p, r in rep["pages"].items() if r["ok"]]
        (rdir / "diff.patch").write_text(git("diff", base, "--", *lib.PAGES), encoding="utf-8")

        st["round"] = n + 1
        st["changed_last"] = changed
        lib.dump(STATE, st)
        commit(f"harness: 검수 루프 {n:02d}회차 (수정 통과 {len(changed)}개 페이지)\n\n"
               f"평균 {entry['avg']} · 수정 {', '.join(changed) or '없음'}",
               *lib.PAGES, str(lib.RUNS))
        if not changed:
            log("no page passed the guard this round")


def final_decisions(st):
    """Owner decisions that arrive after the rounds stopped: write + guard + re-review once.

    Not an extra automatic round; the result is shown as the "최종" column.
    """
    fdir = lib.RUNS / "final"
    fdir.mkdir(parents=True, exist_ok=True)
    pending = [a for a in lib.load_approvals() if a["id"] not in st.get("decisions_applied", [])]
    if pending:
        st["final_changed"] = apply_decisions(st, fdir)
        lib.dump(STATE, st)
    pages = st.get("final_changed") or []
    if not pages:
        return
    reviews = review_pages(fdir, pages)
    scores = dict(st["page_scores"])
    for p, rv in reviews.items():
        scores[p] = rv["scores"]
    entry = {"round": "최종", "avg": site_avg(scores), "reviewed": pages,
             "pages": {p: avg(s) for p, s in scores.items()}}
    lib.dump(fdir / "scores.json", {**entry, "scores": scores})
    st["page_scores"] = scores
    st["history"] = [h for h in st["history"] if h["round"] != "최종"] + [entry]
    lib.dump(STATE, st)
    log(f"final (owner decisions) avg {entry['avg']}")
    commit("harness: owner 결정 반영 페이지 재검수", str(lib.RUNS))


def label(r):
    return f"{r:02d}회차" if isinstance(r, int) else str(r)


def final_pass(st):
    final = lib.RUNS / "final"
    final.mkdir(exist_ok=True)
    if not (final / "flow.json").exists():
        empty = final / "_empty"
        empty.mkdir(exist_ok=True)
        outlines = "\n\n".join(f"### {p}\n```\n{lib.outline(lib.read(p))}\n```" for p in SITE_ORDER)
        log("flow review")
        res = codex(tmpl("flow.md", OUTLINES=outlines, **context()), "flow.schema.json",
                    final / "flow.tmp", REVIEW_EFFORT, "read-only", empty,
                    final / "usage.jsonl", "flow")
        lib.dump(final / "flow.json", res)
        (final / "flow.tmp").unlink(missing_ok=True)

    changed_any = [p for p in lib.PAGES if guard.show(st["origin"], p) != lib.read(p)]
    shots = lib.HARNESS / "shots" if lib.RUNS.name == "runs" else lib.RUNS / "shots"
    if changed_any and lib.load(shots / "done.json") != changed_any:
        shutil.rmtree(shots, ignore_errors=True)
        wt = Path(tempfile.mkdtemp(prefix="portfolio-origin-")) / "wt"
        git("worktree", "add", "--detach", str(wt), st["origin"])
        try:
            with visual.server() as url:
                visual.capture(url, changed_any, shots / "after")
            with visual.server(root=wt) as url:
                visual.capture(url, changed_any, shots / "before")
        finally:
            git("worktree", "remove", "--force", str(wt))
        lib.dump(shots / "done.json", changed_any)
    st["final"] = {"changed_pages": changed_any}
    lib.dump(STATE, st)
    write_summary(st)
    commit("harness: 최종 흐름 검수와 전후 스크린샷", str(lib.RUNS), str(shots))


def write_summary(st):
    hist = st["history"]
    rows = ["| 페이지 | " + " | ".join(label(h["round"]) for h in hist) + " |",
            "| --- |" + " ---: |" * len(hist)]
    for p in st.get("targets", lib.PAGES):
        cells = []
        for h in hist:
            v = h["pages"].get(p)
            cells.append("-" if v is None else ("**%.2f**" % v if p in h["reviewed"] else "%.2f" % v))
        rows.append(f"| {p} | " + " | ".join(cells) + " |")
    rows.append(("| 사이트 평균 | " if len(st.get("targets", lib.PAGES)) == len(lib.PAGES) else "| 대상 페이지 평균 | ") + " | ".join("%.2f" % h["avg"] for h in hist) + " |")
    flow = lib.load(lib.RUNS / "final" / "flow.json", {})
    md = ["# 검수 루프 결과", "", f"멈춘 이유: {st['stop']}", "",
          "점수: 두 관점(채용 담당자, 시니어 PM) × 5항목 평균(1~5). 굵은 값은 그 회차에 다시 검수한 페이지, "
          "나머지는 직전 점수를 이어 씀.", "", *rows, ""]
    if flow:
        md += [f"최종 사이트 흐름 검수 평균: {avg(flow['scores']):.2f}", "", flow.get("summary", ""), ""]
    (lib.RUNS / "summary.md").write_text("\n".join(md), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-rounds", type=int, default=MAX_ROUNDS)
    ap.add_argument("--pages", nargs="+", choices=lib.PAGES, help="review/write only these pages")
    ap.add_argument("--runs", default="runs", help="record dir under harness/ (e.g. runs-2)")
    args = ap.parse_args()
    global STATE, TARGETS
    lib.RUNS = lib.HARNESS / args.runs
    STATE = lib.RUNS / "state.json"

    lib.RUNS.mkdir(parents=True, exist_ok=True)
    st = lib.load(STATE)
    if not st:
        if git("status", "--porcelain", "--", *lib.PAGES, "harness").strip():
            sys.exit("pages or harness have uncommitted changes; commit first "
                     "(the guard reverts anything uncommitted outside harness/runs/)")
        targets = args.pages or list(lib.PAGES)
        st = {"origin": git("rev-parse", "HEAD").strip(), "round": 1, "history": [],
              "page_scores": {}, "changed_last": targets, "targets": targets, "stop": None,
              # approvals already in decisions.md belong to earlier series
              "decisions_applied": [x["id"] for x in lib.load_approvals()]}
        lib.dump(STATE, st)
    TARGETS = st.get("targets", list(lib.PAGES))
    try:
        run_rounds(st, args.max_rounds)
        final_decisions(st)
        final_pass(st)
    except UsageLimit as e:
        where = lib.RUNS / (f"{st['round']:02d}" if not st["stop"] else "final")
        lib.dump(where / "LIMIT.json",
                 {"at": datetime.datetime.now().isoformat(timespec="seconds"), "detail": str(e)[-800:]})
        log(f"USAGE LIMIT at {where.name}; re-run after the limit resets to resume")
        return EXIT_LIMIT
    log(f"done: {st['stop']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
