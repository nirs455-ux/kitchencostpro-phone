// הכנה ישר ממוצר במזווה (בלי מתכון): טהור (בלי DOM/DB).
import { vesselName, DIRECT } from "./containers.js";

// prep = { id, name, pantry_id, mode: "weight"|"unit", before, after, tray, prep_since }
// before = משקל גולמי בגרם, after = מה שיצא ממנו: גרם או יחידות. tray = כמה גרם או יחידות במגש
export const rawPer = (p) => (p && Number(p.before) > 0 && Number(p.after) > 0 ? Number(p.before) / Number(p.after) : 0);

// "10 מגשים" / "10" (מספר לבד = מגשים) / "3 ק"ג" / "500 גרם" / "600 יחידות" -> { amt, trays, needTray }
export function prepAmount(qtyText, prep) {
    const none = { amt: null, trays: 0, needTray: false };
    const m = /^(\d+(?:\.\d+)?|\.\d+)\s*(.*)$/.exec(String(qtyText || "").trim().replace(",", "."));
    if (!m || !prep) return none;
    const n = Number(m[1]), unit = m[2].trim(), byUnit = prep.mode === "unit";
    const ok = (amt, trays = 0) => ({ amt: Math.round(amt * 100) / 100, trays, needTray: false });
    if (!(n > 0)) return none;
    if (!byUnit && /^(ק["״']?ג|קילו|kg|ליטר|ל['׳]?$)/i.test(unit)) return ok(n * 1000);
    if (!byUnit && unit === "" && DIRECT[prep.vessel]) return ok(n * 1000);
    if (!byUnit && /^(גרם|גר['׳]?|g\b)/i.test(unit)) return ok(n);
    if (byUnit && /^(יח|units?)/i.test(unit)) return ok(n);
    if (unit === "" || /^(מגש|מגשים|כלי|כלים|tray)/i.test(unit)) {
        return Number(prep.tray) > 0 ? ok(n * Number(prep.tray), n) : { ...none, needTray: true };
    }
    return none;
}

export const amountText = (amt, byUnit) => (byUnit ? `${+Number(amt).toFixed(1)} יחידות` : `${+(amt / 1000).toFixed(2)} ק"ג`);

// "3 מגשים", או "3 × גסטרו 1/1 עומק 10" כשנבחר כלי
export const trayText = (n, vessel) => (vesselName(vessel) ? `${n} × ${vesselName(vessel)}` : n === 1 ? "מגש 1" : `${n} מגשים`);

// מה שהטבח רואה: "10 מגשים, 20 ק"ג". בלי מגשים נשאר מה שנכתב
export function chefQty(qtyText, prep) {
    const { amt, trays } = prepAmount(qtyText, prep);
    const s = String(qtyText || "").trim();
    if (DIRECT[prep.vessel] && prep.mode !== "unit" && /^\d+([.,]\d+)?$/.test(s)) return `${s} ${DIRECT[prep.vessel]}`;
    return trays ? `${trayText(trays, prep.vessel)}, ${amountText(amt, prep.mode === "unit")}` : s;
}
