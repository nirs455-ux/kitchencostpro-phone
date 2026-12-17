// שפת שליחה משותפת לכל מסכי השיתוף (וואטסאפ, העתקה, הדפסה): בורר שפה אחד, תרגום ב-AI עם מטמון, ותרגום חזרה לעברית.
// עברית (ברירת מחדל): נשלח כמות שהוא, אלא אם הטקסט נכתב בשפה אחרת (טבח זר) - אז הוא מתורגם לעברית.
import { SHARE_LANG_LIST } from "./recipeImage.js";
import { translateRecipeTexts } from "./repo/translateRepo.js";
import { getSetting, setSetting } from "./repo/settingsRepo.js";
import { getAgentKey } from "./agent.js";

// שורה עם אותיות אבל בלי אות עברית אחת = נכתבה בשפה אחרת
const HEB = /[֐-׿]/;
const LETTER = /\p{L}/u;
export const isForeignText = (s) => { const t = String(s || ""); return LETTER.test(t) && !HEB.test(t); };
export const hasForeignText = (list) => (list || []).some(isForeignText);

export function langPickerHtml(prefix) {
    return `<select id="${prefix}-lang" class="btn-small" aria-label="שפה">${SHARE_LANG_LIST.map(([c, , n]) => `<option value="${c}">${n}</option>`).join("")}<option value="__other__">אחר...</option></select><input type="text" id="${prefix}-lang-other" class="btn-small" style="display:none;width:9em;" placeholder="שפה" aria-label="שפה">`;
}

// מחבר את הבורר (אותה בחירה שמורה בכל המסכים). מחזיר פונקציה: { code, name } או null כשחסר שם שפה
export function bindLangPicker(root, prefix, toast) {
    const sel = root.querySelector(`#${prefix}-lang`), other = root.querySelector(`#${prefix}-lang-other`);
    if (!sel) return () => ({ code: "he", name: "Hebrew" });
    const showOther = () => { if (other) other.style.display = sel.value === "__other__" ? "" : "none"; };
    getSetting("share_lang", "he").then((v) => { if (v === "__other__" || SHARE_LANG_LIST.some((l) => l[0] === v)) sel.value = v; showOther(); }).catch(() => {});
    getSetting("share_lang_other", "").then((v) => { if (other && v) other.value = v; }).catch(() => {});
    sel.onchange = () => { setSetting("share_lang", sel.value); showOther(); };
    if (other) other.onchange = () => setSetting("share_lang_other", other.value.trim());
    return () => {
        const entry = SHARE_LANG_LIST.find((l) => l[0] === sel.value);
        const typed = other ? other.value.trim() : "";
        if (sel.value === "__other__" && !typed) { if (toast) toast("יש להזין את שם השפה"); return null; }
        return entry ? { code: entry[0], name: entry[1] } : { code: typed, name: typed };
    };
}

// מתרגם כותרת ושורות לשפה הנבחרת. עברית: רק אם יש טקסט בשפה אחרת. מחזיר { title, lines, translated }
export async function translateForShare(lang, cacheId, title, lines) {
    const asked = lang && lang.code !== "he" ? lang.name : "";
    if (!asked && !hasForeignText([title, ...lines])) return { title, lines, translated: false };
    const tr = await translateRecipeTexts(await getAgentKey(), asked || "Hebrew", `${cacheId}`, { name: title, category: "", items: lines, steps: [] });
    return { title: tr.name, lines: tr.items, translated: true };
}

// פותח וואטסאפ. אחרי תרגום (המתנה ל-AI) הדפדפן כבר לא רואה "לחיצה", וחוסם חלון חדש: אז עוברים לקישור באותו חלון (נפתחת אפליקציית וואטסאפ)
export function openWhatsapp(url) {
    const w = window.open(url, "_blank");
    if (!w) window.location.href = url;
    return true;
}
