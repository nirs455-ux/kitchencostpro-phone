// שמירת חיבורי רכיב-מוצר שאושרו, הפעלתם על כל המתכונים עם אותו רכיב, והצעות מעוזר ה-AI (רק שמות רכיבים ושמות מוצרים נשלחים).
import { dbGetAll, dbGetByIndex } from "../db.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { saveRecipe } from "./recipesRepo.js";
import { geminiFetch } from "./gemini.js";
import { buildLinkPrompt, parseLinkAnswer, splitDrafts, linkKey } from "../linkIngredients.js";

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

export async function aiLinkSuggestions(apiKey, names, pantryRows) {
    if (!apiKey || !names.length || !pantryRows.length) return {};
    const response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: buildLinkPrompt(names, pantryRows.map((r) => r.name)) }] }] }, { fast: true });
    if (!response.ok) throw new Error(response.status === 402 ? "הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר." : "לא הצלחתי לקבל הצעות. אפשר לבחור ידנית.");
    const result = await response.json();
    let text = result.candidates[0].content.parts[0].text.trim();
    if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
    return parseLinkAnswer(JSON.parse(text.trim()), names, pantryRows);
}
