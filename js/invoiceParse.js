import { CATEGORY_GROUPS, UNIT_TYPES } from "./constants.js";
import { DEPOSIT_NAME } from "./deposits.js";
// פרסור סריקת חשבונית/קבלה - טהור (בלי רשת/DB). משקף את INVOICE_SCAN_PROMPT, merge_discount_lines ו-compute_stock_factor
// ב-main.py, ונבדק מול אותם קלטים בדיוק (tests/invoice_parse.verify.*).

export const INVOICE_SCAN_PROMPT =
    "אתה מערכת לניתוח חשבוניות וקבלות של מסעדה. נתח את התמונה הזו וחלץ ממנה מידע.\n" +
    "החזר אך ורק JSON תקין, בדיוק בפורמט הזה, בלי שום טקסט נוסף לפני או אחרי:\n" +
    "{\n" +
    '  "supplier_name": "שם הספק (העסק שהוציא את המסמך) אם מופיע בבירור, אחרת null",\n' +
    '  "customer_name": "שם הלקוח (מי שמקבל את המסמך) אם מופיע, אחרת null",\n' +
    '  "invoice_date": "תאריך בפורמט YYYY-MM-DD אם מופיע, אחרת null",\n' +
    '  "invoice_total": 123.45,\n' +
    '  "invoice_number": "מספר החשבונית או תעודת המשלוח כפי שמודפס (ספרות), אחרת null",\n' +
    '  "totals": {"taxable": 75.75, "exempt": 77.6, "subtotal": 153.35, "vat": 13.64, "total": 166.99},\n' +
    '  "page": 1,\n' +
    '  "pages": 2,\n' +
    '  "items": [\n' +
    '    {"name": "שם המוצר בעברית", "quantity": 1.0, "unit_price": 10.0, "line_total": 10.0, "line_kind": "product", "is_discount": false, "category_guess": "ירקניה", "unit_guess": "weight"}\n' +
    "  ],\n" +
    '  "unplaced_amounts": []\n' +
    "}\n" +
    "הספק הוא מי שהוציא את המסמך: השם הגדול או הלוגו שבראש הדף (מעל או ליד הכותרת), ליד המילים חשבונית / תעודת משלוח / קבלה. מי שכתוב אחרי 'לכבוד', 'לקוח' או 'קוד לקוח' הוא הלקוח (הקונה) ולא הספק: את שמו החזר רק ב-customer_name. " +
    "name הוא שם המוצר כפי שמודפס בשורה, בלי להחליף אותו במוצר דומה ובלי להוסיף מוצרים שלא מופיעים. אם בסוגריים כתוב שם הספק או היצרן (למשל '(מהדרין)'), השמט אותו מהשם. שם בסוגריים בשורת מוצר הוא מותג או יצרן ולא הספק. " +
    "quantity חייב להיות מספר: הכמות או המשקל שנקנו, מעמודת הכמות בלבד (לא מעמודת תכולה או יחידות באריזה). כשהמחיר הוא לק\"ג והסכום בשורה הוא משקל כפול מחיר (גם כשיש עמודה נפרדת של שקים, ארגזים או יחידות), quantity הוא המשקל שמוכפל במחיר, כך ש-quantity כפול unit_price יוצא בדיוק line_total. unit_price הוא מספר, או null אם בשורה לא מודפס מחיר ולא סכום: אל תעתיק לשדה המחיר את הכמות או המשקל, ואל תמציא מחיר. line_total הוא הסכום שמודפס בשורה (יכול להיות שלילי). " +
    "אם לא ניתן לקרוא שורה בבירור - דלג עליה. אל תמציא נתונים שלא מופיעים בתמונה.\n" +
    "שורת מבצע/הנחה נפרדת (למשל 'מבצע 3 ב-50', שורה עם סכום שלילי מתחת למוצר, או הנחה כללית על כל החשבונית): " +
    "החזר אותה כשורה נפרדת עם is_discount=true ו-line_total=סכום ההנחה כפי שמודפס (שלילי). " +
    "אל תפחית את ההנחה בעצמך ממחיר המוצר, ואל תשנה את quantity/unit_price של המוצר עצמו. בכל שאר השורות is_discount=false.\n" +
    "אם בשורה עצמה יש עמודות מחיר מחירון, אחוז הנחה ומחיר אחרי הנחה: unit_price הוא המחיר אחרי ההנחה (מה ששולם ליחידה), ואל תחזיר שורת הנחה נפרדת עבורה.\n" +
    "אם בשורה יש עמודת סכום הנחה ועמודת סה\"כ אחרי הנחה, בלי מחיר ליחידה אחרי הנחה: line_total הוא הסה\"כ אחרי ההנחה (העמודה האחרונה), unit_price הוא הסה\"כ הזה חלקי הכמות, ואל תחזיר שורת הנחה נפרדת.\n" +
    "החזרה או זיכוי של מוצר (מוצר שהוחזר, פיקדון שהוחזר): שורה עם שם המוצר, is_discount=false ו-line_total שלילי כפי שמודפס.\n" +
    "category_guess: הקטגוריה המתאימה ביותר למוצר, אחת מהבאות בלבד: מהים, קצביה, ירקניה, יבשים, מחלבה, בר, מחסן (ניקיון/חד-פעמי). " +
    "unit_guess: weight אם המוצר נמכר לפי משקל, liter אם נוזל לפי נפח, unit אם נמכר ביחידות/חבילות/גבעולים.\n" +
    "invoice_total הוא הסכום הסופי לתשלום כולל מע\"מ כפי שמודפס בתחתית הקבלה (מספר), או null אם לא מופיע בבירור.\n" +
    "totals: סיכומי החשבונית כפי שמודפסים בתחתית, מספרים או null אם לא מופיעים: taxable=סה\"כ חייב במע\"מ, exempt=סה\"כ לא חייב במע\"מ, subtotal=סה\"כ ללא מע\"מ, vat=סכום המע\"מ, total=סה\"כ כולל מע\"מ. העתק בדיוק כפי שכתוב, אל תחשב בעצמך.\n" +
    "line_kind לכל שורה, לפי משמעותה ולא לפי המילים שבה: product (מוצר שנקנה), deposit_returnable (פיקדון על אריזה שחוזרת לספק: חבית, ארגז, פלסטטון, משטח), deposit_nonreturnable (פיקדון בקבוקים או אריזה שלא חוזרת), fee (חיוב נלווה שאינו מוצר: אגרה, משלוח, דלק, שירות), discount (הנחה או מבצע), return (החזרה או זיכוי). " +
    "חיוב שמודפס כשורה בלי כמות (למשל אגרה) הוא שורה: quantity 1 ו-unit_price הסכום. אל תחזיר כשורה עיגול של אגורות שבסיכום התחתון.\n" +
    'חיוב שמשפיע על הסכום אבל מופיע רק בטבלת אריזות, בהערה או בטקסט חופשי (למשל "חיוב בגין ארגז 20 ש\"ח" עם כמות בטבלת האריזות): אל תוסיף אותו ל-items, אלא ל-unplaced_amounts בפורמט [{"text": "תיאור קצר", "quantity": 6, "unit_price": 20, "amount": 120, "line_kind": "deposit_returnable"}]. אם אין כאלה: מערך ריק.\n' +
    "אם התמונה מסובבת או הפוכה, קרא אותה לפי כיוון הטקסט. אם כתוב 'עמוד X מתוך Y', החזר page ו-pages כמספרים, אחרת null. אל תקרא כסכום החשבונית יתרת חוב, סכום מצטבר של לקוח או סיכום של מסמך אחר.\n" +
    "שים לב במיוחד לשנה בתאריך: העתק אותה בדיוק כפי שהיא כתובה בתמונה, ספרה ספרה - אל תנחש ואל תעגל אותה.";

// זיהוי מסמך שאינו חשבונית (למשל מתכון שהועלה בטעות), באותה קריאה
export const DOC_KIND_PROMPT = '\nבנוסף, בשדה העליון הוסף doc_kind: "invoice" לחשבונית, קבלה, תעודת משלוח, זיכוי או הזמנה מספק; "recipe" למתכון או הוראות הכנה; "other" לכל מסמך אחר. בספק - החזר "invoice".';

// הפרומפט הרגיל, ובנוסף רשימת המוצרים שבמזווה: ה-AI בוחר לכל שורה את המוצר הקיים לפי משמעותו (לא לפי דמיון אותיות)
export function invoicePromptWithPantry(names, suppliers = []) {
    const list = [...new Set((names || []).map((n) => String(n).trim()).filter(Boolean))].slice(0, 700);
    const sups = [...new Set((suppliers || []).map((n) => String(n).trim()).filter(Boolean))].slice(0, 200);
    const supPart = sups.length
        ? "\nבנוסף, בשדה העליון הוסף supplier_match: השם המדויק, תו אחר תו, של הספק מהרשימה שלמטה אם זה אותו עסק שהוציא את המסמך, גם כשהכתיב או הקריאה שונים מעט (אות אחרת, קיצור, בע\"מ), או null אם אין ברשימה ספק כזה. supplier_name נשאר כפי שמודפס בחשבונית.\nרשימת הספקים:\n" + sups.join("\n")
        : "";
    if (!list.length) return INVOICE_SCAN_PROMPT + supPart;
    return INVOICE_SCAN_PROMPT + supPart + "\n" +
        "בנוסף, בכל פריט הוסף שדה pantry_match: השם המדויק, תו אחר תו, של המוצר מהרשימה שלמטה שהשורה מתייחסת אליו, או null אם אין ברשימה מוצר כזה. הרשימה היא רק לצורך התאמה: אל תוסיף שורות בגללה, ואל תשנה את name לפיה - name נשאר כפי שמודפס בחשבונית. " +
        "התאם לפי משמעות המוצר ולא לפי דמיון אותיות: תפוז ותפוח הם מוצרים שונים. ריבוי או יחיד, מותג, מקור וגודל אריזה לא משנים את המוצר.\n" +
        "חשוב כמו שף ומנהל מטבח ותיק: זה אותו מוצר רק אם טבח היה משתמש בזה במקום זה בלי לשנות את המתכון. " +
        "אותו מוצר, הבדל של הכנה מוקדמת, טריות, מותג או איכות: בצל מקולף ובצל, חזה עוף טרי וחזה עוף. " +
        "מוצרים שונים, הבדל של מקור, סוג, זן, טחינה, ייבוש או עיבוד: חומץ בלסמי וחומץ תפוחים, אורז בסמטי ואורז יסמין, פפריקה מתוקה ופפריקה חריפה, ג'ינג'ר טחון וג'ינג'ר טרי. " +
        "כשאתה בטוח שזה אותו מוצר: pantry_match. כשמוצר שונה: null, ואל תציע אותו. " +
        "רק כשטבח מנוסה באמת היה צריך לשאול (למשל כששם אחד כללי והשני מפרט סוג שיכול להיות שונה): השאר pantry_match=null והוסף שדה pantry_maybe עם השם המדויק מהרשימה.\n" +
        "מלפפון עם גודל כמו 81/95 הוא מלפפון חמוץ. אורזו הוא פסטה ולא אורז. קמח 00 וקמח 0 הם קמחים שונים.\n" +
        "ההתאמה לא משנה את name: העתק אותו מהשורה במלואו, מילה במילה, כולל מילים כמו 'לפיצה', 'טרי' או 'קלוף'.\n" +
        "רשימת המוצרים במזווה:\n" + list.join("\n");
}

// כמו float() של פייתון: null/ריק/לא-מספר -> null
export function toFloat(v) {
    if (v === null || v === undefined || v === "") return null;
    let s = v;
    // טקסט עם פסיק: "12,50" = עשרוני, "1,250" או "1,250.50" = אלפים (Number("12,50") היה NaN והשורה נזרקה)
    if (typeof v === "string" && v.includes(",")) {
        const t = v.trim().replace(/\s/g, "");
        if (/^-?\d+,\d{1,2}$/.test(t)) s = t.replace(",", ".");
        else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) s = t.replace(/,/g, "");
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
}

function truthy(v) {
    if (typeof v === "string") return ["true", "1", "yes"].includes(v.trim().toLowerCase());
    return Boolean(v);
}

// סיכומי מע"מ מהחשבונית כפי שמודפסים: { taxable, exempt, subtotal, vat, total } - מספרים או null. null אם אין אף אחד.
export function cleanVatTotals(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const out = {};
    let any = false;
    for (const k of ["taxable", "exempt", "subtotal", "vat", "total"]) {
        const n = toFloat(raw[k]);
        out[k] = n === null ? null : Math.round(n * 100) / 100;
        if (out[k] !== null) any = true;
    }
    return any ? out : null;
}

// שורות הסיכום בסדר שבו הן מופיעות בחשבונית (רק מה שקיים): [[תווית, סכום]]
export function vatLines(vat) {
    if (!vat) return [];
    return [['סה"כ חייב במע"מ', vat.taxable], ['סה"כ לא חייב במע"מ', vat.exempt], ['סה"כ ללא מע"מ', vat.subtotal], ['סכום המע"מ', vat.vat], ['סה"כ כולל מע"מ', vat.total]].filter(([, v]) => v !== null && v !== undefined);
}

// הסכום שאליו משווים את סכום השורות (שהוא לפני מע"מ): "סה"כ ללא מע"מ", או "כולל מע"מ פחות המע"מ"; רק בלי שניהם: הסכום הסופי.
// מחזיר { ref, label } או null כשאין עם מה להשוות.
export function totalsReference(vat, printedTotal) {
    if (vat && vat.subtotal != null) return { ref: vat.subtotal, label: 'סה"כ ללא מע"מ' };
    const total = vat && vat.total != null ? vat.total : printedTotal;
    if (total != null && vat && vat.vat != null) return { ref: Math.round((total - vat.vat) * 100) / 100, label: 'סה"כ ללא מע"מ' };
    if (total != null) return { ref: total, label: "סכום החשבונית" };
    return null;
}

// סוגי שורה שה-AI מסווג לפי משמעות. deposit_returnable מתורגם ל-keg (חבית/מכל) או crate (ארגז/פלסטטון/אחר), deposit_nonreturnable ל-bottle
export const NON_PRODUCT_KINDS = ["deposit_returnable", "deposit_nonreturnable", "fee"];
const KEG_WORDS = /חבית|חביות|מכל|קג/;
export function depositFromKind(kind, name) {
    if (kind === "deposit_nonreturnable") return "bottle";
    if (kind === "deposit_returnable") return KEG_WORDS.test(String(name ?? "")) ? "keg" : "crate";
    return null;
}

// חיובים שמופיעים רק בטבלת אריזות או בטקסט חופשי ולא כשורה: [{ text, quantity, unit_price, amount, line_kind }]. הצעות בלבד, המשתמש מוסיף בלחיצה
export function parseUnplaced(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const u of raw) {
        if (!u || typeof u !== "object" || Array.isArray(u)) continue;
        const text = String(u.text ?? u.name ?? "").trim();
        let q = toFloat(u.quantity);
        let p = toFloat(u.unit_price);
        let amount = toFloat(u.amount);
        if (q === null || !(q > 0)) q = 1;
        if (amount === null && p !== null) amount = round(q * p, 2);
        if (p === null && amount !== null) p = round(amount / q, 4);
        if (!text || amount === null || !(amount > 0)) continue;
        const kind = NON_PRODUCT_KINDS.includes(String(u.line_kind ?? "").trim()) ? String(u.line_kind).trim() : "fee";
        out.push({ text, quantity: q, unit_price: p, amount: round(amount, 2), line_kind: kind });
        if (out.length >= 10) break;
    }
    return out;
}

// "עמוד X מתוך Y": { page, pages } רק כשיש יותר מעמוד אחד, אחרת null
export function parsePageInfo(parsed) {
    const page = Math.round(toFloat(parsed && parsed.page) ?? 0);
    const pages = Math.round(toFloat(parsed && parsed.pages) ?? 0);
    return page >= 1 && pages > 1 && pages >= page && pages <= 50 ? { page, pages } : null;
}

// פער בין סכום השורות לסכום המודפס. status: ok (עד tolerance), missing (חסר בשורות), extra (השורות גבוהות). match = חיוב מוצע מ-unplaced שמסביר את הפער
export function reconcileGap(sum, cmp, unplaced = [], tolerance = 1) {
    if (!cmp || cmp.ref == null) return null;
    const gap = round(cmp.ref - sum, 2);
    if (Math.abs(gap) < tolerance) return { gap, status: "ok", match: null, label: cmp.label, ref: cmp.ref };
    let match = null;
    if (gap > 0) {
        const one = unplaced.find((u) => Math.abs(u.amount - gap) <= 0.05);
        if (one) match = [one];
        else if (unplaced.length > 1 && Math.abs(unplaced.reduce((n, u) => n + u.amount, 0) - gap) <= 0.05) match = unplaced.slice();
    }
    return { gap, status: gap > 0 ? "missing" : "extra", match, label: cmp.label, ref: cmp.ref };
}

// הנחה בעמודה (מחירון, סכום הנחה, סה"כ אחרי הנחה) בלי מחיר ליחידה אחרי הנחה: אם סכום השורות לפי הסה"כ של כל שורה שווה לסה"כ המודפס,
// הוכח שאלה הסכומים ששולמו, והמחיר ליחידה הוא סה"כ חלקי כמות (המחיר ששולם נכנס לחומרי הגלם). בלי ההוכחה לא נוגעים בכלום.
export function applyNetTotals(rows, cmp, unplaced = [], tolerance = 1) {
    const list = rows || [];
    if (!cmp || cmp.ref == null || !list.some((r) => r.net_total != null)) return list;
    const sum = list.reduce((n, r) => n + (r.promo ? -1 : 1) * (r.net_total != null ? r.net_total : (r.quantity || 0) * (r.unit_price || 0)), 0);
    const extra = unplaced.reduce((n, u) => n + (u.amount || 0), 0);
    if (Math.abs(sum - cmp.ref) > tolerance && Math.abs(sum + extra - cmp.ref) > tolerance) return list;
    for (const r of list) {
        if (r.net_total == null) continue;
        r.quantity = r.net_qty;
        r.unit_price = round(r.net_total / r.net_qty, 4);
        // הפרש זעיר (עד חצי אחוז) הוא עיגול של המחיר ליחידה ולא הנחה: המחיר מדויק לפי מה ששולם, בלי הודעת הנחה
        const off = round(r.net_qty * r.net_list_price - r.net_total, 2);
        if (off > 0.005 * r.net_qty * r.net_list_price) { r.list_unit_price = r.net_list_price; r.discount_applied = off; }
        delete r.line_mismatch;
        delete r.qty_fixed;
    }
    return list;
}

// שורת פיקדון: חבית/מכל = חוזר לספק (keg), כל פיקדון אחר = בקבוקים שלא חוזרים (bottle). null = לא פיקדון
export function detectDeposit(name) {
    const n = String(name ?? "");
    if (!/פיקדון|פקדון/.test(n)) return null;
    return /חבית|חביות|מכל|קג/.test(n) ? "keg" : "bottle";
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

// שורה שלילית היא הנחה רק אם סומנה כהנחה, בלי שם, או ששמה אומר הנחה/מבצע. אחרת זו החזרה/זיכוי של מוצר.
const DISCOUNT_NAME = /הנחה|הנחת|מבצע|discount/i;

// מאחד שורות מבצע/הנחה לתוך המוצר שמעליהן (שלא יהפכו למוצרים נפרדים). שורת הנחה בלי מוצר לפניה נזרקת.
// החזרה/זיכוי (שורה שלילית עם שם מוצר) לא נבלעת כהנחה ולא משנה מחיר: נאספת ב-merged.returns = [{ name, amount }] (amount שלילי)
export function mergeDiscountLines(items) {
    const merged = [];
    const returns = [];
    let skipped = 0; // שורות בלי כמות או מחיר (לא נקראו במלואן)
    for (const it of items || []) {
        if (!it || typeof it !== "object" || Array.isArray(it)) continue;
        const name = String(it.name ?? "").trim();
        let qty = toFloat(it.quantity);
        let price = toFloat(it.unit_price);
        const lineTotal = toFloat(it.line_total);
        const amount = lineTotal !== null ? lineTotal : (qty !== null && price !== null ? qty * price : null);
        const negative = (amount !== null && amount < 0) || (price !== null && price < 0);
        if (negative && !truthy(it.is_discount) && name && !DISCOUNT_NAME.test(name) && (DEPOSIT_NAME.test(name) || String(it.line_kind ?? "").trim() === "deposit_returnable")) {
            // החזרת פיקדון (ארגזים, חביות...): שורה עם כמות, שמורידה מהיתרה אצל הספק. הסכום בשורה חיובי והחשבונית מחסירה אותו
            const q = qty !== null && qty !== 0 ? Math.abs(qty) : 1;
            const unit = price !== null && price !== 0 ? Math.abs(price) : (amount !== null ? round(Math.abs(amount) / q, 4) : null);
            merged.push({ name, quantity: q, unit_price: unit, line_kind: String(it.line_kind ?? "").trim() === "deposit_nonreturnable" ? "deposit_nonreturnable" : "deposit_returnable", deposit_return: true, discount_applied: 0, category_guess: null, unit_guess: null });
            continue;
        }
        if (negative && !truthy(it.is_discount) && name && !DISCOUNT_NAME.test(name)) {
            const back = amount !== null ? amount : price;
            returns.push({ name, amount: round(-Math.abs(back), 2) });
            continue;
        }
        const kind = String(it.line_kind ?? "").trim();
        if (NON_PRODUCT_KINDS.includes(kind) && name && !negative && !truthy(it.is_discount)) {
            // פיקדון/חיוב נלווה: שורה גם בלי כמות (אגרה), נשמרת רק בחשבונית ולא נכנסת לחומרי הגלם
            const q = qty !== null && qty > 0 ? qty : 1;
            const p = price !== null ? price : (lineTotal !== null ? round(lineTotal / q, 4) : null);
            merged.push({ name, quantity: q, unit_price: p, line_kind: kind, discount_applied: 0, category_guess: null, unit_guess: null });
            continue;
        }
        const isDiscount = truthy(it.is_discount) || kind === "discount" || negative;
        if (isDiscount) {
            // מבצע/הנחה: שורה נפרדת (סכום חיובי = גובה ההנחה). לא מצורפת למוצר ולא משנה את מחירו
            const discount = amount !== null ? Math.abs(amount) : (price !== null ? Math.abs(price) : 0);
            if (discount) merged.push({ name: name || "מבצע", quantity: 1, unit_price: round(discount, 4), discount_applied: 0, promo: true, category_guess: null, unit_guess: null });
            continue;
        }
        if (qty === null) { skipped++; continue; }
        // בלי מחיר ליחידה אבל יש סכום שורה: המחיר נגזר ממנו. בלי שניהם: השורה נשמרת בלי מחיר (null) ולא נזרקת
        if (price === null && lineTotal !== null && qty > 0) price = round(lineTotal / qty, 4);
        // כמות לא מתאימה לסכום השורה (למשל נקראה עמודת התכולה): אם הסכום חלקי המחיר הוא מספר שלם גדול מהכמות, הכמות מתוקנת
        let qtyFixed = false;
        let lineMismatch = false;
        // סה"כ שורה נמוך מכמות x מחיר: אולי יש הנחה בעמודה. שומרים את הנתונים המקוריים להכרעה מול הסה"כ המודפס (applyNetTotals).
        // פחות מ-55% מהמכפלה זו כנראה כמות שנקראה מעמודת התכולה ולא הנחה
        const netColumn = price !== null && price > 0 && lineTotal !== null && qty > 0 && qty * price - lineTotal > 0.05 && lineTotal >= 0.55 * qty * price
            ? { net_total: lineTotal, net_qty: qty, net_list_price: price } : null;
        if (price !== null && price > 0 && lineTotal !== null && lineTotal > 0 && qty > 0) {
            const ratio = lineTotal / price;
            const mismatch = Math.abs(qty * price - lineTotal) > Math.max(0.02 * lineTotal, 0.05);
            if (mismatch && ratio >= 1 && Math.round(ratio) !== qty && Math.abs(ratio - Math.round(ratio)) <= Math.max(0.005 * ratio, 0.005 * Math.round(ratio) / price) + 0.01) { qty = Math.round(ratio); qtyFixed = true; }
            else if (mismatch) lineMismatch = true; // הכמות, המחיר והסכום לא מתאימים ואין תיקון בטוח: מסמנים לבדיקה
            else if (Math.abs(qty * price - lineTotal) > 0.05) {
                // הסכום הוא משקל x מחיר והכמות נקראה כספירה (30 שקים במקום 30.1 ק"ג): אם משקל עשרוני מסביר את הסכום בדיוק, הכמות מתוקנת ומסומנת לבדיקה
                const r2 = round(ratio, 2);
                if (Math.abs(r2 * price - lineTotal) <= 0.005 && Math.abs(r2 - qty) <= 0.1 * qty) { qty = r2; qtyFixed = true; }
            }
        }
        const cat = String(it.category_guess ?? "").trim();
        const unit = String(it.unit_guess ?? "").trim();
        merged.push({
            name, quantity: qty, unit_price: price, discount_applied: 0,
            ...(qtyFixed ? { qty_fixed: true } : {}),
            ...(lineMismatch ? { line_mismatch: true } : {}),
            ...(netColumn || {}),
            ...(lineTotal !== null && lineTotal > 0 ? { printed_total: lineTotal } : {}),
            category_guess: cat in CATEGORY_GROUPS ? cat : null,
            unit_guess: UNIT_TYPES.includes(unit) ? unit : null,
            ...(typeof it.pantry_match === "string" && it.pantry_match.trim() ? { pantry_match: it.pantry_match.trim() } : {}),
            ...(typeof it.pantry_maybe === "string" && it.pantry_maybe.trim() ? { pantry_maybe: it.pantry_maybe.trim() } : {}),
        });
    }
    merged.skipped = skipped;
    merged.returns = returns;
    return merged;
}

// גודל אריזה -> ק"ג/ליטר (יחידת חומרי הגלם). משקל: g/kg. נפח: ml/l.
export const PACKAGE_UNIT_TO_BASE = { weight: { g: 0.001, kg: 1.0 }, liter: { ml: 0.001, l: 1.0 } };

// כמה יחידות חומרי גלם (ק"ג/ליטר/יחידות) יש ביחידה אחת של שורת החשבונית. מחזיר { factor, error }.
export function computeStockFactor(unitType, unitsPerCase, packageSize, packageUnit) {
    const caseN = unitsPerCase && unitsPerCase > 0 ? unitsPerCase : 1.0;
    let pack = 1.0;
    if (packageSize && packageSize > 0) {
        if (!(unitType in PACKAGE_UNIT_TO_BASE)) {
            return { factor: null, error: "גודל אריזה רלוונטי רק למוצר שנמדד במשקל או בליטרים" };
        }
        const base = PACKAGE_UNIT_TO_BASE[unitType][packageUnit];
        if (base === undefined) return { factor: null, error: "יחידת גודל האריזה לא תואמת ליחידת המוצר" };
        pack = packageSize * base;
    }
    return { factor: caseN * pack, error: null };
}
