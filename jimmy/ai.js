// ג'ימי עם בינה: מצלם 8 חשבוניות ו-12 מתכונים מומצאים (ציור על canvas), נותן לאפליקציה לקרוא אותם
// דרך הפונקציות האמיתיות שלה, ומשווה למה שטבח היה מצפה. רץ על מסד ריק.
import { dbGet, dbPut, dbGetAll } from "../js/db.js";
import { setSetting } from "../js/repo/settingsRepo.js";
import { addSupplier } from "../js/repo/suppliersRepo.js";
import { scanInvoiceImage, scanRecipeImage, applyScannedInvoice } from "../js/repo/scanRepo.js";
import { aiLinkSuggestions } from "../js/repo/linkRepo.js";
import { saveRecipe } from "../js/repo/recipesRepo.js";
import { saveDish } from "../js/repo/dishesRepo.js";
import { CATEGORY_GROUPS } from "../js/constants.js";
import { smartMatch } from "../js/nameMatch.js";
import { WRITTEN, WRITTEN_PANTRY } from "./ops.js";

const KEY = "__agent__";
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// שורה: [שם כפי שמודפס, יחידה, כמות, מחיר ליחידה, אחוז הנחה, שם המוצר במזווה אם כבר קיים או שם מקוצר]
const L = (printed, unit, qty, price, key = printed, disc = 0) => ({ printed, unit, qty, price, key, disc });
export const INVOICES = [
    { supplier: "ירקות השדה", date: -5, look: "נקייה", lines: [L("עגבניות", "ק\"ג", 10, 6.5), L("בצל", "ק\"ג", 10, 4.5), L("שום", "ק\"ג", 2, 28), L("פטרוזיליה", "ק\"ג", 1, 22), L("לימון", "ק\"ג", 5, 7), L("תפוח אדמה", "ק\"ג", 20, 4), L("גזר", "ק\"ג", 5, 5), L("תות שדה", "ק\"ג", 2, 32), L("חציל", "ק\"ג", 6, 8)] },
    { supplier: "קצביית הגליל", date: -5, look: "נקייה", lines: [L("פילה בקר", "ק\"ג", 4, 165), L("כתף טלה", "ק\"ג", 5, 98), L("חזה עוף", "ק\"ג", 6, 36)] },
    { supplier: "מחלבת העמק", date: -5, look: "מצולמת בנטייה", tilt: 4, lines: [L("חמאה", "ק\"ג", 3, 52), L("שמנת מתוקה 38%", "ליטר", 5, 26, "שמנת מתוקה"), L("פרמזן", "ק\"ג", 1, 110), L("מסקרפונה", "ק\"ג", 2, 58), L("חלב 3%", "ליטר", 10, 6.5, "חלב"), L("ביצים L", "יחידה", 120, 1.1)] },
    { supplier: "סיטונאות המזרח", date: -5, look: "מטושטשת", blur: 1.1, lines: [L("ספגטי", "ק\"ג", 10, 9), L("פפרדלה", "ק\"ג", 5, 16), L("קמח לבן", "ק\"ג", 25, 4), L("סוכר לבן", "ק\"ג", 10, 4.5, "סוכר"), L("שוקולד מריר 60%", "ק\"ג", 3, 62, "שוקולד מריר"), L("שמן זית כתית", "ליטר", 5, 34, "שמן זית"), L("טחינה גולמית", "ק\"ג", 3, 26), L("מלח שולחן", "ק\"ג", 5, 2, "מלח"), L("פלפל שחור גרוס", "ק\"ג", 0.5, 72, "פלפל שחור")] },
    { supplier: "דגי הנמל", date: -5, look: "עם דמי משלוח", fee: 40, lines: [L("פילה דניס", "ק\"ג", 4, 96)] },
    { supplier: "ירקות השדה", date: 0, look: "שמות אחרים ומחיר חדש", lines: [L("עגבניה אשכול", "ק\"ג", 8, 7.2, "עגבניות"), L("בצל יבש", "ק\"ג", 10, 4.9, "בצל"), L("שום מקולף", "ק\"ג", 1, 32, "שום"), L("לימון טרי", "ק\"ג", 4, 7.5, "לימון")] },
    { supplier: "מחלבת העמק", date: 0, look: "עם הנחה", lines: [L("חמאה 82%", "ק\"ג", 2, 60, "חמאה", 10), L("שמנת להקצפה 38%", "ליטר", 4, 30, "שמנת מתוקה", 10), L("פרמזן רג'יאנו", "ק\"ג", 1, 115, "פרמזן")] },
    { supplier: "קצביית הגליל", date: 0, look: "מצולמת על הצד", tilt: 90, lines: [L("חזה עוף טרי", "ק\"ג", 5, 38, "חזה עוף"), L("פילה בקר מיושן", "ק\"ג", 3, 170, "פילה בקר")] },
];

// מתכון: [כתוב בדף, כמות, יחידה, המוצר שטבח היה בוחר]
export const RECIPES = [
    { dish: "קרפצ'יו חציל", sell: 48, rows: [["חציל קלוי", 800, "גרם", "חציל"], ["טחינה גולמית", 100, "גרם", "טחינה גולמית"], ["שום כתוש", 10, "גרם", "שום"], ["שמן זית", 60, "מ\"ל", "שמן זית"], ["מלח", 8, "גרם", "מלח"]] },
    { dish: "מרק עגבניות צלויות", sell: 42, rows: [["עגבניות בשלות", 1200, "גרם", "עגבניות"], ["בצל קצוץ", 200, "גרם", "בצל"], ["גזר מגורד", 150, "גרם", "גזר"], ["שמן זית", 50, "מ\"ל", "שמן זית"], ["מלח", 12, "גרם", "מלח"]] },
    { dish: "ספגטי עגבניות טריות", sell: 58, rows: [["ספגטי יבש", 440, "גרם", "ספגטי"], ["עגבניות חתוכות לקוביות", 600, "גרם", "עגבניות"], ["שן שום פרוסה", 15, "גרם", "שום"], ["שמן זית", 60, "מ\"ל", "שמן זית"], ["פרמזן מגורד", 40, "גרם", "פרמזן"]] },
    { dish: "פפרדלה בשמנת ופרמזן", sell: 68, rows: [["פפרדלה", 440, "גרם", "פפרדלה"], ["שמנת מתוקה", 400, "מ\"ל", "שמנת מתוקה"], ["פרמזן מגורר", 100, "גרם", "פרמזן"], ["חמאה קרה", 60, "גרם", "חמאה"], ["פלפל שחור גרוס טרי", 6, "גרם", "פלפל שחור"]] },
    { dish: "פילה בקר ברוטב חמאה", sell: 168, rows: [["פילה בקר נקי", 800, "גרם", "פילה בקר"], ["חמאה", 80, "גרם", "חמאה"], ["שום", 20, "גרם", "שום"], ["תפוח אדמה קלוף וחתוך", 800, "גרם", "תפוח אדמה"], ["מלח גס", 15, "גרם", "מלח"]] },
    { dish: "טלה בבישול ארוך", sell: 142, rows: [["כתף טלה מפורקת", 1000, "גרם", "כתף טלה"], ["בצל", 300, "גרם", "בצל"], ["גזר", 300, "גרם", "גזר"], ["עגבניות", 400, "גרם", "עגבניות"], ["שמן זית", 50, "מ\"ל", "שמן זית"]] },
    { dish: "דניס בחמאת לימון", sell: 128, rows: [["פילה דג דניס", 720, "גרם", "פילה דניס"], ["חמאה", 100, "גרם", "חמאה"], ["לימון", 120, "גרם", "לימון"], ["פטרוזיליה טרייה", 30, "גרם", "פטרוזיליה"], ["תפוח אדמה", 600, "גרם", "תפוח אדמה"]] },
    { dish: "מוס שוקולד", sell: 46, rows: [["שוקולד מריר", 250, "גרם", "שוקולד מריר"], ["ביצים", 4, "יחידות", "ביצים L"], ["סוכר", 60, "גרם", "סוכר"], ["שמנת להקצפה", 300, "מ\"ל", "שמנת מתוקה"]] },
    { dish: "קרם ברולה", sell: 44, rows: [["שמנת מתוקה", 500, "מ\"ל", "שמנת מתוקה"], ["חלב מלא", 100, "מ\"ל", "חלב"], ["ביצים", 5, "יחידות", "ביצים L"], ["סוכר לבן", 100, "גרם", "סוכר"]] },
    { part: "גנאש שוקולד", rows: [["שוקולד מריר קצוץ", 200, "גרם", "שוקולד מריר"], ["שמנת מתוקה", 200, "מ\"ל", "שמנת מתוקה"], ["חמאה רכה", 30, "גרם", "חמאה"]] },
    { part: "קרם מסקרפונה", rows: [["גבינת מסקרפונה", 250, "גרם", "מסקרפונה"], ["שמנת להקצפה", 150, "מ\"ל", "שמנת מתוקה"], ["סוכר", 50, "גרם", "סוכר"]] },
    { part: "רוטב תות", rows: [["תותים", 400, "גרם", "תות שדה"], ["סוכר", 80, "גרם", "סוכר"], ["מיץ לימון", 20, "מ\"ל", "לימון"]] },
];
const COMPOSITE = { dish: "קינוח שוקולד, מסקרפונה ותות", sell: 56 };

const images = {};
const state = { pantry: {}, price: {}, suppliers: {}, parts: [] };

function draw(lines, { tilt = 0, blur = 0, name }) {
    const sheet = document.createElement("canvas");
    sheet.width = 1100; sheet.height = 140 + lines.length * 56;
    const c = sheet.getContext("2d");
    c.fillStyle = "#fff"; c.fillRect(0, 0, sheet.width, sheet.height);
    c.fillStyle = "#111"; c.direction = "rtl";
    lines.forEach((line, i) => {
        const y = 90 + i * 56;
        if (Array.isArray(line)) {
            const xs = [1060, 560, 430, 310, 190];
            line.forEach((cell, k) => { c.font = "26px sans-serif"; c.textAlign = "right"; c.fillText(String(cell), xs[k], y); });
        } else { c.font = i === 0 ? "bold 38px sans-serif" : "28px sans-serif"; c.textAlign = "right"; c.fillText(line, 1060, y); }
    });
    const rad = (tilt * Math.PI) / 180;
    const w = Math.abs(sheet.width * Math.cos(rad)) + Math.abs(sheet.height * Math.sin(rad));
    const h = Math.abs(sheet.width * Math.sin(rad)) + Math.abs(sheet.height * Math.cos(rad));
    const out = document.createElement("canvas");
    out.width = Math.round(w); out.height = Math.round(h);
    const o = out.getContext("2d");
    o.fillStyle = "#8a8378"; o.fillRect(0, 0, out.width, out.height);
    o.filter = blur ? `blur(${blur}px)` : "none";
    o.translate(out.width / 2, out.height / 2); o.rotate(rad);
    o.drawImage(sheet, -sheet.width / 2, -sheet.height / 2);
    images[name] = out.toDataURL("image/jpeg", 0.85);
    return new Promise((res) => out.toBlob((b) => res(new File([b], `${name}.jpg`, { type: "image/jpeg" })), "image/jpeg", 0.85));
}

const money = (n) => (Math.round(n * 100) / 100).toFixed(2);
const net = (l) => Math.round(l.price * (100 - l.disc)) / 100;

export async function aiSetup() {
    if ((await dbGetAll("pantryItems")).length) throw new Error("המסד לא ריק");
    await setSetting("addons", ["stock", "orders", "prep", "scan"]);
}
export const aiImages = () => images;

// חשבונית אחת: קריאה, השוואה, ואז שמירה כמו שטבח היה מאשר אחרי תיקון
export async function aiInvoice(i) {
    const inv = typeof i === "object" ? i : INVOICES[i], n = typeof i === "object" ? i.n : i + 1, problems = [];
    const sub = inv.lines.reduce((n, l) => n + l.qty * net(l), 0) + (inv.fee || 0);
    const total = Math.round(sub * 118) / 100;
    const discounted = inv.lines.some((l) => l.disc);
    const file = await draw([
        inv.supplier, `חשבונית מס ${5099 + n}    תאריך ${day(inv.date).split("-").reverse().join("/")}`, "לכבוד: מסעדת הבדיקה",
        ["תיאור", "יחידה", "כמות", "מחיר", discounted ? "הנחה" : "סה\"כ"],
        ...inv.lines.map((l) => [l.printed, l.unit, l.qty, money(l.price), discounted ? `${l.disc}%` : money(l.qty * l.price)]),
        ...(inv.fee ? [["דמי משלוח", "", 1, money(inv.fee), money(inv.fee)]] : []),
        `סה"כ לפני מע"מ ${money(sub)}`, `מע"מ 18% ${money(total - sub)}`, `סה"כ לתשלום ${money(total)}`,
    ], { tilt: inv.tilt, blur: inv.blur, name: `${typeof i === "object" ? "live-" : ""}invoice-${n}` });

    const res = await scanInvoiceImage(KEY, file);
    const read = res.items.filter((x) => !x.fee && !x.promo && !x.deposit);
    if (!(res.supplier_name || res.supplier_match || "").includes(inv.supplier)) problems.push(`שם ספק נקרא: ${res.supplier_name || "חסר"}`);
    if (Math.abs((res.invoice_total || 0) - total) > 1) problems.push(`סה"כ נקרא ${res.invoice_total}, צפוי ${money(total)}`);
    if (res.invoice_date !== day(inv.date)) problems.push(`תאריך נקרא ${res.invoice_date}`);
    if (read.length !== inv.lines.length) problems.push(`נקראו ${read.length} שורות מוצר מתוך ${inv.lines.length}`);

    let linesOk = 0;
    const used = new Set(), items = [];
    for (const l of inv.lines) {
        const at = read.findIndex((x, k) => !used.has(k) && Math.abs(Number(x.quantity) - l.qty) < 0.01 && Math.abs(Number(x.unit_price) - net(l)) < 0.06);
        const got = at >= 0 ? read[at] : null;
        if (got) used.add(at);
        const known = state.pantry[l.key];
        let ok = false;
        if (!got) problems.push(`${l.printed}: לא נקראה נכון כמות או מחיר`);
        else if (known) {
            ok = got.matched_pantry_item_id === known;
            if (!ok && got.ask?.id === known) { ok = true; problems.push(`${l.printed}: שאלה אם זה ${l.key}`); }
            else if (!ok) problems.push(`${l.printed}: ${got.matched_pantry_item_id ? `שויך בטעות ל${(await dbGet("pantryItems", got.matched_pantry_item_id)).name}` : `לא זוהה כ${l.key}`}`);
        } else {
            ok = !got.matched_pantry_item_id;
            if (!ok) problems.push(`${l.printed}: מוצר חדש, שויך בטעות ל${got.auto_matched || "מוצר קיים"}`);
        }
        if (ok) linesOk++;
        const unit_type = l.unit === "ליטר" ? "liter" : l.unit === "יחידה" ? "unit" : "weight";
        const category = got?.guess_category in CATEGORY_GROUPS ? got.guess_category : "כללי";
        items.push({ name: known ? l.printed : l.key, orig_name: l.printed, quantity: l.qty, unit_price: net(l), ...(known ? { pantry_item_id: known } : { category, unit_type, ...(unit_type === "unit" ? { unit_amount: 61 } : {}) }) });
        state.price[l.key] = net(l);
    }
    const supplierId = state.suppliers[inv.supplier] ||= await addSupplier(inv.supplier);
    const saved = await applyScannedInvoice({ supplierId, invoiceDate: day(inv.date), items });
    inv.lines.forEach((l, k) => { state.pantry[l.key] ||= saved.pantry_item_ids[k]; });
    const eggs = state.pantry["ביצים L"];
    if (eggs) await dbPut("pantryItems", { ...(await dbGet("pantryItems", eggs)), unit_amount: 61, egg_size: "L" });
    return { n, supplier: inv.supplier, look: inv.look, lines: inv.lines.length, ok: linesOk, problems };
}

// מתכון אחד: צילום, קריאה, שיוך לפי מילים, ומה שנשאר לפי הבינה
export async function aiRecipe(i) {
    const rec = typeof i === "object" ? i : RECIPES[i], name = rec.dish || rec.part, problems = [];
    const file = await draw([name, "4 מנות", ...rec.rows.map(([w, q, u]) => `${w} - ${q} ${u}`)], { name: typeof i === "object" ? "live-recipe" : `recipe-${i + 1}` });
    const draft = await scanRecipeImage(KEY, file);
    const rows = await dbGetAll("pantryItems");
    const nameOf = (id) => rows.find((r) => r.id === id)?.name;
    const open = draft.ingredients.filter((g) => !g.pantry_item_id);
    const ai = open.length ? await aiLinkSuggestions(KEY, open.map((g) => g.original_name), rows) : {};
    const { normName } = await import("../js/scanMatch.js");
    const links = [], items = [], used = new Set();
    let want_cost = 0;
    for (const [written, qty, unit, want] of rec.rows) {
        const grams = unit === "יחידות" ? qty * 61 : qty;
        const at = draft.ingredients.findIndex((g, k) => !used.has(k) && (g.original_name === written || smartMatch(written, [{ name: g.original_name }])));
        const g = at >= 0 ? draft.ingredients[at] : null;
        if (!g) { want_cost += unit === "יחידות" ? qty * state.price[want] : (qty / 1000) * state.price[want]; problems.push(`${written}: לא נקראה`); links.push({ written, want, got: "לא נקראה", by: "-", ok: false }); continue; }
        used.add(at);
        const local = g.pantry_item_id, suggested = ai[normName(g.original_name)];
        const id = local || suggested || null;
        const got = id ? nameOf(id) : "לא שויך";
        const ok = id === state.pantry[want];
        links.push({ written, want, got, by: local ? (g.fuzzy ? "מילים, משוער" : "מילים") : suggested ? "בינה" : "-", ok });
        const q = g.quantity_g ?? grams;
        const juice = written.startsWith("מיץ"); // האפליקציה מחשבת מיץ לפי כמות הפרי, ולכן הגרמים שונים מהמ"ל
        if (!juice && Math.abs(q - grams) > 1) problems.push(`${written}: כמות ${q}, צפוי ${grams}`);
        want_cost += unit === "יחידות" ? qty * state.price[want] : ((juice ? q : qty) / 1000) * state.price[want];
        if (id) items.push({ pantry_item_id: id, quantity_g: q, ...(g.egg_unit ? { egg_unit: g.egg_unit, egg_part: g.egg_part } : {}) });
    }
    const weight = rec.rows.reduce((n, [, q, u]) => n + (u === "יחידות" ? q * 61 : q), 0);
    let cost = null, want = want_cost;
    if (items.length) {
        const id = await saveRecipe(null, { name, category: "עיקריות", final_weight: String(weight), items });
        cost = (await dbGet("recipes", id)).total_cost;
        if (rec.part) state.parts.push({ id, grams: weight / 4, cost: want_cost / 4 });
        else {
            const dish = await saveDish(null, { name, selling_price: rec.sell, vat_pct: 18, items: [{ source_type: "recipe", source_id: id, quantity_g: weight / 4 }] });
            cost = (await dbGet("dishes", dish)).total_cost;
            want = want_cost / 4;
        }
    }
    return { name, part: !!rec.part, sell: rec.sell, links, problems, cost, want };
}

export async function aiComposite() {
    if (state.parts.length < 3) return { name: COMPOSITE.dish, sell: COMPOSITE.sell, cost: null, want: null };
    const id = await saveDish(null, { name: COMPOSITE.dish, selling_price: COMPOSITE.sell, vat_pct: 18, items: state.parts.map((p) => ({ source_type: "recipe", source_id: p.id, quantity_g: p.grams })) });
    return { name: COMPOSITE.dish, sell: COMPOSITE.sell, cost: (await dbGet("dishes", id)).total_cost, want: state.parts.reduce((n, p) => n + p.cost, 0) };
}

// 16 השמות מהקבצים של הבעלים: מילים קודם, ומה שלא שויך הולך לבינה
export async function aiWritten() {
    const list = WRITTEN_PANTRY.map((name, id) => ({ id: id + 1, name }));
    const local = WRITTEN.map(([w]) => smartMatch(w, list)?.item.name || null);
    const ask = WRITTEN.filter((_, i) => !local[i]).map(([w]) => w);
    const ai = await aiLinkSuggestions(KEY, ask, list);
    const { normName } = await import("../js/scanMatch.js");
    return WRITTEN.map(([written, want], i) => {
        const got = local[i] || list.find((r) => r.id === ai[normName(written)])?.name || "לא שויך";
        return { written, want, got, by: local[i] ? "מילים" : ai[normName(written)] ? "בינה" : "-", ok: got === want };
    });
}

// ---- צילום לתוך מסעדה שכבר עובדת: מלאי, מחירים, עלויות ודוח חודשי צריכים להתעדכן ----
const LIVE = [
    { n: 1, supplier: "ירקן לדוגמה", date: 0, look: "מסעדה עובדת", lines: [L("עגבניה", "ק\"ג", 10, 9.4), L("בצל יבש", "ק\"ג", 5, 4.9), L("אספרגוס", "ק\"ג", 1, 30)] },
    { n: 2, supplier: "קצביה לדוגמה", date: 0, look: "בנטייה", tilt: 3, lines: [L("חזה עוף טרי", "ק\"ג", 8, 37)] },
    { n: 3, supplier: "מכולת לדוגמה", date: 0, look: "מטושטשת קלות", blur: 0.8, lines: [L("פסטה פנה", "ק\"ג", 10, 14.5), L("שמן זית", "ליטר", 5, 31)] },
];
const LIVE_RECIPE = { dish: "חזה עוף בעגבניות", sell: 64, rows: [["חזה עוף", 500, "גרם", "חזה עוף טרי"], ["שמן זית", 40, "מ\"ל", "שמן זית"], ["עגבניות", 300, "גרם", "עגבניה"]] };

export async function aiLive() {
    const { buildInventoryView, saveInventoryCounts } = await import("../js/repo/inventoryRepo.js");
    const { loadStockReport } = await import("../js/repo/salesRepo.js");
    const { recalcAllCosts, ensureCostsFresh } = await import("../js/repo/recalc.js");
    const results = [];
    const check = (name, got, want, tolerance = 0.011) => {
        const ok = typeof want === "number" ? Math.abs(Number(got) - want) <= tolerance : String(got) === String(want);
        const show = (v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v);
        results.push({ name, got: show(got), want: show(want), ok });
    };
    const month = day(0).slice(0, 7);
    const pantry = await dbGetAll("pantryItems");
    state.pantry = Object.fromEntries(pantry.map((p) => [p.name, p.id]));
    state.price = Object.fromEntries(pantry.map((p) => [p.name, p.price]));
    state.suppliers = Object.fromEntries((await dbGetAll("suppliers")).map((s) => [s.name, s.id]));
    const stockOf = async (name) => (await buildInventoryView()).find((v) => v.id === state.pantry[name])?.theoretical_quantity;

    // מנה פשוטה שעלותה ידועה בדיוק, בלי ניצולת
    const probe = await saveDish(null, { name: "מנת אימות", selling_price: 60, vat_pct: 18, items: [["חזה עוף טרי", 200], ["פסטה פנה", 100]].map(([n, g]) => ({ source_type: "pantry", source_id: state.pantry[n], quantity_g: g })) });
    const costOf = async (id) => (await dbGet("dishes", id)).total_cost;
    check("עלות מנת אימות לפני", await costOf(probe), 0.2 * state.price["חזה עוף טרי"] + 0.1 * state.price["פסטה פנה"]);
    const penne = (await dbGetAll("dishes")).find((d) => d.name === "פנה בולונז");
    const before = { count: pantry.length, purchases: (await loadStockReport(month)).totals.purchases, penne: penne.total_cost, stock: {} };
    const known = LIVE.flatMap((inv) => inv.lines).filter((l) => state.pantry[l.key]);
    for (const l of known) before.stock[l.key] = await stockOf(l.key);

    const invoices = [];
    for (const inv of LIVE) invoices.push(await aiInvoice(inv));
    await new Promise((r) => setTimeout(r, 1500)); // העדכון האוטומטי של העלויות
    await ensureCostsFresh();

    check("נוסף רק המוצר החדש, בלי כפילויות", (await dbGetAll("pantryItems")).length, before.count + 1);
    for (const l of known) {
        check(`מחיר חדש ${l.key}`, (await dbGet("pantryItems", state.pantry[l.key])).price, l.price);
        check(`מלאי עלה ${l.key}`, await stockOf(l.key), before.stock[l.key] + l.qty, 0.002);
    }
    const added = LIVE.flatMap((inv) => inv.lines).reduce((n, l) => n + l.qty * l.price, 0);
    check("הקניות בדוח החודשי עלו", (await loadStockReport(month)).totals.purchases, before.purchases + added, 0.1);
    check("מנת אימות התעדכנה לבד", await costOf(probe), 0.2 * 37 + 0.1 * 14.5);
    const auto = await costOf(penne.id);
    check("פנה בולונז התייקרה", auto >= before.penne + 0.12 * (14.5 - state.price["פסטה פנה"]) - 0.011 ? "כן" : `${before.penne} > ${auto}`, "כן");
    await recalcAllCosts();
    check("אין עלות ישנה אחרי חישוב מחדש", await costOf(penne.id), auto);
    state.price["עגבניה"] = 9.4; state.price["חזה עוף טרי"] = 37; state.price["שמן זית"] = 31;

    const recipe = await aiRecipe(LIVE_RECIPE);
    check("מתכון מצולם שויך למוצרים הקיימים", recipe.links.filter((l) => l.ok).length, LIVE_RECIPE.rows.length, 0);
    check("מתכון מצולם לפי המחירים החדשים", recipe.cost, recipe.want);

    const tomato = state.pantry["עגבניה"];
    const expected = await stockOf("עגבניה");
    await saveInventoryCounts(day(0), [{ pantry_item_id: tomato, counted_quantity: expected - 1 }]);
    const row = (await loadStockReport(month)).rows.find((r) => r.id === tomato);
    check("אחרי ספירה, חוסר בדוח", row?.gap, -1, 0.002);
    check("אחרי ספירה, שווי החוסר במחיר החדש", row?.value, -9.4);
    return { invoices, results };
}
