// רשימות הכנות קבועות (בתוך מיז אן פלאס): בונים פעם אחת, כל יום מעדכנים כמויות ושולחים
import { toast, escapeHtml, info, confirmDialog, openModal, closeModal } from "../ui.js";
import { parseLines, rollDay, linesToSend } from "../prepList.js";
import { getPrepLists, savePrepLists, readPrepFile } from "../repo/prepListRepo.js";
import { checklistText, checklistHtml, checklistSource, translatedChecklistText, allListsHtml, listsCsv } from "../prepChecklist.js";
import { SHARE_LANG_LIST } from "../recipeImage.js";
import { hasForeignText, openWhatsapp } from "../shareLang.js";
import { translateRecipeTexts } from "../repo/translateRepo.js";
import { getSetting, setSetting } from "../repo/settingsRepo.js";
import { getAgentKey } from "../agent.js";
import { whatsappUrl } from "../shareText.js";
import { todayIso } from "../repo/prepPlansRepo.js";
import { FILE_ACCEPT } from "../filePrep.js";

let currentId = null;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export async function renderPrepLists(container, onBack) {
    const today = todayIso();
    const lists = (await getPrepLists()).map((l) => rollDay(l, today));
    let list = lists.find((l) => l.id === currentId) || lists[0] || null;
    currentId = list ? list.id : null;
    const save = () => savePrepLists(lists);
    const redraw = () => renderPrepLists(container, onBack);
    await save();

    const addList = async () => {
        const l = { id: newId(), name: lists.length ? `הכנות ${lists.length + 1}` : "הכנות", day: today, items: [] };
        lists.push(l);
        currentId = l.id;
        await save();
        await redraw();
    };

    container.innerHTML = `
        <button type="button" class="btn btn-secondary btn-small" id="pl-back">→ חזרה</button>
        <div class="sec-title">רשימות הכנות ${info("רשימה קבועה: בונים פעם אחת. בכל יום חדש סימוני הביצוע מתאפסים והמשימות נשארות. כמות 0 = לא נשלחת היום.")}</div>
        ${list ? `
        <div class="card">
            ${lists.length > 1 ? `<div class="field"><select id="pl-pick" aria-label="רשימה">${lists.map((l) => `<option value="${l.id}"${l.id === list.id ? " selected" : ""}>${escapeHtml(l.name)}</option>`).join("")}</select></div>` : ""}
            <div class="field"><label>שם הרשימה</label><input type="text" id="pl-name" maxlength="40" value="${escapeHtml(list.name)}"></div>
            <div class="btn-row"><button type="button" class="btn btn-secondary btn-small" id="pl-new">＋ רשימה חדשה</button><button type="button" class="btn btn-secondary btn-small" id="pl-del">מחק רשימה</button></div>
        </div>
        <div class="card">
            ${list.items.map((i, n) => `<div class="card-row" style="gap:6px;align-items:center;${i.done ? "opacity:.55;" : ""}"><input type="checkbox" data-done="${n}" aria-label="בוצע"${i.done ? " checked" : ""} style="width:22px;height:22px;flex:none;"><input type="text" data-label="${n}" aria-label="משימה" value="${escapeHtml(i.label)}" style="flex:1;min-width:0;"><input type="text" data-qty="${n}" aria-label="כמות" value="${escapeHtml(i.qty)}" placeholder="כמות" style="width:80px;flex:none;"><button type="button" class="btn btn-secondary btn-small" data-rm="${n}">✕</button></div>`).join("")}
            <div class="card-row" style="gap:6px;align-items:center;margin-top:8px;"><input type="text" id="pl-add-label" placeholder="משימה חדשה" style="flex:1;min-width:0;"><input type="text" id="pl-add-qty" placeholder="כמות" style="width:80px;flex:none;"><button type="button" class="btn btn-primary btn-small" id="pl-add">＋</button></div>
            <button type="button" class="btn btn-secondary btn-block" id="pl-import" style="margin-top:8px;">⬆ העלאת רשימה (קובץ, צילום או טקסט)</button>
        </div>
        <div class="card">
            <div class="btn-row"><button type="button" class="btn btn-primary btn-small" id="pl-wa">📤 שלח בוואטסאפ</button><select id="pl-lang" class="btn-small" aria-label="שפה">${SHARE_LANG_LIST.map(([c, , n]) => `<option value="${c}">${n}</option>`).join("")}<option value="__other__">אחר...</option></select><input type="text" id="pl-lang-other" class="btn-small" style="display:none;width:9em;" placeholder="שפה" aria-label="שפה"><button type="button" class="btn btn-secondary btn-small" id="pl-print">🖨️ הדפס צ'ק ליסט</button></div>
        </div>
        <div class="card">
            <div class="card-title" style="margin:0 0 6px;">לאחד רשימות?</div>
            <div class="btn-row"><button type="button" class="btn btn-secondary btn-small" id="pl-csv">📊 ייצוא ל-Excel</button><button type="button" class="btn btn-secondary btn-small" id="pl-print-all">🖨️ הדפס הכל</button></div>
        </div>` : `<div class="card"><button type="button" class="btn btn-primary btn-block" id="pl-new">＋ רשימה חדשה</button></div>`}`;

    const $ = (s) => container.querySelector(s);
    $("#pl-back").onclick = onBack;
    $("#pl-new").onclick = addList;
    if (!list) return;

    const pick = $("#pl-pick");
    if (pick) pick.onchange = async () => { currentId = pick.value; await redraw(); };
    $("#pl-name").onchange = async (e) => { list.name = e.target.value.trim() || list.name; await save(); await redraw(); };
    $("#pl-del").onclick = async () => {
        if (!(await confirmDialog(`למחוק את הרשימה "${escapeHtml(list.name)}"?`))) return;
        lists.splice(lists.indexOf(list), 1);
        currentId = null;
        await save();
        await redraw();
    };
    container.querySelectorAll("[data-done]").forEach((c) => { c.onchange = async () => { list.items[c.dataset.done].done = c.checked; await save(); await redraw(); }; });
    container.querySelectorAll("[data-label]").forEach((c) => { c.onchange = async () => { list.items[c.dataset.label].label = c.value.trim(); await save(); }; });
    container.querySelectorAll("[data-qty]").forEach((c) => { c.onchange = async () => { list.items[c.dataset.qty].qty = c.value.trim(); await save(); }; });
    container.querySelectorAll("[data-rm]").forEach((b) => { b.onclick = async () => { list.items.splice(Number(b.dataset.rm), 1); await save(); await redraw(); }; });
    const append = async (rows) => {
        list.items.push(...rows.map((r) => ({ id: newId(), label: r.label, qty: r.qty, done: false })));
        await save();
        await redraw();
    };
    $("#pl-add").onclick = async () => {
        const label = $("#pl-add-label").value.trim();
        if (!label) return;
        await append([{ label, qty: $("#pl-add-qty").value.trim() }]);
        const next = container.querySelector("#pl-add-label");
        if (next) next.focus();
    };
    $("#pl-import").onclick = () => openImport(append);

    const langSel = $("#pl-lang"), langOther = $("#pl-lang-other");
    const showOther = () => { langOther.style.display = langSel.value === "__other__" ? "" : "none"; };
    getSetting("share_lang", "he").then((v) => { if (v === "__other__" || SHARE_LANG_LIST.some((l) => l[0] === v)) langSel.value = v; showOther(); });
    getSetting("share_lang_other", "").then((v) => { if (v) langOther.value = v; });
    langSel.onchange = () => { setSetting("share_lang", langSel.value); showOther(); };
    langOther.onchange = () => setSetting("share_lang_other", langOther.value.trim());

    const wa = $("#pl-wa");
    wa.onclick = async () => {
        const lines = linesToSend(list);
        if (!lines.length) { toast("הרשימה ריקה"); return; }
        const head = { title: list.name, date: today };
        let text = checklistText(head, lines);
        if (langSel.value !== "he" || hasForeignText([list.name, ...lines.map((l) => l.label)])) {
            const entry = SHARE_LANG_LIST.find((l) => l[0] === langSel.value);
            const langName = entry ? entry[1] : langOther.value.trim();
            if (!langName) { toast("יש להזין את שם השפה"); return; }
            wa.disabled = true;
            toast("Translating...");
            try { text = translatedChecklistText(await translateRecipeTexts(await getAgentKey(), langName, `list_${list.id}`, checklistSource(head, lines)), today, lines); }
            catch (e) { toast(e.message || "התרגום נכשל"); return; }
            finally { wa.disabled = false; }
        }
        if (!openWhatsapp(whatsappUrl(text))) toast("הדפדפן חסם את פתיחת הדף. יש לאפשר חלונות קופצים לאתר ולנסות שוב.");
    };
    const openPrint = (html) => {
        const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
        if (!window.open(url, "_blank")) toast("הדפדפן חסם את פתיחת הדף. יש לאפשר חלונות קופצים לאתר ולנסות שוב.");
        setTimeout(() => URL.revokeObjectURL(url), 120000);
    };
    $("#pl-print").onclick = () => openPrint(checklistHtml({ title: list.name, date: today }, linesToSend(list)));
    // רשימה בלי שורות לשליחה לא נכנסת לקובץ המרוכז
    const groups = () => lists.map((l) => ({ title: l.name, lines: linesToSend(l) })).filter((g) => g.lines.length);
    $("#pl-print-all").onclick = () => {
        const g = groups();
        if (!g.length) { toast("הרשימה ריקה"); return; }
        openPrint(allListsHtml(g, today));
    };
    $("#pl-csv").onclick = () => {
        const g = groups();
        if (!g.length) { toast("הרשימה ריקה"); return; }
        const url = URL.createObjectURL(new Blob([listsCsv(g)], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `הכנות-${today}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
}

// העלאה: קובץ או צילום נקרא לתוך תיבת הטקסט, שם בודקים ומתקנים, ורק אז מוסיפים לרשימה
function openImport(append) {
    const overlay = openModal(`
        <h2>העלאת רשימה</h2>
        <input type="file" id="pli-file" accept="${FILE_ACCEPT}" style="display:none;">
        <button type="button" class="btn btn-secondary btn-block" id="pli-pick">📎 בחר קובץ או צלם</button>
        <div class="field" style="margin-top:8px;"><label>שורה לכל משימה, למשל: חומוס - 3 ק"ג</label><textarea id="pli-text" rows="10"></textarea></div>
        <div class="error-msg"></div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="pli-cancel">ביטול</button><button type="button" class="btn btn-primary" id="pli-ok">הוסף לרשימה</button></div>`);
    const q = (s) => overlay.querySelector(s);
    const fail = (msg) => { const el = q(".error-msg"); el.textContent = msg; el.style.display = msg ? "block" : "none"; };
    q("#pli-cancel").onclick = () => closeModal();
    q("#pli-pick").onclick = () => q("#pli-file").click();
    q("#pli-file").onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        fail("");
        q("#pli-pick").disabled = true;
        toast("קורא את הקובץ...");
        try {
            const rows = await readPrepFile(await getAgentKey(), file);
            const box = q("#pli-text");
            box.value = [box.value.trim(), ...rows.map((r) => (r.qty ? `${r.label} - ${r.qty}` : r.label))].filter(Boolean).join("\n");
        } catch (err) { fail(err.message); }
        finally { q("#pli-pick").disabled = false; e.target.value = ""; }
    };
    q("#pli-ok").onclick = async () => {
        const rows = parseLines(q("#pli-text").value);
        if (!rows.length) { fail("אין משימות להוספה"); return; }
        closeModal();
        await append(rows);
    };
}
