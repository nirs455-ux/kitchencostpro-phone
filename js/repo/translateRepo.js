// תרגום מתכון (שם, קטגוריה, שמות רכיבים, שלבי הכנה) לאנגלית או גרמנית לפני שליחה. דרך עוזר ה-AI, והתרגום נשמר כדי שבפעם הבאה יהיה מיידי.
// בלי מפתח אישי: apiKey הוא סימן העוזר (getAgentKey). שום נתון אחר של המסעדה לא נשלח: רק טקסט המתכון.
import { geminiFetch } from "./gemini.js";
import { getSetting, setSetting } from "./settingsRepo.js";

// שם שפה חופשי (כפי שהוקלד או משם הרשימה) -> מפתח מטמון יציב
export const langKey = (name) => String(name || "").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_");

// חתימה פשוטה של הטקסט המקורי: אם המתכון נערך, התרגום השמור כבר לא תקף
export function sourceHash(src) {
    const s = JSON.stringify([src.name, src.category, src.items, src.steps]);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return String(h);
}

export function buildTranslatePrompt(langName, src) {
    return `Translate this restaurant recipe to ${langName}. The source text is usually Hebrew but may be in any other language, or mixed.
Rules: use normal professional kitchen terms (ingredient names as a chef would write them, not literal word-by-word). Keep every number, quantity and temperature exactly as is. Do not add, remove, merge or reorder anything: the output arrays must have exactly the same length and order as the input. Keep a leading "📖" symbol if present. If a text is already in ${langName} or a brand name, keep it. Write in the normal script of ${langName}.
Also return the headings of the recipe card in ${langName}: "ingredients", "method" (preparation steps), "final" (final weight), "recipe", "pcs" (short word for pieces/units), and "rtl": true only if ${langName} is written right to left.
Return only JSON: {"name": string, "category": string, "items": [string], "steps": [string], "labels": {"ingredients": string, "method": string, "final": string, "recipe": string, "pcs": string}, "rtl": boolean}

Input:
${JSON.stringify({ name: src.name || "", category: src.category || "", items: src.items || [], steps: src.steps || [] })}`;
}

// תשובה לא תקינה או באורך שונה -> נשמר המקור באותו מקום (עדיף עברית מאשר שורה שנעלמה)
export function parseTranslation(parsed, src) {
    const p = parsed && typeof parsed === "object" ? parsed : {};
    const arr = (a, orig) => orig.map((o, i) => (Array.isArray(a) && typeof a[i] === "string" && a[i].trim() ? a[i].trim() : o));
    const lab = p.labels && typeof p.labels === "object" ? p.labels : {};
    const labels = {};
    for (const k of ["ingredients", "method", "final", "recipe", "pcs"]) if (typeof lab[k] === "string" && lab[k].trim()) labels[k] = lab[k].trim();
    return {
        labels, rtl: p.rtl === true,
        name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : src.name || "",
        category: typeof p.category === "string" && p.category.trim() ? p.category.trim() : src.category || "",
        items: arr(p.items, src.items || []),
        steps: arr(p.steps, src.steps || []),
    };
}

// מחזיר { name, category, items, steps } בשפה המבוקשת. recipeId: למטמון. נזרקת שגיאה בעברית להצגה למשתמש
// langName: שם השפה באנגלית או כפי שהוקלד ("Amharic", "אמהרית"...)
export async function translateRecipeTexts(apiKey, langName, recipeId, src) {
    if (!String(langName || "").trim()) return src;
    const key = `share_tr_${recipeId}_${langKey(langName)}`;
    const hash = sourceHash(src);
    try {
        const saved = await getSetting(key);
        if (saved && saved.h === hash && saved.data) return saved.data;
    } catch (e) { /* מטמון פגום: מתרגמים מחדש */ }
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    let response;
    try {
        response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: buildTranslatePrompt(langName, src) }] }] }, { fast: true });
    } catch (e) {
        throw new Error("אין חיבור לאינטרנט או שהשרת לא זמין. יש לנסות שוב בעוד רגע.");
    }
    if (!response.ok) {
        if (response.status === 402) throw new Error("הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר.");
        if (response.status === 503 || response.status === 429) throw new Error("שרת התרגום עמוס כרגע. יש לנסות שוב בעוד רגע.");
        throw new Error(`שגיאה מה-API (${response.status})`);
    }
    let parsed;
    try {
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
        parsed = JSON.parse(text.trim());
    } catch (e) {
        throw new Error("לא הצלחתי לקרוא את התרגום. יש לנסות שוב.");
    }
    const data = parseTranslation(parsed, src);
    try { await setSetting(key, { h: hash, data }); } catch (e) { /* לא קריטי */ }
    return data;
}
