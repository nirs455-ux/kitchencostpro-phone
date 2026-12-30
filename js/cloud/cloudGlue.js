// חיבור הגיבוי לענן לדפדפן: התחברות Google (GIS), מסד הנתונים המקומי, תזמון גיבוי אוטומטי וסטטוס למסכים.
import { createDrive, DriveAuthError } from "./driveApi.js";
import { createCloud, CloudConflict } from "./cloudCore.js";
import { STORES, dbGetAll, dbReplaceAll, onDbChange } from "../db.js";
import { getSetting, setSetting } from "../repo/settingsRepo.js";
import { APP_VERSION } from "../constants.js";
import { GOOGLE_CLIENT_ID } from "./config.js";
import { logError } from "../errorLog.js";
import { isDeviceOnlySetting } from "../deviceSettings.js";
import { downloadSafetyCopy } from "../export.js";
import { activeRestaurant, cloudRootPath, displayName } from "../restaurants.js";

const SCOPE = "https://www.googleapis.com/auth/drive.file"; // רק קבצים שהאפליקציה יצרה
const GIS_URL = "https://accounts.google.com/gsi/client";
const DEBOUNCE_MS = 20000;
// הגדרות שלא עולות לענן ולא נדרסות בשחזור: מפתח Gemini, מצב הענן, מזהה הלקוח, קוד נעילת עובד ותפקיד
const LOCAL_ONLY = isDeviceOnlySetting; // ראה deviceSettings.js

let clientIdCache = null;
export async function getClientId() {
    if (clientIdCache) return clientIdCache;
    clientIdCache = ((await getSetting("google_client_id")) || GOOGLE_CLIENT_ID || "").trim();
    return clientIdCache;
}
export async function setClientId(v) { clientIdCache = null; await setSetting("google_client_id", (v || "").trim()); }
export async function isCloudAvailable() { return !!(await getClientId()); }

// ---- התחברות Google ----
let gisPromise = null;
function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    if (!gisPromise) {
        gisPromise = new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = GIS_URL; s.async = true;
            s.onload = () => resolve();
            s.onerror = () => { gisPromise = null; reject(new Error("לא ניתן לטעון את ההתחברות של Google. יש לבדוק את החיבור לאינטרנט.")); };
            document.head.appendChild(s);
        });
    }
    return gisPromise;
}

// הטוקן נשמר לאורך הלשונית בלבד (לשעה לכל היותר), כדי שטעינה מחדש אחרי משיכה לא תבקש התחברות שוב
const TOKEN_KEY = "kcp_drive_token";
const readToken = () => { try { const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY)); if (t && t.token) return t; } catch (e) { /* אין אחסון */ } return { token: null, expiresAt: 0 }; };
const writeToken = (t) => { try { if (t.token) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(t)); else sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* לא קריטי */ } };
let tokenState = readToken();
// מבקש טוקן מ-Google. interactive=true רק מתוך לחיצה של המשתמש (דפדפנים חוסמים חלון קופץ אחרת)
function requestToken({ interactive }) {
    // ברקע אי אפשר להתחבר: גם בקשה "שקטה" פותחת חלון קופץ שהדפדפן חוסם. מחכים ללחיצה של המשתמש (סימן הענן)
    if (!interactive) return Promise.reject(new DriveAuthError("יש להתחבר ל-Google כדי לגבות"));
    return new Promise(async (resolve, reject) => {
        try {
            const clientId = await getClientId();
            if (!clientId) throw new Error("חסר מזהה לקוח של Google, ראה הגדרות");
            await loadGis();
            const timer = setTimeout(() => reject(new DriveAuthError("ההתחברות לא הושלמה")), 120000);
            const client = window.google.accounts.oauth2.initTokenClient({
                client_id: clientId, scope: SCOPE,
                callback: (resp) => {
                    clearTimeout(timer);
                    if (resp.error || !resp.access_token) return reject(new DriveAuthError(resp.error_description || "ההתחברות ל-Google נדחתה"));
                    tokenState = { token: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
                    writeToken(tokenState);
                    resolve(tokenState.token);
                },
                error_callback: (e) => { clearTimeout(timer); reject(new DriveAuthError(e && e.type === "popup_closed" ? "החלון נסגר לפני שהסתיימה ההתחברות" : "ההתחברות ל-Google נכשלה")); },
            });
            client.requestAccessToken({ prompt: "" });
        } catch (e) { reject(e); }
    });
}

let allowInteractive = false; // נדלק רק בתוך פעולה שהמשתמש התחיל
async function getToken() {
    if (tokenState.token && tokenState.expiresAt - 60000 > Date.now()) return tokenState.token;
    return requestToken({ interactive: allowInteractive });
}
async function withInteractive(fn) {
    allowInteractive = true;
    try { return await fn(); } finally { allowInteractive = false; }
}

// טוקן Drive לבורר הקבצים (נקרא מתוך לחיצה של המשתמש, ולכן מותר להציג חלון התחברות)
export async function getDriveAccessToken() { return withInteractive(() => getToken()); }

// ---- אדפטרים למסד המקומי ----
async function getStores() {
    const out = {};
    for (const name of Object.keys(STORES)) {
        const rows = await dbGetAll(name);
        out[name] = name === "settings" ? rows.filter((r) => !LOCAL_ONLY(r.key)) : rows;
    }
    return out;
}

let restoring = false;
async function setStores(stores) {
    // מוודאים שהכול תקין לפני שמוחקים (unpack כבר בדק מבנה); שומרים הגדרות מקומיות
    const keep = (await dbGetAll("settings")).filter((r) => LOCAL_ONLY(r.key));
    const prepared = {};
    for (const [name, rows] of Object.entries(stores)) {
        if (!STORES[name] || !Array.isArray(rows)) continue;
        prepared[name] = rows.filter((row) => !(name === "settings" && LOCAL_ONLY(row.key)));
    }
    prepared.settings = (prepared.settings || []).concat(keep);
    restoring = true;
    try {
        await dbReplaceAll(prepared); // אטומי: כשל באמצע לא משאיר מסד חצי-ריק
    } finally { restoring = false; }
}

const settingsAdapter = { get: (k) => getSetting(k), set: (k, v) => setSetting(k, v) };
const drive = createDrive({ getToken });
// לכל מסעדה תיקייה משלה בדרייב. המסעדה הראשונה נשארת בתיקייה הקיימת KitchenCostPro, והשאר תחת "מסעדות". אין החלפת מסעדה בלי טעינה מחדש, ולכן הערכים קבועים לריצה
const restaurant = activeRestaurant();
const cloud = createCloud({
    drive, getStores, setStores, settings: settingsAdapter,
    rootPath: cloudRootPath(restaurant), restaurantId: restaurant.id,
    meta: () => ({ app: "KitchenCostPro", app_version: APP_VERSION, restaurant_id: restaurant.id, restaurant_name: displayName(restaurant) }),
});

// מסעדות ששמורות בדרייב, לטלפון חדש. פועל בלי לחבר את המסעדה הנוכחית לענן
export async function listCloudRestaurants() { return withInteractive(() => cloud.listRestaurants()); }

// ---- סטטוס ----
const status = { state: "idle", message: "", lastBackup: null, enabled: false, mode: "auto" };
const emit = () => window.dispatchEvent(new CustomEvent("kcp-cloud-status", { detail: { ...status } }));
function setState(state, message = "") { status.state = state; status.message = message; emit(); }
export function getCloudStatus() { return { ...status }; }
async function refreshStatus() {
    status.enabled = !!(await getSetting("cloud_enabled"));
    status.lastBackup = await getSetting("cloud_last_backup");
    status.mode = (await getSetting("cloud_mode")) === "manual" ? "manual" : "auto";
}
export async function setCloudMode(mode) {
    await setSetting("cloud_mode", mode === "manual" ? "manual" : "auto");
    clearTimeout(timer);
    await refreshStatus();
    setState("idle");
    if (status.mode === "auto" && (await getSetting("cloud_dirty"))) await runBackup({ auto: true });
}
// שני הצדדים השתנו, במצב אוטומטי: בלי לשאול. מה שבמכשיר הזה נשמר, והגרסה שבדרייב עוברת ל"גיבויים".
// רק למכשיר שכבר סונכרן בעבר ויש בו נתונים: טלפון חדש או ריק לא דורס גיבוי
async function canResolveAlone() {
    return status.mode === "auto" && !!(await getSetting("cloud_remote_mtime")) && (await localHasData());
}
// "שמירת גיבוי": שומר את מה שבטלפון. אם הגרסה בדרייב שונה, היא נשמרת קודם בתיקיית הגיבויים
export async function saveNow() {
    const first = await runBackup({ interactive: true });
    if (!first.conflict) return first;
    if (!(await localHasData())) throw new Error("בטלפון אין נתונים. יש ללחוץ על שחזור נתונים");
    return runBackup({ interactive: true, force: true, requireCopy: true });
}

// ---- גיבוי אוטומטי ----
let timer = null;
let rerun = false; // נוספו שינויים (או התבקש גיבוי) בזמן שגיבוי רץ: אסור לנקות את cloud_dirty בסופו
async function markDirty() {
    if (!status.enabled) return;
    if (status.state === "backing") rerun = true;
    await setSetting("cloud_dirty", true);
    clearTimeout(timer);
    if (status.mode === "auto") timer = setTimeout(() => runBackup({ auto: true }), DEBOUNCE_MS);
}
// שמירת דוח בדרייב בתיקייה ייעודית. זורק שגיאה ברורה אם הענן לא מחובר
export async function saveReportToDrive(args) {
    await refreshStatus();
    if (!status.enabled) throw new Error("גיבוי לענן לא מחובר. אפשר לחבר בהגדרות, בגיבוי וענן.");
    return withInteractive(() => cloud.saveReport(args));
}
export async function isCloudOrganized() { return !!(await getSetting("cloud_organized")); }
export async function runBackup({ auto = false, force = false, interactive = false, organize = false, requireCopy = false } = {}) {
    await refreshStatus();
    if (!status.enabled) return { skipped: true };
    if (status.state === "backing") { rerun = true; return { skipped: true }; }
    rerun = false;
    setState("backing");
    try {
        const run = () => cloud.backup({ force, organize, requireCopy });
        const res = await (interactive ? withInteractive(run) : run());
        if (res && res.skipped) { setState("idle"); return res; }
        if (!rerun) await setSetting("cloud_dirty", false);
        await refreshStatus();
        setState("idle");
        if (rerun || cloud.needsAgain()) { rerun = false; markDirty(); }
        return res;
    } catch (e) {
        if (e instanceof CloudConflict) {
            setState("conflict", e.message);
            if (!force && await canResolveAlone()) return runBackup({ auto, interactive, organize, force: true, requireCopy: true });
            return { conflict: true };
        }
        if (e instanceof DriveAuthError) { setState("needs-auth", e.message); return { needsAuth: true }; }
        logError("cloud-backup", e);
        setState("error", e.message || "הגיבוי נכשל");
        if (!auto) throw e;
        return { error: e };
    }
}

// ---- פעולות למסכים ----
// מחבר חשבון: מחזיר { exists, modifiedTime } (האם כבר יש גיבוי בענן) כדי שהמסך ישאל מה לעשות
export async function connectCloud() {
    const info = await withInteractive(() => cloud.connect());
    await refreshStatus();
    emit();
    return info;
}
export async function disconnectCloud() {
    await cloud.disconnect();
    tokenState = { token: null, expiresAt: 0 };
    writeToken(tokenState);
    await refreshStatus();
    setState("idle");
}
export async function restoreFromCloud() {
    // לפני שהנתונים בטלפון מוחלפים: עותק ביטחון להורדה (עבודה שעוד לא גובתה לא הולכת לאיבוד)
    if (await localHasData()) { try { await downloadSafetyCopy(); } catch (e) { logError("cloud-safety-copy", e); } }
    const res = await withInteractive(() => cloud.restore());
    await setSetting("cloud_dirty", false);
    await refreshStatus();
    setState("idle"); // הנתונים עכשיו זהים לענן: מנקה התנגשות/שגיאה קודמת
    return res;
}
// משיכה מהענן כשמכשיר אחר שמר גרסה חדשה יותר. מחזיר { pulled } | { conflict } | { needsAuth } | { skipped }
// לא מחליפים נתונים באמצע עבודה: חלון פתוח, בוחר פתוח או שדה בהקלדה
const noModalOpen = () => !document.querySelector("#modal-root")?.children.length && !document.querySelector(".pk-overlay") && !document.activeElement?.matches?.("input, textarea, select");
export async function syncFromCloud({ interactive = false } = {}) {
    await refreshStatus();
    if (!status.enabled || status.state === "backing") return { skipped: true };
    setState("backing");
    try {
        const run = () => cloud.pull({ canApply: noModalOpen });
        const res = await (interactive ? withInteractive(run) : run());
        if (res.pulled) { await setSetting("cloud_dirty", false); try { sessionStorage.setItem("kcp_pulled", "1"); } catch (e) { /* לא קריטי */ } }
        await refreshStatus();
        setState("idle");
        return res;
    } catch (e) {
        if (e instanceof CloudConflict) {
            setState("conflict", e.message);
            if (await canResolveAlone()) { const r = await runBackup({ auto: true, interactive, force: true, requireCopy: true }); return { pulled: false, resolved: true, ...r }; }
            return { conflict: true };
        }
        if (e instanceof DriveAuthError) { setState("needs-auth", e.message); return { needsAuth: true }; }
        logError("cloud-pull", e);
        setState("idle"); // אין רשת וכדומה: ננסה בפעם הבאה
        return { error: e };
    }
}

// בפתיחה ובחזרה לאפליקציה. לא מחליף נתונים כשחלון פתוח
let lastPull = 0;
async function autoPull() {
    if (!status.enabled || status.mode !== "auto" || !noModalOpen() || Date.now() - lastPull < 60000) return;
    lastPull = Date.now();
    const res = await syncFromCloud();
    if (res.pulled) location.reload();
}

export async function localHasData() {
    for (const n of ["pantryItems", "recipes", "invoices", "dishes"]) if ((await dbGetAll(n)).length) return true;
    return false;
}

export async function initCloud() {
    await refreshStatus();
    onDbChange((store) => { if (!restoring) markDirty(); });
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden" && status.enabled && status.mode === "auto" && timer) { clearTimeout(timer); runBackup({ auto: true }); }
        else if (document.visibilityState === "visible") autoPull();
    });
    // יש שינויים שלא עלו: מגבים (והגיבוי מזהה התנגשות). אחרת בודקים אם יש בענן משהו חדש, בלי לעכב את הפתיחה
    if (status.enabled && status.mode === "auto" && (await getSetting("cloud_dirty"))) runBackup({ auto: true });
    else autoPull();
    setInterval(() => { if (document.visibilityState === "visible") autoPull(); }, 65000);
    emit();
}
