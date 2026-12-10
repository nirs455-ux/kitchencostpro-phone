// מעקב פיקדונות לפי ספק: כל שורת פיקדון בחשבונית מגדילה את הכמות אצלנו, החזרה או הודעת זיכוי מקטינה.
// החשבונית עצמה נשארת כפי שהודפסה; כאן רק מחשבים יתרה.

const NOISE = /(?:^|\s)(?:החזרת|החזרה|החזר|זיכוי|פיקדון|פיקדונות|פקדון|חיוב|בגין|עבור|על)(?=\s|$)/g;
const SINGULAR = { חביות: "חבית", ארגזים: "ארגז", בקבוקים: "בקבוק", פלסטטונים: "פלסטטון", משטחים: "משטח", מכלים: "מכל", סלים: "סל", קגים: "קג" };
const KIND_LABEL = { keg: "חבית", crate: "ארגז", bottle: "בקבוקים" };

// שם הפריט לצורך איחוד שורות: בלי מילות פיקדון/החזרה וברבים->יחיד. בלי שם: לפי סוג הפיקדון.
// כמה מסך החשבונית הוא פיקדון (חבית, ארגז, בקבוקים). החזרת פיקדון מופחתת. items: { deposit, deposit_return, quantity, unit_price }
export function depositTotal(items) {
    let t = 0;
    for (const it of items || []) {
        if (!it || !it.deposit || it.promo) continue;
        const v = Math.abs((parseFloat(it.quantity) || 0) * (parseFloat(it.unit_price) || 0));
        t += it.deposit_return ? -v : v;
    }
    return Math.round(t * 100) / 100;
}

export function depositLabel(name, kind) {
    let s = String(name ?? "").replace(/[‎‏"'״׳.,:;()]/g, " ").replace(/\s+/g, " ").trim();
    for (let i = 0; i < 2; i++) s = s.replace(NOISE, " ").replace(/\s+/g, " ").trim();
    s = s.split(" ").map((w) => SINGULAR[w] || w).join(" ").trim();
    return s || KIND_LABEL[kind] || "פיקדון";
}

const isReturnLine = (inv, it) => inv.document_type === "credit" || !!it.deposit_return;

// יתרות לפי ספק ופריט. fixes: { "supplierId|label": { count, value } } תיקון ידני (הפרש) שמתווסף ליתרה.
// מחזיר מערך { supplier_id, label, kind, count, value, unit_value, returnable } רק לפריטים שנשארה בהם כמות או סכום.
export function depositBalances(invoices, fixes = {}) {
    const by = new Map();
    for (const inv of invoices || []) {
        for (const it of inv.items || []) {
            if (!it.deposit) continue;
            const label = depositLabel(it.product_name, it.deposit);
            const k = `${inv.supplier_id}|${label}`;
            const b = by.get(k) || { supplier_id: inv.supplier_id, label, kind: it.deposit, count: 0, value: 0, returnable: it.deposit !== "bottle" };
            const sign = isReturnLine(inv, it) ? -1 : 1;
            b.count += sign * (Number(it.quantity) || 0);
            b.value += sign * Math.abs(Number(it.line_total) || (Number(it.quantity) || 0) * Math.abs(Number(it.unit_price) || 0));
            if (!isReturnLine(inv, it)) b.kind = it.deposit;
            by.set(k, b);
        }
    }
    for (const [k, f] of Object.entries(fixes || {})) {
        const b = by.get(k);
        if (b && f) { b.count += Number(f.count) || 0; b.value += Number(f.value) || 0; }
    }
    const out = [];
    for (const b of by.values()) {
        b.count = Math.round(b.count * 1000) / 1000;
        b.value = Math.round(b.value * 100) / 100;
        if (!(b.count > 0)) continue;
        b.unit_value = Math.round((b.value / b.count) * 100) / 100;
        b.returnable = b.kind !== "bottle";
        out.push(b);
    }
    return out;
}

// שורה שלילית בשם של פיקדון (ארגז, חבית, פלסטטון...) = החזרת פיקדון, ולא החזרת מוצר
export const DEPOSIT_NAME = /פיקדון|פקדון|ארגז|חבית|חביות|פלסטטון|משטח|מכל|בקבוק|קג\b/;
