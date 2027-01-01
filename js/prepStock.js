// הכנות שמורידות מהמלאי: כמה גרם הוכנו לפי מה שנכתב בשדה הכמות. טהור (בלי DOM/DB).
// "3 ק"ג" / "500 גרם" / "2 מגשים" / "2" (מספר לבד = מגשים, לפי משקל המגש של המתכון)
// במתכון שנמדד ביחידות (unitG = גרם ליחידה) מספר לבד ו"62 יחידות" הם יחידות
export function prepGrams(qtyText, trayG, unitG = 0) {
    const s = String(qtyText || "").trim().replace(",", ".");
    const m = /^(\d+(?:\.\d+)?|\.\d+)\s*(.*)$/.exec(s);
    if (!m) return { grams: null, needTray: false };
    const n = Number(m[1]), unit = m[2].trim();
    if (!(n > 0)) return { grams: null, needTray: false };
    if (/^(ק["״']?ג|קילו|kg|ליטר|ל['׳]?$)/i.test(unit)) return { grams: n * 1000, needTray: false };
    if (/^(גרם|גר['׳]?|g\b)/i.test(unit)) return { grams: n, needTray: false };
    if (unitG > 0 && (unit === "" || /^(יח|units?)/i.test(unit))) return { grams: Math.round(n * unitG * 100) / 100, needTray: false };
    if (unit === "" || /^(מגש|מגשים|tray)/i.test(unit)) {
        return Number(trayG) > 0 ? { grams: Math.round(n * Number(trayG) * 100) / 100, needTray: false } : { grams: null, needTray: true };
    }
    return { grams: null, needTray: false };
}
