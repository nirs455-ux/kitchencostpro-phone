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

// אות הגודל של ביצים ("ביצים L") נשארת בשם המוצר גם כשהעוזר קיצר אותו
const EGG_LETTER = /(^|[^A-Za-z])(XL|L|M|S)(?![A-Za-z])/;
export function withEggSize(name, printed) {
    const m = String(printed || "").match(EGG_LETTER);
    return m && /ביצ/.test(name) && !EGG_LETTER.test(name) ? `${name} ${m[2]}` : name;
}

export function buildNameTranslatePrompt(names, lang = "he") {
    return `Translate these product names from a restaurant supplier invoice into ${LANG_NAMES[lang] || "Hebrew"}.
Use the plain name a professional kitchen would use for the raw ingredient (for example "red onion peeled" -> the common name of a peeled red onion). Keep numbers, sizes and units. Do not add words.
Return only JSON: {"translations": [{"name": string (exactly as given), "translated": string}]}

Names:
${JSON.stringify(names)}`;
}

// שם פשוט למזווה: שם הגלם והתארים שמשנים את המוצר, בלי קודים, מותג, דרגה, כשרות, אריזה ומשקל. בשפת השימוש. (המקור נשמר בחשבונית)
export function buildSimpleNamePrompt(names, lang = "he") {
    return `These are product names exactly as printed on a restaurant supplier invoice. For each, write the simple name a chef would use for the raw ingredient in a pantry list, in ${LANG_NAMES[lang] || "Hebrew"}.
Keep the main ingredient and only the words that change what the food actually is (cut, color, type, fresh/frozen if stated). Remove brand names, supplier codes, grade or class codes, kosher marks, packaging, case counts and weights.
Examples (Hebrew): "שומן בקר B חלק אנגוס FL" -> "שומן בקר"; "צוואר מס' 10 חלק" -> "צוואר"; "בצל לבן מקולף עם פיטום (רשת) ק"ג" -> "בצל לבן מקולף".
Always keep a flour type number (קמח 00). A cucumber sold with a size such as 81/95 is pickled: write "מלפפון חמוץ".
If the name is already simple, return it unchanged. Do not invent words.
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
