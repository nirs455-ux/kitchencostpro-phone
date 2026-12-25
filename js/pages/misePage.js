// מסך מלאי מיז אן פלאס
import { toast, escapeHtml, info } from "../ui.js";
import { buildMiseStock, saveMiseCount } from "../repo/miseRepo.js";
import { miseQtyText } from "../miseStock.js";

export async function renderMiseStock(container, onBack) {
    const rows = await buildMiseStock();
    container.innerHTML = `
        ${onBack ? '<button type="button" class="btn btn-secondary btn-small" id="ms-back">→ חזרה</button>' : ""}
        <div class="sec-title">מלאי מיז אן פלאס ${info("מתמלא אחרי סימון ביצוע ברשימת ההכנות. מכירות, פחת והכנות אחרות מורידים ממנו. אם בפועל יש כמות אחרת, ניתן לכתוב אותה ולשמור.")}</div>
        ${rows.length ? `<div class="card">${rows.map((r) => `<div class="card-row" style="gap:8px;align-items:center;padding:6px 0;"><span style="flex:1;min-width:0;"><b>${escapeHtml(r.name)}</b><br><span class="${r.grams < 0 ? "tag tag-danger" : "muted"}">${escapeHtml(miseQtyText(r))}</span></span><input type="text" inputmode="decimal" data-ms="${r.id}" aria-label="נספר" placeholder="${r.unitG ? "יחידות" : 'ק"ג'}" style="width:90px;flex:none;text-align:center;"></div>`).join("")}</div>
        <button type="button" class="btn btn-primary btn-block" id="ms-save">שמירת ספירה</button>`
        : `<div class="card"><div class="hint">המלאי ריק. הוא מתמלא אחרי סימון ביצוע ברשימת ההכנות.</div></div>`}`;
    if (onBack) container.querySelector("#ms-back").onclick = onBack;
    const save = container.querySelector("#ms-save");
    if (save) save.onclick = async () => {
        const counts = {};
        for (const inp of container.querySelectorAll("[data-ms]")) {
            const s = inp.value.trim().replace(",", ".");
            if (!s) continue;
            const n = Number(s);
            if (!(n >= 0)) { toast("יש להזין מספר"); return; }
            const row = rows.find((r) => r.id === Number(inp.dataset.ms));
            counts[row.id] = n * (row.unitG || 1000);
        }
        if (!Object.keys(counts).length) { toast("יש להזין כמות שנספרה"); return; }
        await saveMiseCount(counts);
        toast("נשמר");
        await renderMiseStock(container, onBack);
    };
}
