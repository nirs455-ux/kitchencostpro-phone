// לוגיקת ספירת מלאי - תרגום מדויק של inventory_page / save_inventory_counts.
import { dbGetAll, dbGet, dbAtomic } from "../db.js";
import { loadSalesCtx } from "./salesRepo.js";
import { consumptionEvents, consumedBetween, theoreticalStock, countCutoff } from "../salesCalc.js";
import { serviceConsumptionEvents } from "./serviceRepo.js";
import { countableExtras, extrasToRaw, notCounted } from "../countExtras.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { getPrepLists } from "./prepListRepo.js";

function lastCountOf(rows) {
    if (!rows || rows.length === 0) return null;
    return [...rows].sort((a, b) => (b.count_date || "").localeCompare(a.count_date || "") || b.id - a.id)[0];
}

const groupBy = (rows, key) => {
    const m = new Map();
    for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
};

function purchasedSince(items, invoiceById, sinceDate) {
    let total = 0;
    for (const it of items || []) {
        const inv = invoiceById[it.invoice_id];
        if (!inv || inv.deleted_at) continue;
        if (sinceDate && !(inv.invoice_date > sinceDate)) continue;
        const q = it.quantity * (it.stock_factor ?? 1);
        total += inv.document_type === "credit" ? -q : q;
    }
    return Math.round(total * 1000) / 1000;
}

export async function buildInventoryView() {
    const all = await dbGetAll("pantryItems");
    // צריכה תיאורטית מדוח המכירות ומהפחת (פירוק מנות ומתכונים לחומרי גלם). בלי מכירות/פחת התוצאה זהה לקודם.
    let events = [];
    try {
        const ctx = await loadSalesCtx();
        events = consumptionEvents(await dbGetAll("salesLines"), await dbGetAll("wasteLogs"), ctx, await serviceConsumptionEvents(ctx));
    } catch (e) { events = []; }
    const topLevel = all.filter((it) => !it.parent_id && !notCounted(it)).sort((a, b) => a.category.localeCompare(b.category, "he") || a.name.localeCompare(b.name, "he"));

    // טוענים הכול פעם אחת (קודם נטענו כל החשבוניות עם התמונות מחדש לכל מוצר)
    const invoiceById = Object.fromEntries((await dbGetAll("invoices")).map((i) => [i.id, { invoice_date: i.invoice_date, deleted_at: i.deleted_at, document_type: i.document_type }]));
    const itemsByPantry = groupBy(await dbGetAll("invoiceItems"), "pantry_item_id");
    const countsByPantry = groupBy(await dbGetAll("inventoryCounts"), "pantry_item_id");

    const out = [];
    for (const p of topLevel) {
        const last = lastCountOf(countsByPantry.get(p.id));
        const lastCountedQuantity = last ? last.counted_quantity : 0;
        const lastCountDate = last ? last.count_date : null;
        const purchased = purchasedSince(itemsByPantry.get(p.id), invoiceById, countCutoff(last) || null);
        const soldConsumed = consumedBetween(events, p.id, countCutoff(last), "", ["sale"]);
        const wasted = consumedBetween(events, p.id, countCutoff(last), "", ["waste"]);
        const theoretical = theoreticalStock({ lastCounted: lastCountedQuantity, purchased, soldConsumed, wasted });
        out.push({
            id: p.id, name: p.name, category: p.category, subcategory: p.subcategory || "", unit_type: p.unit_type, pkg_size: p.pkg_size || 0,
            last_count_date: lastCountDate, last_counted_quantity: lastCountedQuantity,
            purchased_since: purchased, sold_since: soldConsumed, waste_since: wasted, theoretical_quantity: theoretical,
        });
    }
    return out;
}

export async function buildCountExtras() {
    const prepIds = (await getPrepLists()).flatMap((l) => (l.items || []).map((i) => i.recipe_id).filter(Boolean));
    return countableExtras(await loadSalesCtx(), prepIds);
}

// מה נספר בדף המועבד, לפי תאריך (לדוח החודשי)
export async function saveExtraCounts(date, rows) {
    if (!rows.length) return;
    const all = await getSetting("extra_counts", []);
    const prev = (all.find((x) => x.date === date) || { rows: [] }).rows.filter((r) => !rows.some((n) => n.id === r.id));
    await setSetting("extra_counts", [...all.filter((x) => x.date !== date), { date, rows: [...prev, ...rows] }]);
}

// extras: מוצרים מעובדים והכנות שנספרו [{ id, qty }]. מחזיר מה נוסף לחומרי הגלם, ואילו חומרי גלם לא נספרו על המדף
export async function planCountExtras(countDate, counts, extras) {
    if (!extras || !extras.length) return { added: [], missing: [] };
    if (extras.some((e) => !(e.qty >= 0))) throw new Error("נתוני ספירה לא תקינים");
    const ctx = await loadSalesCtx();
    const raw = extrasToRaw(ctx, extras, countDate);
    const shelf = new Set((counts || []).map((c) => parseInt(c.pantry_item_id, 10)));
    const added = [], missing = [];
    for (const [key, qty] of Object.entries(raw)) {
        const p = ctx.pantry.get(Number(key));
        (shelf.has(p.id) ? added : missing).push({ id: p.id, name: p.name, unit_type: p.unit_type, qty });
    }
    return { added, missing };
}

export async function saveInventoryCounts(countDate, counts, atStart = false, added = []) {
    if (!countDate) throw new Error("יש לבחור תאריך ספירה");
    if (!counts || counts.length === 0) throw new Error("יש להזין כמות שנספרה לפחות למוצר אחד");
    const plus = new Map(added.map((a) => [a.id, a.qty]));
    // קודם מאמתים הכול, ורק אז כותבים בטרנזקציה אחת: ערך לא תקין באמצע לא משאיר ספירה חלקית (ושמירה חוזרת לא יוצרת כפילויות)
    const rows = [];
    for (const c of counts) {
        const pantryItemId = parseInt(c.pantry_item_id, 10);
        const countedQuantity = parseFloat(c.counted_quantity);
        if (Number.isNaN(pantryItemId) || Number.isNaN(countedQuantity)) throw new Error("נתוני ספירה לא תקינים");
        if (countedQuantity < 0) throw new Error("כמות שנספרה לא יכולה להיות שלילית");
        const item = await dbGet("pantryItems", pantryItemId);
        if (!item) throw new Error(`מוצר לא נמצא, מזהה ${pantryItemId}`);
        const prep = plus.get(pantryItemId) || 0;
        rows.push({ pantry_item_id: pantryItemId, count_date: countDate, counted_quantity: Math.round((countedQuantity + prep) * 10000) / 10000, ...(prep ? { prep_quantity: prep } : {}), ...(atStart ? { at_start: true } : {}) });
    }
    await dbAtomic(["inventoryCounts"], (t) => { for (const r of rows) t.objectStore("inventoryCounts").put(r); });
}
