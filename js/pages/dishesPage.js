import { listDishesWithItems, saveDish, deleteDish } from "../repo/dishesRepo.js";
import { dishLineRow, dishLineEligible } from "../yieldKb.js";
import { getLastYields, rememberYield } from "../repo/lineYieldMemory.js";
import { listAllPantryItems } from "../repo/pantryRepo.js";
import { dbGetAll } from "../db.js";
import { dealPrices, withDeal } from "../deals.js";
import { NON_FOOD_CATEGORIES } from "../constants.js";
import { pricePerGram, itemCost as calcItemCost, computeDishPricing, isCountItem, lacksWeight } from "../formulas.js";
import { textToGrams, gramsToKgText, describeQty, qtyWarning, textToCount, countToText, describeCount, countWarning, isGramMode } from "../qty.js";
import { needsWeighing } from "../freeItems.js";
import { bindPickerButton, refreshPickerButton, resetPickerMemory } from "./ingredientPicker.js";
import { attachBulk } from "../bulkSelect.js";
import { matchesDeep, groupsEl, orderCategories } from "./listKit.js";
import { dishCard } from "./dishCard.js";
import { getSetting } from "../repo/settingsRepo.js";
import { renderSalesTab, renderGapTab } from "./salesPage.js";
import { assignAutoSubs, subOf } from "../autoGroups.js";
import { h, openModal, closeModal, confirmDialog, toast, escapeHtml, money, info, busy, attemptClose, markDirty, cur, curLabel } from "../ui.js";
import { suggestedPrice } from "../dishPricing.js";
import { addonOn } from "../addons.js";
import { loadSalesCtx, todayIso, getPreps } from "../repo/salesRepo.js";
import { rawPer } from "../misePrep.js";
import { dishAllergens, weekSales, costChange } from "../dishInfo.js";

async function allSources() {
    const pantry = (await listAllPantryItems()).filter((it) => !NON_FOOD_CATEGORIES.has(it.category));
    const topLevel = pantry.filter((it) => !it.parent_id).sort((a, b) => a.category.localeCompare(b.category, "he") || a.name.localeCompare(b.name, "he"));
    const out = [];
    for (const p of topLevel) {
        out.push({ source_type: "pantry", source_id: p.id, name: p.name, indent: false, ppgSource: p, category: p.category, subcategory: p.subcategory || "" });
        for (const c of pantry.filter((it) => it.parent_id === p.id)) {
            out.push({ source_type: "pantry", source_id: c.id, name: c.name, indent: true, ppgSource: c, category: p.category, subcategory: p.subcategory || "" });
        }
    }
    for (const p of await getPreps()) {
        const row = pantry.find((x) => x.id === p.pantry_id);
        if (row && rawPer(p) > 0) out.push({ source_type: "pantry", source_id: row.id, mise_id: p.id, mode: p.mode, raw: rawPer(p), name: p.name, indent: false, ppgSource: row, category: row.category, subcategory: "" });
    }
    const recipes = await dbGetAll("recipes");
    const recipeRows = await dbGetAll("recipeItems");
    for (const r of recipes.sort((a, b) => a.name.localeCompare(b.name, "he"))) {
        const partial = r.status === "draft" || lacksWeight(r); // טיוטה אפשר להוסיף למנה, מסומנת "חלקי"
        out.push({ source_type: "recipe", source_id: r.id, partial, name: `📖 ${r.name}${partial ? ", חלקי" : ""}`, plainName: r.name, indent: false, ppgSource: null, recipeCostPerGram: r.cost_per_gram, unitG: r.yield_units > 0 && r.final_weight > 0 ? r.final_weight / r.yield_units : 0, unweighed: !r.yield_units && !!r.is_auto_weight && needsWeighing(r.method, recipeRows.filter((x) => x.recipe_id === r.id).map((x) => x.ingredient_name)), category: r.category || "מתכונים", subcategory: "" });
    }
    return out;
}

// מוצר חומרי גלם ביחידות בלי משקל: הכמות במנה היא מספר יחידות
const isCountSrc = (src) => !!src && !src.mise_id && src.source_type === "pantry" && isCountItem(src.ppgSource);
const unitGOf = (src) => (!src ? 0 : src.mise_id ? (src.mode === "unit" ? src.raw : 0) : (src.source_type === "recipe" && src.unitG) || 0); // נמדד ביחידות: גרם ליחידה
// מה שנכתב בשורת מיז אן פלאס: גרם מוכן או יחידות
const amtOf = (src, raw) => (unitGOf(src) ? textToCount(raw) : textToGrams(raw)) || 0;
const qtyOf = (src, raw) => (isCountSrc(src) ? textToCount(raw) : src.mise_id ? amtOf(src, raw) * src.raw : unitGOf(src) ? (textToCount(raw) || 0) * unitGOf(src) : textToGrams(raw)) || 0;
function ppgFor(src, lineYield, useDeal, deals) {
    return src.source_type === "recipe" ? src.recipeCostPerGram : pricePerGram(dishLineRow(withDeal(src.ppgSource, useDeal, deals), lineYield));
}
const weightText = (g) => (g >= 1000 ? `${+(g / 1000).toFixed(2)} ק"ג` : `${g < 100 ? +g.toFixed(1) : Math.round(g)} גרם`);

// לשוניות הדף: מנות | מכירות | דוח סטיות
let dishTab = "dishes";
const openDishCats = new Set(); // קטגוריות פתוחות ברשימת המנות
const DISH_CATS = ["ראשונות", "עיקריות", "תוספות", "קינוחים", "שתייה"];
const NO_CAT = "כללי";
const DISH_TABS = [["dishes", "מנות"], ["sales", "מכירות"], ["gap", "דוח סטיות"]];
const segHtml = () => !addonOn("stock") ? "" : `<div class="seg" id="ds-seg">${DISH_TABS.filter(([k]) => k === "dishes" || addonOn("stock")).map(([k, l]) => `<button type="button" data-tab="${k}" class="${k === dishTab ? "active" : ""}">${l}</button>`).join("")}</div>`;
function wireSeg(container) { container.querySelectorAll("#ds-seg [data-tab]").forEach((b) => { b.onclick = () => { dishTab = b.dataset.tab; renderDishesPage(container); }; }); }

export async function renderDishesPage(container) {
    if (dishTab !== "dishes" && !addonOn("stock")) dishTab = "dishes"; // תוספת כבויה
    if (dishTab !== "dishes") {
        container.innerHTML = `${segHtml()}<div id="ds-sub"></div>`;
        wireSeg(container);
        const sub = container.querySelector("#ds-sub");
        if (dishTab === "sales") await renderSalesTab(sub); else await renderGapTab(sub);
        return;
    }
    const dishes = await listDishesWithItems();
    dishes.sort((a, b) => a.name.localeCompare(b.name, "he"));
    let q = "", selecting = false;
    const style = (await getSetting("dish_card_style", "bar")) === "color" ? "color" : "bar";
    container.innerHTML = `${segHtml()}${dishes.length ? `<div class="px-top" style="flex-direction:row;align-items:center;"><input type="search" id="ds-q" placeholder="חיפוש מנה..." autocomplete="off" style="flex:1;min-width:0;"><span id="ds-bulk"></span></div>` : ""}<div id="dishes-list"></div><button class="fab-add" id="btn-add">+</button>`;
    wireSeg(container);
    const list = container.querySelector("#dishes-list");
    if (dishes.length) {
        const slot = container.querySelector("#ds-bulk");
        attachBulk({ host: slot, listEl: list, rowSel: ".px-row", idOf: (r) => r.dataset.bid ?? null, nameOf: (r) => (r.querySelector(".px-name") || {}).textContent, noun: "מנות", remove: async (ids) => { for (const id of ids) await deleteDish(Number(id)); }, refresh: () => renderDishesPage(container) });
        slot.previousElementSibling.style.margin = "0";
    }
    const draw = () => {
        list.innerHTML = "";
        if (!dishes.length) { list.innerHTML = '<div class="empty-state">אין עדיין מנות - יש ללחוץ על + כדי להוסיף.</div>'; return; }
        const shown = dishes.filter((d) => matchesDeep({ name: d.name }, q));
        if (!shown.length) { list.innerHTML = '<div class="empty-state">לא נמצאה מנה תואמת.</div>'; return; }
        const catOf = (d) => d.category || NO_CAT;
        const cats = orderCategories(shown.map(catOf));
        const groups = cats.map((c) => ({ key: c, title: c, rows: shown.filter((d) => catOf(d) === c).map((d) => dishCard(d, style, () => openDishModal(d, container))) }));
        // בחיפוש, בבחירה וכשיש קטגוריה אחת בלבד הכול פתוח
        list.appendChild(groupsEl(groups, openDishCats, !!q || selecting || groups.length === 1, (k) => { if (openDishCats.has(k)) openDishCats.delete(k); else openDishCats.add(k); draw(); }));
    };
    const qEl = container.querySelector("#ds-q");
    if (qEl) qEl.oninput = () => { q = qEl.value; draw(); };
    draw();
    // במצב בחירה כל הקטגוריות פתוחות, כדי ש"בחר הכול" יכלול את כל המנות
    const onBtn = container.querySelector('[data-b="on"]'), offBtn = container.querySelector('[data-b="off"]');
    if (onBtn) onBtn.addEventListener("click", () => { selecting = true; draw(); });
    if (offBtn) offBtn.addEventListener("click", () => { selecting = false; draw(); });
    container.querySelector("#btn-add").onclick = () => openDishModal(null, container);
}

// חלון מדף הבית: מנות שהמחיר שלהן נמוך מהמומלץ לפי המכפיל/היעד. עדכון רק בלחיצה - לכל מנה או לכולן.
export function showUnderpricedDialog(list, onDone) {
    const overlay = openModal(`
        <h2>מנות מתחת למחיר המומלץ ${info("העלות עלתה מאז שנקבע המחיר. המחיר המומלץ מחושב מהמכפיל או מיעד הפודקוסט של המנה. שום מחיר לא משתנה בלי אישור.")}</h2>
        <div id="up-list">${list.map((x, i) => `
            <div class="card-row" data-i="${i}"><span><b>${escapeHtml(x.dish.name)}</b><br><small class="muted">${money(x.current)} ← ${money(x.suggested)}</small></span>
                <button type="button" class="btn btn-secondary" data-up="${i}">עדכן</button></div>`).join("")}</div>
        <div class="modal-actions">
            <button type="button" class="btn btn-primary" id="up-all">עדכן הכל</button>
            <button type="button" class="btn btn-secondary" id="up-close">סגור</button>
        </div>
    `);
    const update = async (x) => {
        const d = x.dish;
        await saveDish(d.id, {
            name: d.name,
            items: d.items.map((it) => ({ source_type: it.source_type, source_id: it.source_id, quantity_g: it.quantity_g, yield_qty: it.yield_qty, line_yield: it.line_yield, use_deal: it.use_deal, mise_id: it.mise_id, mise_amt: it.mise_amt })),
            selling_price: x.suggested * (1 + (Number(d.vat_pct) || 0) / 100),
            vat_pct: d.vat_pct, multiplier: d.multiplier, target_profit_pct: d.target_profit_pct,
        });
    };
    const done = () => { closeModal(); if (onDone) onDone(); };
    overlay.querySelectorAll("[data-up]").forEach((btn) => {
        btn.onclick = busy(async () => {
            const x = list[Number(btn.dataset.up)];
            try { await update(x); } catch (e) { toast(`${x.dish.name}: ${e.message}`); return; }
            overlay.querySelector(`[data-i="${btn.dataset.up}"]`).remove();
            toast("המחיר עודכן");
            if (!overlay.querySelector("[data-up]")) done();
        });
    });
    overlay.querySelector("#up-all").onclick = busy(async () => {
        let ok = 0;
        for (const btn of overlay.querySelectorAll("[data-up]")) {
            const x = list[Number(btn.dataset.up)];
            try { await update(x); ok++; } catch (e) { toast(`${x.dish.name}: ${e.message}`); }
        }
        toast(`עודכנו ${ok} מנות`);
        done();
    });
    overlay.querySelector("#up-close").onclick = done;
}

async function openDishModal(existing, container) {
    resetPickerMemory();
    const sources = await allSources();
    const lastYields = await getLastYields();
    const rowYield = new Map(); // שורה -> { pct, src }: הניצולת שייכת למוצר שנבחר בשורה, והחלפת מוצר מאפסת אותה
    const deals = dealPrices(await dbGetAll("invoices"), await dbGetAll("invoiceItems")); // מחיר לאחר הנחה לפי החשבונית האחרונה
    const infoCtx = await loadSalesCtx(); // לחישוב אלרגנים של המנה
    const salesRows = addonOn("stock") ? await dbGetAll("salesLines") : [];
    const rowDeal = new Map(); // שורה -> מקור: הבחירה שייכת למוצר שנבחר בשורה, והחלפת מוצר מבטלת אותה
    let rowCounter = 0;

    const overlay = openModal(`
        <div class="pg-top"><button type="button" class="pg-back" id="btn-cancel" aria-label="חזרה">→</button>
            <div class="pg-title">${existing ? "עריכת מנה" : "מנה חדשה"}</div>
            ${existing ? '<button type="button" class="pg-del" id="btn-del-dish">מחיקה</button>' : ""}</div>
        <div class="pg-body">
            <div class="field"><label>שם המנה</label><input type="text" id="f-name" value="${existing ? escapeHtml(existing.name) : ""}"></div>
            <div class="field"><label>קטגוריה</label><input type="text" id="f-category" maxlength="30" value="${existing ? escapeHtml(existing.category || "") : ""}"><div class="pk-chips" id="dish-cats" style="flex-wrap:wrap;margin-top:6px;"></div></div>
            <div class="pg-sec">מרכיבים</div>
            <div id="ingredients-box"></div>
            <button type="button" class="pg-add" id="btn-add-row">＋ הוסף מרכיב או מתכון</button>
            <div class="pg-sec">מחיר ורווחיות</div>
            <div class="card-pg">
                <div class="field"><label>מחיר מכירה, ${curLabel()}, לפני מע"מ</label><input type="number" step="any" id="f-price" value="${existing && existing.price_before_vat ? existing.price_before_vat : ""}"></div>
                <div id="price-suggest"></div>
                <div id="pricing-preview"></div>
                <div id="dish-extra"></div>
                <details class="pg-more"><summary>מכפיל, יעד פודקוסט ומע"מ</summary>
                    <div class="form-row">
                        <div class="field"><label>מכפיל עלות</label><input type="number" step="any" id="f-multiplier" placeholder="לדוגמה: 3.5" value="${existing && existing.multiplier ? existing.multiplier : ""}"></div>
                        <div class="field"><label>יעד פודקוסט % ${info("יעד 25% = מכפיל ×4. המחיר למעלה מתמלא כשמזינים מכפיל או יעד. הקלדת מחיר ידנית מנקה אותם. כשהעלות משתנה המחיר לא משתנה מעצמו - מוצע מחיר חדש לאישור.")}</label><input type="number" step="any" id="f-target" placeholder="לדוגמה: 25" value="${existing && existing.target_profit_pct ? existing.target_profit_pct : ""}"></div>
                    </div>
                    <div class="field"><label>מע"מ %</label><input type="number" step="any" id="f-vat" value="${existing ? existing.vat_pct : 18}"></div>
                </details>
            </div>
            <div class="error-msg"></div>
        </div>
        <div class="pg-foot"><div class="hint-warn" id="dish-partial" style="display:none;">העלות חלקית: חסרים רכיבים או משקל סופי. אחוז העלות והרווח אינם מדויקים.</div><div class="pg-sum"><span>עלות המנה</span><b id="cost-display">${cur()}0.00</b></div>
            <div class="pg-sum"><span>פודקוסט</span><b id="fc-display">—</b></div>
            <div class="pg-sum"><span>מחיר כולל מע"מ</span><b id="sell-display">—</b></div>
            <button type="button" class="btn btn-primary btn-block" id="btn-save">שמירת מנה</button></div>
    `, { page: true });
    const delBtn = overlay.querySelector("#btn-del-dish");
    if (delBtn) delBtn.onclick = async () => {
        closeModal();
        if (!(await confirmDialog("למחוק את המנה?"))) return;
        await deleteDish(existing.id);
        toast("נמחק");
        renderDishesPage(container);
    };

    const box = overlay.querySelector("#ingredients-box");
    const usedCats = (await dbGetAll("dishes")).map((d) => d.category).filter(Boolean);
    const catBox = overlay.querySelector("#dish-cats");
    catBox.innerHTML = [...new Set([...DISH_CATS, ...usedCats])].map((c) => `<button type="button" class="chip" data-c="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("");
    catBox.querySelectorAll("[data-c]").forEach((b) => { b.onclick = () => { const el = overlay.querySelector("#f-category"); el.value = b.dataset.c; el.dispatchEvent(new Event("input", { bubbles: true })); }; });

    function addRow(prefill) {
        const id = rowCounter++;
        const selected = prefill ? sources.find((s) => s.source_type === prefill.source_type && s.source_id === prefill.source_id && (s.mise_id || "") === (prefill.mise_id || "")) : null;
        if (selected && prefill && Number(prefill.line_yield) > 0) rowYield.set(String(id), { pct: Number(prefill.line_yield), src: String(sources.indexOf(selected)) });
        if (selected && prefill && prefill.use_deal) rowDeal.set(String(id), String(sources.indexOf(selected)));
        const row = h(`
            <div class="item-row-inputs" id="dish-row-${id}">
                <div class="top-line">
                    <button type="button" class="pick-btn" id="dish-pick-${id}" style="flex:2;">בחר מרכיב...</button>
                    <select id="dish-source-${id}" style="display:none;">
                        <option value="">בחר מרכיב/מתכון...</option>
                        ${sources.map((s, i) => `<option value="${i}" ${selected && sources[i] === selected ? "selected" : ""}>${s.indent ? "↳ " : ""}${escapeHtml(s.name)}</option>`).join("")}
                    </select>
                    <input type="text" inputmode="decimal" id="dish-qty-${id}" placeholder="${isGramMode() ? "גרם" : 'ק"ג'}" style="width:80px;" value="${prefill ? (selected && selected.mise_id ? (unitGOf(selected) ? countToText(prefill.mise_amt) : gramsToKgText(prefill.mise_amt)) : selected && isCountSrc(selected) ? countToText(prefill.quantity_g) : unitGOf(selected) ? countToText(Math.round((prefill.yield_qty || prefill.quantity_g / selected.unitG) * 100) / 100) : gramsToKgText(prefill.quantity_g)) : ""}">
                    <button type="button" class="remove-row-btn" data-remove="${id}" aria-label="הסר שורה">✕</button>
                </div>
                <div class="line-total" id="dish-line-${id}"></div>
                <button type="button" class="chip" id="dish-prep-${id}" style="display:none;margin:2px 0;"></button> <button type="button" class="chip" id="dish-last-${id}" style="display:none;margin:2px 0;"></button> <button type="button" class="chip" id="dish-deal-${id}" style="display:none;margin:2px 0;"></button><div class="hint" id="dish-ng-${id}" style="display:none;margin:2px 0;"></div>
                <div id="dish-wbox-${id}" style="display:none;background:var(--accent-soft);color:var(--text);border-radius:8px;padding:8px;margin:4px 0;"><div class="hint" style="margin:0 0 6px;">הכמות בשורה היא המשקל אחרי ניקוי. העלות מחושבת לפי מחיר הקנייה, והאחוז נשמר בשורה.</div><div class="form-row"><div class="field"><label>ניצולת באחוזים</label><input type="text" inputmode="decimal" id="dish-wp-${id}"></div></div><div class="hint" style="margin:0 0 4px;">או משקל המוצר לפני ואחרי ניקוי, בגרמים</div><div class="form-row"><div class="field"><label>לפני</label><input type="text" inputmode="decimal" id="dish-wb-${id}"></div><div class="field"><label>אחרי</label><input type="text" inputmode="decimal" id="dish-wa-${id}"></div></div><div class="error-msg" id="dish-we-${id}"></div><div style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="btn btn-primary btn-small" id="dish-ws-${id}">שמירה</button><button type="button" class="btn btn-secondary btn-small" id="dish-wn-${id}">ללא ניצולת בשורה זו</button></div></div>
                <div class="hint" id="dish-echo-${id}" style="margin:2px 0;"></div>
            </div>
        `);
        box.appendChild(row);
        bindPickerButton({
            button: row.querySelector(`#dish-pick-${id}`), select: row.querySelector(`#dish-source-${id}`), title: "בחר מרכיב או מתכון", keyOf: (it) => String(it.id),
            tabs: [{ key: "recipe", label: "מתכונים" }, ...(sources.some((s) => s.mise_id) ? [{ key: "mise", label: "מיז אן פלאס" }] : []), { key: "pantry", label: "מזווה" }],
            getItems: () => {
                const hintOf = (s) => (s.mise_id ? (s.mode === "unit" ? `${money(pricePerGram(dishLineRow(s.ppgSource, null)) * s.raw)} / יחידה` : `${money(pricePerGram(dishLineRow(s.ppgSource, null)) * s.raw * 1000)} / ק"ג`) : s.source_type === "recipe" ? (s.unitG ? `${money(s.recipeCostPerGram * s.unitG)} / יחידה` : `${money(s.recipeCostPerGram * 1000)} / ק"ג`) : `${money(s.ppgSource.price)} / ${s.ppgSource.unit_type === "unit" ? "יחידה" : s.ppgSource.unit_type === "liter" ? "ליטר" : 'ק"ג'}`);
                const out = [];
                assignAutoSubs(sources.filter((s) => s.source_type === "pantry" && !s.indent && !s.mise_id).map((s) => s.ppgSource));
                const subFor = (s) => (s.source_type === "pantry" && !s.mise_id && s.ppgSource ? subOf(s.indent ? sources.find((p) => p.source_type === "pantry" && !p.indent && !p.mise_id && p.ppgSource.id === s.ppgSource.parent_id)?.ppgSource : s.ppgSource) : s.subcategory);
                sources.forEach((s, i) => {
                    const node = { key: `d${i}`, id: i, tab: s.mise_id ? "mise" : s.source_type, name: s.plainName || s.name, category: s.category, subcategory: subFor(s), hint: hintOf(s) };
                    if (s.indent && out.length) { (out[out.length - 1].children = out[out.length - 1].children || []).push(node); } else out.push(node);
                });
                return out;
            },
        });
        row.querySelector(`#dish-source-${id}`).addEventListener("change", recalc);
        row.querySelector(`#dish-qty-${id}`).addEventListener("input", recalc);
        row.querySelector("[data-remove]").onclick = () => { row.remove(); rowYield.delete(String(id)); rowDeal.delete(String(id)); recalc(); };
        row.querySelector(`#dish-deal-${id}`).onclick = () => {
            const key = String(id);
            if (rowDeal.has(key)) rowDeal.delete(key); else rowDeal.set(key, row.querySelector(`#dish-source-${id}`).value);
            markDirty(overlay);
            recalc();
        };
        bindYield(row, String(id));
    }

    function bindYield(row, id) {
        const q = (p) => row.querySelector(`#dish-${p}-${id}`);
        const wbox = q("wbox"), err = q("we");
        const num = (p) => { const t = String(q(p).value || "").trim().replace(",", "."); return t === "" ? null : Number(t); };
        const fail = (msg) => { err.textContent = msg; err.style.display = "block"; };
        const apply = (pct) => { rowYield.set(id, { pct, src: q("source").value }); wbox.style.display = "none"; markDirty(overlay); recalc(); };
        q("prep").onclick = () => {
            if (wbox.style.display !== "none") { wbox.style.display = "none"; return; }
            const y = rowYield.get(id);
            q("wp").value = y ? String(+y.pct.toFixed(1)) : "";
            q("wb").value = ""; q("wa").value = ""; err.style.display = "none";
            wbox.style.display = "";
        };
        q("last").onclick = () => { const src = sources[q("source").value]; if (src && lastYields[src.source_id]) apply(Number(lastYields[src.source_id])); };
        q("wp").addEventListener("input", () => { q("wb").value = ""; q("wa").value = ""; });
        ["wb", "wa"].forEach((p) => q(p).addEventListener("input", () => { q("wp").value = ""; }));
        q("wn").onclick = () => { rowYield.delete(id); wbox.style.display = "none"; markDirty(overlay); recalc(); };
        q("ws").onclick = async () => {
            const src = sources[q("source").value];
            if (!src) return;
            const before = num("wb"), after = num("wa"), pct = num("wp");
            let y;
            if (before != null || after != null) {
                if (!(before > 0) || !(after > 0)) return fail("יש להזין גם משקל לפני וגם משקל אחרי");
                if (after >= before) return fail("המשקל אחרי חייב להיות קטן מהמשקל לפני");
                y = Math.round((after / before) * 10000) / 100;
            } else {
                if (!(pct > 0 && pct < 100)) return fail("יש להזין ניצולת באחוזים, בין 0 ל-100");
                y = Math.round(pct * 100) / 100;
            }
            apply(y);
            await rememberYield(lastYields, src.source_id, y);
        };
    }

    // source === "pricing": המשתמש שינה מכפיל/יעד - רק אז המחיר מתמלא. בפתיחה או בשינוי מרכיבים המחיר השמור נשאר ומוצע מחיר חדש.
    function recalc(source) {
        let total = 0;
        box.querySelectorAll(".item-row-inputs").forEach((row) => {
            const id = row.id.replace("dish-row-", "");
            const idx = overlay.querySelector(`#dish-source-${id}`).value;
            const rawText = overlay.querySelector(`#dish-qty-${id}`).value;
            const unitG = idx !== "" ? unitGOf(sources[idx]) : 0;
            const countSrc = idx !== "" && (isCountSrc(sources[idx]) || unitG > 0);
            overlay.querySelector(`#dish-qty-${id}`).placeholder = countSrc ? "יחידות" : isGramMode() ? "גרם" : 'ק"ג';
            const qty = idx !== "" ? qtyOf(sources[idx], rawText) : textToGrams(rawText) || 0;
            const lineEl = overlay.querySelector(`#dish-line-${id}`);
            refreshPickerButton(overlay.querySelector(`#dish-pick-${id}`), overlay.querySelector(`#dish-source-${id}`));
            const echoEl = overlay.querySelector(`#dish-echo-${id}`);
            const warn = countSrc ? countWarning(rawText) : qtyWarning(rawText);
            echoEl.innerHTML = warn ? `<span style="color:var(--danger);">${escapeHtml(warn)}</span>` : escapeHtml(countSrc ? describeCount(rawText) : describeQty(rawText));
            let ly = rowYield.get(id);
            if (ly && ly.src !== idx) { rowYield.delete(id); ly = null; }
            const picked = idx !== "" ? sources[idx] : null;
            const elig = !!(picked && !picked.mise_id && picked.source_type === "pantry" && dishLineEligible(picked.ppgSource));
            const prepEl = overlay.querySelector(`#dish-prep-${id}`);
            prepEl.style.display = elig ? "" : "none";
            prepEl.textContent = ly ? `ניצולת ${+ly.pct.toFixed(1)}%` : "ניצולת";
            const last = elig && !ly ? Number(lastYields[picked.source_id]) : 0;
            const lastEl = overlay.querySelector(`#dish-last-${id}`);
            lastEl.style.display = last > 0 ? "" : "none";
            if (last > 0) lastEl.textContent = `פעם אחרונה: ${+last.toFixed(1)}%`;
            if (!elig) overlay.querySelector(`#dish-wbox-${id}`).style.display = "none";
            const ngEl = overlay.querySelector(`#dish-ng-${id}`);
            const showNet = !!(elig && ly && qty > 0);
            ngEl.style.display = showNet ? "" : "none";
            if (showNet) ngEl.textContent = `נטו ${weightText(qty)}, ברוטו ${weightText(qty / (ly.pct / 100))}`;
            // מחיר לאחר הנחה: מוצג רק למוצר שבחשבונית האחרונה שלו היה מבצע
            if (rowDeal.has(id) && rowDeal.get(id) !== idx) rowDeal.delete(id);
            const dealEl = overlay.querySelector(`#dish-deal-${id}`);
            const dealPrice = picked && picked.source_type === "pantry" ? deals.get(picked.source_id) : 0;
            const showDeal = dealPrice > 0 && dealPrice < Number(picked.ppgSource.price);
            dealEl.style.display = showDeal ? "" : "none";
            dealEl.classList.toggle("active", showDeal && rowDeal.has(id));
            dealEl.setAttribute("aria-pressed", String(showDeal && rowDeal.has(id)));
            if (showDeal) dealEl.textContent = `מחיר לאחר הנחה ${cur()}${dealPrice.toFixed(2)}`;
            if (idx !== "" && qty > 0) {
                const src = sources[idx];
                const cost = calcItemCost(ppgFor(src, ly ? ly.pct : null, rowDeal.has(id), deals), qty);
                lineEl.textContent = money(cost) + (src.unweighed ? ", המשקל לא נשקל" : "");
                total += cost;
            } else {
                lineEl.textContent = "";
            }
        });
        overlay.querySelector("#cost-display").textContent = money(total);
        overlay.querySelector("#dish-partial").style.display = [...box.querySelectorAll('select[id^="dish-source-"]')].some((s) => s.value !== "" && sources[s.value] && sources[s.value].partial) ? "" : "none";

        // מחיר לפני מע"מ מהמכפיל או מהיעד (עדיפות למכפיל)
        const sug = suggestedPrice(total, overlay.querySelector("#f-multiplier").value, overlay.querySelector("#f-target").value);
        if (source === "pricing" && sug !== null) overlay.querySelector("#f-price").value = sug.toFixed(2);
        const sugEl = overlay.querySelector("#price-suggest");
        const typed = parseFloat(overlay.querySelector("#f-price").value) || 0;
        if (sug !== null && Math.abs(sug - typed) >= 0.01) {
            sugEl.innerHTML = `<div class="tint-row ${sug > typed ? "warn" : "ok"}"><span class="tr-text">לפי המכפיל/היעד המחיר המומלץ: ${money(sug)}</span><button type="button" class="tr-btn" id="btn-apply-suggest">עדכן</button></div>`;
            sugEl.querySelector("#btn-apply-suggest").onclick = () => { overlay.querySelector("#f-price").value = sug.toFixed(2); markDirty(overlay); recalc(); };
        } else {
            sugEl.innerHTML = "";
        }

        const priceBeforeVat = parseFloat(overlay.querySelector("#f-price").value) || 0;
        const vatPct = parseFloat(overlay.querySelector("#f-vat").value) || 0;
        const sellingPrice = priceBeforeVat * (1 + vatPct / 100);
        const preview = overlay.querySelector("#pricing-preview");
        const fc = overlay.querySelector("#fc-display"); // בפס שתמיד רואים. עלות חלקית או בלי מחיר: אין מספר
        fc.textContent = "—"; fc.style.color = "";
        if (priceBeforeVat > 0) {
            const r = computeDishPricing(total, sellingPrice, vatPct);
            const tone = r.food_cost_pct > 33 ? "var(--danger)" : r.food_cost_pct > 30 ? "var(--warn-border)" : "var(--ok)";
            preview.innerHTML = `
                <div class="pr-box">
                    <div class="pr-row"><span>מחיר לפני מע"מ</span><b>${money(priceBeforeVat)}</b></div>
                    <div class="pr-row"><span>מע"מ, ${+vatPct.toFixed(1)}%</span><b>${money(sellingPrice - priceBeforeVat)}</b></div>
                    <div class="pr-row pr-big"><span>מחיר מכירה כולל מע"מ</span><b>${money(sellingPrice)}</b></div>
                    <div class="pr-row"><span>עלות המנה</span><b>${money(total)}</b></div>
                    <div class="pr-row"><span>רווח, לפני מע"מ</span><b>${money(r.profit_amount)} · ${r.profit_pct.toFixed(1)}%</b></div>
                    <div class="gauge"><i style="width:${Math.min(100, Math.max(2, r.food_cost_pct)).toFixed(0)}%;background:${tone};"></i></div>
                    <div class="pr-row"><span>פודקוסט</span><b style="color:${tone};">${r.food_cost_pct.toFixed(1)}%</b></div>
                </div>
            `;
            const sd = overlay.querySelector("#sell-display");
            if (sd) sd.textContent = money(sellingPrice);
            if (overlay.querySelector("#dish-partial").style.display === "none" && total > 0) { fc.textContent = `${r.food_cost_pct.toFixed(1)}%`; fc.style.color = tone; }
        } else {
            preview.innerHTML = `<div class="card-row"><span class="muted">יש להזין מחיר, ידנית או דרך מכפיל/יעד למעלה, כדי לראות רווחיות</span></div>`;
            const sd = overlay.querySelector("#sell-display");
            if (sd) sd.textContent = "—";
        }
        drawExtra(total, priceBeforeVat);
        return total;
    }

    // אלרגנים של המנה, מכירות השבוע האחרון ושינוי עלות. שורה מופיעה רק כשיש לה מה להראות
    function drawExtra(total, priceBeforeVat) {
        const el = overlay.querySelector("#dish-extra");
        if (!el) return;
        const chosen = [...box.querySelectorAll('select[id^="dish-source-"]')].map((s) => sources[s.value]).filter(Boolean).map((s) => ({ source_type: s.source_type, source_id: s.source_id }));
        const lines = [];
        if (chosen.length) {
            const a = dishAllergens(chosen, infoCtx);
            if (a.labels.length) lines.push(`<div style="margin:6px 0;font-size:14px;"><b>מכיל:</b> ${a.labels.map(escapeHtml).join(", ")}</div>`);
            else if (!a.unknown.length) lines.push('<div class="hint" style="margin:6px 0;">לא מכיל אלרגנים מוגדרים</div>');
            if (a.unknown.length) lines.push(`<div class="hint-warn" style="margin:6px 0;">לא הוגדרו אלרגנים עבור: ${a.unknown.map(escapeHtml).join(", ")}</div>`);
        }
        if (existing && addonOn("stock")) {
            const w = weekSales(salesRows, existing.id, priceBeforeVat, total, todayIso());
            if (w) lines.push(`<div class="hint" style="margin:6px 0;">נמכרו בשבוע האחרון: <b>${w.sold}</b>${w.profit != null ? ` · רווח כולל: <b>${money(w.profit)}</b>` : ""}</div>`);
        }
        if (existing) {
            const c = costChange(total, existing.cost_at_save);
            if (c) lines.push(`<div class="hint${c.up ? "-warn" : ""}" style="margin:6px 0;">${c.up ? "העלות עלתה ב-" : "העלות ירדה ב-"}<b>${c.pct}%</b> מאז השמירה האחרונה</div>`);
        }
        el.innerHTML = lines.join("");
    }

    if (existing) {
        for (const it of existing.items) addRow(it);
    } else {
        addRow();
    }
    recalc();
    overlay.querySelector("#btn-add-row").onclick = () => addRow();
    // הקלדת מחיר ידנית: המכפיל והיעד כבר לא מתארים אותו - מתרוקנים (מה ששונה אחרון קובע)
    overlay.querySelector("#f-price").addEventListener("input", () => {
        overlay.querySelector("#f-multiplier").value = "";
        overlay.querySelector("#f-target").value = "";
        recalc();
    });
    overlay.querySelector("#f-vat").addEventListener("input", () => recalc());
    overlay.querySelector("#f-multiplier").addEventListener("input", () => recalc("pricing"));
    overlay.querySelector("#f-target").addEventListener("input", () => recalc("pricing"));

    overlay.querySelector("#btn-cancel").onclick = () => attemptClose(overlay);
    overlay.querySelector("#btn-save").onclick = busy(async () => {
        const items = [];
        box.querySelectorAll(".item-row-inputs").forEach((row) => {
            const id = row.id.replace("dish-row-", "");
            const idx = overlay.querySelector(`#dish-source-${id}`).value;
            const rawQ = overlay.querySelector(`#dish-qty-${id}`).value;
            const qty = (idx !== "" ? qtyOf(sources[idx], rawQ) : textToGrams(rawQ)) || "";
            if (idx !== "" && qty) {
                const src = sources[idx];
                const ly = rowYield.get(id);
                items.push({ source_type: src.source_type, source_id: src.source_id, quantity_g: qty, ...(src.mise_id ? { mise_id: src.mise_id, mise_amt: amtOf(src, rawQ) } : unitGOf(src) ? { yield_qty: textToCount(rawQ) } : {}), ...(ly && ly.src === idx ? { line_yield: ly.pct } : {}), ...(rowDeal.get(id) === idx ? { use_deal: true } : {}) });
            }
        });
        const priceBeforeVat = parseFloat(overlay.querySelector("#f-price").value) || 0;
        const vatPct = parseFloat(overlay.querySelector("#f-vat").value) || 0;
        const data = {
            name: overlay.querySelector("#f-name").value, category: overlay.querySelector("#f-category").value,
            items,
            // הבקאנד מצפה למחיר כולל מע"מ - מחשבים אותו כאן מהמחיר לפני מע"מ שהוזן, כמו בגרסת המחשב
            selling_price: priceBeforeVat * (1 + vatPct / 100),
            vat_pct: vatPct,
            multiplier: overlay.querySelector("#f-multiplier").value,
            target_profit_pct: overlay.querySelector("#f-target").value,
        };
        try {
            await saveDish(existing ? existing.id : null, data);
            closeModal();
            toast("נשמר");
            renderDishesPage(container);
        } catch (e) {
            const el = overlay.querySelector(".error-msg");
            el.textContent = e.message;
            el.style.display = "block";
            el.scrollIntoView({ block: "center" }); // שהסיבה לא תישאר מחוץ למסך
            const nameBox = overlay.querySelector("#f-name");
            if (!nameBox.value.trim()) { nameBox.focus(); nameBox.scrollIntoView({ block: "center" }); } // חסר שם: קופצים לשדה
        }
    });
}
