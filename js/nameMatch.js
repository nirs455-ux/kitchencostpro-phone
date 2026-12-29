// התאמת שם מרכיב משורת מתכון למוצר בחומרי הגלם: מבינה שמספר ויחידת מידה אינם חלק מהשם ("עגבניות 200" = עגבניות, כמות 200),
// ש-"חומץ 5%" הוא חומץ עם ריכוז, ושרבים/יחיד ("עגבניות" / "עגבנייה") אותו מוצר. טהור (בלי DOM), נבדק ב-tests/name_match.verify.mjs

// גודל ("עגבניות בינוניות"): לא חלק מהשם, אבל קובע הערכת משקל. s קטנה, m בינונית, l גדולה
const SIZE_WORDS = { "קטן": "s", "קטנה": "s", "קטנים": "s", "קטנות": "s", "בינוני": "m", "בינונית": "m", "בינוניים": "m", "בינוניות": "m", "גדול": "l", "גדולה": "l", "גדולים": "l", "גדולות": "l" };
export function sizeInName(raw) {
    for (const t of String(raw || "").split(/\s+/)) if (SIZE_WORDS[t]) return SIZE_WORDS[t];
    return "m";
}

const UNIT_WORDS = new Set(["גרמים", "ליטרים", "קילוגרמים", "מיליליטר", "מיליליטרים", "סמ", "גרם", "גר", "קג", "קילו", "קילוגרם", "מל", "ליטר", "ל", "כף", "כפות", "כפית", "כפיות", "כוס", "כוסות", "יחידות", "יחידה", "יח"]);

// מילות ספירה ואריזה ("4 שיני שום", "צרור פטרוזיליה"): לא חלק משם חומר הגלם, ולא חוסמות התאמה
const COUNT_WORDS = new Set(["שן", "שיני", "שיניים", "שינים", "ראש", "ראשי", "ראשים", "צרור", "צרורות", "צרורי", "אגודה", "אגודות", "אגודת", "חבילה", "חבילות", "חבילת", "גבעול", "גבעולים", "גבעולי", "ענף", "ענפים", "ענפי", "חופן", "חופנים", "קורט", "קמצוץ", "מעט", "קצת", "טיפה", "טיפות", "נגיעה", "פרוסה", "פרוסות", "קופסה", "קופסאות", "קופסת", "פחית", "פחיות", "צנצנת", "צנצנות", "שקית", "שקיות", "של", "בערך", "בקירוב", "לפי", "הטעם", "לטעם"]);
// מילות צורה: מבדילות בין מוצרים שונים (זרעי כוסברה אינם כוסברה, אבקת שום אינה שום). מוצר במזווה שיש בשמו מילת צורה שלא כתובה במתכון לא מתאים
export const FORM_WORDS = new Set(["זרעי", "זרעים", "גרעיני", "גרעינים", "אבקת", "אבקה", "שמן", "מיץ", "רוטב", "ממרח", "משחת", "רסק", "תמצית", "קליפת", "שורש", "שורשי", "קמח", "שבבי", "שבבים", "פתיתי", "פתיתים", "פירורי", "חמאת", "גבינת", "סירופ", "ציר", "ריבת", "עסיס", "תרכיז", "בשמן", "במלח", "בחומץ"]);
// שורש לפני ג'ינג'ר/זנגביל/כורכום/חזרת הוא אותו מוצר (השורש עצמו), ולכן לא חוסם
const ROOT_OK = new Set(["גינגר", "זנגביל", "כורכום", "חזרת"]);
const formBlocks = (qTokens, pTokens) => pTokens.some((u) => FORM_WORDS.has(u) && !qTokens.some((t) => sameWord(t, u)) && !((u === "שורש" || u === "שורשי") && qTokens.some((t) => ROOT_OK.has(t))));
export const formWordConflict = (queryName, itemName) => formBlocks(parseNameParts(queryName).tokens, parseNameParts(itemName).tokens);
export const coreTokens = (name) => parseNameParts(name).tokens.filter((t) => !FORM_WORDS.has(t)); // שם החומר בלי מילות צורה

// מפרק שם לחלקים: מילים (בלי מספרים ויחידות), אחוז (ריכוז) אם יש, ומספר ראשון שנשאר (כמות שנכתבה בתוך השם)
export function parseNameParts(raw) {
    let s = String(raw || "").toLowerCase();
    { const first = s.split(/[,،;]/)[0]; if (/[א-תa-z]/.test(first)) s = first; } // מה שאחרי פסיק הוא הערת הכנה ולא חלק מהשם
    let pct = null;
    s = s.replace(/(\d+(?:[.,]\d+)?)\s*%/g, (m, n) => { if (pct == null) pct = parseFloat(n.replace(",", ".")); return " "; });
    s = s.replace(/%/g, " ");
    let num = null;
    s = s.replace(/\d+(?:[.,]\d+)?/g, (m) => { if (num == null) num = parseFloat(m.replace(",", ".")); return " "; });
    s = s.replace(/["'`׳״]/g, "").replace(/[()\[\],;:/\\\-–־_.*+]/g, " ");
    const tokens = s.split(/\s+/).filter((t) => t && !UNIT_WORDS.has(t) && !SIZE_WORDS[t] && !COUNT_WORDS.has(t));
    return { tokens, pct, num };
}

// שם נקי להצגה וליצירת מוצר חדש: בלי כמות ויחידה, עם הריכוז אם יש
export function cleanName(raw) {
    const { tokens, pct } = parseNameParts(raw);
    if (!tokens.length) return String(raw || "").trim();
    return tokens.join(" ") + (pct != null ? ` ${pct}%` : "");
}

const commonPrefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

// שתי מילים נחשבות אותה מילה: זהות, אחת תחילית של השנייה, או שורש משותף (עגבניות / עגבנייה)
export function tokenMatch(a, b) {
    if (a === b) return true;
    const fem = (x, y) => x.endsWith("ה") && /(ים|ות)$/.test(y) && x.slice(0, -1) === y.slice(0, -2); // ביצה / ביצים
    if (fem(a, b) || fem(b, a)) return true;
    const min = Math.min(a.length, b.length);
    if (min < 3) return false;
    if (a.startsWith(b) || b.startsWith(a)) return true;
    const cp = commonPrefix(a, b);
    return cp >= 4 && cp >= min - 2;
}

// מילות תיאור "רכות": לא משנות איזה מוצר זה (שום גבישי = שום). הן לא חוסמות התאמה, אבל התאמה בלעדיהן תמיד נחשבת משוערת (לבדיקה)
export const SOFT_WORDS = new Set(["טחון", "טחונה", "טחונים", "גרוס", "גרוסה", "גרוסים", "גבישי", "גבישים", "גבישית", "יבש", "יבשה", "יבשים", "טרי", "טרייה", "טריים", "קצוץ", "קצוצה", "קצוצים", "קצוצות", "מקוצץ", "חתוך", "חתוכה", "חתוכים", "חתוכות", "פרוס", "פרוסה", "פרוסים", "פרוסות", "דק", "דקה", "דקים", "גס", "גסה", "גסים", "מגורד", "מגורדת", "מגורדים", "מגורדות", "מרוסק", "מרוסקת", "מרוסקים", "כתוש", "כתושה", "כתושים", "כתושות", "מעוך", "מעוכה", "חלוט", "חלוטה", "חלוטים", "חלוטות", "רטוב", "רטובה", "רטובים", "קלוף", "קלופה", "קלופים", "מקולף", "מקולפת", "שטוף", "שטופה", "חצוי", "חצויה", "חצויים", "מומס", "מומסת", "רך", "רכה", "רכים", "פושר", "פושרת", "מסונן", "מנוקז", "טרוף", "טרופה", "מוקצף", "מפורר", "סחוט", "סחוטה", "סחוטים", "כתית", "מעולה", "עלי", "במים", "לקוביות", "לרבעים", "לפרוסות", "לחצאים", "בטמפרטורת", "חדר", "לציפס", "לטיגון", "לאפייה", "לאפיה", "לבישול", "לסלט", "להקפצה", "לקישוט", "להגשה", "לרצועות", "לטבעות"]);
// "קלוף וחתוך": גם עם ו החיבור זו אותה מילת תיאור
const isSoft = (t) => SOFT_WORDS.has(t) || (t.startsWith("ו") && SOFT_WORDS.has(t.slice(1)));
// מתכון שמבקש חומר טרי לחיתוך ("עגבניות חתוכות לקוביות") לא מתאים למוצר משומר או מיובש ("עגבניות מרוסקות")
const CUT_WORDS = /^ו?(טרי|טרייה|טריים|טריות|קלוף|קלופה|קלופים|מקולף|חתוך|חתוכה|חתוכים|חתוכות|פרוס|פרוסה|פרוסים|פרוסות|קצוץ|קצוצה|קצוצים|קצוצות|לקוביות|לפרוסות|לרבעים|לחצאים|לציפס|לסלט)$/;
const PRESERVED = new Set(["מרוסקות", "מיובשות", "מיובשים", "מיובשת", "כבושות", "כבושים", "משומרות", "משומרים", "שימורים"]);
const preservedBlocks = (qTokens, pTokens) => qTokens.some((t) => CUT_WORDS.test(t)) && pTokens.some((u) => PRESERVED.has(u) && !qTokens.includes(u));
// גזע פשוט: שבבי / שבבים -> שבב (סמיכות ורבים). לא מורידים ה סופית כדי לא לבלבל חלב עם חלבה
const stem = (t) => (t.length >= 5 && /(ים|ות)$/.test(t) ? t.slice(0, -2) : t.length >= 4 && t.endsWith("י") ? t.slice(0, -1) : t);
const sameWord = (t, u) => t === u || stem(t) === stem(u);

// מחזיר { item, score, exact } למוצר הקרוב ביותר, או null. כל מילות המרכיב חייבות להופיע בשם המוצר. אם לא נמצא, מנסים שוב בלי מילות תיאור רכות.
export function smartMatch(name, items) {
    const q = parseNameParts(name);
    if (!q.tokens.length) return null;
    items = items.filter((it) => !preservedBlocks(q.tokens, parseNameParts(it.name).tokens));
    const r = matchParts(q, items);
    if (r) return r;
    const eggs = q.tokens.some((t) => /^(ביצה|ביצים|ביצי)$/.test(t)); // בביצים גם אות הגודל ("ביצים L") לא חוסמת התאמה
    const core = q.tokens.filter((t) => !isSoft(t) && !(eggs && /^(s|m|l|xl|גודל)$/.test(t)));
    if (core.length && core.length < q.tokens.length) { const r2 = matchParts({ ...q, tokens: core }, items); if (r2) return { ...r2, exact: false }; }
    return null;
}

function matchParts(q, items) {
    let best = null;
    let candidates = 0; // כמה מוצרים מתאימים לשם (שם גלם כללי כמו "פלפל" מתאים לכמה סוגים)
    for (const it of items) {
        const p = parseNameParts(it.name);
        if (!p.tokens.length) continue;
        if (formBlocks(q.tokens, p.tokens)) continue; // זרעי/אבקת/שמן/קמח... שלא כתובים במתכון: מוצר אחר
        if (!q.tokens.every((t) => p.tokens.some((u) => tokenMatch(t, u)))) continue;
        candidates++;
        const mp = p.tokens.filter((u) => q.tokens.some((t) => tokenMatch(t, u))).length;
        let score = mp / p.tokens.length;
        if (q.pct != null && p.pct != null) score += q.pct === p.pct ? 0.5 : -0.3;
        else if (q.pct == null && p.pct == null) score += 0.05;
        // מילים זהות לגמרי עדיפות על תחילית ("חלב" -> "חלב 3%" ולא "חלבה"); התאמה מדויקת רק כשכל המילים זהות
        const identical = q.tokens.every((t) => p.tokens.some((u) => sameWord(t, u)));
        if (identical) score += 0.1;
        if (!best || score > best.score) best = { item: it, score, exact: identical && p.tokens.length === q.tokens.length && (q.pct ?? null) === (p.pct ?? null) };
    }
    if (best) best.candidates = candidates;
    return best;
}

const UNIT_MAP = { "גרם": "g", "גר": "g", "קג": "kg", "קילו": "kg", "קילוגרם": "kg", "מל": "ml", "ליטר": "l", "ל": "l", "כף": "tbsp", "כפות": "tbsp", "כפית": "tsp", "כפיות": "tsp", "כוס": "cup", "כוסות": "cup", "יחידות": "unit", "יחידה": "unit", "יח": "unit" };

// כמות שנכתבה בתוך השם ("עגבניות 200", "שמן 1 ליטר"): { qty, unit } או null. בלי יחידה = גרם. אחוזים ("5%") אינם כמות. "00" (סוג קמח) אינו כמות.
export function quantityInName(raw) {
    const s = String(raw || "").toLowerCase().replace(/["'`׳״]/g, "");
    const re = /(\d+(?:[.,]\d+)?)(\s*%)?/g;
    let m;
    while ((m = re.exec(s))) {
        if (m[2]) continue;
        const qty = parseFloat(m[1].replace(",", "."));
        if (!(qty > 0) || /^0\d/.test(m[1])) continue;
        const next = (s.slice(m.index + m[0].length).match(/^\s*([֐-׿]+)/) || [])[1];
        return { qty, unit: next && UNIT_MAP[next] ? UNIT_MAP[next] : "g" };
    }
    return null;
}

// האם כל מילות החיפוש נמצאות בשם (מתעלם ממספרים, אחוזים ויחידות, וסובל רבים/יחיד): "חומץ 5%" מוצא "חומץ", "עגבניות" מוצא "עגבנייה"
export function nameCovers(query, name) {
    const q = parseNameParts(query).tokens;
    if (!q.length) return false;
    const p = parseNameParts(name).tokens;
    return q.every((t) => p.some((u) => tokenMatch(t, u)));
}
