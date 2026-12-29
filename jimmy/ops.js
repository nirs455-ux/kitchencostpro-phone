// ג'ימי, תפעול מסעדה: ממשיך מאותם נתונים של checks.js. שישה מתכונים, מיז אן פלאס, מכירות, פחת, ספירה, דוח חודשי והזמנות.
// התשובות הצפויות מחושבות כאן בחשבון פשוט, בלי הנוסחאות של האפליקציה.
import { dbGet, dbGetAll } from "../js/db.js";
import { addPantryItem } from "../js/repo/pantryRepo.js";
import { saveRecipe } from "../js/repo/recipesRepo.js";
import { saveDish } from "../js/repo/dishesRepo.js";
import { applyScannedInvoice } from "../js/repo/scanRepo.js";
import { addSupplier } from "../js/repo/suppliersRepo.js";
import { addPrepLine, addSalesReport, loadStockReport, loadSalesCtx } from "../js/repo/salesRepo.js";
import { buildInventoryView, saveInventoryCounts } from "../js/repo/inventoryRepo.js";
import { buildMiseStock, saveMiseCount } from "../js/repo/miseRepo.js";
import { addWaste } from "../js/repo/wasteRepo.js";
import { setSupplierContact, suggestOrderLines, recordOrder, dueOrders } from "../js/repo/ordersRepo.js";
import { planPrep } from "../js/prepPlan.js";
import { partGrams } from "../js/eggs.js";
import { smartMatch } from "../js/nameMatch.js";

// שם, יחידה, מחיר לק"ג או לליטר. null = מוצר שכבר קיים
const GOODS = [
    ["כתף חזיר", "weight", 38], ["אננס", "weight", 12], ["מחית אצ'יוטה", "weight", 60], ["בצל לבן", "weight", 5], ["כוסברה", "weight", 30], ["טורטיות תירס", "weight", 22],
    ["אטריות ראמן", "weight", 18], ["ציר עוף", "liter", 8], ["רוטב סויה יפני", "liter", 24], ["שמן שומשום", "liter", 45], ["בצל ירוק", "weight", 20],
    ["פרגית עוף", "weight", 42], ["חלב קוקוס", "liter", 16], ["מחית קארי מסמן", "weight", 55], ["רוטב דגים", "liter", 28], ["בוטנים קלויים", "weight", 32], ["תפוח אדמה", "weight", 4],
    ["ספגטי", "weight", 9], ["פקורינו רומאנו", "weight", 120], ["פלפל שחור", "weight", 70],
    ["פילה קוד", "weight", 68], ["קמח לבן", "weight", 4], ["בירה לבנה", "liter", 14], ["שמן טיגון", "liter", 9],
    ["בורגול דק", "weight", 8], ["פטרוזיליה", "weight", 25], ["עגבניות טריות", "weight", 6], ["טחינה", "weight", 24], ["מיץ לימון", "liter", 18],
];
// שם המתכון, מחיר מנה כולל מע"מ, רכיבים [מוצר, כמות בגרם או מ"ל]
const BOOK = [
    ["טאקוס אל פסטור", 62, [["כתף חזיר", 600], ["אננס", 150], ["מחית אצ'יוטה", 40], ["בצל לבן", 80], ["כוסברה", 20], ["טורטיות תירס", 360]]],
    ["ראמן טונקוטסו", 58, [["אטריות ראמן", 520], ["ציר עוף", 1600], ["רוטב סויה יפני", 80], ["שמן שומשום", 20], ["@ביצים", 4], ["בצל ירוק", 40]]],
    ["קארי מסמן", 64, [["פרגית עוף", 600], ["חלב קוקוס", 400], ["מחית קארי מסמן", 60], ["רוטב דגים", 30], ["בוטנים קלויים", 40], ["תפוח אדמה", 300]]],
    ["קאצ'ו א פפה", 52, [["ספגטי", 400], ["פקורינו רומאנו", 160], ["פלפל שחור", 12], ["חמאה", 40]]],
    ["פיש אנד צ'יפס", 68, [["פילה קוד", 640], ["קמח לבן", 200], ["בירה לבנה", 250], ["תפוח אדמה", 800], ["שמן טיגון", 120]]],
    ["טאבולה", 38, [["בורגול דק", 150], ["פטרוזיליה", 120], ["עגבניות טריות", 300], ["טחינה", 80], ["מיץ לימון", 60]]],
];
// כפי שכתוב בקבצים, מול המוצר שטבח היה בוחר
const WRITTEN = [
    ["חמאה קרה", "חמאה"], ["ביצים רכות", "ביצים L"], ["בוטנים קלויים קצוצים", "בוטנים"], ["שמן שומשום קלוי", "שמן שומשום"], ["רוטב סויה יפני", "רוטב סויה"],
    ["טחינה גולמית", "טחינה"], ["בצל לבן קצוץ", "בצל"], ["קמח לבן", "קמח"], ["תפוח אדמה לצ'יפס", "תפוח אדמה"], ["תפוח אדמה קלוף וחתוך", "תפוח אדמה"],
    ["עגבניות חתוכות לקוביות", "עגבניות"], ["פטרוזיליה טרייה", "פטרוזיליה"], ["אננס טרי קלוף", "אננס"], ["פלפל שחור גרוס טרי", "פלפל שחור"], ["ספגטי יבש", "ספגטי"], ["כוסברה טרייה", "כוסברה"],
];

export async function runOps(check, day) {
    const pantry = await dbGetAll("pantryItems");
    const idOf = (n) => pantry.find((p) => p.name === n)?.id;
    const price = { "חמאה": 58.05 };
    const ids = { "חמאה": idOf("חמאה"), "@ביצים": idOf("ביצים L") };
    for (const [name, unit_type, p] of GOODS) {
        ids[name] = await addPantryItem({ name, category: "יבשים", unit_type, price: p, no_yield_est: true });
        price[name] = p;
    }
    await saveInventoryCounts(day(-1), GOODS.map(([name]) => ({ pantry_item_id: ids[name], counted_quantity: 0 }))); // ספירת פתיחה לדוח החודשי
    const supplier = await addSupplier("ספק ערכת המתכונים");
    await applyScannedInvoice({ supplierId: supplier, invoiceDate: day(0), items: GOODS.map(([name, , p]) => ({ name, quantity: 10, unit_price: p, pantry_item_id: ids[name] })) });

    // ---- עלות מתכון ועלות מנה ----
    const recipes = {}, dishes = {}, portion = {};
    for (const [name, sell, rows] of BOOK) {
        let cost = 0, grams = 0;
        const items = rows.map(([n, q]) => {
            if (n === "@ביצים") { cost += q * 1.02; grams += q * partGrams("L", "whole"); return { pantry_item_id: ids[n], quantity_g: q * partGrams("L", "whole"), egg_part: "whole", egg_unit: "unit" }; }
            cost += (q / 1000) * price[n]; grams += q;
            return { pantry_item_id: ids[n], quantity_g: q };
        });
        recipes[name] = await saveRecipe(null, { name, category: "עיקריות", final_weight: String(grams), items });
        portion[name] = grams / 4;
        dishes[name] = await saveDish(null, { name: `מנת ${name}`, selling_price: sell, vat_pct: 18, items: [{ source_type: "recipe", source_id: recipes[name], quantity_g: grams / 4 }] });
        check("עלות", `עלות מתכון ${name}`, (await dbGet("recipes", recipes[name])).total_cost, cost, 0.03);
        const dish = await dbGet("dishes", dishes[name]);
        check("עלות", `עלות מנה ${name}`, dish.total_cost, cost / 4, 0.03);
        check("עלות", `פודקוסט ${name}`, dish.food_cost_pct, (cost / 4) / (sell / 1.18) * 100, 0.2);
    }

    const stock = async (name) => (await buildInventoryView()).find((v) => v.id === ids[name]).theoretical_quantity;
    const mise = async () => (await buildMiseStock()).find((r) => r.id === recipes["טאבולה"])?.grams ?? 0;

    // ---- מיז אן פלאס ומלאי מוכן ----
    const tom0 = await stock("עגבניות טריות"), bul0 = await stock("בורגול דק");
    await addPrepLine(recipes["טאבולה"], 1420, day(0));
    check("מיז אן פלאס", "אחרי הכנה: מוכן בגרם", await mise(), 1420);
    check("מיז אן פלאס", "אחרי הכנה: עגבניות ירדו", tom0 - (await stock("עגבניות טריות")), 0.6, 0.002);
    check("מיז אן פלאס", "אחרי הכנה: בורגול ירד", bul0 - (await stock("בורגול דק")), 0.3, 0.002);
    const tom1 = await stock("עגבניות טריות");
    await addSalesReport(day(0), [{ source_type: "dish", source_id: dishes["טאבולה"], quantity: 4, line_type: "sold" }]);
    check("מיז אן פלאס", "אחרי מכירת 4 מנות: מוכן בגרם", await mise(), 710);
    check("מיז אן פלאס", "מכירה מהמוכן לא מורידה שוב חומר גלם", tom1 - (await stock("עגבניות טריות")), 0, 0.002);
    await addWaste({ source_type: "recipe", source_id: recipes["טאבולה"], qty: 100, unit: "g", reason: "spoiled", date: day(0) });
    check("מיז אן פלאס", "פחת מהמוכן", await mise(), 610);
    await saveMiseCount({ [recipes["טאבולה"]]: 500 });
    check("מיז אן פלאס", "תיקון ספירה של המוכן", await mise(), 500);

    // ---- מכירות ופחת ----
    const spa0 = await stock("ספגטי");
    await addSalesReport(day(0), [{ source_type: "dish", source_id: dishes["קאצ'ו א פפה"], quantity: 2, line_type: "staff_meal" }]);
    check("מכירות ופחת", "ארוחת צוות יורדת מהמלאי", spa0 - (await stock("ספגטי")), 0.2, 0.002);
    await addSalesReport(day(0), [{ source_type: "dish", source_id: dishes["קאצ'ו א פפה"], quantity: 5, line_type: "cancelled_returned" }]);
    check("מכירות ופחת", "ביטול שחזר למלאי לא מוריד", spa0 - (await stock("ספגטי")), 0.2, 0.002);
    const bul1 = await stock("בורגול דק");
    const wid = await addWaste({ source_type: "pantry", source_id: ids["בורגול דק"], qty: 1, unit: "kg", reason: "expired", date: day(0) });
    check("מכירות ופחת", "עלות פחת של קילו בורגול", (await dbGet("wasteLogs", wid)).cost, 8);
    check("מכירות ופחת", "פחת יורד מהמלאי", bul1 - (await stock("בורגול דק")), 1, 0.002);

    // ---- ספירה ודוח חודשי ----
    const expected = await stock("בורגול דק");
    await saveInventoryCounts(day(0), [{ pantry_item_id: ids["בורגול דק"], counted_quantity: expected - 0.5 }]);
    check("ספירה ודוח חודשי", "אחרי ספירה המלאי שווה למה שנספר", await stock("בורגול דק"), expected - 0.5, 0.002);
    const rep = await loadStockReport(day(0).slice(0, 7));
    const row = rep.rows.find((r) => r.id === ids["בורגול דק"]);
    check("ספירה ודוח חודשי", "חוסר בבורגול", row?.gap, -0.5, 0.002);
    check("ספירה ודוח חודשי", "שווי החוסר", row?.value, -4);
    const bought = (await dbGetAll("invoiceItems")).reduce((n, i) => n + Number(i.quantity) * Number(i.unit_price), 0);
    check("ספירה ודוח חודשי", "סך הקניות בחודש", rep.totals.purchases, bought, 0.1);
    const revenue = (10 * 68 + 8 * 54 + 6 * 62 + 4 * 38) / 1.18;
    check("ספירה ודוח חודשי", "הכנסות בחודש לפני מע\"מ", rep.totals.revenue, revenue, 0.2);

    // ---- הזמנות לספקים ----
    const veg = (await dbGetAll("suppliers")).find((s) => s.name === "ירקן לדוגמה").id;
    const line = (await suggestOrderLines(veg)).find((l) => l.name === "עגבניה");
    check("הזמנות", "הצעת הזמנה מהחשבוניות כוללת עגבניה", line ? "כן" : "לא", "כן");
    await setSupplierContact(veg, { phone: "", email: "", days: [new Date().getDay()], cutoff: "" });
    check("הזמנות", "תזכורת הזמנה ביום החלוקה", (await dueOrders()).today.some((d) => d.supplier.id === veg) ? "כן" : "לא", "כן");
    await recordOrder(veg, { lines: [{ name: "עגבניה", qty: "10", unit: 'ק"ג', pantry_item_id: idOf("עגבניה") }], note: "", via: "whatsapp" });
    check("הזמנות", "אחרי שליחה אין תזכורת", (await dueOrders()).today.some((d) => d.supplier.id === veg) ? "כן" : "לא", "לא");
    const plan = planPrep([{ source_type: "dish", source_id: (await dbGetAll("dishes")).find((d) => d.name === "פנה בולונז").id, quantity: 40 }], await loadSalesCtx(), 10);
    check("הזמנות", "40 מנות עם 10 אחוז ביטחון, פסטה", plan.pantry[idOf("פסטה פנה")], 5.28, 0.002);

    // ---- שיוך כפי שכתוב בקבצים שלך ----
    const names = ["חמאה", "ביצים L", "בוטנים", "שמן שומשום", "רוטב סויה", "טחינה", "בצל", "קמח", "תפוח אדמה", "עגבניות", "פטרוזיליה", "אננס", "פלפל שחור", "ספגטי", "כוסברה", "עגבניות מרוסקות", "חלב"];
    const list = names.map((name, id) => ({ id, name }));
    for (const [written, want] of WRITTEN) check("שיוך מהקבצים", `${written} אל ${want}`, smartMatch(written, list)?.item.name || "לא שויך", want);
}
