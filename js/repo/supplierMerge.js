// איחוד שני ספקים לאחד (בדרך כלל אותו ספק שנוצר פעמיים מקריאה שונה של השם).
// ספק המקור נמחק, וכל מה שהצביע עליו עובר לספק היעד. החשבוניות עצמן לא משתנות, רק לאיזה ספק הן שייכות.
import { dbGet, dbGetAll, dbPut, dbDelete, dbGetByIndex } from "../db.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { removeSupplier } from "../supplierPrices.js";
import { lineIdentity } from "./ordersRepo.js";

// טהור: מאחד רשומות ספק (איש קשר, רשימת הזמנות, היסטוריה). ליעד יש עדיפות; חסר בו, משלימים מהמקור.
export function mergeSupplierRows(target, source) {
    const out = { ...target };
    for (const k of ["phone", "email", "order_cutoff"]) if (!out[k] && source[k]) out[k] = source[k];
    if ((!out.order_days || !out.order_days.length) && source.order_days && source.order_days.length) out.order_days = source.order_days;
    const list = [...(target.order_list || [])];
    const seen = new Set(list.map(lineIdentity)); // אותו מוצר באריזה אחרת הוא שורה נפרדת
    for (const l of source.order_list || []) {
        const key = lineIdentity(l);
        if (!seen.has(key)) { seen.add(key); list.push(l); }
    }
    if (list.length) out.order_list = list;
    const hist = [...(target.order_history || []), ...(source.order_history || [])];
    if (hist.length) out.order_history = hist.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    return out;
}

// טהור: מפתחות "מזהה|תווית" של תיקוני פיקדון עוברים לספק היעד, ותיקונים של אותה תווית מצטברים
export function mergeDepositFixes(fixes, fromId, intoId) {
    const out = {};
    for (const [k, v] of Object.entries(fixes || {})) {
        const [sid, ...rest] = k.split("|");
        const key = Number(sid) === Number(fromId) ? `${intoId}|${rest.join("|")}` : k;
        const prev = out[key];
        out[key] = prev ? { count: +((prev.count || 0) + (v.count || 0)).toFixed(3), value: +((prev.value || 0) + (v.value || 0)).toFixed(2) } : v;
    }
    return out;
}

// טהור: מחליף מזהה ספק בתוכניות הכנה (משימות הזמנה מותאמות)
export function remapPlans(plans, fromId, intoId) {
    return (Array.isArray(plans) ? plans : []).map((p) => (p && Array.isArray(p.custom) ? { ...p, custom: p.custom.map((c) => (c && Number(c.supplier_id) === Number(fromId) ? { ...c, supplier_id: intoId } : c)) } : p));
}

export async function mergeSuppliers(fromId, intoId) {
    fromId = Number(fromId); intoId = Number(intoId);
    if (!fromId || !intoId || fromId === intoId) throw new Error("יש לבחור שני ספקים שונים");
    const from = await dbGet("suppliers", fromId);
    const into = await dbGet("suppliers", intoId);
    if (!from || !into) throw new Error("ספק לא נמצא");

    // חשבוניות (כולל אלה שבפח)
    for (const inv of await dbGetByIndex("invoices", "supplier_id", fromId)) await dbPut("invoices", { ...inv, supplier_id: intoId });

    // מוצרים עם כמה ספקים: אותו ספק פעמיים הופך לאחד
    for (const p of await dbGetAll("pantryItems")) {
        if (!Array.isArray(p.suppliers) || !p.suppliers.some((s) => Number(s.supplier_id) === fromId)) continue;
        if (p.suppliers.some((s) => Number(s.supplier_id) === intoId)) {
            const r = removeSupplier(p, fromId);
            p.price = r.price;
            if (r.suppliers) p.suppliers = r.suppliers; else delete p.suppliers;
        } else {
            p.suppliers = p.suppliers.map((s) => (Number(s.supplier_id) === fromId ? { ...s, supplier_id: intoId } : s));
        }
        await dbPut("pantryItems", p);
    }

    // הגדרות שמצביעות על ספק
    const aliases = (await getSetting("supplier_aliases", {})) || {};
    let changed = false;
    for (const k of Object.keys(aliases)) if (Number(aliases[k]) === fromId) { aliases[k] = intoId; changed = true; }
    // השם של ספק המקור נזכר כאיות של היעד, כדי שסריקה הבאה תזהה אותו
    const norm = (s) => String(s || "").replace(new RegExp(String.fromCharCode(0x5d1, 0x5e2) + "[\"" + String.fromCharCode(0x5f4) + "']*" + String.fromCharCode(0x5de), "g"), "").replace(new RegExp("[^" + String.fromCharCode(92) + "p{L}" + String.fromCharCode(92) + "p{N}]", "gu"), "").toLowerCase(); // same as supNorm in scanModal
    if (norm(from.name)) { aliases[norm(from.name)] = intoId; changed = true; }
    if (changed) await setSetting("supplier_aliases", aliases);
    const fixes = (await getSetting("deposit_fixes", {})) || {};
    if (Object.keys(fixes).some((k) => Number(k.split("|")[0]) === fromId)) await setSetting("deposit_fixes", mergeDepositFixes(fixes, fromId, intoId));
    const plans = await getSetting("prep_plans", []);
    if (Array.isArray(plans) && plans.some((p) => p && Array.isArray(p.custom) && p.custom.some((c) => c && Number(c.supplier_id) === fromId))) await setSetting("prep_plans", remapPlans(plans, fromId, intoId));

    await dbPut("suppliers", mergeSupplierRows(into, from));
    await dbDelete("suppliers", fromId);
    return into.name;
}

// טהור: ספקים כפולים. זוג נחשב כפול כשהשם המנורמל זהה או מוכל בשני (4 אותיות ומעלה), או כשהמילה הראשונה זהה
// ויש לשניים חשבונית באותו תאריך וסכום שונה בפחות מאחוז. keep = מי שיש לו יותר חשבוניות.
export function supplierDuplicatePairs(suppliers, invoices) {
    const B = String.fromCharCode(92);
    const strip = new RegExp("[^" + B + "p{L}" + B + "p{N}]", "gu");
    const norm = (s) => String(s || "").replace(strip, "").toLowerCase();
    const first = (s) => (String(s || "").trim().split(/\s+/)[0] || "").replace(strip, "").toLowerCase();
    const live = (invoices || []).filter((i) => !i.deleted_at);
    const count = new Map();
    for (const i of live) count.set(i.supplier_id, (count.get(i.supplier_id) || 0) + 1);
    const out = [];
    for (let x = 0; x < suppliers.length; x++) {
        for (let y = x + 1; y < suppliers.length; y++) {
            const a = suppliers[x], b = suppliers[y];
            const na = norm(a.name), nb = norm(b.name);
            let reason = "";
            if (na && nb && (na === nb || (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))))) reason = "same-name";
            else if (first(a.name).length >= 3 && first(a.name) === first(b.name)) {
                const ia = live.filter((i) => i.supplier_id === a.id), ib = live.filter((i) => i.supplier_id === b.id);
                if (ia.some((p) => ib.some((q) => p.invoice_date && p.invoice_date === q.invoice_date && Math.abs(p.total_amount - q.total_amount) <= 0.01 * Math.max(p.total_amount, q.total_amount, 1)))) reason = "same-invoice";
            }
            if (!reason) continue;
            const [keep, drop] = (count.get(a.id) || 0) >= (count.get(b.id) || 0) ? [a, b] : [b, a];
            out.push({ keep, drop, reason });
        }
    }
    return out;
}
