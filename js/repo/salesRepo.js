// דוח מכירות: שמירה, רשימה, מחיקה, ייבוא CSV, ודוח סטיות (עלות בפועל מול תיאורטית). הלוגיקה עצמה ב-salesCalc.js (טהור).
import { dbGetAll, dbGet, dbPut, dbDelete } from "../db.js";
import { SALES_LINE_TYPES, SALES_LINE_LABELS, consumptionEvents, gapReport, parseSalesCsv, freezeAffected, saleKey } from "../salesCalc.js";
import { lacksWeight, noWeightMessage } from "../formulas.js";
import { serviceConsumptionEvents } from "./serviceRepo.js";
import { stockReport } from "../stockReport.js";
import { notCounted } from "../countExtras.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { rawPer } from "../misePrep.js";

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export { todayIso };

// טוען פעם אחת את כל מה שנדרש לפירוק מכירות (מוצרים, מתכונים, מנות)
export async function loadSalesCtx() {
    const preps = new Map((await getPreps()).map((p) => [p.id, p]));
    const [pantry, recipes, recipeItems, dishes, dishItems] = await Promise.all([dbGetAll("pantryItems"), dbGetAll("recipes"), dbGetAll("recipeItems"), dbGetAll("dishes"), dbGetAll("dishItems")]);
    const group = (rows, key) => { const m = new Map(); for (const r of rows) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); } return m; };
    return { preps, pantry: new Map(pantry.map((p) => [p.id, p])), recipes: new Map(recipes.map((r) => [r.id, r])), recipeItems: group(recipeItems, "recipe_id"), dishes: new Map(dishes.map((d) => [d.id, d])), dishItems: group(dishItems, "dish_id") };
}

// lines: [{ source_type: dish|recipe, source_id, quantity, line_type }]. שומר הכול או כלום (מאמת קודם).
export async function addSalesReport(date, lines) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) throw new Error("יש להזין תאריך");
    if (!lines || !lines.length) throw new Error("יש להוסיף לפחות שורה אחת");
    const rows = [];
    for (const [i, l] of lines.entries()) {
        const where = `שורה ${i + 1}`;
        if (l.source_type !== "dish" && l.source_type !== "recipe") throw new Error(`${where}: סוג פריט לא תקין, מנה/מתכון`);
        const id = parseInt(l.source_id, 10);
        const qty = parseFloat(String(l.quantity).replace(",", "."));
        if (Number.isNaN(id) || Number.isNaN(qty)) throw new Error(`${where}: כמות/פריט לא תקינים`);
        if (!(qty > 0)) throw new Error(`${where}: כמות חייבת להיות גדולה מ-0`);
        if (qty > 100000) throw new Error(`${where}: הכמות גבוהה מדי - בדוק שלא הוזן מספר שגוי`);
        if (!SALES_LINE_TYPES.includes(l.line_type)) throw new Error(`${where}: סוג שורה לא תקין`);
        const src = await dbGet(l.source_type === "dish" ? "dishes" : "recipes", id);
        if (!src) throw new Error(`${where}: המנה/המתכון לא נמצאו`);
        if (l.source_type === "recipe" && lacksWeight(src)) throw new Error(noWeightMessage(src.name));
        rows.push({ report_date: date, source_type: l.source_type, source_id: id, source_name: src.name, quantity: qty, line_type: l.line_type });
    }
    for (const r of rows) await dbPut("salesLines", r);
    return rows.length;
}

// לפני מחיקת מנה או מתכון: שומרים בכל שורת מכירה ופחת שמושפעת את מה שהיא צרכה
export async function freezeBeforeDelete(without) {
    const out = freezeAffected(await dbGetAll("salesLines"), await dbGetAll("wasteLogs"), await loadSalesCtx(), without);
    for (const l of out.sales) await dbPut("salesLines", l);
    for (const w of out.waste) await dbPut("wasteLogs", w);
}

// כמה מהשורות החדשות כבר שמורות (אותו תאריך, פריט וסוג)
export async function countAlreadySaved(lines) {
    const have = new Set((await dbGetAll("salesLines")).map(saleKey));
    return lines.filter((l) => have.has(saleKey(l))).length;
}

// ייבוא שורות מוכנות (מ-CSV שכבר נותח). אימות מלא לפני כתיבה.
export async function importSalesLines(lines) {
    let n = 0;
    const byDate = new Map();
    for (const l of lines) { if (!byDate.has(l.report_date)) byDate.set(l.report_date, []); byDate.get(l.report_date).push(l); }
    for (const [date, ls] of byDate) n += await addSalesReport(date, ls);
    return n;
}

// הכנה שבוצעה: שורת צריכה של מתכון (בגרם). מהיום הזה המתכון יורד מהמלאי בהכנה ולא במכירה
export async function addPrepLine(recipeId, grams, date = todayIso()) {
    const r = await dbGet("recipes", recipeId);
    if (!r) throw new Error("המתכון לא נמצא");
    if (lacksWeight(r)) throw new Error(noWeightMessage(r.name));
    if (!r.prep_since || date < r.prep_since) await dbPut("recipes", { ...r, prep_since: date });
    const line = { report_date: date, source_type: "recipe", source_id: recipeId, source_name: r.name, quantity: grams, line_type: "prep_made" };
    const id = await dbPut("salesLines", line);
    return { id, line: { ...line, id } };
}
export async function getPreps() {
    const v = await getSetting("mise_preps", []);
    return Array.isArray(v) ? v : [];
}
export async function savePrep(prep) {
    const all = await getPreps();
    const i = all.findIndex((p) => p.id === prep.id);
    if (i >= 0) all[i] = { ...all[i], ...prep }; else all.push(prep);
    await setSetting("mise_preps", all);
}
// הכנה שבוצעה ישר ממוצר: amt בגרם מוכן או ביחידות. מהמזווה יורד המשקל הגולמי
export async function addProductPrepLine(prepId, amt, date = todayIso()) {
    const prep = (await getPreps()).find((p) => p.id === prepId);
    if (!prep || !(await dbGet("pantryItems", prep.pantry_id))) throw new Error("המוצר לא נמצא");
    if (!prep.prep_since || date < prep.prep_since) await savePrep({ ...prep, prep_since: date });
    const line = { report_date: date, source_type: "pantry", source_id: prep.pantry_id, source_name: prep.name, quantity: amt * rawPer(prep), made: amt, prep_id: prepId, line_type: "prep_made" };
    const id = await dbPut("salesLines", line);
    return { id, line: { ...line, id } };
}
export async function setTrayWeight(recipeId, trayG, vessel = "") {
    const r = await dbGet("recipes", recipeId);
    if (r) await dbPut("recipes", { ...r, tray_g: trayG > 0 ? trayG : null, vessel: vessel || null });
}

export async function listSalesLines() {
    return (await dbGetAll("salesLines")).sort((a, b) => b.report_date.localeCompare(a.report_date) || b.id - a.id);
}

export async function deleteSalesLine(id) {
    const row = await dbGet("salesLines", id);
    await dbDelete("salesLines", id);
    // ביטול הכנה: תאריך תחילת ההכנה מראש נקבע לפי ההכנות שנשארו, אחרת המתכון לא היה יורד מהמלאי גם במכירה
    if (row && row.prep_id) {
        const prep = (await getPreps()).find((p) => p.id === row.prep_id);
        if (prep) {
            const left = (await dbGetAll("salesLines")).filter((l) => l.prep_id === prep.id).map((l) => l.report_date).sort();
            await savePrep({ ...prep, prep_since: left[0] || null });
        }
    } else if (row && row.line_type === "prep_made") {
        const r = await dbGet("recipes", row.source_id);
        if (r) {
            const left = (await dbGetAll("salesLines")).filter((l) => l.line_type === "prep_made" && !l.prep_id && l.source_id === r.id).map((l) => l.report_date).sort();
            await dbPut("recipes", { ...r, prep_since: left[0] || null });
        }
    }
    return row;
}
export async function updateSalesLineQty(id, qtyText) {
    const row = await dbGet("salesLines", id);
    if (!row) throw new Error("השורה לא נמצאה");
    const qty = parseFloat(String(qtyText).replace(",", "."));
    if (Number.isNaN(qty) || !(qty > 0)) throw new Error("יש להזין כמות גדולה מ-0");
    if (qty > 100000) throw new Error("הכמות גבוהה מדי. יש לוודא שלא הוזן מספר שגוי");
    await dbPut("salesLines", { ...row, quantity: qty });
}
export async function restoreSalesLine(row) { await dbPut("salesLines", row); }

export async function parseCsvForDishes(text) {
    const dishes = (await dbGetAll("dishes")).map((d) => ({ id: d.id, name: d.name }));
    return parseSalesCsv(text, dishes);
}

// קניות מחשבוניות ביחידות קנייה (זיכוי שלילי, בלי חשבוניות בפח) בפורמט של gapReport
async function purchasesList() {
    const invoices = new Map((await dbGetAll("invoices")).filter((i) => !i.deleted_at).map((i) => [i.id, i]));
    const out = [];
    for (const it of await dbGetAll("invoiceItems")) {
        const inv = invoices.get(it.invoice_id);
        if (!inv || !it.pantry_item_id) continue;
        const q = (Number(it.quantity) || 0) * (it.stock_factor ?? 1);
        out.push({ pantry_item_id: it.pantry_item_id, date: inv.invoice_date || "", qty: inv.document_type === "credit" ? -q : q });
    }
    return out;
}

// דוח מלאי חודשי: month בצורת "2026-12"
export async function loadStockReport(month) {
    const ctx = await loadSalesCtx();
    const salesLines = await dbGetAll("salesLines");
    const events = consumptionEvents(salesLines, await dbGetAll("wasteLogs"), ctx, await serviceConsumptionEvents(ctx));
    const invoices = new Map((await dbGetAll("invoices")).filter((i) => !i.deleted_at).map((i) => [i.id, i]));
    const suppliers = new Map((await dbGetAll("suppliers")).map((s) => [s.id, s.name]));
    const purchases = [];
    for (const it of await dbGetAll("invoiceItems")) {
        const inv = invoices.get(it.invoice_id);
        if (!inv || !it.pantry_item_id) continue;
        const sign = inv.document_type === "credit" ? -1 : 1;
        const sum = Number(it.line_total ?? (Number(it.quantity) || 0) * (Number(it.unit_price) || 0)) || 0;
        purchases.push({ pantry_item_id: it.pantry_item_id, date: inv.invoice_date || "", qty: sign * (Number(it.quantity) || 0) * (it.stock_factor ?? 1), sum: sign * Math.abs(sum), supplier: suppliers.get(inv.supplier_id) || "" });
    }
    const products = [...ctx.pantry.values()].filter((p) => !p.parent_id && !notCounted(p));
    const report = stockReport({ month, products, counts: await dbGetAll("inventoryCounts"), purchases, events, salesLines, dishes: ctx.dishes });
    const list = (await getSetting("extra_counts", [])).filter((x) => x.date >= report.range.from && x.date <= report.range.to).sort((a, b) => a.date.localeCompare(b.date));
    report.processed = list.length ? list[list.length - 1] : null;
    return report;
}

// דוח סטיות לתקופה (from, to]: מחשב עלות בפועל (ספירה + קניות - ספירה) מול תיאורטית (מכירות + פחת)
export async function buildGapReport(from, to) {
    if (!from || !to || from >= to) throw new Error("יש לבחור תאריך התחלה וסיום, כשההתחלה לפני הסיום");
    const ctx = await loadSalesCtx();
    const salesLines = await dbGetAll("salesLines");
    const events = consumptionEvents(salesLines, await dbGetAll("wasteLogs"), ctx, await serviceConsumptionEvents(ctx));
    const products = [...ctx.pantry.values()].filter((p) => !p.parent_id);
    const counts = await dbGetAll("inventoryCounts");
    const report = gapReport({ from, to, products, counts, purchases: await purchasesList(), events, salesLines, dishes: ctx.dishes });
    const { from: a, to: b } = report.period;
    return { ...report, salesCount: salesLines.filter((l) => l.report_date > a && l.report_date <= b).length };
}

export { SALES_LINE_TYPES, SALES_LINE_LABELS };
