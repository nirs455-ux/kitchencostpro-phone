import { dbGetAll } from "../db.js";
import { getSetting, setSetting } from "./settingsRepo.js";
import { loadSalesCtx } from "./salesRepo.js";
import { miseStock } from "../miseStock.js";

const KEY = "mise_adjust";

export async function buildMiseStock() {
    return miseStock(await loadSalesCtx(), await dbGetAll("salesLines"), await dbGetAll("wasteLogs"), await getSetting(KEY, {}));
}

// counts: { מזהה מתכון: כמות שנספרה בגרם }
export async function saveMiseCount(counts) {
    const rows = new Map((await buildMiseStock()).map((r) => [String(r.id), r]));
    const adjust = { ...(await getSetting(KEY, {})) };
    for (const [id, grams] of Object.entries(counts)) {
        const row = rows.get(String(id));
        if (row && grams >= 0) adjust[id] = grams - row.raw;
    }
    await setSetting(KEY, adjust);
}
