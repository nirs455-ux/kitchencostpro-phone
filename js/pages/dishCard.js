// כרטיס מנה ברשימה: עלות, מחיר, רווח, פודקוסט. שתי תצוגות: "bar" נקייה עם פס, "color" צבעונית
import { h, escapeHtml, money } from "../ui.js";

export const DISH_STYLES = [["bar", "נקייה עם פס"], ["color", "צבעונית"]];

export function dishCard(d, style, onClick) {
    const partial = !!d.partial;
    const fc = Number(d.food_cost_pct) || 0;
    const tone = partial ? "" : fc > 33 ? "bad" : fc > 30 ? "warn" : "ok";
    const profit = (Number(d.price_before_vat) || 0) - (Number(d.total_cost) || 0);
    const cell = (label, value, cls = "") => `<div class="dc-cell ${cls}"><small>${label}</small><b>${escapeHtml(value)}</b></div>`;
    const color = style === "color";
    const row = h(`<div class="px-row dc" data-bid="${escapeHtml(String(d.id))}"><span class="px-chk" aria-hidden="true"></span><div class="px-main">
        <div class="px-name">${escapeHtml(d.name)}</div>
        <div class="dc-grid">${cell("עלות", money(d.total_cost))}${cell("מחיר", money(d.selling_price), color ? "dc-box dc-price" : "")}${cell("רווח", partial ? "—" : money(profit), color && !partial ? "dc-box dc-ok" : "")}${cell("פודקוסט", partial ? "—" : `${fc.toFixed(1)}%`, tone ? `dc-${tone}${color ? " dc-box" : ""}` : "")}</div>
        ${partial ? '<div class="px-meta">העלות חלקית, חסרים רכיבים</div>' : ""}
        ${!color && !partial ? `<div class="dc-bar"><i class="dc-${tone}" style="width:${Math.min(100, Math.max(2, fc)).toFixed(0)}%;"></i></div>` : ""}
    </div></div>`);
    row.onclick = onClick;
    return row;
}
