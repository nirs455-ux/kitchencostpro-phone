// מסך מלאי מיז אן פלאס
import { toast, escapeHtml, info } from "../ui.js";
import { buildMiseStock, saveMiseCount } from "../repo/miseRepo.js";
import { miseQtyText } from "../miseStock.js";
import { openWasteModal } from "./wastePage.js";
import { groupsEl, orderCategories } from "./listKit.js";
import { NO_CAT } from "./groupPicker.js";

const openCats = new Set();

export async function renderMiseStock(container, onBack) {
    const rows = await buildMiseStock();
    container.innerHTML = `
        ${onBack ? '<button type="button" class="btn btn-secondary btn-small" id="ms-back">→ חזרה</button>' : ""}
        <div class="sec-title">מלאי מיז אן פלאס ${info("מתמלא אחרי סימון ביצוע ברשימת ההכנות. מכירות, פחת והכנות אחרות מורידים ממנו. אם בפועל יש כמות אחרת, ניתן לכתוב אותה ולשמור.")}</div>
        ${rows.length ? `<div id="ms-list"></div>
        <button type="button" class="btn btn-primary btn-block" id="ms-save">שמירת ספירה</button>`
        : `<div class="card"><div class="hint">המלאי ריק. הוא מתמלא אחרי סימון ביצוע ברשימת ההכנות.</div></div>`}`;
    if (onBack) container.querySelector("#ms-back").onclick = onBack;
    const typed = {}; // מה שהוקלד נשמר גם כשסוגרים קטגוריה
    const catOf = (r) => r.category || NO_CAT;
    const rowEl = (r) => {
        const el = document.createElement("div");
        el.className = "card-row";
        el.style.cssText = "gap:8px;align-items:center;padding:6px 4px;";
        el.innerHTML = `<span style="flex:1;min-width:0;"><b>${escapeHtml(r.name)}</b><br><span class="${r.grams < 0 ? "tag tag-danger" : "muted"}">${escapeHtml(miseQtyText(r))}</span></span><input type="text" inputmode="decimal" data-ms="${r.id}" aria-label="נספר" placeholder="${r.unitG ? "יחידות" : "ק&quot;ג"}" value="${escapeHtml(typed[r.id] || "")}" style="width:90px;flex:none;text-align:center;"><button type="button" class="btn btn-secondary btn-small" data-waste aria-label="רישום פחת" style="flex:none;">🗑 פחת</button>`;
        el.querySelector("[data-waste]").onclick = () => openWasteModal(() => renderMiseStock(container, onBack), { key: `${r.src}:${r.id}` });
        el.querySelector("input").oninput = (e) => { typed[r.id] = e.target.value; };
        return el;
    };
    const draw = () => {
        const box = container.querySelector("#ms-list");
        if (!box) return;
        const groups = orderCategories(rows.map(catOf)).map((c) => ({ key: c, title: c, rows: rows.filter((r) => catOf(r) === c).map(rowEl) }));
        box.replaceChildren(groupsEl(groups, openCats, false, (k) => { if (openCats.has(k)) openCats.delete(k); else openCats.add(k); draw(); }));
    };
    draw();
    const save = container.querySelector("#ms-save");
    if (save) save.onclick = async () => {
        const counts = {};
        for (const [id, value] of Object.entries(typed)) {
            const s = value.trim().replace(",", ".");
            if (!s) continue;
            const n = Number(s);
            if (!(n >= 0)) { toast("יש להזין מספר"); return; }
            const row = rows.find((r) => String(r.id) === id);
            counts[row.id] = n * (row.unitG || 1000);
        }
        if (!Object.keys(counts).length) { toast("יש להזין כמות שנספרה"); return; }
        await saveMiseCount(counts);
        toast("נשמר");
        await renderMiseStock(container, onBack);
    };
}
