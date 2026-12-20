// חיבור בין שם רכיב כפי שכתוב במתכון ("שומן בוקס") לבין מוצר בחומרי הגלם ("שומן בקר B קפוא..."). טהור (בלי DOM/DB/רשת).
// חיבור שהמשתמש אישר נשמר לפי שם הרכיב ומשמש בפעם הבאה. לבד מתחבר רק מה שוודאי (חיבור שמור או אותו שם); דומה: שואלים.
import { normName, matchPantryName, suggestPantry } from "./scanMatch.js";
import { smartMatch, formWordConflict } from "./nameMatch.js";

export const linkKey = (name) => normName(name);

// הצעה בלי AI: חיבור שנשמר, או התאמה בטוחה לפי המילים. how: saved / same
export function localSuggestion(name, pantryRows, saved = {}) {
    const id = saved[linkKey(name)];
    if (id != null && pantryRows.some((r) => r.id === id)) return { id, how: "saved" };
    const m = matchPantryName(name, pantryRows).match;
    if (m) return { id: m.id, how: "same" };
    const sm = smartMatch(name, pantryRows);
    if (sm && sm.exact) return { id: sm.item.id, how: "same" };
    return null;
}

export function buildLinkPrompt(names, pantryNames) {
    return `You match ingredient names from a restaurant recipe (kitchen language, Hebrew) to products in the restaurant's stock list (often supplier names with brand, grade and "frozen").
For each recipe ingredient choose the ONE stock product that a chef would use for it, or null if none fits. Be strict about what the food is: a different cut, a different animal, seeds vs ground, oil vs the fruit are NOT the same. Ignore brand, grade, kosher and packaging words.
Return only JSON: {"links": [{"ingredient": string (exactly as given), "product": string (exactly as in the stock list) | null}]}

Recipe ingredients:
${JSON.stringify(names)}

Stock list:
${JSON.stringify(pantryNames)}`;
}

// רק שמות שקיימים בדיוק ברשימה שנשלחה. מחזיר { מפתח-רכיב: מזהה-מוצר }
export function parseLinkAnswer(parsed, names, pantryRows) {
    const out = {};
    const links = parsed && Array.isArray(parsed.links) ? parsed.links : [];
    const asked = new Set(names.map(linkKey));
    const byName = new Map();
    for (const r of pantryRows) if (!byName.has(normName(r.name))) byName.set(normName(r.name), r.id);
    for (const l of links) {
        if (!l || typeof l.ingredient !== "string" || typeof l.product !== "string") continue;
        const k = linkKey(l.ingredient), id = byName.get(normName(l.product));
        if (asked.has(k) && id != null) out[k] = id;
    }
    return out;
}

// מפצל את רכיבי הטיוטה: מה שאפשר להפוך לשורת מתכון (יש חיבור וכמות בגרמים/יחידות) ומה שנשאר טיוטה
// links: { מפתח: מזהה }, byId: Map של חומרי הגלם, gramsOf(draft, item) -> מספר או null
export function splitDrafts(drafts, links, byId, gramsOf) {
    const items = [], remaining = [], noQty = [];
    for (const d of drafts || []) {
        const id = links[linkKey(d.name)];
        const item = id != null ? byId.get(id) : null;
        if (!item) { remaining.push(d); continue; }
        const q = gramsOf(d, item);
        if (!(q > 0)) { remaining.push(d); noQty.push(d.name); continue; }
        items.push({ pantry_item_id: item.id, quantity_g: q });
    }
    return { items, remaining, noQty };
}

// מה מתחבר לבד: { מפתח-רכיב: מזהה-מוצר } רק לשמות ודאיים
export function certainLinks(names, pantryRows, saved = {}) {
    const out = {};
    for (const name of names) {
        const s = localSuggestion(name, pantryRows, saved);
        if (s) out[linkKey(name)] = s.id;
    }
    return out;
}

// אחרי הוספת מוצר: שמות רכיב שדומים לו אבל לא ודאיים, לשאלה. מילות צורה (מיץ, אבקת, זרעי) מפרידות בין מוצרים
export function similarNames(names, item, pantryRows, saved = {}) {
    return names.filter((name) => !localSuggestion(name, pantryRows, saved)
        && !formWordConflict(name, item.name) && !formWordConflict(item.name, name)
        && (suggestPantry(name, [item]).length > 0 || !!smartMatch(name, [item])));
}
