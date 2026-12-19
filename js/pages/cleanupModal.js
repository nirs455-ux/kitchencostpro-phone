// "ניקוי נתונים": שמות פשוטים במזווה וספקים כפולים. קודם בודקים ורואים רשימה, ורק מה שמסומן מתבצע. אפשר לבטל.
import { openModal, closeModal, toast, escapeHtml, busy } from "../ui.js";
import { getAgentKey } from "../agent.js";
import { dbGetAll } from "../db.js";
import { proposeSimpleNames, applyRenames, undoRenames, getCleanupLog } from "../repo/cleanup.js";
import { supplierDuplicatePairs, mergeSuppliers } from "../repo/supplierMerge.js";

export async function openCleanupModal(onDone) {
    const logCount = (await getCleanupLog()).length;
    const ov = openModal(`
        <h2>ניקוי נתונים</h2>
        <div class="hint">מציע שמות פשוטים למוצרים ואיחוד ספקים כפולים. שום דבר לא משתנה לפני שתאשר.</div>
        <div class="hint" id="cl-status"></div>
        <div id="cl-body"></div>
        <div class="modal-actions" style="flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" id="cl-check">בדוק</button>
            <button type="button" class="btn btn-primary" id="cl-apply" style="display:none;">החל את המסומנים</button>
            ${logCount ? '<button type="button" class="btn btn-secondary" id="cl-undo">בטל את שינויי השמות</button>' : ""}
            <button type="button" class="btn btn-secondary" id="cl-close">סגור</button>
        </div>`);
    const q = (s) => ov.querySelector(s);
    q("#cl-close").onclick = closeModal;
    let names = { ok: [], conflicts: [] }, pairs = [];

    const draw = () => {
        q("#cl-body").innerHTML = `
            ${pairs.length ? `<h3>ספקים כפולים</h3><div class="hint-warn">יש לסמן רק אם זה אותו ספק. איחוד ספקים לא ניתן לביטול.</div>${pairs.map((p, i) => `<label class="card-row" style="gap:8px;align-items:center;"><input type="checkbox" data-pair="${i}"><span>${escapeHtml(p.drop.name)} ← ${escapeHtml(p.keep.name)}</span></label>`).join("")}` : ""}
            ${names.ok.length ? `<h3>שמות פשוטים</h3>${names.ok.map((p, i) => `<label class="card-row" style="gap:8px;align-items:center;"><input type="checkbox" data-name="${i}" checked><span>${escapeHtml(p.old)} ← <b>${escapeHtml(p.new)}</b></span></label>`).join("")}` : ""}
            ${names.conflicts.length ? `<div class="hint">${names.conflicts.length} <span>מוצרים נשארו בשמם כי השם הפשוט כבר קיים. אפשר לאחד אותם בכפתור מוצרים זהים.</span></div>` : ""}
            ${!pairs.length && !names.ok.length ? '<div class="empty-state">אין מה לנקות.</div>' : ""}`;
        q("#cl-apply").style.display = pairs.length || names.ok.length ? "" : "none";
    };

    q("#cl-check").onclick = busy(async () => {
        q("#cl-status").textContent = "בודק...";
        try {
            pairs = supplierDuplicatePairs(await dbGetAll("suppliers"), await dbGetAll("invoices"));
            names = await proposeSimpleNames(await getAgentKey(), (n, t) => { q("#cl-status").textContent = `${n} / ${t}`; });
            q("#cl-status").textContent = "";
            draw();
        } catch (e) {
            q("#cl-status").textContent = e.network ? "אין חיבור. יש לנסות שוב." : "הבדיקה נכשלה. יש לנסות שוב.";
            draw();
        }
    });

    q("#cl-apply").onclick = busy(async () => {
        const pickedNames = [...ov.querySelectorAll("[data-name]:checked")].map((c) => names.ok[Number(c.dataset.name)]);
        const pickedPairs = [...ov.querySelectorAll("[data-pair]:checked")].map((c) => pairs[Number(c.dataset.pair)]);
        let merged = 0;
        const gone = new Set();
        for (const p of pickedPairs) {
            if (gone.has(p.drop.id) || gone.has(p.keep.id)) continue;
            try { await mergeSuppliers(p.drop.id, p.keep.id); gone.add(p.drop.id); merged++; } catch (e) { /* נשאר כפי שהיה */ }
        }
        const renamed = await applyRenames(pickedNames);
        closeModal();
        toast(renamed || merged ? "בוצע" : "לא בוצע שינוי");
        if (onDone) await onDone();
    });

    const undo = q("#cl-undo");
    if (undo) undo.onclick = busy(async () => {
        const n = await undoRenames();
        closeModal();
        toast(n ? "השמות הוחזרו" : "אין מה להחזיר");
        if (onDone) await onDone();
    });
}
