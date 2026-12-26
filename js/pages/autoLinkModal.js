// אחרי הוספת חומר גלם: מה שוודאי משויך לבד למתכונים, ועל דומה שואלים פעם אחת
import { openModal, closeModal, toast, busy, escapeHtml } from "../ui.js";
import { autoLink, similarToItem, similarToItems, addLinks, applyLinks, findPricelessPairs, dismissPairs, mergeIntoPriceless } from "../repo/linkRepo.js";
import { linkKey } from "../linkIngredients.js";
import { linkQty } from "./recipesPage.js";

export async function linkAfterAdd(itemId, itemName) {
    const res = await autoLink(linkQty);
    if (res.lines) toast(`שויכו ${res.lines} רכיבים אוטומטית`);
    const similar = await similarToItem(itemId);
    if (!similar.length) return;
    const ov = openModal(`
        <h2>🔗 שיוך למתכונים</h2>
        <div class="hint">יש לסמן את הרכיבים שהם המוצר הזה:</div>
        <p><b>${escapeHtml(itemName)}</b></p>
        ${similar.map((s, i) => `<label style="display:flex;gap:10px;align-items:center;padding:8px 0"><input type="checkbox" id="al-${i}" style="width:20px;height:20px;flex:none"><span><b>${escapeHtml(s.name)}</b> <span class="hint">${escapeHtml(s.recipes.join(", "))}</span></span></label>`).join("")}
        <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="al-cancel">לא עכשיו</button>
            <button type="button" class="btn btn-primary" id="al-save">שייך</button>
        </div>`);
    ov.querySelector("#al-cancel").onclick = () => closeModal();
    ov.querySelector("#al-save").onclick = busy(async () => {
        const map = {};
        similar.forEach((s, i) => { if (ov.querySelector(`#al-${i}`).checked) map[linkKey(s.name)] = itemId; });
        await saveLinks(map);
    });
}

async function saveLinks(map) {
    if (!Object.keys(map).length) { toast("לא נבחר אף שיוך"); return; }
    await addLinks(map);
    const out = await applyLinks(map, linkQty);
    closeModal();
    const notes = [`שויכו ${out.lines} רכיבים ב-${out.recipes} מתכונים`];
    if (out.noQty.length) notes.push(`חסרה כמות בגרמים, ערוך את המתכון: ${out.noQty.join(", ")}`);
    if (out.failed.length) notes.push(`לא עודכנו: ${out.failed.join(", ")}`);
    if (notes.length > 1) window.alert(notes.join("\n")); else toast(notes[0]);
}

// אחרי שמירת חשבונית: ודאי משויך לבד, ועל דומה שואלים פעם אחת בחלון אחד
export async function linkAfterInvoice(itemIds) {
    const ids = (itemIds || []).filter((x) => x != null);
    if (!ids.length) return;
    const res = await autoLink(linkQty);
    if (res.lines) toast(`שויכו ${res.lines} רכיבים אוטומטית`);
    const rows = await similarToItems(ids);
    if (!rows.length) { await askMergePriceless(); return; }
    let done;
    const closed = new Promise((resolve) => { done = resolve; });
    // הצעה אחת: כבר מסומנת. כמה הצעות: בוחרים
    const ov = openModal(`
        <h2>🔗 שיוך למתכונים</h2>
        <div class="hint">ההצעות כבר מסומנות. יש להוריד את הסימון ממה שלא נכון.</div>
        ${rows.map((r, i) => r.options.length === 1
            ? `<label style="display:flex;gap:10px;align-items:center;padding:8px 0"><input type="checkbox" id="ai-${i}" checked style="width:20px;height:20px;flex:none"><span><b>${escapeHtml(r.name)}</b> ← ${escapeHtml(r.options[0].name)}<br><span class="hint">${escapeHtml(r.recipes.join(", "))}</span></span></label>`
            : `<div class="field"><label><b>${escapeHtml(r.name)}</b></label><select id="ai-${i}"><option value="">לא לשייך</option>${r.options.map((o) => `<option value="${o.id}">${escapeHtml(o.name)}</option>`).join("")}</select></div>`).join("")}
        <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="ai-cancel">לא עכשיו</button>
            <button type="button" class="btn btn-primary" id="ai-save">שייך</button>
        </div>`, { onClose: () => done() });
    ov.querySelector("#ai-cancel").onclick = () => closeModal();
    ov.querySelector("#ai-save").onclick = busy(async () => {
        const map = {};
        rows.forEach((r, i) => {
            const el = ov.querySelector(`#ai-${i}`);
            const id = r.options.length === 1 ? (el.checked ? r.options[0].id : 0) : Number(el.value);
            if (id) map[linkKey(r.name)] = id;
        });
        await saveLinks(map);
    });
    await closed;
    await askMergePriceless();
}

// רכיבים בלי מחיר שיש להם מוצר דומה עם מחיר: שואלים אם זה אותו מוצר, ומאחדים
export async function askMergePriceless(onMerged) {
    const rows = await findPricelessPairs();
    if (!rows.length) return;
    const ov = openModal(`
        <h2>🔗 איחוד מוצרים</h2>
        <div class="hint">לרכיבים האלה אין מחיר. יש לסמן את המוצר שמתאים לכל אחד.</div>
        ${rows.map((r, i) => r.options.length === 1
            ? `<label style="display:flex;gap:10px;align-items:center;padding:8px 0"><input type="checkbox" id="mp-${i}" checked style="width:20px;height:20px;flex:none"><span><b>${escapeHtml(r.item.name)}</b> ← ${escapeHtml(r.options[0].name)}</span></label>`
            : `<div class="field"><label><b>${escapeHtml(r.item.name)}</b></label><select id="mp-${i}"><option value="">לא לאחד</option>${r.options.map((o) => `<option value="${o.id}">${escapeHtml(o.name)}</option>`).join("")}</select></div>`).join("")}
        <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="mp-cancel">לא עכשיו</button>
            <button type="button" class="btn btn-primary" id="mp-save">איחוד</button>
        </div>`);
    ov.querySelector("#mp-cancel").onclick = busy(async () => {
        await dismissPairs(rows.flatMap((r) => r.options.map((o) => `${r.item.id}:${o.id}`)));
        closeModal();
    });
    ov.querySelector("#mp-save").onclick = busy(async () => {
        let merged = 0;
        const failed = [], no = [];
        for (const [i, r] of rows.entries()) {
            const el = ov.querySelector(`#mp-${i}`);
            const id = r.options.length === 1 ? (el.checked ? r.options[0].id : 0) : Number(el.value);
            if (!id) { no.push(...r.options.map((o) => `${r.item.id}:${o.id}`)); continue; }
            try { await mergeIntoPriceless(r.item.id, id); merged++; } catch (e) { failed.push(r.item.name); }
        }
        await dismissPairs(no);
        closeModal();
        if (failed.length) window.alert(`לא אוחדו: ${failed.join(", ")}`); else toast(`אוחדו ${merged} מוצרים`);
        if (merged && onMerged) await onMerged();
    });
}
