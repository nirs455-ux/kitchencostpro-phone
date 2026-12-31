// שלושה מתכונים מורכבים עם חלקים: זיהוי כמה מתכונים בקובץ קצר ובצילום, ייבוא, ופירוק להכנות.
import { dbGetAll } from "../js/db.js";
import { addPantryItem } from "../js/repo/pantryRepo.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = () => document.querySelector("#view");

// מוצר: מחיר לק"ג או לליטר
const PRICE = {
    "בקר טחון": 62, "שומן בקר": 24, "מלח": 2, "פלפל שחור": 70, "מיונז": 18, "קטשופ": 12, "חרדל": 22, "מלפפון חמוץ": 16, "לחמניות": 20, "חסה": 14, "עגבניות": 6,
    "חזה עוף": 36, "שמן זית": 34, "שום": 28, "קמח לבן": 4, "פירורי לחם": 14, "שומשום": 30,
    "מסקרפונה": 58, "שמנת מתוקה": 26, "סוכר": 4.5, "קפה טחון": 90, "ליקר קפה": 85, "בישקוטים": 42, "אבקת קקאו": 55,
    "טחינה": 24, "מיץ לימון": 18,
};

// [שם, [[כותרת חלק או "", [[מרכיב, כמות, יחידה]]]], הוראות]
const RECIPES = [
    ["המבורגר הבית", [
        ["לקציצה", [["בקר טחון", 1000, "גרם"], ["שומן בקר", 200, "גרם"], ["מלח", 18, "גרם"], ["פלפל שחור", 5, "גרם"]]],
        ["לרוטב הבית", [["מיונז", 300, "גרם"], ["קטשופ", 100, "גרם"], ["חרדל", 40, "גרם"], ["מלפפון חמוץ", 80, "גרם"]]],
        ["להגשה", [["לחמניות", 600, "גרם"], ["חסה", 100, "גרם"], ["עגבניות", 200, "גרם"]]],
    ], "מערבבים את חומרי הקציצה ויוצרים קציצות. מערבבים את חומרי הרוטב. צולים, ומרכיבים בלחמניה."],
    ["שניצל עוף", [
        ["", [["חזה עוף", 1500, "גרם"]]],
        ["למרינדה", [["חרדל", 50, "גרם"], ["שמן זית", 60, "מ\"ל"], ["שום", 15, "גרם"], ["מלח", 12, "גרם"]]],
        ["לציפוי", [["קמח לבן", 200, "גרם"], ["פירורי לחם", 400, "גרם"], ["שומשום", 80, "גרם"]]],
    ], "משרים את העוף במרינדה שעתיים, מצפים ומטגנים."],
    ["טירמיסו", [
        ["לקרם", [["מסקרפונה", 500, "גרם"], ["שמנת מתוקה", 400, "מ\"ל"], ["סוכר", 120, "גרם"]]],
        ["לסירופ הקפה", [["קפה טחון", 40, "גרם"], ["סוכר", 60, "גרם"], ["ליקר קפה", 80, "מ\"ל"]]],
        ["להרכבה", [["בישקוטים", 400, "גרם"], ["אבקת קקאו", 20, "גרם"]]],
    ], "מקציפים את הקרם. מבשלים סירופ. טובלים את הבישקוטים, מרכיבים בשכבות ומפזרים קקאו."],
];
export const FILE_TEXT = RECIPES.map(([name, parts, method]) => `${name}\n` + parts.map(([title, rows]) => (title ? title + ":\n" : "") + rows.map((r) => r.join(" ")).join("\n")).join("\n") + `\nאופן ההכנה: ${method}`).join("\n\n\n");

const PHOTO = [["טחינה ירוקה", "טחינה 300 גרם", "מיץ לימון 80 מ\"ל", "שום 10 גרם", "מלח 8 גרם"], ["ויניגרט חרדל", "שמן זית 300 מ\"ל", "חרדל 60 גרם", "מיץ לימון 90 מ\"ל", "מלח 6 גרם"]];

export async function setup() {
    for (const [name, price] of Object.entries(PRICE)) await addPantryItem({ name, category: "יבשים", unit_type: ["שמן זית", "שמנת מתוקה", "ליקר קפה", "מיץ לימון"].includes(name) ? "liter" : "weight", price, no_yield_est: true });
    return Object.keys(PRICE).length;
}

async function upload(file) {
    location.hash = "home";
    await sleep(500);
    location.hash = "recipes";
    await sleep(1500);
    const { scanRecipeFile } = await import("../js/pages/recipesPage.js");
    await scanRecipeFile(file, view());
    await sleep(500);
    const modal = [...document.querySelectorAll(".modal")].pop();
    if (!modal?.querySelector("#rb-go")) return { kind: document.querySelector("#f-name") ? "single " + document.querySelector("#f-name").value : "error " + modal?.textContent.trim().slice(0, 200) };
    return { kind: "batch", list: [...modal.querySelectorAll("#rb-list .card")].map((c) => ({ name: c.querySelector("b").textContent, rows: c.querySelectorAll(".rb-body .card-row").length, notFound: [...c.querySelectorAll(".rb-body .card-row")].filter((r) => r.textContent.includes("לא נמצא")).map((r) => r.children[0].textContent) })) };
}

export async function photo() {
    const c = document.createElement("canvas"); c.width = 900; c.height = 720;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, 900, 720); x.fillStyle = "#111"; x.direction = "rtl"; x.textAlign = "right";
    let y = 70;
    for (const [name, ...rows] of PHOTO) { x.font = "bold 36px sans-serif"; x.fillText(name, 850, y); y += 50; x.font = "28px sans-serif"; for (const r of rows) { x.fillText(r, 850, y); y += 42; } y += 50; }
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
    const out = await upload(new File([blob], "recipes.jpg", { type: "image/jpeg" }));
    document.querySelector("#rb-cancel")?.click();
    return out;
}

export async function textFile() {
    return { chars: FILE_TEXT.length, ...(await upload(new File([FILE_TEXT], "recipes.txt", { type: "text/plain" }))) };
}

export async function state() {
    const [recipes, items, pantry] = await Promise.all([dbGetAll("recipes"), dbGetAll("recipeItems"), dbGetAll("pantryItems")]);
    return recipes.map((r) => ({
        name: r.name, status: r.status, cost: r.total_cost, grams: r.final_weight, missing: (r.draft_ingredients || []).map((d) => d.name), sections: (r.sections || []).length,
        items: items.filter((i) => i.recipe_id === r.id).map((i) => (i.sub_recipe_id != null ? "📖 " + recipes.find((s) => s.id === i.sub_recipe_id)?.name : pantry.find((p) => p.id === i.pantry_item_id)?.name) + " " + i.quantity_g),
    }));
}

export async function importBatch() {
    const go = document.querySelector("#rb-go");
    if (!go) return { error: "אין מסך ייבוא" };
    go.click();
    await sleep(3000);
    return state();
}

export async function split(name) {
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
    const btn = document.querySelector("#d-split");
    if (!btn) return { error: "אין כפתור פירוק" };
    btn.click();
    for (let k = 0; k < 60 && !document.querySelector("#sp-go"); k++) await sleep(1000);
    const go = document.querySelector("#sp-go");
    if (!go) return { error: "לא הוצעו חלקים" };
    const parts = [...document.querySelectorAll(".sp-part")].map((c) => ({ name: c.querySelector(".sp-name").value, rows: [...c.querySelectorAll(".card-row span:first-child")].map((s) => s.textContent) }));
    go.click();
    await sleep(3000);
    const err = document.querySelector("#sp-err")?.textContent || "";
    document.querySelector("#d-close")?.click();
    return { parts, error: err };
}
