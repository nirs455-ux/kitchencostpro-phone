// ספירה לפי מסלול הליכה: אזורים, תדירות, חישוב בשדה הכמות ופערים חריגים. טהור (בלי DOM/DB).

export const AREAS = ["מקרר ירקות", "מקרר בשר ודגים", "מקפיא", "מחסן יבשים", "פס חם ופס קר"];
export const NO_AREA = "ללא אזור";
export const FREQS = [["day", "יומי"], ["week", "שבועי"], ["month", "חודשי"]];
const BY_CATEGORY = { "ירקניה": ["מקרר ירקות", "week"], "מחלבה": ["מקרר ירקות", "week"], "קצביה": ["מקרר בשר ודגים", "day"], "מהים": ["מקרר בשר ודגים", "day"], "יבשים": ["מחסן יבשים", "month"] };

// ברירת מחדל לפי הקטגוריה, בלי להזין כלום. מה שהמשתמש שינה גובר
export function placeOf(item, places = {}) {
    const d = BY_CATEGORY[item.category] || [NO_AREA, "month"];
    const p = places[item.id] || {};
    return { area: p.a || (item.is_frozen ? "מקפיא" : d[0]), freq: p.f || d[1], n: p.n ?? null };
}

// לפי הסדר שנקבע באזור; מי שלא סודר בא אחריהם לפי שם
export function inRouteOrder(items, places = {}) {
    const rank = (it) => placeOf(it, places).n ?? Infinity;
    return [...items].sort((a, b) => (rank(a) === rank(b) ? a.name.localeCompare(b.name, "he") : rank(a) - rank(b)));
}

// "2+0.5" -> 2.5. ריק -> null. מה שלא ניתן לחשב -> NaN
export function parseQty(text) {
    const s = String(text ?? "").replace(/\s/g, "").replace(/,/g, ".");
    if (!s) return null;
    const num = "(\\d+\\.?\\d*|\\.\\d+)";
    if (!new RegExp(`^${num}([+*-]${num})*$`).test(s)) return NaN;
    const total = s.replace(/-/g, "+-").split("+").reduce((sum, term) => sum + term.split("*").reduce((p, x) => p * Number(x), 1), 0);
    return total >= 0 ? Math.round(total * 10000) / 10000 : NaN;
}

// פער חריג: מעל 15% מהמוערך או מעל 100 בכסף. רק למוצר שכבר נספר בעבר
export function exceptions(items, counted, { pct = 0.15, money = 100 } = {}) {
    const out = [];
    for (const it of items) {
        if (!counted.has(it.id) || !it.last_count_date) continue;
        const expected = Number(it.theoretical_quantity) || 0;
        const diff = Math.round((counted.get(it.id) - expected) * 1000) / 1000;
        const value = diff * (Number(it.price) || 0);
        if (!diff) continue;
        if ((expected > 0 && Math.abs(diff) / expected > pct) || Math.abs(value) > money) out.push({ id: it.id, name: it.name, unit_type: it.unit_type, expected, counted: counted.get(it.id), diff, value });
    }
    return out.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}
