import { dealPrices, withDeal } from "../deals.js";
import { bindUnitChoice } from "../unitChoice.js";
// ספר מתכונים: מתכון נשמר גם כשחסרים רכיבים (טיוטה שאפשר להשלים אחר כך), המסמך המקורי נשמר איתו,
// ויש תצוגת פרטים עם רשימת רכיבים לתווית והצהרת אלרגנים.
import { isWaterName, needsWeighing } from "../freeItems.js";
import { listRecipesWithItems, saveRecipe, deleteRecipe, recipeDishCount, recipeParentCount, listSubRecipeOptions, setRecipeBase, replaceIngredientWithSubRecipe } from "../repo/recipesRepo.js";
import { listAllPantryItems, addPantryItem, setLineYield, setEstimatedYield, setItemAllergens, clearItemAllergens, setEggSize, setPieceWeight, pieceGrams } from "../repo/pantryRepo.js";
import { getLabelNames, setLabelName } from "../repo/labelNamesRepo.js";
import { resolveAllergens, labelNameOf, preparedWord } from "../allergenResolve.js";
import { openStickerModal, openNutritionStickerModal } from "./stickerModal.js";
import { ALLERGENS, allergenLabels } from "../allergens.js";
import { RECIPE_CATEGORIES, NON_FOOD_CATEGORIES, CATEGORY_GROUPS, UNIT_TYPES, UNIT_TYPE_LABELS } from "../constants.js";
import { pricePerGram, itemCost as calcItemCost, effectivePrice, isCountItem } from "../formulas.js";
import { rowForLine, yieldApplies, estimateYield } from "../yieldKb.js";
import { h, openModal, closeModal, confirmDialog, toast, escapeHtml, money, busy, attemptClose, info, cur, curLabel, takeFlag, layerOpened, layerClosed, markDirty } from "../ui.js";
import { openImagePicker } from "../imagePicker.js";
import { scanRecipeImage, scanRecipeBatch, suggestRecipeBase } from "../repo/scanRepo.js";
import { openBatchReview } from "./recipesBatchPage.js";
import { openSplitModal } from "./splitModal.js";
import { sectionsOf } from "../recipeParse.js";
import { getSetting, setSetting } from "../repo/settingsRepo.js";
import { storeUnsaved, readUnsaved, clearUnsaved } from "../unsavedRecipe.js";
import { LINE_YIELD_FLAG } from "../repo/lineYieldMigration.js";
import { getLastYields, rememberYield } from "../repo/lineYieldMemory.js";
import { getAgentKey } from "../agent.js";
import { dbGetAll, dbGet } from "../db.js";
import { buildLabel } from "../recipeLabel.js";
import { suggestBaseHeuristic, computePercentages, scaleToBase, fmtPct } from "../bakers.js";
import { sameWords, conflicts } from "../scanMatch.js";
import { RECIPE_UNIT_GRAMS } from "../recipeParse.js";
import { textToGrams, gramsToKgText, describeQty, qtyWarning, textToCount, countToText, describeCount, countWarning, isGramMode } from "../qty.js";
import { bindPickerButton, refreshPickerButton, resetPickerMemory } from "./ingredientPicker.js";
import { isStaffMode } from "../staff.js";
import { attachBulk } from "../bulkSelect.js";
import { listRow, groupsEl, orderCategories, matchesDeep, normalize } from "./listKit.js";
import { requestNewProductFor } from "./producerPage.js";
import { openNutritionLookup } from "./nutritionModal.js";
import { addonOn } from "../addons.js";
import { getNutritionDb, applyRememberedNutrition } from "../repo/nutritionRepo.js";
import { computeNutrition, perServing, NUTRIENTS } from "../nutrition.js";
import { assignAutoSubs, subOf } from "../autoGroups.js";
import { guessCategory } from "../guessCategory.js";
import { smartMatch } from "../nameMatch.js";
import { crumb } from "../errorLog.js";
import { getRecipeCategories, addRecipeCategory, moveRecipesToCategory, renameRecipeCategory, deleteRecipeCategory, recipeCategoryCounts, FALLBACK_CATEGORY } from "../repo/recipeCategories.js";
import { unitWeightG, juiceInfo, gramsFromJuiceMl, fruitsFromJuiceMl } from "../produceKb.js";
import { factorFor, scaleRecipe, fmtQty, UNITS, convertUnits, convertToGrams, setLearnedDensities, densityFor, densityFromUnitGrams, learnKey } from "../generator.js";
import { recipeEggSummary, eggSummaryText, allocateEggCosts, isEggProduct, eggSizeOf, partGrams, eggBreakdown, EGG_SIZES, EGG_PARTS, EGG_PART_UI } from "../eggs.js";
import { showImageFullscreen } from "../imageUtil.js";
import { whatsappUrl, recipeShareText, recipeShareTextTranslated, categoryShareText, qtyText } from "../shareText.js";
import { recipeImageFiles, methodSteps, qtyTextLang, unitsTextLang, SHARE_LANG_LIST, RTL_CODES, CARD_LABELS } from "../recipeImage.js";
import { translateRecipeTexts } from "../repo/translateRepo.js";
import { langPickerHtml, bindLangPicker, translateForShare, hasForeignText, openWhatsapp } from "../shareLang.js";
import { openLinkModal } from "./linkModal.js";
import { autoLink } from "../repo/linkRepo.js";
import { askMergePriceless } from "./autoLinkModal.js";

let recipeFilter = "all"; // all | ready | draft

async function ingredientSources() {
    const all = (await listAllPantryItems()).filter((it) => !NON_FOOD_CATEGORIES.has(it.category));
    const topLevel = all.filter((it) => !it.parent_id).sort((a, b) => a.category.localeCompare(b.category, "he") || a.name.localeCompare(b.name, "he"));
    const out = [];
    for (const p of topLevel) {
        out.push({ id: p.id, name: p.name, indent: false, item: p });
        for (const c of all.filter((it) => it.parent_id === p.id)) {
            out.push({ id: c.id, name: c.name, indent: true, item: c });
        }
    }
    return out;
}

const UNIT_HE = { g: "גרם", kg: 'ק"ג', ml: 'מ"ל', l: "ליטר", tbsp: "כף", tsp: "כפית", cup: "כוס", pinch: "קורט", unit: "יחידות" };
// כמה גרם זה הכמות שכתובה במסמך (אם אפשר לדעת): יחידות מידה קבועות, או "יחידות" x משקל ליחידה של המוצר שנבחר
function gramsFromOriginal(um, item) {
    if (!um || !(Number(um.quantity) > 0)) return null;
    if (item && (um.unit === "cup" || um.unit === "tbsp" || um.unit === "tsp") && densityFor(item.name)) return Math.round(convertToGrams({ qty: um.quantity, unit: um.unit, name: item.name }).grams * 100) / 100;
    if (um.unit in RECIPE_UNIT_GRAMS) return Math.round(um.quantity * RECIPE_UNIT_GRAMS[um.unit] * 100) / 100;
    if (um.unit === "unit" && item && item.unit_type === "unit" && item.unit_amount) return Math.round(um.quantity * item.unit_amount * 100) / 100;
    if (um.unit === "unit" && (!item || item.unit_type === "weight")) { const w = unitWeightG(um.name); if (w) return Math.round(um.quantity * w * 100) / 100; } // יחידות של מוצר שנמכר במשקל (שיני שום): הערכה לפי השם שנכתב
    return null;
}

// כמות לשורת מתכון בחיבור רכיב למוצר: מוצר ספירה (בלי משקל ליחידה) נשמר ביחידות
export const linkQty = (d, item) => (isCountItem(item) ? (d.unit === "unit" && Number(d.quantity) > 0 ? Number(d.quantity) : null) : gramsFromOriginal(d, item));

// כמות + יחידה כ-HTML: היחידה בתוך span נפרד כדי שהתרגום (כולל מילים קצרות כמו "כף") יתפוס אותה
const originalHtml = (d) => `${d.quantity != null ? escapeHtml(d.quantity) + " " : ""}${d.unit ? `<span>${escapeHtml(UNIT_HE[d.unit] || d.unit)}</span>` : ""}`.trim();
const originalText = (d) => `${d.quantity != null ? d.quantity + " " : ""}${d.unit ? UNIT_HE[d.unit] || d.unit : ""}`.trim();

const rcOpen = new Set(); // קטגוריות מתכונים פתוחות כרגע (מתאפס בכל כניסה לדף)
export function collapseRecipes() { rcOpen.clear(); }

export async function renderRecipesPage(container) {
    if (!isStaffMode()) {
        try {
            const res = await autoLink(linkQty); // מוצרים שנוספו בינתיים (גם מחשבונית) משויכים כאן
            if (res.lines) toast(`שויכו ${res.lines} רכיבים אוטומטית`);
        } catch (e) { /* עזר בלבד */ }
        askMergePriceless(() => renderRecipesPage(container)).catch(() => {}); // גם לחשבוניות שנשמרו קודם
    }
    const recipes = await listRecipesWithItems();
    recipes.sort((a, b) => a.category.localeCompare(b.category, "he") || a.name.localeCompare(b.name, "he"));
    const savedCats = await getRecipeCategories(); // גם קטגוריות ריקות מוצגות, כדי אפשר יהיה להעביר אליהן
    const draftCount = recipes.filter((r) => r.status === "draft").length;
    let q = "";

    container.innerHTML = `
        <div class="btn-row mgr-only"><button class="btn btn-primary" id="btn-scan-recipe">📷 סריקת מתכון, תמונה / קובץ</button><button class="btn btn-secondary" id="btn-write-recipe">✍️ כתיבת מתכון</button>${recipes.length ? '<button class="btn btn-secondary" id="btn-share-cat">💬 שיתוף קטגוריה</button>' : ""}<button class="btn btn-secondary" id="btn-manage-cats">🗂 קטגוריות</button></div>
        ${recipes.length ? `<div class="px-top"><input type="search" id="rc-q" placeholder="חיפוש מתכון..." autocomplete="off"></div>` : ""}
        ${recipes.length ? `<div class="fchips mgr-only">
            <button type="button" class="chip ${recipeFilter === "all" ? "active" : ""}" data-rf="all">הכול ${recipes.length}</button>
            <button type="button" class="chip ${recipeFilter === "ready" ? "active" : ""}" data-rf="ready">מוכנים ${recipes.length - draftCount}</button>
            <button type="button" class="chip ${recipeFilter === "draft" ? "active" : ""}" data-rf="draft">טיוטות ${draftCount}</button></div>` : ""}
        <div id="recipes-list"></div><button class="fab-add mgr-only" id="btn-add" aria-label="הוסף">+</button>`;
    container.querySelectorAll("[data-rf]").forEach((b) => { b.onclick = () => { recipeFilter = b.dataset.rf; renderRecipesPage(container); }; });
    const list = container.querySelector("#recipes-list");
    if (recipes.length) attachBulk({ host: list, listEl: list, rowSel: ".px-row", idOf: (r) => r.dataset.bid ?? null, nameOf: (r) => (r.querySelector(".px-name") || {}).textContent, noun: "מתכונים", remove: async (ids) => { for (const id of ids) await deleteRecipe(Number(id)); }, refresh: () => renderRecipesPage(container),
        move: { label: "העבר לקטגוריה", pick: () => pickRecipeCategory(savedCats), apply: (ids, cat) => moveRecipesToCategory(ids, cat), done: (n, cat) => `הועברו ${n} מתכונים אל ${cat}` } });


    const draw = () => {
        list.innerHTML = "";
        const base = recipes.filter((r) => (isStaffMode() ? r.status !== "draft" : recipeFilter === "all" || (recipeFilter === "draft" ? r.status === "draft" : r.status !== "draft")));
        const shown = base.filter((r) => matchesDeep({ name: r.name, category: r.category }, q));
        if (recipes.length === 0) { list.innerHTML = '<div class="empty-state">אין עדיין מתכונים. יש ללחוץ על +.</div>'; return; }
        if (!shown.length) { list.innerHTML = `<div class="empty-state">${q ? "לא נמצא מתכון תואם." : "אין מתכונים בקטגוריה הזו."}</div>`; return; }
        const searching = !!normalize(q);
        // קטגוריות עם מתכונים קודם, מהרבה לפחות; הריקות בסוף. בתוך אותו מספר: הסדר הרגיל
        const baseOrder = orderCategories(shown.map((r) => r.category));
        const cnt = new Map(baseOrder.map((c) => [c, shown.filter((r) => r.category === c).length]));
        const rank = new Map(baseOrder.map((c, i) => [c, i]));
        const groups = [...baseOrder].sort((a, b) => (cnt.get(b) > 0) - (cnt.get(a) > 0) || cnt.get(b) - cnt.get(a) || rank.get(a) - rank.get(b)).map((cat) => {
            const inCat = shown.filter((r) => r.category === cat);
            return { key: "rc:" + cat, title: cat, ic: "📖", tint: "var(--brand-soft)", count: inCat.length, rows: inCat.map((r) => renderRecipeRow(r, container)) };
        });
        list.appendChild(groupsEl(groups, rcOpen, searching, (k) => { if (rcOpen.has(k)) rcOpen.delete(k); else rcOpen.add(k); draw(); }));
    };
    const qEl = container.querySelector("#rc-q");
    if (qEl) qEl.oninput = () => { q = qEl.value; draw(); };
    draw();
    container.querySelector("#btn-add").onclick = () => openRecipeModal(null, container);
    // ניהול קטגוריות: להוסיף, לשנות שם ולמחוק. "כללי" קבועה. מחיקה מעבירה את המתכונים ל"כללי"
    container.querySelector("#btn-manage-cats").onclick = async () => {
        const draw = async () => {
            const cats = await getRecipeCategories();
            const counts = await recipeCategoryCounts();
            const ov = openModal(`<h2>קטגוריות מתכונים</h2>
                <div class="hint" style="margin-bottom:8px;">מחיקת קטגוריה מעבירה את המתכונים שלה ל"כללי", ואף מתכון לא נמחק.</div>
                <div class="form-row"><div class="field"><input type="text" id="cat-new" maxlength="30" placeholder="קטגוריה חדשה"></div><button type="button" class="btn btn-primary" id="cat-add" style="align-self:flex-end;">הוסף</button></div>
                <div class="error-msg" id="cat-err"></div>
                <div id="cat-list">${cats.map((c) => `<div class="card-row" style="align-items:center;gap:6px;padding:6px 0;"><b style="flex:1;">${escapeHtml(c)}</b><span class="muted">${counts.get(c) || 0}</span>${c === FALLBACK_CATEGORY ? "" : `<button type="button" class="btn btn-secondary btn-small" data-ren="${escapeHtml(c)}">שם</button><button type="button" class="btn btn-danger btn-small" data-del="${escapeHtml(c)}">מחק</button>`}</div>`).join("")}</div>
                <div class="modal-actions"><button type="button" class="btn btn-secondary" id="cat-close">סגור</button></div>`);
            const err = ov.querySelector("#cat-err");
            const fail = (e) => { err.textContent = e.message; err.style.display = "block"; };
            ov.querySelector("#cat-add").onclick = async () => { try { await addRecipeCategory(ov.querySelector("#cat-new").value); await draw(); } catch (e) { fail(e); } };
            ov.querySelectorAll("[data-ren]").forEach((b) => { b.onclick = async () => {
                const nn = window.prompt("שם חדש לקטגוריה:", b.dataset.ren);
                if (nn === null) return;
                try { await renameRecipeCategory(b.dataset.ren, nn); await draw(); } catch (e) { fail(e); }
            }; });
            ov.querySelectorAll("[data-del]").forEach((b) => { b.onclick = async () => {
                const n = counts.get(b.dataset.del) || 0;
                if (!(await confirmDialog(n ? `למחוק את "${escapeHtml(b.dataset.del)}"? ${n} מתכונים יעברו ל"כללי".` : `למחוק את "${escapeHtml(b.dataset.del)}"?`))) { await draw(); return; }
                try { await deleteRecipeCategory(b.dataset.del); await draw(); } catch (e) { fail(e); }
            }; });
            ov.querySelector("#cat-close").onclick = () => { closeModal(); renderRecipesPage(container); };
        };
        await draw();
    };
    const shareCat = container.querySelector("#btn-share-cat");
    if (shareCat) shareCat.onclick = () => {
        const cats = orderCategories(recipes.filter((r) => r.status !== "draft").map((r) => r.category));
        if (!cats.length) { toast("אין מתכונים מוכנים לשיתוף"); return; }
        const ov = openModal(`<h2>שיתוף קטגוריה בוואטסאפ</h2><div class="hint" style="margin-bottom:8px;">נשלחים כל המתכונים המוכנים בקטגוריה, ללא עלויות.</div>
            <div class="pk-chips" style="flex-wrap:wrap;">${cats.map((c) => `<button type="button" class="chip" data-sc="${escapeHtml(c)}">${escapeHtml(c)} (${recipes.filter((r) => r.status !== "draft" && r.category === c).length})</button>`).join("")}</div>
            <div class="btn-row" style="margin-top:10px;">${langPickerHtml("sc")}</div>
            <div class="modal-actions"><button type="button" class="btn btn-secondary" id="sc-close">סגור</button></div>`);
        ov.querySelector("#sc-close").onclick = closeModal;
        const scLang = bindLangPicker(ov, "sc", toast);
        ov.querySelectorAll("[data-sc]").forEach((b) => {
            b.onclick = async () => {
                const c = b.dataset.sc;
                const list = recipes.filter((r) => r.status !== "draft" && r.category === c);
                const head = `*${c}*, ${list.length} מתכונים`;
                const bodies = list.map((r) => "\n──────────\n" + recipeShareText({ ...r, category: "" }));
                const chips = [...ov.querySelectorAll("[data-sc]")];
                const t = await shareDoc(scLang, `cat_${c}`, head, bodies, chips);
                if (t != null && !openWhatsapp(whatsappUrl(t))) toast("הדפדפן חסם את פתיחת הדף. יש לאפשר חלונות קופצים לאתר ולנסות שוב.");
            };
        });
    };
    if (takeFlag("recipe-new") && !isStaffMode()) openRecipeModal(null, container); // נלחץ "מתכון חדש" בבית
    // כתיבת מתכון בטקסט חופשי: אותה קריאה של המערכת כמו בסריקה, על טקסט שהוקלד
    container.querySelector("#btn-write-recipe").onclick = () => {
        const ov = openModal(`<h2>כתיבת מתכון</h2>
            <div class="hint" style="margin-bottom:8px;">יש לכתוב או להדביק מתכון בטקסט חופשי: שם, רכיבים וכמויות, ואם רוצים גם הוראות הכנה. המערכת תפרק אותו לרכיבים ותתאים לחומרי הגלם, ואחר כך יש לבדוק לפני שמירה.</div>
            <div class="field"><textarea id="wr-text" rows="8" style="width:100%;" placeholder="מרק עגבניות, 100 גרם בצל, 50 גרם שום, 2 קילו עגבניות"></textarea></div>
            <div class="modal-actions"><button type="button" class="btn btn-secondary" id="wr-cancel">ביטול</button><button type="button" class="btn btn-primary" id="wr-go">כתיבת מתכון</button></div>`);
        ov.querySelector("#wr-cancel").onclick = closeModal;
        ov.querySelector("#wr-go").onclick = () => {
            const text = ov.querySelector("#wr-text").value.trim();
            if (text.length < 3) { toast("יש להזין את המתכון"); return; }
            closeModal();
            scanRecipeFile(new File([text], "recipe.txt", { type: "text/plain" }), container);
        };
        setTimeout(() => { const t = ov.querySelector("#wr-text"); if (t) t.focus(); }, 50);
    };
    container.querySelector("#btn-scan-recipe").onclick = () => openImagePicker({
        title: "סריקת מתכון",
        hint: "יש לצלם או להעלות מתכון בכל פורמט: תמונה, PDF, Word, Excel, טקסט ועוד. יזוהו שם, מרכיבים וכמויות, ואפשר לבדוק ולתקן לפני שמירה. המסמך המקורי נשמר עם המתכון.",
        onFile: (file) => scanRecipeFile(file, container),
    });
}

// סורק קובץ מתכון מכל סוג (תמונה / PDF / Word / Excel / טקסט...) ופותח טיוטה לבדיקה. משמש גם ל"שתף".
export async function scanRecipeFile(file, container) {
    const apiKey = await getAgentKey();
    crumb(`scan start ${file && file.type} ${file && Math.round(file.size / 1024)}KB`);
    const loading = openModal('<div style="text-align:center;padding:24px;color:#666;">קורא את המתכון...</div>');
    try {
        // קובץ עם הרבה מתכונים: סקירה סגורה וייבוא כטיוטות. תמונה או מתכון אחד ממשיכים בקריאה הרגילה
        let batch = null;
        try {
            batch = await scanRecipeBatch(apiKey, file, (p) => {
                const m = loading.querySelector(".modal");
                if (m) m.innerHTML = `<div style="text-align:center;padding:24px;color:#666;">${p.phase === "titles" ? `נמצאו ${p.total} מתכונים. קורא...` : `נקרא ${p.done} מתוך ${p.total}`}</div>`;
            });
        } catch (e) { crumb("batch scan skipped " + String(e && e.message).slice(0, 60)); }
        if (batch && batch.drafts.length) {
            closeModal();
            openBatchReview(batch, () => renderRecipesPage(container));
            return;
        }
        const draft = await scanRecipeImage(apiKey, file);
        crumb("scan got draft model=" + (draft.model || "?"));
        closeModal();
        await openRecipeModal(null, container, draft); // await: שגיאה בבניית המסך תוצג כשגיאת סריקה ולא תיבלע בשקט
        crumb("scan draft opened");
    } catch (e) {
        crumb("scan error " + String(e && e.message).slice(0, 60));
        const overlay = openModal(`<h2>שגיאה בסריקה</h2><div class="error-msg" style="display:block;">${escapeHtml(e.message)}</div><div class="modal-actions"><button class="btn btn-secondary" id="err-close">סגור</button></div>`);
        overlay.querySelector("#err-close").onclick = closeModal;
    }
}

// בחירת קטגוריה יעד להעברת מתכונים: קיימת (גם ריקה) או חדשה. מחזיר את השם, או null אם בוטל
function pickRecipeCategory(cats) {
    return new Promise((resolve) => {
        const ov = openModal(`<h2>העבר לקטגוריה</h2>
            <div class="pk-chips" style="flex-wrap:wrap;">${cats.map((c) => `<button type="button" class="chip" data-pc="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div>
            <div class="form-row" style="margin-top:10px;"><div class="field"><input type="text" id="pc-new" maxlength="30" placeholder="קטגוריה חדשה"></div><button type="button" class="btn btn-primary" id="pc-add" style="align-self:flex-end;">הוסף</button></div>
            <div class="modal-actions"><button type="button" class="btn btn-secondary" id="pc-cancel">ביטול</button></div>`);
        const done = (v) => { closeModal(); resolve(v); };
        ov.querySelectorAll("[data-pc]").forEach((b) => { b.onclick = () => done(b.dataset.pc); });
        ov.querySelector("#pc-add").onclick = () => { const v = ov.querySelector("#pc-new").value.replace(/\s+/g, " ").trim(); if (v) done(v); };
        ov.querySelector("#pc-cancel").onclick = () => done(null);
    });
}

function renderRecipeRow(r, container) {
    const missing = (r.draft_ingredients || []).length;
    const isDraft = r.status === "draft";
    const meta = `${r.direct_items.length} מרכיבים${missing ? ` · <span class="tag tag-warn">טיוטה, חסרים ${missing}</span>` : ""}${(r.price_missing_names || []).length ? ' · <span class="tag tag-warn">ממתין למחיר</span>' : ""}${!(r.final_weight > 0) && r.total_cost > 0 ? ' · <span class="tag tag-warn">חסר משקל סופי</span>' : ""}${r.source_file ? " · 📎" : ""}${r.final_weight > 0 ? " · " + r.final_weight.toFixed(0) + " גרם" : ""}`;
    const end = `<span class="cost-only">${isDraft || (r.price_missing_names || []).length ? "חלקי " : ""}${money(r.total_cost)}<small>עלות מתכון</small></span>`;
    return listRow({ id: r.id, ic: isDraft ? "📝" : "📖", tint: isDraft ? "var(--warn-soft)" : "var(--brand-soft)", name: r.name, meta, end, onClick: () => openRecipeDetails(r, container) });
}

// ---------- פרטי מתכון: רכיבים, עלות, הוראות, מסמך מקורי, ורשימת רכיבים לתווית ----------
// הדפסת מתכון מלא: רכיבים וכמויות (ללא עלויות) והוראות הכנה
function printRecipe(r, lines, totalG) {
    const w = window.open("", "_blank");
    if (!w) { toast("הדפדפן חסם את חלון ההדפסה"); return; }
    const rowsHtml = lines.map((l) => `<tr><td>${escapeHtml(l.name)}</td><td>${escapeHtml(l.qty)}</td></tr>`).join("");
    w.document.write(`<html dir="rtl" lang="he"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(r.name)}</title>
        <style>body{font-family:Arial,sans-serif;padding:20px;font-size:16px;line-height:1.6;color:#000}h1{font-size:24px;margin:0 0 4px}.c{color:#555;margin-bottom:14px}table{width:100%;border-collapse:collapse;margin:8px 0}td,th{border-bottom:1px solid #ccc;padding:7px 4px;text-align:right}th{border-bottom:2px solid #000}.tot{font-weight:700;margin:6px 0 18px}h2{font-size:18px;margin:18px 0 6px}.m{white-space:pre-wrap}</style></head>
        <body><h1>${escapeHtml(r.name)}</h1><div class="c">${escapeHtml(r.category || "")}</div>
        <table><thead><tr><th>רכיב</th><th>כמות</th></tr></thead><tbody>${rowsHtml}</tbody></table>
        <div class="tot">סה"כ ${escapeHtml(totalG)}</div>
        ${r.method ? `<h2>אופן ההכנה</h2><div class="m">${escapeHtml(r.method)}</div>` : ""}${r.notes ? `<h2>הערות</h2><div class="m">${escapeHtml(r.notes)}</div>` : ""}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
}

// טקסט לשליחה/העתקה/הדפסה בשפה שנבחרה: מתרגם אם צריך (שפה אחרת, או עברית כשהטקסט נכתב בשפה אחרת). null = לא ממשיכים
async function shareDoc(getLang, cacheId, title, lines, btns = []) {
    const lang = getLang();
    if (!lang) return null;
    if (lang.code === "he" && !hasForeignText([title, ...lines])) return [title, ...lines].join("\n");
    btns.forEach((b) => { if (b) b.disabled = true; });
    toast("Translating...");
    try { const t = await translateForShare(lang, cacheId, title, lines); return [t.title, ...t.lines].join("\n"); }
    catch (e) { toast(e.message || "התרגום נכשל"); return null; }
    finally { btns.forEach((b) => { if (b) b.disabled = false; }); }
}

function printLabel(name, text) {
    const w = window.open("", "_blank");
    if (!w) { toast("הדפדפן חסם את חלון ההדפסה"); return; }
    w.document.write(`<html dir="rtl" lang="he"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(name)}</title>
        <style>body{font-family:Arial,sans-serif;padding:24px;font-size:16px;line-height:1.7}h1{font-size:22px;margin:0 0 12px}.t{white-space:pre-wrap;border:1px solid #999;padding:14px;border-radius:6px}</style></head>
        <body><h1>${escapeHtml(name)}</h1><div class="t" dir="auto">${escapeHtml(text)}</div></body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
}

async function openRecipeDetails(r, container, startTab = "recipe") {
    // מה שוודאי (שיוך קודם או אותו שם) משויך לבד לטיוטה
    if (r.status === "draft") {
        try {
            const res = await autoLink(linkQty, { onlyId: r.id });
            if (res.lines) {
                const fresh = (await listRecipesWithItems()).find((x) => x.id === r.id);
                toast(`שויכו ${res.lines} רכיבים אוטומטית`);
                if (fresh) { await renderRecipesPage(container); return openRecipeDetails(fresh, container, startTab); }
            }
        } catch (e) { /* החיבור האוטומטי הוא עזר בלבד: המתכון נפתח כמו שהוא */ }
    }
    if (!addonOn("producer") && startTab === "nutri") startTab = "recipe"; // תוספת כבויה
    const rows = await dbGetAll("pantryItems");
    const byId = new Map(rows.map((p) => [p.id, p]));
    let nutriDb = await getNutritionDb();
    const labelNames = await getLabelNames(); // "שם בתווית" לכל מוצר (שום שלם 4 יחידות -> שום)
    setLearnedDensities(await getSetting("unit_density", {})); // ממיר כמות: צפיפות שנקבעה פעם אחת לפי שם נקי של מוצר
    // מוצר בלי ערכים תזונתיים שיש לו שם נקי שכבר בחרת עבורו בעבר: ממלאים אוטומטית (נזכר מבחירה קודמת)
    try {
        const seenSrc = new Map();
        for (const i of r.items) {
            const row = byId.get(i.pantry_item_id);
            const src = row && row.parent_id ? byId.get(row.parent_id) || row : row;
            if (src) seenSrc.set(src.id, src);
        }
        nutriDb = await applyRememberedNutrition([...seenSrc.values()], (row) => labelNameOf(row, byId, labelNames));
    } catch (e) { /* הזיכרון הוא רק עזר */ }
    let servingG = 0; // גודל מנה לתצוגה (לא נשמר)
    const missing = r.draft_ingredients || [];
    let tab = startTab;
    let showPercent = false;
    let lastDrawnTab = null; // כדי לשמור את מיקום הגלילה כשמציירים מחדש באותה לשונית
    let scaleGrams = null; // כמות בסיס מבוקשת (להגדלה)
    let gen = { mode: "factor", value: 2, round: true, ingIdx: 0 }; // מחולל: הגדלה/הקטנה (mode: factor | weight | ingredient)
    // התאמת כמויות עובדת גם בטיוטה: רכיבים שעוד לא במערכת נכנסים לפי מה שכתוב במסמך. משקל ונפח בגרמים, כל יחידה אחרת נשארת כמו שהיא. כלי לטבח: כמויות בלבד, ללא עלויות.
    const genItems = r.items.concat(missing.map((m) => {
        const q = Number(m.quantity) > 0 ? Number(m.quantity) : 0;
        const weighed = q > 0 && ["g", "kg", "ml", "l"].includes(m.unit);
        return { ingredient_name: m.name, quantity_g: weighed ? q * RECIPE_UNIT_GRAMS[m.unit] : q, unit_count: !weighed, unit_label: weighed ? "" : m.unit ? UNIT_HE[m.unit] || m.unit : "", not_in_system: true };
    }));
    const countText = (o) => (o.not_in_system ? (o.grams > 0 ? `${o.grams} ${o.unit_label}`.trim() : "—") : `${o.grams} יחידות`);
    const countHtml = (o) => (o.not_in_system ? (o.grams > 0 ? `${o.grams}${o.unit_label ? ` <span>${escapeHtml(o.unit_label)}</span>` : ""}` : "—") : `${o.grams} <span>יחידות</span>`);
    const genWeight = () => genItems.reduce((n, i) => n + (i.unit_count ? 0 : Number(i.quantity_g) || 0), 0);
    // רכיבים שאפשר לבסס עליהם את ההגדלה: עם כמות במשקל (לא יחידות בלי משקל)
    const genIngs = () => genItems.map((i, idx) => ({ i, idx })).filter((x) => !x.i.unit_count && Number(x.i.quantity_g) > 0);
    // המקדם: לפי "כמה יש לי" (המגביל ביותר מבין הרכיבים שמולאו), או לפי מספר או משקל סופי
    const genFactor = () => {
        if (gen.mode === "have") {
            let best = null, lim = null;
            for (const x of genIngs()) {
                const h = textToGrams(gen.have[x.idx] || "");
                if (h > 0) { const f = h / Number(x.i.quantity_g); if (best == null || f < best) { best = f; lim = x; } }
            }
            return { f: best == null ? 1 : best, lim };
        }
        return { f: factorFor({ mode: gen.mode, value: gen.value, currentWeight: genWeight() }), lim: null };
    };
    // ברירת מחדל: "כמה יש לי" (מתכון אומר 900 פלפלים ויש רק 710: מקלידים 0.710 וכל השאר מתעדכן)
    gen = { ...gen, mode: "have", have: {} };
    const conv = { idx: null, qty: "", unit: "cup", open: false }; // ממיר כמות (חלק מהמחולל)
    const CONV_UNITS = ["cup", "tbsp", "tsp", "ml", "l", "oz", "lb", "floz"];
    const convView = () => {
        const list = genItems.map((i, idx) => ({ i, idx })).filter((x) => !x.i.unit_count);
        const sel = list.find((x) => x.idx === conv.idx) || null;
        const name = sel ? nameOf(sel.i) : "";
        const qty = parseFloat(String(conv.qty).replace(",", "."));
        const r0 = sel && qty > 0 ? convertUnits({ qty, from: conv.unit, to: "g", name }) : null;
        const res = r0 && { grams: r0.value, note: r0.note };
        const isVol = !!(UNITS.find((u) => u.key === conv.unit) || {}).volume;
        return { list, sel, name, qty, res, isVol };
    };
    // שם חומר הגלם במסכי המתכון: שם נקי ("שום" ולא "שום שלם 4 יחידות"). בחומרי הגלם ובחשבוניות נשאר השם המלא.
    const nameOf = (i) => { const row = byId.get(i.pantry_item_id); return row ? labelNameOf(row, byId, labelNames) : i.ingredient_name; };
    const nameFn = (src) => labelNameOf(src, byId, labelNames);
    // מוצר מעובד (שום מטוגן): פותח טופס מתכון חדש עם חומר הגלם (שום) וזוכה שורה ריקה לשמן, ובסיום מציע להחליף אותו במתכון הזה
    const startPreparedRecipe = (pid) => {
        const row = byId.get(pid);
        if (!row) return;
        const pname = labelNameOf(row, byId, labelNames);
        const word = preparedWord(pname) || preparedWord(row.name);
        const base = pname.split(/\s+/).filter((w) => w.replace(/["'`]/g, "") !== word).join(" ").trim();
        const baseRow = base ? [...byId.values()].find((p) => !p.parent_id && p.id !== pid && labelNameOf(p, byId, labelNames) === base) : null;
        const draft = {
            manual: true, name: pname, ingredients: [baseRow ? { pantry_item_id: baseRow.id, quantity_g: null } : { blank: true }, { blank: true }], source_file: null,
            onSaved: async (newId) => {
                if (await confirmDialog(`המתכון "${escapeHtml(pname)}" נשמר. להחליף אותו במתכון "${escapeHtml(r.name)}" במקום המוצר מחומרי הגלם? הכמויות נשארות`)) {
                    try { await replaceIngredientWithSubRecipe(r.id, pid, newId); toast("הוחלף"); } catch (e) { toast(e.message); }
                }
            },
        };
        openRecipeModal(null, container, draft);
    };
    const exists = (i) => (i.sub_recipe_id != null ? !i.sub_missing : byId.has(i.pantry_item_id)); // האם הרכיב (מוצר או תת-מתכון) עדיין קיים
    const eggNotes = recipeEggSummary(r.items, rows);
    const items = () => r.items.map((i) => ({ id: i.pantry_item_id, name: nameOf(i), quantity_g: i.quantity_g, unit_count: i.unit_count }));

    // בסיס: שמור (ידני/אושר) או הצעה אוטומטית שעוד לא אושרה
    const currentBase = () => {
        if (Array.isArray(r.base_ids) && r.base_ids.length) return { ids: r.base_ids, source: r.base_source || "manual", reason: r.base_reason || "" };
        const s = suggestBaseHeuristic(r.name, items());
        return { ids: s.ids, source: "pending", reason: s.reason };
    };
    const saveBase = async (ids, source, reason) => {
        if (isStaffMode()) return;
        await setRecipeBase(r.id, { base_ids: ids, base_source: source, base_reason: reason });
        r.base_ids = ids; r.base_source = source; r.base_reason = reason;
    };

    // שורות לעריכת אלרגנים: מוצר ברמה העליונה לכל רכיב (תוצר מפורק יורש מחומר הגלם)
    const allergenRows = () => {
        const seen = new Set();
        const out = [];
        for (const i of r.items) {
            const row = byId.get(i.pantry_item_id);
            if (!row) continue;
            const src = row.parent_id ? byId.get(row.parent_id) || row : row;
            if (seen.has(src.id)) continue;
            seen.add(src.id);
            const res = resolveAllergens(src, byId, labelNames);
            const text = allergenStatusHtml(res);
            if (out.some((o) => o.name === res.name && o.text === text)) continue; // אותו שם נקי ואותו מצב (למשל שום וגם שום שלם 4 יחידות): שורה אחת
            out.push({ id: src.id, name: res.name, text });
        }
        return out;
    };
    // אלרגנים של כל המתכון כטקסט (איחוד האלרגנים של הרכיבים), לתווית במדבקה
    const recipeAllergenText = () => {
        const keys = new Set();
        for (const i of r.items) {
            const row = byId.get(i.pantry_item_id);
            if (!row) continue;
            const src = row.parent_id ? byId.get(row.parent_id) || row : row;
            for (const k of resolveAllergens(src, byId, labelNames).keys || []) keys.add(k);
        }
        return allergenLabels([...keys]).join(", ");
    };
    // אחוזים: "מהמשקל הסופי" (כל רכיב חלקי סך המשקל, סכום 100%) או "אחוזי אופים" (הקמחים = 100%, שאר הרכיבים ביחס אליהם)
    let pctMode = "baker"; // ברירת מחדל: מתכון באחוזים לפי בסיס (השורש = 100%)
    const pctView = () => {
        const list = items().filter((i) => Number(i.quantity_g) > 0 && !i.unit_count); // אחוזים לפי משקל: יחידות בלי משקל לא נכללות
        const total = list.reduce((n, i) => n + Number(i.quantity_g), 0);
        if (!(total > 0)) return null;
        const r1 = (n) => Math.round(n * 10) / 10;
        if (pctMode === "baker") {
            let sug = currentBase();
            let P = computePercentages(items(), sug.ids);
            if (!(P.baseGrams > 0)) { // הבסיס השמור כבר לא קיים (למשל רכיב נמחק): חוזרים להצעה אוטומטית
                sug = { ...suggestBaseHeuristic(r.name, items()), source: "auto" };
                P = computePercentages(items(), sug.ids);
            }
            if (!(P.baseGrams > 0)) return null;
            const target = scaleGrams && scaleGrams > 0 ? scaleGrams : P.baseGrams;
            const sc = scaleToBase(items(), sug.ids, target);
            return { note: `הבסיס, 100%, הוא השורש של המתכון, וכל רכיב אחר הוא אחוז ממנו. הסכום יכול לעבור 100%.${sug.reason ? " " + sug.reason + "." : ""}`, scaleLabel: 'כמות הבסיס, ק"ג - לשינוי כמות המתכון', target,
                rows: [...sc].sort((x, y) => y.grams - x.grams).map((x) => ({ name: x.name, pct: x.pct, grams: x.scaledGrams, isBase: x.isBase })), totalPct: P.totalPct, totalGrams: r1(sc.reduce((n, x) => n + x.scaledGrams, 0)), title: "מתכון באחוזים" };
        }
        const target = scaleGrams && scaleGrams > 0 ? scaleGrams : total;
        return { note: `כל רכיב כאחוז מהמשקל הסופי של המתכון, ${gramsToKgText(total)} ${isGramMode() ? "גרם" : 'ק"ג'}. הסכום תמיד 100%.`, scaleLabel: isGramMode() ? "משקל סופי, גרם - לשינוי כמות המתכון" : 'משקל סופי, ק"ג - לשינוי כמות המתכון', target,
            rows: [...list].sort((x, y) => y.quantity_g - x.quantity_g).map((i) => ({ name: i.name, pct: (Number(i.quantity_g) / total) * 100, grams: r1((Number(i.quantity_g) / total) * target) })), totalPct: 100, totalGrams: r1(target), title: "מהמשקל הסופי" };
    };
    const draw = () => {
        // ציור מחדש לא מקפיץ למעלה: שומרים את מיקום הגלילה כשנשארים באותה לשונית
        const prevModal = document.querySelector("#modal-root .modal");
        const keepTop = prevModal && lastDrawnTab === tab ? prevModal.scrollTop : 0;
        lastDrawnTab = tab;
        const label = buildLabel({ items: r.items, pantryById: byId, showPercent, labelNames });
        const labelText = label.text + (missing.length ? `\nהרשימה כוללת רק רכיבים שכבר בחומרי הגלם. חסרים ${missing.length} רכיבים: ${missing.map((m) => m.name).join(", ")}` : "");

        let body = "";
        if (tab === "recipe") {
            body = `
            <table class="simple"><thead><tr><th>רכיב</th><th>גרם</th><th class="cost-only">עלות</th></tr></thead><tbody>
                ${[...r.direct_items].sort((a, b) => b.quantity_g - a.quantity_g).map((i) => `<tr${exists(i) ? "" : ' style="color:var(--danger);"'}><td>${exists(i) ? "" : "⚠ "}${i.sub_recipe_id != null ? "📖 " : ""}${escapeHtml(nameOf(i))}${i.technique ? " · " + escapeHtml(i.technique) : ""}${i.egg_part && i.egg_part !== "whole" ? " (" + EGG_PART_UI[i.egg_part] + ")" : ""}${exists(i) ? "" : i.sub_recipe_id != null ? " · המתכון נמחק" : " · נמחק מחומרי הגלם"}</td><td>${i.unit_count ? `${+Number(i.quantity_g).toFixed(2)} <span>יחידות</span>` : +Number(i.quantity_g).toFixed(1)}</td><td class="cost-only">${money(i.item_cost)}</td></tr>`).join("")}
                ${missing.map((m) => `<tr style="color:var(--danger);"><td>⚠ ${escapeHtml(m.name)}</td><td colspan="2">${originalHtml(m) || "—"} · לא במערכת</td></tr>`).join("")}
            </tbody></table>
            ${r.status === "draft" ? `<div class="hint-warn">העלות חלקית, מחושבת רק מהרכיבים שיש במערכת. יש ללחוץ "ערוך" כדי להוסיף את החסרים.</div>${missing.length ? '<div class="btn-row mgr-only"><button type="button" class="btn btn-accent btn-small" id="d-link">🔗 שיוך מוצרים</button></div>' : ""}`
                : `<div class="card-row cost-only" style="font-weight:700;margin:8px 0;"><span>עלות מתכון ${(r.price_missing_names || []).length ? "חלקית " : ""}${money(r.total_cost)}</span></div>
                ${r.yield_units ? `<div class="card-row cost-only" style="margin:-4px 0 8px;">עלות ליחידה: <b>${money(r.total_cost / r.yield_units)}</b>, ${r.yield_units} יחידות</div>` : ""}
                ${(r.price_missing_names || []).length ? `<div class="hint-warn">ממתין למחיר: ${r.price_missing_names.map(escapeHtml).join(", ")}. הרכיבים האלה עדיין לא נספרים בעלות. יש להזין מחיר בחומרי הגלם.</div>` : ""}
                <div class="hint" style="margin:-4px 0 8px;">${r.final_weight > 0 && !r.is_auto_weight ? `משקל גולמי ${Math.round(r.direct_items.reduce((n, i) => n + (i.unit_count ? 0 : Number(i.quantity_g) || 0), 0))} גרם · <b>משקל סופי ${Math.round(r.final_weight)} גרם</b>. העלות לגרם מחושבת על המשקל הסופי.` : "המשקל הוא סכום הרכיבים הגולמיים. אם יש ירידה בבישול או בסינון, יש להוסיף נתון משקל סופי בעריכת המתכון."}</div>`}
            ${r.direct_items.some((i) => !exists(i)) ? `<div class="hint-warn mgr-only">רכיב נמחק. העלות שלו נשארת כפי שהייתה בפעם האחרונה ואינה מתעדכנת. יש לערוך את המתכון ולהחליף אותו.</div>` : ""}
            ${eggNotes.map((e) => `<div class="hint-warn" style="background:var(--brand-soft);color:var(--text);">${escapeHtml(eggSummaryText(e))}</div>`).join("")}
            ${r.method ? `<div class="card-title" style="margin:12px 0 4px;">הוראות הכנה</div><div style="white-space:pre-wrap;font-size:14px;">${escapeHtml(r.method)}</div>` : ""}
            ${r.notes ? `<div class="card-title" style="margin:12px 0 4px;">הערות</div><div style="white-space:pre-wrap;font-size:14px;">${escapeHtml(r.notes)}</div>` : ""}
            <details class="share-box"><summary class="btn btn-secondary btn-small">📤 שליחה והדפסה</summary><div class="btn-row"><button type="button" class="btn btn-secondary btn-small" id="d-print-recipe">🖨 הדפסת מתכון</button><button type="button" class="btn btn-secondary btn-small" id="d-wa-recipe">💬 שליחה בוואטסאפ</button><select id="d-wa-lang" class="btn-small" aria-label="שפה">${SHARE_LANG_LIST.map(([c, , n]) => `<option value="${c}">${n}</option>`).join("")}<option value="__other__">אחר...</option></select><input type="text" id="d-wa-lang-other" class="btn-small" style="display:none;width:9em;" placeholder="שפה" aria-label="שפה"><button type="button" class="btn btn-secondary btn-small" id="d-wa-text">💬 שליחה כטקסט</button></div></details><div class="btn-row"><button type="button" class="btn btn-secondary btn-small mgr-only" id="d-make-product">🏷 מוצר ומדבקה</button>${r.source_file ? '<button type="button" class="btn btn-accent btn-small" id="d-source">📎 המסמך המקורי</button>' : ""}</div>`;
        } else if (tab === "percent") {
            const pv = pctView();
            body = pv ? `
            <div class="seg" id="p-mode" style="margin-bottom:8px;"><button type="button" data-pm="final" class="${pctMode === "final" ? "active" : ""}">מהמשקל הסופי</button><button type="button" data-pm="baker" class="${pctMode === "baker" ? "active" : ""}">לפי בסיס</button></div>
            ${pctMode === "baker" ? `<div class="card"><div class="card-title">הבסיס, 100%, ${info("בוחרים את השורש של המתכון, כמו פלפלים חריפים. כל הרכיבים שנבחרו יחד הם 100%, וכל רכיב אחר מוצג כאחוז מהם. אפשר לבחור כמה רכיבים.")}</div>
                <div class="chips" id="p-base-chips">${items().map((i) => `<button type="button" class="chip ${currentBase().ids.includes(i.id) ? "active" : ""}" data-base="${i.id}">${escapeHtml(i.name)}</button>`).join("")}</div>
                <div class="btn-row"><button type="button" class="btn btn-secondary btn-small mgr-only" id="p-auto">↺ הצעה אוטומטית</button></div></div>` : ""}
            <div class="hint" style="margin-bottom:8px;">${escapeHtml(pv.note)}</div>
            <div class="field"><label>${pv.scaleLabel}</label><input type="text" inputmode="decimal" id="p-scale" value="${gramsToKgText(pv.target)}"><div class="hint">${describeQty(gramsToKgText(pv.target))}</div></div>
            <table class="simple"><thead><tr><th>רכיב</th><th>אחוז</th><th>גרם</th></tr></thead><tbody>
                ${pv.rows.map((x) => `<tr style="${x.isBase ? "font-weight:700;" : ""}"><td>${escapeHtml(x.name)}${x.isBase ? ", בסיס" : ""}</td><td>${fmtPct(x.pct)}%</td><td>${x.grams}</td></tr>`).join("")}
            </tbody></table>
            <div class="card-row" style="margin:8px 0;"><span>סה"כ גולמי</span><b>${fmtPct(pv.totalPct)}% · ${pv.totalGrams} גרם</b></div>
            ${r.final_weight > 0 && !r.is_auto_weight ? `<div class="hint">משקל סופי אחרי בישול וסינון: <b>${Math.round(r.final_weight)} גרם</b>, ניצולת ${Math.round((r.final_weight / r.items.reduce((n, i) => n + (i.unit_count ? 0 : Number(i.quantity_g) || 0), 0)) * 100)}%. האחוזים כאן הם מהמשקל הגולמי של הרכיבים.</div>` : '<div class="hint">המשקלים כאן הם גולמיים, סכום הרכיבים. אם יש ירידה בבישול או בסינון, יש להוסיף נתון משקל סופי בעריכת המתכון.</div>'}
            <div class="btn-row"><button type="button" class="btn btn-secondary btn-small" id="p-copy">📋 העתק</button><button type="button" class="btn btn-secondary btn-small" id="p-wa">💬 שליחה בוואטסאפ</button><button type="button" class="btn btn-secondary btn-small" id="p-print">🖨 הדפס</button>${langPickerHtml("p")}</div>`
            : '<div class="hint-warn">אין רכיבים עם כמות.</div>';
        } else if (tab === "nutri") {
            const fin = r.final_weight > 0 && !r.is_auto_weight ? r.final_weight : 0;
            const N = computeNutrition({ items: r.items, byId, nutritionById: nutriDb, weightG: fin, nameFn });
            const sv = servingG > 0 ? perServing(N.per100, servingG) : null;
            body = N.rows.length ? `
            <div class="hint" style="margin-bottom:8px;">${fin > 0 ? `הערכים מחולקים במשקל הסופי של המתכון: <b>${Math.round(fin)} גרם</b>.` : `הערכים מחולקים במשקל הגולמי, סכום הרכיבים, ${Math.round(N.rawG)} גרם. אם יש ירידה בבישול או בסינון, יש להזין משקל סופי בעריכת המתכון.`}</div>
            ${N.missing.length ? `<div class="hint-warn">חסרים ערכים ל: ${N.missing.map(escapeHtml).join(", ")}. הערכים מכסים ${N.coveragePct}% ממשקל הרכיבים.</div>` : ""}
            <table class="simple"><thead><tr><th>רכיב</th><th>גרם</th><th>קק"ל ל-100 ג'</th><th></th></tr></thead><tbody>
                ${N.rows.map((x) => `<tr><td>${escapeHtml(x.name)}${preparedWord(x.name) ? ' <span title="מוצר מעובד: עדיף ליצור אותו כמתכון, תת-מתכון">⚠</span>' : ""}${x.has && nutriDb[x.id] && nutriDb[x.id]._source === "remembered" ? ' <span class="muted" title="נזכר מבחירה קודמת">↺</span>' : ""}</td><td>${+x.grams.toFixed(1)}</td><td>${x.has && x.per100.kcal != null ? x.per100.kcal : "—"}</td><td>${x.id == null ? "" : `<button type="button" class="btn btn-secondary btn-small mgr-only" data-nu-open="${x.id}">${x.has ? "✎" : "חפש"}</button>`}</td></tr>`).join("")}
            </tbody></table>
            <div class="card-title" style="margin:12px 0 4px;">סיכום ${info("ערכים ל-100 גרם מוצר מוגמר, לפי סכום הרכיבים. במנה: מזינים גודל מנה בק\"ג ורואים את הערכים שלה. הערכים הם הערכה לפי הרכיבים לפני בישול.")}</div>
            <div class="field"><label>${isGramMode() ? "גודל מנה, גרם, לא חובה" : 'גודל מנה, ק"ג, לא חובה'}</label><input type="text" inputmode="decimal" id="nu-serving" value="${servingG > 0 ? gramsToKgText(servingG) : ""}" placeholder="${isGramMode() ? "למשל 150" : "למשל 0.150"}"></div>
            <table class="simple"><thead><tr><th></th><th>ל-100 גרם</th>${sv ? "<th>למנה</th>" : ""}<th>סה"כ</th></tr></thead><tbody>
                ${NUTRIENTS.map((n) => `<tr><td>${escapeHtml(n.label)}</td><td><b>${N.per100[n.key]}</b></td>${sv ? `<td>${sv[n.key]}</td>` : ""}<td>${N.total[n.key]}</td></tr>`).join("")}
            </tbody></table>
            <div class="btn-row"><button type="button" class="btn btn-secondary btn-small" id="nu-copy">📋 העתק</button><button type="button" class="btn btn-secondary btn-small" id="nu-print">🖨 הדפס</button>${langPickerHtml("nu")}<button type="button" class="btn btn-secondary btn-small" id="nu-sticker">🏷 מדבקה</button></div>
            <div class="hint" style="margin-top:8px;">הערכים הם הערכה בלבד. לתיוג רשמי נדרשת בדיקה מקצועית.</div>`
            : '<div class="hint-warn">אין רכיבים עם כמות.</div>';
        } else if (tab === "gen") {
            const curWeight = genWeight();
            const gf = genFactor();
            const f = gf.f;
            const sc = f ? scaleRecipe(genItems, f, rows, { round: gen.round }) : null;
            body = `
            <div class="card">
                <div class="card-title">הגדלה / הקטנה ${info("מכפילים את כל המתכון. עיגול נוח מעגל כמויות קטנות לערכים שקל לשקול, ביצים לא מעוגלות, כי הן נספרות בנפרד. מספר הביצים לשבירה מחושב מחדש.")}</div>
                <div class="chips" id="g-quick">${[[0.5, "÷2"], [2, "×2"]].map(([v, l]) => `<button type="button" class="chip ${gen.mode === "factor" && Math.abs(Number(gen.value) - v) < 1e-6 ? "active" : ""}" data-q="${v}">${l}</button>`).join("")}</div>
                <div class="form-row">
                    <div class="field"><label>לפי</label><select id="g-mode"><option value="have" ${gen.mode === "have" ? "selected" : ""}>כמות זמינה מכל רכיב</option><option value="factor" ${gen.mode === "factor" ? "selected" : ""}>פי כמה</option><option value="weight" ${gen.mode === "weight" ? "selected" : ""}>${isGramMode() ? "משקל סופי, גרם" : 'משקל סופי, ק"ג'}</option></select></div>
                    ${gen.mode === "have" ? "" : `<div class="field"><label>${gen.mode === "weight" ? (isGramMode() ? `גרם, עכשיו ${gramsToKgText(curWeight)}` : `ק"ג, עכשיו ${gramsToKgText(curWeight)}`) : "מקדם"}</label>${gen.mode === "factor" ? `<div style="display:flex;gap:6px;"><select id="g-op" style="width:64px;flex:none;"><option value="mul">×</option><option value="div" ${Number(gen.value) > 0 && Number(gen.value) < 1 ? "selected" : ""}>÷</option></select><input type="text" id="g-val" value="${Number(gen.value) > 0 && Number(gen.value) < 1 ? +(1 / Number(gen.value)).toFixed(4) : +Number(gen.value).toFixed(4)}" inputmode="decimal"></div>` : `<input type="text" id="g-val" value="${gen.mode === "weight" ? gramsToKgText(gen.value) : +Number(gen.value).toFixed(4)}" inputmode="decimal">`}</div>`}
                </div>
                ${gen.mode === "have" ? `${gf.lim ? "" : `<div class="hint">יש להזין את הכמות שיש מרכיב אחד או יותר. שאר הכמויות יחושבו לפיה.</div>`}
                ${genIngs().filter((x) => !gf.lim || textToGrams(gen.have[x.idx] || "") > 0).map((x) => `<div class="form-row"><div class="field"><label>${escapeHtml(nameOf(x.i))} <span class="muted">${gramsToKgText(x.i.quantity_g)}</span></label><input type="text" inputmode="decimal" class="g-have" data-idx="${x.idx}" value="${escapeHtml(gen.have[x.idx] || "")}" placeholder="${isGramMode() ? "גרם" : 'ק"ג'}"></div></div>`).join("")}
                ${gf.lim ? `<div class="hint"><b>המגביל: ${escapeHtml(nameOf(gf.lim.i))}</b> · פי ${+f.toFixed(3)}</div>` : ""}` : ""}
                <div class="checkbox-field"><input type="checkbox" id="g-round" ${gen.round ? "checked" : ""}><label for="g-round">עיגול נוח</label></div>
            </div>
            ${(() => {
                const cv = convView();
                const one0 = cv.sel && cv.isVol ? convertUnits({ qty: 1, from: conv.unit, to: "g", name: cv.name }) : null;
                const one = one0 && { grams: one0.value };
                const uLabel = (UNITS.find((u) => u.key === conv.unit) || {}).label || "";
                return `<details class="card" id="cv-box" ${conv.open ? "open" : ""}><summary class="card-title" style="cursor:pointer;">🔁 ממיר כמות ${info("ממיר כוס, כף, כפית, אונקיה וליברה לגרמים עבור רכיב מהמתכון. כוס קמח אינה כוס סוכר, ולכן בוחרים רכיב. אפשר לקבוע פעם אחת כמה גרם יש בכוס של המוצר, והמערכת תזכור אותו גם במתכונים אחרים.")}</summary>
                <div class="form-row"><div class="field"><label>רכיב</label><select id="cv-ing"><option value="">בחר...</option>${cv.list.map((x) => `<option value="${x.idx}" ${x.idx === conv.idx ? "selected" : ""}>${escapeHtml(nameOf(x.i))}</option>`).join("")}</select></div></div>
                <div class="form-row"><div class="field"><label>כמות</label><input type="text" inputmode="decimal" id="cv-qty" value="${escapeHtml(conv.qty)}"></div>
                <div class="field"><label>יחידה</label><select id="cv-unit">${CONV_UNITS.map((k) => `<option value="${k}" ${k === conv.unit ? "selected" : ""}>${UNITS.find((u) => u.key === k).label}</option>`).join("")}</select></div></div>
                ${cv.res ? `<div class="hint"><b>= ${fmtQty(cv.res.grams)}</b>${cv.res.note ? `<br>${escapeHtml(cv.res.note)}` : ""}</div>${gen.mode === "have" && genIngs().some((x) => x.idx === cv.sel.idx) ? '<button type="button" class="btn btn-secondary btn-small" id="cv-use">השתמש ב"כמות זמינה"</button>' : ""}` : ""}
                ${one ? `<div class="form-row" style="margin-top:8px;"><div class="field"><label>כמה גרם יש ב${escapeHtml(uLabel)} אחת של ${escapeHtml(cv.name)}?</label><input type="text" inputmode="decimal" id="cv-setg" placeholder="${+one.grams.toFixed(1)}"></div></div>
                <button type="button" class="btn btn-secondary btn-small mgr-only" id="cv-save">💾 שמירה למוצר זה</button>` : ""}
            </details>`;
            })()}
            ${sc ? `
            <table class="simple"><thead><tr><th>רכיב</th><th>כמות</th></tr></thead><tbody>
                ${[...sc.rows].sort((a, b) => b.grams - a.grams).map((o) => `<tr><td>${escapeHtml(nameOf(o))}${o.egg_part && o.egg_part !== "whole" ? " (" + EGG_PART_UI[o.egg_part] + ")" : ""}</td><td>${o.unit_count ? countHtml(o) : fmtQty(o.grams)}${o.egg_part ? `<br><span class="muted">= ${o.eggUnits} ${o.egg_part === "white" ? "חלבונים" : o.egg_part === "yolk" ? "חלמונים" : "ביצים"}</span>` : ""}</td></tr>`).join("")}
            </tbody></table>
            <div class="card-row" style="font-weight:700;margin:8px 0;"><span>סה"כ ${fmtQty(sc.totalGrams)}</span></div>
            ${sc.eggs.map((e) => `<div class="hint-warn" style="background:var(--brand-soft);color:var(--text);">${escapeHtml(eggSummaryText(e))}</div>`).join("")}
            <div class="btn-row">
                <button type="button" class="btn btn-secondary btn-small" id="g-copy">📋 העתק</button>
                <button type="button" class="btn btn-secondary btn-small" id="g-wa">💬 שליחה בוואטסאפ</button>
                <button type="button" class="btn btn-secondary btn-small" id="g-print">🖨 הדפס</button>
                ${langPickerHtml("g")}
            </div>` : '<div class="hint-warn">יש להזין מקדם או משקל גדולים מ-0.</div>'}`;
        } else {
            body = `
            ${addonOn("producer") ? `<div class="card-title" style="margin:6px 0 4px;">רשימת רכיבים לתווית ${info("רכיבים לפי משקל יורד, והצהרת אלרגנים מצטברת מהרכיבים. זו טיוטה לעזר - האחריות לתיוג ולתקנות היא של בעל העסק. רכיב שלא הוגדרו לו אלרגנים מסומן כ'לא הוגדר' ולא כ'ללא אלרגנים'.")}</div>
            <div class="card" style="white-space:pre-wrap;font-size:14px;line-height:1.6;">${escapeHtml(labelText)}</div>` : `<div class="card" style="font-size:14px;line-height:1.6;">${label.allergens.length ? `<b>מכיל:</b> ${label.allergens.map(escapeHtml).join(", ")}` : label.unknown.length || !label.ingredients.length ? "לא הוגדרו אלרגנים ברכיבים." : "לא מכיל אלרגנים מוגדרים"}</div>
            ${label.unknown.length ? `<div class="hint-warn">לא הוגדרו אלרגנים עבור: ${label.unknown.map(escapeHtml).join(", ")}</div>` : ""}`}
            <div class="card-title" style="margin:10px 0 4px;">אלרגנים לפי רכיב ${info("כאן מאשרים או מתקנים אילו אלרגנים יש בכל רכיב. השינוי נשמר במוצר ומשפיע על כל המתכונים שמשתמשים בו. ההצעה האוטומטית לפי שם המוצר היא רק עזר.")}</div>
            ${allergenRows().map((x) => `<div class="card-row" style="padding:6px 0;border-bottom:1px solid var(--border,#0001);"><span><b>${escapeHtml(x.name)}</b><br><span class="muted">${x.text}</span></span><button type="button" class="btn btn-secondary btn-small mgr-only" data-al-edit="${x.id}">ערוך</button></div>`).join("")}
            ${addonOn("producer") ? `<div class="checkbox-field" style="margin:10px 0 8px;"><input type="checkbox" id="d-pct" ${showPercent ? "checked" : ""}><label for="d-pct">הצגת אחוזים</label></div>
            <div class="btn-row">
                <button type="button" class="btn btn-secondary btn-small" id="d-copy">📋 העתק</button>
                <button type="button" class="btn btn-secondary btn-small" id="d-share">📤 שתף</button>
                <button type="button" class="btn btn-secondary btn-small" id="d-print">🖨 הדפס</button>
                <button type="button" class="btn btn-secondary btn-small" id="d-sticker">🏷 מדבקה</button>
            </div>` : ""}`;
        }

        const overlay = openModal(`
            <h2>${escapeHtml(r.name)}</h2>
            <div class="card-row" style="margin:-8px 0 8px;"><span class="tag">${escapeHtml(r.category)}</span>
                ${r.status === "draft" ? `<span class="tag tag-warn">טיוטה · חסרים ${missing.length}</span>` : ""}</div>
            <div class="seg" id="d-seg">
                <button type="button" data-t="recipe" class="${tab === "recipe" ? "active" : ""}">מתכון</button>
                <button type="button" data-t="percent" class="${tab === "percent" ? "active" : ""}">באחוזים</button>
                <button type="button" data-t="label" class="${tab === "label" ? "active" : ""}">אלרגנים</button>
                ${addonOn("producer") ? `<button type="button" data-t="nutri" class="${tab === "nutri" ? "active" : ""}">תזונה</button>` : ""}
                <button type="button" data-t="gen" class="${tab === "gen" ? "active" : ""}">התאמת כמויות</button>
            </div>
            ${body}
            ${tab === "recipe" && r.status !== "draft" && r.direct_items.filter((i) => i.sub_recipe_id == null).length > 2 ? '<button type="button" class="btn btn-secondary btn-small mgr-only" id="d-split">📖 פירוק להכנות</button>' : ""}
            <div class="modal-actions"><button type="button" class="btn btn-secondary" id="d-close">סגור</button>
                <button type="button" class="btn btn-danger mgr-only" id="d-del">מחיקה</button>
                <button type="button" class="btn btn-primary mgr-only" id="d-edit">${r.status === "draft" ? "ערוך" : "עריכה"}</button></div>
        `);
        if (keepTop) overlay.querySelector(".modal").scrollTop = keepTop;
        overlay.querySelector("#d-close").onclick = closeModal;
        overlay.querySelector("#d-edit").onclick = () => { closeModal(); openRecipeModal(r, container); };
        const splitBtn = overlay.querySelector("#d-split");
        if (splitBtn) splitBtn.onclick = () => openSplitModal({
            recipe: r, rows: r.direct_items.filter((i) => i.sub_recipe_id == null), nameOf: (i) => i.ingredient_name, qtyOf: (i) => fmtQty(i.quantity_g),
            onDone: async () => {
                await renderRecipesPage(container);
                const fresh = (await listRecipesWithItems()).find((x) => x.id === r.id);
                if (fresh) openRecipeDetails(fresh, container);
            },
        });
        const linkBtn = overlay.querySelector("#d-link");
        if (linkBtn) linkBtn.onclick = () => openLinkModal({
            recipe: r, gramsOf: linkQty, describe: originalHtml,
            onDone: async () => {
                await renderRecipesPage(container);
                const fresh = (await listRecipesWithItems()).find((x) => x.id === r.id);
                if (fresh) openRecipeDetails(fresh, container);
            },
        });
        overlay.querySelector("#d-del").onclick = async () => {
            closeModal();
            const used = await recipeDishCount(r.id);
            const inRecipes = await recipeParentCount(r.id);
            const usage = [used ? `מנות: ${used}` : "", inRecipes ? `מתכונים, כתת-מתכון: ${inRecipes}` : ""].filter(Boolean).join(" · ");
            if (!(await confirmDialog(usage ? `המתכון בשימוש. ${usage}. הם לא יימחקו והעלות ששמורה בהם נשארת, המתכון יסומן בהם כנמחק, אבל היא לא תתעדכן יותר.<br><br>למחוק את המתכון?` : "למחוק את המתכון?"))) return;
            await deleteRecipe(r.id);
            toast("נמחק");
            renderRecipesPage(container);
        };
        overlay.querySelectorAll("#d-seg [data-t]").forEach((b) => { b.onclick = () => { tab = b.dataset.t; draw(); }; });
        const prBtn = overlay.querySelector("#d-print-recipe");
        if (prBtn) prBtn.onclick = () => {
            const lines = [...r.direct_items].sort((a, b) => b.quantity_g - a.quantity_g).map((i) => ({ name: (i.sub_recipe_id != null ? "📖 " : "") + nameOf(i) + (i.egg_part && i.egg_part !== "whole" ? " (" + EGG_PART_UI[i.egg_part] + ")" : ""), qty: i.unit_count ? `${+Number(i.quantity_g).toFixed(2)} יחידות` : fmtQty(i.quantity_g) }));
            missing.forEach((m) => lines.push({ name: m.name, qty: originalText(m) || "" }));
            printRecipe(r, lines, fmtQty(r.items.reduce((n, i) => n + (i.unit_count ? 0 : Number(i.quantity_g) || 0), 0)));
        };
        const waBtn = overlay.querySelector("#d-wa-recipe");
        const shareTextOf = () => recipeShareText({ ...r, direct_items: r.direct_items.map((i) => ({ ...i, ingredient_name: nameOf(i) })) });
        const waText = overlay.querySelector("#d-wa-text");
        // שליחה כתמונת כרטיס: תפריט השיתוף של הטלפון (בוחרים וואטסאפ). אם אין שיתוף קבצים (מחשב): שומרים את התמונה
        const langSel = overlay.querySelector("#d-wa-lang");
        const langOther = overlay.querySelector("#d-wa-lang-other");
        const showOther = () => { if (langOther) langOther.style.display = langSel.value === "__other__" ? "" : "none"; };
        if (langSel) {
            getSetting("share_lang", "he").then((v) => { if (v === "__other__" || SHARE_LANG_LIST.some((l) => l[0] === v)) langSel.value = v; showOther(); });
            getSetting("share_lang_other", "").then((v) => { if (langOther && v) langOther.value = v; });
            langSel.onchange = () => { setSetting("share_lang", langSel.value); showOther(); };
            if (langOther) langOther.onchange = () => setSetting("share_lang_other", langOther.value.trim());
        }
        // מכין את המתכון לשליחה בשפה שנבחרה (מתרגם אם צריך): משותף לשליחה כתמונה וכטקסט. null = לא ממשיכים (ההודעה כבר הוצגה)
        const prepShare = async () => {
            const sel = langSel ? langSel.value : "he";
            const entry = SHARE_LANG_LIST.find((l) => l[0] === sel);
            const typed = langOther ? langOther.value.trim() : "";
            if (sel === "__other__" && !typed) { toast("יש להזין את שם השפה"); return null; }
            const lang = entry ? entry[0] : typed; // קוד מהרשימה, או שם חופשי
            const langName = entry ? entry[1] : typed;
            const sorted = [...r.direct_items].sort((a, b) => b.quantity_g - a.quantity_g);
            const names = sorted.map((i) => (i.sub_recipe_id != null ? "📖 " : "") + nameOf(i));
            const drafts = r.draft_ingredients || [];
            const steps = methodSteps(r.method);
            let tr = { name: r.name, category: r.category || "", items: [...names, ...drafts.map((d) => d.name)], steps };
            let viaTr = lang !== "he";
            if (lang === "he" && hasForeignText([r.name, ...names, ...drafts.map((d) => d.name), ...steps])) { viaTr = true; }
            if (viaTr) {
                if (waBtn) waBtn.disabled = true;
                if (waText) waText.disabled = true;
                toast("Translating...");
                try { tr = await translateRecipeTexts(await getAgentKey(), langName, r.id, tr); if (lang === "he") tr = { ...tr, labels: { ...CARD_LABELS.he } }; }
                catch (e) { toast(e.message || "התרגום נכשל"); return null; }
                finally { if (waBtn) waBtn.disabled = false; if (waText) waText.disabled = false; }
            }
            const qtys = sorted.map((i) => (i.unit_count ? unitsTextLang(i.quantity_g, lang, tr.labels && tr.labels.pcs) : qtyTextLang(i.quantity_g, lang)));
            const lines = names.map((_, i) => ({ name: tr.items[i], qty: qtys[i] }));
            drafts.forEach((d, k) => lines.push({ name: tr.items[names.length + k], qty: d.quantity != null ? d.quantity + (d.unit ? " " + d.unit : "") : "" }));
            return { lang, viaTr, rtl: RTL_CODES.has(lang) || tr.rtl === true, labels: tr.labels, name: tr.name, category: tr.category, lines, finalWeightText: Number(r.final_weight) > 0 ? qtyTextLang(r.final_weight, lang) : "", steps: tr.steps };
        };
        // שליחה כטקסט: עברית בדיוק כמו תמיד; שפה אחרת אחרי תרגום, באותו מבנה
        if (waText) waText.onclick = async () => {
            const card = await prepShare();
            if (!card) return;
            const text = !card.viaTr ? shareTextOf() : recipeShareTextTranslated(card);
            if (!openWhatsapp(whatsappUrl(text))) toast("הדפדפן חסם את פתיחת הדף. יש לאפשר חלונות קופצים לאתר ולנסות שוב.");
        };
        if (waBtn) waBtn.onclick = async () => {
            const card = await prepShare();
            if (!card) return;
            let files;
            try { files = await recipeImageFiles(card); }
            catch (e) { toast("יצירת התמונה נכשלה. אפשר לשלוח כטקסט"); return; }
            try {
                if (navigator.canShare && navigator.canShare({ files })) { await navigator.share({ files, title: r.name }); return; }
            } catch (e) { if (e && e.name === "NotAllowedError") toast("הטלפון דורש לחיצה חדשה. יש ללחוץ שוב לשליחה, התרגום כבר שמור"); return; /* בוטל */ }
            for (const f of files) {
                const url = URL.createObjectURL(f);
                const a = document.createElement("a");
                a.href = url; a.download = f.name;
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 4000);
            }
            toast("התמונה נשמרה");
        };
        const mkp = overlay.querySelector("#d-make-product");
        if (mkp) mkp.onclick = () => { requestNewProductFor(r.id); closeModal(); location.hash = "producer"; };
        const src = overlay.querySelector("#d-source");
        if (src) src.onclick = () => showImageFullscreen(r.source_file, r.name);

        // ---- לשונית אחוזים ----
        const scaleEl = overlay.querySelector("#p-scale");
        if (scaleEl) scaleEl.onchange = () => { scaleGrams = textToGrams(scaleEl.value) || null; draw(); };
        const bakersText = () => {
            const pv = pctView();
            if (!pv) return "";
            return [`${r.name} - ${pv.title}`, ...pv.rows.map((x) => `${x.name}${x.isBase ? ", בסיס" : ""}: ${fmtPct(x.pct)}% - ${x.grams} גרם`), `סה"כ: ${fmtPct(pv.totalPct)}% - ${pv.totalGrams} גרם`].join("\n");
        };
        overlay.querySelectorAll("[data-base]").forEach((b2) => {
            b2.onclick = async () => {
                const cur = currentBase().ids.slice();
                const id = Number(b2.dataset.base);
                const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
                if (!next.length) { toast("חייב להישאר לפחות רכיב אחד בבסיס"); return; }
                await saveBase(next, "manual", "");
                scaleGrams = null;
                draw();
            };
        });
        const autoBtn = overlay.querySelector("#p-auto");
        if (autoBtn) autoBtn.onclick = async () => { const s2 = suggestBaseHeuristic(r.name, items()); await saveBase(s2.ids, "auto", s2.reason); scaleGrams = null; draw(); };
        overlay.querySelectorAll("#p-mode [data-pm]").forEach((bt2) => { bt2.onclick = () => { pctMode = bt2.dataset.pm; scaleGrams = null; draw(); }; });
        const pCopy = overlay.querySelector("#p-copy");
        const pLang = bindLangPicker(overlay, "p", toast);
        const pWa = overlay.querySelector("#p-wa"), pPrint = overlay.querySelector("#p-print");
        const pDoc = async (fn) => { const parts = bakersText().split("\n"); const t = await shareDoc(pLang, `pct_${r.id}`, parts[0], parts.slice(1), [pCopy, pWa, pPrint]); if (t != null) fn(t); };
        if (pCopy) pCopy.onclick = () => pDoc(async (t) => { try { await navigator.clipboard.writeText(t); toast("הועתק"); } catch (e) { toast("ההעתקה נכשלה"); } });
        if (pWa) pWa.onclick = () => pDoc((t) => { if (!openWhatsapp(whatsappUrl(t))) toast("הדפדפן חסם את פתיחת הדף. יש לאפשר חלונות קופצים לאתר ולנסות שוב."); });
        if (pPrint) pPrint.onclick = () => pDoc((t) => printLabel(r.name + " - באחוזים", t));

        // ---- לשונית תזונה ----
        overlay.querySelectorAll("[data-nu-open]").forEach((b2) => {
            b2.onclick = () => { const id = Number(b2.dataset.nuOpen); const row = byId.get(id); openNutritionLookup({ name: row ? row.name : "", cleanName: row ? labelNameOf(row, byId, labelNames) : "", pantryId: id, onDone: () => openRecipeDetails(r, container, "nutri"), onCreateRecipe: row ? () => startPreparedRecipe(id) : null }); };
        });
        const nuServ = overlay.querySelector("#nu-serving");
        if (nuServ) nuServ.onchange = () => { servingG = textToGrams(nuServ.value) || 0; draw(); };
        const nutriText = () => {
            const N = computeNutrition({ items: r.items, byId, nutritionById: nutriDb, weightG: r.final_weight > 0 && !r.is_auto_weight ? r.final_weight : 0, nameFn });
            return [`${r.name} - ערכים תזונתיים ל-100 גרם`, ...NUTRIENTS.map((n) => `${n.label}: ${N.per100[n.key]}`), `חושב על ${Math.round(N.weightG)} גרם. הערכה בלבד`].join("\n");
        };
        const nuCopy = overlay.querySelector("#nu-copy");
        const nuLang = bindLangPicker(overlay, "nu", toast);
        const nuPrint = overlay.querySelector("#nu-print");
        const nuDoc = async (fn) => { const parts = nutriText().split("\n"); const t = await shareDoc(nuLang, `nutri_${r.id}`, parts[0], parts.slice(1), [nuCopy, nuPrint]); if (t != null) fn(t); };
        if (nuCopy) nuCopy.onclick = () => nuDoc(async (t) => { try { await navigator.clipboard.writeText(t); toast("הועתק"); } catch (e) { toast("ההעתקה נכשלה"); } });
        if (nuPrint) nuPrint.onclick = () => nuDoc((t) => printLabel(r.name + " - ערכים תזונתיים", t));
        const nuSticker = overlay.querySelector("#nu-sticker");
        if (nuSticker) nuSticker.onclick = () => {
            const N = computeNutrition({ items: r.items, byId, nutritionById: nutriDb, weightG: r.final_weight > 0 && !r.is_auto_weight ? r.final_weight : 0, nameFn });
            openNutritionStickerModal({ name: r.name, nutrients: NUTRIENTS, per100: N.per100, servingG, perServingFn: perServing });
        };

        // ---- לשונית מחולל ----
        const bind = (sel, ev, fn) => { const el = overlay.querySelector(sel); if (el) el[ev] = fn; };
        overlay.querySelectorAll("#g-quick [data-q]").forEach((b) => { b.onclick = () => { gen.mode = "factor"; gen.value = Number(b.dataset.q); draw(); }; });
        bind("#g-mode", "onchange", (e) => {
            gen.mode = e.target.value;
            if (gen.mode !== "have") gen.value = gen.mode === "weight" ? Math.round(genWeight() * 2) : 2;
            draw();
        });
        // אחרי שהוזנה כמות שאר השדות מתקפלים והמתכון המחודש עולה למעלה; מחיקת המספר מחזירה את כל הרשימה
        overlay.querySelectorAll(".g-have").forEach((inp) => { inp.onchange = () => { gen.have[inp.dataset.idx] = inp.value; lastDrawnTab = null; draw(); }; });
        bind("#g-val", "onchange", (e) => {
            if (gen.mode === "weight") gen.value = textToGrams(e.target.value);
            else if (gen.mode === "factor") { const n = parseFloat(String(e.target.value).replace(",", ".")); const div = overlay.querySelector("#g-op") && overlay.querySelector("#g-op").value === "div"; gen.value = n > 0 ? (div ? 1 / n : n) : NaN; }
            else gen.value = parseFloat(String(e.target.value).replace(",", "."));
            draw();
        });
        bind("#g-op", "onchange", (e) => {
            const n = parseFloat(String(overlay.querySelector("#g-val").value).replace(",", "."));
            if (n > 0) gen.value = e.target.value === "div" ? 1 / n : n;
            draw();
        });
        bind("#g-round", "onchange", (e) => { gen.round = e.target.checked; draw(); });
        bind("#cv-box", "ontoggle", (e) => { conv.open = e.target.open; });
        bind("#cv-ing", "onchange", (e) => { conv.idx = e.target.value === "" ? null : Number(e.target.value); conv.open = true; draw(); });
        bind("#cv-qty", "onchange", (e) => { conv.qty = e.target.value; conv.open = true; draw(); });
        bind("#cv-unit", "onchange", (e) => { conv.unit = e.target.value; conv.open = true; draw(); });
        bind("#cv-use", "onclick", () => { const cv = convView(); if (cv.res) { gen.have[cv.sel.idx] = gramsToKgText(cv.res.grams); conv.open = true; draw(); } });
        bind("#cv-save", "onclick", busy(async () => {
            const cv = convView();
            const gPerUnit = parseFloat(String(overlay.querySelector("#cv-setg").value).replace(",", ".")); // תמיד בגרמים, בלי קשר למצב ההקלדה
            const d = densityFromUnitGrams(conv.unit, gPerUnit);
            if (!cv.sel || !d) { toast("יש להזין כמה גרם יש ביחידה אחת"); return; }
            const all = await getSetting("unit_density", {});
            all[learnKey(cv.name)] = d;
            await setSetting("unit_density", all);
            setLearnedDensities(all);
            toast("נשמר: " + cv.name);
            conv.open = true;
            draw();
        }));
        if (tab === "gen") {
            const f = genFactor().f;
            const sc = f ? scaleRecipe(genItems, f, rows, { round: gen.round }) : null;
            const genText = () => [`${r.name}, פי ${+f.toFixed(3)}`, ...[...sc.rows].sort((a, b) => b.grams - a.grams).map((o) => `${nameOf(o)}${o.egg_part && o.egg_part !== "whole" ? " (" + EGG_PART_UI[o.egg_part] + ")" : ""}: ${o.unit_count ? countText(o) : fmtQty(o.grams)}`), `סה"כ: ${fmtQty(sc.totalGrams)}`, ...sc.eggs.map(eggSummaryText)].join("\n");
            const gLang = bindLangPicker(overlay, "g", toast);
            const gBtns = ["#g-copy", "#g-wa", "#g-print"].map((s) => overlay.querySelector(s));
            const gDoc = async (fn) => { const parts = genText().split("\n"); const t = await shareDoc(gLang, `gen_${r.id}`, parts[0], parts.slice(1), gBtns); if (t != null) fn(t); };
            bind("#g-copy", "onclick", () => gDoc(async (t) => { try { await navigator.clipboard.writeText(t); toast("הועתק"); } catch (e) { toast("ההעתקה נכשלה"); } }));
            bind("#g-wa", "onclick", () => gDoc((t) => { if (!openWhatsapp(whatsappUrl(t))) toast("הדפדפן חסם את פתיחת הדף. יש לאפשר חלונות קופצים לאתר ולנסות שוב."); }));
            bind("#g-print", "onclick", () => gDoc((t) => printLabel(r.name + " - מוגדל", t)));
        }

        // ---- לשונית רכיבים ואלרגנים ----
        overlay.querySelectorAll("[data-al-edit]").forEach((b) => {
            b.onclick = () => openAllergenModal(byId.get(Number(b.dataset.alEdit)), byId, labelNames, (updated) => { byId.set(updated.id, updated); draw(); });
        });
        const dPct = overlay.querySelector("#d-pct");
        if (dPct) dPct.onchange = (e) => { showPercent = e.target.checked; draw(); };
        const dCopy = overlay.querySelector("#d-copy");
        if (dCopy) dCopy.onclick = async () => { try { await navigator.clipboard.writeText(labelText); toast("הועתק"); } catch (e) { toast("ההעתקה נכשלה"); } };
        const dShare = overlay.querySelector("#d-share");
        if (dShare) dShare.onclick = async () => {
            try { if (navigator.share) await navigator.share({ title: r.name, text: labelText }); else toast("השיתוף לא נתמך בדפדפן זה. יש להשתמש בהעתקה"); } catch (e) { /* בוטל */ }
        };
        const dPrint = overlay.querySelector("#d-print");
        if (dPrint) dPrint.onclick = () => printLabel(r.name, labelText);
        const dSticker = overlay.querySelector("#d-sticker");
        if (dSticker) dSticker.onclick = () => openStickerModal({ recipeId: r.id, name: r.name, allergens: recipeAllergenText() });
    };
    draw();
}

// עריכת אלרגנים של מוצר (נפתח מתוך המתכון). onSaved מקבל את שורת המוצר המעודכנת.
// טקסט מצב אלרגנים של מוצר (HTML): ידוע / ללא / לפחות / לא ידוע. אין ניחוש: מה שלא ידוע מסומן כך באדום.
function allergenStatusHtml(res) {
    const names = escapeHtml(allergenLabels(res.keys).join(", "));
    const src = res.source === "manual" ? "הוגדר" : "מהמאגר";
    if (res.status === "free") return `ללא אלרגנים, ${src}`;
    if (res.status === "known") return `${names} (${src})`;
    if (res.status === "partial") return `<span style="color:var(--danger);">לפחות: ${names}. ייתכנו אלרגנים נוספים - צלם תווית</span>`;
    const likely = res.likely && res.likely.length ? `, בדרך כלל: ${escapeHtml(allergenLabels(res.likely).join(", "))}` : "";
    return `<span style="color:var(--danger);">לא ידוע${likely} - צלם תווית או הגדר</span>`;
}

function openAllergenModal(row, byId, labelNames, onSaved) {
    const res = resolveAllergens(row, byId, labelNames);
    let sel = new Set(res.status === "unknown" ? [] : res.keys);
    const overlay = openModal(`
        <h2>אלרגנים - ${escapeHtml(res.name)}</h2>
        <div class="hint" style="margin-bottom:6px;">מצב נוכחי: ${allergenStatusHtml(res)}</div>
        <div class="field"><label>שם בתווית ${info("השם שיופיע ברשימת הרכיבים בתווית ובמדבקה. למשל המוצר בחומרי הגלם נקרא 'שום שלם 4 יחידות', ובתווית רוצים 'שום'. ריק = שם נקי אוטומטי.")}</label><input type="text" id="al-label-name" value="${escapeHtml(labelNames[row.id] || "")}" placeholder="${escapeHtml(res.name)}"></div>
        <div class="card-title" style="margin:8px 0 4px;">מה המוצר מכיל? סמן רק מה שידוע בוודאות, מהתווית</div>
        <div class="chips" id="al-chips"></div>
        <div class="hint">אם לא סימנת כלום ולחצת שמירה - המוצר יוגדר "ללא אלרגנים". אם אתה לא יודע, בחר "השאר לא ידוע" או צלם את התווית.</div>
        <div class="error-msg"></div>
        <div class="modal-actions" style="flex-wrap:wrap;"><button type="button" class="btn btn-secondary" id="al-cancel">ביטול</button><button type="button" class="btn btn-secondary" id="al-unknown">השאר לא ידוע</button><button type="button" class="btn btn-primary" id="al-save">שמירה</button></div>`);
    const box = overlay.querySelector("#al-chips");
    const draw = () => {
        box.innerHTML = ALLERGENS.map((a) => `<button type="button" class="chip ${sel.has(a.key) ? "active" : ""}" data-al="${a.key}">${a.label}</button>`).join("");
        box.querySelectorAll("[data-al]").forEach((b) => { b.onclick = () => { if (sel.has(b.dataset.al)) sel.delete(b.dataset.al); else sel.add(b.dataset.al); draw(); }; });
    };
    draw();
    overlay.querySelector("#al-cancel").onclick = closeModal;
    const saveLabelName = async () => {
        const all = await setLabelName(row.id, overlay.querySelector("#al-label-name").value);
        for (const k of Object.keys(labelNames)) delete labelNames[k];
        Object.assign(labelNames, all); // מעדכן את המפה שהמסך משתמש בה
    };
    overlay.querySelector("#al-save").onclick = busy(async () => {
        if (sel.size === 0 && !(await confirmDialog('לא סימנת אף אלרגן. לשמור את המוצר כ"ללא אלרגנים"? אם אינך בטוח, בטל ובחר "השאר לא ידוע" או צלם את התווית.'))) return;
        const updated = await setItemAllergens(row.id, [...sel]);
        await saveLabelName();
        closeModal();
        toast("נשמר");
        onSaved(updated);
    });
    overlay.querySelector("#al-unknown").onclick = busy(async () => {
        const updated = await clearItemAllergens(row.id);
        await saveLabelName();
        closeModal();
        toast("סומן כלא ידוע");
        onSaved(updated);
    });
}

function scanNoticeHtml(draft) {
    const unmatched = [], fuzzy = [], noQty = [];
    for (const ing of draft.ingredients) {
        if (!ing.pantry_item_id) unmatched.push(ing.original_name);
        else if (ing.fuzzy) fuzzy.push(`${ing.original_name} ← ${ing.matched_name}`);
        if (ing.pantry_item_id && !ing.quantity_g) noQty.push(ing.original_name);
    }
    // כותרת קצרה ושורה לכל מוצר, בלי הסברים
    const group = (title, list) => (list.length ? `<div style="margin-bottom:8px;"><b>${title}</b>${list.map((x) => `<div>${escapeHtml(x)}</div>`).join("")}</div>` : "");
    const html = group("חסרים בחומרי הגלם", unmatched) + group("שויכו, יש לבדוק", fuzzy) + group("חסרה כמות", noQty);
    return `<div class="hint-warn">${html || "כל המרכיבים זוהו. יש לבדוק את הכמויות לפני שמירה."}</div>`;
}

// שלב אחד לכל הרכיבים שלא נמצאו בחומרי הגלם: שם, קטגוריה, נמדד ב- ומחיר (לא חובה). מחזיר Map לפי מזהה שורה, או null אם ביטל
function askMissingIngredients(todo, srcBlob = null, readInfo = {}) {
    return new Promise((resolve) => {
        const unitOf = (um) => (um.unit === "ml" || um.unit === "l" ? "liter" : um.unit === "unit" ? (unitWeightG(um.name) ? "weight" : "unit") : "weight"); // מוצר שיש לו משקל ליחידה בטבלה (שום, צ'ילי...) נמכר במשקל
        const cats = Object.keys(CATEGORY_GROUPS);
        const keyOfName = (x) => String(x.um.name || "").trim().toLowerCase();
        const groups = [...todo.reduce((m, x) => m.set(keyOfName(x), [...(m.get(keyOfName(x)) || []), x]), new Map()).values()]; // אותו שם פעמיים: כרטיס אחד
        // שכבה נפרדת מעל מסך בניית המתכון (חלון רגיל היה סוגר אותו)
        const ov = document.createElement("div");
        ov.className = "picker";
        document.body.appendChild(ov);
        layerOpened();
        const shut = () => { ov.remove(); layerClosed(); };
        const srcUrl = srcBlob && String(srcBlob.type || "").startsWith("image/") ? URL.createObjectURL(srcBlob) : "";
        ov.innerHTML = `<div class="pk-top"><div class="pk-title">רכיבים שלא נמצאו בחומרי הגלם</div></div>
            <div style="padding:0 16px;overflow:auto;flex:1;"><div class="hint" style="margin-bottom:8px;">יש לבדוק את הקטגוריה והיחידה, ולהוסיף מחיר אם הוא ידוע. ללא מחיר הרכיב נכנס למתכון ומסומן ממתין למחיר.</div>
            ${srcUrl ? `<div class="hint" style="margin:0 0 4px;">המסמך המקורי, לבדיקת השמות. לחיצה מגדילה.</div><img id="mi-src" src="${srcUrl}" alt="" style="width:100%;max-height:26vh;object-fit:contain;border:1px solid var(--border,#0003);border-radius:8px;margin-bottom:8px;cursor:zoom-in;">` : ""}
            ${readInfo.transcript ? `<details style="margin:0 0 8px;"><summary class="hint">הטקסט שנקרא מהתמונה</summary><div class="hint" style="white-space:pre-wrap;">${escapeHtml(readInfo.transcript)}</div></details>` : ""}${readInfo.model ? `<div class="hint" style="margin:0 0 8px;">נקרא על ידי ${escapeHtml(readInfo.model)}</div>` : ""}
            ${groups.map((g) => { const x = g[0], i = todo.indexOf(x); return `<div class="card" style="margin:0 0 8px;" data-i="${i}">
                <div class="field" style="margin:0 0 6px;"><input type="text" data-f="name" value="${escapeHtml(x.um.name)}"></div>
                <div class="form-row">
                    <div class="field"><label>קטגוריה</label><select data-f="cat">${cats.map((c) => `<option value="${escapeHtml(c)}"${c === guessCategory(x.um.name) ? " selected" : ""}>${escapeHtml(c)}</option>`).join("")}</select></div>
                    <div class="field"><label>נמדד ב-</label><select data-f="unit">${UNIT_TYPES.map((u) => `<option value="${u}"${u === unitOf(x.um) ? " selected" : ""}>${escapeHtml(UNIT_TYPE_LABELS[u])}</option>`).join("")}</select></div>
                </div>
                <div class="field" data-f-ua style="margin:0 0 6px;${unitOf(x.um) === "unit" ? "" : "display:none;"}"><input type="text" inputmode="decimal" data-f="ua" placeholder="משקל ליחידה בגרמים, לא חובה"></div>
                <div class="field" style="margin:0;display:flex;gap:10px;align-items:center;"><input type="text" inputmode="decimal" data-f="price" placeholder="מחיר, לא חובה" style="flex:1;"${isWaterName(x.um.name) ? " disabled" : ""}><label class="checkbox-field"><input type="checkbox" data-f="free"${isWaterName(x.um.name) ? " checked" : ""}><span>ללא עלות</span></label></div></div>`; }).join("")}</div>
            <div style="padding:10px 16px calc(10px + env(safe-area-inset-bottom,0px));display:flex;gap:8px;"><button type="button" class="btn btn-secondary" id="mi-skip">דלג</button><button type="button" class="btn btn-primary" id="mi-ok" style="flex:1;">הוסף הכול</button></div>`;
        const srcImg = ov.querySelector("#mi-src"); if (srcImg) srcImg.onclick = () => showImageFullscreen(srcBlob, "המסמך המקורי");
        ov.querySelectorAll('[data-f="unit"]').forEach(bindUnitChoice);
        ov.querySelectorAll('[data-f="unit"]').forEach((u) => u.addEventListener("change", () => { u.closest(".card").querySelector("[data-f-ua]").style.display = u.value === "unit" ? "" : "none"; }));
        ov.querySelectorAll('[data-f="free"]').forEach((cb) => cb.addEventListener("change", () => { const card = cb.closest(".card"), pr = card.querySelector('[data-f="price"]'); pr.disabled = cb.checked; if (cb.checked) { pr.value = ""; const cs = card.querySelector('[data-f="cat"]'); if (cs && [...cs.options].some((o) => o.value === "ללא עלות")) cs.value = "ללא עלות"; } }));
        ov.querySelector("#mi-skip").onclick = () => { shut(); resolve(null); };
        ov.querySelector("#mi-ok").onclick = () => {
            const out = new Map();
            ov.querySelectorAll("[data-i]").forEach((card) => {
                const x = todo[Number(card.dataset.i)];
                const f = (k) => card.querySelector(`[data-f="${k}"]`).value;
                const rec = { name: f("name").trim() || x.um.name, category: f("cat"), unit_type: f("unit"), price: f("price").trim(), free: card.querySelector('[data-f="free"]').checked, unit_amount: f("unit") === "unit" ? f("ua").trim() : "" };
                groups.find((g) => g[0] === x).forEach((y) => out.set(y.id, rec));
            });
            shut();
            resolve(out);
        };
    });
}

// ניצולת בשורה: אחרי ההעברה (דגל done) כל שורה של מוצר רגיל נושאת ניצולת משלה, ובלי הגדרה היא 100 (בלי ניצולת)
let lineYieldReady = false;
let lastYields = {};
let deals = new Map(); // מחיר לאחר הנחה לכל חומר גלם, לפי החשבונית האחרונה
const lineYieldOf = (s, meta) => (meta.prep === "raw" ? 100 : Number(meta.lineYield) > 0 && Number(meta.lineYield) < 100 ? Number(meta.lineYield) : lineYieldReady ? 100 : (Number(s.item.yield_pct) > 0 && Number(s.item.yield_pct) < 100 ? Number(s.item.yield_pct) : 100));

// חוזרים למתכון שהיה באמצע כשהאפליקציה נסגרה
export async function restoreUnsavedRecipe(container) {
    const snap = readUnsaved();
    if (!snap) return;
    let existing = null;
    if (snap.id != null) {
        existing = (await listRecipesWithItems()).find((r) => r.id === snap.id);
        if (!existing) { clearUnsaved(); return; }
    }
    let file = null;
    if (snap.file) { try { file = await (await fetch(snap.file)).blob(); } catch (e) { /* בלי המסמך */ } }
    const draft = !existing && (snap.fromScan || file) ? { source_file: file, manual: snap.manual, ingredients: [] } : null;
    await openRecipeModal(existing, container, draft, snap);
    toast("המתכון שוחזר");
}

async function openRecipeModal(existing, container, draft = null, restore = null) {
    lineYieldReady = (await getSetting(LINE_YIELD_FLAG, "")) === "done";
    lastYields = await getLastYields();
    deals = dealPrices(await dbGetAll("invoices"), await dbGetAll("invoiceItems"));
    resetPickerMemory();
    setLearnedDensities(await getSetting("unit_density", {})); // כוס/כף של מוצר שנקבע בממיר
    const sources = await ingredientSources();
    const isEdit = !!existing;
    const src = restore || existing || draft;
    const categoryList = await getRecipeCategories();
    if (src && src.category && !categoryList.includes(src.category)) categoryList.push(src.category);
    let rowCounter = 0;
    const rowMeta = new Map(); // id -> { um: {name, quantity, unit} | null }
    // אפשרויות הכמות בשורה: ק"ג, אחוז מהבסיס, ולמוצר שמכירים (עגבניה, לימון...) גם יחידות לפי משקל ממוצע ומ"ל מיץ
    const modeOptionsHtml = (selected, item) => {
        const opts = [["", isGramMode() ? "כמות בגרם" : 'כמות בק"ג']];
        if (addonOn("pct") || selected === "base" || selected === "total") opts.push(["base", "אחוז מהבסיס"]);
        if (selected === "total") opts.push(["total", "אחוז מהמסה"]);
        if (item && !isCountItem(item) && !isEggProduct(item) && (addonOn("est") || /^(est_|juice)/.test(selected || ""))) {
            if (unitWeightG(item.name)) opts.push(["est_s", "יחידות קטנות, הערכה"], ["est_m", "יחידות בינוניות, הערכה"], ["est_l", "יחידות גדולות, הערכה"]);
            opts.push(["est_p", "יחידות לפי משקל יחידה"]);
            if (juiceInfo(item.name)) opts.push(["juice", 'מ"ל מיץ, כמה פירות']);
        }
        if (selected === "pinch") opts.push(["pinch", "קורטים, הערכה"]);
        return opts.map(([v, l]) => `<option value="${v}" ${v === (selected || "") ? "selected" : ""}>${l}</option>`).join("");
    };

    const overlay = openModal(`
        <div class="pg-top"><button type="button" class="pg-back" id="btn-cancel" aria-label="חזרה">→</button>
            <div class="pg-title">${isEdit ? (existing.status === "draft" ? "עריכת מתכון, טיוטה" : "עריכת מתכון") : draft && draft.manual ? "מתכון חדש למוצר מעובד" : draft ? "מתכון חדש מסריקה" : "מתכון חדש"}</div></div>
        <div class="pg-body">
            ${draft && draft.manual ? '<div class="hint-warn">יש להוסיף את הכמויות, למשל שום ושמן, ומשקל סופי אחרי הטיגון אם יש ירידה. אחרי השמירה אפשר להחליף את המוצר במתכון הזה.</div>' : draft && !restore ? scanNoticeHtml(draft) : ""}
            <div class="field"><label>שם המתכון</label><input type="text" id="f-name" value="${src ? escapeHtml(src.name) : ""}"></div>
            <div class="field">
                <label>קטגוריה</label>
                <select id="f-category">
                    <option value="">בחר...</option>
                    ${categoryList.map((c) => `<option value="${escapeHtml(c)}" ${((src && src.category) || "כללי") === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
                    <option value="__new__">＋ קטגוריה חדשה...</option>
                </select>
                <input type="text" id="f-newcat" maxlength="30" placeholder="שם הקטגוריה החדשה" style="display:none;margin-top:6px;">
            </div>
            <div class="pg-sec">מרכיבים</div>
            <div id="ingredients-box"></div>
            <button type="button" class="pg-add" id="btn-add-row">＋ הוספת מרכיב</button>
            <details class="pg-more"><summary>הוראות הכנה</summary><textarea id="f-method" rows="5" style="width:100%;">${src && src.method ? escapeHtml(src.method) : ""}</textarea></details>
            <details class="pg-more"><summary>הערות</summary><textarea id="f-notes" rows="3" style="width:100%;" placeholder="חיי מדף, ציוד, דגשי הגשה. לא משפיע על העלות">${restore ? escapeHtml(restore.notes || "") : existing && existing.notes ? escapeHtml(existing.notes) : ""}</textarea></details>
            <div class="card-pg" style="margin-top:10px;">
                <div class="hint" style="margin:0 0 4px;">איך נמדד מה שיוצא?</div>
                <div class="seg" id="yield-mode" style="margin-bottom:8px;"><button type="button" data-ym="weight" class="${src && (src.yield_units || src.measure === "l") ? "" : "active"}">משקל</button><button type="button" data-ym="liter" class="${src && !src.yield_units && src.measure === "l" ? "active" : ""}">ליטר</button><button type="button" data-ym="units" class="${src && src.yield_units ? "active" : ""}">יחידות</button></div>
                <div class="field" id="units-box" style="margin:0;${src && src.yield_units ? "" : "display:none;"}"><label>כמה יחידות יוצאות</label><input type="text" inputmode="decimal" id="f-units" value="${src && src.yield_units ? src.yield_units : ""}" placeholder="למשל 62"><div class="hint" id="f-unit-cost"></div></div>
                <div class="field" id="weight-box" style="margin:0;${src && src.yield_units ? "display:none;" : ""}"><label><span id="liter-label" style="${src && src.measure === "l" ? "" : "display:none;"}">${isGramMode() ? "נפח סופי, מ\"ל, לא חובה" : "נפח סופי בליטר, לא חובה"}</span><span id="weight-label" style="${src && src.measure === "l" ? "display:none;" : ""}">${isGramMode() ? "משקל סופי אחרי בישול וסינון, גרם, לא חובה" : 'משקל סופי אחרי בישול וסינון, ק"ג, לא חובה'}</span> ${info('ריק = סכום הרכיבים הגולמיים. אם המתכון מתבשל, מתמצה או מסונן והמשקל יורד, למשל מ-0.733 ל-0.550, יש להוסיף נתון משקל סופי. העלות לגרם והעלות לק"ג יחושבו על המשקל הסופי, כך שהם מדויקים.')}</label>
                    <input type="text" inputmode="decimal" id="f-manual-weight" value="${restore ? escapeHtml(restore.weightText || "") : existing ? (existing.is_auto_weight ? "" : gramsToKgText(existing.final_weight)) : draft && draft.final_weight > 0 ? gramsToKgText(draft.final_weight) : ""}" placeholder="${isGramMode() ? "למשל 550" : "למשל 0.550"}">
                    <div class="hint" id="f-weight-echo"></div></div>
            </div>
            ${(existing && existing.source_file) || (draft && draft.source_file) ? '<div class="hint">📎 המסמך המקורי יישמר עם המתכון.</div>' : ""}
            <div class="hint" id="egg-note"></div>
            <div class="hint" id="partial-note" style="display:none;color:var(--danger);">העלות חלקית, יש רכיבים שלא במערכת.</div>
            <button type="button" class="btn btn-secondary" id="btn-add-missing" style="display:none;margin:6px 0;">➕ הוספת כל החסרים לחומרי הגלם, ללא מחיר</button>
        </div>
        <div class="pg-foot"><div class="pg-sum"><span>עלות מתכון</span><b id="total-cost-display">${cur()}0.00</b></div>
            <div class="error-msg" id="save-err"></div>
            <button type="button" class="btn btn-primary btn-block" id="btn-save">שמירת מתכון</button></div>
    `, { page: true });

    const box = overlay.querySelector("#ingredients-box");
    const unitsMode = () => overlay.querySelector("#yield-mode .active").dataset.ym === "units";
    const subOpts = await listSubRecipeOptions(existing ? existing.id : null); // מתכונים שאפשר להוסיף כתת-מתכון
    const selectOptions = (selectedId) => sources.map((s) => `<option value="${s.id}" ${String(selectedId) === String(s.id) ? "selected" : ""}>${s.indent ? "↳ " : ""}${escapeHtml(s.name)}</option>`).join("")
        + subOpts.map((s) => `<option value="r${s.id}" ${String(selectedId) === "r" + s.id ? "selected" : ""}>📖 ${escapeHtml(s.name)}</option>`).join("");

    // מוצר שנבחר ויש לו ניצולת מוכרת בטבלה: נשמרת במוצר ומיושמת מיד, בלי שהמשתמש יזין אחוז
    async function autoYield(sel) {
        if (!sel || !sel.item || isCountItem(sel.item) || isEggProduct(sel.item)) return;
        const pct = null; // ניצולת ידנית בלבד: אין הערכה אוטומטית
        if (!pct) return;
        try { if (await setEstimatedYield(sel.id, pct)) { sel.item.yield_pct = pct; sel.item.yield_est = true; } } catch (e) { /* לא קריטי */ }
    }
    const weightText = (g) => (g >= 1000 ? `${+(g / 1000).toFixed(2)} ק"ג` : `${g < 100 ? +g.toFixed(1) : Math.round(g)} גרם`);

    // שורת ביצים שנכתבה בספירה: מציגים כמה ביצים (לפי הגודל והחלק), לא גרמים
    const eggCountOf = (p) => { if (p.egg_n > 0) return p.egg_n; const s = sources.find((x) => x.id === p.pantry_item_id); return s ? Math.round((Number(p.quantity_g) / partGrams(eggSizeOf(s.item), p.egg_part || "whole")) * 100) / 100 : p.quantity_g; };
    function addRow(prefill) {
        const id = rowCounter++;
        const um = prefill && prefill.um ? prefill.um : null;
        rowMeta.set(id, { um, useDeal: !!(prefill && prefill.use_deal), dealFor: prefill && prefill.use_deal ? String(prefill.pantry_item_id) : null, lineYield: prefill && Number(prefill.line_yield) > 0 ? Number(prefill.line_yield) : null, eggPart: (prefill && prefill.egg_part) || "whole", eggSize: null, eggUnit: prefill && prefill.egg_unit === "unit" ? "unit" : "g", pct: (prefill && (prefill.pct_mode || prefill.est_mode)) || null, prep: prefill && (prefill.prep === "raw" || prefill.prep === "proc") ? prefill.prep : null });
        const row = h(`
            <div class="item-row-inputs" id="ing-row-${id}">
                ${um && um.manual ? `<div class="field" style="margin:0 0 6px;"><input type="text" id="ing-name-${id}" placeholder="שם הרכיב, לא במערכת" value="${escapeHtml(um.name || "")}"></div>` : um ? `<div class="hint-warn" id="ing-um-${id}" style="margin-top:0;">
                    <div class="field" style="margin:0 0 6px;"><label>מהמסמך, ניתן לערוך</label><input type="text" id="ing-name-${id}" value="${escapeHtml(um.name || "")}"></div>
                    <div class="form-row"><div class="field"><label>כמות במסמך</label><input type="text" inputmode="decimal" id="ing-oq-${id}" value="${um.quantity != null ? escapeHtml(um.quantity) : ""}"></div>
                    <div class="field"><label>יחידה</label><select id="ing-ou-${id}"><option value=""></option>${[...new Set([...Object.keys(UNIT_HE), um.unit].filter(Boolean))].map((k) => `<option value="${escapeHtml(k)}" ${k === um.unit ? "selected" : ""}>${escapeHtml(UNIT_HE[k] || k)}</option>`).join("")}</select></div></div></div>` : ""}
                ${!um && prefill && prefill.read ? `<div class="field" style="margin:0 0 6px;"><label>מהמסמך, ניתן לערוך</label><input type="text" id="ing-read-${id}" value="${escapeHtml(prefill.read)}"></div>` : ""}
                <div class="top-line">
                    <button type="button" class="pick-btn" id="ing-pick-${id}" style="flex:2;">בחר מרכיב...</button>
                    <select id="ing-source-${id}" style="display:none;">
                        <option value="">${um ? "בחר מוצר מחומרי הגלם..." : "בחר מרכיב..."}</option>
                        ${selectOptions(prefill ? (prefill.sub_recipe_id != null ? "r" + prefill.sub_recipe_id : prefill.pantry_item_id) : null)}
                    </select>
                    <input type="text" inputmode="decimal" id="ing-qty-${id}" placeholder="${isGramMode() ? "גרם" : 'ק"ג'}" style="width:80px;" value="${prefill && prefill.pct_mode ? countToText(prefill.pct) : prefill && prefill.est_mode ? countToText(prefill.est_n) : prefill && prefill.quantity_g != null ? (prefill.unit_count ? countToText(prefill.quantity_g) : prefill.egg_unit === "unit" ? countToText(eggCountOf(prefill)) : gramsToKgText(prefill.quantity_g)) : (um && gramsFromOriginal(um, null) != null ? gramsToKgText(gramsFromOriginal(um, null)) : "")}">
                    <button type="button" class="remove-row-btn" data-remove="${id}" aria-label="הסרת שורה">✕</button>
                </div>
                ${um ? "" : `<select id="ing-mode-${id}" style="width:auto;font-size:12px;padding:2px 6px;margin:2px 0;">${modeOptionsHtml((prefill && (prefill.pct_mode || prefill.est_mode)) || "", (sources.find((x) => String(x.id) === String(prefill && prefill.pantry_item_id)) || {}).item)}</select><input type="text" inputmode="decimal" id="ing-pw-${id}" placeholder="גרם ליחידה" style="display:none;width:100px;font-size:12px;margin:2px 4px;">`}
                <div class="line-total" id="ing-line-${id}"></div>
                <button type="button" class="chip" id="ing-prep-${id}" style="display:none;margin:2px 0;"></button> <button type="button" class="chip" id="ing-last-${id}" style="display:none;margin:2px 0;"></button> <button type="button" class="chip" id="ing-deal-${id}" style="display:none;margin:2px 0;"></button><div class="hint" id="ing-ng-${id}" style="display:none;margin:2px 0;"></div>
                <div id="ing-wbox-${id}" style="display:none;background:var(--accent-soft);color:var(--text);border-radius:8px;padding:8px;margin:4px 0;"><div class="hint" style="margin:0 0 6px;">הכמות בשורה היא המשקל אחרי ניקוי. העלות מחושבת לפי מחיר הקנייה, והאחוז נשמר בשורה.</div><div class="form-row"><div class="field"><label>ניצולת באחוזים</label><input type="text" inputmode="decimal" id="ing-wp-${id}"></div></div><div class="hint" style="margin:0 0 4px;">או משקל המוצר לפני ואחרי ניקוי, בגרמים</div><div class="form-row"><div class="field"><label>לפני</label><input type="text" inputmode="decimal" id="ing-wb-${id}"></div><div class="field"><label>אחרי</label><input type="text" inputmode="decimal" id="ing-wa-${id}"></div></div><div class="error-msg" id="ing-we-${id}"></div><div style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="btn btn-primary btn-small" id="ing-ws-${id}">שמירה</button><button type="button" class="btn btn-secondary btn-small" id="ing-wn-${id}">ללא ניצולת בשורה זו</button></div></div>
                <div class="hint" id="ing-echo-${id}" style="margin:2px 0;"></div>
                <div id="ing-egg-${id}" style="display:none;margin:6px 0;">
                    <div class="seg" id="ing-part-${id}">${EGG_PARTS.map(([k]) => `<button type="button" data-part="${k}">${EGG_PART_UI[k]}</button>`).join("")}</div>
                    <div class="form-row">
                        <div class="field"><label>גודל ${info("הגודל קובע כמה גרם חלבון וחלמון יש בביצה, ללא קליפה. נשמר במוצר הביצים.")}</label><select id="ing-size-${id}">${Object.keys(EGG_SIZES).map((k) => `<option value="${k}">${k}</option>`).join("")}</select></div>
                        <div class="field"><label>הכמות ב-</label><select id="ing-eunit-${id}"><option value="g">${isGramMode() ? "גרם" : 'ק"ג'}</option><option value="unit">יחידות</option></select></div>
                    </div>
                    <div class="hint" id="ing-egg-hint-${id}"></div>
                </div>
                ${um ? `<button type="button" class="btn btn-secondary btn-small" id="ing-qa-btn-${id}" style="margin-top:6px;">${um.manual ? "➕ הוספה לחומרי הגלם, מחיר לא חובה" : `➕ הוסף "${escapeHtml(um.name)}" לחומרי הגלם`}</button>
                <div id="ing-qa-${id}" style="display:none;background:var(--accent-soft);color:var(--text);border-radius:8px;padding:8px;margin-top:6px;">
                    <div class="form-row">
                        <div class="field"><label>קטגוריה</label><select id="qa-cat-${id}">${Object.keys(CATEGORY_GROUPS).map((c) => `<option value="${c}"${c === guessCategory(um.name) ? " selected" : ""}>${c}</option>`).join("")}</select></div>
                        <div class="field"><label>נמדד ב-</label><select id="qa-ut-${id}">${UNIT_TYPES.map((u) => `<option value="${u}">${UNIT_TYPE_LABELS[u]}</option>`).join("")}</select></div>
                    </div>
                    <div class="form-row">
                        <div class="field"><label id="qa-price-label-${id}">מחיר לק"ג ${curLabel()}</label><input type="number" step="any" id="qa-price-${id}"></div>
                        <div class="field" id="qa-ua-wrap-${id}" style="display:none;"><label>משקל ליחידה בגרם</label><input type="number" step="any" id="qa-ua-${id}"></div>
                    </div>
                    <button type="button" class="btn btn-primary btn-small" id="qa-add-${id}">הוסף לחומרי הגלם</button>
                    <div class="error-msg" id="qa-err-${id}"></div>
                </div>` : ""}
            </div>
        `);
        box.appendChild(row);
        { // משקל ליחידה שהוקלד נשמר במוצר, כדי שלא יישאלו שוב
            const pwEl = row.querySelector(`#ing-pw-${id}`);
            if (pwEl) {
                pwEl.addEventListener("input", () => { pwEl.dataset.touched = "1"; recalc(); });
                pwEl.addEventListener("change", async () => {
                    const sid = row.querySelector(`#ing-source-${id}`).value;
                    const src = sources.find((x) => String(x.id) === sid);
                    if (!src || sid.startsWith("r")) return;
                    try { await setPieceWeight(src.id, pwEl.value); const g = pieceGrams(pwEl.value); if (g) src.item.piece_g = g; else delete src.item.piece_g; } catch (e) { /* לא קריטי */ }
                });
            }
        }
        row.querySelector(`#ing-deal-${id}`).addEventListener("click", () => {
            const m = rowMeta.get(id);
            m.useDeal = !m.useDeal;
            m.dealFor = row.querySelector(`#ing-source-${id}`).value;
            markDirty(overlay);
            recalc();
        });
        { // כפתור ניצולת: האחוז נשמר במוצר, ובפעם הבאה לחיצה אחת מחילה אותו. הבחירה בשורה נשמרת בנפרד (prep)
            const wbox = row.querySelector(`#ing-wbox-${id}`), werr = row.querySelector(`#ing-we-${id}`);
            const selNow = () => sources.find((x) => String(x.id) === row.querySelector(`#ing-source-${id}`).value);
            const num = (sel) => { const t = String(row.querySelector(sel).value || "").trim().replace(",", "."); return t === "" ? null : Number(t); };
            const fail = (msg) => { werr.textContent = msg; werr.style.display = "block"; };
            row.querySelector(`#ing-prep-${id}`).addEventListener("click", () => {
                const sel = selNow();
                if (!sel) return;
                if (wbox.style.display !== "none") { wbox.style.display = "none"; return; }
                const y = lineYieldOf(sel, rowMeta.get(id));
                row.querySelector(`#ing-wp-${id}`).value = y > 0 && y < 100 ? String(+y.toFixed(1)) : "";
                row.querySelector(`#ing-wb-${id}`).value = "";
                row.querySelector(`#ing-wa-${id}`).value = "";
                werr.style.display = "none";
                wbox.style.display = "";
            });
            row.querySelector(`#ing-last-${id}`).addEventListener("click", () => {
                const sel = selNow(), v = sel ? Number(lastYields[sel.item.id]) : 0;
                if (!(v > 0)) return;
                const m = rowMeta.get(id); m.lineYield = v; m.prep = "proc";
                wbox.style.display = "none";
                markDirty(overlay);
                recalc();
            });
            // האחוז והמשקלים הם שתי דרכים לאותו נתון: עריכה של אחד מנקה את השני
            row.querySelector(`#ing-wp-${id}`).addEventListener("input", () => { row.querySelector(`#ing-wb-${id}`).value = ""; row.querySelector(`#ing-wa-${id}`).value = ""; });
            [`#ing-wb-${id}`, `#ing-wa-${id}`].forEach((sel) => row.querySelector(sel).addEventListener("input", () => { row.querySelector(`#ing-wp-${id}`).value = ""; }));
            row.querySelector(`#ing-wn-${id}`).addEventListener("click", () => { rowMeta.get(id).prep = "raw"; rowMeta.get(id).lineYield = null; wbox.style.display = "none"; recalc(); });
            row.querySelector(`#ing-ws-${id}`).addEventListener("click", async () => {
                const sel = selNow();
                if (!sel) return;
                const before = num(`#ing-wb-${id}`), after = num(`#ing-wa-${id}`), pct = num(`#ing-wp-${id}`);
                let yieldPct;
                if (before != null || after != null) {
                    if (!(before > 0) || !(after > 0)) return fail("יש להזין גם משקל לפני וגם משקל אחרי");
                    if (after >= before) return fail("המשקל אחרי חייב להיות קטן מהמשקל לפני");
                    yieldPct = Math.round((after / before) * 10000) / 100;
                } else {
                    if (!(pct > 0 && pct < 100)) return fail("יש להזין ניצולת באחוזים, בין 0 ל-100");
                    yieldPct = Math.round(pct * 100) / 100;
                }
                if (lineYieldReady) { // הניצולת נשמרת בשורה בלבד, לא במוצר
                    const m = rowMeta.get(id); m.lineYield = yieldPct; m.prep = "proc";
                    wbox.style.display = "none";
                    toast("הניצולת נשמרה בשורה");
                    recalc();
                    await rememberYield(lastYields, sel.item.id, yieldPct);
                    return;
                }
                try {
                    await setLineYield(sel.id, { yieldPct, weightBefore: before != null ? before : "", weightAfter: after != null ? after : "" });
                } catch (e) { return fail(e.message); }
                Object.assign(sel.item, { yield_pct: yieldPct, weight_before: before != null ? before : null, weight_after: after != null ? after : null });
                delete sel.item.yield_est;
                rowMeta.get(id).prep = "proc";
                wbox.style.display = "none";
                toast("הניצולת נשמרה במוצר");
                recalc();
            });
        }
        if (um) rowMeta.get(id).autoQty = row.querySelector(`#ing-qty-${id}`).value; // מולא מהמסמך, לא הוקלד
        // אחרי שנבחר מוצר מחומרי הגלם, הבלוק הצהוב של המסמך מצטמצם לשורה אפורה קטנה (אחרת נראה שעוד חסר משהו)
        if (um && !um.manual) {
            const blk = row.querySelector(`#ing-um-${id}`), src = row.querySelector(`#ing-source-${id}`);
            const sum = document.createElement("div");
            sum.className = "muted";
            sum.style.cssText = "font-size:12px;margin:0 0 4px;";
            blk.insertAdjacentElement("afterend", sum);
            row._syncUm = () => {
                const done = src.value !== "";
                blk.style.display = done ? "none" : "";
                sum.style.display = done ? "" : "none";
                const nm = (row.querySelector(`#ing-name-${id}`) || {}).value || um.name || "";
                sum.textContent = `מהמסמך: ${nm} ${originalText(um)}`.trim();
                const qaBtn = row.querySelector(`#ing-qa-btn-${id}`), qaBox = row.querySelector(`#ing-qa-${id}`);
                if (qaBtn) qaBtn.style.display = done ? "none" : "";
                if (done && qaBox) qaBox.style.display = "none";
            };
            src.addEventListener("change", row._syncUm);
            row._syncUm();
        }
        bindPickerButton({
            button: row.querySelector(`#ing-pick-${id}`), select: row.querySelector(`#ing-source-${id}`), title: "בחר מרכיב", keyOf: (it) => String(it.id),
            tabs: subOpts.length ? [{ key: "pantry", label: "מוצרים" }, { key: "recipe", label: "מתכונים, תת-מתכון" }] : null,
            // מוצר חדש תוך כדי בניית המתכון (בלי לעצור ולצאת לחומרי הגלם). מחיר לא חובה.
            onCreate: async (d) => {
                const newId = await addPantryItem({ name: d.name, category: d.category, unit_type: d.unit_type, unit_amount: d.unit_amount || "", price: d.price, allow_no_price: true, yield_pct: d.yield_pct, no_yield_est: d.no_yield_est, free: d.free });
                const item = await dbGet("pantryItems", newId);
                sources.push({ id: newId, name: item.name, indent: false, item });
                overlay.querySelectorAll('[id^="ing-source-"]').forEach((sel) => {
                    const opt = document.createElement("option");
                    opt.value = String(newId);
                    opt.textContent = item.name;
                    sel.appendChild(opt);
                });
                return { key: `p${newId}`, id: newId, name: item.name, category: item.category, subcategory: "", hint: "" };
            },
            getItems: () => {
                const unitWord = (it) => (it.unit_type === "unit" ? "יחידה" : it.unit_type === "liter" ? "ליטר" : 'ק"ג');
                assignAutoSubs(sources.filter((x) => !x.item.parent_id).map((x) => x.item));
                const recipeItems = subOpts.map((s) => ({ key: `r${s.id}`, id: "r" + s.id, tab: "recipe", name: s.name, category: s.category || "מתכונים", subcategory: "", hint: `${money(s.cost_per_gram * 1000)} / ק"ג` }));
                return recipeItems.concat(sources.filter((x) => !x.item.parent_id).map((x) => ({
                    tab: "pantry", key: `p${x.id}`, id: x.id, name: x.name, category: x.item.category, subcategory: subOf(x.item), hint: `${money(x.item.price)} / ${unitWord(x.item)}`,
                    children: sources.filter((c) => c.item.parent_id === x.id).map((c) => ({ key: `p${c.id}`, id: c.id, name: c.name, category: x.item.category, subcategory: subOf(x.item), hint: `${money(c.item.price)} / ${unitWord(c.item)}` })),
                })));
            },
        });
        row.querySelector(`#ing-source-${id}`).addEventListener("change", async () => {
            { const m = rowMeta.get(id), p = sources.find((x) => String(x.id) === row.querySelector(`#ing-source-${id}`).value);
              if (um && m.eggUnit === "unit" && !(p && isEggProduct(p.item))) { m.eggUnit = "g"; row.querySelector(`#ing-qty-${id}`).value = ""; m.autoQty = ""; } }
            if (um) eggCount(id, um, sources.find((x) => String(x.id) === row.querySelector(`#ing-source-${id}`).value));
            await autoYield(sources.find((x) => String(x.id) === row.querySelector(`#ing-source-${id}`).value));
            // שורה מהמסמך שנבחר לה מוצר: אם אין כמות בגרם - מחשבים מהכמות שכתובה במסמך
            const qtyEl = row.querySelector(`#ing-qty-${id}`);
            // (גם כמות שמולאה אוטומטית לפני שנבחר מוצר מתעדכנת: כוס קמח אחרת מכוס מים)
            if (um && rowMeta.get(id).eggUnit !== "unit" && (!qtyEl.value || qtyEl.value === rowMeta.get(id).autoQty)) {
                const s = sources.find((x) => String(x.id) === row.querySelector(`#ing-source-${id}`).value);
                if (s && isCountItem(s.item) && um.unit === "unit" && Number(um.quantity) > 0) qtyEl.value = countToText(um.quantity);
                else { const g = gramsFromOriginal(um, s && s.item); if (g != null) qtyEl.value = gramsToKgText(g); }
                rowMeta.get(id).autoQty = qtyEl.value;
            }
            recalc();
        });
        row.querySelectorAll(`#ing-part-${id} [data-part]`).forEach((b) => { b.onclick = () => { rowMeta.get(id).eggPart = b.dataset.part; recalc(); }; });
        row.querySelector(`#ing-size-${id}`).addEventListener("change", (e) => {
            const pid = overlay.querySelector(`#ing-source-${id}`).value;
            box.querySelectorAll(".item-row-inputs").forEach((r2) => {
                const id2 = r2.id.replace("ing-row-", "");
                if (overlay.querySelector(`#ing-source-${id2}`).value === pid) rowMeta.get(Number(id2)).eggSize = e.target.value;
            });
            recalc();
        });
        row.querySelector(`#ing-eunit-${id}`).addEventListener("change", (e) => { rowMeta.get(id).eggUnit = e.target.value; recalc(); });
        row.querySelector(`#ing-qty-${id}`).addEventListener("input", recalc);
        const modeSel = row.querySelector(`#ing-mode-${id}`);
        if (modeSel) modeSel.addEventListener("change", () => { rowMeta.get(id).pct = modeSel.value || null; recalc(); });
        const nameInp = row.querySelector(`#ing-name-${id}`);
        if (nameInp) {
            nameInp.addEventListener("input", () => { um.name = nameInp.value; const qb = row.querySelector(`#ing-qa-btn-${id}`); if (qb && !um.manual) qb.textContent = `➕ הוסף "${um.name}" לחומרי הגלם`; });
            // שם מתוקן: מחפשים שוב בחומרי הגלם, ואם נמצא מוצר ושום מוצר עוד לא נבחר - בוחרים אותו
            nameInp.addEventListener("change", () => {
                const sel = row.querySelector(`#ing-source-${id}`);
                if (um.manual) return;
                const m = smartMatch(um.name, sources.map((x) => x.item));
                if (m && !(m.candidates > 1 && !m.exact)) { sel.value = String(m.item.id); refreshPickerButton(row.querySelector(`#ing-pick-${id}`), sel); sel.dispatchEvent(new Event("change")); }
            });
        }
        // שם שנקרא מהמסמך ותוקן בשורה שכבר מקושרת: מחפשים שוב בחומרי הגלם ומחליפים את המוצר אם נמצא (בלי לצאת מהמסך)
        const readInp = row.querySelector(`#ing-read-${id}`);
        if (readInp) readInp.addEventListener("change", () => {
            const sel = row.querySelector(`#ing-source-${id}`);
            const m = smartMatch(readInp.value, sources.map((x) => x.item));
            if (m && !(m.candidates > 1 && !m.exact) && String(m.item.id) !== sel.value) { sel.value = String(m.item.id); refreshPickerButton(row.querySelector(`#ing-pick-${id}`), sel); sel.dispatchEvent(new Event("change")); }
        });
        // כמות/יחידה שנקראו מהמסמך ותוקנו: מעדכנים את הכמות בגרמים לפי המוצר שנבחר
        const oq = row.querySelector(`#ing-oq-${id}`), ou = row.querySelector(`#ing-ou-${id}`);
        if (oq && ou) {
            const onOrig = () => {
                const q = parseFloat(String(oq.value).replace(",", "."));
                um.quantity = q > 0 ? q : null;
                um.unit = ou.value || null;
                const s = sources.find((x) => String(x.id) === row.querySelector(`#ing-source-${id}`).value);
                const qtyEl = row.querySelector(`#ing-qty-${id}`);
                if (s && isCountItem(s.item) && um.unit === "unit" && um.quantity) qtyEl.value = countToText(um.quantity);
                else { const g = gramsFromOriginal(um, s ? s.item : null); if (g != null) qtyEl.value = gramsToKgText(g); }
                rowMeta.get(id).autoQty = qtyEl.value;
                recalc();
            };
            oq.addEventListener("change", onOrig);
            ou.addEventListener("change", onOrig);
        }
        row.querySelector("[data-remove]").onclick = () => { row.remove(); rowMeta.delete(id); recalc(); };

        if (um) {
            const qa = row.querySelector(`#ing-qa-${id}`);
            row.querySelector(`#ing-qa-btn-${id}`).onclick = () => { qa.style.display = qa.style.display === "none" ? "block" : "none"; };
            const ut = row.querySelector(`#qa-ut-${id}`);
            bindUnitChoice(ut);
            const syncQa = () => {
                row.querySelector(`#qa-price-label-${id}`).textContent = ut.value === "liter" ? `מחיר לליטר ${curLabel()}` : ut.value === "unit" ? `מחיר ליחידה ${curLabel()}` : `מחיר לק"ג ${curLabel()}`;
                row.querySelector(`#qa-ua-wrap-${id}`).style.display = ut.value === "unit" ? "block" : "none";
            };
            ut.addEventListener("change", syncQa);
            syncQa();
            row.querySelector(`#qa-add-${id}`).onclick = busy(async () => {
                const err = row.querySelector(`#qa-err-${id}`);
                try {
                    const newId = await addPantryItem({
                        name: ((row.querySelector(`#ing-name-${id}`) || {}).value || "").trim() || um.name, category: row.querySelector(`#qa-cat-${id}`).value, unit_type: ut.value,
                        unit_amount: row.querySelector(`#qa-ua-${id}`).value, price: row.querySelector(`#qa-price-${id}`).value, allow_no_price: true,
                    });
                    const item = await dbGet("pantryItems", newId);
                    sources.push({ id: newId, name: item.name, indent: false, item });
                    // מוסיפים את המוצר החדש לכל רשימות הבחירה, ובוחרים אותו בשורה הזו
                    overlay.querySelectorAll('[id^="ing-source-"]').forEach((sel) => {
                        const opt = document.createElement("option");
                        opt.value = String(newId);
                        opt.textContent = item.name;
                        sel.appendChild(opt);
                    });
                    row.querySelector(`#ing-source-${id}`).value = String(newId);
                    eggCount(id, um, sources.find((x) => x.id === newId));
                    if (row._syncUm) row._syncUm();
                    const qtyEl = row.querySelector(`#ing-qty-${id}`);
                    if (!qtyEl.value) { if (isCountItem(item) && um.unit === "unit" && Number(um.quantity) > 0) qtyEl.value = countToText(um.quantity); else { const g = gramsFromOriginal(um, item); if (g != null) qtyEl.value = gramsToKgText(g); } }
                    qa.style.display = "none";
                    row.querySelector(`#ing-qa-btn-${id}`).style.display = "none";
                    recalc();
                    toast(`"${item.name}" נוסף לחומרי הגלם`);
                } catch (e) {
                    err.textContent = e.message;
                    err.style.display = "block";
                }
            });
        }
    }

    // רכיב מהמסמך שנכתב ביחידות ("6 ביצים") וחובר לביצה: הכמות היא מספר ביצים ולא גרמים
    function eggCount(id, um, s) {
        const meta = rowMeta.get(Number(id));
        if (!meta || !um || !s || !isEggProduct(s.item) || um.unit !== "unit" || !(Number(um.quantity) > 0)) return;
        meta.eggUnit = "unit";
        const qtyEl = overlay.querySelector(`#ing-qty-${id}`);
        qtyEl.value = countToText(um.quantity);
        meta.autoQty = qtyEl.value;
    }

    // שורת ביצים: מציגה בחירת חלק/גודל/יחידות, ומחזירה כמה גרם השורה (בהמרה מיחידות) ופרטי הביצה. אחרת null.
    function eggRow(id) {
        const sourceId = parseInt(overlay.querySelector(`#ing-source-${id}`).value, 10);
        const s = sources.find((x) => x.id === sourceId);
        const wrap = overlay.querySelector(`#ing-egg-${id}`);
        const meta = rowMeta.get(Number(id));
        if (!s || !isEggProduct(s.item) || !meta) { if (wrap) wrap.style.display = "none"; return null; }
        const size = meta.eggSize || eggSizeOf(s.item);
        wrap.style.display = "";
        overlay.querySelector(`#ing-size-${id}`).value = size;
        overlay.querySelector(`#ing-eunit-${id}`).value = meta.eggUnit;
        overlay.querySelectorAll(`#ing-part-${id} [data-part]`).forEach((b) => b.classList.toggle("active", b.dataset.part === meta.eggPart));
        const rawText = overlay.querySelector(`#ing-qty-${id}`).value;
        const pg = partGrams(size, meta.eggPart);
        const qty = meta.eggUnit === "unit" ? parseFloat(String(rawText).replace(",", ".")) || 0 : 0;
        const grams = meta.eggUnit === "unit" ? Math.round(qty * pg * 100) / 100 : textToGrams(rawText) || 0;
        const hint = overlay.querySelector(`#ing-egg-hint-${id}`);
        const liquid = EGG_SIZES[size].liquid;
        let text = meta.eggUnit === "unit" && qty > 0 ? `${qty} ${EGG_PART_UI[meta.eggPart]} = ${grams} גרם. ` : "";
        const mismatch = s.item.unit_amount > 0 && s.item.unit_amount !== liquid;
        hint.innerHTML = escapeHtml(text) + (mismatch ? `משקל הביצה בחומרי הגלם: ${s.item.unit_amount} גרם, ללא קליפה: ${liquid} גרם. <button type="button" class="btn btn-secondary btn-small" data-fix="${id}">עדכן בחומרי הגלם ל-${liquid}</button>` : "");
        const fix = hint.querySelector("[data-fix]");
        if (fix) fix.onclick = async () => { await setEggSize(s.id, size, { force: true }); s.item.unit_amount = liquid; s.item.egg_size = size; recalc(); };
        return { s, size, part: meta.eggPart, grams };
    }

    overlay.querySelector("#f-manual-weight").addEventListener("input", () => recalc());
    overlay.querySelector("#f-units").addEventListener("input", () => recalc());
    overlay.querySelectorAll("#yield-mode [data-ym]").forEach((b) => { b.onclick = () => {
        overlay.querySelectorAll("#yield-mode [data-ym]").forEach((x) => x.classList.toggle("active", x === b));
        overlay.querySelector("#units-box").style.display = b.dataset.ym === "units" ? "" : "none";
        overlay.querySelector("#weight-box").style.display = b.dataset.ym === "units" ? "none" : "";
        overlay.querySelector("#liter-label").style.display = b.dataset.ym === "liter" ? "" : "none";
        overlay.querySelector("#weight-label").style.display = b.dataset.ym === "liter" ? "none" : "";
        markDirty(overlay);
        recalc();
    }; });

    // אחוזים: שורה במצב אחוז מחושבת מהשורות שהוקלדו בגרמים (הבסיס). base = אחוז מהבסיס. total = אחוז מהמסה הסופית כולל השורה עצמה.
    function rowEst(id) {
        const meta = rowMeta.get(Number(id));
        if (!meta || !/^(est_[smlp]|juice|pinch)$/.test(meta.pct || "")) return null;
        const rawSel = overlay.querySelector(`#ing-source-${id}`).value;
        if (!rawSel || rawSel.startsWith("r")) return null;
        const s = sources.find((x) => String(x.id) === rawSel);
        if (!s || isCountItem(s.item) || isEggProduct(s.item)) return null;
        if (meta.pct === "juice" ? !juiceInfo(s.item.name) : meta.pct === "est_p" || meta.pct === "pinch" ? false : !unitWeightG(s.item.name)) return null;
        return meta.pct;
    }
    // גרמים מהערכה: יחידות x משקל ממוצע, או מ"ל מיץ -> גרם פרי
    function estGrams(id) {
        const mode = rowEst(id);
        if (!mode) return null;
        const s = sources.find((x) => String(x.id) === overlay.querySelector(`#ing-source-${id}`).value);
        const n = textToCount(overlay.querySelector(`#ing-qty-${id}`).value) || 0;
        if (mode === "juice") return { mode, n, g: Math.round((gramsFromJuiceMl(s.item.name, n) || 0) * 100) / 100, fruits: fruitsFromJuiceMl(s.item.name, n) || 0 };
        if (mode === "pinch") return { mode, n, w: RECIPE_UNIT_GRAMS.pinch, g: Math.round(n * RECIPE_UNIT_GRAMS.pinch * 100) / 100 };
        if (mode === "est_p") {
            const typed = Number(String(overlay.querySelector(`#ing-pw-${id}`).value).replace(",", "."));
            const w = typed > 0 ? typed : Number(s.item.piece_g) > 0 ? Number(s.item.piece_g) : unitWeightG(s.item.name) || 0;
            return { mode, n, w, g: Math.round(n * w * 100) / 100 };
        }
        const w = unitWeightG(s.item.name, mode.slice(4));
        return { mode, n, w, g: Math.round(n * w * 100) / 100 };
    }
    function rowPct(id) {
        const meta = rowMeta.get(Number(id));
        if (!meta || (meta.pct !== "base" && meta.pct !== "total")) return null;
        const rawSel = overlay.querySelector(`#ing-source-${id}`).value;
        if (!rawSel) return null;
        if (!rawSel.startsWith("r")) { const s = sources.find((x) => String(x.id) === rawSel); if (!s || isCountItem(s.item) || isEggProduct(s.item)) return null; }
        return meta.pct;
    }
    function pctGramsMap() {
        const map = new Map();
        const pr = [];
        let base = 0;
        box.querySelectorAll(".item-row-inputs").forEach((row) => {
            const id = row.id.replace("ing-row-", "");
            const mode = rowPct(id);
            const raw = overlay.querySelector(`#ing-qty-${id}`).value;
            if (mode) { pr.push({ id, mode, p: textToCount(raw) || 0 }); return; }
            if (rowEst(id)) { base += estGrams(id).g; return; }
            const eg = eggRow(id);
            const rawSel = overlay.querySelector(`#ing-source-${id}`).value;
            const s = rawSel.startsWith("r") ? null : sources.find((x) => String(x.id) === rawSel);
            if (!eg && s && isCountItem(s.item)) return;
            base += eg ? eg.grams : textToGrams(raw) || 0;
        });
        const sumTotal = pr.filter((x) => x.mode === "total").reduce((n, x) => n + x.p, 0);
        // "אחוז מהמסה" מחושב מכל מה שאינו שורת אחוז-מהמסה: הרכיבים בגרמים וגם שורות אחוז-מהבסיס
        const baseModeSum = pr.filter((x) => x.mode === "base").reduce((n, x) => n + (base * x.p) / 100, 0);
        for (const x of pr) {
            let g = 0;
            if (x.mode === "base") g = (base * x.p) / 100;
            else if (sumTotal < 100) g = ((base + baseModeSum) * x.p) / (100 - sumTotal);
            map.set(x.id, Math.round(g * 100) / 100);
        }
        return { map, base, sumTotal };
    }

    function recalc() {
        const pctRes = pctGramsMap();
        let total = 0;
        let hasUnmatched = false;
        const eggGroups = new Map(); // מזהה ביצה -> שורות. עלות ביצים = כל הביצים ששוברים, מחולקת בין השורות לפי גרמים
        box.querySelectorAll(".item-row-inputs").forEach((row) => {
            const id = row.id.replace("ing-row-", "");
            const rawSel = overlay.querySelector(`#ing-source-${id}`).value;
            const subRec = rawSel.startsWith("r") ? subOpts.find((x) => "r" + x.id === rawSel) : null;
            const sourceId = parseInt(rawSel, 10);
            const meta = rowMeta.get(Number(id));
            const s = sources.find((x) => x.id === sourceId);
            const lineEl = overlay.querySelector(`#ing-line-${id}`);
            refreshPickerButton(overlay.querySelector(`#ing-pick-${id}`), overlay.querySelector(`#ing-source-${id}`));
            const egg = eggRow(id);
            const rawText = overlay.querySelector(`#ing-qty-${id}`).value;
            const count = !!(s && !subRec && !egg && isCountItem(s.item));
            const qtyInput = overlay.querySelector(`#ing-qty-${id}`);
            const modeSelEl = overlay.querySelector(`#ing-mode-${id}`);
            if (modeSelEl && meta.modeFor !== rawSel) { meta.modeFor = rawSel; modeSelEl.innerHTML = modeOptionsHtml(meta.pct || "", s && s.item); meta.pct = modeSelEl.value || null; }
            // בסיסי (תוספת "מתכונים מתקדמים" כבויה): מוצר וכמות בלבד. שורה שכבר משתמשת באחוזים, ביחידות או בעיבוד ממשיכה להיראות
            const advRow = addonOn("pct") || addonOn("est") || !!meta.pct;
            if (modeSelEl) modeSelEl.style.display = advRow && modeSelEl.options.length > 1 ? "" : "none";
            const pm = !egg && !count ? rowPct(id) : null;
            const em = !egg && !count && !pm ? rowEst(id) : null;
            { // מצב עיבוד: מעובד (ניצולת המוצר) או גולמי (מחיר קנייה). מוצג רק למוצר שיש לו ניצולת
                const prepEl = overlay.querySelector(`#ing-prep-${id}`);
                const show = !!(s && !subRec && !egg && !count && !s.item.parent_id && !s.item.is_frozen);
                prepEl.style.display = show ? "" : "none";
                if (!show) { const wb = overlay.querySelector(`#ing-wbox-${id}`); if (wb) wb.style.display = "none"; }
                if (show) { const y = lineYieldOf(s, meta); prepEl.textContent = y > 0 && y < 100 ? `ניצולת ${+y.toFixed(1)}%` : "ניצולת"; }
                const lastEl = overlay.querySelector(`#ing-last-${id}`);
                const last = show && lineYieldReady && lineYieldOf(s, meta) === 100 ? Number(lastYields[s.item.id]) : 0;
                lastEl.style.display = last > 0 ? "" : "none";
                if (last > 0) lastEl.textContent = `פעם אחרונה: ${+last.toFixed(1)}%`;
            }
            { // מחיר לאחר הנחה: מוצג רק למוצר שבחשבונית האחרונה שלו היה מבצע. החלפת מוצר מבטלת את הבחירה
                if (meta.useDeal && meta.dealFor !== rawSel) meta.useDeal = false;
                const dealEl = overlay.querySelector(`#ing-deal-${id}`);
                const price = s && !subRec && !egg ? deals.get(s.item.id) : 0;
                const show = price > 0 && price < Number(s.item.price);
                dealEl.style.display = show ? "" : "none";
                dealEl.classList.toggle("active", !!(show && meta.useDeal));
                dealEl.setAttribute("aria-pressed", String(!!(show && meta.useDeal)));
                if (show) dealEl.textContent = `מחיר לאחר הנחה ${cur()}${price.toFixed(2)}`;
            }
            { // משקל יחידה: מוצג כשבוחרים "יחידות לפי משקל יחידה", ממולא ממה ששמור במוצר או מהטבלה, ונשמר במוצר כשמשנים
                const pwEl = overlay.querySelector(`#ing-pw-${id}`);
                if (pwEl) {
                    const showPw = em === "est_p";
                    pwEl.style.display = showPw ? "inline-block" : "none";
                    if (showPw && pwEl.dataset.forItem !== rawSel) {
                        pwEl.dataset.forItem = rawSel;
                        delete pwEl.dataset.touched;
                        const known = Number(s.item.piece_g) > 0 ? Number(s.item.piece_g) : unitWeightG(s.item.name) || "";
                        pwEl.value = known === "" ? "" : String(known);
                    }
                }
            }
            qtyInput.placeholder = count ? "יחידות" : pm ? "%" : em ? (em === "juice" ? 'מ"ל' : "יחידות") : isGramMode() ? "גרם" : 'ק"ג';
            const qty = egg ? egg.grams : count ? textToCount(rawText) || 0 : pm ? pctRes.map.get(id) || 0 : em ? estGrams(id).g : textToGrams(rawText) || 0;
            { // נטו (אחרי ניקוי) וברוטו (מה שמזמינים), כשניצולת חלה בשורה
                const ngEl = overlay.querySelector(`#ing-ng-${id}`);
                const elig = !!(s && !subRec && !egg && !count && !s.item.parent_id && !s.item.is_frozen);
                const yy = elig ? lineYieldOf(s, meta) : s ? Number(s.item.yield_pct) : 0;
                const on = !!(ngEl && s && !subRec && !egg && !count && !s.item.parent_id && !s.item.is_frozen && yy > 0 && yy < 100 && yieldApplies(s.item, meta.prep) && qty > 0);
                if (ngEl) { ngEl.style.display = on ? "" : "none"; if (on) ngEl.textContent = `נטו ${weightText(qty)}, ברוטו ${weightText(qty / (yy / 100))}`; }
            }
            const echoEl = overlay.querySelector(`#ing-echo-${id}`);
            if (echoEl) {
                const liquid = !!(s && s.item.unit_type === "liter");
                const warn = pm ? (pctRes.sumTotal >= 100 ? "סך האחוזים מהמסה חייב להיות קטן ממאה" : rawText.trim() !== "" && textToCount(rawText) == null ? "לא הבנתי את המספר. כותבים מספר יחידות." : null) : egg && meta.eggUnit === "unit" ? null : count ? countWarning(rawText) : qtyWarning(rawText, { liquid });
                if (em) {
                    const e = estGrams(id);
                    const w2 = rawText.trim() !== "" && textToCount(rawText) == null ? "לא הבנתי את המספר. כותבים מספר יחידות." : null;
                    echoEl.innerHTML = w2 ? `<span style="color:var(--danger);">${escapeHtml(w2)}</span>` : e.g > 0 ? escapeHtml(em === "juice" ? `≈ ${+e.fruits.toFixed(1)} יחידות · ${Math.round(e.g)} גרם, הערכה` : `${e.n} × ${e.w} גרם = ${+e.g.toFixed(2)} גרם, הערכה`) : "";
                } else if (pm) echoEl.innerHTML = warn ? `<span style="color:var(--danger);">${escapeHtml(warn)}</span>` : qty > 0 ? escapeHtml(`= ${qty} גרם`) : pctRes.base > 0 ? "" : '<span style="color:var(--danger);">קודם מזינים רכיבים בגרמים, והאחוז מחושב מהם</span>';
                else echoEl.innerHTML = warn ? `<span style="color:var(--danger);">${escapeHtml(warn)}</span>` : egg && meta.eggUnit === "unit" ? "" : escapeHtml(count ? describeCount(rawText) : describeQty(rawText, { liquid }));
            }
            if (subRec && qty > 0) {
                const cost = calcItemCost(subRec.cost_per_gram, qty);
                lineEl.textContent = money(cost);
                total += cost;
            } else if (s && qty > 0) {
                if (egg) {
                    const g = eggGroups.get(s.id) || { s, size: egg.size, rows: [] };
                    g.rows.push({ lineEl, egg_part: egg.part, grams: egg.grams });
                    eggGroups.set(s.id, g);
                    lineEl.textContent = "";
                } else {
                    const eligLine = !count && !s.item.parent_id && !s.item.is_frozen;
                    const cost = calcItemCost(pricePerGram(rowForLine(withDeal(s.item, meta.useDeal, deals), meta.prep, eligLine ? lineYieldOf(s, meta) : undefined)), qty);
                    lineEl.innerHTML = money(cost) + (s.item.price_missing ? ' <span class="muted">אין מחיר</span>' : "");
                    total += cost;
                }
            } else {
                lineEl.textContent = "";
                if (meta && meta.um && !s && !subRec) hasUnmatched = true;
            }
        });
        for (const g of eggGroups.values()) {
            const price = effectivePrice(g.s.item.price, g.s.item.yield_pct, g.s.item.is_frozen);
            const { costs } = allocateEggCosts(g.rows, g.size, price);
            g.rows.forEach((r, i) => { r.lineEl.textContent = money(costs[i]); total += costs[i]; });
        }
        overlay.querySelector("#total-cost-display").textContent = money(total);
        {
            let rawG = 0;
            box.querySelectorAll(".item-row-inputs").forEach((row) => {
                const id = row.id.replace("ing-row-", "");
                const eg = eggRow(id);
                const rs = sources.find((x) => String(x.id) === overlay.querySelector(`#ing-source-${id}`).value);
                if (!eg && rs && isCountItem(rs.item)) return; // יחידות בלי משקל: לא נספרות במשקל
                if (!eg && rowPct(id)) { rawG += pctRes.map.get(id) || 0; return; }
                if (!eg && rowEst(id)) { rawG += estGrams(id).g || 0; return; }
                rawG += eg ? eg.grams : textToGrams(overlay.querySelector(`#ing-qty-${id}`).value) || 0;
            });
            const fin = textToGrams(overlay.querySelector("#f-manual-weight").value) || 0;
            const echo = overlay.querySelector("#f-weight-echo");
            if (echo) echo.textContent = rawG > 0 ? `משקל גולמי, סכום הרכיבים: ${Math.round(rawG)} גרם${fin > 0 ? ` · משקל סופי: ${Math.round(fin)} גרם · ניצולת ${Math.round((fin / rawG) * 100)}%` : ""}` : "";
        }
        const eggLines = [];
        box.querySelectorAll(".item-row-inputs").forEach((row) => {
            const id = row.id.replace("ing-row-", "");
            const egg = eggRow(id);
            if (egg) eggLines.push({ pantry_item_id: egg.s.id, quantity_g: egg.grams, egg_part: egg.part, egg_size: egg.size });
        });
        overlay.querySelector("#egg-note").innerHTML = recipeEggSummary(eggLines, sources.map((x) => x.item)).map((e) => escapeHtml(eggSummaryText(e))).join("<br>");
        const nUnits = textToCount(overlay.querySelector("#f-units").value) || 0;
        overlay.querySelector("#f-unit-cost").textContent = nUnits > 0 && total > 0 ? `עלות ליחידה: ${money(total / nUnits)}` : "";
        overlay.querySelector("#partial-note").style.display = hasUnmatched ? "block" : "none";
        overlay.querySelector("#btn-add-missing").style.display = hasUnmatched ? "block" : "none";
        return total;
    }

    if (restore) {
        for (const r of restore.rows) {
            const sub = String(r.sel || "").startsWith("r");
            const id = rowCounter;
            addRow({ pantry_item_id: r.sel && !sub ? r.sel : null, sub_recipe_id: sub ? Number(r.sel.slice(1)) : null, um: r.um, read: r.read, line_yield: r.lineYield, prep: r.prep, egg_part: r.eggPart, egg_unit: r.eggUnit, use_deal: r.useDeal, pct_mode: r.pct === "base" || r.pct === "total" ? r.pct : null, est_mode: r.pct && r.pct !== "base" && r.pct !== "total" ? r.pct : null });
            const meta = rowMeta.get(id);
            Object.assign(meta, { eggSize: r.eggSize, eggUnit: r.eggUnit || meta.eggUnit, autoQty: r.autoQty, dealFor: r.dealFor });
            overlay.querySelector(`#ing-qty-${id}`).value = r.qty || "";
        }
        overlay.querySelector("#f-units").value = restore.units || "";
    } else if (existing) {
        for (const it of existing.direct_items) addRow(it);
        for (const d of existing.draft_ingredients || []) addRow({ pantry_item_id: null, quantity_g: null, um: d });
    } else if (draft && draft.ingredients.length) {
        for (const ing of draft.ingredients) {
            if (ing.blank) { addRow(); continue; }
            addRow({
                pantry_item_id: ing.pantry_item_id, quantity_g: ing.quantity_g, est_mode: ing.est_mode, est_n: ing.est_n, egg_unit: ing.egg_unit, egg_part: ing.egg_part, egg_n: ing.egg_n,
                um: ing.pantry_item_id ? null : { name: ing.original_name, quantity: ing.original_quantity, unit: ing.original_unit },
                read: ing.pantry_item_id ? ing.original_name : null,
            });
        }
    } else {
        addRow();
    }
    // רכיב שלא נמצא בחומרי הגלם אבל קיים כמתכון מוכן באותו שם (ציר ירקות): מתחבר אוטומטית כתת-מתכון, והכמות מומרת לגרמים
    const linked = [];
    box.querySelectorAll(".item-row-inputs").forEach((row) => {
        const id = row.id.replace("ing-row-", "");
        const meta = rowMeta.get(Number(id));
        const sel = overlay.querySelector(`#ing-source-${id}`);
        const nm = meta && meta.um ? String(((row.querySelector(`#ing-name-${id}`) || {}).value) || meta.um.name || "").trim() : "";
        if (!nm || sel.value) return;
        // גם שם עם חלופות ("ציר ירקות \ מים"): כל חלופה נבדקת בנפרד מול שמות המתכונים
        const cands = [nm, ...nm.split(/[\\\/|]| או /).map((x) => x.trim()).filter(Boolean)];
        const hit = subOpts.find((o) => cands.some((c) => sameWords(c, o.name) && !conflicts(c, o.name)));
        if (!hit) return;
        sel.value = "r" + hit.id;
        const qtyEl = overlay.querySelector(`#ing-qty-${id}`);
        if (!qtyEl.value && meta.um.unit in RECIPE_UNIT_GRAMS && Number(meta.um.quantity) > 0) qtyEl.value = gramsToKgText(Math.round(meta.um.quantity * RECIPE_UNIT_GRAMS[meta.um.unit] * 100) / 100);
        refreshPickerButton(overlay.querySelector(`#ing-pick-${id}`), sel);
        if (row._syncUm) row._syncUm();
        linked.push(hit.name);
    });
    if (linked.length) toast(`חובר מתכון קיים: ${linked.join(", ")}`);
    recalc();
    { // שמירה תוך כדי עבודה. מתחילה אחרי שינוי ראשון, או מיד כשזו סריקה
        let file = restore ? restore.file || "" : "", timer = 0, closed = false;
        const fromScan = restore ? !!restore.fromScan : !!(draft && !draft.manual);
        const val = (s) => { const el = overlay.querySelector(s); return el ? el.value : ""; };
        const snapshot = () => ({
            id: existing ? existing.id : null, fromScan, manual: !!(draft && draft.manual), file,
            name: val("#f-name"), category: val("#f-category") === "__new__" ? val("#f-newcat").trim() : val("#f-category"),
            method: val("#f-method"), notes: val("#f-notes"), weightText: val("#f-manual-weight"), units: val("#f-units"),
            yield_units: unitsMode() ? textToCount(val("#f-units")) || 1 : 0, measure: overlay.querySelector("#yield-mode .active").dataset.ym === "liter" ? "l" : "",
            rows: [...box.querySelectorAll(".item-row-inputs")].map((row) => {
                const id = row.id.replace("ing-row-", ""), m = rowMeta.get(Number(id));
                const read = row.querySelector(`#ing-read-${id}`);
                return { sel: val(`#ing-source-${id}`), qty: val(`#ing-qty-${id}`), um: m.um, read: read ? read.value : null, lineYield: m.lineYield, prep: m.prep, pct: m.pct, eggPart: m.eggPart, eggSize: m.eggSize, eggUnit: m.eggUnit, useDeal: m.useDeal, dealFor: m.dealFor, autoQty: m.autoQty };
            }),
        });
        const save = () => { clearTimeout(timer); timer = 0; if (!closed && overlay.isConnected && overlay.__dirty) storeUnsaved(snapshot()); };
        const later = () => { if (!timer) timer = setTimeout(save, 200); };
        ["input", "change", "click"].forEach((t) => overlay.addEventListener(t, later));
        box.addEventListener("change", later, true); // בחירת מוצר בבורר שולחת change שלא עולה למעלה
        const onHide = () => { if (!overlay.isConnected) { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", onHide); return; } save(); };
        document.addEventListener("visibilitychange", onHide);
        window.addEventListener("pagehide", onHide);
        overlay.__onDiscard = () => { closed = true; clearUnsaved(); };
        overlay.__saved = overlay.__onDiscard;
        if (restore || fromScan) { markDirty(overlay); save(); }
        const blob = !restore && draft && draft.source_file instanceof Blob ? draft.source_file : null;
        if (blob) { const rd = new FileReader(); rd.onload = () => { file = String(rd.result); save(); }; rd.readAsDataURL(blob); }
    }
    if (!restore && !existing && draft && draft.ingredients && draft.ingredients.some((g) => !g.blank && !g.pantry_item_id)) setTimeout(() => { const b = overlay.querySelector("#btn-add-missing"); if (b && b.style.display !== "none") b.click(); }, 350);
    overlay.querySelector("#f-category").addEventListener("change", (e) => {
        const nc = overlay.querySelector("#f-newcat");
        nc.style.display = e.target.value === "__new__" ? "block" : "none";
        if (e.target.value === "__new__") nc.focus();
    });
    overlay.querySelector("#btn-add-row").onclick = () => addRow();
    // הוספה מרוכזת: כל הרכיבים שעדיין לא בחומרי הגלם נוצרים בבת אחת (בלי מחיר, עם סימון "חסר מחיר"), ומתחברים לשורות שלהם
    overlay.querySelector("#btn-add-missing").onclick = busy(async () => {
        const todo = [];
        box.querySelectorAll(".item-row-inputs").forEach((row) => {
            const id = row.id.replace("ing-row-", "");
            const meta = rowMeta.get(Number(id));
            const sel = overlay.querySelector(`#ing-source-${id}`);
            if (meta && meta.um && !sel.value && String(meta.um.name || "").trim()) todo.push({ id, um: meta.um });
        });
        if (!todo.length) return;
        const chosen = await askMissingIngredients(todo, (draft && draft.source_file) || (existing && existing.source_file) || null, { transcript: draft && draft.transcript, model: draft && draft.model });
        if (!chosen) return;
        for (const x of todo) Object.assign(x, chosen.get(x.id) || {});
        let added = 0, reused = 0;
        const failed = [];
        for (const x of todo) {
            const name = String(x.name || x.um.name).trim();
            let item = (sources.find((src) => String(src.item.name || "").trim().toLowerCase() === name.toLowerCase()) || {}).item;
            if (!item) {
                try {
                    const unitType = x.unit_type || (x.um.unit === "ml" || x.um.unit === "l" ? "liter" : x.um.unit === "unit" ? "unit" : "weight");
                    const newId = await addPantryItem({ name, category: x.category || guessCategory(name), unit_type: unitType, unit_amount: x.unit_amount || "", price: x.price ?? "", allow_no_price: true, free: x.free });
                    item = await dbGet("pantryItems", newId);
                    sources.push({ id: newId, name: item.name, indent: false, item });
                    overlay.querySelectorAll('[id^="ing-source-"]').forEach((sel2) => {
                        const opt = document.createElement("option");
                        opt.value = String(newId);
                        opt.textContent = item.name;
                        sel2.appendChild(opt);
                    });
                    added++;
                } catch (e) { failed.push(name); continue; }
            } else reused++;
            const sel = overlay.querySelector(`#ing-source-${x.id}`);
            sel.value = String(item.id);
            eggCount(x.id, x.um, { item });
            const qtyEl = overlay.querySelector(`#ing-qty-${x.id}`);
            if (!qtyEl.value) {
                if (isCountItem(item) && x.um.unit === "unit" && Number(x.um.quantity) > 0) qtyEl.value = countToText(x.um.quantity);
                else { const g = gramsFromOriginal(x.um, item); if (g != null) qtyEl.value = gramsToKgText(g); }
            }
            refreshPickerButton(overlay.querySelector(`#ing-pick-${x.id}`), sel);
            { const rw = overlay.querySelector(`#ing-row-${x.id}`); if (rw && rw._syncUm) rw._syncUm(); }
            const qaBtn = overlay.querySelector(`#ing-qa-btn-${x.id}`);
            if (qaBtn) qaBtn.style.display = "none";
            const qaBox = overlay.querySelector(`#ing-qa-${x.id}`);
            if (qaBox) qaBox.style.display = "none";
        }
        recalc();
        toast(`נוספו ${added} מוצרים לחומרי הגלם${reused ? `, ${reused} כבר היו קיימים` : ""}${failed.length ? `. נכשלו: ${failed.join(", ")}` : ""}`);
    });
    const addManualBtn = overlay.querySelector("#btn-add-manual");
    if (addManualBtn) addManualBtn.onclick = () => addRow({ pantry_item_id: null, quantity_g: null, um: { name: "", quantity: null, unit: null, manual: true } });

    overlay.querySelector("#btn-cancel").onclick = () => attemptClose(overlay);
    overlay.querySelector("#btn-save").onclick = busy(async () => {
        const items = [];
        const draftIngredients = [];
        const eggSizeChanges = new Map(); // מזהה ביצה -> גודל שנבחר בשורה
        const savePct = pctGramsMap();
        box.querySelectorAll(".item-row-inputs").forEach((row) => {
            const id = row.id.replace("ing-row-", "");
            const pantry_item_id = overlay.querySelector(`#ing-source-${id}`).value;
            const egg = eggRow(id);
            const ss = pantry_item_id.startsWith("r") ? null : sources.find((x) => String(x.id) === pantry_item_id);
            const countRow = !egg && ss && isCountItem(ss.item);
            const pm = !egg && !countRow ? rowPct(id) : null;
            const em = !egg && !countRow && !pm ? rowEst(id) : null;
            const quantity_g = egg ? (egg.grams > 0 ? egg.grams : "") : countRow ? (textToCount(overlay.querySelector(`#ing-qty-${id}`).value) || "") : pm ? (savePct.map.get(id) || "") : em ? (estGrams(id).g || "") : (textToGrams(overlay.querySelector(`#ing-qty-${id}`).value) || "");
            const pctPart = pm && quantity_g ? { pct: textToCount(overlay.querySelector(`#ing-qty-${id}`).value), pct_mode: pm } : em && quantity_g ? { est_mode: em, est_n: textToCount(overlay.querySelector(`#ing-qty-${id}`).value) } : {};
            const meta = rowMeta.get(Number(id));
            if (egg && meta.eggSize) eggSizeChanges.set(egg.s.id, meta.eggSize);
            const techEl = overlay.querySelector(`#ing-tech-${id}`), technique = techEl ? techEl.value.trim() : "";
            const rawPrep = meta && meta.prep && ss && !egg && !countRow && Number(ss.item.yield_pct) !== 100 ? { prep: meta.prep } : {};
            const lineY = lineYieldReady && meta && ss && !egg && !countRow && !ss.item.parent_id && !ss.item.is_frozen ? { line_yield: lineYieldOf(ss, meta) } : {};
            if (pantry_item_id.startsWith("r") && quantity_g) items.push({ sub_recipe_id: Number(pantry_item_id.slice(1)), quantity_g, ...pctPart, ...(technique ? { technique } : {}) });
            else if (pantry_item_id && quantity_g) items.push({ pantry_item_id, quantity_g, ...(egg ? { egg_part: egg.part, ...(meta && meta.eggUnit === "unit" ? { egg_unit: "unit" } : {}) } : {}), ...rawPrep, ...lineY, ...(meta && meta.useDeal && !egg ? { use_deal: true } : {}), ...pctPart, ...(technique ? { technique } : {}) });
            else if (meta && meta.um && meta.um.manual) {
                // רכיב שהוקלד ידנית ועדיין לא בחומרי הגלם: נשמר בטיוטה עם הכמות בגרמים (אם הוזנה)
                const nm = String(meta.um.name || "").trim();
                const g = textToGrams(overlay.querySelector(`#ing-qty-${id}`).value);
                if (nm) draftIngredients.push({ name: nm, quantity: g || null, unit: g ? "g" : null, manual: true });
            } else if (meta && meta.um) draftIngredients.push({ name: meta.um.name, quantity: meta.um.quantity, unit: meta.um.unit });
        });
        const el = overlay.querySelector("#save-err");
        el.style.display = "none";
        const data = {
            name: overlay.querySelector("#f-name").value,
            category: overlay.querySelector("#f-category").value === "__new__" ? overlay.querySelector("#f-newcat").value.trim() : overlay.querySelector("#f-category").value,
            items,
            draft_ingredients: draftIngredients,
            method: overlay.querySelector("#f-method").value,
            measure: overlay.querySelector("#yield-mode .active").dataset.ym === "liter" ? "l" : "",
            yield_units: unitsMode() ? textToCount(overlay.querySelector("#f-units").value) || 0 : 0,
            notes: overlay.querySelector("#f-notes").value,
            final_weight: unitsMode() ? "" : String(textToGrams(overlay.querySelector("#f-manual-weight").value) ?? ""),
        };
        if (unitsMode() && !data.yield_units) { el.textContent = "יש להזין כמה יחידות יוצאות"; el.style.display = "block"; return; }
        if (!isEdit && draft && draft.source_file) data.source_file = draft.source_file;
        if (!isEdit && draft) data.sections = sectionsOf(draft);
        if (draftIngredients.length && !window.confirm(`${draftIngredients.length} רכיבים לא במערכת:\n${draftIngredients.map((d) => d.name).join(", ")}\n\nלשמור כטיוטה ולהשלים אותם אחר כך?`)) return;
        const ingNames = items.map((i) => String((sources.find((x) => String(x.id) === String(i.pantry_item_id)) || {}).name || ""));
        if (!unitsMode() && !textToGrams(data.final_weight) && !draftIngredients.length && needsWeighing(data.method, ingNames) && !window.confirm("לא הוזן משקל סופי. אם יש ירידה בבישול או בסינון, העלות לקילו תצא נמוכה מדי.\n\nלשמור בלי משקל סופי?")) return;
        try {
            for (const [eggId, size] of eggSizeChanges) await setEggSize(eggId, size);
            const savedId = await saveRecipe(existing ? existing.id : null, data);
            overlay.__saved();
            closeModal();
            const saved = await dbGet("recipes", savedId);
            const noWeight = saved && !(saved.final_weight > 0) && saved.total_cost > 0;
            toast(noWeight ? "נשמר. חסר משקל סופי, ולכן במנה העלות תהיה 0" : draftIngredients.length ? "נשמר כטיוטה - אפשר להשלים בכל שלב" : "נשמר");
            if (draft && draft.onSaved) { try { await draft.onSaved(savedId); } catch (e2) { /* ההחלפה היא רק עזר */ } }
            renderRecipesPage(container);
        } catch (e) {
            el.textContent = e.message;
            el.style.display = "block";
        }
    });
}
