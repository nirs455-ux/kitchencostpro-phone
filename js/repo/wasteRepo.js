// רישום פחת. כל רישום שומר תמונת מצב של השם והעלות בזמן הרישום (כך שינוי מחיר אחר כך לא משנה היסטוריה).
import { dbGetAll, dbGet, dbPut, dbDelete } from "../db.js";
import { lacksWeight, noWeightMessage } from "../formulas.js";
import { getPreps } from "./salesRepo.js";
import { rawPer, trayText } from "../misePrep.js";
import { pantryWasteCost, recipeWasteCost, REASON_LABEL, WASTE_UNITS } from "../waste.js";

const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export { todayIso };

// הכנה ישר ממוצר: נזרקה בכלים, בקילו או ביחידות. העלות לפי חומר הגלם שנכנס בה
async function addPrepWaste(data, qty) {
    const prep = (await getPreps()).find((p) => String(p.id) === String(data.source_id));
    const product = prep && await dbGet("pantryItems", prep.pantry_id);
    if (!product) throw new Error("המוצר לא נמצא");
    const units = prep.mode === "unit" ? ["unit"] : ["kg", "g"];
    if (Number(prep.tray) > 0) units.push("vessel");
    if (!units.includes(data.unit)) throw new Error("יחידת מידה לא מתאימה");
    const made = data.unit === "vessel" ? qty * prep.tray : data.unit === "kg" ? qty * 1000 : qty;
    const raw = made * rawPer(prep);
    const cost = pantryWasteCost(product, raw, "g");
    if (cost == null) throw new Error("לא ניתן לחשב עלות לרישום הזה");
    const byUnit = prep.mode === "unit";
    return dbPut("wasteLogs", {
        date: data.date || todayIso(), created_at: new Date().toISOString(),
        source_type: "prep", source_id: prep.id, pantry_id: prep.pantry_id, name: prep.name,
        qty: byUnit ? made : made / 1000, unit: byUnit ? "unit" : "kg", made, raw, shown: data.unit === "vessel" ? trayText(qty, prep.vessel) : null,
        cost, reason: data.reason, note: (data.note || "").trim(), by: (data.by || "").trim(),
    });
}

// data: { source_type: "pantry" | "recipe" | "prep", source_id, qty, unit, reason, note, by, date }
export async function addWaste(data) {
    let qty = parseFloat(data.qty), unit = data.unit, shown = null;
    if (!(qty > 0)) throw new Error("יש להזין כמות גדולה מ-0");
    if (!REASON_LABEL[data.reason]) throw new Error("יש לבחור סיבה");
    if (data.source_type === "prep") return addPrepWaste(data, qty);
    const id = parseInt(data.source_id, 10);
    if (Number.isNaN(id)) throw new Error("יש לבחור מוצר או מתכון");
    let name, cost, unitType;
    if (data.source_type === "recipe") {
        const r = await dbGet("recipes", id);
        if (!r) throw new Error("המתכון לא נמצא");
        if (lacksWeight(r)) throw new Error(noWeightMessage(r.name));
        if (unit === "vessel") {
            if (!(r.tray_g > 0)) throw new Error("יחידת מידה לא מתאימה");
            shown = trayText(qty, r.vessel);
            qty = qty * r.tray_g / 1000; unit = "kg";
        }
        name = r.name; cost = recipeWasteCost(r, qty, unit); unitType = "recipe";
    } else {
        const p = await dbGet("pantryItems", id);
        if (!p) throw new Error("המוצר לא נמצא");
        name = p.name; cost = pantryWasteCost(p, qty, unit); unitType = p.unit_type;
    }
    if (!(WASTE_UNITS[unitType] || []).some(([u]) => u === unit)) throw new Error("יחידת מידה לא מתאימה");
    if (cost == null) throw new Error("לא ניתן לחשב עלות לרישום הזה");
    const row = {
        date: data.date || todayIso(), created_at: new Date().toISOString(),
        source_type: data.source_type === "recipe" ? "recipe" : "pantry", source_id: id, name,
        qty, unit, shown, cost, reason: data.reason, note: (data.note || "").trim(), by: (data.by || "").trim(),
    };
    return dbPut("wasteLogs", row);
}

export async function listWaste(fromDate = "") {
    const all = await dbGetAll("wasteLogs");
    return all.filter((l) => !fromDate || l.date >= fromDate).sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || "").localeCompare(a.created_at || ""));
}

export async function deleteWaste(id) {
    const row = await dbGet("wasteLogs", id);
    await dbDelete("wasteLogs", id);
    return row;
}

export async function restoreWaste(row) {
    await dbPut("wasteLogs", row);
}

// סך הקניות מחשבוניות (בלי זיכויים ובלי פח) מתאריך מסוים - למכנה של אחוז הפחת
export async function purchasesSince(fromDate = "") {
    let total = 0;
    for (const inv of await dbGetAll("invoices")) {
        if (inv.deleted_at) continue;
        if (fromDate && (inv.invoice_date || "") < fromDate) continue;
        total += inv.document_type === "credit" ? -inv.total_amount : inv.total_amount;
    }
    return Math.max(0, Math.round(total * 100) / 100);
}
