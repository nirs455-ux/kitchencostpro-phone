import { renderPantryPage, setPantryTab } from "./pages/pantryPage.js";
import { renderProcessingPage } from "./pages/processingPage.js";
import { renderRecipesPage, collapseRecipes } from "./pages/recipesPage.js";
import { renderDishesPage } from "./pages/dishesPage.js";
import { renderPrepTab } from "./pages/prepPage.js";
import { renderSuppliersPage } from "./pages/suppliersPage.js";
import { renderInventoryPage } from "./pages/inventoryPage.js";
import { renderSettingsPage } from "./pages/settingsPage.js";
import { renderHomePage } from "./pages/homePage.js";
import { renderFilesPage, openFilesFolder } from "./pages/filesPage.js";
import { renderProducerPage } from "./pages/producerPage.js";
import { openSetupWizard } from "./pages/setupWizard.js";
import { initLocale } from "./locale.js";
import { initCloud } from "./cloud/cloudGlue.js";
import { getSetting, setSetting } from "./repo/settingsRepo.js";
import { freezeEstimatedLines } from "./repo/pantryRepo.js";
import { migrateLineYield } from "./repo/lineYieldMigration.js";
import { loadPantryCategories } from "./repo/pantryCategories.js";
import { dbGetAll } from "./db.js";
import { applyTheme } from "./theme.js";
import { info } from "./ui.js";
import { purgeOldTrash } from "./repo/suppliersRepo.js";
import { consumeSharedFile } from "./share.js";
import { isStaffMode, openUnlockDialog, guardSettings, hasPin, settingsUnlocked } from "./staff.js";
import { initLang, getLang, langDir } from "./i18n.js";
import { initDomTranslate } from "./domTranslate.js";
import { recalcAllCosts, startAutoRecalc, ensureCostsFresh } from "./repo/recalc.js";
import { initStatusIcons, renderStatusIcons } from "./statusIcons.js";
import { installErrorHandlers, crumb } from "./errorLog.js";
import { openStockReport } from "./pages/stockReportPage.js";
import { openScanModal } from "./pages/scanModal.js";
import { scanRecipeFile, restoreUnsavedRecipe } from "./pages/recipesPage.js";
import { readUnsaved } from "./unsavedRecipe.js";
import { restaurantTitle, offerPendingRestore } from "./pages/restaurantPicker.js";
import { openModal, closeModal, dropLayers, toast, toastAction, escapeHtml } from "./ui.js";
import { openDB } from "./db.js";
import { loadAddons, addonOn } from "./addons.js";

const PAGES = {
    home: { title: "בית", render: renderHomePage, info: "מסך הבית: סריקה מהירה, והתראות." },
    pantry: { title: "חומרי גלם", render: renderPantryPage,
        info: "חומרי גלם ומחירים, מוצרים, ספירת מלאי, וניצולת ופירוק, בתוספת הייעודית - בלשוניות למעלה." },
    processing: { title: "ניצולת ופירוק", render: renderProcessingPage,
        info: "כאן קובעים ניצולת וקפוא לכל מוצר, או יוצרים ממנו תוצר מפורק, למשל: דג שלם ← פילה. המחיר האמיתי מוצג רק כאן." },
    recipes: { title: "מתכונים", render: renderRecipesPage,
        info: "מתכוני בסיס, רטבים, מרקים וכו', שמשמשים כמרכיבים במנות." },
    dishes: { title: "מנות ורווחיות", render: renderDishesPage,
        info: "מנות תפריט: מחיר מכירה, עלות, ואחוז רווח ופודקוסט בפועל." },
    prep: { title: "מיז אן פלאס ומשימות", render: renderPrepTab,
        info: "ההכנות של היום ומלאי מיז אן פלאס. תכנון אירוע נמצא בכפתור בתחתית הדף." },
    suppliers: { title: "ספקים וחשבוניות", render: renderSuppliersPage,
        info: "מעקב הזמנות וחשבוניות לפי ספק. בחשבונית שמשויכת למוצר בחומרי הגלם, המחיר והמלאי מתעדכנים." },
    waste: { title: "פחת", render: renderPantryPage, info: "" },
    inventory: { title: "ספירת מלאי", render: renderInventoryPage,
        info: "מזינים את הכמות שנספרה בפועל, והמערכת מחשבת את היתרה המוערכת ומציגה את ההפרש." },
    producer: { title: "יצרן", render: renderProducerPage, info: "פרטי העסק, המוצרים שאתה משווק ומדבקות להדפסה עם רכיבים, אלרגנים, תאריך ייצור ותוקף וערכים תזונתיים." },
    files: { title: "קבצים", render: renderFilesPage, info: "כל התמונות והמסמכים שנשמרו באפליקציה: קבלות וחשבוניות, מתכונים, וקבצים שהתקבלו. בהמשך יסונכרנו לתיקייה KitchenCostPro בענן." },
    settings: { title: "הגדרות", render: renderSettingsPage, info: "" },
};

installErrorHandlers();
{
    let navType = "?";
    try { navType = (performance.getEntriesByType("navigation")[0] || {}).type || "?"; } catch (e) { /* לא קריטי */ }
    crumb(`boot ${navType} ${location.hash || "(none)"}`);
    window.addEventListener("pagehide", (e) => crumb(`pagehide persisted=${e.persisted}`));
    document.addEventListener("visibilitychange", () => crumb(`visibility ${document.visibilityState}`));
    window.addEventListener("popstate", () => crumb("popstate " + location.hash));
}
let appRole = "manager"; // manager | cook | producer (נטען בהפעלה)
const STAFF_PAGES = new Set(["home", "recipes", "inventory", "waste"]); // מצב טבח: בית, מתכונים (בלי כסף), מלאי ופחת

const view = document.getElementById("view");
let selfHash = null; // מעבר ש-navigate עצמו כתב לכתובת (ה-hashchange שלו לא מצייר שוב)
const pageTitle = document.getElementById("page-title");
const navButtons = document.querySelectorAll("#bottom-nav button[data-page]");

// בטלפון: עד חמישה כפתורים בתפריט התחתון. כשיש יותר, ארבעה ראשונים ו"עוד"
function layoutNav() {
    const more = document.getElementById("nav-more");
    const shown = [...navButtons].filter((b) => b.style.display !== "none");
    navButtons.forEach((b) => b.classList.remove("nav-over"));
    const over = shown.length > 5 ? shown.slice(4) : [];
    over.forEach((b) => b.classList.add("nav-over"));
    more.style.display = over.length ? "" : "none";
    more.classList.toggle("active", over.some((b) => b.classList.contains("active")));
}
document.getElementById("nav-more").addEventListener("click", () => {
    const over = [...navButtons].filter((b) => b.classList.contains("nav-over"));
    const ov = openModal(`<div class="btn-row" style="flex-direction:column;">${over.map((b) => `<button type="button" class="btn btn-secondary btn-block" data-go="${b.dataset.page}">${b.innerHTML}</button>`).join("")}${addonOn("stock") && !isStaffMode() ? '<button type="button" class="btn btn-secondary btn-block" id="more-month">📊 דוח מלאי חודשי</button>' : ""}</div>`);
    const month = ov.querySelector("#more-month");
    if (month) month.onclick = () => { closeModal(); openStockReport(); };
    ov.querySelectorAll("[data-go]").forEach((b) => { b.onclick = () => { closeModal(); navigate(b.dataset.go); }; });
});

async function navigate(pageKey) {
    crumb("navigate " + pageKey);
    await ensureCostsFresh(); // שינוי מחיר בחומרי הגלם שעדיין מחושב מחדש במתכונים/מנות: ממתינים כדי שלא יוצג מספר ישן
    if (!PAGES[pageKey]) pageKey = "home";
    if ((pageKey === "prep" && !addonOn("prep")) || (pageKey === "inventory" && !addonOn("stock"))) pageKey = "home"; // תוספת כבויה
    // הגדרות מוגנות בקוד מנהל (אם הוגדר). יצרן לא רואה מנות.
    if (pageKey === "settings" && (await hasPin()) && !settingsUnlocked()) {
        guardSettings(() => navigate("settings"), () => { if (location.hash === "#settings") navigate("home"); });
        if (location.hash === "#settings") location.hash = "home";
        return;
    }
    if (isStaffMode() && !STAFF_PAGES.has(pageKey)) pageKey = "home"; // מצב עובד: רק בית וספירת מלאי
    if (pageKey === "files" && location.hash !== "#files") openFilesFolder(null);
    // שינוי הכתובת מפעיל hashchange - מסמנים שאותו מעבר כבר מצויר כאן, כדי שהמסך לא ייטען פעמיים
    if (location.hash !== "#" + pageKey) { selfHash = pageKey; location.hash = pageKey; }
    try { localStorage.setItem("kcp_last_page", pageKey); } catch (e) { /* לא קריטי */ } // כדי לחזור לאותו דף אם הטלפון סגר את האפליקציה ברקע
    // ספירת מלאי ועיבוד הם לשוניות של חומרי הגלם (הכתובות #inventory ו-#processing ממשיכות לעבוד)
    const inPantry = pageKey === "inventory" || pageKey === "processing" || pageKey === "waste";
    if (pageKey === "recipes") collapseRecipes();
    if (inPantry) setPantryTab(pageKey);
    else if (pageKey === "pantry") setPantryTab("products");
    const shown = inPantry ? PAGES.pantry : PAGES[pageKey];
    const navKey = inPantry && !isStaffMode() ? "pantry" : pageKey === "waste" ? "inventory" : pageKey;
    navButtons.forEach((b) => b.classList.toggle("active", b.dataset.page === navKey));
    layoutNav();
    const rest = restaurantTitle();
    pageTitle.textContent = pageKey === "home" ? rest || "KitchenCostPro" : rest ? rest + " - " + shown.title : shown.title; // עם כמה מסעדות, השם תמיד מוצג בכותרת
    document.getElementById("page-info").innerHTML = shown.info ? info(shown.info) : "";
    view.innerHTML = '<div class="empty-state">טוען...</div>';
    renderStatusIcons();
    try {
        await shown.render(view);
    } catch (e) {
        console.error(e);
        view.innerHTML = `<div class="empty-state">שגיאה בטעינת הדף: ${escapeHtml(e.message)}</div>`;
    }
}

navButtons.forEach((btn) => {
    btn.addEventListener("click", () => navigate(btn.dataset.page));
});

window.addEventListener("hashchange", () => {
    crumb("hashchange " + location.hash);
    dropLayers(); // מעבר מסך (תפריט/קישור) סוגר חלון או בורר שנשארו פתוחים
    const key = location.hash.replace("#", "");
    if (key === "share") return;
    if (key === selfHash) { selfHash = null; return; } // navigate() כבר מצייר את המסך הזה
    selfHash = null;
    if (PAGES[key]) navigate(key);
});

document.getElementById("btn-settings").addEventListener("click", () => navigate("settings"));
initStatusIcons();
if (isStaffMode()) document.body.dataset.cook = "1"; // מצב טבח: מסתירים עלויות ופעולות עריכה
if (isStaffMode()) {
    // מצב עובד: מסתירים הגדרות ושאר הלשוניות, ומציגים כפתור נעילה לפתיחה בקוד
    document.getElementById("btn-settings").style.display = "none";
    const unlock = document.getElementById("btn-unlock");
    unlock.style.display = "";
    unlock.addEventListener("click", openUnlockDialog);
    document.querySelectorAll("#bottom-nav button").forEach((b) => { b.style.display = STAFF_PAGES.has(b.dataset.page) ? "" : "none"; });
}
document.getElementById("page-title").addEventListener("click", () => navigate("home"));

// מסד הנתונים לא נפתח (גלישה פרטית, אחסון חסום/מלא, תקלה בדפדפן): מסך הסבר במקום מסך ריק
const showFatal = (title, text) => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;inset:0;z-index:200;background:var(--bg,#fff);color:var(--text,#111);display:flex;flex-direction:column;justify-content:center;padding:28px;text-align:start;line-height:1.7";
    d.innerHTML = '<h2 style="margin:0 0 10px"></h2><p style="margin:0 0 16px"></p><button type="button" class="btn btn-primary">ניסיון חוזר</button>';
    d.querySelector("h2").textContent = title;
    d.querySelector("p").textContent = text;
    d.querySelector("button").onclick = () => location.reload();
    document.body.appendChild(d);
};
try { await openDB(); } catch (e) {
    showFatal("לא ניתן לפתוח את האחסון של האפליקציה", "האפליקציה שומרת את הנתונים בדפדפן, והדפדפן לא מאפשר את זה עכשיו. הסיבות הנפוצות: גלישה פרטית, Incognito, אחסון מלא בטלפון, או הגדרה שחוסמת נתוני אתרים. יש לפתוח בחלון רגיל, לפנות מקום בטלפון, ולנסות שוב.");
    throw e;
}
window.addEventListener("kcp-db-blocked", () => toastAction("האפליקציה פתוחה גם בלשונית אחרת", "רענן", () => location.reload(), 60000));
await initLocale();
await loadAddons(); // אילו תוספות פעילות (לפני שהמסכים מצוירים)
try { await loadPantryCategories(); } catch (e) { /* נשארת רשימת ברירת המחדל */ } // קטגוריות חומרי הגלם שהמשתמש ניהל
// סמל מטבע וכו' לפני שהמסכים מצוירים
if (!(await getSetting("est_yield_default_v139", false))) { try { await freezeEstimatedLines(); await setSetting("est_yield_default_v139", true); } catch (e) { /* נסיון חוזר בהפעלה הבאה */ } }
try { await migrateLineYield(); } catch (e) { /* ניסיון חוזר בהפעלה הבאה */ } // ניצולת עוברת לשורות המתכון, בלי לשנות אף עלות (נבדק לפני כתיבה)
await recalcAllCosts().catch(() => {}); // ריפוי: עלויות שנשארו ישנות מגרסאות קודמות מתעדכנות לפי חומרי הגלם הנוכחי
startAutoRecalc(); // מכאן כל שינוי בחומרי הגלם מעדכן מתכונים ומנות לבד
await initLang(); // שפת האשף והסיור
await initDomTranslate(getLang(), langDir()); // תרגום כל הממשק (עברית = בלי שינוי)
appRole = (await getSetting("role")) || "manager"; // manager | cook | producer
// כפתור "יצרן" בתפריט: מופיע כשמודול היצרן פעיל (גם אחרי שינוי באשף/בהגדרות, בלי טעינה מחדש)
const refreshProducerNav = async () => {
    const on = appRole === "producer" || !!(await getSetting("producer_mode"));
    const pb = document.querySelector('#bottom-nav [data-page="producer"]');
    if (pb) pb.style.display = on && !isStaffMode() ? "" : "none";
};
// כפתור "מיז אן פלאס" בתפריט: רק כשהתוספת פעילה
const refreshPrepNav = () => {
    const pb = document.querySelector('#bottom-nav [data-page="prep"]');
    if (pb) pb.style.display = addonOn("prep") && !isStaffMode() ? "" : "none";
};
await refreshProducerNav();
refreshPrepNav();
window.addEventListener("kcp-nav-refresh", refreshProducerNav);
document.addEventListener("kcp-addons", async () => { await refreshProducerNav(); refreshPrepNav(); layoutNav(); renderStatusIcons(); });
window.addEventListener("kcp-nav-refresh", () => setTimeout(layoutNav, 100));
await initCloud().catch(() => {}); // גיבוי אוטומטי לענן (אם מחובר)
try { if (sessionStorage.getItem("kcp_pulled")) { sessionStorage.removeItem("kcp_pulled"); toast("עודכן מהענן ✓"); } } catch (e) { /* לא קריטי */ }
// פתיחה בלי כתובת (למשל אחרי שהטלפון סגר את האפליקציה ברקע, או חזרה ממצלמה/בורר קבצים): חוזרים לדף האחרון ולא לבית
let lastPage = "";
try { lastPage = localStorage.getItem("kcp_last_page") || ""; } catch (e) { /* לא קריטי */ }
const startKey = location.hash.replace("#", "");
const startPage = navigate(startKey === "share" ? "home" : startKey || (PAGES[lastPage] && lastPage !== "settings" ? lastPage : "home"));
// מתכון שהיה באמצע כשהטלפון סגר את האפליקציה: פותחים אותו שוב
if (startKey !== "share" && !isStaffMode() && readUnsaved()) startPage.then(() => navigate("recipes")).then(() => restoreUnsavedRecipe(view)).catch((e) => console.error(e));
offerPendingRestore(); // מסעדה שנבחרה לשחזור מדרייב

// אשף הפעלה: רק בהתקנה ריקה לגמרי שעוד לא עברה אותו (מי שכבר יש לו נתונים לא יראה אותו אוטומטית)
(async () => {
    try {
        if (isStaffMode() || (await getSetting("setup_done"))) return;
        if ((await dbGetAll("pantryItems")).length + (await dbGetAll("invoices")).length + (await dbGetAll("recipes")).length > 0) return;
        openSetupWizard({ onDone: () => navigate("home") });
    } catch (e) { /* האשף אופציונלי */ }
})();

// הגענו דרך "שתף": אם נשלחה תמונה - פותחים ישר את הסריקה
(async () => {
    const shared = await consumeSharedFile();
    if (shared) {
        // קובץ שנשלח דרך "שתף": שואלים מה זה - חשבונית או מתכון
        const ov = openModal(`<h2>מה לעשות עם הקובץ?</h2>
            <div class="btn-row" style="flex-direction:column;">
                <button type="button" class="btn btn-primary btn-big" id="sh-invoice">🧾 חשבונית / קבלה</button>
                <button type="button" class="btn btn-accent btn-big" id="sh-recipe">📖 מתכון</button>
                <button type="button" class="btn btn-secondary" id="sh-cancel">ביטול</button></div>`);
        ov.querySelector("#sh-cancel").onclick = closeModal;
        ov.querySelector("#sh-invoice").onclick = () => { closeModal(); openScanModal({ supplierAware: true, initialFile: shared, onDone: () => navigate("home") }); };
        ov.querySelector("#sh-recipe").onclick = async () => { closeModal(); await navigate("recipes"); scanRecipeFile(shared, view); };
    }
})();

applyTheme();
purgeOldTrash().catch(() => {});

// אחסון קבוע: מבקש מהדפדפן לא למחוק את הנתונים אוטומטית כשנגמר מקום
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

setTimeout(() => import("./orderReminders.js").then((m) => m.maybeShowOrderPopup()).catch(() => {}), 1500);

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("service-worker.js").catch(() => {});
    });
    // גרסה חדשה הותקנה והשתלטה בזמן שהאפליקציה פתוחה: הקוד שבזיכרון עדיין ישן עד רענון, ולכן מציעים לרענן (בלי זה נשארים על גרסה ישנה)
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hadController) toastAction("יצאה גרסה חדשה", "רענן", () => location.reload(), 60000);
        hadController = true;
    });
}
