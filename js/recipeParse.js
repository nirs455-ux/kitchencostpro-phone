// הופך JSON שחילץ ה-AI מתמונת מתכון לטיוטה: כמויות לגרם, והתאמת כל מרכיב למוצר בחומרי הגלם.
// טהור (בלי רשת/DB) - משקף את build_recipe_draft ב-main.py, ונבדק מול אותו קלט בדיוק.
import { getCloseMatches } from "./fuzzyMatch.js";
import { smartMatch, quantityInName, cleanName, sizeInName, formWordConflict, coreTokens, tokenMatch } from "./nameMatch.js";
import { unitWeightG, juiceInfo, juiceFruitName, gramsFromJuiceMl } from "./produceKb.js";
import { RECIPE_CATEGORIES } from "./constants.js";
import { isEggProduct, eggSizeOf, partGrams, guessEggSize } from "./eggs.js";

// נוזלים: 1 מ"ל = 1 גרם (כמו בממשק המתכונים הקיים)
// pinch = קורט / קמצוץ: הערכה של חצי גרם, כדי לא לעצור את הזרימה
export const RECIPE_UNIT_GRAMS = { g: 1, kg: 1000, ml: 1, l: 1000, tbsp: 15, tsp: 5, cup: 240, pinch: 0.5 };
const PINCH_WORD = /(^|\s)(קורט|קמצוץ)(\s+של)?(?=\s|$)/;

export const recipeScanPrompt = (categories = RECIPE_CATEGORIES) =>
    "אתה מערכת לקריאת מתכונים למסעדה. נתח את התמונה/הקובץ וחלץ ממנו את המתכון.\n" +
    "החזר אך ורק JSON תקין, בדיוק בפורמט הזה, בלי שום טקסט נוסף לפני או אחרי:\n" +
    "{\n" +
    '  "transcript": "העתקה מילה במילה של כל השורות שבתמונה, שורה בשורה, בדיוק כפי שהן כתובות",\n' +
    '  "name": "שם המתכון",\n' +
    '  "category": "אחת מ: ' + categories.join(", ") + '",\n' +
    '  "final_weight_g": משקל סופי של המתכון בגרם אם כתוב במפורש, אחרת null,\n' +
    '  "method": "הוראות ההכנה כפי שכתובות במתכון (טקסט חופשי, אפשר בכמה שורות), או null אם אין",\n' +
    '  "ingredients": [\n' +
    '    {"name": "שם המרכיב בעברית", "quantity": 2.5, "unit": "g", "part": null}\n' +
    "  ]\n" +
    "}\n" +
    'part: אם הרכיב כתוב תחת כותרת של חלק (למשל לרוטב, לציפוי), הכותרת הזאת, אחרת null. ' +
    'unit חייב להיות אחד מ: "g" (גרם), "kg" (ק"ג), "ml" (מ"ל), "l" (ליטר), "tbsp" (כף), ' +
    '"tsp" (כפית), "cup" (כוס), "pinch" (קורט או קמצוץ), "unit" (יחידות, למשל 2 ביצים), או null אם לא כתוב. ' +
    "quantity מספר עשרוני (שברים כמו חצי -> 0.5), או null אם לא כתובה כמות. " +
    "אל תמציא מרכיבים או כמויות שלא מופיעים. אם לא ניתן לקרוא שורה בבירור - דלג עליה. " +
    "החזר תמיד אובייקט אחד ולא רשימה. אם בדף כמה חלקים (למשל מתכון ואחריו מסה או רוטב), שים את כל המרכיבים של כל החלקים ברשימה אחת לפי הסדר, " +
    'ובשדה method כתוב כל חלק עם כותרת שלו ("שלב 1: ...", "שלב 2: ..."). שורה עם שני מרכיבים (למשל "300 גרם בצל +100 שומן אווז") פצל לשתי שורות. ' +
    '"קילו" = kg. "קורט" או "קמצוץ": unit "pinch" ו-quantity מספר הקורטים (1 אם לא כתוב). שאר כמויות לא מספריות: quantity null. ' +
    "התמונה עלולה להיות מסובבת: קרא אותה כאילו היא זקופה. קודם העתק את הטקסט כפי שהוא לשדה transcript, בלי לנחש ובלי לתקן, ורק אחר כך בנה את רשימת המרכיבים מתוך ההעתקה. אם מילה לא ברורה, כתוב אותה כפי שהיא נראית.";
export const RECIPE_SCAN_PROMPT = recipeScanPrompt();

const round2 = (x) => Math.round(x * 100) / 100;

// כמו parseFloat, אבל מבין פסיק עשרוני ("1,5" -> 1.5); פסיק ואחריו בדיוק 3 ספרות הוא אלפים ("1,250" -> 1250)
export function parseNum(v) {
    if (typeof v !== "string") return parseFloat(v);
    const s = v.trim();
    return parseFloat(/^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", "."));
}

// "משקל סופי: 10 ק\"ג" בטקסט המתכון: נקרא גם כשהעוזר לא החזיר אותו. בלי יחידה לא מנחשים.
export function finalWeightFromText(text) {
    const m = String(text || "").match(/משקל\s+ה?סופי[^\d\n]{0,25}?(\d+(?:[.,]\d+)?)\s*(ק["״'׳]{0,2}ג|קילו|kg|גרם|גר['׳]|ג['׳])/i);
    if (!m) return null;
    const n = parseNum(m[1]) * (/ק|kg/i.test(m[2]) ? 1000 : 1);
    return n > 0 ? Math.round(n) : null;
}

// העוזר לפעמים מחזיר רשימת חלקים (דף עם "כבד קצוץ" ו"מסה"): מאחדים למתכון אחד. הרכיבים ברצף, ההוראות עם כותרת לכל שלב.
export function mergeParts(parsed) {
    let parts = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.recipes) ? parsed.recipes : parsed && Array.isArray(parsed.parts) ? parsed.parts : null;
    if (!parts) return parsed || {};
    parts = parts.filter((p) => p && typeof p === "object");
    if (!parts.length) return {};
    if (parts.length === 1) return parts[0];
    const first = parts[0];
    const method = parts.map((p, i) => {
        const text = String(p.method || "").trim();
        const title = String(p.name || "").trim();
        return `שלב ${i + 1}${title ? ": " + title : ""}${text ? "\n" + text : ""}`;
    }).join("\n\n");
    return {
        name: first.name,
        category: first.category,
        final_weight_g: parts.every((p) => parseNum(p.final_weight_g) > 0) ? parts.reduce((n, p) => n + parseNum(p.final_weight_g), 0) : null,
        method,
        transcript: parts.map((p) => String(p.transcript || "").trim()).filter(Boolean).join("\n"),
        ingredients: parts.flatMap((p) => (Array.isArray(p.ingredients) ? p.ingredients.map((g) => (g && !g.part && p.name && p !== first ? { ...g, part: p.name } : g)) : [])),
    };
}

// [{name, part}] לשמירה עם המתכון, רק לרכיבים שהיו תחת כותרת של חלק
export const sectionsOf = (draft) => ((draft && draft.ingredients) || []).filter((g) => g.part).map((g) => ({ name: g.original_name, part: g.part }));

export function buildRecipeDraft(parsed, pantryItems, categories = RECIPE_CATEGORIES) {
    parsed = mergeParts(parsed);
    const byName = new Map(pantryItems.map((r) => [r.name.trim().toLowerCase(), r]));

    const name = String(parsed.name || "").trim();
    const category = categories.includes(parsed.category) ? parsed.category : "כללי";
    let finalWeight = parseNum(parsed.final_weight_g);
    finalWeight = Number.isFinite(finalWeight) && finalWeight > 0 ? finalWeight : finalWeightFromText(parsed.transcript);

    const ingredients = [];
    for (const ing of parsed.ingredients || []) {
        let ingName = String((ing && ing.name) || "").trim();
        if (!ingName) continue;
        let qty = parseNum(ing.quantity);
        qty = Number.isFinite(qty) ? qty : null;
        let unit = ing.unit || null;
        // כמות שנכתבה בתוך השם ("עגבניות 200"): השם הוא "עגבניות", והכמות 200
        const inName = qty === null ? quantityInName(ingName) : null;
        if (inName) { qty = inName.qty; unit = unit || inName.unit; ingName = cleanName(ingName); }
        // "קורט מלח": גם כשהעוזר לא סימן יחידה
        if (PINCH_WORD.test(ingName) && (!unit || unit === "unit" || unit === "pinch")) {
            unit = "pinch";
            qty = qty > 0 ? qty : 1;
            ingName = ingName.replace(PINCH_WORD, " ").replace(/\s+/g, " ").trim() || ingName;
        }
        if (unit === "pinch" && !(qty > 0)) qty = 1;

        const key = ingName.toLowerCase();
        let match = byName.get(key) || null;
        let fuzzy = false;
        // "מיץ לימון טרי" = סחוט מלימונים: לא מתאימים למיץ קנוי שיש בחומרי הגלם, אלא מחשבים מהפרי
        const wantsFresh = /טרי|טרייה/.test(ingName) && !!juiceFruitName(ingName);
        if (!match && !wantsFresh) { // התאמה לפי מילים: מתעלמת ממספרים, יחידות וריכוז ("חומץ 5%" מול "חומץ"), ומרבים/יחיד
            const sm = smartMatch(ingName, pantryItems);
            if (sm) { match = sm.item; fuzzy = !sm.exact; }
        }
        // "ביצים L" מול ביצה שמוגדרת L: זיהוי מלא, לא משוער
        const eggOnly = (n) => coreTokens(n).filter((t) => !/^(s|m|l|xl)$/.test(t)).every((t) => /^ביצ(ה|ים)$/.test(t));
        if (fuzzy && match && isEggProduct(match) && /(^|[^A-Za-z])(XL|L|M|S)(?![A-Za-z])/i.test(ingName) && eggOnly(ingName) && eggOnly(match.name) && guessEggSize(ingName) === eggSizeOf(match)) fuzzy = false;
        // "מיץ לימון 300 מ"ל" ובחומרי הגלם יש לימון: מחשבים כמה לימונים צריך (לפי ממוצע)
        let est = null;
        if (!match) {
            const fruit = juiceFruitName(ingName);
            const fm = fruit ? smartMatch(fruit, pantryItems) : null;
            const mlQty = qty > 0 && unit in RECIPE_UNIT_GRAMS && unit !== "g" && unit !== "kg" ? qty * RECIPE_UNIT_GRAMS[unit] : null;
            if (fm && juiceInfo(fm.item.name) && mlQty) {
                match = fm.item;
                fuzzy = true;
                est = { est_mode: "juice", est_n: round2(mlQty), grams: round2(gramsFromJuiceMl(fm.item.name, mlQty)) };
            }
        }
        if (!match) {
            const close = getCloseMatches(key, [...byName.keys()], 1, 0.7);
            // דמיון אותיות: רק כשכל מילות הליבה של המרכיב דומות למילה במוצר (זרעי כמון אינו זרעי כוסברה, מיץ ליים אינו מיץ לימון)
            const coreOk = (cand) => { const qa = coreTokens(ingName), pb = coreTokens(cand); return qa.length > 0 && qa.every((t) => pb.some((u) => tokenMatch(t, u) || getCloseMatches(t, [u], 1, 0.8).length)); };
            if (close.length && !formWordConflict(ingName, byName.get(close[0]).name) && coreOk(byName.get(close[0]).name)) {
                match = byName.get(close[0]);
                fuzzy = true;
            }
        }

        let quantityG = null;
        let eggUnit = false; // "2 ביצים": נשארות ביצים (ספירה), המשקל נשמר רק בשביל העלות
        if (qty !== null && qty > 0) {
            if (unit in RECIPE_UNIT_GRAMS) {
                quantityG = round2(qty * RECIPE_UNIT_GRAMS[unit]);
            } else if (unit === "unit" && match && isEggProduct(match)) {
                quantityG = round2(qty * (Number(match.unit_amount) > 0 ? Number(match.unit_amount) : partGrams(eggSizeOf(match), "whole"))); // משקל הביצה במוצר אם קיים (העלות לפי מחיר ביצה), אחרת לפי הגודל
                eggUnit = true;
            } else if (unit === "unit" && match && match.unit_type === "unit" && match.unit_amount) {
                quantityG = round2(qty * match.unit_amount);
            }
        }

        // "6 עגבניות בינוניות" ובחומרי הגלם עגבניות בק"ג: מעריכים משקל לפי ממוצע (קטנה/בינונית/גדולה)
        if (!est && unit === "unit" && qty > 0 && match && match.unit_type === "weight") {
            const size = sizeInName(String((ing && ing.name) || ""));
            const w = unitWeightG(String((ing && ing.name) || ingName), size) || unitWeightG(match.name, size); // קודם השם שנכתב (שן שום 4 גרם), ואחריו שם המוצר (שום 50 גרם)
            if (w) est = { est_mode: "est_" + size, est_n: qty, grams: round2(qty * w) };
        }
        // קורט במוצר מחומרי הגלם: נשמר כ"קורטים (הערכה)", כך שרואים שזו הערכה ואפשר לשנות
        if (!est && unit === "pinch" && match && !(match.unit_type === "unit" && !(Number(match.unit_amount) > 0))) est = { est_mode: "pinch", est_n: qty, grams: round2(qty * RECIPE_UNIT_GRAMS.pinch) };
        if (est) quantityG = est.grams;

        ingredients.push({
            ...(est ? { est_mode: est.est_mode, est_n: est.est_n } : {}),
            original_name: ingName,
            original_quantity: qty,
            original_unit: unit,
            quantity_g: quantityG,
            ...(eggUnit ? { egg_unit: "unit", egg_part: "whole", egg_n: round2(qty) } : {}),
            pantry_item_id: match ? match.id : null,
            matched_name: match ? match.name : null,
            fuzzy,
            ...(ing.part && ing.part !== "null" ? { part: String(ing.part).trim().slice(0, 60) } : {}),
        });
    }
    const method = String(parsed.method || "").trim() || null;
    return { name, category, final_weight: finalWeight, method, ingredients, ...(String(parsed.transcript || "").trim() ? { transcript: String(parsed.transcript).trim() } : {}) };
}
