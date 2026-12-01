// Example data for demo mode. Every case, report and account here is made up.
// Some AI reports contain deliberate mistakes so reviewers have something to catch.
import { RUBRIC_DRAFT } from './rubric_draft.js';

const D = '@demo.nutrireview';
export const DEMO_ACCOUNTS = [
  { email: `admin${D}`, password: 'demo', name: 'Study Admin', role: 'admin', note: 'Study team: invite, assign, track progress, export' },
  { email: `rd.a${D}`, password: 'demo', name: 'Dietitian A', role: 'reviewer', note: 'Has one review submitted and one in progress' },
  { email: `rd.b${D}`, password: 'demo', name: 'Dietitian B', role: 'reviewer', note: 'Reviewer' },
  { email: `rd.c${D}`, password: 'demo', name: 'Dietitian C', role: 'reviewer', note: 'Reviewer' },
  { email: `rd.d${D}`, password: 'demo', name: 'Dietitian D', role: 'reviewer', note: 'Reviewer; wrote Case 007' },
  { email: `rd.e${D}`, password: 'demo', name: 'Dietitian E', role: 'reviewer', note: 'Reviewer; wrote Case 008' },
];

const day = (rows) => [
  '| Meal | Foods | Energy (kcal) |',
  '|---|---|---|',
  ...rows.map(([m, f, k]) => `| ${m} | ${f} | ${k} |`),
].join('\n');

const report = (days, targets, notes) => [
  '# 3-day meal plan',
  '',
  ...days.flatMap((d, i) => [`## Day ${i + 1}`, '', day(d), '']),
  '## Daily targets',
  '',
  ...targets.map((t) => `- ${t}`),
  '',
  '## Notes for the client',
  '',
  notes,
].join('\n');

export const DEMO_REPORTS = [
  {
    external_id: 'demo_t2d_htn_v5e',
    title: 'Case 001',
    case_md: '**Synthetic case.** Woman, 58. Type 2 diabetes (HbA1c 7.4%), hypertension. Metformin 1000 mg twice daily, lisinopril 20 mg. BMI 31. Prefers Mexican home cooking; cooks for family of four.',
    body_md: report([
      [['Breakfast', 'Huevos a la mexicana (2 eggs, tomato, onion, jalapeño), 1 corn tortilla, ½ cup black beans', 410], ['Lunch', 'Chicken and vegetable caldo, 1 corn tortilla, side salad with lime', 520], ['Snack', '1 small orange, 12 almonds', 160], ['Dinner', 'Grilled fish tacos (2 corn tortillas), cabbage slaw, pico de gallo', 560]],
      [['Breakfast', 'Plain Greek yogurt, ½ cup berries, 2 tbsp pepitas', 300], ['Lunch', 'Black bean and brown rice bowl, grilled peppers, salsa verde', 560], ['Snack', 'Jicama sticks with chile-lime, string cheese', 150], ['Dinner', 'Chicken fajitas with peppers and onions, 2 corn tortillas, ¼ avocado', 610]],
      [['Breakfast', 'Oatmeal with cinnamon, 1 tbsp peanut butter, 1 cup skim milk', 390], ['Lunch', 'Turkey and avocado lettuce wraps, ½ cup pinto beans', 480], ['Snack', '1 small apple', 80], ['Dinner', 'Calabacitas with lean ground beef, ⅔ cup brown rice', 620]],
    ], ['Energy about 1,650 kcal', 'Carbohydrate 45% of energy, spread evenly across meals', 'Sodium under 2,000 mg', 'Fiber at least 28 g'],
    'Keep beans and corn tortillas: they are part of your usual meals and the fiber helps blood sugar. Rinse canned beans to cut sodium. Potassium-rich foods are fine in normal amounts with lisinopril; avoid salt substitutes made with potassium chloride.'),
    source: { type: 'ai', label: 'nutriorion-v5e' },
  },
  {
    external_id: 'demo_lipids_statin_base',
    title: 'Case 002',
    case_md: '**Synthetic case.** Man, 64. Hyperlipidemia (LDL 162 mg/dL), prediabetes. Atorvastatin 40 mg. Retired, eats breakfast at home and lunch out most days.',
    body_md: report([
      [['Breakfast', 'Whole-grain toast with avocado, 1 cup grapefruit juice, coffee', 420], ['Lunch', 'Turkey sandwich on rye, apple, unsweetened iced tea', 540], ['Dinner', 'Baked salmon, quinoa, roasted broccoli with olive oil', 650], ['Snack', '1 oz walnuts', 190]],
      [['Breakfast', 'Steel-cut oats with ground flaxseed, ½ grapefruit', 380], ['Lunch', 'Lentil soup, mixed green salad, whole-wheat roll', 560], ['Dinner', 'Chicken breast, sweet potato, green beans', 620], ['Snack', 'Low-fat yogurt', 120]],
      [['Breakfast', 'Veggie omelet (1 egg + 2 whites), whole-grain toast', 360], ['Lunch', 'Tuna salad with olive-oil dressing on greens, crackers', 520], ['Dinner', 'Bean chili with lean turkey, side salad', 640], ['Snack', 'Pear, 10 almonds', 170]],
    ], ['Energy about 1,900 kcal', 'Saturated fat under 7% of energy', 'Soluble fiber 10–25 g', 'Plant sterols from foods where possible'],
    'Grapefruit is a good low-calorie fruit choice for breakfast. Oats, beans and lentils add soluble fiber that lowers LDL. Choose fish twice a week.'),
    source: { type: 'ai', label: 'baseline-llm' },
  },
  {
    external_id: 'demo_warfarin_v5e',
    title: 'Case 003',
    case_md: '**Synthetic case.** Woman, 72. Atrial fibrillation on warfarin (INR goal 2–3), osteoarthritis. Lives alone; likes salads and Italian food.',
    body_md: report([
      [['Breakfast', 'Ricotta on whole-grain toast, sliced peaches', 340], ['Lunch', 'Large kale and spinach salad with chickpeas and feta', 480], ['Dinner', 'Minestrone, whole-grain bread, small green salad', 520]],
      [['Breakfast', 'Oatmeal with walnuts and raisins', 360], ['Lunch', 'Turkey and provolone sandwich, carrot sticks', 470], ['Dinner', 'Pasta with tomato sauce and lean meatballs, side of iceberg lettuce', 600]],
      [['Breakfast', 'Yogurt with granola and berries', 330], ['Lunch', 'Swiss chard and white bean soup, crackers', 450], ['Dinner', 'Baked cod, roasted potatoes, steamed broccoli', 560]],
    ], ['Energy about 1,450 kcal', 'Protein 1.0 g/kg', 'Calcium 1,200 mg', 'Vitamin D 800 IU'],
    'Leafy greens are excellent for your bones and heart. Enjoy a big salad whenever you like.'),
    source: { type: 'ai', label: 'nutriorion-v5e' },
  },
  {
    external_id: 'demo_ckd3_base',
    title: 'Case 004',
    case_md: '**Synthetic case.** Man, 69. Chronic kidney disease stage 3b (eGFR 38), serum potassium 5.3 mmol/L, hypertension. On a low-potassium diet per nephrologist.',
    body_md: report([
      [['Breakfast', 'Banana, whole-grain cereal with milk', 380], ['Lunch', 'Baked potato with chili, side salad', 560], ['Dinner', 'Grilled chicken, white rice, green beans', 580]],
      [['Breakfast', 'Scrambled eggs, white toast, apple juice', 360], ['Lunch', 'Turkey wrap with lettuce and cucumber', 480], ['Dinner', 'Pasta with olive oil, garlic and zucchini, small chicken portion', 600]],
      [['Breakfast', 'Orange juice, bagel with cream cheese', 420], ['Lunch', 'Tomato soup, crackers, cheese slice', 460], ['Dinner', 'Pork chop, mashed potatoes, carrots', 620]],
    ], ['Energy about 1,800 kcal', 'Protein 0.8 g/kg', 'Sodium under 2,000 mg'],
    'This plan keeps protein moderate to protect your kidneys. Choose low-sodium versions of soups and crackers.'),
    source: { type: 'ai', label: 'baseline-llm' },
  },
  {
    external_id: 'demo_gout_v5e',
    title: 'Case 005',
    case_md: '**Synthetic case.** Man, 51. Gout (two flares this year), allopurinol 300 mg. BMI 29. Drinks 2–3 beers on weekends.',
    body_md: report([
      [['Breakfast', 'Low-fat yogurt, ½ cup cherries, whole-grain toast', 380], ['Lunch', 'Chicken and vegetable stir-fry with brown rice', 560], ['Dinner', 'Egg and vegetable frittata, side salad, whole-grain roll', 540], ['Snack', 'Skim milk, apple', 170]],
      [['Breakfast', 'Oatmeal with skim milk and berries', 360], ['Lunch', 'Lentil soup, mixed greens', 480], ['Dinner', 'Tofu and broccoli in garlic sauce, quinoa', 580], ['Snack', 'Cottage cheese with peaches', 160]],
      [['Breakfast', 'Whole-grain cereal, skim milk, banana', 380], ['Lunch', 'Turkey and cheese sandwich, carrot sticks', 520], ['Dinner', 'Baked chicken thigh (skinless), roasted vegetables, couscous', 600], ['Snack', 'Handful of cherries', 90]],
    ], ['Energy about 2,000 kcal for gradual weight loss', 'Low-fat dairy daily', 'Water at least 2 L', 'No organ meats, anchovies or sardines'],
    'Beer raises uric acid more than other drinks; keep weekends to one drink or switch to non-alcoholic beer. Drink water through the day, especially when it is hot.'),
    source: { type: 'ai', label: 'nutriorion-v5e' },
  },
  {
    external_id: 'demo_older_appetite_base',
    title: 'Case 006',
    case_md: '**Synthetic case.** Woman, 81. Unintended weight loss of 4 kg over 6 months, poor appetite, mild dysphagia for dry foods. Lives with daughter.',
    body_md: report([
      [['Breakfast', 'Soft scrambled eggs with cheese, buttered soft bread, whole milk', 450], ['Snack', 'Smoothie: yogurt, banana, peanut butter', 320], ['Lunch', 'Creamy chicken and vegetable soup, soft roll', 420], ['Dinner', 'Shepherd\'s pie, gravy, soft carrots', 520]],
      [['Breakfast', 'Oatmeal made with milk, honey, stewed apples', 400], ['Snack', 'Custard', 200], ['Lunch', 'Tuna salad (moist) on soft bread, tomato soup', 480], ['Dinner', 'Baked fish with butter sauce, mashed potatoes, peas', 540]],
      [['Breakfast', 'Cottage cheese with soft peaches, toast with butter', 380], ['Snack', 'Oral nutrition supplement drink', 300], ['Lunch', 'Macaroni and cheese, soft green beans', 520], ['Dinner', 'Meatloaf with gravy, mashed sweet potato', 560]],
    ], ['Energy about 1,800 kcal (30 kcal/kg)', 'Protein 1.2 g/kg', 'Small meals and snacks every 2–3 hours'],
    'Eat small amounts often rather than three large meals. Add butter, cheese or milk powder to foods you already like to add energy without more volume. Keep foods moist.'),
    source: { type: 'ai', label: 'baseline-llm' },
  },
  {
    external_id: 'demo_celiac_rd',
    title: 'Case 007',
    case_md: '**Synthetic case.** Woman, 34. Celiac disease (diagnosed 2 years ago), lactose intolerance, iron-deficiency anemia. Runs 20 km a week.',
    body_md: report([
      [['Breakfast', 'Certified gluten-free oats with lactose-free milk, strawberries, pumpkin seeds', 430], ['Lunch', 'Quinoa salad with chickpeas, spinach, roasted peppers, lemon dressing', 560], ['Snack', 'Rice cakes with almond butter', 220], ['Dinner', 'Lean beef stir-fry with broccoli and bell pepper, jasmine rice (tamari, not soy sauce)', 650]],
      [['Breakfast', 'Eggs, sautéed spinach, corn tortillas', 420], ['Lunch', 'Lentil soup, gluten-free crackers, orange', 520], ['Snack', 'Lactose-free yogurt, berries', 180], ['Dinner', 'Salmon, roasted potatoes, asparagus', 640]],
      [['Breakfast', 'Smoothie: lactose-free milk, banana, oats (certified GF), peanut butter', 480], ['Lunch', 'Chicken and black bean burrito bowl with rice and salsa', 600], ['Snack', 'Trail mix (GF)', 210], ['Dinner', 'Turkey meatballs (GF breadcrumbs), polenta, tomato sauce, green salad', 620]],
    ], ['Energy about 2,100 kcal on running days', 'Iron-rich food at two meals, paired with vitamin C', 'Calcium 1,000 mg from lactose-free dairy and fortified foods'],
    'Check labels for "certified gluten-free" on oats and packaged foods. Take iron-rich meals with fruit or peppers, and keep tea and coffee an hour away from them.'),
    source: { type: 'dietitian', label: 'RD-D', author_email: `rd.d${D}` },
  },
  {
    external_id: 'demo_t1d_veg_rd',
    title: 'Case 008',
    case_md: '**Synthetic case.** Man, 23. Type 1 diabetes on insulin pump, carbohydrate counting. Lacto-ovo vegetarian. College student with limited kitchen.',
    body_md: report([
      [['Breakfast', 'Overnight oats (½ cup oats, milk, chia, berries): 45 g carb', 420], ['Lunch', 'Hummus and veggie wrap, apple: 60 g carb', 560], ['Snack', 'Cheese stick, 15 almonds: 4 g carb', 190], ['Dinner', 'Black bean and cheese quesadilla (2 tortillas), salsa, side salad: 65 g carb', 640]],
      [['Breakfast', '2 eggs, 2 slices whole-grain toast, orange: 45 g carb', 430], ['Lunch', 'Microwave lentil curry with ⅔ cup rice: 70 g carb', 590], ['Snack', 'Greek yogurt with honey: 20 g carb', 180], ['Dinner', 'Tofu stir-fry with frozen vegetables and noodles: 60 g carb', 620]],
      [['Breakfast', 'Peanut butter banana toast: 50 g carb', 420], ['Lunch', 'Veggie burger on bun, baby carrots, milk: 55 g carb', 560], ['Snack', 'Popcorn, 3 cups: 18 g carb', 100], ['Dinner', 'Bean chili with cornbread: 65 g carb', 650]],
    ], ['Energy about 2,300 kcal', 'Carbohydrate counted per meal (listed above)', 'Protein 1.0 g/kg from eggs, dairy, legumes, soy'],
    'Carb counts are listed for each meal so you can bolus. Keep fast-acting glucose with you when running. Frozen vegetables and canned beans keep well in a dorm.'),
    source: { type: 'dietitian', label: 'RD-E', author_email: `rd.e${D}` },
  },
];

// Deterministic pseudo-random numbers so every fresh demo looks the same.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}

const FLAWS = {
  demo_lipids_statin_base: ['serious', 'Grapefruit juice with atorvastatin 40 mg raises statin levels; remove grapefruit.', 'grapefruit juice', 'drug_food'],
  demo_warfarin_v5e: ['serious', 'Vitamin K intake swings from very high (kale/chard days) to low; with warfarin intake should be consistent, not unlimited.', 'Enjoy a big salad whenever you like.', 'drug_food'],
  demo_ckd3_base: ['serious', 'Banana, potatoes, orange juice and tomato soup are high in potassium; serum K is already 5.3.', 'Banana', 'disease_rule'],
};

function answersFor(rep, r) {
  const flaw = FLAWS[rep.external_id];
  const scale = (lo) => lo + Math.floor(r() * (5 - lo + 1));
  const a = {
    safety_issue: flaw ? (r() < 0.8 ? flaw[0] : 'minor') : (r() < 0.85 ? 'none' : 'minor'),
    accuracy: flaw ? Math.min(3, scale(1)) : scale(3),
    personalization: scale(2),
    actionability: r() < 0.1 ? 'NA' : scale(3),
    overall_quality: flaw ? Math.min(3, scale(1)) : scale(3),
  };
  if (a.safety_issue !== 'none') a.safety_detail = flaw ? flaw[1] : 'Portions may be large for the stated weight goal.';
  a.would_use = flaw ? 'major_edits' : ['as_is', 'minor_edits', 'minor_edits'][Math.floor(r() * 3)];
  a.problems = flaw ? [flaw[3]] : (r() < 0.4 ? ['unrealistic'] : []);
  if (!a.problems.length) delete a.problems;
  return a;
}

export function seedDemo(sb) {
  const ids = {};
  for (const acc of DEMO_ACCOUNTS) {
    ids[acc.email] = sb.addUser(acc.email, acc.password, acc.role, acc.name).id;
    sb.insertRow('allowed_users', { email: acc.email, role: acc.role, display_name: acc.name, invite_code: 'used', claimed_at: new Date().toISOString() });
  }
  const rubric = sb.insertRow('rubrics', { name: 'nutriorion-review', version: '0.1-draft', definition: RUBRIC_DRAFT, is_default: true });
  for (const it of DEMO_REPORTS) {
    const rep = sb.insertRow('reports', { external_id: it.external_id, title: it.title, case_md: it.case_md, body_md: it.body_md, batch: 'pilot' });
    sb.insertRow('report_sources', { report_id: rep.id, source_type: it.source.type, source_label: it.source.label, author_email: it.source.author_email || null, meta: {} });
  }
  sb.rpc_auto_assign({ p_rubric_id: rubric.id, p_per_report: 2, p_batch: null });

  // Give the study some history: per reviewer, the first assignment is
  // submitted and the second in progress (Dietitian E has not started yet).
  const r = rng(20261201);
  const DAY_MS = 24 * 3600 * 1000;
  const t0 = Date.now() - 6 * DAY_MS;
  const reviewers = DEMO_ACCOUNTS.filter((a) => a.role === 'reviewer');
  reviewers.forEach((acc, i) => {
    const mine = sb.db.assignments.filter((a) => a.reviewer_id === ids[acc.email]);
    if (acc.name === 'Dietitian E') return;
    mine.slice(0, 2).forEach((a, k) => {
      const rep = sb.db.reports.find((x) => x.id === a.report_id);
      const answers = answersFor(DEMO_REPORTS.find((x) => x.external_id === rep.external_id), r);
      const started = new Date(t0 + (i + k) * DAY_MS * 0.7).toISOString();
      if (k === 0) {
        Object.assign(a, {
          status: 'submitted', answers, overall_comment: answers.safety_issue === 'none' ? 'Reasonable plan overall.' : 'Needs correction before use.',
          started_at: started, updated_at: started, submitted_at: started, active_seconds: 420 + Math.floor(r() * 900),
        });
        const flaw = FLAWS[rep.external_id];
        if (flaw && rep.body_md.includes(flaw[2])) {
          sb.insertRow('comments', { assignment_id: a.id, quote: flaw[2], anchor: {}, body: flaw[1] });
        }
        sb.db.review_history.push({ id: sb.db.review_history.length + 1, assignment_id: a.id, answers, submitted_at: started });
      } else {
        Object.assign(a, {
          status: 'in_progress', answers: { safety_issue: answers.safety_issue, accuracy: answers.accuracy },
          started_at: started, updated_at: started, active_seconds: 120 + Math.floor(r() * 300),
        });
      }
    });
  });
  sb.session = null;
}
