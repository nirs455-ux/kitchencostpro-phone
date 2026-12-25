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
import { dbGetAll } from "../db.js";
import { prepGrams } from "../prepStock.js";
import { unitGrams, miseQtyText } from "../miseStock.js";
import { buildMiseStock } from "../repo/miseRepo.js";
import { addPrepLine, setTrayWeight, deleteSalesLine, loadSalesCtx } from "../repo/salesRepo.js";
import { explodeSale } from "../salesCalc.js";
import { buildInventoryView } from "../repo/inventoryRepo.js";
import { FILE_ACCEPT } from "../filePrep.js";
import { groupsEl, orderCategories } from "./listKit.js";
import { pickGrouped, NO_CAT } from "./groupPicker.js";

let currentId = null;
const openCats = new Set(); // קטגוריות פתוחות ברשימה (נשמר בין ציורים)
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export async function renderPrepLists(container, onBack) {
    const today = todayIso();
    const lists = (await getPrepLists()).map((l) => rollDay(l, today));
    let list = lists.find((l) => l.id === currentId) || lists[0] || null;
    currentId = list ? list.id : null;
    const save = () => savePrepLists(lists);
    const redraw = () => renderPrepLists(container, onBack);
    await save();
    const recipes = (await dbGetAll("recipes")).filter((r) => r.status !== "draft" && Number(r.final_weight) > 0).sort((a, b) => a.name.localeCompare(b.name, "he"));
    const recipeById = new Map(recipes.map((r) => [r.id, r]));
    const stock = new Map((await buildMiseStock()).map((r) => [r.id, r]));
    // כמה כבר מוכן מהמתכון שהשורה מקושרת אליו
    // משימה ששמה זהה לשם של מתכון מתקשרת לבד, אלא אם בחרו "ללא קישור"
    let linked = false;
    for (const l of lists) for (const i of l.items) {
        if (i.recipe_id || i.no_link || i.done) continue;
        const r = recipes.find((x) => x.name.trim() === String(i.label).trim());
        if (r) { i.recipe_id = r.id; linked = true; }
    }
    if (linked) await save();
    const catOf = (i) => (recipeById.has(i.recipe_id) ? recipeById.get(i.recipe_id).category : i.category) || NO_CAT;
    const allCats = () => orderCategories([...recipes.map((r) => r.category || NO_CAT), ...lists.flatMap((l) => l.items.map(catOf))]);
    const have = (id) => miseQtyText(stock.get(id) || { unitG: unitGrams(recipeById.get(id)), grams: 0 });
    const qtyHint = (id) => (!recipeById.has(id) ? "כמות" : unitGrams(recipeById.get(id)) ? "יחידות" : 'ק"ג');

    const addList = async () => {
        const l = { id: newId(), name: lists.length ? `הכנות ${lists.length + 1}` : "הכנות", day: today, items: [] };
        lists.push(l);
        currentId = l.id;
        await save();
        await redraw();
    };

    container.innerHTML = `
        ${onBack ? '<button type="button" class="btn btn-secondary btn-small" id="pl-back">→ חזרה</button>' : ""}
        <div class="sec-title">רשימות הכנות ${info("רשימה קבועה: בונים פעם אחת. בכל יום חדש סימוני הביצוע מתאפסים והמשימות נשארות. כמות 0 = לא נשלחת היום.")}</div>
        ${list ? `
        <div class="card">
            ${lists.length > 1 ? `<div class="field"><select id="pl-pick" aria-label="רשימה">${lists.map((l) => `<option value="${l.id}"${l.id === list.id ? " selected" : ""}>${escapeHtml(l.name)}</option>`).join("")}</select></div>` : ""}
            <div class="field"><label>שם הרשימה</label><input type="text" id="pl-name" maxlength="40" value="${escapeHtml(list.name)}"></div>
            <div class="btn-row"><button type="button" class="btn btn-secondary btn-small" id="pl-new">＋ רשימה חדשה</button><button type="button" class="btn btn-secondary btn-small" id="pl-del">מחק רשימה</button></div>
        </div>
        <div class="card">
            <button type="button" class="btn btn-secondary btn-block" id="pl-recipe" style="margin-bottom:8px;">＋ הוספה ממתכון</button>
            <div id="pl-items"></div>
            <div class="card-row" style="gap:6px;align-items:center;margin-top:8px;"><input type="text" id="pl-add-label" placeholder="משימה חדשה" style="flex:1;min-width:0;"><input type="text" id="pl-add-qty" placeholder="כמות" style="width:80px;flex:none;"><button type="button" class="btn btn-primary btn-small" id="pl-add">＋</button></div>
            <button type="button" class="btn btn-secondary btn-block" id="pl-import" style="margin-top:8px;">⬆ העלאת רשימה, קובץ, צילום או טקסט</button>
        </div>
        <div class="card">
            <div class="btn-row"><button type="button" class="btn btn-primary btn-small" id="pl-wa">📤 שלח בוואטסאפ</button><select id="pl-lang" class="btn-small" aria-label="שפה">${SHARE_LANG_LIST.map(([c, , n]) => `<option value="${c}">${n}</option>`).join("")}<option value="__other__">אחר...</option></select><input type="text" id="pl-lang-other" class="btn-small" style="display:none;width:9em;" placeholder="שפה" aria-label="שפה"><button type="button" class="btn btn-secondary btn-small" id="pl-print">🖨️ הדפס צ'ק ליסט</button></div>
        </div>
        <div class="card">
            <div class="card-title" style="margin:0 0 6px;">לאחד רשימות?</div>
            <div class="btn-row"><button type="button" class="btn btn-secondary btn-small" id="pl-csv">📊 ייצוא ל-Excel</button><button type="button" class="btn btn-secondary btn-small" id="pl-print-all">🖨️ הדפס הכל</button></div>
        </div>` : `<div class="card"><button type="button" class="btn btn-primary btn-block" id="pl-new">＋ רשימה חדשה</button></div>`}`;

    const $ = (s) => container.querySelector(s);
    if (list) {
        const rowEl = (i, n) => {
            const el = document.createElement("div");
            const on = recipeById.has(i.recipe_id);
            el.style.cssText = `padding:6px 4px;${i.done ? "opacity:.55;" : ""}`;
            el.innerHTML = `<div class="card-row" style="gap:6px;align-items:center;"><input type="checkbox" data-done="${n}" aria-label="בוצע"${i.done ? " checked" : ""} style="width:22px;height:22px;flex:none;"><input type="text" data-label="${n}" aria-label="משימה" value="${escapeHtml(i.label)}" style="flex:1;min-width:0;"><input type="text" data-qty="${n}" aria-label="כמות" value="${escapeHtml(i.qty)}" placeholder="${escapeHtml(qtyHint(i.recipe_id))}" style="width:70px;flex:none;"><button type="button" class="btn btn-small ${on ? "btn-primary" : "btn-secondary"}" data-link="${n}" aria-label="קישור למתכון" style="flex:none;">🔗</button><button type="button" class="btn btn-secondary btn-small" data-rm="${n}" aria-label="מחיקה" style="flex:none;">✕</button></div>${on ? `<div class="muted" style="padding-inline-start:28px;font-size:13px;">יש <b>${escapeHtml(have(i.recipe_id))}</b></div>` : ""}`;
            return el;
        };
        const groups = orderCategories(list.items.map(catOf)).map((c) => {
            const rows = list.items.map((i, n) => [i, n]).filter(([i]) => catOf(i) === c);
            return { key: c, title: c, rows: rows.map(([i, n]) => rowEl(i, n)) };
        });
        $("#pl-items").appendChild(groupsEl(groups, openCats, false, (k) => { if (openCats.has(k)) openCats.delete(k); else openCats.add(k); redraw(); }));
    }
    if (onBack) $("#pl-back").onclick = onBack;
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
    // סימון "בוצע" בשורה שמקושרת למתכון מוריד את חומרי הגלם מהמלאי; ביטול הסימון מחזיר אותם
    container.querySelectorAll("[data-done]").forEach((c) => { c.onchange = async () => {
        const item = list.items[c.dataset.done];
        const recipe = recipeById.get(item.recipe_id);
        if (!c.checked) {
            if (item.log_id) { await deleteSalesLine(item.log_id); delete item.log_id; toast("הוחזר למלאי"); }
        } else if (recipe) {
            const { grams, needTray } = prepGrams(item.qty, recipe.tray_g, unitGrams(recipe));
            if (!grams) {
                c.checked = false;
                toast(needTray ? "יש להזין משקל מגש בקישור למתכון" : unitGrams(recipe) ? "יש להזין כמות ביחידות" : "יש להזין כמות במגשים, בקילו או בגרם");
                return;
            }
            try {
                const before = await buildMiseStock();
                const res = await addPrepLine(recipe.id, grams, today);
                item.log_id = res.id;
                await showPulled(res.line, before);
            } catch (e) { c.checked = false; toast(e.message); return; }
        }
        item.done = c.checked;
        await save();
        await redraw();
    }; });
    container.querySelectorAll("[data-link]").forEach((b) => { b.onclick = () => openLink(list.items[b.dataset.link], recipes, allCats(), async (item) => { openCats.add(catOf(item)); await save(); await redraw(); }); });
    container.querySelectorAll("[data-label]").forEach((c) => { c.onchange = async () => { list.items[c.dataset.label].label = c.value.trim(); await save(); if (recipes.some((r) => r.name.trim() === c.value.trim())) await redraw(); }; });
    container.querySelectorAll("[data-qty]").forEach((c) => { c.onchange = async () => { list.items[c.dataset.qty].qty = c.value.trim(); await save(); }; });
    container.querySelectorAll("[data-rm]").forEach((b) => { b.onclick = async () => { list.items.splice(Number(b.dataset.rm), 1); await save(); await redraw(); }; });
    const append = async (rows) => {
        list.items.push(...rows.map((r) => ({ id: newId(), label: r.label, qty: r.qty, done: false })));
        openCats.add(NO_CAT);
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
    $("#pl-recipe").onclick = async () => {
        const id = await pickGrouped({ title: "הוספה ממתכון", items: recipes.map((r) => ({ id: r.id, name: r.name, cat: r.category, meta: `יש ${have(r.id)}` })) });
        const r = recipeById.get(id);
        if (!r) return;
        list.items.push({ id: newId(), label: r.name, qty: "", done: false, recipe_id: r.id });
        openCats.add(r.category || NO_CAT);
        await save();
        await redraw();
        const box = container.querySelector(`[data-qty="${list.items.length - 1}"]`);
        if (box) box.focus();
    };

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

// בחירת מתכון לשורה חדשה: השורה נוצרת כבר מקושרת
function openRecipePick(recipes, have, pick) {
    const ov = openModal(`<h2>הוספה ממתכון</h2>
        <div class="field"><input type="text" id="plr-q" placeholder="חיפוש מתכון..." aria-label="חיפוש מתכון"></div>
        <div id="plr-list">${recipes.map((r) => `<button type="button" class="btn btn-secondary btn-block" data-r="${r.id}" style="margin-bottom:6px;">${escapeHtml(r.name)} <span class="muted">יש ${escapeHtml(have(r.id))}</span></button>`).join("") || '<div class="hint">אין עדיין מתכונים שמורים.</div>'}</div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="plr-no">ביטול</button></div>`);
    ov.querySelector("#plr-no").onclick = () => closeModal();
    ov.querySelector("#plr-q").oninput = (e) => {
        const s = e.target.value.trim();
        ov.querySelectorAll("[data-r]").forEach((b) => { b.style.display = !s || b.textContent.includes(s) ? "" : "none"; });
    };
    ov.querySelectorAll("[data-r]").forEach((b) => { b.onclick = async () => { closeModal(); await pick(recipes.find((r) => r.id === Number(b.dataset.r))); }; });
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

// כמה נמשך מהמלאי ומה נשאר
async function showPulled(line, miseBefore) {
    const ctx = await loadSalesCtx();
    const units = explodeSale(line, ctx).pantry;
    const stock = new Map((await buildInventoryView()).map((p) => [p.id, p]));
    const unitName = (t) => (t === "weight" ? 'ק"ג' : t === "liter" ? "ליטר" : "יח'");
    const num = (v) => +Number(v).toFixed(2);
    const rows = Object.entries(units).map(([id, q]) => {
        const row = ctx.pantry.get(Number(id));
        if (!row) return "";
        const s = stock.get(row.id);
        const left = !s || !s.last_count_date ? '<span class="muted">לא נספר</span>' : `<span class="${s.theoretical_quantity < 0 ? "tag tag-danger" : ""}">נשאר <b>${num(s.theoretical_quantity)}</b></span>`;
        return `<div class="card-row" style="padding:5px 0;border-bottom:1px solid var(--border,#0001);"><span><b>${escapeHtml(row.name)}</b><br><span class="muted">${num(q)} ${unitName(row.unit_type)}</span></span>${left}</div>`;
    }).join("");
    // מה השתנה במלאי מיז אן פלאס: מה שנוסף, ומה שנלקח ממנו
    const was = new Map(miseBefore.map((r) => [r.id, r.grams]));
    const mise = (await buildMiseStock()).map((r) => {
        const d = Math.round((r.grams - (was.get(r.id) || 0)) * 100) / 100;
        if (!d) return "";
        return `<div class="card-row" style="padding:5px 0;border-bottom:1px solid var(--border,#0001);"><span><b>${escapeHtml(r.name)}</b><br><span class="muted">${d > 0 ? "נוסף" : "ירד"} ${escapeHtml(miseQtyText(r, Math.abs(d)))}</span></span><span>נשאר <b>${escapeHtml(miseQtyText(r))}</b></span></div>`;
    }).join("");
    const ov = openModal(`${mise ? `<h2>מלאי מיז אן פלאס</h2>${mise}` : ""}<h2>נמשך מהמלאי</h2>${rows || '<div class="hint">אין במתכון חומרי גלם שמקושרים למזווה.</div>'}<div class="modal-actions"><button type="button" class="btn btn-primary" id="pl-ok">סגור</button></div>`);
    ov.querySelector("#pl-ok").onclick = () => closeModal();
}

// קישור שורת הכנה למתכון, משקל של מגש אחד, וקטגוריה למשימה בלי מתכון
function openLink(item, recipes, cats, done) {
    const ov = openModal(`<h2>קישור למתכון</h2>
        <div class="field"><label>מתכון</label><button type="button" class="pk-btn" id="pl-rc"></button></div>
        <div class="field" id="pl-cat-wrap"><label>קטגוריה</label><input type="text" id="pl-cat" maxlength="30"><div class="pk-chips" style="flex-wrap:wrap;margin-top:6px;">${cats.map((c) => `<button type="button" class="chip" data-c="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div></div>
        <div class="field" id="pl-tray-wrap"><label>משקל מגש אחד בגרם ${info("שוקלים פעם אחת מגש מוכן. אחר כך כותבים בשורה כמה מגשים. ללא שקילה אפשר לכתוב בקילו.")}</label><input type="text" inputmode="numeric" id="pl-tray"></div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="pl-no">ביטול</button><button type="button" class="btn btn-primary" id="pl-yes">שמור</button></div>`);
    const q = (x) => ov.querySelector(x);
    let id = item.recipe_id || 0;
    const fill = () => {
        const r = recipes.find((x) => x.id === id);
        q("#pl-rc").innerHTML = `<span>${escapeHtml(r ? r.name : "ללא קישור")}</span><i>▾</i>`;
        q("#pl-tray").value = r && r.tray_g ? r.tray_g : "";
        q("#pl-tray-wrap").style.display = r ? "" : "none";
        q("#pl-cat-wrap").style.display = r ? "none" : "";
    };
    q("#pl-cat").value = item.category || "";
    ov.querySelectorAll("[data-c]").forEach((b) => { b.onclick = () => { q("#pl-cat").value = b.dataset.c; }; });
    fill();
    q("#pl-rc").onclick = async () => {
        const v = await pickGrouped({ title: "בחירת מתכון", none: "ללא קישור", items: recipes.map((r) => ({ id: r.id, name: r.name, cat: r.category })) });
        if (v === null) return;
        id = v;
        fill();
    };
    q("#pl-no").onclick = () => closeModal();
    q("#pl-yes").onclick = async () => {
        if (id) {
            item.recipe_id = id;
            delete item.no_link;
            await setTrayWeight(id, Number(String(q("#pl-tray").value).replace(",", ".")) || 0);
        } else {
            delete item.recipe_id;
            item.no_link = true;
            item.category = q("#pl-cat").value.trim();
        }
        closeModal();
        await done(item);
    };
}
