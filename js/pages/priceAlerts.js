// חלון התראות שינוי מחיר: מה השתנה, בכמה, ואילו מנות מושפעות.
import { openModal, closeModal, escapeHtml, info, cur } from "../ui.js";
import { loadSalesCtx } from "../repo/salesRepo.js";
import { explodeSale } from "../salesCalc.js";

const UNIT_PER = { weight: 'לק"ג', liter: "לליטר", unit: "ליחידה" };
const dmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${Number(m[3])}.${Number(m[2])}.${m[1].slice(2)}` : String(iso || ""); };

export async function renderPriceChangeRows(changes) {
    const rows = [];
    for (const c of changes) {
        const up = c.pct > 0;
        rows.push(`
            <div class="card" style="border-color:${up ? "#c0392b" : "#2e7d32"};">
                <div class="card-row"><span class="card-title">${escapeHtml(c.name)}</span>
                    <span style="font-weight:700;color:${up ? "#c0392b" : "#2e7d32"};">${up ? "▲" : "▼"} ${Math.abs(c.pct)}%</span></div>
                <div style="font-weight:700;"><span>${up ? "עלייה במחיר:" : "ירידה במחיר:"}</span> <bdi dir="ltr">${up ? "+" : "−"}${cur()}${Math.abs(c.cur - c.prev).toFixed(2)}</bdi> <span>${UNIT_PER[c.unit_type] || UNIT_PER.unit}</span></div>
                <div class="muted"><bdi dir="ltr">${cur()}${c.prev.toFixed(2)}</bdi> ← <bdi dir="ltr">${cur()}${c.cur.toFixed(2)}</bdi></div>
                <div class="muted">${c.supplier ? `<span>ספק:</span> <span>${escapeHtml(c.supplier)}</span> · ` : ""}<bdi dir="ltr">${dmy(c.date)}</bdi></div>
                ${c.prev_supplier && c.prev_supplier !== c.supplier ? `<div class="muted"><span>ספק קודם:</span> <span>${escapeHtml(c.prev_supplier)}</span></div>` : ""}
            </div>`);
    }
    return rows.join("");
}

// מנות שהעלות שלהן עלתה בגלל שינויי המחיר: כמה מכל חומר גלם יש במנה אחת (כולל דרך מתכון) כפול ההפרש במחיר. הערכה לתצוגה, לא משנה תמחור
export async function affectedDishes(changes) {
    if (!changes.length) return [];
    // שינוי כולל לכל מוצר בחלון: מהמחיר שלפני השינוי הראשון עד המחיר שאחרי האחרון
    const net = new Map();
    for (const c of [...changes].sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.invoice_id - b.invoice_id)) {
        const cur0 = net.get(c.pantry_item_id);
        net.set(c.pantry_item_id, { name: c.name, prev: cur0 ? cur0.prev : c.prev, cur: c.cur });
    }
    const ctx = await loadSalesCtx();
    const out = [];
    for (const [id, dish] of ctx.dishes) {
        const units = explodeSale({ source_type: "dish", source_id: id, quantity: 1 }, ctx).pantry;
        const parts = [];
        for (const [pid, n] of net) {
            const delta = (units[pid] || 0) * (n.cur - n.prev);
            if (Math.abs(delta) >= 0.005) parts.push({ name: n.name, delta });
        }
        const total = parts.reduce((t, p) => t + p.delta, 0);
        if (total >= 0.005) out.push({ name: dish.name, total, parts });
    }
    return out.sort((a, b) => b.total - a.total);
}

// עם onDismiss (מסך הבית): אפשר להוריד את ההתראה. בלי: רק סגירה
const actionsHtml = (id, onDismiss) => (onDismiss
    ? `<button type="button" class="btn btn-secondary" id="${id}">חזרה</button><button type="button" class="btn btn-primary" id="${id}-off">הסרת ההתראה</button>`
    : `<button type="button" class="btn btn-primary" id="${id}">הבנתי</button>`);
function wireActions(overlay, id, onDismiss) {
    overlay.querySelector(`#${id}`).onclick = () => closeModal();
    if (onDismiss) overlay.querySelector(`#${id}-off`).onclick = async () => { closeModal(); await onDismiss(); };
}

export function showAffectedDishesDialog(dishes, onDismiss) {
    const signed = (v) => `<bdi dir="ltr">${v > 0 ? "+" : "−"}${cur()}${Math.abs(v).toFixed(2)}</bdi>`;
    const overlay = openModal(`
        <h2>עליית מחיר מנה ${info("כמה עלתה העלות של מנה אחת בגלל שינויי המחיר ב-30 הימים האחרונים. מחיר המכירה לא משתנה.")}</h2>
        ${dishes.map((d) => `<div class="card" style="border-color:#c0392b;"><div class="card-row"><span class="card-title">${escapeHtml(d.name)}</span><span style="font-weight:700;color:#c0392b;">${signed(d.total)}</span></div>${d.parts.map((p) => `<div class="card-row muted"><span>${escapeHtml(p.name)}</span><span>${signed(p.delta)}</span></div>`).join("")}</div>`).join("")}
        <div class="modal-actions">${actionsHtml("ad-close", onDismiss)}</div>`);
    wireActions(overlay, "ad-close", onDismiss);
}

export async function showPriceChangesDialog(changes, title = "שינויי מחיר בחשבונית", onDismiss) {
    if (!changes.length) return;
    const html = await renderPriceChangeRows(changes);
    let done;
    const closed = new Promise((resolve) => { done = resolve; });
    const overlay = openModal(`
        <h2>${title} ${info("מחיר ליחידת חומרי גלם מול הקנייה הקודמת של אותו מוצר, שינוי של 10% ומעלה.")}</h2>
        ${html}
        <div class="modal-actions">${actionsHtml("pa-close", onDismiss)}</div>
    `, { onClose: () => done() }); // גם סגירה בלחיצה בחוץ ממשיכה הלאה
    wireActions(overlay, "pa-close", onDismiss);
    await closed;
}
