// "שמות במתכונים": ה-AI מציע שם קצר לכל חומר גלם, והוא נשמר כ"שם בתווית" (מופיע במתכונים, בשליחה ובתרגום). המזווה והחשבוניות לא משתנים.
// כל שם אפשר לתקן, ורק מה שמסומן נשמר.
import { openModal, closeModal, toast, escapeHtml, busy } from "../ui.js";
import { getAgentKey } from "../agent.js";
import { proposeLabelNames } from "../repo/cleanup.js";
import { setLabelName } from "../repo/labelNamesRepo.js";

export async function openLabelNamesModal(onDone) {
    const ov = openModal(`
        <h2>שמות במתכונים</h2>
        <div class="hint">השם הקצר שיופיע במתכונים, בשליחה ובתרגום. במזווה ובחשבוניות השם נשאר כמו שהוא. שום דבר לא נשמר לפני שתאשר.</div>
        <div class="hint" id="ln-status"></div>
        <div id="ln-body"></div>
        <div class="modal-actions" style="flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" id="ln-check">בדוק</button>
            <button type="button" class="btn btn-primary" id="ln-apply" style="display:none;">שמור את המסומנים</button>
            <button type="button" class="btn btn-secondary" id="ln-close">סגור</button>
        </div>`);
    const q = (s) => ov.querySelector(s);
    q("#ln-close").onclick = closeModal;
    let list = [];
    const draw = () => {
        q("#ln-body").innerHTML = list.length
            ? list.map((p, i) => `<div class="card-row" style="gap:8px;align-items:center;"><input type="checkbox" data-ln="${i}" checked aria-label="${escapeHtml(p.old)}"><span style="flex:1;min-width:0;"><span class="muted" style="font-size:12px;">${escapeHtml(p.old)}</span><br><input type="text" data-lnv="${i}" value="${escapeHtml(p.new)}" maxlength="80" style="width:100%;"></span></div>`).join("")
            : '<div class="empty-state">אין מה לשנות.</div>';
        q("#ln-apply").style.display = list.length ? "" : "none";
    };
    q("#ln-check").onclick = busy(async () => {
        q("#ln-status").textContent = "בודק...";
        try {
            list = await proposeLabelNames(await getAgentKey(), (n, t) => { q("#ln-status").textContent = `${n} / ${t}`; });
            q("#ln-status").textContent = "";
            draw();
        } catch (e) {
            q("#ln-status").textContent = e.network ? "אין חיבור. יש לנסות שוב." : "לא הצלחתי לבדוק. יש לנסות שוב.";
        }
    });
    q("#ln-apply").onclick = busy(async () => {
        let n = 0;
        for (const c of ov.querySelectorAll("[data-ln]:checked")) {
            const i = Number(c.dataset.ln);
            const v = (ov.querySelector(`[data-lnv="${i}"]`).value || "").trim();
            if (v) { await setLabelName(list[i].id, v); n++; }
        }
        closeModal();
        toast(n ? `נשמרו ${n} שמות` : "לא בוצע שינוי");
        if (onDone) await onDone();
    });
}
