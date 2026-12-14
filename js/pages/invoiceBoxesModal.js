// ניסוי: החשבונית עם מסגרות על מה שזוהה, ולחיצה על מסגרת לתיקון. עדיין לא שומר כלום.
import { openModal, closeModal, escapeHtml } from "../ui.js";
import { getAgentKey } from "../agent.js";
import { geminiFetch } from "../repo/gemini.js";
import { prepareParts } from "../filePrep.js";
import { compressImage } from "../imageUtil.js";
import { BOXES_PROMPT, parseBoxes } from "../invoiceBoxes.js";

const LABEL = { supplier: "ספק", date: "תאריך", number: "מספר חשבונית", total: "סה\"כ", name: "שם", quantity: "כמות", unit_price: "מחיר", line_total: "סה\"כ שורה" };

async function readBoxes(file) {
    const prepared = await prepareParts(file, "החשבונית");
    const res = await geminiFetch(await getAgentKey(), { contents: [{ parts: [{ text: BOXES_PROMPT }, ...prepared.parts] }] });
    if (!res || !res.ok) throw new Error(res && res.status === 402 ? "נגמרה המכסה היומית של עוזר ה-AI" : "עוזר ה-AI לא ענה. נסה שוב.");
    const json = await res.json();
    const parts = (((json.candidates || [])[0] || {}).content || {}).parts || [];
    return parseBoxes(parts.map((p) => p.text || "").join(""));
}

export async function openBoxesTrial(file) {
    const image = await compressImage(file, { maxSide: 2200 });
    const url = URL.createObjectURL(image);
    const overlay = openModal(`
        <h2>ניסוי: עריכה על החשבונית</h2>
        <div class="hint" id="bx-status">קורא את החשבונית...</div>
        <div id="bx-edit" style="display:none;gap:6px;align-items:center;margin:6px 0;">
            <b id="bx-label"></b><input type="text" id="bx-value" style="flex:1;min-width:0;">
        </div>
        <div style="overflow:auto;max-height:65vh;border:1px solid #ddd;border-radius:8px;">
            <div id="bx-page" style="position:relative;width:100%;direction:ltr;"><img src="${url}" alt="תמונת החשבונית" style="width:100%;display:block;"></div>
        </div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="bx-zoom">🔍 הגדלה</button><button type="button" class="btn btn-primary" id="bx-close">סגור</button></div>
    `, { page: true, onClose: () => URL.revokeObjectURL(url) });
    const $ = (s) => overlay.querySelector(s);
    const page = $("#bx-page");
    $("#bx-close").onclick = () => closeModal();
    $("#bx-zoom").onclick = () => { page.style.width = page.style.width === "100%" ? "260%" : "100%"; };
    try {
        const boxes = await readBoxes(image);
        if (!overlay.isConnected) return;
        const rows = new Set(boxes.filter((b) => b.row > 0).map((b) => b.row)).size;
        $("#bx-status").textContent = boxes.length ? `זוהו ${rows} שורות. לחץ על מסגרת כדי לראות ולתקן.` : "לא זוהו מיקומים בתמונה הזאת.";
        let picked = null;
        for (const b of boxes) {
            const el = document.createElement("button");
            el.type = "button";
            el.setAttribute("aria-label", `${LABEL[b.field]} ${escapeHtml(b.value)}`);
            el.style.cssText = `position:absolute;top:${b.top}%;left:${b.left}%;width:${b.width}%;height:${b.height}%;border:2px solid #1482dc;background:rgba(20,130,220,.14);padding:0;border-radius:3px;`;
            el.onclick = () => {
                if (picked) { picked.style.borderColor = "#1482dc"; picked.style.background = "rgba(20,130,220,.14)"; }
                picked = el;
                el.style.borderColor = "#e67800";
                el.style.background = "rgba(230,120,0,.3)";
                $("#bx-edit").style.display = "flex";
                $("#bx-label").textContent = LABEL[b.field];
                const input = $("#bx-value");
                input.value = b.value;
                input.oninput = () => { b.value = input.value; };
            };
            page.appendChild(el);
        }
    } catch (e) {
        if (overlay.isConnected) $("#bx-status").textContent = e.message || "הקריאה נכשלה";
    }
}
