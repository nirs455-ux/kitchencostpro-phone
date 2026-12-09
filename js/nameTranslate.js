// תרגום שמות מוצרים מחשבונית לשפת השימוש באפליקציה (פונקציות טהורות, בלי רשת/DB).
const HEB = /[֐-׿]/;
const LAT = /[A-Za-z]/;
export const LANG_NAMES = { he: "Hebrew", en: "English", de: "German" };

// שם שכתוב בשפה אחרת משפת השימוש: בעברית = אותיות לטיניות בלבד; באנגלית/גרמנית = אותיות עבריות בלבד
export function needsTranslation(name, lang = "he") {
    const s = String(name ?? "");
    if (lang === "he") return LAT.test(s) && !HEB.test(s) && (s.match(/[A-Za-z]/g) || []).length >= 3;
    return HEB.test(s) && !LAT.test(s);
}

export const translationKey = (name, lang) => `${lang}|${String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ")}`;

export function buildNameTranslatePrompt(names, lang = "he") {
    return `Translate these product names from a restaurant supplier invoice into ${LANG_NAMES[lang] || "Hebrew"}.
Use the plain name a professional kitchen would use for the raw ingredient (for example "red onion peeled" -> the common name of a peeled red onion). Keep numbers, sizes and units. Do not add words.
Return only JSON: {"translations": [{"name": string (exactly as given), "translated": string}]}

Names:
${JSON.stringify(names)}`;
}

// מחזיר { שם-מקורי: תרגום } רק לשמות שנשלחו ועם תרגום לא ריק
export function parseNameTranslations(parsed, names) {
    const asked = new Set(names);
    const out = {};
    const list = parsed && Array.isArray(parsed.translations) ? parsed.translations : [];
    for (const t of list) {
        if (!t || typeof t.name !== "string" || typeof t.translated !== "string") continue;
        const tr = t.translated.trim();
        if (asked.has(t.name) && tr) out[t.name] = tr;
    }
    return out;
}
