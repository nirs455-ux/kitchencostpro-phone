// לשונית "השכרה / פיקדון" במזווה: ארגזים, חביות ופיקדונות אחרים שאצלנו, לפי ספק.
// החשבוניות לא משתנות; זה רק מעקב יתרה (כמות וסכום שמחכה לחזור).
import { openModal, closeModal, toast, escapeHtml, busy, cur } from "../ui.js";
import { listSuppliers, listInvoicesWithItems, saveInvoice } from "../repo/suppliersRepo.js";
import { getSetting, setSetting } from "../repo/settingsRepo.js";
import { depositBalances } from "../deposits.js";

const FIX_KEY = "deposit_fixes";
const money = (v) => `${cur()}${Number(v).toFixed(2)}`;
const num = (v) => +Number(v).toFixed(3);

function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export async function renderDepositsPage(container) {
    const suppliers = await listSuppliers();
    const fixes = (await getSetting(FIX_KEY, {})) || {};
    const rows = depositBalances(await listInvoicesWithItems(), fixes);
    const nameOf = (id) => (suppliers.find((s) => s.id === id) || { name: "ספק" }).name;
    const rerender = () => renderDepositsPage(container);

    if (!rows.length) {
        container.innerHTML = '<div class="empty-state">אין פיקדונות אצלך. ארגזים, חביות ופיקדונות אחרים מהחשבוניות יופיעו כאן לפי ספק.</div>';
        return;
    }
    const bySupplier = new Map();
    for (const r of rows) bySupplier.set(r.supplier_id, [...(bySupplier.get(r.supplier_id) || []), r]);
    const waiting = rows.filter((r) => r.returnable).reduce((n, r) => n + r.value, 0);

    container.innerHTML = `
        <div class="card"><div class="card-row"><span>מחכה לחזור אליך</span><b>${money(waiting)}</b></div></div>
        ${[...bySupplier.entries()].sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0]), "he")).map(([sid, list]) => `
            <div class="card"><h3 style="margin:0 0 6px;">${escapeHtml(nameOf(sid))}</h3>
                ${list.map((r) => `<div class="card-row" style="align-items:center;gap:6px;">
                    <span>${escapeHtml(r.label)}${r.returnable ? "" : ' <span class="tag">לא חוזר</span>'}</span>
                    <span><b>${num(r.count)}</b> · ${money(r.value)}</span></div>
                    <div class="btn-row" style="margin:2px 0 8px;">
                        ${r.returnable ? `<button type="button" class="btn btn-secondary btn-small" data-ret="${escapeHtml(`${sid}|${r.label}`)}">↩ החזרתי</button>` : ""}
                        <button type="button" class="btn btn-secondary btn-small" data-fix="${escapeHtml(`${sid}|${r.label}`)}">תיקון כמות</button></div>`).join("")}
            </div>`).join("")}
        <div class="hint">הכמות מחושבת מהחשבוניות והחזרות. אם משהו לא מדויק, אפשר לתקן את הכמות.</div>`;

    const find = (key) => rows.find((r) => `${r.supplier_id}|${r.label}` === key);
    container.querySelectorAll("[data-ret]").forEach((b) => { b.onclick = () => openReturnModal(find(b.dataset.ret), nameOf, rerender); });
    container.querySelectorAll("[data-fix]").forEach((b) => { b.onclick = () => openFixModal(find(b.dataset.fix), nameOf, fixes, rerender); });
}

function openReturnModal(r, nameOf, rerender) {
    const overlay = openModal(`
        <h2>החזרה - ${escapeHtml(r.label)} · ${escapeHtml(nameOf(r.supplier_id))}</h2>
        <div class="field"><label>כמה הוחזרו</label><input type="number" min="1" max="${r.count}" step="any" id="d-n" value="${num(r.count)}"></div>
        <div class="field"><label>תאריך</label><input type="date" id="d-date" value="${todayLocal()}"></div>
        <div class="hint-warn" id="d-err" style="display:none;"></div>
        <div class="modal-actions"><button type="button" class="btn btn-primary" id="d-save">שמור</button><button type="button" class="btn btn-secondary" id="d-cancel">ביטול</button></div>`);
    overlay.querySelector("#d-cancel").onclick = closeModal;
    overlay.querySelector("#d-save").onclick = busy(async () => {
        const n = parseFloat(overlay.querySelector("#d-n").value);
        const err = overlay.querySelector("#d-err");
        if (!(n > 0) || n > r.count) { err.textContent = "הכמות חייבת להיות גדולה מ-0 ולא יותר מהיתרה"; err.style.display = "block"; return; }
        try {
            await saveInvoice(null, { supplier_id: r.supplier_id, invoice_date: overlay.querySelector("#d-date").value, document_type: "credit",
                items: [{ product_name: `החזרת פיקדון ${r.label}`, quantity: n, unit_price: r.unit_value, deposit: r.kind }] });
            closeModal();
            toast("נשמר");
            rerender();
        } catch (e) { err.textContent = e.message; err.style.display = "block"; }
    });
}

// תיקון ידני: מגדירים כמה יש בפועל, וההפרש נשמר כתיקון ליתרה (בלי לשנות חשבוניות)
function openFixModal(r, nameOf, fixes, rerender) {
    const overlay = openModal(`
        <h2>תיקון כמות - ${escapeHtml(r.label)} · ${escapeHtml(nameOf(r.supplier_id))}</h2>
        <div class="field"><label>כמה יש אצלך בפועל</label><input type="number" min="0" step="any" id="f-n" value="${num(r.count)}"></div>
        <div class="hint-warn" id="f-err" style="display:none;"></div>
        <div class="modal-actions"><button type="button" class="btn btn-primary" id="f-save">שמור</button><button type="button" class="btn btn-secondary" id="f-cancel">ביטול</button></div>`);
    overlay.querySelector("#f-cancel").onclick = closeModal;
    overlay.querySelector("#f-save").onclick = busy(async () => {
        const n = parseFloat(overlay.querySelector("#f-n").value);
        const err = overlay.querySelector("#f-err");
        if (!(n >= 0)) { err.textContent = "הכמות חייבת להיות 0 או יותר"; err.style.display = "block"; return; }
        const key = `${r.supplier_id}|${r.label}`;
        const prev = fixes[key] || { count: 0, value: 0 };
        const delta = n - r.count;
        await setSetting(FIX_KEY, { ...fixes, [key]: { count: prev.count + delta, value: Math.round((prev.value + delta * r.unit_value) * 100) / 100 } });
        closeModal();
        toast("נשמר");
        rerender();
    });
}
