// אזהרת חשבונית כפולה (סריקה והזנה ידנית): מוצגת בתוך החלון, לחיצה שנייה על השמירה שומרת בכל זאת
import { escapeHtml, cur } from "../ui.js";

export function duplicateHtml(dup) {
    const date = String(dup.invoice_date || "").split("-").reverse().join(".");
    return `<span>כבר קיימת חשבונית כזאת:</span> <b>${escapeHtml(dup.supplier_name)}</b> · <bdi dir="ltr">${date}</bdi> · <bdi dir="ltr">${cur()}${Number(dup.total_amount).toFixed(2)}</bdi>. <span>לשמירה בכל זאת לחץ שוב על כפתור השמירה.</span>`;
}
