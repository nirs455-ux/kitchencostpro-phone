// מסך "חבר רכיבים": לכל רכיב שלא במערכת מוצע מוצר מחומרי הגלם (חיבור שמור, התאמה לפי מילים, או AI). המשתמש מאשר, משנה או משאיר בלי חיבור.
import { openModal, closeModal, attemptClose, toast, busy, escapeHtml } from "../ui.js";
import { dbGetAll } from "../db.js";
import { getAgentKey } from "../agent.js";
import { linkKey, localSuggestion } from "../linkIngredients.js";
import { suggestPantry } from "../scanMatch.js";
import { guessCategory } from "../guessCategory.js";
import { getLinks, addLinks, applyLinks, aiLinkSuggestions } from "../repo/linkRepo.js";

export async function openLinkModal({ recipe, gramsOf, describe, onDone }) {
    const rows = (await dbGetAll("pantryItems")).sort((a, b) => a.name.localeCompare(b.name, "he"));
    if (!rows.length) { toast("אין עדיין מוצרים בחומרי הגלם"); return; }
    const saved = await getLinks();
    const missing = recipe.draft_ingredients || [];
    const local = missing.map((m) => localSuggestion(m.name, rows, saved));
    // לכל רכיב מוצגים רק מוצרים קשורים לשם שלו. בלי קשורים: רק הקטגוריה המתאימה (פלפל שחור: יבשים). "הצגת כל חומרי הגלם" פותח הכול
    const shown = missing.map((m) => {
        const cat = guessCategory(m.name);
        let near = suggestPantry(m.name, rows, 15).map((s) => rows.find((r) => r.id === s.id));
        if (cat === "יבשים") near = near.filter((r) => r.category !== "ירקניה"); // לא להציע פלפל טרי לתבלין
        return new Set((near.length ? near : rows.filter((r) => r.category === cat)).map((r) => r.id));
    });
    const optionsFor = (i, sel, all) => {
        const list = all ? rows : rows.filter((r) => shown[i].has(r.id) || r.id === sel);
        const more = list.length === rows.length ? "" : '<option value="__all__">הצגת כל חומרי הגלם...</option>';
        return `<option value="">לא לשייך</option>${list.map((r) => `<option value="${r.id}"${r.id === sel ? " selected" : ""}>${escapeHtml(r.name)}</option>`).join("")}${more}`;
    };
    const options = (sel, i) => optionsFor(i, sel, false);
    const ov = openModal(`
        <h2>🔗 שיוך מוצרים</h2>
        <div class="hint" id="lk-status"></div>
        ${missing.map((m, i) => `<div class="field"><label><b>${escapeHtml(m.name)}</b> ${describe(m)}</label>
            <select id="lk-${i}">${options(local[i] ? local[i].id : null, i)}</select>
            <div class="hint" id="lk-h-${i}">${local[i] ? "הצעה, בדוק לפני אישור" : ""}</div></div>`).join("")}
        <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="lk-cancel">ביטול</button>
            <button type="button" class="btn btn-primary" id="lk-save">שייך</button>
        </div>`);
    const q = (s) => ov.querySelector(s);
    const touched = new Set();
    missing.forEach((_, i) => {
        q(`#lk-${i}`).addEventListener("change", () => {
            touched.add(i); q(`#lk-h-${i}`).textContent = "";
            if (q(`#lk-${i}`).value === "__all__") q(`#lk-${i}`).innerHTML = optionsFor(i, null, true);
        });
    });
    q("#lk-cancel").onclick = () => attemptClose(ov);
    q("#lk-save").onclick = busy(async () => {
        const map = {};
        missing.forEach((m, i) => { const v = Number(q(`#lk-${i}`).value); if (v) map[linkKey(m.name)] = v; });
        if (!Object.keys(map).length) { toast("לא נבחר אף שיוך"); return; }
        await addLinks(map);
        const res = await applyLinks(map, gramsOf);
        closeModal();
        const notes = [`שויכו ${res.lines} רכיבים ב-${res.recipes} מתכונים`];
        if (res.noQty.length) notes.push(`חסרה כמות בגרמים, ערוך את המתכון: ${res.noQty.join(", ")}`);
        if (res.failed.length) notes.push(`לא עודכנו: ${res.failed.join(", ")}`);
        if (notes.length > 1) window.alert(notes.join("\n")); else toast(notes[0]);
        if (onDone) await onDone();
    });

    // הצעות AI רק למה שאין לו הצעה מקומית. לא דורסות בחירה של המשתמש
    const unknown = missing.map((m, i) => ({ m, i })).filter((x) => !local[x.i]);
    if (!unknown.length) return;
    q("#lk-status").textContent = "מחפש הצעות...";
    try {
        const ai = await aiLinkSuggestions(await getAgentKey(), unknown.map((x) => x.m.name), rows);
        if (!ov.isConnected) return;
        for (const { m, i } of unknown) {
            const id = ai[linkKey(m.name)];
            if (!id || touched.has(i)) continue;
            if (![...q(`#lk-${i}`).options].some((o) => o.value === String(id))) q(`#lk-${i}`).innerHTML = optionsFor(i, id, false);
            q(`#lk-${i}`).value = String(id);
            q(`#lk-h-${i}`).textContent = "הצעה, בדוק לפני אישור";
        }
        q("#lk-status").textContent = "";
    } catch (e) {
        if (ov.isConnected) q("#lk-status").textContent = e.network ? "אין חיבור. אפשר לבחור ידנית." : (e.message && /[֐-׿]/.test(e.message) ? e.message : "קבלת ההצעות נכשלה. אפשר לבחור ידנית.");
    }
}
