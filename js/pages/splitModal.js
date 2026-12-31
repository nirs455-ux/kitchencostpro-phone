// "פירוק להכנות": העוזר מציע חלקים, המשתמש מאשר, וכל חלק נשמר כמתכון שמשמש כתת-מתכון.
import { openModal, closeModal, escapeHtml, toast } from "../ui.js";
import { dbGetAll } from "../db.js";
import { getAgentKey } from "../agent.js";
import { suggestRecipeParts } from "../repo/scanRepo.js";
import { splitRecipe } from "../repo/recipesRepo.js";

// rows: השורות הישירות של המתכון שאינן תת-מתכון. nameOf/qtyOf: לתצוגה. onDone: רענון אחרי שמירה
export async function openSplitModal({ recipe, rows, nameOf, qtyOf, onDone }) {
    openModal('<div style="text-align:center;padding:24px;color:#666;">קורא את המתכון...</div>');
    let parts;
    try {
        parts = await suggestRecipeParts(await getAgentKey(), { name: recipe.name, names: rows.map(nameOf), method: recipe.method, sections: recipe.sections });
    } catch (e) { closeModal(); toast(e.message); return; }
    if (!parts.length) { closeModal(); toast("לא נמצאו חלקים לפירוק"); return; }
    const existing = new Map((await dbGetAll("recipes")).filter((r) => r.id !== recipe.id).map((r) => [r.name.trim().toLowerCase(), r]));
    const ov = openModal(`
        <h2>פירוק להכנות</h2>
        <div class="hint">הכמות במתכון היא כל ההכנה. אם נצרך רק חלק, ניתן לערוך אחרי הפירוק.</div>
        ${parts.map((p, i) => `
            <div class="card sp-part" style="margin:0 0 8px;" data-i="${i}">
                <div style="display:flex;gap:8px;align-items:center;">
                    <input type="checkbox" class="sp-chk" checked>
                    <input type="text" class="sp-name" value="${escapeHtml(p.name)}" style="flex:1;">
                </div>
                ${p.rows.map((n) => `<div class="card-row" style="padding:3px 0;"><span>${escapeHtml(nameOf(rows[n]))}</span><span class="muted">${escapeHtml(qtyOf(rows[n]))}</span></div>`).join("")}
                <div class="hint sp-exists" style="display:none;">קיים מתכון בשם זה, וייעשה בו שימוש.</div>
            </div>`).join("")}
        <div class="error-msg" id="sp-err" style="display:none;"></div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="sp-cancel">ביטול</button><button type="button" class="btn btn-primary" id="sp-go">אישור הפירוק</button></div>`);
    const cards = [...ov.querySelectorAll(".sp-part")];
    const showExisting = (c) => { c.querySelector(".sp-exists").style.display = existing.has(c.querySelector(".sp-name").value.trim().toLowerCase()) ? "" : "none"; };
    cards.forEach((c) => { c.querySelector(".sp-name").oninput = () => showExisting(c); showExisting(c); });
    ov.querySelector("#sp-cancel").onclick = closeModal;
    ov.querySelector("#sp-go").onclick = async (e) => {
        const chosen = cards.filter((c) => c.querySelector(".sp-chk").checked).map((c) => {
            const p = parts[Number(c.dataset.i)];
            return { name: c.querySelector(".sp-name").value.trim(), method: p.method, rowIds: p.rows.map((n) => rows[n].id) };
        });
        if (!chosen.length) { closeModal(); return; }
        e.target.disabled = true;
        try {
            await splitRecipe(recipe.id, chosen);
        } catch (er) {
            const el = ov.querySelector("#sp-err"); el.textContent = er.message; el.style.display = "block"; e.target.disabled = false;
            return;
        }
        closeModal();
        toast("המתכון פורק להכנות");
        if (onDone) await onDone();
    };
}
