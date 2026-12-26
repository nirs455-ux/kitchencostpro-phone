// ספירה של מוצרים מעובדים והכנות: מה שנספר מומר חזרה לחומרי גלם ומתווסף לספירה שלהם. טהור (בלי DOM/DB).
// מפתח לשורה: מוצר מעובד = מזהה חומר הגלם (חיובי), הכנה = מינוס מזהה המתכון.
import { explodeRecipe, gramsToPurchaseUnits, prepSkipped } from "./salesCalc.js";
import { lacksWeight } from "./formulas.js";
import { isWaterName } from "./freeItems.js";

const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const byName = (a, b) => String(a.sub).localeCompare(String(b.sub), "he") || String(a.name).localeCompare(String(b.name), "he");

export const notCounted = (p) => !!(p && (p.free || p.category === "ללא עלות" || isWaterName(p.name)));

// הכנה שסומנה "בוצע" כבר ירדה מהמלאי, ולכן לא נספרת ולא נוספת שוב
export function countableExtras(ctx, date) {
    const processed = [];
    for (const p of ctx.pantry.values()) {
        if (!p.parent_id || notCounted(p)) continue;
        const parent = ctx.pantry.get(p.parent_id);
        if (!parent || notCounted(parent)) continue;
        processed.push({ id: p.id, name: p.name, sub: parent.category || "" });
    }
    const preps = [], unweighed = [];
    for (const r of ctx.recipes.values()) {
        if (r.status === "draft" || prepSkipped(r, date) || !(ctx.recipeItems.get(r.id) || []).length) continue;
        if (lacksWeight(r) || !(Number(r.final_weight) > 0)) { unweighed.push(r.name); continue; }
        preps.push({ id: -r.id, name: r.name, sub: r.category || "" });
    }
    return { processed: processed.sort(byName), preps: preps.sort(byName), unweighed };
}

// entries: [{ id, qty }] כאשר qty בק"ג (או ליטר). מחזיר { מזהה חומר גלם: כמות ביחידת הקנייה שלו }
export function extrasToRaw(ctx, entries, date) {
    const out = {};
    for (const { id, qty } of entries) {
        const grams = (Number(qty) || 0) * 1000;
        if (!(grams > 0)) continue;
        if (id < 0) { if (!prepSkipped(ctx.recipes.get(-id), date)) explodeRecipe(ctx, -id, grams, out, date); }
        else {
            const row = ctx.pantry.get(id);
            if (row && row.parent_id) out[row.parent_id] = (out[row.parent_id] || 0) + gramsToPurchaseUnits(row, grams);
        }
    }
    for (const id of Object.keys(out)) {
        const p = ctx.pantry.get(Number(id));
        if (!p || notCounted(p)) delete out[id]; else out[id] = round4(out[id]);
    }
    return out;
}
