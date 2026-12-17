// ניקוי נתונים קיימים: שמות פשוטים למזווה, וזיהוי ספקים כפולים. הכול מוצע לאישור, כל שינוי נרשם ואפשר לבטל.
// שינוי שם מוצר לא נוגע במתכונים ובחשבוניות (הם מצביעים על המוצר, והחשבונית נשארת כפי שהודפסה). השם הישן נשמר ככינוי לסריקות הבאות.
import { dbGetAll, dbPut } from "../db.js";
import { geminiFetch } from "./gemini.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { getLang } from "../i18n.js";
import { buildSimpleNamePrompt, parseNameTranslations } from "../nameTranslate.js";
import { normName } from "../scanMatch.js";
import { getLabelNames } from "./labelNamesRepo.js";
import { cleanIngredientName } from "../allergenResolve.js";

const LOG_KEY = "name_cleanup_log";
const BATCH = 40;

// טהור: מהצעות { id, old, new } משאיר רק שינויים אמיתיים בלי התנגשות. conflicts = שמות פשוטים שכבר קיימים או מוצעים לשני מוצרים
export function filterProposals(rows, proposals) {
    const taken = new Map();
    for (const r of rows) taken.set(normName(r.name), (taken.get(normName(r.name)) || 0) + 1);
    const byNew = new Map();
    for (const p of proposals) {
        const k = normName(p.new);
        byNew.set(k, (byNew.get(k) || 0) + 1);
    }
    const ok = [], conflicts = [];
    for (const p of proposals) {
        const nn = normName(p.new);
        if (!nn || nn === normName(p.old)) continue;
        const clash = (taken.get(nn) || 0) > 0 || byNew.get(nn) > 1;
        (clash ? conflicts : ok).push(p);
    }
    return { ok, conflicts };
}

async function askBatch(apiKey, names, lang) {
    const res = await geminiFetch(apiKey, { contents: [{ parts: [{ text: buildSimpleNamePrompt(names, lang) }] }] }, { fast: true });
    if (!res.ok) throw new Error("no answer");
    const j = await res.json();
    let text = j.candidates[0].content.parts[0].text.trim();
    if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
    return parseNameTranslations(JSON.parse(text.trim()), names);
}

// מוצרים ראשיים בלבד (לא תוצרי פירוק). מחזיר { ok, conflicts }
export async function proposeSimpleNames(apiKey, onProgress) {
    const lang = getLang();
    const rows = (await dbGetAll("pantryItems")).filter((r) => !r.parent_id);
    const names = [...new Set(rows.map((r) => r.name))];
    const got = {};
    for (let i = 0; i < names.length; i += BATCH) {
        Object.assign(got, await askBatch(apiKey, names.slice(i, i + BATCH), lang));
        if (onProgress) onProgress(Math.min(names.length, i + BATCH), names.length);
    }
    const proposals = rows.filter((r) => got[r.name]).map((r) => ({ id: r.id, old: r.name, new: got[r.name].trim() }));
    return filterProposals(rows, proposals);
}

// "שם בתווית" מוצע ל-AI: רק מוצרים ראשיים בלי שם ידני, ורק אם ההצעה שונה מהשם הנקי הנוכחי. לא משנה את המזווה
export async function proposeLabelNames(apiKey, onProgress) {
    const labelNames = await getLabelNames();
    const rows = (await dbGetAll("pantryItems")).filter((r) => !r.parent_id && !(typeof labelNames[r.id] === "string" && labelNames[r.id].trim()));
    const names = [...new Set(rows.map((r) => r.name))];
    const got = {};
    for (let i = 0; i < names.length; i += BATCH) {
        Object.assign(got, await askBatch(apiKey, names.slice(i, i + BATCH), "he"));
        if (onProgress) onProgress(Math.min(names.length, i + BATCH), names.length);
    }
    return rows.filter((r) => got[r.name] && got[r.name].trim()).map((r) => ({ id: r.id, old: r.name, new: got[r.name].trim().slice(0, 80) }))
        .filter((p) => normName(p.new) !== normName(cleanIngredientName(p.old)) && normName(p.new) !== normName(p.old));
}

export async function getCleanupLog() { return (await getSetting(LOG_KEY, [])) || []; }

export async function applyRenames(list) {
    const items = new Map((await dbGetAll("pantryItems")).map((r) => [r.id, r]));
    const aliases = (await getSetting("scan_aliases")) || {};
    const log = await getCleanupLog();
    let done = 0;
    for (const p of list) {
        const it = items.get(p.id);
        if (!it || it.name !== p.old) continue; // השם השתנה בינתיים
        it.name = p.new;
        await dbPut("pantryItems", it);
        const key = p.old.toLowerCase();
        const addAlias = !(key in aliases);
        if (addAlias) aliases[key] = p.id;
        log.push({ id: p.id, old: p.old, new: p.new, alias: addAlias });
        done++;
    }
    await setSetting("scan_aliases", aliases);
    await setSetting(LOG_KEY, log);
    return done;
}

// מחזיר את השמות הישנים (הכול, או רק מזהים נתונים). שם שהמשתמש שינה אחרי הניקוי לא נדרס
export async function undoRenames(ids = null) {
    const items = new Map((await dbGetAll("pantryItems")).map((r) => [r.id, r]));
    const aliases = (await getSetting("scan_aliases")) || {};
    const log = await getCleanupLog();
    const keep = [];
    let n = 0;
    for (const e of log) {
        if (ids && !ids.includes(e.id)) { keep.push(e); continue; }
        const it = items.get(e.id);
        if (it && it.name === e.new) { it.name = e.old; await dbPut("pantryItems", it); n++; }
        if (e.alias && aliases[e.old.toLowerCase()] === e.id) delete aliases[e.old.toLowerCase()];
    }
    await setSetting("scan_aliases", aliases);
    await setSetting(LOG_KEY, keep);
    return n;
}
