// לוגיקת ספקים/חשבוניות - תרגום מדויק של add_supplier/delete_supplier/_parse_invoice_payload/add_invoice/update_invoice/delete_invoice.
import { dbGetAll, dbGet, dbPut, dbDelete, dbGetByIndex, dbDeleteWhere } from "../db.js";
import { expandToParents } from "./subRecipes.js";
import { localDate } from "../dates.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { removeSupplier } from "../supplierPrices.js";
import { cleanVatTotals } from "../invoiceParse.js";

export async function listSuppliers() {
    const rows = await dbGetAll("suppliers");
    return rows.sort((a, b) => a.name.localeCompare(b.name, "he"));
}

export async function addSupplier(name) {
    name = (name || "").trim();
    if (!name) throw new Error("יש להזין שם ספק");
    const existing = (await dbGetAll("suppliers")).find((s) => s.name === name);
    if (existing) throw new Error("ספק בשם הזה כבר קיים");
    return dbPut("suppliers", { name });
}

// שינוי שם ספק (החשבוניות מצביעות על הספק לפי מזהה, אז הן מתעדכנות לבד)
export async function renameSupplier(id, name) {
    name = (name || "").trim();
    if (!name) throw new Error("יש להזין שם ספק");
    const all = await dbGetAll("suppliers");
    const row = all.find((s) => s.id === id);
    if (!row) throw new Error("ספק לא נמצא");
    if (all.some((s) => s.id !== id && s.name === name)) throw new Error("ספק בשם הזה כבר קיים");
    row.name = name;
    await dbPut("suppliers", row);
    return name;
}

// מה יימחק עם הספק: כמה חשבוניות ובאיזה סכום כולל.
// חשבוניות פעילות (שלא בפח)
export async function activeInvoices() {
    return (await dbGetAll("invoices")).filter((i) => !i.deleted_at);
}

export async function getSupplierDeleteInfo(id) {
    const supplier = await dbGet("suppliers", id);
    if (!supplier) throw new Error("ספק לא נמצא");
    const invoices = (await dbGetByIndex("invoices", "supplier_id", id)).filter((i) => !i.deleted_at);
    const total = invoices.reduce((n, i) => n + (i.total_amount || 0), 0);
    const trashed = (await dbGetByIndex("invoices", "supplier_id", id)).filter((i) => i.deleted_at).length;
    return { id, name: supplier.name, invoice_count: invoices.length, trashed_count: trashed, invoices_total: Math.round(total * 100) / 100 };
}

// מחיקת ספק בכל שלב - נמחק יחד עם החשבוניות שלו (האישור מציג כמה).
export async function deleteSupplier(id) {
    for (const inv of await dbGetByIndex("invoices", "supplier_id", id)) {
        await dbDeleteWhere("invoiceItems", "invoice_id", inv.id);
        await dbDelete("invoices", inv.id);
    }
    await dbDelete("suppliers", id);
    await forgetSupplier(id);
}

// אחרי מחיקת ספק: לא נשארות אליו הפניות במחיר ממוצע של מוצרים, בתיקוני פיקדון, בכתיבים שנלמדו ובתוכניות הכנה
async function forgetSupplier(id) {
    for (const p of await dbGetAll("pantryItems")) {
        if (!Array.isArray(p.suppliers) || !p.suppliers.some((s) => Number(s.supplier_id) === Number(id))) continue;
        const r = removeSupplier(p, id);
        p.price = r.price;
        if (r.suppliers) p.suppliers = r.suppliers; else delete p.suppliers;
        await dbPut("pantryItems", p);
    }
    const fixes = (await getSetting("deposit_fixes", {})) || {};
    const mine = Object.keys(fixes).filter((k) => Number(k.split("|")[0]) === Number(id));
    if (mine.length) { for (const k of mine) delete fixes[k]; await setSetting("deposit_fixes", fixes); }
    const aliases = (await getSetting("supplier_aliases", {})) || {};
    const known = Object.keys(aliases).filter((k) => Number(aliases[k]) === Number(id));
    if (known.length) { for (const k of known) delete aliases[k]; await setSetting("supplier_aliases", aliases); }
    const plans = await getSetting("prep_plans", []);
    const uses = (c) => c && Number(c.supplier_id) === Number(id);
    if (Array.isArray(plans) && plans.some((p) => p && Array.isArray(p.custom) && p.custom.some(uses))) {
        await setSetting("prep_plans", plans.map((p) => (p && Array.isArray(p.custom) ? { ...p, custom: p.custom.map((c) => (uses(c) ? { ...c, supplier_id: null } : c)) } : p)));
    }
}

function parseInvoicePayload(data) {
    const supplierId = parseInt(data.supplier_id, 10);
    if (Number.isNaN(supplierId)) throw new Error("יש לבחור ספק");
    const invoiceDate = (data.invoice_date || "").trim();
    if (!invoiceDate) throw new Error("יש להזין תאריך");
    {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(invoiceDate);
        const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
        const valid = d && d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
        if (!valid) throw new Error("תאריך לא תקין");
        if (d.getFullYear() < 2000) throw new Error("תאריך החשבונית ישן מדי - בדוק את השנה");
        if (d.getTime() > Date.now() + 366 * 86400000) throw new Error("תאריך החשבונית רחוק מדי בעתיד - בדוק את השנה");
    }
    const documentType = data.document_type || "invoice";
    if (!["invoice", "credit"].includes(documentType)) throw new Error("סוג מסמך לא תקין");
    if (!data.items || data.items.length === 0) throw new Error("יש להוסיף לפחות שורה אחת");

    let total = 0;
    const resolved = [];
    for (const it of data.items) {
        const name = (it.product_name || "").trim();
        if (!name) throw new Error("יש להזין שם מוצר לכל שורה");
        const qty = parseFloat(it.quantity);
        if (!Number.isFinite(qty)) throw new Error("כמות/מחיר לא תקינים");
        if (qty <= 0) throw new Error("כמות חייבת להיות גדולה מ-0");
        // הנתונים נשמרים כפי שהוזנו/מופיעים בקבלה: סכום שורה שהוזן נשמר כמו שהוא (לא מחושב מחדש);
        // אם חסר מחיר ליחידה - נגזר מהסכום; אם חסר סכום - כמות x מחיר.
        const hasPrice = it.unit_price !== null && it.unit_price !== undefined && it.unit_price !== "";
        const hasTotal = it.line_total !== null && it.line_total !== undefined && it.line_total !== "";
        let unitPrice = hasPrice ? parseFloat(it.unit_price) : null;
        let lineTotal = hasTotal ? Math.round(parseFloat(it.line_total) * 100) / 100 : null;
        if ((hasPrice && !Number.isFinite(unitPrice)) || (hasTotal && !Number.isFinite(lineTotal))) throw new Error("כמות/מחיר לא תקינים");
        // שורה שהספק השמיט בה מחיר: נשמרת במפורש "בלי מחיר" (0), ולא מעדכנת מחיר בחומרי הגלם עד שמשלימים
        let noPrice = false;
        if (unitPrice === null && lineTotal === null) {
            if (!it.no_price) throw new Error("כמות/מחיר לא תקינים");
            noPrice = true; unitPrice = 0; lineTotal = 0;
        }
        if (unitPrice === null) unitPrice = Math.round((lineTotal / qty) * 10000) / 10000;
        if (lineTotal === null) lineTotal = Math.round(qty * unitPrice * 100) / 100;
        if (!it.promo && !it.deposit_return && (unitPrice < 0 || lineTotal < 0)) throw new Error("מחיר/סכום לא יכולים להיות שליליים");
        if (unitPrice > 1000000 || lineTotal > 100000000) throw new Error("מחיר/סכום גבוהים מדי - בדוק שלא הוזן מספר שגוי");
        total += lineTotal;
        let pantryItemId = it.pantry_item_id || null;
        if (pantryItemId) pantryItemId = parseInt(pantryItemId, 10);
        const sf = parseFloat(it.stock_factor);
        const stockFactor = Number.isFinite(sf) && sf > 0 && sf !== 1 ? sf : null;
        resolved.push({ product_name: name, quantity: qty, unit_price: unitPrice, line_total: lineTotal, pantry_item_id: pantryItemId, stock_factor: stockFactor, ...(Number(it.printed_total) > 0 ? { printed_total: Math.round(Number(it.printed_total) * 100) / 100 } : {}), ...(noPrice ? { no_price: true } : {}), ...(it.deposit === "keg" || it.deposit === "bottle" || it.deposit === "crate" ? { deposit: it.deposit } : {}), ...(it.deposit_return && it.deposit ? { deposit_return: true } : {}), ...(it.fee ? { fee: true } : {}), ...(it.promo ? { promo: true } : {}) });
    }
    return {
        supplier_id: supplierId, invoice_date: invoiceDate, document_type: documentType, items: resolved, total: Math.round(total * 100) / 100,
        petty_cash: !!data.petty_cash, purchaser: (data.purchaser || "").trim(), reimbursed: !!data.petty_cash && !!data.reimbursed,
        vat: data.vat === undefined ? undefined : cleanVatTotals(data.vat),
        invoice_number: data.invoice_number === undefined ? undefined : invoiceNo(data.invoice_number),
    };
}

export async function listInvoicesWithItems({ trashed = false } = {}) {
    const suppliers = await listSuppliers();
    const supplierById = Object.fromEntries(suppliers.map((s) => [s.id, s.name]));
    const invoices = (await dbGetAll("invoices")).filter((i) => (trashed ? !!i.deleted_at : !i.deleted_at));
    const out = [];
    for (const inv of invoices) {
        const items = await dbGetByIndex("invoiceItems", "invoice_id", inv.id);
        out.push({ ...inv, supplier_name: supplierById[inv.supplier_id] || "?", items });
    }
    for (const inv of out) inv.has_image = inv.image instanceof Blob;
    out.sort((a, b) => (b.invoice_date || "").localeCompare(a.invoice_date || "") || b.id - a.id);
    return out;
}

// אימות מלא של חשבונית בלי לכתוב כלום (לפני יצירת מוצרי חומרי גלם חדשים)
export async function validateInvoicePayload(data) {
    const clean = parseInvoicePayload(data);
    if (!(await dbGet("suppliers", clean.supplier_id))) throw new Error("ספק לא נמצא");
    return clean;
}

export async function saveInvoice(existingId, data) {
    const clean = parseInvoicePayload(data);
    const supplier = await dbGet("suppliers", clean.supplier_id);
    if (!supplier) throw new Error("ספק לא נמצא");

    const invoiceRow = { supplier_id: clean.supplier_id, invoice_date: clean.invoice_date, total_amount: clean.total, document_type: clean.document_type, petty_cash: clean.petty_cash, purchaser: clean.purchaser, reimbursed: clean.reimbursed };
    let invoiceId = existingId;
    // תמונה: Blob חדש = החלפה; null = הסרה; לא הועבר = נשארת התמונה הקיימת
    if (data.image instanceof Blob) invoiceRow.image = data.image;
    if (clean.vat) invoiceRow.vat = clean.vat;
    if (clean.invoice_number) invoiceRow.invoice_number = clean.invoice_number;
    if (existingId) {
        if (data.invoice_number === undefined) {
            const prevNo = await dbGet("invoices", existingId);
            if (prevNo && prevNo.invoice_number) invoiceRow.invoice_number = prevNo.invoice_number;
        }
        // תמונה וסיכומי מע"מ שלא הועברו (עריכה ידנית) נשארים כמו שהיו
        if (data.image === undefined || (data.vat === undefined && !invoiceRow.vat)) {
            const prev = await dbGet("invoices", existingId);
            if (prev && data.image === undefined && prev.image) invoiceRow.image = prev.image;
            if (prev && data.vat === undefined && prev.vat) invoiceRow.vat = prev.vat;
        }
        invoiceRow.id = existingId;
        await dbPut("invoices", invoiceRow);
    } else {
        invoiceId = await dbPut("invoices", invoiceRow);
    }
    // קודם כותבים את השורות החדשות ורק אז מוחקים את הישנות - כך כשל באמצע לא משאיר חשבונית בלי שורות
    const oldItems = existingId ? await dbGetByIndex("invoiceItems", "invoice_id", existingId) : [];
    for (const it of clean.items) {
        await dbPut("invoiceItems", { ...it, invoice_id: invoiceId });
    }
    for (const old of oldItems) await dbDelete("invoiceItems", old.id);
    return invoiceId;
}

// מחיקה "רכה": החשבונית עוברת לפח ואפשר לשחזר אותה. היא לא נספרת בסיכומים, במלאי ובהתראות מחיר.
export async function deleteInvoice(id) {
    const inv = await dbGet("invoices", id);
    if (!inv) return;
    await dbPut("invoices", { ...inv, deleted_at: new Date().toISOString() });
    if (!inv.deleted_at) await repriceAfter(inv, false);
}

export async function restoreInvoice(id) {
    const inv = await dbGet("invoices", id);
    if (!inv) return;
    const { deleted_at, ...rest } = inv;
    await dbPut("invoices", rest);
    if (deleted_at) await repriceAfter(rest, true);
}

// חשבונית שנמחקה: מחיר שהגיע ממנה חוזר לקנייה האחרונה שנשארה. שוחזרה: אם היא שוב האחרונה, המחיר שלה חוזר.
// מחיר שנקבע ביד (שונה מזה של החשבונית) לא נוגעים בו, ואם לא נשארה קנייה אחרת המחיר נשאר
async function repriceAfter(inv, restored) {
    if (inv.document_type === "credit") return;
    const series = await priceSeries();
    const near = (a, b) => Math.abs(a - b) <= Math.max(0.005, b * 0.0001);
    for (const it of await dbGetByIndex("invoiceItems", "invoice_id", inv.id)) {
        if (!it.pantry_item_id || !(it.unit_price > 0)) continue;
        const own = it.unit_price / (it.stock_factor || 1);
        const p = await dbGet("pantryItems", it.pantry_item_id);
        if (!p) continue;
        const all = series.get(it.pantry_item_id) || [];
        const sid = Number(inv.supplier_id);
        const entry = (p.suppliers || []).find((s) => Number(s.supplier_id) === sid);
        const list = entry ? all.filter((x) => x.supplier_id === sid) : all;
        const current = entry ? Number(entry.price) : Number(p.price);
        let next = null;
        if (!restored) {
            if (!near(current, own) || !list.length) continue;
            next = list[list.length - 1].price;
        } else {
            const last = list[list.length - 1], prev = list[list.length - 2];
            if (!last || last.invoice_id !== inv.id || (prev && !near(current, prev.price))) continue;
            next = last.price;
        }
        if (entry) { entry.price = next; p.price = p.suppliers.reduce((n, s) => n + Number(s.price), 0) / p.suppliers.length; }
        else { p.price = next; delete p.suppliers; }
        await dbPut("pantryItems", p);
    }
}

// מחיקה סופית (מהפח)
export async function purgeInvoice(id) {
    await dbDeleteWhere("invoiceItems", "invoice_id", id);
    await dbDelete("invoices", id);
}

// ניקוי אוטומטי: מה שנמצא בפח יותר מ-30 יום נמחק סופית
export async function purgeOldTrash(days = 30) {
    const cutoff = Date.now() - days * 86400000;
    for (const inv of await dbGetAll("invoices")) {
        if (inv.deleted_at && new Date(inv.deleted_at).getTime() < cutoff) await purgeInvoice(inv.id);
    }
}

// סיכום קנייה חודשי לפי ספק - מקביל לשאילתת monthly_rows ב-suppliers_page.
export async function monthlySummaryBySupplier() {
    const invoices = await listInvoicesWithItems();
    const summary = {};
    for (const inv of invoices) {
        const ym = (inv.invoice_date || "").slice(0, 7);
        const amount = inv.document_type === "credit" ? -inv.total_amount : inv.total_amount;
        summary[inv.supplier_name] = summary[inv.supplier_name] || {};
        summary[inv.supplier_name][ym] = (summary[inv.supplier_name][ym] || 0) + amount;
    }
    const out = {};
    for (const [supplierName, months] of Object.entries(summary)) {
        out[supplierName] = Object.entries(months)
            .sort((a, b) => b[0].localeCompare(a[0]))
            .map(([month, total]) => ({ month, total: Math.round(total * 100) / 100 }));
    }
    return out;
}


// ---------- התראות שינוי מחיר ----------
// מחיר ליחידת חומרי גלם בכל שורה = מחיר השורה / stock_factor. משווים כל קנייה לקנייה הקודמת של אותו מוצר (זיכויים לא נספרים).
async function priceSeries() {
    const invoices = (await dbGetAll("invoices")).filter((i) => i.document_type !== "credit" && !i.deleted_at);
    const invById = Object.fromEntries(invoices.map((i) => [i.id, i]));
    const series = new Map();
    for (const it of await dbGetAll("invoiceItems")) {
        if (!it.pantry_item_id || !(it.unit_price > 0)) continue;
        const inv = invById[it.invoice_id];
        if (!inv) continue;
        const list = series.get(it.pantry_item_id) || [];
        list.push({ date: inv.invoice_date || "", invoice_id: inv.id, supplier_id: Number(inv.supplier_id), price: it.unit_price / (it.stock_factor || 1) });
        series.set(it.pantry_item_id, list);
    }
    for (const list of series.values()) list.sort((a, b) => a.date.localeCompare(b.date) || a.invoice_id - b.invoice_id);
    return series;
}

// היסטוריית מחירים של מוצר חומרי גלם: כל קנייה (מחיר ליחידת חומרי גלם) עם תאריך וספק, מהישן לחדש. זיכויים וחשבוניות בפח לא נספרים.
export async function priceHistory(pantryItemId) {
    const series = (await priceSeries()).get(pantryItemId) || [];
    if (!series.length) return [];
    const suppliers = Object.fromEntries((await dbGetAll("suppliers")).map((s) => [s.id, s.name]));
    const invoices = Object.fromEntries((await dbGetAll("invoices")).map((i) => [i.id, i]));
    return series.map((p) => ({ ...p, supplier: suppliers[(invoices[p.invoice_id] || {}).supplier_id] || "" }));
}

// מוצרים שנקנו מספק (לפי החשבוניות): לבניית הזמנה. מסודר לפי תדירות קנייה, ואז לפי שם.
export async function listSupplierProducts(supplierId) {
    const invoices = (await dbGetAll("invoices")).filter((i) => i.supplier_id === supplierId && !i.deleted_at && i.document_type !== "credit");
    const byId = new Map(invoices.map((i) => [i.id, i]));
    const groups = new Map();
    for (const it of await dbGetAll("invoiceItems")) {
        const inv = byId.get(it.invoice_id);
        if (!inv || it.deposit || it.promo || it.fee) continue;
        const key = it.pantry_item_id ? `p${it.pantry_item_id}` : `n${String(it.product_name || "").trim().toLowerCase()}`;
        if (key === "n") continue;
        const g = groups.get(key) || { key, pantry_item_id: it.pantry_item_id || null, name: String(it.product_name || "").trim(), count: 0, last_date: "", last_qty: null, last_price: null };
        g.count++;
        if ((inv.invoice_date || "") >= g.last_date) { g.last_date = inv.invoice_date || ""; g.last_qty = it.quantity; if (!it.no_price) g.last_price = it.unit_price; if (it.product_name) g.name = String(it.product_name).trim(); }
        groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "he"));
}

// טלפון הספק (לשליחת הזמנה בוואטסאפ). ריק = מסירת הטלפון.
export async function setSupplierPhone(id, phone) {
    const s = await dbGet("suppliers", id);
    if (!s) throw new Error("ספק לא נמצא");
    const clean = String(phone || "").trim();
    if (clean && !/^[\d+\-\s()]{7,20}$/.test(clean)) throw new Error("מספר טלפון לא תקין");
    await dbPut("suppliers", { ...s, phone: clean });
}

// מנות שמושפעות משינוי מחיר של מוצר חומרי גלם (ישירות, או דרך מתכון שמשתמש בו)
export async function dishesAffectedByPantryItem(pantryItemId) {
    const allRecipeItems = await dbGetAll("recipeItems");
    const recipeIds = expandToParents(new Set(allRecipeItems.filter((r) => r.pantry_item_id === pantryItemId).map((r) => r.recipe_id)), allRecipeItems); // כולל מתכונים שמשתמשים בהם כתת-מתכון
    const dishIds = new Set();
    for (const di of await dbGetAll("dishItems")) {
        if ((di.source_type === "pantry" && di.source_id === pantryItemId) || (di.source_type === "recipe" && recipeIds.has(di.source_id))) dishIds.add(di.dish_id);
    }
    const dishes = await dbGetAll("dishes");
    return dishes.filter((d) => dishIds.has(d.id)).map((d) => d.name);
}

// invoiceId: רק שינויים שנוצרו בחשבונית הזו. עם sinceDays: כל השינויים בחלון הזמן. בלי שניהם: השינוי האחרון בכל מוצר.
export async function priceChanges({ thresholdPct = 10, invoiceId = null, sinceDays = null } = {}) {
    const series = await priceSeries();
    const pantry = Object.fromEntries((await dbGetAll("pantryItems")).map((p) => [p.id, p]));
    const supplierNames = Object.fromEntries((await dbGetAll("suppliers")).map((s) => [s.id, s.name]));
    const invoiceSupplier = Object.fromEntries((await dbGetAll("invoices")).map((i) => [i.id, supplierNames[i.supplier_id] || ""]));
    const out = [];
    const cutoff = sinceDays ? localDate(new Date(Date.now() - sinceDays * 86400000)) : null;
    for (const [pid, list] of series) {
        const p = pantry[pid];
        if (!p || list.length < 2) continue;
        const all = list.map((_, i) => i).filter((i) => i > 0);
        const idxs = invoiceId ? all.filter((i) => list[i].invoice_id === invoiceId) : cutoff ? all : [list.length - 1];
        for (const i of idxs) {
            const prev = list[i - 1], cur = list[i];
            if (!(prev.price > 0)) continue;
            const pct = ((cur.price - prev.price) / prev.price) * 100;
            if (Math.abs(pct) < thresholdPct) continue;
            if (cutoff && cur.date < cutoff) continue;
            out.push({ pantry_item_id: pid, name: p.name, unit_type: p.unit_type, prev: prev.price, cur: cur.price, pct: Math.round(pct * 10) / 10, date: cur.date, invoice_id: cur.invoice_id, supplier: invoiceSupplier[cur.invoice_id] || "", prev_supplier: invoiceSupplier[prev.invoice_id] || "" });
        }
    }
    out.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    return out;
}

// ---------- דוח חודשי ----------
export async function monthlyReport(ym) {
    const invoices = (await listInvoicesWithItems()).filter((i) => (i.invoice_date || "").startsWith(ym));
    const pantry = Object.fromEntries((await dbGetAll("pantryItems")).map((p) => [p.id, p]));
    const rep = { month: ym, total: 0, invoice_count: invoices.length, by_supplier: {}, by_category: {}, petty_cash_total: 0, petty_cash_count: 0 };
    for (const inv of invoices) {
        const sign = inv.document_type === "credit" ? -1 : 1;
        rep.total += sign * inv.total_amount;
        rep.by_supplier[inv.supplier_name] = (rep.by_supplier[inv.supplier_name] || 0) + sign * inv.total_amount;
        if (inv.petty_cash) { rep.petty_cash_total += sign * inv.total_amount; rep.petty_cash_count += 1; }
        for (const it of inv.items) {
            const cat = it.pantry_item_id && pantry[it.pantry_item_id] ? pantry[it.pantry_item_id].category : "לא משויך לחומרי הגלם";
            rep.by_category[cat] = (rep.by_category[cat] || 0) + sign * (it.line_total ?? it.quantity * it.unit_price);
        }
    }
    const r2 = (x) => Math.round(x * 100) / 100;
    rep.total = r2(rep.total);
    rep.petty_cash_total = r2(rep.petty_cash_total);
    for (const k of Object.keys(rep.by_supplier)) rep.by_supplier[k] = r2(rep.by_supplier[k]);
    for (const k of Object.keys(rep.by_category)) rep.by_category[k] = r2(rep.by_category[k]);
    return rep;
}

// ---------- ייצוא CSV (נפתח באקסל; BOM לעברית) ----------
function csvCell(v) {
    let t = v == null ? "" : String(v);
    // טקסט שמתחיל ב- = + - @ הופך לנוסחה באקסל - מקבל גרש בהתחלה (מספרים אמיתיים נשארים מספרים)
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function invoicesToCsv(invoices) {
    const head = ["תאריך", "ספק", "סוג מסמך", "קופה קטנה", "רכש", "מוצר", "כמות", "מחיר ליחידה", "סה\"כ שורה", "יש תמונה"];
    const rows = [head];
    for (const inv of invoices) {
        for (const it of inv.items) {
            rows.push([
                inv.invoice_date, inv.supplier_name, inv.document_type === "credit" ? "זיכוי" : "חשבונית",
                inv.petty_cash ? "כן" : "", inv.purchaser || "", it.product_name, it.quantity, it.unit_price,
                it.line_total ?? Math.round(it.quantity * it.unit_price * 100) / 100, inv.has_image ? "כן" : "",
            ]);
        }
    }
    return "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}


// קופה קטנה שעדיין לא הוחזרה לעובד: { count, total }
export async function pettyCashOwed() {
    let count = 0, total = 0;
    for (const inv of await dbGetAll("invoices")) {
        if (inv.deleted_at || !inv.petty_cash || inv.reimbursed || inv.document_type === "credit") continue;
        count += 1;
        total += inv.total_amount;
    }
    return { count, total: Math.round(total * 100) / 100 };
}

// מחליף סטטוס החזר של חשבונית קופה קטנה (אדום = ממתין, ירוק = הוחזר). מחזיר false אם החשבונית לא קופה קטנה.
export async function setPettyReimbursed(id, reimbursed) {
    const inv = await dbGet("invoices", id);
    if (!inv || !inv.petty_cash) return false;
    await dbPut("invoices", { ...inv, reimbursed: !!reimbursed });
    return true;
}

export async function markAllPettyCashReimbursed() {
    for (const inv of await dbGetAll("invoices")) {
        if (!inv.deleted_at && inv.petty_cash && !inv.reimbursed) await dbPut("invoices", { ...inv, reimbursed: true });
    }
}

// חשבונית שנראית כמו כפולה: אותו ספק, אותו תאריך ואותו סכום
// אותה חשבונית פעמיים, גם כשהספק נשמר בשם אחר: אותו מספר, או אותו תאריך וכמעט אותו סכום. שני מספרים שונים = שתי חשבוניות שונות
export async function findDuplicateInvoice({ supplierId, date, total, number = null, excludeId = null }) {
    const sid = parseInt(supplierId, 10), no = invoiceNo(number);
    const hit = (await dbGetAll("invoices")).find((i) => {
        if (i.deleted_at || i.id === excludeId || i.document_type === "credit") return false;
        const other = invoiceNo(i.invoice_number);
        if (no && other && no !== other) return false;
        const diff = Math.abs(i.total_amount - total);
        if (no && other) return i.supplier_id === sid || i.invoice_date === date || diff < 1;
        return i.invoice_date === date && diff < (i.supplier_id === sid ? 0.01 : 1);
    });
    if (!hit) return null;
    return { ...hit, supplier_name: ((await dbGet("suppliers", hit.supplier_id)) || {}).name || "?" };
}

// מספר חשבונית להשוואה ולשמירה: בלי רווחים ואפסים מובילים
export function invoiceNo(v) {
    return String(v ?? "").replace(/\s+/g, "").replace(/^0+/, "").slice(0, 30) || null;
}

// חביות חוזרות אצלנו לכל ספק: שורות פיקדון חבית בחשבוניות פחות החזרות (זיכוי). מקבל את הפלט של listInvoicesWithItems.
// מחזיר Map: supplier_id -> { count, value } רק לספקים שנשארו להם חביות
export function kegBalances(invoices) {
    const by = new Map();
    for (const inv of invoices || []) {
        for (const it of inv.items || []) {
            if (it.deposit !== "keg") continue;
            const sign = inv.document_type === "credit" || it.deposit_return ? -1 : 1;
            const b = by.get(inv.supplier_id) || { count: 0, value: 0 };
            b.count += sign * (Number(it.quantity) || 0);
            b.value += sign * Math.abs(Number(it.line_total) || 0);
            by.set(inv.supplier_id, b);
        }
    }
    for (const [k, b] of by) {
        b.value = Math.round(b.value * 100) / 100;
        if (!(b.count > 0)) by.delete(k);
    }
    return by;
}
