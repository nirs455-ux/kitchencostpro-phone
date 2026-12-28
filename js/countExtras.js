// ספירה של מוצרים מעובדים והכנות: מה שנספר מומר חזרה לחומרי גלם ומתווסף לספירה שלהם. טהור (בלי DOM/DB).
// מפתח לשורה: מוצר מעובד = מזהה חומר הגלם (חיובי), הכנה = מינוס מזהה המתכון.
import { explodeRecipe, gramsToPurchaseUnits, prepSkipped } from "./salesCalc.js";
import { lacksWeight } from "./formulas.js";
import { isWaterName } from "./freeItems.js";

const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const byName = (a, b) => String(a.sub).localeCompare(String(b.sub), "he") || String(a.name).localeCompare(String(b.name), "he");

export const notCounted = (p) => !!(p && (p.free || p.category === "ללא עלות" || isWaterName(p.name)));

// יחידת הספירה של מתכון, לפי מה שנשמר בו: יחידות, ליטר או ק"ג
export const recipeUnit = (r) => (Number(r.yield_units) > 0 ? "יח'" : r.measure === "l" ? "ל'" : 'ק"ג');
export const gramsPer = (r) => (Number(r.yield_units) > 0 ? Number(r.final_weight) / Number(r.yield_units) : 1000);

// דף המועבד נבנה לפי המנות וההכנות: המתכונים שהן צריכות (כולל תתי-מתכונים), והמוצרים המעובדים שבתוכם
export function countableExtras(ctx, prepRecipeIds = []) {
    const recipeIds = new Set(), productIds = new Set();
    const useProduct = (id) => { const p = ctx.pantry.get(id); if (p && p.parent_id && !notCounted(p) && !notCounted(ctx.pantry.get(p.parent_id))) productIds.add(id); };
    const useRecipe = (id) => {
        if (recipeIds.has(id) || !ctx.recipes.has(id)) return;
        recipeIds.add(id);
        for (const it of ctx.recipeItems.get(id) || []) {
            if (it.sub_recipe_id != null) useRecipe(it.sub_recipe_id);
            else if (it.pantry_item_id != null) useProduct(it.pantry_item_id);
        }
    };
    for (const items of ctx.dishItems.values()) for (const it of items) {
        if (it.source_type === "recipe") useRecipe(it.source_id); else if (it.source_type === "pantry") useProduct(it.source_id);
    }
    for (const id of prepRecipeIds) useRecipe(id);
    const preps = [], unweighed = [];
    for (const id of recipeIds) {
        const r = ctx.recipes.get(id);
        if (r.status === "draft" || !(ctx.recipeItems.get(id) || []).length) continue;
        if (lacksWeight(r) || !(Number(r.final_weight) > 0)) { unweighed.push(r.name); continue; }
        preps.push({ id: -id, name: r.name, sub: r.category || "מתכונים", unit: recipeUnit(r), per: gramsPer(r) });
    }
    const processed = [...productIds].map((id) => ({ id, name: ctx.pantry.get(id).name, sub: "מוצרים מעובדים", unit: ctx.pantry.get(id).unit_type === "liter" ? "ל'" : 'ק"ג' }));
    return { preps: preps.sort(byName), processed: processed.sort(byName), unweighed };
}

// entries: [{ id, qty }] כאשר qty ביחידת הספירה (ק"ג, ליטר או יחידות). מחזיר { מזהה חומר גלם: כמות ביחידת הקנייה שלו }
export function extrasToRaw(ctx, entries, date) {
    const out = {};
    for (const { id, qty } of entries) {
        const n = Number(qty) || 0;
        if (!(n > 0)) continue;
        if (id < 0) { // הכנה שסומנה "בוצע" כבר ירדה מהמלאי, ולכן נרשמת אבל לא מתווספת שוב
            const r = ctx.recipes.get(-id);
            if (r && !prepSkipped(r, date)) explodeRecipe(ctx, -id, n * gramsPer(r), out, date);
        } else {
            const row = ctx.pantry.get(id);
            if (row && row.parent_id) out[row.parent_id] = (out[row.parent_id] || 0) + gramsToPurchaseUnits(row, n * 1000);
        }
    }
    for (const id of Object.keys(out)) {
        const p = ctx.pantry.get(Number(id));
        if (!p || notCounted(p)) delete out[id]; else out[id] = round4(out[id]);
    }
    return out;
}
