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
import { addPrepLine, addProductPrepLine, getPreps, savePrep, setTrayWeight, deleteSalesLine, loadSalesCtx } from "../repo/salesRepo.js";
import { prepAmount, chefQty, rawPer } from "../misePrep.js";
import { autoLinkOf } from "../prepAutoLink.js";
import { vesselName, DIRECT } from "../containers.js";
import { pickVessel, showVesselChart } from "./vesselPick.js";
import { NON_FOOD_CATEGORIES } from "../constants.js";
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
    // אפשר לקשר שורה ישר למוצר שנקנה במשקל או בליטר
    const products = (await dbGetAll("pantryItems")).filter((p) => !p.parent_id && !NON_FOOD_CATEGORIES.has(p.category) && (p.unit_type === "weight" || p.unit_type === "liter")).sort((a, b) => a.name.localeCompare(b.name, "he"));
    const preps = new Map((await getPreps()).map((p) => [p.id, p]));
    const productById = new Map(products.map((p) => [p.id, p]));
    const prepOf = (i) => { const p = preps.get(i.prep_id); return p && productById.has(p.pantry_id) ? p : null; };
    // מה שהטבח רואה: מגשים יחד עם המשקל או מספר היחידות
    const shownQty = (i) => {
        const p = prepOf(i), r = recipeById.get(i.recipe_id);
        if (p) return chefQty(i.qty, p);
        return r && (r.tray_g || DIRECT[r.vessel]) && !unitGrams(r) ? chefQty(i.qty, { mode: "weight", tray: r.tray_g, vessel: r.vessel }) : String(i.qty || "").trim();
    };
    // כמה כבר מוכן מהמתכון שהשורה מקושרת אליו
    // משימה מתקשרת לבד לפי מה שכתוב בה, אלא אם בחרו "ללא". לא ודאי: שאלת כן/לא בשורה
    let linked = false;
    const asks = new Map();
    for (const l of lists) for (const i of l.items) {
        if (i.recipe_id || i.prep_id || i.no_link || i.done) continue;
        const hit = autoLinkOf(i.label, { recipes, preps: [...preps.values()].filter((p) => productById.has(p.pantry_id)), products });
        if (!hit) continue;
        if (hit.kind === "ask") { if (!i.no_auto) asks.set(i.id, productById.get(hit.id)); continue; }
        if (hit.kind === "recipe") i.recipe_id = hit.id;
        else i.prep_id = hit.kind === "prep" ? hit.id : await newPrep(String(i.label).trim(), hit.id);
        i.auto = true;
        linked = true;
    }
    if (linked) await save();
    // הכנה חדשה ממוצר: בהתחלה בלי ניקוי, ובסימון הראשון שואלים כמה יצא
    async function newPrep(name, pantryId) {
        const prep = { id: newId(), name, pantry_id: pantryId, mode: "weight", before: 1000, after: 1000, tray: null, vessel: null, ask_yield: true };
        await savePrep(prep);
        preps.set(prep.id, prep);
        return prep.id;
    }
    const catOf = (i) => (recipeById.has(i.recipe_id) ? recipeById.get(i.recipe_id).category : prepOf(i) ? productById.get(prepOf(i).pantry_id).category : i.category) || NO_CAT;
    const allCats = () => orderCategories([...recipes.map((r) => r.category || NO_CAT), ...lists.flatMap((l) => l.items.map(catOf))]);
    const have = (id) => miseQtyText(stock.get(id) || { unitG: unitGrams(recipeById.get(id)), grams: 0 });
    const qtyHint = (i) => (DIRECT[(prepOf(i) || recipeById.get(i.recipe_id) || {}).vessel] ? DIRECT[(prepOf(i) || recipeById.get(i.recipe_id)).vessel] : prepOf(i) ? (prepOf(i).vessel ? "כלים" : "מגשים") : !recipeById.has(i.recipe_id) ? "כמות" : unitGrams(recipeById.get(i.recipe_id)) ? "יחידות" : 'ק"ג');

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
            const prep = prepOf(i);
            const on = recipeById.has(i.recipe_id) || !!prep;
            const ready = prep ? miseQtyText(stock.get(prep.id) || { unitG: prep.mode === "unit" ? 1 : 0, grams: 0 }) : on ? have(i.recipe_id) : "";
            const chef = on && shownQty(i) !== String(i.qty || "").trim() ? shownQty(i) : "";
            el.style.cssText = `padding:6px 4px;${i.done ? "opacity:.55;" : ""}`;
            el.innerHTML = `<div class="card-row" style="gap:6px;align-items:center;"><input type="checkbox" data-done="${n}" aria-label="בוצע"${i.done ? " checked" : ""} style="width:22px;height:22px;flex:none;"><input type="text" data-label="${n}" aria-label="משימה" value="${escapeHtml(i.label)}" style="flex:1;min-width:0;"><input type="text" data-qty="${n}" aria-label="כמות" value="${escapeHtml(i.qty)}" placeholder="${escapeHtml(qtyHint(i))}" style="width:70px;flex:none;"><button type="button" class="btn btn-small ${on ? "btn-primary" : "btn-secondary"}" data-link="${n}" aria-label="שיוך" style="flex:none;">🔗</button><button type="button" class="btn btn-secondary btn-small" data-rm="${n}" aria-label="מחיקה" style="flex:none;">✕</button></div>${on ? `<div class="muted" style="padding-inline-start:28px;font-size:13px;">${chef ? `<b>${escapeHtml(chef)}</b> · ` : ""}יש <b>${escapeHtml(ready)}</b>${prep ? ` · <span>מתוך</span> ${escapeHtml(productById.get(prep.pantry_id).name)}` : ""}</div>` : ""}${asks.has(i.id) ? `<div class="card-row" style="padding-inline-start:28px;gap:6px;justify-content:flex-start;align-items:center;font-size:13px;"><span><span>לשייך אל</span> <b>${escapeHtml(asks.get(i.id).name)}</b>?</span><button type="button" class="btn btn-secondary btn-small" data-yes="${n}">כן</button><button type="button" class="btn btn-secondary btn-small" data-no="${n}">לא</button></div>` : ""}`;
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
        } else if (prepOf(item)) {
            let prep = prepOf(item);
            if (prep.ask_yield && String(item.qty).trim()) {
                const byUnit = /יח/.test(item.qty);
                const v = await askNumber("כמה יצא?", byUnit ? "כמה יחידות יוצאות מקילו אחד" : 'מתוך 10 ק"ג, כמה קילו יצאו', !byUnit);
                if (v === null) { c.checked = false; return; }
                prep = { ...prep, ask_yield: false, ...(byUnit ? { mode: "unit", before: 1000, after: v } : v > 0 ? { before: 10000, after: v * 1000 } : {}) };
                await savePrep(prep);
                preps.set(prep.id, prep);
            }
            let { amt, needTray } = prepAmount(item.qty, prep);
            if (needTray) {
                const v = await askNumber("מגש אחד", prep.mode === "unit" ? "כמה יחידות במגש" : "משקל מגש אחד בגרם", false, prep.mode === "unit" ? {} : DIRECT);
                if (v === null) { c.checked = false; return; }
                prep = DIRECT[v] ? { ...prep, vessel: v } : { ...prep, tray: v };
                await savePrep(prep);
                preps.set(prep.id, prep);
                ({ amt, needTray } = prepAmount(item.qty, prep));
            }
            if (!amt) {
                c.checked = false;
                toast(needTray ? "יש להזין גודל מגש בשיוך" : prep.mode === "unit" ? "יש להזין כמות במגשים או ביחידות" : "יש להזין כמות במגשים, בקילו או בגרם");
                return;
            }
            try {
                const before = await buildMiseStock();
                const res = await addProductPrepLine(prep.id, amt, today);
                item.log_id = res.id;
                await showPulled(res.line, before);
            } catch (e) { c.checked = false; toast(e.message); return; }
        } else if (recipe) {
            let { grams, needTray } = prepGrams(item.qty, DIRECT[recipe.vessel] ? 1000 : recipe.tray_g, unitGrams(recipe));
            if (needTray) {
                const v = await askNumber("מגש אחד", "משקל מגש אחד בגרם", false, DIRECT);
                if (v === null) { c.checked = false; return; }
                recipe.vessel = DIRECT[v] ? v : recipe.vessel;
                recipe.tray_g = DIRECT[v] ? null : v;
                await setTrayWeight(recipe.id, recipe.tray_g, recipe.vessel);
                ({ grams, needTray } = prepGrams(item.qty, DIRECT[v] ? 1000 : v, unitGrams(recipe)));
            }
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
    container.querySelectorAll("[data-yes]").forEach((b) => { b.onclick = async () => { const item = list.items[b.dataset.yes]; item.prep_id = await newPrep(String(item.label).trim(), asks.get(item.id).id); await save(); await redraw(); }; });
    container.querySelectorAll("[data-no]").forEach((b) => { b.onclick = async () => { list.items[b.dataset.no].no_auto = true; await save(); await redraw(); }; });
    container.querySelectorAll("[data-link]").forEach((b) => { b.onclick = () => openLink(list.items[b.dataset.link], recipes, products, preps, allCats(), async (item) => { openCats.add(catOf(item)); await save(); await redraw(); }); });
    container.querySelectorAll("[data-label]").forEach((c) => { c.onchange = async () => {
        const item = list.items[c.dataset.label];
        item.label = c.value.trim();
        delete item.no_auto;
        if (item.auto && !item.done) { delete item.recipe_id; delete item.prep_id; delete item.auto; }
        await save();
        await redraw();
    }; });
    container.querySelectorAll("[data-qty]").forEach((c) => { c.onchange = async () => { const item = list.items[c.dataset.qty]; item.qty = c.value.trim(); await save(); if (prepOf(item) || recipeById.has(item.recipe_id)) await redraw(); }; });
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
        const lines = linesToSend(list, shownQty);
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
    $("#pl-print").onclick = () => openPrint(checklistHtml({ title: list.name, date: today }, linesToSend(list, shownQty)));
    // רשימה בלי שורות לשליחה לא נכנסת לקובץ המרוכז
    const groups = () => lists.map((l) => ({ title: l.name, lines: linesToSend(l, shownQty) })).filter((g) => g.lines.length);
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

// שאלה אחת עם מספר. מחזיר את המספר, 0 = דילוג, null = ביטול
function askNumber(title, label, canSkip = false, choices = {}) {
    return new Promise((resolve) => {
        let answer = null;
        const ov = openModal(`<h2>${title}</h2>
            <div class="field"><label>${label}</label><input type="text" inputmode="decimal" id="pla-v"></div>
            ${Object.entries(choices).map(([k, n]) => `<button type="button" class="btn btn-secondary btn-block" data-alt="${k}" style="margin-bottom:6px;"><span>המספר הוא</span> <span>${n}</span></button>`).join("")}
            <div class="modal-actions">${canSkip ? '<button type="button" class="btn btn-secondary" id="pla-skip">דילוג</button>' : '<button type="button" class="btn btn-secondary" id="pla-no">ביטול</button>'}<button type="button" class="btn btn-primary" id="pla-ok">שמירה</button></div>`, { onClose: () => resolve(answer) });
        const done = (v) => { answer = v; closeModal(); };
        ov.querySelector(canSkip ? "#pla-skip" : "#pla-no").onclick = () => done(canSkip ? 0 : null);
        ov.querySelector("#pla-ok").onclick = () => { const v = Number(ov.querySelector("#pla-v").value.trim().replace(",", ".")); if (v > 0) done(v); };
        ov.querySelectorAll("[data-alt]").forEach((b) => { b.onclick = () => done(b.dataset.alt); });
        ov.querySelector("#pla-v").focus();
    });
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

// שיוך שורת הכנה: למתכון, ישר למוצר מהמזווה, או משימה בלבד עם קטגוריה
function openLink(item, recipes, products, preps, cats, done) {
    const cur = preps.get(item.prep_id);
    const num = (v) => Number(String(v).trim().replace(",", ".")) || 0;
    const ov = openModal(`<h2>שיוך</h2>
        <div class="seg" id="pl-kind"><button type="button" data-k="product">מוצר מהמזווה</button><button type="button" data-k="recipe">מתכון</button><button type="button" data-k="none">ללא</button></div>
        <div id="pl-product">
            <div class="field"><label>מוצר</label><button type="button" class="pk-btn" id="pl-pr"></button></div>
            <div class="field"><label>מה נמדד בסוף? ${info("מודדים פעם אחת: שוקלים את המוצר לפני ההכנה, ואחריה שוקלים או סופרים מה יצא.")}</label><div class="seg" id="pl-mode"><button type="button" data-m="weight">משקל</button><button type="button" data-m="unit">יחידות</button></div></div>
            <div class="form-row"><div class="field"><label>לפני, ק"ג</label><input type="text" inputmode="decimal" id="pl-before"></div><div class="field"><label id="pl-after-lb"></label><input type="text" inputmode="decimal" id="pl-after"></div></div>
            <div class="field"><label id="pl-ptray-lb"></label><input type="text" inputmode="decimal" id="pl-ptray"></div>
        </div>
        <div id="pl-recipe-box">
            <div class="field"><label>מתכון</label><button type="button" class="pk-btn" id="pl-rc"></button></div>
            <div class="field" id="pl-tray-wrap"><label><span id="pl-tray-lb">משקל מגש אחד בגרם</span> ${info("שוקלים פעם אחת מגש מוכן. אחר כך כותבים בשורה כמה מגשים. ללא שקילה אפשר לכתוב בקילו.")}</label><input type="text" inputmode="numeric" id="pl-tray"></div>
        </div>
        <div class="field" id="pl-vessel-wrap"><label>כלי</label><button type="button" class="pk-btn" id="pl-vessel"></button><button type="button" class="btn btn-secondary btn-small" id="pl-chart">תרשים גדלים ונפחים</button></div>
        <div class="field" id="pl-cat-wrap"><label>קטגוריה</label><input type="text" id="pl-cat" maxlength="30"><div class="pk-chips" style="flex-wrap:wrap;margin-top:6px;">${cats.map((c) => `<button type="button" class="chip" data-c="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div></div>
        <div class="error-msg" id="pl-err"></div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="pl-no">ביטול</button><button type="button" class="btn btn-primary" id="pl-yes">שמור</button></div>`);
    const q = (x) => ov.querySelector(x);
    let id = item.recipe_id || 0;
    let pid = cur ? cur.pantry_id : (products.find((p) => p.name.trim() === String(item.label).trim()) || {}).id || 0;
    let mode = cur ? cur.mode : "weight";
    let vessel = (cur ? cur.vessel : (recipes.find((x) => x.id === item.recipe_id) || {}).vessel) || "";
    let kind = cur ? "product" : id ? "recipe" : item.no_link ? "none" : "product";
    const unit = () => mode === "unit";
    const fill = () => {
        const r = recipes.find((x) => x.id === id), p = products.find((x) => x.id === pid);
        q("#pl-rc").innerHTML = `<span>${escapeHtml(r ? r.name : "בחירת מתכון")}</span><i>▾</i>`;
        q("#pl-pr").innerHTML = `<span>${escapeHtml(p ? p.name : "בחירת מוצר")}</span><i>▾</i>`;
        q("#pl-after-lb").textContent = unit() ? "אחרי, יחידות" : 'אחרי, ק"ג';
        q("#pl-ptray-lb").textContent = vessel ? (unit() ? "כמה יחידות בכלי" : "משקל כלי מלא אחד בגרם") : unit() ? "כמה יחידות במגש" : "משקל מגש אחד בגרם";
        q("#pl-tray-lb").textContent = vessel ? "משקל כלי מלא אחד בגרם" : "משקל מגש אחד בגרם";
        q("#pl-vessel").innerHTML = `<span>${escapeHtml(DIRECT[vessel] || vesselName(vessel) || "מגש")}</span><i>▾</i>`;
        q("#pl-vessel-wrap").style.display = kind === "product" || (kind === "recipe" && r) ? "" : "none";
        q("#pl-product").style.display = kind === "product" ? "" : "none";
        q("#pl-recipe-box").style.display = kind === "recipe" ? "" : "none";
        q("#pl-tray-wrap").style.display = r && !DIRECT[vessel] ? "" : "none";
        q("#pl-ptray").closest(".field").style.display = DIRECT[vessel] ? "none" : "";
        // בחירת הכלי יושבת ליד שדה המשקל שהיא משנה
        const near = kind === "recipe" ? q("#pl-tray-wrap") : q("#pl-ptray").closest(".field");
        near.parentNode.insertBefore(q("#pl-vessel-wrap"), near);
        q("#pl-cat-wrap").style.display = kind === "none" ? "" : "none";
        ov.querySelectorAll("#pl-kind [data-k]").forEach((b) => b.classList.toggle("active", b.dataset.k === kind));
        ov.querySelectorAll("#pl-mode [data-m]").forEach((b) => b.classList.toggle("active", b.dataset.m === mode));
    };
    const fillPrep = (p) => {
        q("#pl-before").value = p ? +(p.before / 1000).toFixed(3) : "";
        q("#pl-after").value = p ? (p.mode === "unit" ? p.after : +(p.after / 1000).toFixed(3)) : "";
        q("#pl-ptray").value = p && p.tray ? p.tray : "";
    };
    const fillTray = () => { const r = recipes.find((x) => x.id === id); q("#pl-tray").value = r && r.tray_g ? r.tray_g : ""; };
    q("#pl-chart").onclick = showVesselChart;
    q("#pl-vessel").onclick = async () => {
        const v = await pickVessel();
        if (v === null) return;
        vessel = v || ""; ov.__dirty = true; fill();
    };
    q("#pl-cat").value = item.category || "";
    ov.querySelectorAll("[data-c]").forEach((b) => { b.onclick = () => { q("#pl-cat").value = b.dataset.c; }; });
    ov.querySelectorAll("#pl-kind [data-k]").forEach((b) => { b.onclick = () => { kind = b.dataset.k; fill(); }; });
    ov.querySelectorAll("#pl-mode [data-m]").forEach((b) => { b.onclick = () => { if (mode !== b.dataset.m) { mode = b.dataset.m; q("#pl-after").value = ""; q("#pl-ptray").value = ""; } fill(); }; });
    fillPrep(cur); fillTray(); fill();
    q("#pl-rc").onclick = async () => {
        const v = await pickGrouped({ title: "בחירת מתכון", items: recipes.map((r) => ({ id: r.id, name: r.name, cat: r.category })) });
        if (v === null) return;
        id = v; vessel = (recipes.find((x) => x.id === v) || {}).vessel || ""; fillTray(); fill();
    };
    q("#pl-pr").onclick = async () => {
        const v = await pickGrouped({ title: "בחירת מוצר", items: products.map((p) => ({ id: p.id, name: p.name, cat: p.category })) });
        if (v === null) return;
        pid = v; fill();
    };
    const fail = (msg) => { const el = q("#pl-err"); el.textContent = msg; el.style.display = "block"; };
    q("#pl-no").onclick = () => closeModal();
    q("#pl-yes").onclick = async () => {
        if (kind === "recipe") {
            if (!id) return fail("יש לבחור מתכון");
            item.recipe_id = id;
            delete item.prep_id; delete item.no_link;
            await setTrayWeight(id, num(q("#pl-tray").value), vessel);
        } else if (kind === "product") {
            const before = num(q("#pl-before").value) * 1000, after = num(q("#pl-after").value) * (unit() ? 1 : 1000), tray = num(q("#pl-ptray").value);
            if (!pid) return fail("יש לבחור מוצר");
            if (!(before > 0) || !(after > 0)) return fail("יש להזין גם לפני וגם אחרי");
            // אותה הכנה (לפי השם) משמשת את כל השורות ואת המנות
            const name = String(item.label).trim();
            const same = cur || [...preps.values()].find((p) => p.name === name);
            const prep = { id: same ? same.id : newId(), name, pantry_id: pid, mode, before, after, tray: tray > 0 ? tray : null, vessel: vessel || null, ask_yield: false };
            if (!rawPer(prep)) return fail("יש להזין גם לפני וגם אחרי");
            await savePrep(prep);
            item.prep_id = prep.id;
            delete item.recipe_id; delete item.no_link;
        } else {
            delete item.recipe_id; delete item.prep_id;
            item.no_link = true;
            item.category = q("#pl-cat").value.trim();
        }
        delete item.auto;
        closeModal();
        await done(item);
    };
}
