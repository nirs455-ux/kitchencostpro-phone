// צ'קליסט הכנות להדפסה ולשליחה לטבחים. טהור (בלי DOM/DB) כדי שאפשר לבדוק ב-Node.
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dateText = (iso) => String(iso || "").split("-").reverse().join("/");

// lines: [{ label, qty, done }] ; head: { title, date, guests }
export function checklistText({ title = "", date = "", guests = "" } = {}, lines = []) {
    const out = [`*${title || "הכנות"}*${date ? ` - ${dateText(date)}` : ""}${guests ? ` (${guests} סועדים)` : ""}`, ""];
    for (const l of lines) out.push(`${l.done ? "✔ " : ""}${l.label}${l.qty ? " - " + l.qty : ""}`);
    return out.join("\n");
}

// לשליחה בשפה אחרת: מה שנשלח לתרגום (כותרת ושורות, בלי סימון הביצוע)
export function checklistSource({ title = "", guests = "" } = {}, lines = []) {
    return { name: `${title || "הכנות"}${guests ? ` (${guests} סועדים)` : ""}`, category: "", items: lines.map((l) => `${l.label} - ${l.qty}`), steps: [] };
}

export function translatedChecklistText(tr, date, lines = []) {
    return [`*${tr.name}*${date ? ` - ${dateText(date)}` : ""}`, "", ...lines.map((l, i) => `${l.done ? "✔ " : ""}${tr.items[i]}`)].join("\n");
}

// דף A4 להדפסה: תיבת סימון, משימה, כמות, ועמודה לשם הטבח. משימות שכבר בוצעו מוצגות מסומנות.
const tableHtml = (lines) => `<table><thead><tr><th>#</th><th>בוצע</th><th>משימה</th><th>כמות</th><th>מי מכין</th></tr></thead><tbody>${lines.map((l, i) => `<tr><td class="n">${i + 1}</td><td class="bx">${l.done ? "✔" : ""}</td><td class="nm">${esc(l.label)}</td><td class="q">${esc(l.qty)}</td><td class="who"></td></tr>`).join("")}</tbody></table>`;

const pageHtml = (title, body) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:A4;margin:10mm}
body{font-family:Arial,"Segoe UI",sans-serif;font-size:14px;color:#000;margin:0}
h1{font-size:20px;margin:0 0 4px}.sub{margin:0 0 8px;font-size:12px}
table{width:100%;border-collapse:collapse}
td,th{border:1px solid #000;padding:0 6px;height:10mm}
th{background:#eee;font-size:12px;height:7mm}
td.n{width:9mm;text-align:center}
td.bx{width:12mm;text-align:center;font-size:18px}
td.nm{font-weight:700}
td.q{width:34mm;text-align:center;font-weight:700}
td.who{width:36mm}
tr{page-break-inside:avoid}h1{page-break-after:avoid}section+section{margin-top:8mm}
</style></head><body>
${body}
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script>
</body></html>`;

const subHtml = (date, guests) => `<div class="sub">תאריך: ${esc(dateText(date)) || "____________"}${guests ? ` &nbsp; סועדים: ${esc(guests)}` : ""} &nbsp; מסמנים ✔ כשהמשימה הושלמה</div>`;

export function checklistHtml({ title = "", date = "", guests = "" } = {}, lines = []) {
    return pageHtml(title || "הכנות", `<h1>${esc(title || "הכנות")}</h1>${subHtml(date, guests)}\n${tableHtml(lines)}`);
}

// כל הרשימות בדף אחד, כותרת לכל רשימה. groups: [{ title, lines }]
export function allListsHtml(groups, date) {
    return pageHtml("הכנות", groups.map((g) => `<section><h1>${esc(g.title || "הכנות")}</h1>${subHtml(date)}\n${tableHtml(g.lines)}</section>`).join("\n"));
}

// כל הרשימות בקובץ אחד לאקסל (CSV). ה-BOM בהתחלה כדי שאקסל יציג עברית
export function listsCsv(groups) {
    const cell = (v) => {
        let s = String(v == null ? "" : v);
        if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // שאקסל לא יפעיל טקסט כנוסחה
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [["פס / טבח", "משימה", "כמות", "בוצע"]];
    for (const g of groups) for (const l of g.lines) rows.push([g.title, l.label, l.qty, l.done ? "✔" : ""]);
    return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
