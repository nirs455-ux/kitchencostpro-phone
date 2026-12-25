// מלאי מיז אן פלאס: מה מוכן עכשיו מכל מתכון. טהור (בלי DOM/DB).
// נכנס רק מהכנה שבוצעה (prep_made). יורד במכירה, בפחת, ובהכנה של מתכון שמשתמש בו.
// תיקון ספירה נשמר כהפרש (בגרם) ולא משנה את ההיסטוריה.
import { CONSUMING_TYPES, prepSkipped } from "./salesCalc.js";

export function miseStock(ctx, salesLines, wasteLogs, adjust = {}) {
    const made = new Map(), used = new Map();
    const add = (m, id, g) => m.set(id, (m.get(id) || 0) + g);
    const subsOf = (id, grams, date, seen) => {
        const r = ctx.recipes.get(id);
        if (!r || !(Number(r.final_weight) > 0) || seen.has(id)) return;
        const next = new Set(seen).add(id);
        for (const it of ctx.recipeItems.get(id) || []) {
            if (it.sub_recipe_id == null) continue;
            take(it.sub_recipe_id, (Number(it.quantity_g) || 0) * grams / r.final_weight, date, next);
        }
    };
    // מה שהוכן מראש יורד מהמוכן; מה שלא, נפרש לתתי המתכונים שלו
    function take(id, grams, date, seen = new Set()) {
        if (!(grams > 0)) return;
        if (prepSkipped(ctx.recipes.get(id), date)) add(used, id, grams);
        else subsOf(id, grams, date, seen);
    }
    for (const l of salesLines || []) {
        if (!CONSUMING_TYPES.has(l.line_type)) continue;
        const qty = Number(l.quantity) || 0;
        if (l.line_type === "prep_made") {
            add(made, l.source_id, qty);
            subsOf(l.source_id, qty, l.report_date, new Set());
        } else if (l.frozen) {
            for (const [id, g] of Object.entries(l.frozen.recipes || {})) take(Number(id), Number(g) * 1, l.report_date);
        } else if (l.source_type === "recipe") take(l.source_id, qty, l.report_date);
        else if (l.source_type === "dish") {
            for (const it of ctx.dishItems.get(l.source_id) || []) {
                if (it.source_type === "recipe") take(it.source_id, (Number(it.quantity_g) || 0) * qty, l.report_date);
            }
        }
    }
    for (const w of wasteLogs || []) {
        if (w.source_type !== "recipe") continue;
        const g = w.unit === "kg" ? Number(w.qty) * 1000 : Number(w.qty);
        take(w.source_id, g, w.date);
    }
    const out = [];
    for (const id of made.keys()) {
        const r = ctx.recipes.get(id);
        if (!r) continue;
        const raw = made.get(id) - (used.get(id) || 0);
        const grams = Math.round((raw + (Number(adjust[id]) || 0)) * 100) / 100;
        const unitG = unitGrams(r);
        out.push({ id, name: r.name, category: r.category || "", raw, grams, unitG, units: unitG ? Math.round(grams / unitG * 10) / 10 : null });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, "he"));
}

// משקל של יחידה אחת במתכון שנמדד ביחידות
export function unitGrams(r) {
    return r && Number(r.yield_units) > 0 && Number(r.final_weight) > 0 ? r.final_weight / r.yield_units : 0;
}

export function miseQtyText(row, grams = row.grams) {
    return row.unitG ? `${+(grams / row.unitG).toFixed(1)} יחידות` : `${+(grams / 1000).toFixed(2)} ק"ג`;
}
