// אחרי הוספת חומר גלם: מה שוודאי משויך לבד למתכונים, ועל דומה שואלים פעם אחת
import { openModal, closeModal, toast, busy, escapeHtml } from "../ui.js";
import { autoLink, similarToItem, addLinks, applyLinks } from "../repo/linkRepo.js";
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
        if (!Object.keys(map).length) { toast("לא נבחר אף שיוך"); return; }
        await addLinks(map);
        const out = await applyLinks(map, linkQty);
        closeModal();
        const notes = [`שויכו ${out.lines} רכיבים ב-${out.recipes} מתכונים`];
        if (out.noQty.length) notes.push(`חסרה כמות בגרמים, ערוך את המתכון: ${out.noQty.join(", ")}`);
        if (out.failed.length) notes.push(`לא עודכנו: ${out.failed.join(", ")}`);
        if (notes.length > 1) window.alert(notes.join("\n")); else toast(notes[0]);
    });
}
