// מסך דוח המלאי החודשי: תצוגה, גרף, ושליחה בוואטסאפ, במייל, כקובץ או לדרייב.
import { openModal, closeModal, toast, escapeHtml, money } from "../ui.js";
import { loadStockReport } from "../repo/salesRepo.js";
import { activeRestaurant, displayName } from "../restaurants.js";
import { whatsappUrl, mailtoUrl } from "../shareText.js";

const unitWord = (t) => (t === "unit" ? "יח'" : t === "liter" ? "ל'" : 'ק"ג');
const num = (n) => (n == null ? "—" : String(+Number(n).toFixed(3)));
const day = (d) => (d ? d.split("-").reverse().join("/") : "");
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const gapText = (r) => (r.value == null ? "" : r.value < 0 ? `חסר ${money(-r.value)}` : r.value > 0 ? `עודף ${money(r.value)}` : "תואם");
const gapColor = (r) => (r.value == null || r.value === 0 ? "inherit" : r.value < 0 ? "var(--danger)" : "var(--ok)");
const rowLine = (r) => `פתיחה ${num(r.opening)} · קניות ${num(r.purchased)} · מכירות ${num(r.used)} · פחת ${num(r.waste)} · מוערך ${num(r.expected)} · נספר ${num(r.counted)} ${unitWord(r.unit_type)}`;
const byCategory = (rows) => [...new Set(rows.map((r) => r.category))].sort((a, b) => a.localeCompare(b, "he")).map((c) => [c, rows.filter((r) => r.category === c)]);
const biggest = (rows) => rows.filter((r) => r.value).sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 7);

const bars = (rows) => {
    const top = biggest(rows);
    if (!top.length) return "";
    const max = Math.abs(top[0].value);
    return `<div class="card-title" style="margin:12px 4px 4px;">ההפרשים הגדולים</div>${top.map((r) => `<div style="padding:4px 0;"><div style="display:flex;justify-content:space-between;gap:8px;"><span>${escapeHtml(r.name)}</span><b style="color:${gapColor(r)};">${gapText(r)}</b></div><div style="height:8px;border-radius:4px;background:${gapColor(r)};width:${Math.max(3, Math.round((Math.abs(r.value) / max) * 100))}%;"></div></div>`).join("")}`;
};

function body(rep, open) {
    const t = rep.totals;
    const line = (label, value, color = "inherit") => `<div class="card-row"><span>${label}</span><b style="color:${color};">${value}</b></div>`;
    const group = (title, inner) => `<details class="card"${open ? " open" : ""}><summary><b>${title}</b></summary>${inner}</details>`;
    const sub = (cat, inner) => `<details style="margin-top:6px;"${open ? " open" : ""}><summary>${escapeHtml(cat)}</summary>${inner}</details>`;
    const item = (name, side, meta, color = "inherit") => `<div style="padding:6px 0;border-bottom:1px solid #ddd;"><div style="display:flex;justify-content:space-between;gap:8px;"><b>${escapeHtml(name)}</b><b style="color:${color};">${side}</b></div><div class="muted">${meta}</div></div>`;
    return `<div class="card">
        ${line("קניות", money(t.purchases))}
        ${line("מכירות, לפני מע\"מ", money(t.revenue))}
        ${t.compared ? line("חוסר בספירה", money(t.missing), t.missing ? "var(--danger)" : "inherit") + line("עודף בספירה", money(t.extra), t.extra ? "var(--ok)" : "inherit") : ""}
    </div>
    ${t.compared ? "" : '<div class="hint">להשוואה מול ספירה נדרשות שתי ספירות: בתחילת החודש ובסופו.</div>'}
    ${bars(rep.rows)}
    ${group(`מלאי לפי מוצר: ${rep.rows.length}`, byCategory(rep.rows).map(([c, rows]) => sub(c, rows.map((r) => item(r.name, gapText(r), `${rowLine(r)}${r.inPrep ? ` · מתוך הנספר בהכנות ${num(r.inPrep)}` : ""}${r.openDate ? `<br>ספירות: ${day(r.openDate)}${r.closeDate ? ` עד ${day(r.closeDate)}` : ""}` : ""}`, gapColor(r))).join(""))).join("") || '<div class="muted">אין נתונים לחודש זה.</div>')}
    ${rep.processed ? group(`מועבד שנספר: ${rep.processed.rows.length}`, `<div class="muted">${day(rep.processed.date)}</div>` + rep.processed.rows.map((x) => item(x.name, `${num(x.qty)} ${escapeHtml(x.unit)}`, x.expected != null ? `מוערך ${num(x.expected)}` : "")).join("")) : ""}
    ${group(`מה נמכר: ${rep.sold.length}`, rep.sold.map((s) => item(s.name, s.revenue ? money(s.revenue) : "", `${num(s.qty)} ${s.grams ? "גרם" : "מנות"}`)).join("") || '<div class="muted">לא דווחו מכירות.</div>')}
    ${group(`מה נקנה: ${rep.bought.length}`, byCategory(rep.bought).map(([c, rows]) => sub(c, rows.map((b) => item(b.name, money(b.sum), `${num(b.qty)} ${unitWord(b.unit_type)}${b.suppliers ? ` · ${escapeHtml(b.suppliers)}` : ""}`)).join(""))).join("") || '<div class="muted">אין קניות בחודש זה.</div>')}`;
}

function text(rep, title) {
    const t = rep.totals;
    const out = [`*${title}*`, `קניות: ${money(t.purchases)}`, `מכירות: ${money(t.revenue)}`];
    if (t.compared) out.push(`חוסר בספירה: ${money(t.missing)}`, `עודף בספירה: ${money(t.extra)}`);
    const top = biggest(rep.rows);
    if (top.length) out.push("", "*ההפרשים הגדולים*", ...top.map((r) => `${r.name}: ${gapText(r)}. מוערך ${num(r.expected)}, נספר ${num(r.counted)} ${unitWord(r.unit_type)}`));
    if (rep.processed) out.push("", "*מועבד שנספר*", ...rep.processed.rows.map((x) => `${x.name}: ${num(x.qty)} ${x.unit}${x.expected != null ? `. מוערך ${num(x.expected)}` : ""}`));
    if (rep.sold.length) out.push("", "*מה נמכר*", ...rep.sold.map((s) => `${s.name}: ${num(s.qty)}`));
    if (rep.bought.length) out.push("", "*מה נקנה*", ...rep.bought.map((b) => `${b.name}: ${num(b.qty)} ${unitWord(b.unit_type)}, ${money(b.sum)}`));
    return out.join("\n");
}

const htmlFile = (rep, title) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font-family:Arial,"Segoe UI",sans-serif;max-width:720px;margin:auto;padding:14px;--danger:#b3261e;--ok:#1b7a3d}.card{border:1px solid #ccc;border-radius:10px;padding:10px;margin:8px 0}.card-row{display:flex;justify-content:space-between;padding:3px 0}.muted{color:#666;font-size:13px}summary{padding:4px 0}</style></head><body><h1>${escapeHtml(title)}</h1>${body(rep, true)}</body></html>`;

export function openStockReport() {
    const ov = openModal(`<h2>📊 דוח מלאי חודשי</h2>
        <div class="field"><label>חודש</label><input type="month" id="sr-month" value="${thisMonth()}"></div>
        <div id="sr-out"></div>
        <div class="btn-row" style="flex-wrap:wrap;"><button type="button" class="btn btn-secondary" id="sr-wa">💬 וואטסאפ</button><button type="button" class="btn btn-secondary" id="sr-mail">✉️ מייל</button><button type="button" class="btn btn-secondary" id="sr-file">📎 שליחת קובץ</button><button type="button" class="btn btn-secondary" id="sr-drive">☁️ שמירה בדרייב</button></div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="sr-close">סגירה</button></div>`, { page: true });
    const q = (s) => ov.querySelector(s);
    let rep = null, month = q("#sr-month").value;
    const title = () => `דוח מלאי ${month.split("-").reverse().join("/")} - ${displayName(activeRestaurant())}`;
    const fileName = () => `${title().replace(/[\\/]/g, "-")}.html`;
    const blob = () => new Blob([htmlFile(rep, title())], { type: "text/html;charset=utf-8" });
    async function draw() {
        month = q("#sr-month").value || thisMonth();
        rep = null;
        q("#sr-out").innerHTML = '<div class="muted">מחשב...</div>';
        try {
            rep = await loadStockReport(month);
            q("#sr-out").innerHTML = body(rep, false);
        } catch (e) { q("#sr-out").innerHTML = `<div class="error-msg" style="display:block;">${escapeHtml(e.message)}</div>`; }
    }
    q("#sr-month").onchange = draw;
    q("#sr-close").onclick = closeModal;
    q("#sr-wa").onclick = () => { if (rep && !window.open(whatsappUrl(text(rep, title())), "_blank", "noopener")) toast("הדפדפן חסם את פתיחת הדף. יש לאפשר חלונות קופצים לאתר ולנסות שוב."); };
    q("#sr-mail").onclick = () => { if (rep) window.location.href = mailtoUrl("", title(), text(rep, title())); };
    q("#sr-file").onclick = async () => {
        if (!rep) return;
        const file = new File([blob()], fileName(), { type: "text/html" });
        try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: title() }); return; }
        } catch (e) { if (e && e.name === "AbortError") return; }
        const url = URL.createObjectURL(file);
        const a = document.createElement("a"); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        toast("הקובץ נשמר במכשיר");
    };
    q("#sr-drive").onclick = async () => {
        if (!rep) return;
        try {
            const { saveReportToDrive } = await import("../cloud/cloudGlue.js");
            await saveReportToDrive({ folder: "דוחות מלאי", sub: [month], name: fileName(), blob: blob() });
            toast(`נשמר בדרייב בתיקיית דוחות מלאי, ${month}`);
        } catch (e) { toast(e && e.message ? e.message : "השמירה בדרייב נכשלה"); }
    };
    draw();
}
