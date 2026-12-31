// סריקת חשבונית - קריאה ישירה ל-Gemini מהדפדפן (אין שרת שמסתיר את המפתח - ראה הגדרות).
// תרגום מדויק של /api/scan-invoice ו-/api/scan-invoice/apply מ-main.py.
import { dbGetAll, dbGet, dbPut } from "../db.js";
import { geminiFetch } from "./gemini.js";
import { estimateYield } from "../yieldKb.js";
import { percentOnlyAsk, matchPantryName, sameWords, conflicts, safePair, learnedPair, findSameNew, normName, suggestPantry, isLookalikeFix, fixKey, findSupplierId, dictDifferent, dictSame, dictAsk, otherKind } from "../scanMatch.js";
import { CATEGORY_GROUPS, UNIT_TYPES } from "../constants.js";
import { saveInvoice, validateInvoicePayload, invoiceNo } from "./suppliersRepo.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { compressImage } from "../imageUtil.js";
import { prepareParts } from "../filePrep.js";
import { buildBasePrompt, parseBaseAnswer } from "../bakers.js";
import { NON_FOOD_CATEGORIES } from "../constants.js";
import { recipeScanPrompt, buildRecipeDraft, finalWeightFromText } from "../recipeParse.js";
import { readFileContent } from "../fileText.js";
import { TITLES_PROMPT, batchPrompt, parseTitles, chunkTitles, parseBatch, BATCH_SIZE } from "../recipesBatch.js";
import { splitPrompt, parseSplit } from "../splitParts.js";
import { getRecipeCategories } from "./recipeCategories.js";
import { invoicePromptWithPantry, DOC_KIND_PROMPT, mergeDiscountLines, computeStockFactor, toFloat, cleanVatTotals, detectDeposit, depositFromKind, parseUnplaced, parsePageInfo, applyNetTotals, totalsReference } from "../invoiceParse.js";
import { LABEL_SCAN_PROMPT, parseLabelAnswer } from "../labelParse.js";
import { COUNT_SCAN_PROMPT } from "../countAssist.js";
import { THAW_SCAN_PROMPT, parseThawAnswer } from "../thaw.js";
import { nextSupplierPrice, knownSupplierIds } from "../supplierPrices.js";
import { translateForeignNames } from "./nameTranslateRepo.js";
import { withEggSize } from "../nameTranslate.js";
export { withEggSize };

function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// עוזר AI מחזיר 503 עם סיבה: agent_unavailable (מפתח/קרדיטים) או agent_off (מתג כיבוי). מחזיר true אם זו בעיה בצד הבעלים.
async function agentDown(response) {
    if (response.status !== 503) return false;
    try { const j = await response.clone().json(); return j && (j.error === "agent_unavailable" || j.error === "agent_off"); } catch (e) { return false; }
}
const AGENT_DOWN_MSG = "עוזר AI לא זמין כרגע, ייתכן שהקרדיטים נגמרו. זה לא קשור אליך: אפשר לשמור את התמונה לעיבוד מאוחר ולנסות שוב בהמשך.";

// שגיאת פענוח של תשובת Gemini -> הודעה ברורה (תשובה ריקה/חסומה או טקסט שאינו JSON)
function unreadableMessage(e) {
    if (e instanceof TypeError) return "עוזר AI לא החזיר תשובה, ייתכן שהתמונה לא ברורה או נחסמה. יש לנסות לצלם שוב.";
    return "קריאת התוכן נכשלה. יש לנסות לצלם שוב, ישר ובאור טוב.";
}

// ניצולת מוערכת לפי שם (גזר, אבטיח...) למוצר חדש שנוצר מחשבונית. נשמר yield_est; עיבוד אמיתי דורס
const estYieldFields = (name, unitType, frozen) => {
    const est = null; // ניצולת ידנית בלבד: אין הערכה אוטומטית
    return est ? { yield_pct: est, yield_est: true } : {};
};

// שם הספק זהה לשם הלקוח = ה-AI לקח את הלקוח ("לכבוד") בטעות: לא מציעים אותו כספק
const sameName = (a, b) => { const n = (x) => String(x || "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase(); return !!n(a) && !!n(b) && (n(a) === n(b) || n(a).includes(n(b)) || n(b).includes(n(a))); };

// ה-AI לא בטוח אם זה אותו מוצר: שואלים את המשתמש כן או לא
function askAbout(maybe, pantryRows) {
    const r = maybe ? pantryRows.find((x) => !x.parent_id && normName(x.name) === normName(maybe)) : null;
    return r ? { id: r.id, name: r.name, price: r.price, category: r.category, unit_type: r.unit_type } : null;
}

export async function scanInvoiceImage(apiKey, file, onRetry) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    // הכנת הקובץ: תמונה (מכווצת) / PDF נשלחים כמו שהם; Word / Excel / טקסט וכו' - חילוץ טקסט
    const prepared = await prepareParts(file, "תוכן החשבונית", { maxSide: 2400, quality: 0.88 }); // טבלה בהדפסה קטנה: רזולוציה גבוהה

    // Gemini לפעמים עמוס (503/429): ניסיון חוזר קצר, ואז מודל גיבוי (js/repo/gemini.js). בלי לבקש מהמשתמש לצלם מחדש.
    let response;
    try {
        const pantryAll = (await dbGetAll("pantryItems")).filter((r) => !r.parent_id);
        response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: invoicePromptWithPantry(pantryAll.map((r) => r.name), (await dbGetAll("suppliers")).filter((s) => !s.deleted_at).map((s) => s.name)) + DOC_KIND_PROMPT }, ...prepared.parts] }] }, {
            fast: false, // חשבוניות: חשיבה מופעלת לדיוק בטבלאות (לא מצב מהיר)
            onRetry: (i) => { if (onRetry) onRetry(i.attempt, 3, i.model); },
        });
    } catch (e) {
        const err = new Error("אין חיבור לאינטרנט או שהשרת לא זמין. אפשר לנסות שוב, או לשמור את התמונה לעיבוד מאוחר.");
        err.queueable = true;
        throw err;
    }
    if (!response.ok) {
        const code = response.status;
        if (await agentDown(response)) { const err = new Error(AGENT_DOWN_MSG); err.queueable = true; throw err; }
        if (code === 503 || code === 429 || code === 500 || code === 502 || code === 504) {
            const err = new Error("שרת הקריאה של Google עמוס כרגע, זה זמני, לא קשור לאפליקציה. ניסינו כמה פעמים. אפשר לנסות שוב, או לשמור את התמונה לעיבוד מאוחר.");
            err.queueable = true;
            throw err;
        }
        if (code === 402) throw new Error("הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר.");
        if (code === 413) throw new Error("הקובץ גדול מדי לסריקה. יש לצלם שוב בגודל קטן יותר, או לשלוח רק חלק מהעמודים.");
        if (code === 400 || code === 403) throw new Error("מפתח ה-API לא תקין או חסרות הרשאות. יש לבדוק את המפתח בהגדרות.");
        const text = await response.text();
        throw new Error(`שגיאה מהשרת ${code}: ${text.slice(0, 120)}`);
    }
    const result = await response.json();
    let parsed;
    try {
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) {
            text = text.split("```")[1];
            if (text.startsWith("json")) text = text.slice(4);
        }
        parsed = JSON.parse(text.trim());
    } catch (e) {
        throw new Error(unreadableMessage(e));
    }

    if (!file.forceInvoice && (parsed.doc_kind === "recipe" || parsed.doc_kind === "other")) {
        const err = new Error(parsed.doc_kind === "recipe"
            ? "המסמך נראה כמו מתכון ולא חשבונית. מתכון מעלים בלשונית מתכונים."
            : "המסמך לא נראה כמו חשבונית.");
        err.notInvoice = true;
        throw err;
    }

    const pantryRows = (await dbGetAll("pantryItems")).filter((r) => !r.parent_id);
    const items = mergeDiscountLines(parsed.items || []);
    applyNetTotals(items, totalsReference(cleanVatTotals(parsed.totals), toFloat(parsed.invoice_total)), parseUnplaced(parsed.unplaced_amounts));
    const skippedLines = items.skipped || 0;
    await translateForeignNames(apiKey, items); // שם בשפה אחרת: מתורגם לשפת השימוש לפני ההתאמה למזווה
    const enrichedItems = [];
    // תיקוני קריאה של הספק הזה (נלמדים רק מתיקון של המשתמש)
    const fixes = (await getSetting("scan_fixes")) || {};
    const readSupplierId = findSupplierId((await dbGetAll("suppliers")).filter((s) => !s.deleted_at), (await getSetting("supplier_aliases")) || {}, parsed.supplier_name, parsed.supplier_match);
    // כינויים שנלמדו מסריקות קודמות: שם בקבלה -> מוצר חומרי גלם שהמשתמש בחר
    const aliases = (await getSetting("scan_aliases")) || {};
    // אריזה/ארגז אחרונים שנרשמו לכל מוצר - כדי שקנייה חוזרת לא תדרוש הזנה מחדש
    const lastFactor = new Map();
    const lastSupplier = new Map(); // הספק של החשבונית האחרונה לכל מוצר (לשאלת "ספק נוסף")
    const maxQty = new Map(); // הכמות הגדולה ביותר שנקנתה בעבר מכל מוצר (לאזהרת כמות חריגה)
    {
        const invList = (await dbGetAll("invoices")).filter((i) => !i.deleted_at);
        const invDates = Object.fromEntries(invList.map((i) => [i.id, i.invoice_date || ""]));
        const invSupplier = Object.fromEntries(invList.map((i) => [i.id, i.supplier_id]));
        const lastDate = new Map();
        for (const li of await dbGetAll("invoiceItems")) {
            if (!li.pantry_item_id) continue;
            if (!(li.invoice_id in invDates)) continue;
            if (Number(li.quantity) > (maxQty.get(li.pantry_item_id) || 0)) maxQty.set(li.pantry_item_id, Number(li.quantity));
            const d = invDates[li.invoice_id] || "";
            if (d >= (lastDate.get(li.pantry_item_id) ?? "")) { lastDate.set(li.pantry_item_id, d); lastFactor.set(li.pantry_item_id, li.stock_factor || null); if (invSupplier[li.invoice_id] != null) lastSupplier.set(li.pantry_item_id, invSupplier[li.invoice_id]); }
        }
    }

    const rejects = (await getSetting("scan_rejects")) || {}; // תשובות "לא" של המשתמש: לא שואלים ולא מתאימים שוב
    for (const it of items) {
        const name = it.name;
        const quantity = it.quantity;
        const unitPrice = it.unit_price;
        if (it.promo) {
            // שורת מבצע/הנחה: לא מותאמת לחומרי גלם
            enrichedItems.push({ name, orig_name: name, quantity, unit_price: unitPrice, promo: true, qty_fixed: false, deposit: null, guess_category: null, guess_unit: null, default_factor: null, discount_applied: 0, list_unit_price: null, matched_pantry_item_id: null, auto_matched: null, matched_category: null, matched_price: null, matched_unit_type: null, known_suppliers: [], suggestions: [] });
            continue;
        }
        if (it.line_kind) {
            // פיקדון / חיוב נלווה (אגרה, משלוח): שורה בחשבונית בלבד, לא מותאמת לחומרי גלם ולא נכנסת להזמנות
            enrichedItems.push({ name, orig_name: name, quantity, unit_price: unitPrice, promo: false, fee: it.line_kind === "fee", deposit_return: !!it.deposit_return, qty_fixed: false, deposit: depositFromKind(it.line_kind, name), guess_category: null, guess_unit: null, default_factor: null, discount_applied: 0, list_unit_price: null, matched_pantry_item_id: null, auto_matched: null, matched_category: null, matched_price: null, matched_unit_type: null, known_suppliers: [], suggestions: [] });
            continue;
        }
        // שורה בלי שם נשארת (המשתמש ימלא שם או יסיר אותה במסך הבדיקה)

        // שם זהה (בלי הבדלי רווחים/סימנים נסתרים) או דומה מאוד = מותאם לבד; רק דמיון בינוני נשאל
        // קודם לפי השם הפשוט; אם אין התאמה, לפי השם כפי שהודפס (גם כינויים שנלמדו נשמרו לפי השם המודפס)
        const fixedId = readSupplierId ? fixes[fixKey(readSupplierId, it.foreign_name || name)] ?? null : null;
        const no = new Set(rejects[normName(it.foreign_name || name)] || []);
        const rows = no.size ? pantryRows.filter((r) => !no.has(r.id)) : pantryRows;
        let { match, auto, fixed } = matchPantryName(name, rows, aliases, it.pantry_match, fixedId);
        if (!match && it.foreign_name) ({ match, auto } = matchPantryName(it.foreign_name, rows, aliases, it.pantry_match));
        // ביצים עם אות גודל מול מוצר ביצים בלי אות: אותו מוצר, כדי לא ליצור כפול
        const sized = !match && /ביצ/.test(name) ? withEggSize(name, it.foreign_name).match(/^(.*?)\s*(?:^|\s)(XL|L|M|S)$/) : null;
        if (sized) {
            const plain = matchPantryName(sized[1].trim(), rows, aliases).match;
            if (plain && (!plain.egg_size || plain.egg_size === sized[2])) { match = plain; auto = true; }
        }

        // ה-AI חיבר בין שני סוגים מאותה משפחה (קמח 00 וקמח לבן): לא מחליטים לבד, שואלים
        let doubt = null;
        if (match && auto && (dictAsk(name, match.name) || (otherKind(name, match.name) && !dictSame(name, match.name)))) { if (!dictDifferent(name, match.name)) doubt = match.name; match = null; auto = false; }

        enrichedItems.push({
            name: fixed ? match.name : match ? name : withEggSize(name, it.foreign_name), orig_name: it.foreign_name || name, translated_from: it.foreign_name || null, quantity, unit_price: unitPrice, qty_fixed: !!it.qty_fixed, line_mismatch: !!it.line_mismatch, printed_total: it.printed_total ?? null, deposit: detectDeposit(name),
            guess_category: it.category_guess || null, guess_unit: it.unit_guess || null,
            default_factor: match ? lastFactor.get(match.id) || null : null,
            max_qty: match ? maxQty.get(match.id) || null : null,
            discount_applied: it.discount_applied || 0, list_unit_price: it.list_unit_price ?? null,
            matched_pantry_item_id: match ? match.id : null,
            auto_matched: auto ? match.name : null,
            matched_category: match ? match.category : null,
            matched_price: match ? match.price : null,
            matched_unit_type: match ? match.unit_type : null,
            known_suppliers: match ? knownSupplierIds(match, lastSupplier.get(match.id)) : [],
            ask: match ? null : askAbout(doubt || it.pantry_maybe || percentOnlyAsk(name, rows), rows.filter((r) => !dictDifferent(name, r.name))),
            suggestions: match ? [] : suggestPantry(name, rows).map((s) => { const r = pantryRows.find((x) => x.id === s.id); return { ...s, category: r.category, unit_type: r.unit_type }; }),
        });
    }

    return { unplaced: parseUnplaced(parsed.unplaced_amounts), page_info: parsePageInfo(parsed), skipped_lines: skippedLines, returns: items.returns || [], supplier_name: sameName(parsed.supplier_name, parsed.customer_name) ? null : (parsed.supplier_name || null), supplier_match: typeof parsed.supplier_match === "string" && parsed.supplier_match.trim() ? parsed.supplier_match.trim() : null, invoice_date: parsed.invoice_date || null, invoice_total: toFloat(parsed.invoice_total), invoice_number: invoiceNo(parsed.invoice_number), vat: cleanVatTotals(parsed.totals), items: enrichedItems, attachment: prepared.attachment, partial: !!prepared.partial };
}

// מחיל את שורות הסריקה על חומרי הגלם (ואופציונלית שומר כחשבונית מקושרת לספק). מקביל ל-apply_scanned_invoice.
export async function applyScannedInvoice({ items, supplierId, invoiceDate, image, pettyCash = false, purchaser = "", vat = null, invoiceNumber = null }) {
    // שלב 1: אימות מלא ובניית תוכנית - שום כתיבה עד שכל השורות תקינות (אין שמירה חלקית)
    const plan = [];
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const where = `שורה ${i + 1}`;
        const name = (it.name || "").trim();
        if (!name) throw new Error(`${where}: יש למלא שם מוצר, או להסיר את השורה`);
        const quantity = parseFloat(it.quantity);
        const noPrice = it.unit_price === null || it.unit_price === undefined || String(it.unit_price).trim() === ""; // אין מחיר בחשבונית
        const unitPrice = noPrice ? 0 : parseFloat(it.unit_price);
        if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) throw new Error(`${where}: כמות/מחיר לא תקינים עבור '${name}'`);
        if (quantity <= 0 || unitPrice < 0) throw new Error(`${where}: כמות חייבת להיות גדולה מ-0 ומחיר לא שלילי עבור '${name}'`);

        if (it.promo) { plan.push({ it, promo: true, noPrice, name, quantity, unitPrice, stockFactor: null }); continue; } // מבצע/הנחה: שורה נפרדת בחשבונית בלבד
        if (it.deposit === "keg" || it.deposit === "bottle" || it.deposit === "crate") { plan.push({ it, deposit: it.deposit, depositReturn: !!it.deposit_return, noPrice, name, quantity, unitPrice, stockFactor: null }); continue; } // פיקדון: נשמר רק בחשבונית, לא בחומרי הגלם
        if (it.fee) { plan.push({ it, fee: true, noPrice, name, quantity, unitPrice, stockFactor: null }); continue; } // חיוב נלווה (אגרה, משלוח): בחשבונית בלבד

        const unitsPerCase = it.units_per_case === "" || it.units_per_case == null ? null : parseFloat(it.units_per_case);
        const packageSize = it.package_size === "" || it.package_size == null ? null : parseFloat(it.package_size);
        if (packageSize !== null && (Number.isNaN(packageSize) || packageSize <= 0)) throw new Error(`${where}: גודל אריזה לא תקין עבור '${name}'`);

        let existing = null;
        let category = null, unitType = null, unitAmount = null;
        let linkedId = it.pantry_item_id;
        if (!linkedId) {
            // שם שהמשתמש תיקן לשם של מוצר שכבר קיים = אותו מוצר (לא יוצרים כפילות)
            const same = (await dbGetAll("pantryItems")).find((r) => !r.parent_id && (normName(r.name) === normName(name) || (sameWords(r.name, name) && !conflicts(r.name, name))));
            if (same) linkedId = same.id;
        }
        if (linkedId) {
            existing = await dbGet("pantryItems", linkedId);
            if (!existing) throw new Error(`${where}: מוצר '${name}' לא נמצא`);
            unitType = existing.unit_type;
            if (!existing.parent_id) {
                category = it.category || existing.category;
                if (!(category in CATEGORY_GROUPS)) category = "כללי"; // קטגוריה שנמחקה
            }
        } else {
            category = it.category;
            if (!(category in CATEGORY_GROUPS)) throw new Error(`${where}: יש לבחור קטגוריה עבור '${name}'`);
            unitType = it.unit_type || "weight";
            if (!UNIT_TYPES.includes(unitType)) throw new Error(`${where}: יחידת מידה לא תקינה עבור '${name}'`);
            if (unitType === "unit" && it.unit_amount !== "" && it.unit_amount != null) {
                unitAmount = parseFloat(it.unit_amount);
                if (!(unitAmount > 0)) throw new Error(`${where}: משקל ליחידה לא תקין עבור '${name}'`);
            }
        }

        if (packageSize && packageSize < 1 && (it.package_unit === "g" || it.package_unit === "ml")) {
            throw new Error(`${where}: גודל אריזה ${packageSize} ב${it.package_unit === "g" ? "גרם" : 'מ"ל'} נראה קטן מדי - התכוונת ל-${packageSize} ${it.package_unit === "g" ? 'ק"ג' : "ליטר"}?`);
        }
        let { factor, error } = computeStockFactor(unitType, unitsPerCase, packageSize, it.package_unit);
        if (error) throw new Error(`${where}: ${error} ('${name}')`);
        // לא הוזנה אריזה/ארגז: משתמשים באלה של הקנייה הקודמת של אותו מוצר
        if (existing && !unitsPerCase && !packageSize && it.default_factor > 0) factor = it.default_factor;
        const stockFactor = factor && factor !== 1 ? factor : null;
        const pantryPrice = noPrice ? 0 : unitPrice / (factor || 1);
        plan.push({ it, noPrice, orig: (it.orig_name || "").trim(), name, quantity, unitPrice, existing, category, unitType, unitAmount, pantryPrice, stockFactor });
    }

    // אימות חשבונית (ספק/תאריך) לפני כל כתיבה - אחרת מוצרים כבר נכתבו וה-חשבונית נכשלת
    if (supplierId) {
        if (!invoiceDate) throw new Error("יש להזין תאריך לחשבונית");
        if (!(await dbGet("suppliers", parseInt(supplierId, 10)))) throw new Error("ספק לא נמצא");
        // אימות מלא (שנה סבירה, סכומים) לפני שמחירי חומרי הגלם משתנים: טעות OCR בשנה לא משאירה מחירים מעודכנים בלי חשבונית
        await validateInvoicePayload({
            supplier_id: supplierId, invoice_date: invoiceDate, document_type: "invoice", petty_cash: pettyCash, purchaser,
            items: plan.map((p) => ({ product_name: p.name, quantity: p.quantity, unit_price: p.noPrice ? "" : p.promo || p.depositReturn ? -p.unitPrice : p.unitPrice, stock_factor: p.stockFactor, ...(p.depositReturn ? { deposit_return: true } : {}), ...(!p.promo && !p.fee && !p.deposit && p.it.printed_total > 0 ? { printed_total: p.it.printed_total } : {}), ...(p.noPrice ? { no_price: true } : {}), ...(p.deposit ? { deposit: p.deposit } : {}), ...(p.fee ? { fee: true } : {}), ...(p.promo ? { promo: true } : {}) })),
        });
    }

    // שלב 2: כתיבה
    const createdNew = []; // שני מוצרים חדשים באותו שם (או אותן מילים) בסריקה אחת = מוצר אחד
    const resolvedPantryIds = [];
    const invoiceLineItems = [];
    const aliasPairs = [];
    const fixPairs = [];
    // חשבונית ישנה (תאריך לפני חשבונית קיימת של אותו מוצר): נשמרת, אבל לא מחזירה את המחיר העדכני אחורה
    const latestDate = new Map();
    if (invoiceDate) {
        const invDates = Object.fromEntries((await dbGetAll("invoices")).filter((i) => !i.deleted_at && i.document_type !== "credit").map((i) => [i.id, i.invoice_date || ""]));
        for (const li of await dbGetAll("invoiceItems")) {
            const d = invDates[li.invoice_id];
            if (li.pantry_item_id && d && d > (latestDate.get(li.pantry_item_id) || "")) latestDate.set(li.pantry_item_id, d);
        }
    }
    const keptPrice = [];
    for (const p of plan) {
        if (p.promo) {
            invoiceLineItems.push({ product_name: p.name, quantity: p.quantity, unit_price: -p.unitPrice, pantry_item_id: null, promo: true });
            continue;
        }
        if (p.deposit) {
            invoiceLineItems.push({ product_name: p.name, quantity: p.quantity, unit_price: p.noPrice ? "" : p.depositReturn ? -p.unitPrice : p.unitPrice, pantry_item_id: null, deposit: p.deposit, ...(p.depositReturn ? { deposit_return: true } : {}), ...(p.noPrice ? { no_price: true } : {}) });
            continue;
        }
        if (p.fee) {
            invoiceLineItems.push({ product_name: p.name, quantity: p.quantity, unit_price: p.noPrice ? "" : p.unitPrice, pantry_item_id: null, fee: true, ...(p.noPrice ? { no_price: true } : {}) });
            continue;
        }
        const isFrozen = p.it.is_frozen ? 1 : 0;
        let pantryItemId;
        if (p.existing) {
            const newer = invoiceDate && (latestDate.get(p.existing.id) || "") > invoiceDate;
            if (newer) keptPrice.push(p.existing.name);
            let price = newer || p.noPrice ? p.existing.price : p.pantryPrice; // שורה בלי מחיר לא נוגעת במחיר הקיים
            let suppliers = p.existing.suppliers || null;
            if (!newer && !p.noPrice && !p.existing.parent_id) {
                // מוצר עם כמה ספקים: מחיר לכל ספק, והמחיר שנשמר הוא הממוצע. "ספק נוסף" רק כשהמשתמש אישר
                const sp = nextSupplierPrice(p.existing, supplierId, p.pantryPrice, { additional: p.it.supplier_mode === "add", previousId: (p.it.known_suppliers || [])[0] });
                price = sp.price; suppliers = sp.suppliers;
            }
            if (!p.existing.parent_id) Object.assign(p.existing, { price, category: p.category, is_frozen: isFrozen });
            else Object.assign(p.existing, { price, is_frozen: isFrozen });
            if (suppliers) p.existing.suppliers = suppliers; else delete p.existing.suppliers;
            if (!newer && Number(p.pantryPrice) > 0) delete p.existing.price_missing; // החשבונית נתנה מחיר: מורידים את "חסר מחיר"
            await dbPut("pantryItems", p.existing);
            pantryItemId = p.existing.id;
        } else if (findSameNew(p.name, createdNew)) {
            pantryItemId = findSameNew(p.name, createdNew).id;
        } else {
            pantryItemId = await dbPut("pantryItems", {
                name: p.name, category: p.category, subcategory: null, unit_type: p.unitType, unit_amount: p.unitAmount,
                price: p.pantryPrice, yield_pct: 100, weight_before: null, weight_after: null,
                is_frozen: isFrozen, parent_id: null, ...(p.noPrice ? { price_missing: true } : {}), ...estYieldFields(p.name, p.unitType, isFrozen),
            });
            createdNew.push({ name: p.name, id: pantryItemId });
        }
        resolvedPantryIds.push(pantryItemId);
        const finalName = p.existing ? p.existing.name : p.name;
        if (p.orig && normName(p.orig) !== normName(finalName) && learnedPair(p.orig, finalName)) aliasPairs.push([p.orig.toLowerCase(), pantryItemId]);
        else if (supplierId && p.orig && isLookalikeFix(p.orig, finalName)) fixPairs.push([fixKey(supplierId, p.orig), pantryItemId]);
        // חשבונית היא חשבונית: נשמרת עם השם כפי שהודפס; המזווה מקבל את השם המובן (המתורגם)
        invoiceLineItems.push({ product_name: p.it.translated_from || p.name, quantity: p.quantity, unit_price: p.noPrice ? "" : p.unitPrice, pantry_item_id: pantryItemId, stock_factor: p.stockFactor, ...(p.it.printed_total > 0 ? { printed_total: p.it.printed_total } : {}), ...(p.noPrice ? { no_price: true } : {}) });
    }

    let invoiceId = null;
    if (supplierId) {
        if (!invoiceDate) throw new Error("יש להזין תאריך לחשבונית");
        invoiceId = await saveInvoice(null, {
            supplier_id: supplierId, invoice_date: invoiceDate, document_type: "invoice", items: invoiceLineItems,
            image: image instanceof Blob ? image : undefined,
            petty_cash: pettyCash, purchaser, vat, invoice_number: invoiceNumber,
        });
    }
    if (aliasPairs.length) {
        const aliases = (await getSetting("scan_aliases")) || {};
        for (const [a, id] of aliasPairs) aliases[a] = id;
        await setSetting("scan_aliases", aliases);
    }
    if (fixPairs.length) {
        const fixes = (await getSetting("scan_fixes")) || {};
        for (const [k, id] of fixPairs) fixes[k] = id;
        await setSetting("scan_fixes", fixes);
    }
    return { pantry_item_ids: resolvedPantryIds, invoice_id: invoiceId, kept_price: keptPrice };
}


// סריקת מתכון מתמונה: מחזיר טיוטה (name, category, final_weight, ingredients) - שום דבר לא נשמר.
export async function scanRecipeImage(apiKey, file) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    const prepared = await prepareParts(file, "טקסט המתכון", { maxSide: 2400, quality: 0.88 }); // טקסט קטן בהדפסה: רזולוציה גבוהה יותר
    const filePart = prepared.parts;
    const categories = await getRecipeCategories();

    let response;
    try {
        response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: recipeScanPrompt(categories) }, ...filePart] }] }, { fast: true });
    } catch (e) {
        throw new Error("אין חיבור לאינטרנט או שהשרת לא זמין. יש לנסות שוב בעוד רגע.");
    }
    if (!response.ok) {
        if (await agentDown(response)) throw new Error(AGENT_DOWN_MSG);
        if (response.status === 413) throw new Error("הקובץ גדול מדי לסריקה. יש לצלם שוב בגודל קטן יותר, או לשלוח רק חלק מהעמודים.");
        if (response.status === 402) throw new Error("הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר.");
        const text = await response.text();
        throw new Error(`שגיאה מה-API ${response.status}: ${text.slice(0, 300)}`);
    }
    let parsed;
    try {
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) {
            text = text.split("```")[1];
            if (text.startsWith("json")) text = text.slice(4);
        }
        parsed = JSON.parse(text.trim());
    } catch (e) {
        throw new Error(unreadableMessage(e));
    }
    const pantry = (await dbGetAll("pantryItems")).filter((r) => !NON_FOOD_CATEGORIES.has(r.category));
    const draft = buildRecipeDraft(parsed, pantry, categories);
    if (!draft.ingredients.length) throw new Error("לא נמצאו רכיבים בתמונה. יש לצלם שוב ישר ובאור טוב, כשכל הרשימה בפריים.");
    // המקור נשמר עם המתכון ("מתכון כפי שהוא"): הקובץ המקורי (תמונה מכווצת / PDF / מסמך), ואם הוא מסמך טקסט - גם הטקסט שחולץ
    if (!draft.final_weight) draft.final_weight = finalWeightFromText(filePart.map((x) => x.text || "").join("\n"));
    draft.source_file = prepared.attachment || null; draft.model = (response.headers && response.headers.get && response.headers.get("X-Model")) || "";
    return draft;
}

// סריקת תווית יצרן: מחזיר טיוטה (שם, רכיבים, אלרגנים, ערכים תזונתיים ל-100 גרם). שום דבר לא נשמר.
export async function scanLabelImage(apiKey, file) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    const prepared = await prepareParts(file, "טקסט התווית");
    let response;
    try {
        response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: LABEL_SCAN_PROMPT }, ...prepared.parts] }] }, { fast: true });
    } catch (e) {
        throw new Error("אין חיבור לאינטרנט או שהשרת לא זמין. יש לנסות שוב בעוד רגע.");
    }
    if (!response.ok) {
        if (await agentDown(response)) throw new Error(AGENT_DOWN_MSG);
        if (response.status === 413) throw new Error("התמונה גדולה מדי. יש לצלם שוב קרוב יותר לתווית.");
        if (response.status === 402) throw new Error("הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר.");
        if (response.status === 503 || response.status === 429) throw new Error("שרת הקריאה של Google עמוס כרגע. יש לנסות שוב בעוד רגע.");
        const text = await response.text();
        throw new Error(`שגיאה מה-API ${response.status}: ${text.slice(0, 200)}`);
    }
    let parsed;
    try {
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) {
            text = text.split("```")[1];
            if (text.startsWith("json")) text = text.slice(4);
        }
        parsed = JSON.parse(text.trim());
    } catch (e) {
        throw new Error(unreadableMessage(e));
    }
    const draft = parseLabelAnswer(parsed);
    if (draft.empty) throw new Error("קריאת הנתונים מהתווית נכשלה. יש לצלם שוב: קרוב, ישר, באור טוב, כשהטבלה התזונתית ורשימת הרכיבים בפריים.");
    return draft;
}

// קריאת אריזת מוצר להפשרה: ספק, שם מוצר ותאריך אחרון. טיוטה לבדיקה בלבד, שום דבר לא נשמר
export async function scanThawPackage(apiKey, file) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    const prepared = await prepareParts(file, "טקסט האריזה");
    let response;
    try {
        response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: THAW_SCAN_PROMPT }, ...prepared.parts] }] }, { fast: true });
    } catch (e) {
        throw new Error("אין חיבור לאינטרנט או שהשרת לא זמין. יש לנסות שוב בעוד רגע.");
    }
    if (!response.ok) {
        if (await agentDown(response)) throw new Error(AGENT_DOWN_MSG);
        if (response.status === 413) throw new Error("התמונה גדולה מדי. יש לצלם שוב קרוב יותר לאריזה.");
        if (response.status === 402) throw new Error("הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר.");
        if (response.status === 503 || response.status === 429) throw new Error("שרת הקריאה של Google עמוס כרגע. יש לנסות שוב בעוד רגע.");
        throw new Error(`שגיאה מה-API ${response.status}`);
    }
    let parsed;
    try {
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
        parsed = JSON.parse(text.trim());
    } catch (e) {
        throw new Error(unreadableMessage(e));
    }
    return parseThawAnswer(parsed);
}

// קריאת דף ספירה בכתב יד: מחזיר את ה-JSON הגולמי { rows: [{ n, name, counted, uncertain }] } להתאמה ב-countAssist.js. שום דבר לא נשמר.
export async function scanCountSheet(apiKey, file) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    const prepared = await prepareParts(file, "דף ספירה");
    let response;
    try {
        response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: COUNT_SCAN_PROMPT }, ...prepared.parts] }] }, { fast: true });
    } catch (e) {
        throw new Error("אין חיבור לאינטרנט או שהשרת לא זמין. יש לנסות שוב בעוד רגע.");
    }
    if (!response.ok) {
        if (await agentDown(response)) throw new Error(AGENT_DOWN_MSG);
        if (response.status === 413) throw new Error("התמונה גדולה מדי. יש לצלם שוב, דף אחד בכל צילום.");
        if (response.status === 402) throw new Error("הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר.");
        if (response.status === 503 || response.status === 429) throw new Error("שרת הקריאה של Google עמוס כרגע. יש לנסות שוב בעוד רגע.");
        const text = await response.text();
        throw new Error(`שגיאה מה-API ${response.status}: ${text.slice(0, 200)}`);
    }
    try {
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) {
            text = text.split("```")[1];
            if (text.startsWith("json")) text = text.slice(4);
        }
        return JSON.parse(text.trim());
    } catch (e) {
        throw new Error(unreadableMessage(e));
    }
}


// יצירת מוצר חדש בחומרי הגלם מתוך חשבונית ידנית. price = מחיר ליחידת חומרי הגלם (ק"ג / ליטר / יחידה).
export async function createPantryItemFromInvoice({ name, category, unitType, unitAmount, price }) {
    name = (name || "").trim();
    if (!name) throw new Error("יש להזין שם מוצר");
    if (!(category in CATEGORY_GROUPS)) throw new Error(`יש לבחור קטגוריה עבור '${name}'`);
    if (!UNIT_TYPES.includes(unitType)) throw new Error(`יחידת מידה לא תקינה עבור '${name}'`);
    const dup = (await dbGetAll("pantryItems")).find((r) => !r.parent_id && r.name.trim().toLowerCase() === name.toLowerCase());
    if (dup) throw new Error(`'${name}' כבר קיים בחומרי הגלם - בחר אותו מהרשימה במקום ליצור חדש`);
    let amount = null;
    if (unitType === "unit" && unitAmount !== "" && unitAmount != null) {
        amount = parseFloat(unitAmount);
        if (!(amount > 0)) throw new Error(`משקל ליחידה לא תקין עבור '${name}'`);
    }
    return dbPut("pantryItems", {
        name, category, subcategory: null, unit_type: unitType, unit_amount: amount,
        price: Number(price) > 0 ? price : 0, yield_pct: 100, weight_before: null, weight_after: null, is_frozen: 0, parent_id: null, ...(Number(price) > 0 ? {} : { price_missing: true }), ...estYieldFields(name, unitType, false),
    });
}

// מבקש מ-Gemini להציע את הרכיב המרכזי (בסיס לאחוזי אופים). מחזיר { ids, reason } או null (אין מפתח / כשל / תשובה לא תקינה).
export async function suggestRecipeBase(apiKey, recipeName, items) {
    if (!apiKey || !items.length) return null;
    const prompt = buildBasePrompt(recipeName, items);
    try {
        const response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: prompt }] }] });
        if (!response.ok) return null;
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) {
            text = text.split("```")[1];
            if (text.startsWith("json")) text = text.slice(4);
        }
        return parseBaseAnswer(JSON.parse(text.trim()), items);
    } catch (e) {
        return null;
    }
}

// "פירוק להכנות": מחזיר [{name, rows, method}]. שום דבר לא נשמר
export async function suggestRecipeParts(apiKey, { name, names, method, sections }) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    return parseSplit(await askJson(apiKey, splitPrompt(name, names, method, sections), []), names.length);
}

// קובץ עם הרבה מתכונים (Word / PDF / טקסט / צילום): קודם רשימת שמות, ואז קריאה של כמה מתכונים בכל פעם. מחזיר null כשזה לא קובץ מרובה מתכונים
// (מתכון אחד), ואז הקורא ממשיך בקריאה הרגילה. שום דבר לא נשמר. onProgress({ phase, done, total }).
export async function scanRecipeBatch(apiKey, file, onProgress = () => {}) {
    if (!apiKey) throw new Error("עוזר AI לא זמין כרגע.");
    const buffer = await file.arrayBuffer();
    const info = await readFileContent(buffer, file.name || "", file.type || "");
    let parts;
    if (info.kind === "image") {
        parts = (await prepareParts(file, "טקסט המתכון", { maxSide: 2400, quality: 0.88 })).parts;
    } else if (info.kind === "pdf") {
        if (buffer.byteLength > 18 * 1024 * 1024) return null;
        parts = [{ inline_data: { mime_type: "application/pdf", data: bufferToBase64(buffer) } }];
    } else {
        const text = (info.text || "").trim();
        if (!text) return null;
        parts = [{ text: "תוכן המסמך:\n" + text.slice(0, 300000) }];
    }

    const titles = parseTitles(await askJson(apiKey, TITLES_PROMPT, parts));
    if (titles.length < 2) return null;
    onProgress({ phase: "titles", done: 0, total: titles.length });
    const categories = await getRecipeCategories();
    const pantry = (await dbGetAll("pantryItems")).filter((r) => !NON_FOOD_CATEGORIES.has(r.category));
    const drafts = [], failed = [], reasons = {};
    let stop = null;
    const groups = chunkTitles(titles);
    const readTitles = async (list) => {
        for (const rec of parseBatch(await askJson(apiKey, batchPrompt(list, categories), parts))) {
            const d = buildRecipeDraft(rec, pantry, categories);
            if (d.name && d.ingredients.length) drafts.push(d);
        }
    };
    for (let g = 0; g < groups.length; g++) {
        if (stop) { failed.push(...groups[g]); continue; }
        try {
            await readTitles(groups[g]);
        } catch (e) {
            if (e && e.status === 402) { stop = e.message; failed.push(...groups[g]); } // מכסה יומית: עוצרים ומציגים מה שנקרא
            else if (groups[g].length < 2) { failed.push(groups[g][0]); reasons[groups[g][0]] = (e && e.message) || "שגיאה"; }
            else {
                // הקבוצה נכשלה: ניסיון חוזר, מתכון אחד בכל פעם
                for (const t of groups[g]) {
                    if (stop) { failed.push(t); continue; }
                    try { await readTitles([t]); } catch (e2) {
                        failed.push(t); reasons[t] = (e2 && e2.message) || "שגיאה";
                        if (e2 && e2.status === 402) stop = e2.message;
                    }
                }
            }
        }
        onProgress({ phase: "read", done: Math.min((g + 1) * BATCH_SIZE, titles.length), total: titles.length });
    }
    return { drafts, titles, failed, reasons, stopped: stop };
}

function bufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

// קריאה אחת ל-Gemini שמחזירה JSON. שגיאת מכסה (402) נושאת status
async function askJson(apiKey, prompt, parts) {
    let response;
    try {
        response = await geminiFetch(apiKey, { contents: [{ parts: [{ text: prompt }, ...parts] }] }, { fast: true });
    } catch (e) {
        throw new Error("אין חיבור לאינטרנט או שהשרת לא זמין. יש לנסות שוב בעוד רגע.");
    }
    if (!response.ok) {
        if (await agentDown(response)) throw new Error(AGENT_DOWN_MSG);
        const err = new Error(response.status === 402 ? "הגעת למגבלה היומית של עוזר AI. אפשר להמשיך מחר." : `שגיאה מה-API ${response.status}`);
        err.status = response.status;
        throw err;
    }
    try {
        const result = await response.json();
        let text = result.candidates[0].content.parts[0].text.trim();
        if (text.startsWith("```")) { text = text.split("```")[1]; if (text.startsWith("json")) text = text.slice(4); }
        return JSON.parse(text.trim());
    } catch (e) {
        throw new Error(unreadableMessage(e));
    }
}

// המשתמש ענה "לא": המוצר הזה מהמזווה לא יוצע שוב לאותה שורה בחשבונית
export async function rejectMatch(printedName, pantryId) {
    const all = (await getSetting("scan_rejects")) || {};
    const k = normName(printedName);
    all[k] = [...new Set([...(all[k] || []), pantryId])];
    await setSetting("scan_rejects", all);
}
