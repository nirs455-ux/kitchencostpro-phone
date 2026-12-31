// לוגיקת מתכונים - תרגום מדויק של _resolve_recipe_items / add_recipe / update_recipe / delete_recipe.
import { dbGetAll, dbGet, dbPut, dbDelete, dbGetByIndex, dbDeleteWhere, dbAtomic, txReplaceChildren } from "../db.js";
import { ensureRecipeCategory } from "./recipeCategories.js";
import { pricePerGram, itemCost as calcItemCost, recipeCostPerGram, effectivePrice, isCountItem, lacksWeight, noWeightMessage } from "../formulas.js";
import { freezeBeforeDelete } from "./salesRepo.js";
import { ensureEggDefaults } from "./pantryRepo.js";
import { rowForLine } from "../yieldKb.js";
import { dealPrices, withDeal } from "../deals.js";
import { isEggProduct, eggSizeOf, allocateEggCosts } from "../eggs.js";
import { isSubRow, includesRecipe, expandToParents, flattenRecipeItems } from "./subRecipes.js";

// r.direct_items = השורות כפי שנשמרו (כולל תת-מתכונים). r.items = אותן שורות פרושות למוצרי חומרי גלם בלבד (לתווית, אלרגנים, תזונה, אחוזים ומחולל).
export async function listRecipesWithItems() {
    const recipes = await dbGetAll("recipes");
    const allItems = await dbGetAll("recipeItems");
    const byRecipe = new Map();
    for (const row of allItems) { if (!byRecipe.has(row.recipe_id)) byRecipe.set(row.recipe_id, []); byRecipe.get(row.recipe_id).push(row); }
    const recipeById = new Map(recipes.map((r) => [r.id, r]));
    const itemsOf = (id) => byRecipe.get(id) || [];
    const pantryById = new Map((await dbGetAll("pantryItems")).map((p) => [p.id, p]));
    return recipes.map((r) => {
        const direct = itemsOf(r.id).map((row) => (isSubRow(row) && !recipeById.has(row.sub_recipe_id) ? { ...row, sub_missing: true } : row));
        const hasSub = direct.some(isSubRow);
        const all = hasSub ? flattenRecipeItems(direct, recipeById, itemsOf) : direct;
        // רכיבים שנוספו בלי מחיר: לא נספרים בעלות עד שמזינים מחיר, והמתכון מסומן כחלקי
        const waiting = [...new Set(all.map((i) => pantryById.get(i.pantry_item_id)).filter((p) => p && p.price_missing).map((p) => p.name))];
        return { ...r, direct_items: direct, has_sub: hasSub, items: all, price_missing_names: waiting };
    });
}

// מתכונים שאפשר להוסיף כתת-מתכון: מוכנים (לא טיוטה), לא המתכון עצמו ולא מתכון שכבר כולל אותו (מעגל)
export async function listSubRecipeOptions(selfId = null) {
    const recipes = await dbGetAll("recipes");
    const allItems = selfId ? await dbGetAll("recipeItems") : [];
    return recipes
        .filter((r) => r.status !== "draft" && r.id !== selfId && !(selfId && includesRecipe(r.id, selfId, allItems)))
        .map((r) => ({ id: r.id, name: r.name, category: r.category, cost_per_gram: r.cost_per_gram, final_weight: r.final_weight }));
}

// בכמה מתכונים אחרים המתכון משמש כתת-מתכון (ישירות או בעומק)
export async function recipeParentCount(id) {
    const parents = expandToParents([id], await dbGetAll("recipeItems"));
    parents.delete(id);
    return parents.size;
}

// selfId: המתכון שנשמר כרגע (כדי לחסום מעגל: מתכון שמכיל את עצמו)
// cache (לא חובה): { pantry: Map, recipes: Map, recipeItems: [] } שנטענו פעם אחת (חישוב מחדש של הכול). בלעדיו קוראים מהמסד לכל רכיב.
// שורה שהוקלדה באחוזים: הגרמים נשמרים ב-quantity_g (כך כל החישובים נשארים כמו שהיו), והאחוז נשמר רק כדי להציג אותו שוב בעריכה
const EST_MODES = ["est_s", "est_m", "est_l", "est_p", "juice", "pinch"];
const pctFields = (it) => ({
    ...((it.pct_mode === "base" || it.pct_mode === "total") && Number(it.pct) > 0 ? { pct: Number(it.pct), pct_mode: it.pct_mode } : {}),
    // הערכה: יחידות לפי משקל ממוצע (est_s/m/l) או מ"ל מיץ שמחושבים לפירות (juice). quantity_g נשמר בגרמים
    ...(EST_MODES.includes(it.est_mode) && Number(it.est_n) > 0 ? { est_mode: it.est_mode, est_n: Number(it.est_n) } : {}),
});

// טכניקה חופשית לשורה ("שרוף", "קצוץ"): טקסט בלבד, לא משפיע על חישובים
// עיבוד בשורה: "proc" = מעובד (חל ניצולת המוצר), "raw" = בלי עיבוד (מחיר קנייה). בלי ערך: ניצולת שנשקלה חלה, ניצולת מוערכת לא
const prepField = (it) => ({ ...(it.prep === "raw" || it.prep === "proc" ? { prep: it.prep } : {}), ...(Number(it.line_yield) > 0 && Number(it.line_yield) <= 100 ? { line_yield: Number(it.line_yield) } : {}) });
const techField = (it) => (it.technique && String(it.technique).trim() ? { technique: String(it.technique).trim().slice(0, 60) } : {});

export async function resolveRecipeItems(items, { selfId = null, cache = null } = {}) {
    const getRecipe = async (id) => (cache ? cache.recipes.get(id) : await dbGet("recipes", id));
    const getPantry = async (id) => (cache ? cache.pantry.get(id) : await dbGet("pantryItems", id));
    const resolved = [];
    const eggRows = [];
    let totalCost = 0;
    let rawWeight = 0;
    let allRecipeItems = null;
    // מחיר לאחר הנחה: נטען רק כששורה בחרה בו
    const deals = cache && cache.deals ? cache.deals : items.some((x) => x.use_deal) ? dealPrices(await dbGetAll("invoices"), await dbGetAll("invoiceItems")) : null;
    for (const it of items) {
        if (it.sub_recipe_id != null && it.sub_recipe_id !== "") {
            const subId = parseInt(it.sub_recipe_id, 10);
            const q = parseFloat(it.quantity_g);
            if (Number.isNaN(subId) || Number.isNaN(q)) throw new Error("מרכיב עם נתונים לא תקינים");
            if (q <= 0) throw new Error("כמות חייבת להיות גדולה מ-0");
            const sub = await getRecipe(subId);
            if (!sub) throw new Error("תת-מתכון לא נמצא");
            if (selfId != null) {
                if (!allRecipeItems) allRecipeItems = cache ? cache.recipeItems : await dbGetAll("recipeItems");
                if (includesRecipe(subId, selfId, allRecipeItems)) throw new Error(`לא ניתן להוסיף את '${sub.name}' למתכון הזה: הוא כולל אותו בעצמו, מעגל.`);
            }
            if (sub.status === "draft") throw new Error(`'${sub.name}' עדיין טיוטה, חסרים רכיבים. השלם אותו לפני שימוש כתת-מתכון.`);
            const spg = sub.cost_per_gram || 0;
            const scost = calcItemCost(spg, q);
            totalCost += scost;
            rawWeight += q;
            resolved.push({ pantry_item_id: null, sub_recipe_id: subId, ingredient_name: sub.name, quantity_g: q, price_per_gram: spg, item_cost: scost, ...pctFields(it), ...techField(it) });
            continue;
        }
        const pantryId = parseInt(it.pantry_item_id, 10);
        const qty = parseFloat(it.quantity_g);
        if (Number.isNaN(pantryId) || Number.isNaN(qty)) throw new Error("מרכיב עם נתונים לא תקינים");
        if (qty <= 0) throw new Error("כמות חייבת להיות גדולה מ-0");
        let row = await getPantry(pantryId);
        if (!row) throw new Error("מרכיב לא נמצא בחומרי הגלם");
        const eggPart = ["whole", "white", "yolk"].includes(it.egg_part) && isEggProduct(row) ? it.egg_part : null;
        const eggUnit = !!eggPart && it.egg_unit === "unit"; // השורה נכתבה בביצים (תצוגה בלבד, העלות לפי גרמים)
        if (eggPart) row = await ensureEggDefaults(row); // גודל ומשקל ללא קליפה אוטומטיים אם חסרים
        if (isCountItem(row) && isEggProduct(row)) throw new Error(`'${row.name}' חסר משקל ליחידה - השלם אותו בחומרי הגלם לפני השימוש במתכון`);
        const count = isCountItem(row);
        const ppg = pricePerGram(rowForLine(withDeal(row, it.use_deal && !eggPart, deals), it.prep, it.line_yield));
        const cost = calcItemCost(ppg, qty);
        totalCost += cost;
        if (!count) rawWeight += qty; // מוצר ספירה (יחידות בלי משקל): הכמות היא יחידות ולא גרמים
        resolved.push({ pantry_item_id: pantryId, ingredient_name: row.name, quantity_g: qty, price_per_gram: ppg, item_cost: cost, ...(count ? { unit_count: true } : {}), ...(eggPart ? { egg_part: eggPart } : {}), ...(eggUnit ? { egg_unit: "unit" } : {}), ...(count || eggPart ? {} : prepField(it)), ...(it.use_deal && !eggPart ? { use_deal: true } : {}), ...pctFields(it), ...techField(it) });
        if (eggPart) eggRows.push({ idx: resolved.length - 1, row });
    }
    // ביצים: משלמים על כל הביצים ששוברים (לא רק על הגרמים שבשימוש). העלות מתחלקת בין שורות הביצים של אותו מוצר
    const byEgg = new Map();
    for (const e of eggRows) byEgg.set(e.row.id, [...(byEgg.get(e.row.id) || []), e]);
    for (const group of byEgg.values()) {
        const row = group[0].row;
        const price = effectivePrice(row.price, row.yield_pct, row.is_frozen);
        const { costs } = allocateEggCosts(group.map((e) => ({ egg_part: resolved[e.idx].egg_part, grams: resolved[e.idx].quantity_g })), eggSizeOf(row), price);
        group.forEach((e, i) => {
            totalCost += costs[i] - resolved[e.idx].item_cost;
            resolved[e.idx].item_cost = costs[i];
            resolved[e.idx].price_per_gram = resolved[e.idx].quantity_g > 0 ? costs[i] / resolved[e.idx].quantity_g : 0;
        });
    }
    return { resolved, totalCost, rawWeight };
}

function computeWeight(manualWeight, rawWeight) {
    const mw = manualWeight === "" || manualWeight == null ? 0 : parseFloat(manualWeight);
    if (mw < 0) throw new Error("משקל סופי לא יכול להיות שלילי");
    if (mw && mw > 0) return { finalWeight: mw, isAutoWeight: 0 };
    return { finalWeight: rawWeight, isAutoWeight: 1 };
}

export async function saveRecipe(existingId, data) {
    const name = (data.name || "").trim();
    if (!name) throw new Error("יש להזין שם מתכון");
    data = { ...data, category: String(data.category || "").replace(/\s+/g, " ").trim() };
    if (!data.category || data.category.length > 30) throw new Error("קטגוריה לא תקינה");
    await ensureRecipeCategory(data.category);
    // רכיבים שעדיין לא בחומרי הגלם נשמרים כטיוטה (draft_ingredients) ואפשר להשלים אותם אחר כך; העלות מחושבת רק מהרכיבים שבחומרי הגלם
    const draftIngredients = (data.draft_ingredients || [])
        .map((d) => ({ name: String(d.name || "").trim(), quantity: d.quantity ?? null, unit: d.unit ?? null, ...(d.manual ? { manual: true } : {}) }))
        .filter((d) => d.name);
    const items = data.items || [];
    if (items.length === 0 && draftIngredients.length === 0) throw new Error("יש להוסיף לפחות מרכיב אחד");
    {
        const key = name.toLowerCase();
        const prevName = existingId ? String(((await dbGet("recipes", existingId)) || {}).name || "").trim().toLowerCase() : null;
        const clash = prevName === key ? null : (await dbGetAll("recipes")).find((r) => r.id !== existingId && String(r.name || "").trim().toLowerCase() === key);
        if (clash) throw new Error("כבר קיים מתכון בשם הזה. יש לשנות את השם או לערוך את הקיים.");
    }

    for (const it of items) {
        if (it.sub_recipe_id == null || it.sub_recipe_id === "") continue;
        const sub = await dbGet("recipes", parseInt(it.sub_recipe_id, 10));
        if (lacksWeight(sub)) throw new Error(noWeightMessage(sub.name));
    }
    const { resolved, totalCost, rawWeight } = await resolveRecipeItems(items, { selfId: existingId });
    const { finalWeight, isAutoWeight } = computeWeight(data.final_weight, rawWeight);
    const costPerGram = recipeCostPerGram(totalCost, finalWeight);

    const units = parseFloat(data.yield_units) > 0 ? parseFloat(data.yield_units) : 0;
    if (units && !(finalWeight > 0) && totalCost > 0) throw new Error("לא ניתן לחשב עלות ליחידה: לרכיבים אין משקל");
    const recipeRow = {
        name, category: data.category, final_weight: finalWeight, is_auto_weight: isAutoWeight,
        total_cost: Math.round(totalCost * 100) / 100, cost_per_gram: costPerGram,
        status: draftIngredients.length ? "draft" : "ready",
        draft_ingredients: draftIngredients,
        ...(units ? { yield_units: units } : {}),
        ...(data.measure === "l" ? { measure: "l" } : {}),
        method: (data.method || "").trim() || null,
        ...(data.notes !== undefined ? { notes: String(data.notes || "").trim() || null } : {}),
    };
    // קובץ המקור: Blob חדש = החלפה; null = הסרה; לא הועבר = נשמר הקיים
    if (data.source_file instanceof Blob) recipeRow.source_file = data.source_file;
    if (data.source_text) recipeRow.source_text = data.source_text;
    // כותרות החלקים מהמסמך המקורי (לרוטב, לציפוי): רמז לפירוק להכנות
    if (Array.isArray(data.sections) && data.sections.length) recipeRow.sections = data.sections;
    let recipeId = existingId;
    if (existingId) {
        const prev = await dbGet("recipes", existingId);
        if (prev) {
            if (data.source_file === undefined && prev.source_file) recipeRow.source_file = prev.source_file;
            if (!data.source_text && prev.source_text) recipeRow.source_text = prev.source_text;
            if (data.notes === undefined && prev.notes) recipeRow.notes = prev.notes;
            if (prev.tray_g) recipeRow.tray_g = prev.tray_g;
            if (prev.vessel) recipeRow.vessel = prev.vessel;
            if (prev.sections) recipeRow.sections = prev.sections;
            if (prev.prep_since) recipeRow.prep_since = prev.prep_since;
            if (data.yield_units === undefined && prev.yield_units) recipeRow.yield_units = prev.yield_units;
            if (data.measure === undefined && prev.measure) recipeRow.measure = prev.measure;
        }
        recipeRow.id = existingId;
    }
    // המתכון והרכיבים נשמרים בטרנזקציה אחת: קריסה באמצע לא משאירה מתכון בלי רכיבים
    await dbAtomic(["recipes", "recipeItems"], (t) => {
        if (existingId) {
            t.objectStore("recipes").put(recipeRow);
            txReplaceChildren(t, "recipeItems", "recipe_id", existingId, resolved.map((it) => ({ ...it, recipe_id: existingId })));
        } else {
            const req = t.objectStore("recipes").put(recipeRow);
            req.onsuccess = () => { recipeId = req.result; for (const it of resolved) t.objectStore("recipeItems").put({ ...it, recipe_id: recipeId }); };
        }
    });
    return recipeId;
}

// מחליף בכל שורות המתכון את מוצר חומרי הגלם pantryItemId בתת-מתכון subId (אותה כמות בגרמים). שאר המתכון נשמר כמו שהוא.
export async function replaceIngredientWithSubRecipe(recipeId, pantryItemId, subId) {
    const recipe = await dbGet("recipes", recipeId);
    if (!recipe) throw new Error("מתכון לא נמצא");
    const rows = await dbGetByIndex("recipeItems", "recipe_id", recipeId);
    let replaced = 0;
    const items = rows.map((row) => {
        if (row.sub_recipe_id != null) return { sub_recipe_id: row.sub_recipe_id, quantity_g: row.quantity_g, ...techField(row) };
        if (row.pantry_item_id === pantryItemId) { replaced++; return { sub_recipe_id: subId, quantity_g: row.quantity_g }; }
        return { pantry_item_id: row.pantry_item_id, quantity_g: row.quantity_g, ...(row.egg_part ? { egg_part: row.egg_part } : {}), ...(row.egg_unit ? { egg_unit: row.egg_unit } : {}), ...prepField(row), ...(row.use_deal ? { use_deal: true } : {}), ...techField(row) };
    });
    if (!replaced) throw new Error("הרכיב לא נמצא במתכון");
    await saveRecipe(recipeId, {
        name: recipe.name, category: recipe.category, items, draft_ingredients: recipe.draft_ingredients || [], method: recipe.method || "",
        final_weight: recipe.is_auto_weight ? "" : String(recipe.final_weight),
    });
    return replaced;
}

// שורה שמורה בחזרה לקלט של saveRecipe
const rowInput = (row) => (row.sub_recipe_id != null
    ? { sub_recipe_id: row.sub_recipe_id, quantity_g: row.quantity_g, ...pctFields(row), ...techField(row) }
    : { pantry_item_id: row.pantry_item_id, quantity_g: row.quantity_g, ...(row.egg_part ? { egg_part: row.egg_part } : {}), ...(row.egg_unit ? { egg_unit: row.egg_unit } : {}), ...prepField(row), ...(row.use_deal ? { use_deal: true } : {}), ...pctFields(row), ...techField(row) });

// פירוק להכנות: כל חלק (שם, הוראות, מזהי שורות) הופך למתכון, והשורות שלו במתכון המקורי מוחלפות בשורה אחת של התת-מתכון
// באותו משקל, כך שהעלות לא משתנה. מתכון קיים באותו שם: משתמשים בו ולא יוצרים חדש. כל הבדיקות לפני השמירה הראשונה.
export async function splitRecipe(recipeId, parts) {
    const recipe = await dbGet("recipes", recipeId);
    if (!recipe) throw new Error("מתכון לא נמצא");
    if (recipe.status === "draft") throw new Error("יש להשלים את הטיוטה לפני הפירוק");
    const rows = await dbGetByIndex("recipeItems", "recipe_id", recipeId);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const recipes = await dbGetAll("recipes");
    const allItems = await dbGetAll("recipeItems");
    const byName = new Map(recipes.map((r) => [String(r.name || "").trim().toLowerCase(), r]));
    const taken = new Set(), names = new Set();
    const plan = parts.map((part) => {
        const name = String(part.name || "").trim();
        const key = name.toLowerCase();
        if (!name) throw new Error("יש להזין שם לכל הכנה");
        if (names.has(key)) throw new Error("יש לתת לכל הכנה שם שונה");
        names.add(key);
        const list = (part.rowIds || []).map((id) => byId.get(id)).filter((r) => r && r.sub_recipe_id == null && !taken.has(r.id));
        if (!list.length) throw new Error("אין רכיבים בהכנה");
        list.forEach((r) => taken.add(r.id));
        if (list.some((r) => r.unit_count)) throw new Error("לא ניתן לפרק הכנה עם רכיב ללא משקל");
        const found = byName.get(key) || null;
        if (found && (found.id === recipeId || found.status === "draft" || includesRecipe(found.id, recipeId, allItems))) throw new Error("יש לבחור שם אחר להכנה");
        if (found && lacksWeight(found)) throw new Error(noWeightMessage(found.name));
        return { name, method: part.method || "", list, found, grams: Math.round(list.reduce((n, r) => n + Number(r.quantity_g), 0) * 100) / 100 };
    });
    if (!plan.length) return [];

    const made = [], subRows = [];
    for (const p of plan) {
        let subId = p.found ? p.found.id : null;
        if (!subId) {
            subId = await saveRecipe(null, { name: p.name, category: recipe.category, items: p.list.map((r) => { const { pct, pct_mode, ...keep } = rowInput(r); return keep; }), method: p.method, final_weight: "" });
            made.push(subId);
        }
        subRows.push({ sub_recipe_id: subId, quantity_g: p.grams });
    }
    await saveRecipe(recipeId, {
        name: recipe.name, category: recipe.category, method: recipe.method || "", draft_ingredients: [],
        items: [...rows.filter((r) => !taken.has(r.id)).map(rowInput), ...subRows],
        final_weight: recipe.is_auto_weight ? "" : String(recipe.final_weight),
    });
    return made;
}

// כמה מנות משתמשות במתכון (להתראה לפני מחיקה)
export async function recipeDishCount(id) {
    const rows = (await dbGetAll("dishItems")).filter((d) => d.source_type === "recipe" && d.source_id === id);
    return new Set(rows.map((r) => r.dish_id)).size;
}

export async function deleteRecipe(id) {
    // מתכון שנמחק ומשמש כתת-מתכון: השורה אצל המתכון המשתמש נשארת כ"נמחק" (אדום) עם העלות האחרונה
    await freezeBeforeDelete({ recipeId: id });
    await dbDeleteWhere("recipeItems", "recipe_id", id);
    await dbDelete("recipes", id);
}

// שומר את בחירת הבסיס (למתכון באחוזים): ids = מזהי מוצרי חומרי גלם, source = manual | auto | ai
export async function setRecipeBase(id, { base_ids, base_source, base_reason }) {
    const r = await dbGet("recipes", id);
    if (!r) throw new Error("מתכון לא נמצא");
    await dbPut("recipes", { ...r, base_ids, base_source, base_reason: base_reason || "" });
}
