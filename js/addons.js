// תוספות (add-ons): כל משתמש בוחר אילו יכולות הוא רוצה, ומה שכבוי נעלם מהמסכים. הנתונים לא נמחקים, והפעלה מחדש מחזירה הכול.
// בסיס שתמיד פעיל: בית, חומרי גלם, מתכונים, מנות, פחת, ספקים והזמנות, שפות. הגיבוי לקובץ ידני תמיד זמין.
import { dbGetAll } from "./db.js";
import { getSetting, setSetting } from "./repo/settingsRepo.js";

export const ADDONS = [
    { key: "stock", icon: "📋", label: "מלאי ומכירות", desc: "ספירת מלאי, דיווח מכירות ודוח סטיות." },
    { key: "orders", icon: "📦", label: "הזמנות לספקים", desc: "רשימת הזמנה, שליחה בוואטסאפ ובמייל, היסטוריה ותזכורות." },
    { key: "prep", icon: "📝", label: "מיז אן פלאס", desc: "תפריט וסועדים: מה להכין ומה להזמין, צ'ק ליסט להדפסה ולשליחה לטבחים." },
    { key: "scan", icon: "🧾", label: "סריקת חשבוניות והנהלת חשבונות", desc: "צילום חשבונית שנקראת אוטומטית, וייצוא לאקסל." },
    { key: "producer", icon: "🏭", label: "יצרן ומדבקות", desc: "מוצרים באריזה, מדבקות וערכים תזונתיים." },
    { key: "pct", icon: "％", label: "מתכון אופים", desc: "כמות באחוז מהבסיס או מהמסה, לבצקים ולרטבים." },
    { key: "est", icon: "🍋", label: "יחידות לפי משקל ממוצע", desc: "כמות ביחידות או במ\"ל מיץ, והמערכת מחשבת גרמים לפי משקל יחידה ממוצע." },
    { key: "yield", icon: "🔪", label: "ניצולת ופירוק", desc: "לשונית בחומרי הגלם: ניצולת וקפוא לכל מוצר, ופירוק מוצר שלם לתוצרים. ניצולת בשורת מתכון זמינה תמיד." },
    // "service" (סרוויסים, הפשרות וכרטיס היום) הוסר מהרשימה: נבנה למסעדה אחת. הקוד נשאר, ובלי המפתח הוא כבוי לכולם
    { key: "cloud", icon: "☁️", label: "גיבוי לענן", desc: "גיבוי אוטומטי ל-Google Drive וסנכרון בין מכשירים." },
];
export const ADDON_KEYS = ADDONS.map((a) => a.key);
const SETTING = "addons";

// משתמש חדש (בלי נתונים) מתחיל נקי. משתמש שכבר עובד עם המערכת לא מאבד כלום: כל מה שהיה גלוי נשאר גלוי.
export function initialAddons({ hasData, producerMode = false } = {}) {
    const on = hasData ? new Set(ADDON_KEYS.filter((k) => k !== "producer")) : new Set(); // יצרן היה תמיד אופציונלי: פעיל רק למי שהפעיל אותו
    if (producerMode) on.add("producer");
    return on;
}

// ערך שמור (מגיבוי ישן/פגום) -> קבוצה תקינה של מפתחות מוכרים בלבד
export function parseAddons(raw) {
    if (!Array.isArray(raw)) return null;
    const keys = raw.map((k) => (k === "count" || k === "sales" ? "stock" : k)); // "ספירת מלאי" ו"מכירות" אוחדו לתוספת אחת
    return new Set(keys.filter((k) => ADDON_KEYS.includes(k)));
}

let enabled = null; // Set אחרי הטעינה. לפני כן הכול מוצג (כדי לא להסתיר דבר בטעות)
export const addonOn = (key) => (enabled ? enabled.has(key) : true);
export const enabledAddons = () => (enabled ? [...enabled] : [...ADDON_KEYS]);

const SPLIT_FROM_ADV = ["pct", "est", "yield"];
export async function loadAddons() {
    const raw = await getSetting(SETTING, null);
    const stored = parseAddons(raw);
    if (stored) {
        // "מתכונים מתקדמים" פוצלה לשלושה מתגים נפרדים. מי שהיה לו פעיל מקבל את שלושתם, ומי שכיבה אותו נשאר כבוי. נבחר פעם אחת בלבד
        if (!(await getSetting("addon_split_seen", false))) {
            await setSetting("addon_split_seen", true);
            const advWasOff = (await getSetting("addon_adv_seen", false)) && !(Array.isArray(raw) && raw.includes("adv"));
            if (!advWasOff) SPLIT_FROM_ADV.forEach((k) => stored.add(k));
            await setSetting(SETTING, [...stored]);
        }
        // "הזמנות לספקים" עברה מהבסיס לתוספת: מי שכבר משתמש באפליקציה מקבל אותה דלוקה, פעם אחת
        if (!(await getSetting("addon_orders_seen", false))) {
            await setSetting("addon_orders_seen", true);
            stored.add("orders");
            await setSetting(SETTING, [...stored]);
        }
        enabled = stored; return enabled;
    }
    let hasData = false;
    try { hasData = (await dbGetAll("pantryItems")).length + (await dbGetAll("recipes")).length + (await dbGetAll("invoices")).length > 0; } catch (e) { hasData = true; }
    enabled = initialAddons({ hasData, producerMode: !!(await getSetting("producer_mode")) });
    await setSetting(SETTING, [...enabled]);
    await setSetting("addon_adv_seen", true);
    await setSetting("addon_split_seen", true);
    await setSetting("addon_orders_seen", true);
    return enabled;
}

export async function setAddon(key, on) {
    if (!ADDON_KEYS.includes(key)) return;
    if (!enabled) await loadAddons();
    if (on) enabled.add(key); else enabled.delete(key);
    await setSetting(SETTING, [...enabled]);
    if (key === "producer") { // המתג הישן של מודול יצרן נשאר מסונכרן
        await setSetting("producer_mode", !!on);
        if (!on && (await getSetting("role")) === "producer") await setSetting("role", "manager");
    }
    document.dispatchEvent(new CustomEvent("kcp-addons"));
}

// שחזור מגיבוי עשוי להחליף את ההגדרה: טוענים מחדש
export function resetAddonsCache() { enabled = null; }
