// חלון התראות שינוי מחיר: מה השתנה, בכמה, ואילו מנות מושפעות.
import { openModal, closeModal, escapeHtml, info, cur } from "../ui.js";
import { dishesAffectedByPantryItem } from "../repo/suppliersRepo.js";

const UNIT_PER = { weight: 'לק"ג', liter: "לליטר", unit: "ליחידה" };
const dmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${Number(m[3])}.${Number(m[2])}.${m[1].slice(2)}` : String(iso || ""); };

export async function renderPriceChangeRows(changes) {
    const rows = [];
    for (const c of changes) {
        const up = c.pct > 0;
        const dishes = await dishesAffectedByPantryItem(c.pantry_item_id);
        rows.push(`
            <div class="card" style="border-color:${up ? "#c0392b" : "#2e7d32"};">
                <div class="card-row"><span class="card-title">${escapeHtml(c.name)}</span>
                    <span style="font-weight:700;color:${up ? "#c0392b" : "#2e7d32"};">${up ? "▲" : "▼"} ${Math.abs(c.pct)}%</span></div>
                <div style="font-weight:700;"><span>${up ? "עלייה במחיר:" : "ירידה במחיר:"}</span> <bdi dir="ltr">${up ? "+" : "−"}${cur()}${Math.abs(c.cur - c.prev).toFixed(2)}</bdi> <span>${UNIT_PER[c.unit_type] || UNIT_PER.unit}</span></div>
                <div class="muted"><bdi dir="ltr">${cur()}${c.prev.toFixed(2)}</bdi> ← <bdi dir="ltr">${cur()}${c.cur.toFixed(2)}</bdi></div>
                <div class="muted">${c.supplier ? `<span>ספק:</span> <span>${escapeHtml(c.supplier)}</span> · ` : ""}<bdi dir="ltr">${dmy(c.date)}</bdi></div>
                ${c.prev_supplier && c.prev_supplier !== c.supplier ? `<div class="muted"><span>ספק קודם:</span> <span>${escapeHtml(c.prev_supplier)}</span></div>` : ""}
                ${dishes.length ? `<div class="muted"><span>משפיע על:</span> <span>${dishes.map(escapeHtml).join(", ")}</span></div>` : ""}
            </div>`);
    }
    return rows.join("");
}

export async function showPriceChangesDialog(changes, title = "שינויי מחיר בחשבונית") {
    if (!changes.length) return;
    const html = await renderPriceChangeRows(changes);
    const overlay = openModal(`
        <h2>${title} ${info("מחיר ליחידת חומרי גלם מול הקנייה הקודמת של אותו מוצר (שינוי של 10% ומעלה).")}</h2>
        ${html}
        <div class="modal-actions"><button type="button" class="btn btn-primary" id="pa-close">הבנתי</button></div>
    `);
    await new Promise((resolve) => {
        overlay.querySelector("#pa-close").onclick = () => { closeModal(); resolve(); };
    });
}
