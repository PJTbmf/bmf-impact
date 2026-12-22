#!/usr/bin/env python3
"""BeMoreFab impact figures: turns counts into the files each place needs. Counts only.

Commands
  pencil-merge  Add a Pencil Spaces read (JSON from pencil_sessions.js) to the month table.
  pencil-feed   Turn the month table into a CSV shaped like the Fabbie feed, for Power BI and Fabbie.
  public        Build data/public-feed.json for the impact dashboards from the Fabbie feed CSV
                (and, until the feed carries Primary Virtual School lines, the Pencil Spaces month table).
  partner       Build a partner's page file (for example data/thrive-feed.json) from the Fabbie feed CSV.
                Partner pages show Freddie's Friends figures in full, and each gift as girl/boy, age, UK region and month.

Rules
  - Only totals. The script refuses any input with columns it does not expect.
  - Public file: any monthly count from 1 to 4 is written as null (shown as "<5").
  - A third of Primary Virtual School time is always wellbeing; it is rounded down.
  - UK regions are rounded to the nearest 5; a region with no children is not listed, and the Channel Islands and Isle of Man
    are left out unless the count is 5 or more. Partners are only named if a person has approved them by hand.
  - A finished calendar year is carried forward from the live file, so it is never lost.
  - Make More FAB and Fox in the Spot come from the feed. The few facts Beacon does not hold yet (for example the number of
    workshops on a hospital day) are kept by hand in data/services.json and only used when marked approved.
  - Words from families and partners come from data/quotes.json, only when marked approved, and never with a name.
"""
import argparse, csv, datetime as dt, io, json, os, re, sys

MONTHS_TABLE_COLS = ["Month", "Sessions", "Minutes", "Staff-only sessions left out", "Staff-only minutes left out", "Data as of"]
FEED_COLS = ["Metric", "Period", "Value", "From", "To", "Data as of"]
MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def die(msg):
    print("STOP: " + msg, file=sys.stderr)
    sys.exit(2)


def read_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def month_start(key):
    y, m = map(int, key.split("-"))
    return dt.date(y, m, 1)


def month_end(d):
    nxt = dt.date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return nxt - dt.timedelta(days=1)


def label(d):
    return MON[d.month - 1] + " " + str(d.year)


def ts(d):
    return d.strftime("%Y-%m-%d") + " 00:00:00"


# ---------------- Pencil Spaces month table ----------------
def load_months(path):
    try:
        rows = read_csv(path)
    except FileNotFoundError:
        return {}
    if rows and list(rows[0].keys()) != MONTHS_TABLE_COLS:
        die("month table has unexpected columns: %s" % list(rows[0].keys()))
    return {r["Month"]: r for r in rows}


def write_months(path, months):
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=MONTHS_TABLE_COLS, lineterminator="\r\n")
        w.writeheader()
        for k in sorted(months):
            w.writerow(months[k])


def cmd_pencil_merge(a):
    months = load_months(a.months)
    scrape = json.load(open(a.scrape, encoding="utf-8"))
    if "error" in scrape:
        die("Pencil read failed: " + scrape["error"])
    if scrape.get("unreadable_dates"):
        die("%s sessions had a date the script could not read" % scrape["unreadable_dates"])
    start = dt.date.fromisoformat(a.window_start)
    end = dt.date.fromisoformat(a.window_end) if a.window_end else None
    as_of = scrape["read_at"][:19].replace("T", " ")
    replaced, kept = [], []
    for m in scrape["months"]:
        ms = month_start(m["month"])
        # only replace a month the read fully covers, so a month cut off at the window edge never shrinks
        covers_start = ms >= start
        covers_end = end is None or month_end(ms) <= end or m["month"] == dt.date.today().strftime("%Y-%m")
        if not (covers_start and covers_end):
            kept.append(m["month"])
            continue
        for k in ("sessions", "minutes", "staff_only_sessions", "staff_only_minutes"):
            if not isinstance(m[k], int) or m[k] < 0:
                die("bad number in Pencil read for %s" % m["month"])
        months[m["month"]] = {"Month": m["month"], "Sessions": str(m["sessions"]), "Minutes": str(m["minutes"]),
                              "Staff-only sessions left out": str(m["staff_only_sessions"]),
                              "Staff-only minutes left out": str(m["staff_only_minutes"]), "Data as of": as_of}
        replaced.append(m["month"])
    write_months(a.out, months)
    print(json.dumps({"replaced": replaced, "kept_from_before": kept, "months_in_table": sorted(months)}))


def sums(months, start, end):
    s = mi = 0
    for k, r in months.items():
        ms = month_start(k)
        if ms >= dt.date(start.year, start.month, 1) and ms <= end:
            s += int(r["Sessions"]); mi += int(r["Minutes"])
    return s, mi


def cmd_pencil_feed(a):
    months = load_months(a.months)
    if not months:
        die("month table is empty")
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()
    as_of = max(r["Data as of"] for r in months.values())
    first = min(month_start(k) for k in months)
    ms = dt.date(today.year, today.month, 1)
    lm = month_start((ms - dt.timedelta(days=1)).strftime("%Y-%m"))
    fy = dt.date(today.year if today.month >= 4 else today.year - 1, 4, 1)
    sy = dt.date(today.year if today.month >= 9 else today.year - 1, 9, 1)
    periods = [("This month", ms, today), ("Last month", lm, ms - dt.timedelta(days=1)),
               ("This financial year", fy, today), ("Last financial year", fy.replace(year=fy.year - 1), fy - dt.timedelta(days=1)),
               ("This school year", sy, today), ("Last school year", sy.replace(year=sy.year - 1), sy - dt.timedelta(days=1)),
               ("Calendar year %d" % today.year, dt.date(today.year, 1, 1), today),
               ("Calendar year %d" % (today.year - 1), dt.date(today.year - 1, 1, 1), dt.date(today.year - 1, 12, 31)),
               ("All time", first, today)]
    for k in sorted(months):
        d = month_start(k)
        periods.append(("Month " + label(d), d, min(month_end(d), today)))
        periods.append(("Since " + label(d), d, today))
    out = io.StringIO()
    w = csv.writer(out, lineterminator="\r\n")
    w.writerow(FEED_COLS)
    for name, p0, p1 in periods:
        if p1 < first:
            continue  # no Pencil data for this period at all: leave it out rather than show 0
        s, mi = sums(months, p0, p1)
        frm = max(p0, first)  # "From" is honest about where the data starts
        for metric, val in (("Primary Virtual School: minutes taught", mi),
                            ("Primary Virtual School: sessions with a child", s),
                            ("Primary Virtual School: wellbeing minutes (a third)", mi // 3)):
            w.writerow([metric, name, val, ts(frm), ts(p1), as_of])
    open(a.out, "w", encoding="utf-8", newline="").write(out.getvalue())
    print("wrote %d rows" % (out.getvalue().count("\n") - 1))


# ---------------- public file for the dashboards ----------------
REGISTER_FORM = "https://bemorefab.beaconforms.com/form/8ee2173c"  # family registration (self-referral)
REFER_FORM = "https://bemorefab.beaconforms.com/form/c02ed8c7"     # professional referral
PVS = "Primary Virtual School: "
PVS_CHILD = PVS + "child-minutes of teaching"   # Power BI v10 onwards: each child's own time in live lessons
PVS_SESSIONS = PVS + "sessions with a child"
PVS_ATTEND = PVS + "child attendances"
REGION_PREFIX = "Children supported, by UK region: "   # Power BI v11 onwards
AGE_PREFIX = "Children supported, by age: "           # diagnosed children, age today (Beacon Case field Child's age)
SIB_AGE_PREFIX = "Siblings supported, by age: "        # Freddie's Friends brothers and sisters
ROUTE_PREFIX = "Referrals, by route: "                 # Power BI v11 onwards
PARTNER_PREFIX = "Referrals, from partner: "           # Power BI v11 onwards
FUND_RAISED = "Fundraising: raised online"             # Power BI v11 onwards
FUND_GIFTS = "Fundraising: online donations"
MMF = "Make More FAB: "                                # Power BI v10 (Dec 2026) onwards: boxes from the Log of items sent, days from Events
FOX = "Fox in the Spot: "
LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
               "September", "October", "November", "December"]
FIRST_YEAR = 2026   # Beacon holds full records from 2026; earlier years are only partly there, so they are not shown as a year
SMALL_AREAS = ("channel islands and isle of man",)   # left out of the public regions unless the count is 5 or more
LOGO_PATH = re.compile(r"^assets/partner-[a-z0-9-]+\.(png|svg|webp)$")


def long_date(s):
    """Brand style: month, day, year ("December 14, 2026")."""
    return "%s %d, %d" % (LONG_MONTHS[int(s[5:7]) - 1], int(s[8:10]), int(s[:4]))


def small(v):
    """A count from 1 to 4 is never published."""
    return None if 0 < v < 5 else v


def round5(v):
    """Regions: rounded to the nearest 5, and nothing under 5."""
    return None if 0 < v < 5 else int(5 * ((v + 2) // 5))


def load_json(path, default):
    if not path:
        return default
    try:
        return json.load(open(path, encoding="utf-8"))
    except FileNotFoundError:
        return default


def clean_text(x, what, limit=140):
    s = str(x or "").strip()
    if len(s) > limit or "@" in s or "<" in s:
        die("%s is too long or has characters that are not allowed" % what)
    return s


def clean_link(x):
    s = str(x or "").strip()
    return s if s.startswith("https://") and len(s) < 200 else ""


def clean_logo(x):
    s = str(x or "").strip()
    return s if LOGO_PATH.match(s) else ""


def pvs_from_feed(vals, as_of, sy):
    """Primary Virtual School figures from the Fabbie feed (child-minutes). None if the feed has no such lines."""
    if (PVS_CHILD, "All time") not in vals:
        return None
    month_keys = []
    for (m, p) in vals:
        if m == PVS_CHILD and p.startswith("Month "):
            mon, yr = p[6:].split(" ")
            month_keys.append(dt.date(int(yr), MON.index(mon) + 1, 1))
    month_keys.sort()
    if not month_keys:
        return None
    first = month_keys[0]
    get = lambda m, p: vals.get((m, p))
    years = {}
    for (m, p) in vals:
        if m == PVS_CHILD and p.startswith("Calendar year "):
            y = int(p[14:])
            if vals[(m, p)] > 0:
                years[y] = {"pvs_minutes": vals[(m, p)], "pvs_lessons": get(PVS_SESSIONS, p)}
    return {
        "basis": "child", "as_of": as_of, "records_began": first.strftime("%Y-%m"),
        "sy_minutes": get(PVS_CHILD, "This school year") or 0,
        "sy_lessons": get(PVS_SESSIONS, "This school year") or 0,
        "sy_attendances": get(PVS_ATTEND, "This school year"),
        "by_month": [{"label": label(d), "value": vals[(PVS_CHILD, "Month " + label(d))]} for d in month_keys if d >= sy],
        "all_minutes": vals[(PVS_CHILD, "All time")], "all_lessons": get(PVS_SESSIONS, "All time"),
        "years": years,
    }


def pvs_from_months(months):
    """Primary Virtual School figures from the older Pencil Spaces month table (lesson minutes, counted once a lesson)."""
    as_of = max(r["Data as of"] for r in months.values())[:10]
    pt = dt.date.fromisoformat(as_of)
    sy = dt.date(pt.year if pt.month >= 9 else pt.year - 1, 9, 1)
    sy_months = [k for k in sorted(months) if month_start(k) >= sy]
    years = {}
    for k, r in months.items():
        y = years.setdefault(int(k[:4]), {"pvs_minutes": 0, "pvs_lessons": 0})
        y["pvs_minutes"] += int(r["Minutes"]); y["pvs_lessons"] += int(r["Sessions"])
    return {
        "basis": "lesson", "as_of": as_of, "records_began": min(months),
        "sy_minutes": sum(int(months[k]["Minutes"]) for k in sy_months),
        "sy_lessons": sum(int(months[k]["Sessions"]) for k in sy_months),
        "sy_attendances": None,
        "by_month": [{"label": label(month_start(k)), "value": int(months[k]["Minutes"])} for k in sy_months],
        "all_minutes": sum(int(r["Minutes"]) for r in months.values()),
        "all_lessons": sum(int(r["Sessions"]) for r in months.values()),
        "years": years,
    }


def secondary_block(path):
    """Secondary provision counts, kept by hand from the tutor invoices (data/secondary.json). Counts only."""
    src = load_json(path, None)
    if not isinstance(src, dict) or not isinstance(src.get("providers"), list):
        return None
    out = []
    for p in src["providers"]:
        if not isinstance(p, dict) or p.get("approved") is not True:
            continue
        item = {"name": clean_text(p.get("name"), "provider name", 60), "what": clean_text(p.get("what"), "provider description")}
        for k in ("young_people", "lessons_delivered"):
            if k in p:
                if not isinstance(p[k], int) or p[k] < 0:
                    die("secondary file: %s must be a whole number" % k)
                item[k] = small(p[k])
        if clean_logo(p.get("logo")): item["logo"] = clean_logo(p.get("logo"))
        if clean_link(p.get("url")): item["url"] = clean_link(p.get("url"))
        out.append(item)
    if not out:
        return None
    return {"period_label": clean_text(src.get("period_label"), "period label", 40), "as_of": str(src.get("as_of", ""))[:10], "providers": out}


def referrals_block(path, vals):
    """Partners we celebrate are chosen by hand (data/partners.json); the feed only adds a count where it is 5 or more."""
    listed = load_json(path, [])
    if not isinstance(listed, list):
        die("partners file must be a list")
    partners = []
    for p in listed:
        if not isinstance(p, dict) or p.get("approved") is not True:
            continue
        name = clean_text(p.get("name"), "partner name", 80)
        v = vals.get((PARTNER_PREFIX + str(p.get("feed_name") or name), "All time"))
        item = {"name": name, "kind": "with" if p.get("kind") == "with" else "refers",
                "value": v if (v is not None and v >= 5) else None}
        if str(p.get("note") or "").strip():
            item["note"] = clean_text(p.get("note"), "partner note", 320)
        if clean_logo(p.get("logo")): item["logo"] = clean_logo(p.get("logo"))
        if clean_link(p.get("url")): item["url"] = clean_link(p.get("url"))
        partners.append(item)
    routes = [{"label": m[len(ROUTE_PREFIX):], "value": small(v)} for (m, p), v in vals.items()
              if m.startswith(ROUTE_PREFIX) and p == "All time" and m[len(ROUTE_PREFIX):].strip()
              and m[len(ROUTE_PREFIX):].strip().lower() != "not recorded"]
    routes.sort(key=lambda r: -(r["value"] or 0))
    if not partners and not routes:
        return None
    out = {"partners": partners, "routes": routes}
    if any(p["value"] for p in partners):
        out["partner_counts"] = True   # the page then explains what the counts cover
    return out


def services_extra(path):
    """Hand-kept facts for services (data/services.json, beside this script's repo). Only approved blocks are used."""
    if not path:
        import os
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "services.json")
    src = load_json(path, {})
    return src if isinstance(src, dict) else {}


QUOTE_SECTIONS = ("education", "virtual_school", "secondary", "freddies_friends", "make_more_fab", "fox_in_the_spot", "partners")


def quotes_block(path):
    """Words from families and partners, kept by hand in data/quotes.json: a list of
    {"section": ..., "quote": ..., "by": ..., "approved": true}. Only approved ones are published, at most three a section,
    and only the words and who said them (never a name: "A parent", "A child aged 8 to 11", "A hospital play team")."""
    if not path:
        import os
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "quotes.json")
    items = load_json(path, [])
    out = {}
    for x in items if isinstance(items, list) else []:
        if not isinstance(x, dict) or x.get("approved") is not True or x.get("section") not in QUOTE_SECTIONS:
            continue
        words = clean_text(x.get("quote"), "quote", 240)
        if not words:
            continue
        if len(out.setdefault(x["section"], [])) < 3:
            out[x["section"]].append({"quote": words, "by": clean_text(x.get("by"), "who said the quote", 60)})
    return out



def ages_block(vals):
    """Ages today of the children we have supported, one bar per year of age. Counts 1-4 become null ("fewer than 5")."""
    def read(prefix):
        got, missing = {}, 0
        for (m, p), v in vals.items():
            if not m.startswith(prefix) or p != "All time":
                continue
            lab = m[len(prefix):].strip()
            if lab.isdigit() and 0 <= int(lab) <= 25:
                got[int(lab)] = got.get(int(lab), 0) + int(v)
            elif lab.lower() == "not recorded":
                missing += int(v)
        return got, missing
    kids, kids_missing = read(AGE_PREFIX)
    sibs, sibs_missing = read(SIB_AGE_PREFIX)
    if sum(kids.values()) < 20:
        return None   # too few ages recorded to show a fair picture
    def bars(d):
        seen = [a for a, v in d.items() if v > 0]
        lo, hi = min(seen), max(seen)
        return [{"label": "Under 1" if a == 0 else "Aged %d" % a, "value": small(d.get(a, 0))} for a in range(lo, hi + 1)]
    out = {"children": bars(kids), "children_recorded": sum(kids.values()), "children_not_recorded": small(kids_missing)}
    sib_total = sum(sibs.values())
    out["siblings_recorded"] = sib_total
    if sib_total and any(v >= 5 for v in sibs.values()):
        out["siblings"] = bars(sibs)
    return out

def make_more_fab_block(vals, extra):
    """Boxes given out and places reached (Log of items sent) and event days (Events). Boxes go to children whose names
    we do not take, so this is kept apart from the children we have supported."""
    boxes = vals.get((MMF + "boxes given out", "All time"))
    if not boxes or boxes <= 0:
        return None
    b = {"boxes": small(boxes)}
    for key, line in (("places", "hospitals and venues reached"), ("event_days", "event days held")):
        v = vals.get((MMF + line, "All time"))
        if v and v > 0:
            b[key] = v            # a count of places or days, not of people, so a small number is fine
    hand = extra.get("make_more_fab") if isinstance(extra.get("make_more_fab"), dict) else {}
    if hand.get("approved") is True:
        w = vals.get((MMF + "workshops delivered", "All time"), hand.get("workshops"))
        if isinstance(w, int) and w > 0:
            b["workshops"] = max(w, b.get("event_days", 0))
        if str(hand.get("launched") or "").strip():
            b["launched"] = clean_text(hand.get("launched"), "launch month", 30)
    return b


def fox_in_the_spot_block(vals, extra):
    kids = vals.get((FOX + "children supported", "All time"))
    foxes = vals.get((FOX + "foxes sent", "All time"))
    # Only the soft-toy foxes count. The feed's own total also counts items named "Book: Fab Fox ...", which are books
    # (Patrick, 22 Dec 2026), so when the item lines are there, add up the items whose name starts "Fab Fox".
    toys = [v for (m, p), v in vals.items() if p == "All time" and m.startswith("Items sent, by item: Fab Fox") and v]
    if toys:
        foxes = sum(toys)
    if not (kids and kids > 0) and not (foxes and foxes > 0):
        return None
    b = {}
    if kids and kids > 0:
        b["children"] = small(kids)
    if foxes and foxes > 0:
        b["foxes_sent"] = small(foxes)
    hand = extra.get("fox_in_the_spot") if isinstance(extra.get("fox_in_the_spot"), dict) else {}
    if hand.get("approved") is True and str(hand.get("note") or "").strip() and not b.get("foxes_sent"):
        b["note"] = clean_text(hand.get("note"), "Fox in the Spot note", 160)   # only until the feed has foxes to count
    return b


def cmd_public(a):
    rows = read_csv(a.fabbie)
    if not rows or list(rows[0].keys()) != FEED_COLS:
        die("Fabbie feed has unexpected columns: %s" % (list(rows[0].keys()) if rows else "empty"))
    if not 20 <= len(rows) <= 2500:
        die("Fabbie feed has %d rows (expected 20 to 2,500)" % len(rows))
    vals = {}
    for r in rows:
        try:
            vals[(r["Metric"], r["Period"])] = int(round(float(r["Value"])))
        except ValueError:
            die("non-number value in the Fabbie feed: %r" % r["Value"])
    beacon_as_of = max(r["Data as of"] for r in rows)[:10]

    def g(m, p):
        if (m, p) not in vals:
            die("Fabbie feed is missing %s / %s" % (m, p))
        return vals[(m, p)]

    today = dt.date.fromisoformat(beacon_as_of)
    last12 = []
    d = dt.date(today.year, today.month, 1)
    for _ in range(12):
        last12.insert(0, d)
        d = month_start((d - dt.timedelta(days=1)).strftime("%Y-%m"))
    series = lambda m: [{"label": label(x), "value": small(g(m, "Month " + label(x)))} for x in last12]
    since = "Since " + label(last12[0])
    sy = dt.date(today.year if today.month >= 9 else today.year - 1, 9, 1)

    # Primary Virtual School: the lesson records in the Fabbie feed when it has them, else the older month table
    pvs = pvs_from_feed(vals, beacon_as_of, sy)
    if pvs is None:
        months = load_months(a.pencil_months) if a.pencil_months else {}
        if not months:
            die("no Primary Virtual School figures: the Fabbie feed has none and the Pencil Spaces month table is empty")
        pvs = pvs_from_months(months)
    pvs_as_of = pvs["as_of"]

    # one block for each calendar year the feed holds, plus any older year kept from the file that is live now
    def year_block(y):
        p = "Calendar year %d" % y
        b = {"year": y}
        for key, m in (("children_supported", "Children supported"), ("children_registered", "Children and young people registered"),
                       ("education_children", "Education: children supported"), ("gifts_sent", "Gifts and items sent")):
            if (m, p) in vals:
                b[key] = small(vals[(m, p)])
        if len(b) == 1:
            return None
        b.update(pvs["years"].get(y, {}))
        if vals.get((MMF + "boxes given out", p), 0) > 0:
            b["mmf_boxes"] = small(vals[(MMF + "boxes given out", p)])
        return b

    years = {}
    for old in (load_json(a.previous, {}) or {}).get("years", []) if a.previous else []:
        if isinstance(old, dict) and isinstance(old.get("year"), int) and FIRST_YEAR <= old["year"] < today.year:
            years[old["year"]] = {k: old[k] for k in ("year", "children_supported", "children_registered", "education_children",
                                                       "gifts_sent", "pvs_minutes", "pvs_lessons", "mmf_boxes") if k in old}
    for y in (today.year - 1, today.year):
        if y < FIRST_YEAR:
            continue
        b = year_block(y)
        if b:
            years[y] = b   # a year still in the feed is refreshed, so late entries are picked up

    regions = []
    for (m, p), v in vals.items():
        if not m.startswith(REGION_PREFIX) or p != "All time":
            continue
        place = m[len(REGION_PREFIX):].strip()
        if not place or place.lower().startswith("no uk postcode") or v <= 0:
            continue   # a region we have not reached yet is simply not listed
        if place.lower() in SMALL_AREAS and v < 5:
            continue   # so few people live there that even "fewer than 5" could point to a family
        regions.append({"label": place, "value": round5(v)})
    regions.sort(key=lambda r: (-(r["value"] or 0), r["label"]))

    feed = {
        "schema": 3, "draft": True,
        "draft_note": "These are real figures: Beacon on %s and Primary Virtual School to %s. They are not signed off yet." % (long_date(beacon_as_of), long_date(pvs_as_of)),
        "as_of": beacon_as_of, "pvs_as_of": pvs_as_of,
        "school_year_label": "%d/%s" % (sy.year, str(sy.year + 1)[2:]),
        "school_year_start": "%s %d" % (LONG_MONTHS[sy.month - 1], sy.year),
        "headline": {
            "children_supported_now": g("Children supported", "Last 7 days"),
            "education_children_now": g("Education: children supported", "Last 7 days"),
            "pvs_minutes_school_year": pvs["sy_minutes"],
            "ff_siblings_now": g("Freddie's Friends siblings registered (total)", "Right now"),
            "children_supported_ever": g("Children supported", "All time"),
        },
        "all_time": {
            "children_supported": g("Children supported", "All time"),
            "children_registered": g("Children and young people registered", "All time"),
            "education_children": g("Education: children supported", "All time"),
            "gifts_sent": g("Gifts and items sent", "All time"),
            "pvs_minutes": pvs["all_minutes"], "pvs_lessons": pvs["all_lessons"],
        },
        "years": [years[y] for y in sorted(years)],
        "registrations_by_month": series("Children and young people registered"),
        "education": {
            "children_past_12_months": g("Education: children supported", since),
            "journeys_started_past_12_months": g("Education: support journeys opened", since),
            "children_by_month": series("Education: children supported"),
        },
        "pvs": {
            "basis": pvs["basis"], "lessons_school_year": pvs["sy_lessons"], "attendances_school_year": pvs["sy_attendances"],
            "wellbeing_min_share": 0.3333, "minutes_by_month": pvs["by_month"],
            "minutes_since_records_began": pvs["all_minutes"], "records_began": pvs["records_began"],
        },
        "freddies_friends": {
            "gifts_past_12_months": g("Freddie's Friends gifts and vouchers sent", since),
            "gifts_by_month": series("Freddie's Friends gifts and vouchers sent"),
        },
        "links": {"register": a.register or REGISTER_FORM, "refer": a.refer or REFER_FORM},
    }
    sec = secondary_block(a.secondary)
    if sec:
        feed["secondary"] = sec
    if regions:
        feed["regions"] = regions
    ages = ages_block(vals)
    if ages:
        feed["ages"] = ages
    ref = referrals_block(a.partners, vals)
    if ref:
        feed["referrals"] = ref
    extra = services_extra(a.services)
    mmf = make_more_fab_block(vals, extra)
    if mmf:
        feed["make_more_fab"] = mmf
        if mmf.get("boxes"):
            feed["all_time"]["mmf_boxes"] = mmf["boxes"]
    fox = fox_in_the_spot_block(vals, extra)
    if fox:
        feed["fox_in_the_spot"] = fox
    quotes = quotes_block(a.quotes)
    if quotes:
        feed["quotes"] = quotes
    if (FUND_RAISED, "All time") in vals:
        cy = "Calendar year %d" % today.year
        feed["fundraising"] = {"year": today.year, "raised_all_time": vals[(FUND_RAISED, "All time")],
                               "raised_year": vals.get((FUND_RAISED, cy)), "donations_year": vals.get((FUND_GIFTS, cy))}
    json.dump(feed, open(a.out, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    open(a.out, "a", encoding="utf-8").write("\n")
    print(json.dumps({"as_of": beacon_as_of, "pvs_as_of": pvs_as_of, "pvs_basis": pvs["basis"], "headline": feed["headline"],
                      "years": [y["year"] for y in feed["years"]], "sections": [k for k in ("secondary", "regions", "ages", "referrals", "make_more_fab", "fox_in_the_spot", "fundraising") if k in feed]}))


def load_stories(path):
    """Approved stories, kept by hand: a JSON list of {"quote": ..., "by": ...}. Only these two fields are kept."""
    if not path:
        return []
    try:
        items = json.load(open(path, encoding="utf-8"))
    except FileNotFoundError:
        return []
    if not isinstance(items, list):
        die("stories file must be a list")
    out = []
    for x in items:
        if not isinstance(x, dict) or not str(x.get("quote", "")).strip():
            die("each story needs a quote")
        if x.get("approved") is not True:
            continue
        out.append({"quote": str(x["quote"]).strip(), "by": str(x.get("by", "")).strip()})
    return out


UK_REGIONS = ("East Midlands", "East of England", "London", "North East", "North West", "Northern Ireland", "Scotland",
              "South East", "South West", "Wales", "West Midlands", "Yorkshire and the Humber", "Channel Islands and Isle of Man")
GIFT_LINE = re.compile(r"^(?P<p>.+) gift: (?P<n>\d{1,4}) \| (?P<month>\d{4}-\d{2}|) \| (?P<gender>[^|]*) \| (?P<age>[^|]*) \| (?P<region>[^|]*)$")


def gender_word(x):
    x = (x or "").strip().lower()
    if x in ("female", "girl", "f"):
        return "girl"
    if x in ("male", "boy", "m"):
        return "boy"
    return "child"      # anything else, or not recorded, is shown as "a child"


def partner_gifts(rows, P):
    """One line per gift a partner funded (Power BI v12 onwards):
       Metric "<Partner> gift: 0001 | 2026-11 | Female | 11 | West Midlands", Period "All time", Value 1.
       Only these five things are kept: order, month sent, girl/boy, age today and UK region. Nothing else is accepted."""
    gifts = []
    for r in rows:
        m = GIFT_LINE.match(r["Metric"])
        if not m or m.group("p") != P:
            continue
        if r["Period"] != "All time":
            die("gift line with an unexpected period: %r" % r["Period"])
        age = m.group("age").strip()
        if age and not age.lower().startswith("not"):
            if not age.isdigit() or not 0 <= int(age) <= 25:
                die("gift line with an unexpected age: %r" % age)
            age = int(age)
        else:
            age = None
        region = m.group("region").strip()
        if region not in UK_REGIONS:
            if region and not region.lower().startswith("no uk postcode"):
                die("gift line with an unknown UK region: %r" % region)
            region = None
        gifts.append((int(m.group("n")), {"month": m.group("month") or None, "gender": gender_word(m.group("gender")),
                                          "age": age, "region": region}))
    gifts.sort(key=lambda t: t[0])
    return [g for _, g in gifts]


def cmd_partner(a):
    """A funding partner's page, from the "<Partner>: ..." and "<Partner> gift: ..." lines of the Fabbie feed.
    Freddie's Friends figures on a partner page are shown in full: Patrick decided (Dec 2026) that the under-5 rule
    does not apply here. Each gift carries only girl/boy, age today, UK region and month sent."""
    rows = read_csv(a.fabbie)
    if not rows or list(rows[0].keys()) != FEED_COLS:
        die("Fabbie feed has unexpected columns: %s" % (list(rows[0].keys()) if rows else "empty"))
    if not 20 <= len(rows) <= 2500:
        die("Fabbie feed has %d rows (expected 20 to 2,500)" % len(rows))
    vals = {}
    for r in rows:
        try:
            vals[(r["Metric"], r["Period"])] = int(round(float(r["Value"])))
        except ValueError:
            die("non-number value in the Fabbie feed: %r" % r["Value"])
    as_of = max(r["Data as of"] for r in rows)[:10]
    P = a.partner

    def g(m, p):
        if (m, p) not in vals:
            die("Fabbie feed is missing %s / %s (is the Power BI file version 9 or later?)" % (m, p))
        return vals[(m, p)]

    today = dt.date.fromisoformat(as_of)
    months, d = [], dt.date(today.year, today.month, 1)
    for _ in range(24):
        months.insert(0, d)
        d = month_start((d - dt.timedelta(days=1)).strftime("%Y-%m"))
    series = [(x, g(P + ": gifts sent", "Month " + label(x))) for x in months]
    while len(series) > 1 and series[0][1] == 0:      # start at the first month with a gift
        series.pop(0)
    gifts = partner_gifts(rows, P)
    sent = g(P + ": gifts sent", "All time")
    if not gifts:   # until Power BI sends gift lines: a hand-kept file beside the output, e.g. data/thrive-gifts.json
        hand = os.path.join(os.path.dirname(os.path.abspath(a.out)), P.lower() + "-gifts.json")
        if os.path.exists(hand):
            for x in json.load(open(hand, encoding="utf-8")).get("gifts", [])[:sent]:
                age = x.get("age")
                if age is not None and not (isinstance(age, int) and 0 <= age <= 25):
                    die("%s: unexpected age %r" % (hand, age))
                region = x.get("region")
                if region is not None and region not in UK_REGIONS:
                    die("%s: unknown UK region %r" % (hand, region))
                gifts.append({"month": x.get("month"), "gender": gender_word(x.get("gender")), "age": age, "region": region})
    if gifts and len(gifts) != sent:
        print("NOTE: %d gift lines but %d gifts sent; the extra boxes show no label" % (len(gifts), sent), file=sys.stderr)
    reached = sorted({x["region"] for x in gifts if x["region"]})
    if not gifts:   # before Power BI v12: fall back to the region totals, any count above 0
        prefix = P + ": children who received a gift, by UK region: "
        reached = sorted(m[len(prefix):] for (m, p), v in vals.items()
                         if m.startswith(prefix) and p == "All time" and v > 0 and m[len(prefix):] in UK_REGIONS)
    feed = {
        "schema": 2, "draft": not a.live,
        "draft_note": "These are real figures from BeMoreFab's records on %s. They are not signed off yet." % long_date(as_of),
        "partner": P, "as_of": as_of,
        "pledge": {"value": a.pledge, "gifts_goal": a.gifts_goal},
        "totals": {
            "gifts_sent": sent,
            "value_sent": g(P + ": value of gifts and postage sent", "All time"),
            "children_reached": g(P + ": children who received a gift", "All time"),
            "gifts_waiting": g(P + ": gifts waiting to be sent", "Right now"),
        },
        "by_month": [{"label": label(x), "value": v} for x, v in series],
        "gifts": gifts,
        "regions_reached": reached,
        "programme": {"siblings_in_freddies_friends": g("Freddie's Friends siblings registered (total)", "Right now"), "launched": "2025-03"},
        "stories": load_stories(a.stories),
    }
    json.dump(feed, open(a.out, "w", encoding="utf-8"), indent=2)
    open(a.out, "a", encoding="utf-8").write("\n")
    print(json.dumps({"as_of": as_of, "totals": feed["totals"], "gifts_labelled": len(gifts), "regions_reached": reached}))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("pencil-merge")
    m.add_argument("--months", required=True, help="existing month table CSV (may not exist yet)")
    m.add_argument("--scrape", required=True, help="JSON returned by pencil_sessions.js")
    m.add_argument("--window-start", required=True, help="first day the Pencil date range surely covers, YYYY-MM-DD")
    m.add_argument("--window-end", help="last day of a custom range, YYYY-MM-DD (leave out for 'Past N days')")
    m.add_argument("--out", required=True)
    f = sub.add_parser("pencil-feed")
    f.add_argument("--months", required=True)
    f.add_argument("--today")
    f.add_argument("--out", required=True)
    u = sub.add_parser("public")
    u.add_argument("--fabbie", required=True)
    u.add_argument("--pencil-months", help="older Pencil Spaces month table; only used when the Fabbie feed has no Primary Virtual School lines")
    u.add_argument("--register", help="link for the Register a child button (default: the family registration form)")
    u.add_argument("--refer", help="link for the Refer a family button (default: the professional referral form)")
    u.add_argument("--secondary", help="hand-kept secondary provision counts (data/secondary.json)")
    u.add_argument("--partners", help="hand-kept list of partners to celebrate (data/partners.json)")
    u.add_argument("--previous", help="the public file that is live now, so finished years are never lost")
    u.add_argument("--services", help="hand-kept facts for services (default: data/services.json in this repo)")
    u.add_argument("--quotes", help="hand-kept, approved words from families and partners (default: data/quotes.json in this repo)")
    u.add_argument("--out", required=True)
    t = sub.add_parser("partner")
    t.add_argument("--fabbie", required=True)
    t.add_argument("--partner", required=True, help='partner name as it appears in the feed, for example "Thrive"')
    t.add_argument("--pledge", type=int, required=True, help="pledge in pounds")
    t.add_argument("--gifts-goal", type=int, default=100)
    t.add_argument("--live", action="store_true", help="leave the draft banner off")
    t.add_argument("--stories", help='hand-kept JSON list of stories; only those with "approved": true are published')
    t.add_argument("--out", required=True)
    a = p.parse_args()
    {"pencil-merge": cmd_pencil_merge, "pencil-feed": cmd_pencil_feed, "public": cmd_public, "partner": cmd_partner}[a.cmd](a)


if __name__ == "__main__":
    main()
