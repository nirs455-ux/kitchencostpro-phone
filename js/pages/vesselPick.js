// בחירת כלי להכנה, ותרשים גדלי הגסטרונום
import { VESSELS, GN_DEPTHS, gnRows } from "../containers.js";
import { pickGrouped } from "./groupPicker.js";

export const pickVessel = () => pickGrouped({ title: "בחירת כלי", ic: "🥡", none: "ללא כלי", items: VESSELS.map((v) => ({ id: v.key, name: v.name, cat: v.cat, meta: `${v.liters} ליטר` })) });

// כל ריבוע גדול הוא 1/1, מחולק לגודל אחר
const SHAPES = [["1/1", 1, 1, "53×32.5"], ["2/3", 1.5, 1, "35.4×32.5"], ["1/2", 2, 1, "32.5×26.5"], ["1/3", 3, 1, "32.5×17.6"], ["1/4", 2, 2, "26.5×16.2"], ["1/6", 3, 2, "17.6×16.2"], ["1/9", 3, 3, "17.6×10.8"]];
const shapeSvg = ([size, cols, rows]) => {
    const W = 90, H = 56, w = W / cols, ht = H / rows;
    let out = "";
    if (size === "2/3") out = `<rect x="1" y="1" width="${W}" height="${H}" fill="none" stroke="currentColor" stroke-dasharray="3 3" opacity=".5"/><rect x="1" y="1" width="60" height="${H}" fill="var(--brand-soft)" stroke="currentColor"/>`;
    else for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out += `<rect x="${1 + c * w}" y="${1 + r * ht}" width="${w}" height="${ht}" fill="var(--brand-soft)" stroke="currentColor"/>`;
    return `<svg width="92" height="58" viewBox="0 0 92 58" aria-hidden="true">${out}</svg>`;
};

export function showVesselChart() {
    const overlay = document.createElement("div");
    overlay.className = "pk-overlay";
    const rows = gnRows();
    overlay.innerHTML = `<div class="pk-sheet" role="dialog">
        <div class="pk-head"><b>גדלי גסטרונום</b><button type="button" class="pk-x" aria-label="סגור">✕</button></div>
        <div style="overflow:auto;padding:0 4px 12px;">
            <div style="display:flex;flex-wrap:wrap;gap:12px;justify-content:center;">${SHAPES.map((s) => `<div style="text-align:center;">${shapeSvg(s)}<div><b dir="ltr">${s[0]}</b></div><div class="muted" dir="ltr">${s[3]}</div></div>`).join("")}</div>
            <div class="card-title" style="margin:14px 0 4px;">נפח בליטר לפי עומק בס״מ</div>
            <table style="width:100%;text-align:center;border-collapse:collapse;"><tr><th></th>${GN_DEPTHS.map((d) => `<th class="muted">${d}</th>`).join("")}</tr>
            ${rows.map((r) => `<tr style="border-top:1px solid var(--brand-soft);"><th dir="ltr">${r.size}</th>${r.liters.map((l) => `<td style="padding:5px 0;">${l ?? "—"}</td>`).join("")}</tr>`).join("")}</table>
            <div class="hint">המידות בס״מ. הנפח משתנה מעט בין יצרנים.</div>
        </div></div>`;
    const close = () => overlay.remove();
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    overlay.querySelector(".pk-x").onclick = close;
    document.body.appendChild(overlay);
}
