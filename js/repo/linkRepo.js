// שמירת חיבורי רכיב-מוצר שאושרו, הפעלתם על כל המתכונים עם אותו רכיב, והצעות מעוזר ה-AI (רק שמות רכיבים ושמות מוצרים נשלחים).
import { dbGet, dbPut, dbGetAll, dbGetByIndex } from "../db.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { saveRecipe } from "./recipesRepo.js";
import { mergePantryItems } from "./pantryMerge.js";
import { geminiFetch } from "./gemini.js";
import { buildLinkPrompt, parseLinkAnswer, splitDrafts, linkKey, certainLinks, similarNames, pricelessPairs } from "../linkIngredients.js";

const KEY = "ingredient_links";
export async function getLinks() { return (await getSetting(KEY, {})) || {}; }
export async function addLinks(map) { await setSetting(KEY, { ...(await getLinks()), ...map }); }

// מחבר בכל המתכונים (או רק ב-onlyId) את רכיבי הטיוטה שיש להם חיבור. מחזיר { recipes, lines, noQty: [שמות], failed: [שמות מתכון] }
export async function applyLinks(links, gramsOf, { onlyId = null } = {}) {
    const out = { recipes: 0, lines: 0, noQty: [], failed: [] };
    const keys = new Set(Object.keys(links));
    const byId = new Map((await dbGetAll("pantryItems")).map((p) => [p.id, p]));
    for (const r of await dbGetAll("recipes")) {
        if (onlyId != null && r.id !== onlyId) continue;
        if (!(r.draft_ingredients || []).some((d) => keys.has(linkKey(d.name)))) continue;
        const { items, remaining, noQty } = splitDrafts(r.draft_ingredients, links, byId, gramsOf);
        out.noQty.push(...noQty.filter((n) => !out.noQty.includes(n)));
        if (!items.length) continue;
        const rows = await dbGetByIndex("recipeItems", "recipe_id", r.id);
        const kept = rows.map(({ id, recipe_id, ...row }) => row);
        try {
            await saveRecipe(r.id, {
                name: r.name, category: r.category, items: [...kept, ...items], draft_ingredients: remaining, method: r.method || "",
                final_weight: r.is_auto_weight ? "" : String(r.final_weight),
            });
            out.recipes++;
            out.lines += items.length;
        } catch (e) { out.failed.push(r.name); } // למשל מוצר שחסר לו משקל ליחידה: המתכון נשאר כמו שהיה
    }
    return out;
}

// שמות הרכיבים שעוד לא משויכים, ולכל שם המתכונים שבהם הוא מופיע
async function openDraftNames(onlyId = null) {
    const out = new Map();
    for (const r of await dbGetAll("recipes")) {
        if (onlyId != null && r.id !== onlyId) continue;
        for (const d of r.draft_ingredients || []) {
            const k = linkKey(d.name);
            if (!out.has(k)) out.set(k, { name: d.name, recipes: [] });
            if (!out.get(k).recipes.includes(r.name)) out.get(k).recipes.push(r.name);
        }
    }
    return out;
}

// שיוך אוטומטי של מה שוודאי, בכל המתכונים או באחד
export async function autoLink(gramsOf, { onlyId = null } = {}) {
    const open = await openDraftNames(onlyId);
    if (!open.size) return { recipes: 0, lines: 0, noQty: [], failed: [] };
    const links = certainLinks([...open.values()].map((x) => x.name), await dbGetAll("pantryItems"), await getLinks());
    return applyLinks(links, gramsOf, { onlyId });
}

// רכיבים פתוחים שדומים למוצר שנוסף עכשיו: [{ name, recipes }]
export async function similarToItem(itemId) {
    const open = await openDraftNames();
    if (!open.size) return [];
    const rows = await dbGetAll("pantryItems");
    const item = rows.find((r) => r.id === itemId);
    if (!item) return [];
    const names = similarNames([...open.values()].map((x) => x.name), item, rows, await getLinks());
    return names.map((n) => open.get(linkKey(n)));
}

export async function aiLinkSuggestions(apiKey, names, pantryRows) {
    if (!apiKey || !names.length || !pantryRows.length) return {};
    const response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: buildLinkPrompt(names, pantryRows.map((r) => r.name)) }] }] }, { fast: true });
    if (!response.ok) throw new Error(response.status === 402 ? "הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר." : "קבלת ההצעות נכשלה. אפשר לבחור ידנית.");
    const result = await response.json();
    let text = result.candidates[0].content.parts[0].text.trim();
    if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
    return parseLinkAnswer(JSON.parse(text.trim()), names, pantryRows);
}

// אחרי חשבונית: רכיבים פתוחים שדומים למוצרים שהגיעו בה: [{ name, recipes, options: [{ id, name }] }]
export async function similarToItems(itemIds) {
    const all = await dbGetAll("pantryItems");
    const ids = new Set(itemIds.map(Number));
    const items = all.filter((p) => ids.has(p.id));
    const open = await openDraftNames();
    const saved = await getLinks();
    const out = [];
    for (const d of open.values()) {
        const options = items.filter((it) => similarNames([d.name], it, all, saved).length).map((it) => ({ id: it.id, name: it.name }));
        if (options.length) out.push({ name: d.name, recipes: d.recipes, options });
    }
    return out;
}

export async function findPricelessPairs() {
    const used = new Set((await dbGetAll("recipeItems")).map((r) => r.pantry_item_id));
    return pricelessPairs(await dbGetAll("pantryItems"), used, (await getSetting("merge_dismissed", [])) || []);
}

export async function dismissPairs(keys) {
    await setSetting("merge_dismissed", [...((await getSetting("merge_dismissed", [])) || []), ...keys]);
}

// השם של המטבח נשאר, והמחיר ושורות החשבונית עוברים אליו
export async function mergeIntoPriceless(keepId, dropId) {
    const keep = await dbGet("pantryItems", keepId), drop = await dbGet("pantryItems", dropId);
    if (keep && drop && keep.unit_type !== drop.unit_type) await dbPut("pantryItems", { ...keep, unit_type: drop.unit_type }); // בלי מחיר: מקבל את יחידת הקנייה
    try { await mergePantryItems(keepId, dropId); }
    catch (e) { if (keep) await dbPut("pantryItems", keep); throw e; }
}
