// הזמנות לספקים: רשימת הזמנה קבועה לכל ספק, פרטי קשר (טלפון ומייל) והיסטוריית הזמנות.
// הכול נשמר בתוך שורת הספק (order_list, order_history, email), כך שהגיבוי והשחזור כוללים אותם בלי שינוי במבנה המסד.
import { dbGet, dbGetAll, dbPut } from "../db.js";
import { getSetting, setSetting } from "./settingsRepo.js";

const MAX_HISTORY = 60;
const txt = (v) => String(v == null ? "" : v).trim();
let seq = 0;
const pad = (n) => String(n).padStart(2, "0");
export const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const newKey = () => `l${Date.now().toString(36)}${(seq++).toString(36)}`;

// זהות שורה: חומר גלם (או שם) + גודל היחידה בחשבונית, כך שקילו וארגז של אותו מוצר הן שתי שורות נפרדות
export const lineIdentity = (l) => `${l.pantry_item_id ? `p${l.pantry_item_id}` : `n${txt(l.name).toLowerCase()}`}|${l.stock_factor || 1}`;

export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(txt(e));

// שורה ברשימה: שם, יחידת הזמנה (טקסט חופשי: ק"ג / ארגז / יחידה), כמות רגילה (טקסט, יכול להיות ריק), קישור לחומר גלם
export function normalizeLine(l) {
    return { key: l.key || newKey(), name: txt(l.name), unit: txt(l.unit), qty: txt(l.qty), pantry_item_id: l.pantry_item_id || null, stock_factor: l.stock_factor || null };
}

async function mustGet(supplierId) {
    const s = await dbGet("suppliers", supplierId);
    if (!s) throw new Error("ספק לא נמצא");
    return s;
}

// לשיוך ספק בהזמנות: הספק של החשבונית האחרונה לכל מוצר (וריאציה נספרת למוצר הראשי), והשמות שנקבעו להזמנה
export async function orderOptions() {
    const invoices = new Map((await dbGetAll("invoices")).filter((i) => !i.deleted_at && i.supplier_id != null).map((i) => [i.id, i]));
    const parent = new Map((await dbGetAll("pantryItems")).map((p) => [p.id, p.parent_id || p.id]));
    const lastSupplier = new Map(), lastDate = new Map();
    for (const li of await dbGetAll("invoiceItems")) {
        const inv = li.pantry_item_id ? invoices.get(li.invoice_id) : null;
        if (!inv) continue;
        const id = parent.get(li.pantry_item_id) ?? li.pantry_item_id, date = inv.invoice_date || "";
        if (date >= (lastDate.get(id) ?? "")) { lastDate.set(id, date); lastSupplier.set(id, inv.supplier_id); }
    }
    return { lastSupplier, orderNames: (await getSetting("order_names", {})) || {} };
}

export async function setOrderName(pantryId, name) {
    const names = (await getSetting("order_names", {})) || {};
    if (name) names[pantryId] = name; else delete names[pantryId];
    await setSetting("order_names", names);
    return names;
}

export async function getOrderBook(supplierId) {
    const s = await mustGet(supplierId);
    return {
        supplier: s,
        list: (s.order_list || []).map(normalizeLine),
        history: (s.order_history || []).slice().sort((a, b) => b.id - a.id),
        phone: s.phone || "",
        email: s.email || "",
        days: (s.order_days || []).slice(),
        cutoff: s.order_cutoff || "",
    };
}

export async function saveOrderList(supplierId, list) {
    const s = await mustGet(supplierId);
    const seen = new Set();
    const clean = [];
    for (const l of list.map(normalizeLine)) {
        if (!l.name) continue;
        const dupKey = lineIdentity(l);
        if (seen.has(dupKey)) continue;
        seen.add(dupKey);
        clean.push(l);
    }
    await dbPut("suppliers", { ...s, order_list: clean });
    return clean;
}

// פרטי הספק להזמנות: טלפון, מייל, ימי חלוקה (0 = ראשון ... 6 = שבת) ושעת סגירת הזמנות (HH:MM)
export async function setSupplierContact(supplierId, { phone, email, days, cutoff }) {
    const s = await mustGet(supplierId);
    const p = txt(phone);
    const e = txt(email);
    if (p && !/^[\d+\-\s()]{7,20}$/.test(p)) throw new Error("מספר טלפון לא תקין");
    if (e && !validEmail(e)) throw new Error("כתובת המייל לא תקינה");
    const c = txt(cutoff);
    if (c && !/^([01]\d|2[0-3]):[0-5]\d$/.test(c)) throw new Error("שעה לא תקינה");
    const d = [...new Set((days || []).map(Number).filter((n) => n >= 0 && n <= 6))].sort();
    await dbPut("suppliers", { ...s, phone: p, email: e, order_days: d, order_cutoff: c });
}

// שומר הזמנה שנשלחה. via: whatsapp / email / copy
export async function recordOrder(supplierId, { lines, note, via }) {
    const s = await mustGet(supplierId);
    const entry = { id: Date.now(), date: localDate(new Date()), via: via || "", note: txt(note), lines: lines.map((l) => ({ name: txt(l.name), qty: txt(l.qty), unit: txt(l.unit) })) };
    const history = [entry, ...(s.order_history || [])].slice(0, MAX_HISTORY);
    await dbPut("suppliers", { ...s, order_history: history });
    return entry;
}

export async function deleteOrder(supplierId, orderId) {
    const s = await mustGet(supplierId);
    await dbPut("suppliers", { ...s, order_history: (s.order_history || []).filter((o) => o.id !== orderId) });
}

// סקירה לכל הספקים: כמה פריטים ברשימה ומתי הוזמן לאחרונה
export async function ordersOverview() {
    const rows = await dbGetAll("suppliers");
    return rows.sort((a, b) => a.name.localeCompare(b.name, "he")).map((s) => {
        const h = (s.order_history || []).slice().sort((x, y) => y.id - x.id);
        return { supplier: s, days: s.order_days || [], cutoff: s.order_cutoff || "", items: (s.order_list || []).length, orders: h.length, last: h[0] ? h[0].date : "", via: h[0] ? h[0].via : "" };
    });
}

export const lineQtyText = (l) => [txt(l.qty), txt(l.unit)].filter(Boolean).join(" ");

const DAY_MS = 86400000;
const dayNum = (iso) => { const t = Date.parse(`${iso}T00:00:00Z`); return Number.isFinite(t) ? t / DAY_MS : null; };
// מקנייות של מוצר: הכמות בקנייה האחרונה, וממוצע שבועי (4 שבועות אחרונים) וחודשי (3 חודשים אחרונים). בתחילת הדרך מחלקים בזמן שעבר בפועל
export function buyStats(buys, todayIso = localDate(new Date())) {
    const dated = buys.filter((b) => dayNum(b.date) != null).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.inv - a.inv));
    if (!dated.length) return { qty: "", last: null, week: null, month: null };
    const top = dated[0];
    const last = dated.filter((b) => b.inv === top.inv).reduce((s, b) => s + b.q, 0);
    const today = dayNum(todayIso), first = Math.min(...dated.map((b) => dayNum(b.date)));
    const span = Math.max(1, today - first + 1);
    const within = (days) => dated.filter((b) => today - dayNum(b.date) < days).reduce((s, b) => s + b.q, 0);
    const week = within(28) / Math.max(1, Math.min(4, span / 7)), month = within(90) / Math.max(1, Math.min(3, span / 30));
    return { qty: String(fmt(last)), last: fmt(last), week: week > 0 ? fmt(Math.round(week * 10) / 10) : null, month: month > 0 ? fmt(Math.round(month * 10) / 10) : null };
}

const BASE_UNIT = { weight: 'ק"ג', liter: "ליטר", unit: "יח'" };
const fmt = (n) => +Number(n).toFixed(3);

// שורות הזמנה לפי החשבוניות של הספק: כל מוצר לפי היחידה שבה נקנה (ק"ג / ארגז וכו'), מהנקנה הכי הרבה.
// כמות רגילה = ממוצע הכמויות בקניות קודמות. יחידה: stock_factor ריק = יחידת חומר הגלם, אחרת אריזה שמכילה כמה יחידות.
export async function suggestOrderLines(supplierId) {
    const invoices = (await dbGetAll("invoices")).filter((i) => i.supplier_id === supplierId && !i.deleted_at && i.document_type !== "credit");
    const byId = new Map(invoices.map((i) => [i.id, i]));
    const pantry = new Map((await dbGetAll("pantryItems")).map((p) => [p.id, p]));
    const groups = new Map();
    for (const it of await dbGetAll("invoiceItems")) {
        const inv = byId.get(it.invoice_id);
        if (!inv || it.deposit || it.promo || it.fee) continue; // פיקדון, חיוב נלווה ומבצע הם לא מוצר להזמנה
        const name = txt(it.product_name);
        const p = it.pantry_item_id ? pantry.get(it.pantry_item_id) : null;
        const factor = it.stock_factor && Number(it.stock_factor) !== 1 ? Number(it.stock_factor) : null;
        const base = { name: p ? p.name : name, pantry_item_id: p ? p.id : null, stock_factor: factor };
        if (!base.name) continue;
        const key = lineIdentity(base);
        const g = groups.get(key) || { ...base, count: 0, sum: 0, buys: [] };
        g.count++;
        g.sum += Number(it.quantity) || 0;
        g.buys.push({ inv: inv.id, date: inv.invoice_date || "", q: Number(it.quantity) || 0 });
        const bu = p ? BASE_UNIT[p.unit_type] || "" : "";
        g.unit = factor ? (bu ? `ארגז/אריזה (${fmt(factor)} ${bu})` : "ארגז/אריזה") : bu;
        groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "he")).map((g) => ({
        name: g.name, unit: g.unit, pantry_item_id: g.pantry_item_id, stock_factor: g.stock_factor, count: g.count, ...buyStats(g.buys),
    }));
}

// הזמנות שצריך לבצע: ספקים שהיום (או מחר) הוא אחד מימי החלוקה שלהם ועוד לא נשלחה להם הזמנה היום.
// overdue = שעת הסגירה עברה. today/tomorrow: רשימות של { supplier, cutoff, overdue }.
export async function dueOrders(now = new Date()) {
    const suppliers = await dbGetAll("suppliers");
    const todayStr = localDate(now);
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const nowHM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const out = { today: [], tomorrow: [] };
    for (const s of suppliers) {
        const days = s.order_days || [];
        if (!days.length) continue;
        const cutoff = s.order_cutoff || "";
        if (days.includes(now.getDay()) && !(s.order_history || []).some((o) => o.date === todayStr)) out.today.push({ supplier: s, cutoff, overdue: !!cutoff && nowHM > cutoff });
        if (days.includes(tomorrow.getDay()) && !(s.order_history || []).some((o) => o.date === todayStr)) out.tomorrow.push({ supplier: s, cutoff, overdue: false });
    }
    const byName = (x, y) => x.supplier.name.localeCompare(y.supplier.name, "he");
    out.today.sort(byName); out.tomorrow.sort(byName);
    return out;
}
