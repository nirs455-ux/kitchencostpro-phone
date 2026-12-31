// בדיקת כנפיים בופאלו: חשבוניות, קובץ מתכונים עם תת-מתכונים, חיבור, עלות, מנות והכנות.
// העלויות הצפויות מחושבות כאן בחשבון פשוט, בלי הנוסחאות של האפליקציה.
import { dbGet, dbGetAll } from "../js/db.js";
import { saveDish } from "../js/repo/dishesRepo.js";
import { loadSalesCtx } from "../js/repo/salesRepo.js";
import { planPrep } from "../js/prepPlan.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = () => document.querySelector("#view");

const L = (printed, unit, qty, price) => ({ printed, unit, qty, price, key: printed, disc: 0 });
export const INVOICES = [
    { n: 1, supplier: "עופות הצפון", date: 0, look: "נקייה", lines: [L("כנפי עוף", "ק\"ג", 10, 22), L("קלמארי טבעות", "ק\"ג", 4, 48)] },
    { n: 2, supplier: "מכולת השוק", date: 0, look: "נקייה", lines: [L("קמח לבן", "ק\"ג", 10, 4), L("קורנפלור", "ק\"ג", 5, 9), L("פפריקה מתוקה", "ק\"ג", 1, 40), L("אבקת שום", "ק\"ג", 1, 45), L("מלח", "ק\"ג", 5, 2), L("רוויון", "ליטר", 10, 9), L("רוטב חריף", "ליטר", 4, 38), L("חמאה", "ק\"ג", 3, 52), L("דבש", "ק\"ג", 2, 30), L("חומץ לבן", "ליטר", 5, 5)] },
];

const BASE = [
    ["תערובת קמח", ["קמח לבן 1000 גרם", "קורנפלור 300 גרם", "פפריקה מתוקה 30 גרם", "אבקת שום 20 גרם", "מלח 30 גרם"],
        "מנפים את הקמח והקורנפלור לקערה גדולה. מוסיפים את התבלינים והמלח ומערבבים היטב עד לצבע אחיד. שומרים בקופסה אטומה במקום יבש ומסמנים תאריך. לפני כל שימוש מנפים שוב כדי להוציא גושים שנוצרו מציפוי קודם."],
    ["בלילת השרייה", ["רוויון 1000 מ\"ל", "מלח 20 גרם", "אבקת שום 10 גרם", "פפריקה מתוקה 10 גרם"],
        "מערבבים את הרוויון עם המלח והתבלינים בגסטרו עמוק. מכניסים את הכנפיים כך שיהיו מכוסות לגמרי, מכסים ומשאירים בקירור לפחות ארבע שעות ועדיף לילה שלם. לפני הציפוי מסננים היטב."],
    ["רוטב בופלו", ["רוטב חריף 1000 מ\"ל", "חמאה 500 גרם", "דבש 100 גרם", "חומץ לבן 50 מ\"ל"],
        "ממיסים את החמאה בסיר על אש נמוכה. מוסיפים את הרוטב החריף, הדבש והחומץ ומטריפים עד שמתקבל רוטב חלק ומבריק. לא מביאים לרתיחה כדי שלא ייפרד. מחזיקים חם בבן מרי לאורך השירות."],
];
const TOP = [
    ["כנפיים בופאלו", ["כנפי עוף 2000 גרם", "תערובת קמח 200 גרם", "בלילת השרייה 400 גרם", "רוטב בופלו 300 גרם"],
        "מוציאים את הכנפיים מההשרייה, מסננים ומגלגלים בתערובת הקמח עד ציפוי מלא. מנערים עודפים. מטגנים בשמן בחום של מאה שבעים וחמש מעלות כעשר דקות עד להזהבה. מסננים, מערבבים עם הרוטב בקערה ומגישים מיד."],
    ["קלמארי מטוגן", ["קלמארי טבעות 1000 גרם", "תערובת קמח 150 גרם"],
        "מייבשים היטב את הטבעות במגבת נייר. מגלגלים בתערובת הקמח, מנערים ומטגנים בשמן חם כדקה וחצי בלבד כדי שלא יתקשה. מסננים, ממליחים קלות ומגישים עם לימון."],
];
const block = ([name, rows, method]) => `${name}\nרכיבים:\n${rows.join("\n")}\nאופן ההכנה:\n${method}\nשמירה:\nשומרים בקירור בכלי סגור עם מדבקה שעליה שם ההכנה, תאריך הייצור ושם המכין. לפני כל שירות בודקים ריח, צבע ומרקם, ומה שעבר את הזמן זורקים ורושמים בפחת.`;
export const SHORT_TEXT = [...BASE, TOP[0]].map(([name, rows]) => `${name}\n${rows.join("\n")}`).join("\n\n");
export const LONG_TEXT = ["ספר הכנות, מטבח חם", ...[...BASE, ...TOP].map(block),
    "הערות כלליות למטבח: כל הכנה מסומנת בתאריך ובשם המכין. תערובת קמח שנגע בה עוף נא לא נשמרת לקלמארי. שמן הטיגון מסונן בסוף כל משמרת ונבדק לפני השירות הבא. את רוטב הבופלו מכינים טרי לכל משמרת ואת מה שנשאר בסוף היום מקררים מיד. משרים כנפיים רק בכלי נירוסטה או פלסטיק מתאים למזון. את הקלמארי מפשירים בקירור בלבד, לעולם לא בטמפרטורת החדר."].join("\n\n\n" + "-".repeat(60) + "\n\n");

// עלויות צפויות
const FLOUR = 1000 * 0.004 + 300 * 0.009 + 30 * 0.04 + 20 * 0.045 + 30 * 0.002;
const SOAK = 1000 * 0.009 + 20 * 0.002 + 10 * 0.045 + 10 * 0.04;
const SAUCE = 1000 * 0.038 + 500 * 0.052 + 100 * 0.03 + 50 * 0.005;
export const WANT = {
    "תערובת קמח": FLOUR, "בלילת השרייה": SOAK, "רוטב בופלו": SAUCE,
    "כנפיים בופאלו": 2000 * 0.022 + FLOUR * 200 / 1380 + SOAK * 400 / 1040 + SAUCE * 300 / 1650,
    "קלמארי מטוגן": 1000 * 0.048 + FLOUR * 150 / 1380,
};

// קורא את הקובץ דרך המסך האמיתי. מחזיר אם נפתחה סקירה של כמה מתכונים או מתכון יחיד
export async function readFile(text) {
    location.hash = "recipes";
    await sleep(1500);
    const { scanRecipeFile } = await import("../js/pages/recipesPage.js");
    await scanRecipeFile(new File([text], "recipes.txt", { type: "text/plain" }), view());
    await sleep(500);
    const modal = [...document.querySelectorAll(".modal")].pop();
    if (modal?.querySelector("#rb-go")) {
        const list = [...modal.querySelectorAll("#rb-list .card")].map((c) => ({
            name: c.querySelector("b").textContent,
            rows: [...c.querySelectorAll(".rb-body .card-row")].map((r) => [...r.children].map((x) => x.textContent.trim())),
        }));
        return { kind: "batch", list };
    }
    const name = document.querySelector("#f-name")?.value;
    const rows = [...document.querySelectorAll(".item-row-inputs")].length;
    return { kind: name != null ? "single" : "error", name, rows, chars: text.length, message: name != null ? "" : modal?.textContent.trim().slice(0, 200) };
}

export async function importBatch() {
    document.querySelector("#rb-go").click();
    await sleep(3000);
    return recipeState();
}

export async function recipeState() {
    const [recipes, items, pantry] = await Promise.all([dbGetAll("recipes"), dbGetAll("recipeItems"), dbGetAll("pantryItems")]);
    return recipes.map((r) => ({
        name: r.name, status: r.status, cost: r.total_cost, want: WANT[r.name] ?? null,
        missing: (r.draft_ingredients || []).map((d) => d.name),
        items: items.filter((i) => i.recipe_id === r.id).map((i) => ({
            name: i.sub_recipe_id != null ? "📖 " + recipes.find((x) => x.id === i.sub_recipe_id)?.name : pantry.find((p) => p.id === i.pantry_item_id)?.name,
            g: i.quantity_g,
        })),
    }));
}

// פותח מתכון מהרשימה ולוחץ עריכה ושמירה, כמו טבח
export async function openAndSave(name) {
    location.hash = "home";
    await sleep(500);
    location.hash = "recipes";
    await sleep(1500);
    const find = () => [...document.querySelectorAll("#view .px-row")].find((r) => r.querySelector(".px-name")?.textContent.trim() === name);
    const opened = new Set();
    for (let k = 0; k < 20 && !find(); k++) {
        const head = [...document.querySelectorAll("#view .px-sh")].find((h) => !opened.has(h.dataset.k) && h.querySelector(".px-chev").textContent === "◂");
        if (!head) break;
        opened.add(head.dataset.k);
        head.click();
        await sleep(500);
    }
    if (!find()) return { error: "לא נמצא ברשימה" };
    find().click();
    await sleep(800);
    const edit = document.querySelector("#d-edit");
    if (!edit) return { error: "אין כפתור עריכה" };
    edit.click();
    await sleep(1500);
    const toast = [...document.querySelectorAll("body *")].filter((e) => !e.children.length && e.textContent.startsWith("חובר מתכון קיים")).map((e) => e.textContent)[0] || "";
    const rows = [...document.querySelectorAll(".item-row-inputs")].map((row) => {
        const id = row.id.replace("ing-row-", "");
        const sel = document.querySelector(`#ing-source-${id}`);
        return { pick: sel?.value ? sel.options[sel.selectedIndex].textContent.trim() : "לא נבחר", written: document.querySelector(`#ing-name-${id}`)?.value || "", qty: document.querySelector(`#ing-qty-${id}`)?.value || "" };
    });
    document.querySelector("#btn-save").click();
    await sleep(2500);
    const still = document.querySelector("#btn-save");
    if (still) { const err = [...document.querySelectorAll(".error-msg")].map((e) => e.textContent.trim()).filter(Boolean).join("; "); document.querySelector("#btn-cancel").click(); await sleep(500); return { toast, rows, error: "לא נשמר " + err }; }
    return { toast, rows };
}

export async function dishesAndPrep() {
    const recipes = await dbGetAll("recipes");
    const get = (n) => recipes.find((r) => r.name === n);
    const wings = get("כנפיים בופאלו"), cala = get("קלמארי מטוגן"), flour = get("תערובת קמח");
    if (!wings || !cala || !flour) return { error: "חסר מתכון" };
    const out = { dishes: [] };
    const entries = [];
    for (const [rec, portion, sell, qty] of [[wings, 2900 / 8, 52, 40], [cala, 1150 / 4, 58, 20]]) {
        const id = await saveDish(null, { name: `מנת ${rec.name}`, selling_price: sell, vat_pct: 18, items: [{ source_type: "recipe", source_id: rec.id, quantity_g: portion }] });
        const d = await dbGet("dishes", id);
        out.dishes.push({ name: d.name, cost: d.total_cost, pct: d.food_cost_pct });
        entries.push({ source_type: "dish", source_id: id, quantity: qty });
    }
    const plan = planPrep(entries, await loadSalesCtx(), 0);
    out.prep = Object.entries(plan.subRecipes).map(([id, g]) => ({ name: recipes.find((r) => r.id === Number(id))?.name, g: Math.round(g) }));
    out.pantry = Object.entries(plan.pantry).length;
    return out;
}
