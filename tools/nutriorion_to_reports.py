"""Turn NutriOrion patient records and NutriOrion reports into NutriReview upload files.

  srun -p h200hour --mem=4G -c 2 -t 00:10:00 python3 tools/nutriorion_to_reports.py \
    --records  ../FIM-Agent/camera_ready/data/nhanes_patient_records.json \
    --reports  ../FIM-Agent/data/pdf/reports/pdf_with_results.json \
    --review-ids 54273 53775 ... --write-ids 62019 58946 ... --out out/real

Inputs
  --records  NHANES patient records keyed by SEQN (the CIKM cohort file).
  --reports  NutriOrion reports: either the PDF-round list ([{filePath, info}] where info is a JSON
             string holding [{metadata: {priorities, continue, replace, add, user_friendly_summary}}]),
             or a folder of result_<seqn>.json files whose raw_output is that same JSON object.

Outputs (in --out)
  reports.jsonl        AI reports to review, in the Admin -> Reports upload format
  writing_cases.jsonl  cases without a report, in the Admin -> Writing upload format
  real_cases.js        both lists as an ES module, used by the demo seed (with --demo-js)

The case text and the report text follow one fixed Markdown template, and dietitians write their
reports from the same template (REPORT_TEMPLATE), so the layout does not reveal who wrote a report.
"""
import argparse
import hashlib
import json
import random
import sys
from pathlib import Path

REPORT_TEMPLATE = """## Priorities

1.

## Recommendations

### Continue

| Food | Priority | Why |
|---|---|---|
|  |  |  |

### Replace

| Current food | Swap with | Priority | Why |
|---|---|---|---|
|  |  |  |  |

### Add

| Food | Priority | Why |
|---|---|---|
|  |  |  |

## Summary for the patient

"""

LABS = [
    ("Height", "Height (cm)", "cm", 1),
    ("Weight", "Weight (kg)", "kg", 1),
    ("BMI", "Body Mass Index (BMI)", "kg/m²", 1),
    ("Blood pressure", None, "mm Hg", 0),
    ("Total cholesterol", "Total Cholesterol (mg/dL)", "mg/dL", 0),
    ("HDL cholesterol", "HDL Cholesterol (mg/dL)", "mg/dL", 0),
    ("LDL cholesterol", "LDL Cholesterol (mg/dL)", "mg/dL", 0),
    ("Triglycerides", "Triglycerides (mg/dL)", "mg/dL", 0),
    ("Fasting glucose", "Fasting Plasma Glucose (mg/dL)", "mg/dL", 0),
    ("HbA1c", "Glycohemoglobin (HbA1c, %)", "%", 1),
]


INCOME_BRACKETS = {  # NHANES 2009-2012 INDHHIN2
    "1": "$0–4,999", "2": "$5,000–9,999", "3": "$10,000–14,999", "4": "$15,000–19,999",
    "5": "$20,000–24,999", "6": "$25,000–34,999", "7": "$35,000–44,999", "8": "$45,000–54,999",
    "9": "$55,000–64,999", "10": "$65,000–74,999", "12": "$20,000 and over", "13": "under $20,000",
    "14": "$75,000–99,999", "15": "$100,000 and over",
}


def cell(x) -> str:
    """One Markdown table cell: no pipes or line breaks."""
    return " ".join(str(x if x is not None else "").replace("|", "/").split())


def num(v, digits: int) -> str | None:
    if v is None or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f"{f:.{digits}f}"


def sentence_case(s: str) -> str:
    s = " ".join(str(s or "").split())
    return s[:1].upper() + s[1:]


def patient_line(rec: dict) -> str:
    d = rec.get("demographics") or {}
    sex = str(d.get("sex") or "").lower()
    who = {"female": "woman", "male": "man"}.get(sex, "person")
    age = d.get("age_years")
    parts = [f"{int(age)}-year-old {who}" if age is not None else who.capitalize()]
    eth = d.get("race_ethnicity")
    if eth:
        parts.append(str(eth))
    hh = d.get("household_size")
    if hh:
        parts.append(f"household of {int(hh)}")
    # The CIKM records call this field "income_to_poverty_ratio", but its values (1-15, 77) are the
    # NHANES annual household income category INDHHIN2, so it is shown as an income bracket.
    code = str(d.get("income_to_poverty_ratio") or "").split(" ")[0]
    bracket = INCOME_BRACKETS.get(code.split(".")[0]) if code[:1].isdigit() else None
    if bracket:
        parts.append(f"annual household income {bracket}")
    out = ", ".join(parts) + "."
    smoke = {"No": "never smoked (fewer than 100 cigarettes)",
             "Yes; Current: Every day": "smokes every day",
             "Yes; Current: Some days": "smokes some days",
             "Yes; Current: Not at all": "former smoker"}.get(d.get("smoking_status"))
    if smoke:
        out += f" Smoking: {smoke}."
    preg = str(d.get("pregnancy_status") or "")
    if sex == "female" and preg and preg not in ("Not applicable", "Not pregnant"):
        out += f" Pregnancy: {preg}."
    return out


def case_markdown(rec: dict) -> str:
    lines = ["### Patient", "", patient_line(rec), "",
             f"Source: {rec.get('dataset_year') or 'NHANES'} public-use data (measurements from the "
             "examination visit, food intake from the first 24-hour dietary recall).", ""]
    lines += ["### Measurements", "", "| Measure | Value |", "|---|---|"]
    for label, key, unit, digits in LABS:
        if key is None:
            s, dia = num(rec.get("Systolic Blood Pressure (1st Reading, mm Hg)"), 0), num(rec.get("Diastolic Blood Pressure (1st Reading, mm Hg)"), 0)
            val = f"{s}/{dia} {unit}" if s and dia else "not measured"
        else:
            v = num(rec.get(key), digits)
            val = f"{v} {unit}" if v else "not measured"
        lines.append(f"| {label} | {val} |")
    lines.append("")
    meds = rec.get("medications") or []
    lines += ["### Medications", ""]
    if meds:
        lines += ["| Medication | Days used |", "|---|---|"]
        for m in meds:
            name = str(m.get("drug_name") or "").strip()
            if not name or name.isdigit():
                continue
            days = m.get("usage_days")
            lines.append(f"| {cell(name.title())} | {cell(days) if days not in (None, '') else '—'} |")
    else:
        lines.append("No prescription medications reported.")
    lines.append("")
    foods = rec.get("food_intake_yesterday") or []
    lines += ["### Food intake yesterday (24-hour recall)", ""]
    rows = []
    for f in foods:
        name = f.get("food_details") or f.get("food_main_descriptions")
        grams = f.get("food_weight (g)", f.get("grams"))
        if name:
            rows.append(f"| {cell(sentence_case(name))} | {num(grams, 0) or '—'} |")
    if rows:
        lines += ["| Food | Amount (g) |", "|---|---|"] + rows
    else:
        lines.append("No dietary recall available.")
    return "\n".join(lines).strip() + "\n"


def report_markdown(r: dict) -> str:
    out = ["## Priorities", ""]
    pri = r.get("priorities") or []
    out += [f"{i}. {sentence_case(p)}" for i, p in enumerate(pri, 1)] or ["None stated."]
    out += ["", "## Recommendations", ""]

    def table(title, header, rows):
        out.extend([f"### {title}", ""])
        if not rows:
            out.extend(["None.", ""])
            return
        out.append("| " + " | ".join(header) + " |")
        out.append("|" + "---|" * len(header))
        out.extend("| " + " | ".join(cell(c) for c in row) + " |" for row in rows)
        out.append("")

    table("Continue", ["Food", "Priority", "Why"],
          [(x.get("food"), x.get("priority"), x.get("why")) for x in r.get("continue") or []])
    table("Replace", ["Current food", "Swap with", "Priority", "Why"],
          [(x.get("current_food"), x.get("swap_with"), x.get("priority"), x.get("why")) for x in r.get("replace") or []])
    table("Add", ["Food", "Priority", "Why"],
          [(x.get("food"), x.get("priority"), x.get("why")) for x in r.get("add") or []])
    out += ["## Summary for the patient", "", " ".join(str(r.get("user_friendly_summary") or "").split())]
    return "\n".join(out).strip() + "\n"


def load_reports(path: Path) -> dict[str, dict]:
    """SEQN -> report object (priorities, continue, replace, add, user_friendly_summary)."""
    found = {}
    if path.is_dir():
        for f in sorted(path.glob("result_*.json")):
            d = json.loads(f.read_text())
            try:
                obj = json.loads(d.get("raw_output") or "")
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict) and "priorities" in obj:
                found[str(d.get("patient_id") or f.stem.split("_")[1])] = obj
        return found
    for item in json.loads(path.read_text()):
        info = item.get("info")
        info = json.loads(info) if isinstance(info, str) else info
        meta = (info or [{}])[0].get("metadata") or {}
        pid = str(meta.get("Patient ID") or Path(item.get("filePath", "")).name.split("_")[0])
        if "priorities" in meta:
            found[pid] = meta
    return found


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--records", required=True, type=Path)
    ap.add_argument("--reports", required=True, type=Path)
    ap.add_argument("--review-ids", nargs="*", default=[], help="SEQNs whose AI report goes up for review")
    ap.add_argument("--write-ids", nargs="*", default=[], help="SEQNs given to dietitians to write a report")
    ap.add_argument("--source-label", default="NutriOrion")
    ap.add_argument("--batch", default="real-demo")
    ap.add_argument("--seed", type=int, default=2027)
    ap.add_argument("--first-case", type=int, default=1, help="number of the first neutral title")
    ap.add_argument("--demo-js", action="store_true", help="also write real_cases.js for the demo seed")
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args(argv)

    records = json.loads(a.records.read_text())
    reports = load_reports(a.reports)
    missing = [s for s in a.review_ids + a.write_ids if s not in records]
    no_report = [s for s in a.review_ids if s not in reports]
    overlap = set(a.review_ids) & set(a.write_ids)
    if missing or no_report or overlap:
        print(f"missing records: {missing}; review ids without a report: {no_report}; in both lists: {sorted(overlap)}",
              file=sys.stderr)
        return 2

    # neutral titles: one shuffled numbering across reports and writing cases, so a number says nothing
    ids = [("r", s) for s in a.review_ids] + [("w", s) for s in a.write_ids]
    order = ids[:]
    random.Random(a.seed).shuffle(order)
    title = {k: f"Case {a.first_case + i:03d}" for i, k in enumerate(order)}

    a.out.mkdir(parents=True, exist_ok=True)
    review, write = [], []
    for s in a.review_ids:
        rec, rep = records[s], reports[s]
        review.append({
            # opaque suffix: reviewers can read external ids, so they must not name the source
            "external_id": f"nhanes_{s}_{hashlib.sha1(f'{s}:{a.source_label}'.encode()).hexdigest()[:6]}",
            "title": title[("r", s)], "batch": a.batch,
            "case_md": case_markdown(rec), "body_md": report_markdown(rep),
            "source": {"type": "ai", "label": a.source_label,
                       "meta": {"seqn": s, "dataset_year": rec.get("dataset_year"),
                                "generated": rep.get("timestamp"), "report_file": str(a.reports.name)}},
        })
    for s in a.write_ids:
        rec = records[s]
        write.append({"external_id": f"nhanes_{s}", "title": title[("w", s)], "batch": a.batch,
                      "case_md": case_markdown(rec), "template_md": REPORT_TEMPLATE,
                      "meta": {"seqn": s, "dataset_year": rec.get("dataset_year")}})
    (a.out / "reports.jsonl").write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in review))
    (a.out / "writing_cases.jsonl").write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in write))
    if a.demo_js:
        js = ("// Generated by tools/nutriorion_to_reports.py from real NHANES cases (public-use data) and\n"
              "// NutriOrion reports from the 2025-11 dietitian annotation round. Do not edit by hand.\n"
              f"export const REAL_REPORTS = {json.dumps(review, ensure_ascii=False, indent=1)};\n\n"
              f"export const REAL_WRITING_CASES = {json.dumps(write, ensure_ascii=False, indent=1)};\n\n"
              f"export const REPORT_TEMPLATE = {json.dumps(REPORT_TEMPLATE)};\n")
        (a.out / "real_cases.js").write_text(js)
    print(f"{len(review)} reports, {len(write)} writing cases -> {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
