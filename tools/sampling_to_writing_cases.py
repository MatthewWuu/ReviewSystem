"""Turn the NutriOrion validation-study case packets into writing cases for dietitians.

  srun -p h200hour --mem=4G -c 2 -t 00:10:00 python3 tools/sampling_to_writing_cases.py \
    --packets ../FIM-Agent/docs/nutriorion_sampling_2026-12-01/supporting/case_inputs \
    --role pilot --batch pilot --out out/pilot

Input: one observed_case_input_v1 JSON per patient (NO-P001 ... pilot, NO-E001 ... formal), built by
docs/nutriorion_sampling_2026-12-01/production/prepare_case_inputs.py in FIM-Agent.

Output: writing_cases.jsonl for Admin -> Writing, one case per patient-day (the study's unit is a
daily report), external_id "<study_id>_d<day>", case_group "<study_id>" so both days of a patient
go to the same writer. Each case shows the patient profile and that day's 24-hour recall only.

Shown to the writer: age, sex, race/ethnicity, education, family income-to-poverty ratio; measured
height, weight, BMI; self-reported clinician diagnoses; physical activity answers; prescription
medicines with days used (no dose or timing exists in NHANES); the day's food list with time and
eating occasion, official day totals and food-group amounts.
Never shown: SEQN, survey cycle details beyond the release, selection or review flags, model-lineage
flags, and anything about other study arms.
"""
import argparse
import json
import sys
from pathlib import Path

# The report structure the study protocol asks for (eight required contents). Guidance sits in
# <!-- comments -->, which the site removes on submission.
TEMPLATE = """## Dietary assessment
<!-- What this day's intake shows: main foods and drinks, energy and key nutrients compared with this person's needs. -->

## Prioritized concerns
<!-- Most important first. Say why each matters for this person (stroke history, conditions, medicines). -->
1.
2.
3.

## Quantitative targets
<!-- Daily targets with numbers, e.g. sodium < 1,500 mg, fiber 25 g, energy 1,800 kcal. -->

| Nutrient or food group | Target | Reason |
|---|---|---|
|  |  |  |

## Substitutions
<!-- Swap specific foods from this day for better choices, with portions. -->

| Current food and portion | Replace with (portion) | Why |
|---|---|---|
|  |  |  |

## Recommended day (food record)
<!-- A complete day of eating that meets your targets, with portions. -->

| Meal | Foods and portions |
|---|---|
| Breakfast |  |
| Lunch |  |
| Dinner |  |
| Snacks and drinks |  |

## Drug–nutrient cautions
<!-- Interactions between the listed medicines and foods, supplements or alcohol. Write "None identified" if there are none. -->
-

## Missing data and limitations
<!-- What you would need to know but the case does not say (e.g. labs, doses, swallowing, preferences). -->
-

## Follow-up
<!-- What to monitor, when to reassess, when to refer. -->
-
"""

YES_NO = {1: "Yes", 2: "No", 3: "Borderline", 7: "Refused", 9: "Don't know"}
CONDITIONS = [  # NHANES questionnaire items: "Has a doctor or other health professional ever told you ..."
    ("MCQ160F", "Stroke"), ("BPQ020", "High blood pressure"), ("DIQ010", "Diabetes"),
    ("MCQ160B", "Congestive heart failure"), ("MCQ160C", "Coronary heart disease"), ("MCQ160D", "Angina"),
    ("MCQ160E", "Heart attack"), ("KIQ022", "Weak or failing kidneys"), ("MCQ220", "Cancer or malignancy"),
    ("MCQ160A", "Arthritis"),
]
ACTIVITY = [
    ("vigorous_work_status", "Vigorous work activity"), ("moderate_work_status", "Moderate work activity"),
    ("active_transport_status", "Walks or bicycles for transport"),
    ("vigorous_recreation_status", "Vigorous recreational activity"),
    ("moderate_recreation_status", "Moderate recreational activity"),
    ("vigorous_leisure_30d_status", "Vigorous leisure activity, past 30 days"),
    ("moderate_leisure_30d_status", "Moderate leisure activity, past 30 days"),
]
OCCASION = {1: "Breakfast", 2: "Lunch", 3: "Dinner", 4: "Supper", 5: "Brunch", 6: "Snack", 7: "Drink",
            8: "Infant feeding", 9: "Extended consumption", 10: "Desayuno (breakfast)", 11: "Almuerzo (lunch/breakfast)",
            12: "Comida (lunch)", 13: "Merienda (snack)", 14: "Cena (dinner)", 15: "Entre comida (snack)",
            16: "Botana (snack)", 17: "Bocadillo (snack)", 18: "Tentempié (snack)", 19: "Bebida (drink)",
            91: "Other", 99: "Don't know"}
WEEKDAY = {1: "Sunday", 2: "Monday", 3: "Tuesday", 4: "Wednesday", 5: "Thursday", 6: "Friday", 7: "Saturday"}
TOTALS = [  # official day totals: (code, label, unit, decimals)
    ("KCAL", "Energy", "kcal", 0), ("PROT", "Protein", "g", 0), ("CARB", "Carbohydrate", "g", 0),
    ("SUGR", "Total sugars", "g", 0), ("FIBE", "Dietary fiber", "g", 1), ("TFAT", "Total fat", "g", 0),
    ("SFAT", "Saturated fat", "g", 0), ("CHOL", "Cholesterol", "mg", 0), ("SODI", "Sodium", "mg", 0),
    ("POTA", "Potassium", "mg", 0), ("CALC", "Calcium", "mg", 0), ("PHOS", "Phosphorus", "mg", 0),
    ("MAGN", "Magnesium", "mg", 0), ("IRON", "Iron", "mg", 1), ("VD", "Vitamin D", "mcg", 1),
    ("VK", "Vitamin K", "mcg", 0), ("VB12", "Vitamin B12", "mcg", 1), ("FOLA", "Folate", "mcg", 0),
    ("ALCO", "Alcohol", "g", 1), ("CAFF", "Caffeine", "mg", 0),
]
FOOD_GROUPS = [  # FPED components summed over the day
    ("F_TOTAL", "Fruit", "cup eq."), ("F_JUICE", "  of which juice", "cup eq."), ("V_TOTAL", "Vegetables", "cup eq."),
    ("V_DRKGR", "  of which dark green", "cup eq."), ("G_WHOLE", "Whole grains", "oz eq."),
    ("G_REFINED", "Refined grains", "oz eq."), ("D_TOTAL", "Dairy", "cup eq."),
    ("PF_MPS_TOTAL", "Meat, poultry, seafood", "oz eq."), ("PF_EGGS", "Eggs", "oz eq."),
    ("PF_NUTSDS", "Nuts and seeds", "oz eq."), ("PF_LEGUMES", "Legumes (as protein)", "oz eq."),
    ("ADD_SUGARS", "Added sugars", "tsp eq."), ("SOLID_FATS", "Solid fats", "g"), ("OILS", "Oils", "g"),
]


def as_obj(x):
    return json.loads(x) if isinstance(x, str) else (x or {})


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f else f


def fmt(v, d=0):
    f = num(v)
    return None if f is None else f"{f:,.{d}f}"


def cell(x) -> str:
    return " ".join(str(x if x is not None else "").replace("|", "/").split())


def clock(seconds) -> str:
    s = num(seconds)
    if s is None:
        return ""
    s = int(s) % 86400
    return f"{s // 3600:02d}:{(s % 3600) // 60:02d}"


def patient_section(p: dict) -> list[str]:
    d = p["demographics"]
    raw, lab = d["raw_variables"], d["labels"]
    sex = str(lab.get("sex_label") or "").lower()
    age = num(raw.get("RIDAGEYR"))
    who = {"female": "woman", "male": "man"}.get(sex, "person")
    parts = [f"{int(age)}-year-old {who}" if age is not None else f"{who.capitalize()} of unknown age"]
    if age is not None and age >= 80:
        parts[0] += " (NHANES top-codes age: 80 means 80 or older; 85 or older in 2005–2006)"
    if lab.get("race_label"):
        parts.append(lab["race_label"])
    line = ", ".join(parts) + "."
    if lab.get("education_label"):
        line += f" Education: {lab['education_label']}."
    pir = fmt(raw.get("INDFMPIR"), 2)
    line += f" Family income-to-poverty ratio: {pir}." if pir else " Family income-to-poverty ratio: not reported."
    if sex == "female" and age is not None and age < 60:
        preg = raw.get("RIDEXPRG")
        line += " Pregnancy: not pregnant." if num(preg) == 2 else " Pregnancy status: not recorded."
    a = p["anthropometrics"]["raw_variables"]
    out = ["### Patient", "", line, "",
           "| Measure | Value |", "|---|---|",
           f"| Height | {fmt(a.get('BMXHT'), 1) + ' cm' if fmt(a.get('BMXHT')) else 'not measured'} |",
           f"| Weight | {fmt(a.get('BMXWT'), 1) + ' kg' if fmt(a.get('BMXWT')) else 'not measured'} |",
           f"| BMI | {fmt(a.get('BMXBMI'), 1) + ' kg/m²' if fmt(a.get('BMXBMI')) else 'not measured'} |", ""]
    c = p["self_reported_clinical_conditions"]["raw_variables"]
    out += ["### Diagnoses ever reported (told by a doctor or health professional; self-report)", "",
            "| Condition | Answer |", "|---|---|"]
    for code, label in CONDITIONS:
        v = num(c.get(code))
        out.append(f"| {label} | {YES_NO.get(int(v), 'not asked') if v is not None else 'not asked'} |")
    out += ["", "No laboratory values (blood pressure readings, lipids, glucose, kidney function) are included in this case.", ""]
    pa = p.get("physical_activity", {}).get("source_values", {})
    acts = [f"{label}: {str(pa[k]).lower()}" for k, label in ACTIVITY if pa.get(k) not in (None, "")]
    out += ["### Physical activity (questionnaire)", "", "; ".join(acts) + "." if acts else "Not reported.", ""]
    return out


def medication_section(p: dict) -> list[str]:
    rx = p.get("prescription_products", {})
    recs = rx.get("records") or []
    used = [r for r in recs if num(r["raw_variables"].get("RXDUSE")) == 1]
    out = ["### Prescription medicines (past 30 days)", ""]
    if not recs or (not used and all(num(r["raw_variables"].get("RXDUSE")) == 2 for r in recs)):
        return out + ["No prescription medicine taken in the past 30 days.", ""]
    if not used:
        return out + ["Prescription use not known (refused or don't know).", ""]
    out += ["| Medicine | Days used so far |", "|---|---|"]
    seen = set()
    for r in used:
        v = r["raw_variables"]
        name = str(v.get("RXDDRUG") or "").strip()
        if r.get("name_missing_or_placeholder") or not name or name.isdigit():
            name = "Unidentified medicine (name not recorded)"
        days = fmt(v.get("RXDDAYS"))
        key = (name, days)
        if key in seen:
            continue
        seen.add(key)
        out.append(f"| {cell(name.title() if name.isupper() else name)} | {days or 'not reported'} |")
    out += ["", "Doses and timing are not available in this data.", ""]
    return out


def day_section(p: dict, day: dict) -> list[str]:
    n = int(day["day"])
    foods = sorted(day["foods"], key=lambda f: int(f.get("food_line") or 0))
    pre = f"DR{n}"
    wd = num(foods[0]["raw_variables"].get(f"{pre}DAY")) if foods else None
    title = f"### Food intake, Day {n} (24-hour recall" + (f", a {WEEKDAY.get(int(wd))}" if wd else "") + ")"
    out = [title, "", "| Time | Occasion | Food or drink | Amount (g) |", "|---|---|---|---|"]
    for f in foods:
        v = f["raw_variables"]
        occ = num(v.get(f"{pre}_030Z"))
        out.append(f"| {clock(v.get(f'{pre}_020'))} | {OCCASION.get(int(occ), '') if occ is not None else ''} | "
                   f"{cell(f.get('description'))} | {fmt(f.get('amount_grams')) or '—'} |")
    tot = as_obj(day.get("official_nutrient_totals"))
    out += ["", f"### Day {n} totals (foods and drinks; supplements not included)", "", "| Nutrient | Amount |", "|---|---|"]
    for code, label, unit, d in TOTALS:
        val = fmt(tot.get(code), d)
        out.append(f"| {label} | {val + ' ' + unit if val is not None else 'not available'} |")
    fg = as_obj(day.get("fped_derived_daily_components"))
    if fg:
        out += ["", "| Food group | Amount |", "|---|---|"]
        for code, label, unit in FOOD_GROUPS:
            val = fmt(fg.get(code), 1)
            if val is not None:
                out.append(f"| {label.strip() if not label.startswith('  ') else '↳ ' + label.strip()} | {val} {unit} |")
    return out + [""]


def case_markdown(p: dict, day: dict) -> str:
    release = p["source_key"]["cycle"]
    lines = patient_section(p) + medication_section(p) + day_section(p, day)
    lines += [f"Source: NHANES {release} public-use data (examination, questionnaires and the official dietary recall)."]
    return "\n".join(lines).strip() + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--packets", required=True, type=Path)
    ap.add_argument("--role", choices=["pilot", "formal", "all"], default=None, help="NO-P* pilot, NO-E* formal")
    ap.add_argument("--ids", nargs="*", default=None, help="study ids, e.g. NO-E001 NO-E002")
    ap.add_argument("--days", nargs="*", type=int, default=[1, 2])
    ap.add_argument("--batch", required=True)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args(argv)

    files = sorted(a.packets.glob("NO-*.json"))
    if a.ids:
        files = [f for f in files if f.stem in set(a.ids)]
        missing = set(a.ids) - {f.stem for f in files}
        if missing:
            print(f"no packet for {sorted(missing)}", file=sys.stderr)
            return 2
    elif a.role in ("pilot", "formal"):
        files = [f for f in files if f.stem.startswith("NO-P" if a.role == "pilot" else "NO-E")]
    elif a.role is None:
        print("give --role or --ids", file=sys.stderr)
        return 2

    out, problems = [], []
    for f in files:
        p = json.loads(f.read_text(encoding="utf-8"))
        if p.get("schema_version") != "observed_case_input_v1":
            problems.append(f"{f.name}: unexpected schema {p.get('schema_version')}")
            continue
        sid = p["study_id"]
        for day in p["dietary_days"]:
            n = int(day["day"])
            if n not in a.days:
                continue
            if not day.get("foods"):
                problems.append(f"{sid} day {n}: no foods")
                continue
            out.append({
                "external_id": f"{sid}_d{n}", "title": f"{sid} · Day {n}", "batch": a.batch, "case_group": sid,
                "case_md": case_markdown(p, day), "template_md": TEMPLATE,
                # study id only: the SEQN key stays in the sampling files, since writers can read meta
                "meta": {"study_id": sid, "day": n, "sample_role": p.get("sample_role"), "packet": f.name},
            })
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "writing_cases.jsonl").write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in out), encoding="utf-8")
    for x in out[:2]:
        (a.out / f"preview_{x['external_id']}.md").write_text(x["case_md"] + "\n---\n\n" + TEMPLATE, encoding="utf-8")
    print(f"{len(out)} writing cases from {len(files)} patients -> {a.out}")
    for pr in problems:
        print("WARNING", pr, file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
