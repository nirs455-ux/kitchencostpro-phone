// מידע נוסף לחלון המנה: אלרגנים של המנה, מכירות השבוע האחרון ורווח כולל, ושינוי עלות מאז השמירה האחרונה.
// טהור (בלי DOM/DB) כדי שאפשר לבדוק ב-Node. לא נוגע בנוסחאות התמחור.
import { flattenRecipeItems } from "./repo/subRecipes.js";
import { resolveAllergens } from "./allergenResolve.js";
import { ALLERGENS } from "./allergens.js";

// sourcesList: [{ source_type: pantry|recipe, source_id }]. ctx: { pantry: Map, recipes: Map, recipeItems: Map לפי recipe_id }
// מחזיר { labels: [שמות אלרגנים לפי סדר קבוע], unknown: [שמות רכיבים שלא הוגדרו להם אלרגנים], count: כמה רכיבים נבדקו }
export function dishAllergens(sourcesList, ctx) {
    const keys = new Set();
    const unknown = [];
    let count = 0;
    const addUnknown = (name) => { const n = String(name || "").trim() || "רכיב"; if (!unknown.includes(n)) unknown.push(n); };
    const addRes = (res, fallbackName) => {
        count++;
        for (const k of res.keys || []) keys.add(k);
        if (res.status === "unknown") addUnknown(res.name || fallbackName);
    };
    for (const s of sourcesList || []) {
        if (s.source_type === "pantry") {
            const row = ctx.pantry.get(s.source_id);
            if (!row) { count++; addUnknown(""); } else addRes(resolveAllergens(row, ctx.pantry, {}), row.name);
        } else if (s.source_type === "recipe") {
            const flat = flattenRecipeItems(ctx.recipeItems.get(s.source_id) || [], ctx.recipes, (i) => ctx.recipeItems.get(i) || []);
            for (const it of flat) {
                const row = it.pantry_item_id != null ? ctx.pantry.get(it.pantry_item_id) : null;
                if (!row) { count++; addUnknown(it.ingredient_name || it.source_name); } else addRes(resolveAllergens(row, ctx.pantry, {}), row.name);
            }
        }
    }
    return { labels: ALLERGENS.filter((a) => keys.has(a.key)).map((a) => a.label), unknown, count };
}

const isoDaysBack = (todayIso, n) => {
    const [y, m, d] = todayIso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d - n));
    return dt.toISOString().slice(0, 10);
};

// מכירות המנה ב-7 הימים האחרונים (כולל היום), רק שורות "נמכר". רווח כולל = כמות × (מחיר לפני מע"מ פחות עלות), לפי המחיר והעלות של היום.
// מחזיר null כשלא נמכר דבר.
export function weekSales(salesLines, dishId, priceBeforeVat, cost, todayIso) {
    const from = isoDaysBack(todayIso, 6);
    let sold = 0;
    for (const l of salesLines || []) {
        if (l.source_type !== "dish" || Number(l.source_id) !== Number(dishId) || l.line_type !== "sold") continue;
        if (l.report_date < from || l.report_date > todayIso) continue;
        sold += Number(l.quantity) || 0;
    }
    if (!(sold > 0)) return null;
    const price = Number(priceBeforeVat), c = Number(cost);
    const profit = price > 0 && Number.isFinite(c) ? Math.round(sold * (price - c) * 100) / 100 : null;
    return { sold: Math.round(sold * 100) / 100, profit };
}

// שינוי עלות מאז השמירה האחרונה של המנה. מחזיר { pct, up } או null אם אין בסיס להשוואה או שהשינוי קטן מ-2 אחוז.
export function costChange(cost, costAtSave) {
    const c = Number(cost), b = Number(costAtSave);
    if (!(b > 0) || !(c > 0)) return null;
    const pct = ((c - b) / b) * 100;
    if (Math.abs(pct) < 2) return null;
    return { pct: Math.round(Math.abs(pct)), up: pct > 0 };
}
