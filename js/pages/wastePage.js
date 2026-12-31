// לשונית פחת (בחומרי הגלם): רישום מהיר של מה שנזרק, ודוח עלות. עובד רושם בלי לראות מחירים; מנהל רואה דוח ומוחק.
import { pickGrouped } from "./groupPicker.js";
import { dbGetAll } from "../db.js";
import { getPreps } from "../repo/salesRepo.js";
import { rawPer } from "../misePrep.js";
import { vesselName } from "../containers.js";
import { addWaste, listWaste, deleteWaste, restoreWaste, purchasesSince, todayIso } from "../repo/wasteRepo.js";
import { WASTE_REASONS, REASON_LABEL, WASTE_UNITS, pantryWasteCost, recipeWasteCost, periodStart, summarizeWaste } from "../waste.js";
import { h, openModal, closeModal, toast, toastAction, escapeHtml, money, busy, attemptClose, info, takeFlag } from "../ui.js";
import { isStaffMode } from "../staff.js";
import { attachBulk } from "../bulkSelect.js";
import { listRow } from "./listKit.js";

let period = "week";
const PERIODS = [["today", "היום"], ["week", "7 ימים"], ["month", "החודש"], ["all", "הכול"]];
const unitLabel = (u) => ({ g: "גרם", kg: 'ק"ג', ml: 'מ"ל', l: "ליטר", unit: "יח'" }[u] || u);
const fmtDate = (d) => (d || "").split("-").reverse().join("/");
const qtyText = (l) => (l.shown ? `${l.shown}, ` : "") + `${+Number(l.qty).toFixed(3)} ${unitLabel(l.unit)}`;

export async function renderWastePage(container) {
    const staff = isStaffMode();
    if (staff) period = "today";
    const from = periodStart(period);
    const logs = await listWaste(from);
    const rerender = () => renderWastePage(container);

    let summaryHtml = "";
    if (!staff) {
        const s = summarizeWaste(logs, await purchasesSince(from));
        const maxR = Math.max(1, ...s.byReason.map((r) => r.cost));
        summaryHtml = `
        <div class="seg" id="w-period">${PERIODS.map(([k, l]) => `<button type="button" data-p="${k}" class="${k === period ? "active" : ""}">${l}</button>`).join("")}</div>
        <div class="card">
            <div class="card-row"><span class="card-title">סך הפסד ${info("עלות כל מה שנזרק בתקופה שנבחרה.")}</span><span style="font-size:20px;font-weight:700;color:var(--danger);">${money(s.total)}</span></div>
            <div class="card-row"><span class="muted">${s.count} רישומים</span>
                ${s.pctOfPurchases != null ? `<span>${s.pctOfPurchases}% מהקניות ${info("סך הפחת חלקי סך החשבוניות באותה תקופה. מדד פשוט לראות אם יש בעיה: ככל שהוא נמוך יותר, כך טוב יותר.")}</span>` : ""}</div>
            ${s.byReason.length ? `<div style="margin-top:8px;">${s.byReason.map((r) => `<div style="margin:5px 0;"><div class="card-row" style="font-size:13px;"><span>${escapeHtml(REASON_LABEL[r.reason] || r.reason)}</span><span>${money(r.cost)}</span></div>
                <div style="height:6px;border-radius:3px;background:var(--brand-soft);"><div style="height:6px;border-radius:3px;background:var(--danger);width:${Math.round((r.cost / maxR) * 100)}%;"></div></div></div>`).join("")}</div>` : ""}
            ${s.topItems.length ? `<div class="card-title" style="margin:12px 0 4px;font-size:13px;">הכי הרבה נזרק</div>${s.topItems.map((t) => `<div class="card-row" style="font-size:13px;"><span>${escapeHtml(t.name)} <span class="muted">· ${t.count === 1 ? "פעם אחת" : t.count + " פעמים"}</span></span><span>${money(t.cost)}</span></div>`).join("")}` : ""}
        </div>`;
    }

    container.innerHTML = `
        <button type="button" class="btn btn-primary btn-big btn-block" id="w-add" style="margin:4px 0 10px;">＋ רישום פחת</button>
        ${summaryHtml}
        <div class="card-title" style="margin:12px 2px 6px;">${staff ? "נרשם היום" : "רישומים"}</div>
        <div id="w-list"></div>`;

    container.querySelector("#w-add").onclick = () => openWasteModal(rerender);
    if (takeFlag("waste-new")) openWasteModal(rerender); // נלחץ "רישום פחת" בבית
    container.querySelectorAll("#w-period [data-p]").forEach((b) => { b.onclick = () => { period = b.dataset.p; rerender(); }; });

    const list = container.querySelector("#w-list");
    if (!logs.length) { list.innerHTML = `<div class="empty-state">${staff ? "עוד לא נרשם היום כלום." : "אין רישומי פחת בתקופה הזאת."}</div>`; return; }
    if (!staff) attachBulk({ host: list, listEl: list, rowSel: ".px-row", idOf: (r) => r.dataset.bid ?? null, nameOf: (r) => (r.querySelector(".px-name") || {}).textContent, noun: "רישומים", remove: async (ids) => { for (const id of ids) await deleteWaste(Number(id)); }, refresh: rerender });
    for (const l of logs) {
        const reasonTxt = escapeHtml(REASON_LABEL[l.reason] || l.reason);
        const meta = `${qtyText(l)} · ${reasonTxt} · ${fmtDate(l.date)}${l.by ? " · " + escapeHtml(l.by) : ""}${l.note ? " · " + escapeHtml(l.note) : ""}`;
        const row = listRow({ id: l.id, ic: "🗑", tint: "var(--danger-soft)", name: l.name, meta, end: staff ? "" : `${money(l.cost)} <button type="button" class="remove-row-btn" data-del="${l.id}" aria-label="מחק רישום">✕</button>` });
        row.style.cursor = "default";
        const del = row.querySelector("[data-del]");
        if (del) del.onclick = async () => {
            const old = await deleteWaste(l.id);
            toastAction("הרישום נמחק", "בטל", async () => { await restoreWaste(old); rerender(); });
            rerender();
        };
        list.appendChild(row);
    }
}

// preset: { key } מפתח הכנה "p:מזהה" או "r:מזהה", כשמגיעים מכפתור הפח שליד ההכנה
export async function openWasteModal(onSaved, preset = null) {
    const staff = isStaffMode();
    const pantry = (await dbGetAll("pantryItems")).sort((a, b) => a.name.localeCompare(b.name, "he"));
    const recipes = (await dbGetAll("recipes")).sort((a, b) => a.name.localeCompare(b.name, "he"));
    const tops = pantry.filter((p) => !p.parent_id);
    const productById = new Map(pantry.map((p) => [p.id, p]));
    const preps = (await getPreps()).filter((p) => productById.has(p.pantry_id));
    // ההכנות: ישר ממוצר, ומתכונים שהוכנו
    const made = [
        ...preps.map((p) => ({ key: `p:${p.id}`, prep: p, name: p.name, cat: productById.get(p.pantry_id).category })),
        ...recipes.filter((r) => r.status !== "draft").map((r) => ({ key: `r:${r.id}`, recipe: r, name: r.name, cat: r.category })),
    ];
    let source = preset ? "prep" : "pantry";
    let key = preset ? preset.key : "";
    let reason = "";
    let lastBy = "";
    try { lastBy = localStorage.getItem("kcp_waste_by") || ""; } catch (e) { /* לא קריטי */ }

    const overlay = openModal(`
        <h2>רישום פחת</h2>
        <div class="seg" id="wm-src"><button type="button" data-s="pantry">חומרי גלם</button><button type="button" data-s="prep">הכנות</button></div>
        <div class="field"><label>מה נזרק?</label><button type="button" class="pk-btn" id="wm-pick"></button></div>
        <div class="form-row">
            <div class="field"><label>כמות</label><input type="number" step="any" id="wm-qty" inputmode="decimal"></div>
            <div class="field"><label>יחידה</label><select id="wm-unit"></select></div>
        </div>
        <div class="field"><label>סיבה</label><div class="chips" id="wm-reasons">${WASTE_REASONS.map((r) => `<button type="button" class="chip" data-r="${r.key}">${r.label}</button>`).join("")}</div></div>
        <div class="field"><label>הערה</label><input type="text" id="wm-note"></div>
        <div class="form-row">
            <div class="field"><label>נרשם על ידי</label><input type="text" id="wm-by" value="${escapeHtml(lastBy)}" placeholder="שם"></div>
            <div class="field"><label>תאריך</label><input type="date" id="wm-date" value="${todayIso()}"></div>
        </div>
        ${staff ? "" : '<div class="hint" id="wm-cost"></div>'}
        <div class="error-msg"></div>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" id="wm-cancel">ביטול</button><button type="button" class="btn btn-primary" id="wm-save">שמירה</button></div>`);

    const q = (s) => overlay.querySelector(s);
    const unitSel = q("#wm-unit"), qtyEl = q("#wm-qty");
    const current = () => (source === "prep" ? made.find((m) => m.key === key) : pantry.find((p) => String(p.id) === key));
    const showPick = () => {
        const it = current();
        q("#wm-pick").textContent = it ? it.name : source === "prep" ? "בחר הכנה..." : "בחר מוצר...";
    };
    // הבחירה מתוך קטגוריות סגורות
    q("#wm-pick").onclick = async () => {
        const items = source === "prep" ? made.map((m) => ({ id: m.key, name: m.name, cat: m.cat }))
            : pantry.map((p) => { const top = tops.find((t) => t.id === p.parent_id); return { id: String(p.id), name: p.name, cat: (top || p).category, meta: top ? top.name : "" }; });
        const v = await pickGrouped({ title: "מה נזרק?", ic: source === "prep" ? "📖" : "📦", items });
        if (!v) return;
        key = v; overlay.__dirty = true;
        showPick();
        fillUnits();
    };
    const unitsFor = (it) => {
        if (source !== "prep") return WASTE_UNITS[it ? it.unit_type : "weight"] || WASTE_UNITS.weight;
        const tray = it && (it.prep ? it.prep.tray : it.recipe.tray_g);
        const vessel = it && (it.prep || it.recipe).vessel;
        const base = it && it.prep && it.prep.mode === "unit" ? WASTE_UNITS.unit : WASTE_UNITS.recipe;
        return tray > 0 ? [["vessel", vesselName(vessel) || "מגשים"], ...base] : base;
    };
    const fillUnits = () => {
        unitSel.innerHTML = unitsFor(current()).map(([u, l]) => `<option value="${u}">${l}</option>`).join("");
        preview();
    };
    const preview = () => {
        const el = q("#wm-cost");
        if (!el) return;
        const it = current(), qty = parseFloat(qtyEl.value), u = unitSel.value;
        let c = null;
        if (it && qty > 0) {
            if (source !== "prep") c = pantryWasteCost(it, qty, u);
            else if (it.recipe) c = recipeWasteCost(it.recipe, u === "vessel" ? qty * it.recipe.tray_g / 1000 : qty, u === "vessel" ? "kg" : u);
            else {
                const amt = u === "vessel" ? qty * it.prep.tray : u === "kg" ? qty * 1000 : qty;
                c = pantryWasteCost(productById.get(it.prep.pantry_id), amt * rawPer(it.prep), "g");
            }
        }
        el.textContent = c != null ? `עלות הפחת: ${money(c)}` : "";
    };
    const setSource = (s) => {
        source = s;
        q("#wm-src").querySelectorAll("[data-s]").forEach((x) => x.classList.toggle("active", x.dataset.s === s));
        showPick();
        fillUnits();
    };
    q("#wm-src").querySelectorAll("[data-s]").forEach((b) => { b.onclick = () => { if (source !== b.dataset.s) { key = ""; setSource(b.dataset.s); } }; });
    unitSel.onchange = preview;
    qtyEl.oninput = preview;
    q("#wm-reasons").querySelectorAll("[data-r]").forEach((b) => {
        b.onclick = () => { reason = b.dataset.r; q("#wm-reasons").querySelectorAll("[data-r]").forEach((x) => x.classList.toggle("active", x === b)); };
    });
    setSource(source);

    q("#wm-cancel").onclick = () => attemptClose(overlay);
    q("#wm-save").onclick = busy(async () => {
        const by = q("#wm-by").value.trim();
        try {
            const type = source !== "prep" ? "pantry" : key.startsWith("r:") ? "recipe" : "prep";
            await addWaste({ source_type: type, source_id: source === "prep" ? key.slice(2) : key, qty: qtyEl.value, unit: unitSel.value, reason, note: q("#wm-note").value, by, date: q("#wm-date").value });
            try { localStorage.setItem("kcp_waste_by", by); } catch (e) { /* לא קריטי */ }
            closeModal();
            toast("נרשם");
            onSaved();
        } catch (e) {
            const el = q(".error-msg");
            el.textContent = e.message;
            el.style.display = "block";
        }
    });
}
