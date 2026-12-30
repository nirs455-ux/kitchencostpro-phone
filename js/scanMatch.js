import { DICT_SAME, DICT_DIFFERENT, DICT_ASK } from "./matchDict.js";
// התאמת שם מוצר שנסרק לחומר גלם קיים - טהור (בלי רשת/DB), כדי שחשבונית שנסרקת שוב לא תשאל על כל שורה.

export const AUTO_ACCEPT = 0.85; // דמיון מעל זה: מתאימים אוטומטית (ומסמנים בשורה)

// שם להשוואה: בלי סימני כיוון נסתרים, רווחים כפולים, רווחים סביב פסיק/נקודה, וגרשיים/מירכאות אחידים, באותיות קטנות
export function normName(s) {
    return String(s ?? "")
        .normalize("NFKC")
        .replace(/[​-‏‪-‮⁦-⁩﻿]/g, "")
        .replace(/[״“”„]/g, '"')
        .replace(/[׳‘’‚]/g, "'")
        .replace(/\s+/g, " ")
        .replace(/[!?]+/g, " ")
        .replace(/\s+/g, " ")
        .replace(/\s*([,.;:])\s*/g, "$1")
        .trim()
        .toLowerCase();
}

// מילים שקיצור הסיומת הופך אותן למוצר אחר ("אורזו" אינו "אורז")
const KEEP_WORDS = new Set(["אורזו", "בייגלה"]);
// מילה בלי סיומות ריבוי ונקבה ובלי ה' הידיעה, כדי ש"עגבניה" ו"עגבניות" ייחשבו אותה מילה
export function stemWord(w) {
    let s = w.replace(/^ה(?=.{3})/, "");
    if (KEEP_WORDS.has(s)) return s;
    if (s.length > 4 && /(ים|ות)$/.test(s)) s = s.slice(0, -2);
    else if (s.length > 3 && /[היתו]$/.test(s)) s = s.slice(0, -1);
    return s;
}
// אותיות סופיות לאות רגילה, כדי ש"מלפפון" ו"מלפפונים" יהיו אותו שורש
const FINALS = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };
const unfinal = (s) => s.replace(/[ךםןףץ]/g, (c) => FINALS[c]);
const stemsOf = (s) => normName(s).split(/[\s,.;:\-\/()"'%!?]+/).filter((w) => w && !/^\d/.test(w)).map((w) => unfinal(stemWord(w)));
const oneLetterApart = (a, b) => {
    if (a.length !== b.length || a.length < 3) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++d > 1) return false;
    return d === 1;
};
// אותן מילים (בלי סדר, ריבוי ויחיד זהים)
// קבוצת המספרים בשם (3.0 = 3, בלי סדר): חלב 3% ו-חלב 2% הם מוצרים שונים
const digitsOf = (s) => [...new Set((normName(s).match(/\d+(?:[.,]\d+)?/g) || []).map((n) => (/^0+$/.test(n) ? n : String(parseFloat(n.replace(",", "."))))))].sort().join("|"); // "00" אינו "0"
export const sameDigits = (a, b) => digitsOf(a) === digitsOf(b);
// אחוזים בשם (3%): חייבים להיות זהים. מספרים אחרים (גודל אריזה) נבדקים רק כששני הצדדים מכילים מספרים
const pctOf = (s) => [...new Set((normName(s).match(/\d+(?:[.,]\d+)?\s*%/g) || []).map((n) => String(parseFloat(n.replace(",", ".")))))].sort().join("|");
// התאמה בטוחה בין שני שמות (כינוי או בחירת AI): אותם אחוזים, ובלי מילים שנבדלות באות אחת
export const safePair = (a, b) => pctOf(a) === pctOf(b) && (!digitsOf(a) || !digitsOf(b) || sameDigits(a, b)) && !conflicts(a, b);
// שיוך שהמשתמש אישר בעצמו נזכר גם כשרק בצד אחד כתוב אחוז ("חמאה 82%" = "חמאה"). שני אחוזים שונים: לא.
export const learnedPair = (a, b) => (!pctOf(a) || !pctOf(b) || pctOf(a) === pctOf(b)) && (!digitsOf(a) || !digitsOf(b) || sameDigits(a, b)) && !conflicts(a, b);
export function sameWords(a, b) {
    if (digitsOf(a) !== digitsOf(b)) return false;
    const x = [...new Set(stemsOf(a))].sort().join(" "), y = [...new Set(stemsOf(b))].sort().join(" ");
    return !!x && x === y;
}
// שני שמות שמכילים מילים שנבדלות באות אחת (תפוז/תפוח) הם מוצרים שונים
export function conflicts(a, b) {
    const x = stemsOf(a), y = stemsOf(b);
    return x.some((p) => !y.includes(p) && y.some((q) => !x.includes(q) && oneLetterApart(p, q)));
}

// המילון: מפתח לזוג בלי תלות בסדר, ריבוי או סיומת
const dictKey = (s) => `${[...new Set(stemsOf(s))].sort().join(" ")} ${digitsOf(s)}`.trim();
const pairKey = (a, b) => [dictKey(a), dictKey(b)].sort().join("|");
const dictSet = (text) => new Set(text.split("\n").filter(Boolean).map((l) => l.split("=")).filter(([a, b]) => dictKey(a) !== dictKey(b)).map(([a, b]) => pairKey(a, b)));
let sameSet = null, differentSet = null, askSet = null;
export const dictSame = (a, b) => digitsOf(a) === digitsOf(b) && (sameSet || (sameSet = dictSet(DICT_SAME))).has(pairKey(a, b));
export const dictDifferent = (a, b) => (differentSet || (differentSet = dictSet(DICT_DIFFERENT))).has(pairKey(a, b)) || otherFlour(a, b) || freshVsPickle(a, b);
// זוגות שטבח היה שואל עליהם: גם כשה-AI חיבר ביניהם, לא מחליטים לבד
export const dictAsk = (a, b) => (askSet || (askSet = dictSet(DICT_ASK))).has(pairKey(a, b));

// קמח עם סוג ברור (00, לחם, מלא, כוסמין) מול קמח מסוג אחר: מוצר אחר, בלי לשאול. "קמח" סתם נשאר לשאלה
const FLOUR_TYPES = new Set(["00", "0", "70", "80", "לבן", "לחם", "מלא", "תופח", "כוסמין", "כוסמת", "שיפון", "שקדים", "תירס", "חומוס", "אורז", "קוקוס", "מניטובה", "דורום", "קייק"].map((w) => unfinal(stemWord(w))));
function flourType(name) {
    const s = allStems(name);
    return s[0] === "קמח" ? [...new Set(s.slice(1).filter((w) => FLOUR_TYPES.has(w)))].sort().join(" ") : "";
}
function otherFlour(a, b) {
    const x = flourType(a), y = flourType(b);
    return !!x && !!y && x !== y && !dictSame(a, b);
}

// מלפפון עם גודל (81/95) הוא מלפפון חמוץ מפח
const isCucumber = (n) => /(^|\s)ה?מלפ(פון|פונים|'|׳)/.test(normName(n));
const isSizedPickle = (n) => isCucumber(n) && /\d{2,3}\s*[\/-]\s*\d{2,3}/.test(normName(n));
const isPickle = (n) => /חמוץ|חמוצ|כבוש|במלח|בחומץ/.test(n) || isSizedPickle(n);
function freshVsPickle(a, b) {
    return isCucumber(a) && isCucumber(b) && isPickle(a) !== isPickle(b);
}

// אחוז כתוב רק בצד אחד, ושאר השם זהה ("חמאה 82%" מול "חמאה"): לא מחברים לבד, שואלים. מועמד אחד בלבד
const noPct = (s) => String(s).replace(/\d+(?:[.,]\d+)?\s*%/g, " ");
export function percentOnlyAsk(name, pantryRows) {
    const hits = pantryRows.filter((r) => !r.parent_id && !pctOf(name) !== !pctOf(r.name) && !dictDifferent(name, r.name)
        && (sameWords(noPct(name), noPct(r.name)) || dictSame(noPct(name), noPct(r.name)) || dictAsk(noPct(name), noPct(r.name))));
    return hits.length === 1 ? hits[0].name : null;
}

// pantryRows: חומרי גלם (בלי תתי-מוצרים). aliases: { שם-בקבלה-באותיות-קטנות: מזהה-חומר-גלם }. aiName: השם שה-AI בחר מהמזווה.
// מחזיר { match } או null: התאמה רק כשהיא בטוחה (שם זהה, כינוי, בחירת AI, או אותן מילים). בלי הצעות ובלי ניחוש לפי אותיות.
export function matchPantryName(name, pantryRows, aliases = {}, aiName = null, fixedId = null) {
    const out = { match: null, suggested: null, auto: false, score: 0 };
    const raw = String(name ?? "").trim();
    if (!raw) return out;
    const key = normName(raw);
    const byKey = new Map();
    for (const r of pantryRows) { const k = normName(r.name); if (!byKey.has(k)) byKey.set(k, r); }
    const exact = byKey.get(key);
    if (exact) return { ...out, match: exact, score: 1 };
    // תיקון שהמשתמש עשה בחשבונית של אותו ספק (למשל "תפוז" שהוא באמת "תפוח") גובר על ההגנה של אות אחת
    const fixed = fixedId != null ? pantryRows.find((r) => r.id === fixedId) : null;
    if (fixed) return { ...out, match: fixed, fixed: true, score: 1 };
    const aliasId = aliases[raw.toLowerCase()] ?? aliases[key];
    const aliased = aliasId != null ? pantryRows.find((r) => r.id === aliasId) : null;
    if (aliased && learnedPair(raw, aliased.name)) return { ...out, match: aliased, score: 1 };
    const ai = aiName ? byKey.get(normName(aiName)) : null;
    if (ai && safePair(raw, ai.name) && !dictDifferent(raw, ai.name)) return { ...out, match: ai, auto: true, score: 0.9 };
    const same = pantryRows.find((r) => sameWords(raw, r.name) && !conflicts(raw, r.name));
    if (same) return { ...out, match: same, auto: true, score: 0.9 };
    const known = pantryRows.find((r) => dictSame(raw, r.name));
    if (known) return { ...out, match: known, auto: true, score: 0.9 };
    if (isSizedPickle(raw)) {
        const pickles = pantryRows.filter((r) => isCucumber(r.name) && isPickle(r.name) && !isSizedPickle(r.name));
        if (pickles.length === 1) return { ...out, match: pickles[0], auto: true, score: 0.9 };
    }
    return out;
}

// תיקון קריאה: שמות שנבדלים באות אחת, עם אותם אחוזים ומספרים. נשמר לפי ספק ורק אחרי תיקון של המשתמש
export const isLookalikeFix = (a, b) => conflicts(a, b) && pctOf(a) === pctOf(b) && (!digitsOf(a) || !digitsOf(b) || sameDigits(a, b));
export const fixKey = (supplierId, name) => `${supplierId}|${normName(name)}`;

export const supNorm = (s) => String(s || "").replace(/\u05d1\u05e2["\u05f4']*\u05de/g, "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
// איזה ספק קיים הוא הספק שנקרא בחשבונית (אותו סדר כמו בבחירת הספק במסך)
export function findSupplierId(suppliers, aliasMap, printed, aiMatch = null) {
    const name = String(printed || "").trim(), want = supNorm(name);
    if (!name) return null;
    const hit = suppliers.find((s) => s.name.trim() === name)
        || suppliers.find((s) => String(aliasMap[want]) === String(s.id))
        || (aiMatch && suppliers.find((s) => s.name.trim() === String(aiMatch).trim()))
        || suppliers.find((s) => supNorm(s.name) === want)
        || suppliers.find((s) => { const n = supNorm(s.name); return n.length >= 4 && want.length >= 4 && (n.includes(want) || want.includes(n)); });
    return hit ? hit.id : null;
}

// מילות דרגה, חלק ואריזה שלא מבדילות בין מוצרים ("מס' 9", "חלק")
const SUGGEST_NOISE = new Set(["מס", "חלק", "ארגז", "אריזה", "יח", "קג", "ק", "ג", "גר", "של", "עם", "בלי"]);
const coreStems = (s) => [...new Set(stemsOf(s).filter((w) => w.length > 1 && !SUGGEST_NOISE.has(w)))];

// משפחות שבהן המילה השנייה היא המוצר: שמן זית אינו שמן קנולה, קמח 00 אינו קמח לבן
const FAMILIES = new Set(["שמן", "קמח", "חומץ", "גבינה", "גבינת", "רוטב", "אבקת", "סוכר", "מלח", "רסק", "מיץ", "אורז"].map((w) => unfinal(stemWord(w))));
// כל המילים כולל מספרים (00), בלי מילות אריזה
const allStems = (s) => normName(s).split(/[\s,.;:\-\/()"'%!?]+/).filter((w) => w && !SUGGEST_NOISE.has(w)).map((w) => unfinal(stemWord(w)));
export function otherKind(a, b) {
    if (dictDifferent(a, b)) return true;
    const x = allStems(a), y = allStems(b);
    return x.length > 1 && y.length > 1 && x[0] === y[0] && FAMILIES.has(x[0]) && x[1] !== y[1];
}

// הצעות לשורה בחשבונית שלא הותאמה: שם גלם ואז תארים. שם הגלם הוא המילה הראשונה ("בצל" ב"בצל לבן מקולף").
// מוצעים חומרי גלם עם אותו שם גלם (כל הסוגים והצבעים), או כאלה שכל מילותיהם מופיעות בשורה. תואר לבדו ("לבן") לא יוצר הצעה.
// שם גלם דו-מילתי ("תפוח אדמה"): כשמילה שנייה משותפת לחלק מהמוצרים, רק הם מוצעים (תפוח אדמה ולא תפוח עץ).
// בין ההצעות מי שהתארים שלו קרובים יותר ראשון. רק הצעה, לא התאמה.
export function suggestPantry(name, pantryRows, limit = 4) {
    const q = coreStems(name);
    if (!q.length) return [];
    const head = q[0];
    const cands = [];
    for (const r of pantryRows) {
        if (r.parent_id) continue;
        const p = coreStems(r.name);
        if (!p.length) continue;
        if (conflicts(name, r.name) || otherKind(name, r.name) || pctOf(name) !== pctOf(r.name)) continue;
        const strong = p.every((w) => q.includes(w));
        if (p[0] !== head && !strong) continue;
        cands.push({ r, p, strong });
    }
    const second = q[1];
    const compound = second && cands.some((c) => c.p[0] === head && c.p[1] === second);
    const out = [];
    for (const { r, p, strong } of cands) {
        if (compound && !strong && !(p[0] === head && p[1] === second)) continue;
        const shared = p.filter((w) => q.includes(w)).length;
        out.push({ id: r.id, name: r.name, price: r.price, strong, shared, unpriced: !(Number(r.price) > 0) });
    }
    return out.sort((a, b) => (b.strong - a.strong) || (b.shared - a.shared) || (b.unpriced - a.unpriced) || a.name.length - b.name.length).slice(0, limit);
}

// מוצר חדש שנוצר כבר באותה סריקה ושם זהה או אותן מילים: list = [{ name, id }]
export function findSameNew(name, list) {
    const k = normName(name);
    return list.find((e) => normName(e.name) === k) || list.find((e) => sameWords(e.name, name) && !conflicts(e.name, name)) || null;
}
