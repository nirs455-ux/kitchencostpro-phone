// תרגום שמות מוצרים בשפה אחרת בחשבונית לשפת השימוש. תרגום נשמר ולא נשאל שוב. כשל בתרגום: השם נשאר כפי שנקרא.
import { geminiFetch } from "./gemini.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { getLang } from "../i18n.js";
import { withEggSize, translationKey, buildSimpleNamePrompt, parseNameTranslations } from "../nameTranslate.js";

const CACHE_KEY = "name_simple";

// שם פשוט למזווה (ובשפת השימוש) לכל שורת מוצר. משנה את items במקום: name = השם הפשוט, foreign_name = השם כפי שהודפס
// החשבונית נשמרת עם השם המודפס; רק המזווה והמתכונים משתמשים בשם הפשוט
export async function translateForeignNames(apiKey, items) {
    const lang = getLang();
    const need = (items || []).filter((it) => it && !it.promo && !it.line_kind && String(it.name || "").trim());
    if (!need.length) return;
    const cache = (await getSetting(CACHE_KEY, {})) || {};
    const missing = [...new Set(need.map((it) => it.name).filter((n) => !cache[translationKey(n, lang)]))];
    if (missing.length && apiKey) {
        try {
            const res = await geminiFetch(apiKey, { contents: [{ parts: [{ text: buildSimpleNamePrompt(missing, lang) }] }] }, { fast: true });
            if (res.ok) {
                const j = await res.json();
                let text = j.candidates[0].content.parts[0].text.trim();
                if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
                const got = parseNameTranslations(JSON.parse(text.trim()), missing);
                for (const [n, tr] of Object.entries(got)) cache[translationKey(n, lang)] = tr;
                if (Object.keys(got).length) await setSetting(CACHE_KEY, cache);
            }
        } catch (e) { /* אין תרגום: השם נשאר כפי שנקרא */ }
    }
    for (const it of need) {
        const tr = cache[translationKey(it.name, lang)];
        const next = tr ? withEggSize(tr.trim(), it.name) : "";
        if (next && next !== it.name.trim()) { it.foreign_name = it.name; it.name = next; }
    }
}
