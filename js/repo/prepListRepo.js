// שמירת רשימות ההכנות הקבועות, וקריאת רשימה מקובץ או צילום דרך עוזר ה-AI
import { getSetting, setSetting } from "./settingsRepo.js";
import { geminiFetch } from "./gemini.js";
import { prepareParts } from "../filePrep.js";

const KEY = "prep_lists";

export async function getPrepLists() {
    const v = await getSetting(KEY, []);
    return Array.isArray(v) ? v : [];
}
export const savePrepLists = (lists) => setSetting(KEY, lists);

const PROMPT = 'זו רשימת הכנות של מטבח. החזר אך ורק JSON בפורמט {"items":[{"name":"משימה","qty":"כמות"}]}. ' +
    "שורה לכל משימה, לפי הסדר שבמסמך. name ו-qty בדיוק כפי שכתוב (qty ריק אם אין כמות). אל תמציא, אל תתרגם ואל תוסיף כותרות או תאריכים.";

export async function readPrepFile(apiKey, file) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    const prepared = await prepareParts(file, "רשימת ההכנות");
    let response;
    try { response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: PROMPT }, ...prepared.parts] }] }); }
    catch (e) { throw new Error("אין חיבור לאינטרנט או שהשרת לא זמין. יש לנסות שוב בעוד רגע."); }
    if (!response.ok) throw new Error(response.status === 402 ? "הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר." : `שגיאה מה-API (${response.status})`);
    let items;
    try {
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
        items = JSON.parse(text.trim()).items;
    } catch (e) { throw new Error("לא הצלחתי לקרוא את הקובץ. יש לנסות שוב."); }
    const clean = (Array.isArray(items) ? items : []).map((i) => ({ label: String((i && i.name) || "").trim(), qty: String((i && i.qty) || "").trim() })).filter((i) => i.label);
    if (!clean.length) throw new Error("לא נמצאו משימות בקובץ.");
    return clean;
}
