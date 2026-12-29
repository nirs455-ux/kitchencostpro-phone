// ג'ימי, בודק החישובים: מזין את ערכת הבדיקה דרך הלוגיקה של האפליקציה ומשווה לתשובות ידועות מראש.
// רץ בתוך הדפדפן, על מסד ריק. כל הספקים והמוצרים מומצאים.
import { dbPut, dbGet, dbGetAll } from "../js/db.js";
import { setSetting } from "../js/repo/settingsRepo.js";
import { addSupplier } from "../js/repo/suppliersRepo.js";
import { addPantryItem } from "../js/repo/pantryRepo.js";
import { applyScannedInvoice } from "../js/repo/scanRepo.js";
import { saveRecipe } from "../js/repo/recipesRepo.js";
import { saveDish } from "../js/repo/dishesRepo.js";
import { recalcAllCosts } from "../js/repo/recalc.js";
import { loadSalesCtx } from "../js/repo/salesRepo.js";
import { buildInventoryView, saveInventoryCounts } from "../js/repo/inventoryRepo.js";
import { dishAllergens } from "../js/dishInfo.js";
import { planPrep } from "../js/prepPlan.js";
import { exportAllData } from "../js/export.js";
import { runOps } from "./ops.js";

// ספק, שם, קטגוריה, יחידה, כמות בקבלה, מחיר נטו
const PRODUCTS = [
    ["ירקן לדוגמה", "עגבניה", "ירקניה", "weight", 24, 5.90], ["ירקן לדוגמה", "בצל יבש", "ירקניה", "weight", 10, 4.90],
    ["ירקן לדוגמה", "שום טרי", "ירקניה", "weight", 1, 9.90], ["ירקן לדוגמה", "לימון", "ירקניה", "weight", 3, 2.90],
    ["קצביה לדוגמה", "חזה עוף טרי", "קצביה", "weight", 5, 33.81], ["קצביה לדוגמה", "בשר עגל טחון", "קצביה", "weight", 4, 55.08],
    ["מחלבה לדוגמה", "שמנת מתוקה 38%", "מחלבה", "liter", 3, 25.08], ["מחלבה לדוגמה", "חמאה", "מחלבה", "weight", 2, 58.05],
    ["מחלבה לדוגמה", "פרמזן", "מחלבה", "weight", 1, 107.20], ["מחלבה לדוגמה", "ביצים L", "מחלבה", "unit", 60, 1.02],
    ["מכולת לדוגמה", "שמן זית", "יבשים", "liter", 4.5, 28.59], ["מכולת לדוגמה", "מלח שולחן", "יבשים", "weight", 2, 1.53],
    ["מכולת לדוגמה", "פסטה פנה", "יבשים", "weight", 5, 12.88], ["מכולת לדוגמה", "טחינה גולמית", "יבשים", "weight", 2, 23.90],
    ["מכולת לדוגמה", "רוטב סויה", "יבשים", "weight", 1.1, 15.41],
];

// שם, קטגוריה, תפוקה בגרם או מ"ל, ליטר, רכיבים [שם, כמות, ניצולת, חלק ביצה], עלות צפויה
const RECIPES = [
    ["רוטב עגבניות", "רטבים", 3200, true, [["עגבניה", 4000], ["בצל יבש", 600, 85], ["שמן זית", 200], ["שום טרי", 80], ["מלח שולחן", 40]], 33.63],
    ["רוטב בולונז", "רטבים", 3000, false, [["בשר עגל טחון", 1000], ["בצל יבש", 300, 85], ["שמן זית", 100], ["@רוטב עגבניות", 2000], ["מלח שולחן", 20]], 80.71],
    ["רוטב טחינה", "רטבים", 1400, true, [["טחינה גולמית", 500], ["מים", 700], ["לימון", 200, 40], ["שום טרי", 10], ["מלח שולחן", 10]], 13.51],
    ["עוף מוקפץ", "בשרים", 850, false, [["חזה עוף טרי", 1000, 90], ["רוטב סויה", 100], ["שמן זית", 50], ["שום טרי", 20]], 40.74],
    ["מיונז", "רטבים", 400, false, [["ביצים L", 66, null, "yolk"], ["שמן זית", 300], ["לימון", 30, 40], ["מלח שולחן", 5]], 11.86],
];

// שם, מחיר כולל מע"מ, רכיבים [מתכון?, שם, גרם], עלות צפויה, עלות מזון צפויה, אלרגנים צפויים
const DISHES = [
    ["פנה בולונז", 68, [[false, "פסטה פנה", 120], [true, "רוטב בולונז", 200], [false, "פרמזן", 15]], 8.53, 14.8, ["גלוטן", "חלב"]],
    ["פנה עגבניות", 54, [[false, "פסטה פנה", 120], [true, "רוטב עגבניות", 180], [false, "חמאה", 10], [false, "פרמזן", 10]], 5.09, 11.12, ["גלוטן", "חלב"]],
    ["עוף מוקפץ עם טחינה", 62, [[true, "עוף מוקפץ", 180], [true, "רוטב טחינה", 40]], 9.01, 17.15, ["שומשום", "סויה"]],
];

const STOCK = { "עגבניה": 20.533, "בצל יבש": 9.153, "שום טרי": 0.904, "לימון": 2.914, "חזה עוף טרי": 3.588, "בשר עגל טחון": 3.333, "חמאה": 1.92, "פרמזן": 0.77, "שמן זית": 4.196, "מלח שולחן": 1.95, "פסטה פנה": 2.84, "טחינה גולמית": 1.914, "רוטב סויה": 0.973 };

const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export async function runChecks() {
    const results = [];
    const check = (name, got, want, tolerance = 0.011) => {
        const ok = typeof want === "number" ? Math.abs(Number(got) - want) <= tolerance : String(got) === String(want);
        results.push({ group, name, got: typeof got === "number" ? Math.round(got * 1000) / 1000 : got, want: typeof want === "number" ? Math.round(want * 1000) / 1000 : want, ok });
    };
    let group = "בסיס";
    if ((await dbGetAll("pantryItems")).length) throw new Error("המסד לא ריק");

    await setSetting("addons", ["stock", "orders", "prep", "scan"]);
    const ids = {};
    ids["מים"] = await addPantryItem({ name: "מים", category: "יבשים", unit_type: "liter", price: 0, free: true });
    for (const [, name, category, unit_type, , price] of PRODUCTS) {
        ids[name] = await addPantryItem({ name, category, unit_type, price, ...(unit_type === "unit" ? { unit_amount: 61, egg_size: "L" } : {}) });
    }
    const suppliers = {};
    for (const s of new Set(PRODUCTS.map((p) => p[0]))) suppliers[s] = await addSupplier(s);
    const receive = (supplier, lines, date) => applyScannedInvoice({
        supplierId: suppliers[supplier], invoiceDate: date,
        items: lines.map(([name, quantity, unit_price]) => ({ name, quantity, unit_price, pantry_item_id: ids[name] })),
    });
    for (const s of Object.keys(suppliers)) await receive(s, PRODUCTS.filter((p) => p[0] === s).map((p) => [p[1], p[4], p[5]]), day(0));

    const recipes = {};
    for (const [name, category, weight, liter, items] of RECIPES) {
        recipes[name] = await saveRecipe(null, {
            name, category, final_weight: String(weight), ...(liter ? { measure: "l" } : {}),
            items: items.map(([n, g, y, egg]) => (n.startsWith("@")
                ? { sub_recipe_id: recipes[n.slice(1)], quantity_g: g }
                : { pantry_item_id: ids[n], quantity_g: g, ...(y ? { line_yield: y } : {}), ...(egg ? { egg_part: egg } : {}) })),
        });
    }
    const dishes = {};
    for (const [name, price, items] of DISHES) {
        dishes[name] = await saveDish(null, {
            name, selling_price: price, vat_pct: 18,
            items: items.map(([isRecipe, n, g]) => ({ source_type: isRecipe ? "recipe" : "pantry", source_id: isRecipe ? recipes[n] : ids[n], quantity_g: g })),
        });
    }

    for (const [name, , , , , want] of RECIPES) check(`עלות מתכון ${name}`, (await dbGet("recipes", recipes[name])).total_cost, want);
    const ctx = await loadSalesCtx();
    for (const [name, , items, cost, pct, allergens] of DISHES) {
        const dish = await dbGet("dishes", dishes[name]);
        check(`עלות מנה ${name}`, dish.total_cost, cost);
        check(`עלות מזון באחוזים ${name}`, dish.food_cost_pct, pct, 0.05);
        const a = dishAllergens(items.map(([isRecipe, n]) => ({ source_type: isRecipe ? "recipe" : "pantry", source_id: isRecipe ? recipes[n] : ids[n] })), ctx);
        check(`אלרגנים ${name}`, [...a.labels].sort().join(", "), [...allergens].sort().join(", "));
    }

    // מלאי: ספירת פתיחה 0, הקבלות, ואז מכירות
    await saveInventoryCounts(day(-1), Object.values(ids).map((id) => ({ pantry_item_id: id, counted_quantity: 0 })));
    for (const [name, quantity] of [["פנה בולונז", 10], ["פנה עגבניות", 8], ["עוף מוקפץ עם טחינה", 6]]) {
        await dbPut("salesLines", { report_date: day(0), source_type: "dish", source_id: dishes[name], source_name: name, quantity, line_type: "sold" });
    }
    const view = await buildInventoryView();
    for (const [name, want] of Object.entries(STOCK)) check(`מלאי מוערך ${name}`, view.find((v) => v.id === ids[name])?.theoretical_quantity, want, 0.002);

    const order = planPrep([{ source_type: "dish", source_id: dishes["פנה בולונז"], quantity: 40 }], await loadSalesCtx(), 0);
    check("הזמנה ל-40 מנות, פסטה", order.pantry[ids["פסטה פנה"]], 4.8);
    check("הזמנה ל-40 מנות, פרמזן", order.pantry[ids["פרמזן"]], 0.6);

    // שינוי מחיר פתאומי: מתכונים ומנות צריכים להתעדכן
    await receive("ירקן לדוגמה", [["עגבניה", 10, 7.90]], day(0));
    await recalcAllCosts();
    check("אחרי התייקרות, רוטב עגבניות", (await dbGet("recipes", recipes["רוטב עגבניות"])).total_cost, 41.63);
    check("אחרי התייקרות, רוטב בולונז", (await dbGet("recipes", recipes["רוטב בולונז"])).total_cost, 85.71);
    check("אחרי התייקרות, פנה בולונז", (await dbGet("dishes", dishes["פנה בולונז"])).total_cost, 8.87);
    check("אחרי התייקרות, פנה עגבניות", (await dbGet("dishes", dishes["פנה עגבניות"])).total_cost, 5.54);

    await runOps((g, name, got, want, tolerance) => { group = g; check(name, got, want, tolerance); }, day);

    return { results, backup: await exportAllData({ images: false }) };
}
