// שיוך לבד של שורת הכנה לפי מה שנכתב: למתכון, להכנה קיימת או למוצר מהמזווה. טהור (בלי DOM/DB), ללא AI.
import { smartMatch, SOFT_WORDS, parseNameParts } from "./nameMatch.js";

const soft = (t) => SOFT_WORDS.has(t) || (t.startsWith("ו") && SOFT_WORDS.has(t.slice(1)));
const same = (a, b) => String(a || "").trim() === String(b || "").trim();

// שם חומר הגלם בלי מילות ההכנה: "בצל קצוץ" -> "בצל"
export const rawName = (label) => parseNameParts(label).tokens.filter((t) => !soft(t)).join(" ");

// { kind: "recipe"|"prep"|"product"|"ask", id } או null. ask = דומה אבל לא ודאי, שואלים כן/לא
export function autoLinkOf(label, { recipes = [], preps = [], products = [] }) {
    const recipe = recipes.find((r) => same(r.name, label));
    if (recipe) return { kind: "recipe", id: recipe.id };
    const prep = preps.find((p) => same(p.name, label));
    if (prep) return { kind: "prep", id: prep.id };
    const near = smartMatch(label, recipes);
    if (near && near.exact) return { kind: "recipe", id: near.item.id };
    const core = rawName(label);
    if (!core) return null;
    const m = smartMatch(core, products.filter((p) => smartMatch(label, [p]))); // "עגבניות קצוצות" אינן שימורים
    if (!m) return null;
    return { kind: m.exact ? "product" : "ask", id: m.item.id };
}
