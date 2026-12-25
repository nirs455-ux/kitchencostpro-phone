// לוגיקת מנות - תרגום מדויק של _resolve_dish_items / _parse_dish_payload / add_dish / update_dish / delete_dish.
import { dbGetAll, dbGet, dbPut, dbDelete, dbGetByIndex, dbDeleteWhere, dbAtomic, txReplaceChildren } from "../db.js";
import { pricePerGram, itemCost as calcItemCost, computeDishPricing, isCountItem, lacksWeight, noWeightMessage } from "../formulas.js";
import { freezeBeforeDelete } from "./salesRepo.js";
import { dishLineRow, dishLineEligible } from "../yieldKb.js";
import { dealPrices, withDeal } from "../deals.js";

export async function listDishesWithItems() {
    const dishes = await dbGetAll("dishes");
    const out = [];
    // מנה עם מתכון טיוטה: העלות חלקית (חסרים רכיבים). מחושב בכל הצגה, ולכן הסימון נעלם לבד כשהמתכון מושלם
    const drafts = new Set((await dbGetAll("recipes")).filter((r) => r.status === "draft" || lacksWeight(r)).map((r) => r.id));
    for (const d of dishes) {
        const items = await dbGetByIndex("dishItems", "dish_id", d.id);
        out.push({ ...d, items, partial: items.some((i) => i.source_type === "recipe" && drafts.has(i.source_id)) });
    }
    return out;
}

// cache (לא חובה): { pantry: Map, recipes: Map } שנטענו פעם אחת (חישוב מחדש של הכול)
export async function resolveDishItems(items, { cache = null } = {}) {
    const resolved = [];
    let totalCost = 0;
    // מחיר לאחר הנחה: נטען רק כששורה בחרה בו
    const deals = cache && cache.deals ? cache.deals : items.some((x) => x.use_deal) ? dealPrices(await dbGetAll("invoices"), await dbGetAll("invoiceItems")) : null;
    for (const it of items) {
        const sourceType = it.source_type;
        const sourceId = parseInt(it.source_id, 10);
        let qty = parseFloat(it.quantity_g);
        let yieldQty = 0;
        if (Number.isNaN(sourceId) || Number.isNaN(qty)) throw new Error("מרכיב עם נתונים לא תקינים");
        if (qty <= 0) throw new Error("כמות חייבת להיות גדולה מ-0");

        let ppg, sourceName, countLine = false, lineYield = null;
        if (sourceType === "pantry") {
            const row = cache ? cache.pantry.get(sourceId) : await dbGet("pantryItems", sourceId);
            if (!row) throw new Error("מרכיב לא נמצא בחומרי הגלם");
            const y = Number(it.line_yield);
            if (dishLineEligible(row) && y > 0 && y < 100) lineYield = y;
            ppg = pricePerGram(dishLineRow(withDeal(row, it.use_deal, deals), lineYield));
            sourceName = row.name;
            if (isCountItem(row)) countLine = true;
        } else if (sourceType === "recipe") {
            const row = cache ? cache.recipes.get(sourceId) : await dbGet("recipes", sourceId);
            if (!row) throw new Error("מתכון לא נמצא");
            ppg = row.cost_per_gram;
            sourceName = row.name;
            // שורה ביחידות: הגרמים נגזרים מהמתכון, כך ששינוי במתכון מתעדכן במנה
            if (Number(it.yield_qty) > 0 && row.yield_units > 0 && row.final_weight > 0) {
                yieldQty = Number(it.yield_qty);
                qty = (yieldQty * row.final_weight) / row.yield_units;
            }
        } else {
            throw new Error("סוג מרכיב לא תקין");
        }
        const cost = calcItemCost(ppg, qty);
        totalCost += cost;
        resolved.push({ source_type: sourceType, source_id: sourceId, source_name: sourceName, quantity_g: qty, price_per_gram: ppg, item_cost: cost, ...(yieldQty ? { yield_qty: yieldQty } : {}), ...(countLine ? { unit_count: true } : {}), ...(lineYield ? { line_yield: lineYield } : {}), ...(sourceType === "pantry" && it.use_deal ? { use_deal: true } : {}) });
    }
    return { resolved, totalCost };
}

function parseDishPayload(data) {
    const name = (data.name || "").trim();
    if (!name) throw new Error("יש להזין שם מנה");
    if (!data.items || data.items.length === 0) throw new Error("יש להוסיף לפחות מרכיב אחד");
    const sellingPrice = parseFloat(data.selling_price);
    if (Number.isNaN(sellingPrice) || sellingPrice <= 0) throw new Error("יש להזין מחיר מכירה תקין");
    if (sellingPrice > 1000000) throw new Error("מחיר המכירה גבוה מדי - בדוק שלא הוזן מספר שגוי");
    let vatPct = parseFloat(data.vat_pct);
    if (Number.isNaN(vatPct)) vatPct = 0;
    if (vatPct < 0 || vatPct > 100) throw new Error("מע\"מ חייב להיות בין 0 ל-100");
    let targetProfitPct = data.target_profit_pct === "" || data.target_profit_pct == null ? null : parseFloat(data.target_profit_pct);
    if (Number.isNaN(targetProfitPct)) targetProfitPct = null;
    let multiplier = data.multiplier === "" || data.multiplier == null ? null : parseFloat(data.multiplier);
    if (Number.isNaN(multiplier)) multiplier = null;
    return { name, items: data.items, selling_price: sellingPrice, vat_pct: vatPct, target_profit_pct: targetProfitPct, multiplier };
}

export async function saveDish(existingId, data) {
    const clean = parseDishPayload(data);
    {
        const key = clean.name.toLowerCase();
        const prevName = existingId ? String(((await dbGet("dishes", existingId)) || {}).name || "").trim().toLowerCase() : null;
        const clash = prevName === key ? null : (await dbGetAll("dishes")).find((d) => d.id !== existingId && String(d.name || "").trim().toLowerCase() === key);
        if (clash) throw new Error("כבר קיימת מנה בשם הזה. יש לשנות את השם או לערוך את הקיימת.");
    }
    for (const it of clean.items) {
        if (it.source_type !== "recipe") continue;
        const r = await dbGet("recipes", parseInt(it.source_id, 10));
        if (lacksWeight(r)) throw new Error(noWeightMessage(r.name));
    }
    const { resolved, totalCost } = await resolveDishItems(clean.items);
    const pricing = computeDishPricing(totalCost, clean.selling_price, clean.vat_pct);

    const dishRow = {
        name: clean.name, vat_pct: clean.vat_pct, target_profit_pct: clean.target_profit_pct,
        multiplier: clean.multiplier, selling_price: clean.selling_price, ...pricing,
        cost_at_save: totalCost, // להשוואה: "העלות עלתה מאז השמירה האחרונה"
    };
    // שמירה שלא שולחת קטגוריה (עדכון מחיר) משאירה את הקיימת
    const category = data.category !== undefined ? String(data.category).trim() : existingId ? (((await dbGet("dishes", existingId)) || {}).category || "") : "";
    if (category) dishRow.category = category;
    let dishId = existingId;
    if (existingId) dishRow.id = existingId;
    // המנה והרכיבים נשמרים בטרנזקציה אחת: קריסה באמצע לא משאירה מנה בלי רכיבים
    await dbAtomic(["dishes", "dishItems"], (t) => {
        if (existingId) {
            t.objectStore("dishes").put(dishRow);
            txReplaceChildren(t, "dishItems", "dish_id", existingId, resolved.map((it) => ({ ...it, dish_id: existingId })));
        } else {
            const req = t.objectStore("dishes").put(dishRow);
            req.onsuccess = () => { dishId = req.result; for (const it of resolved) t.objectStore("dishItems").put({ ...it, dish_id: dishId }); };
        }
    });
    return dishId;
}

export async function deleteDish(id) {
    await freezeBeforeDelete({ dishId: id }); // מכירות שכבר דווחו ממשיכות להוריד מלאי ולהיספר בהכנסה
    await dbDeleteWhere("dishItems", "dish_id", id);
    await dbDelete("dishes", id);
}
