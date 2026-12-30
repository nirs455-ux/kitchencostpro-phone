import { buildInventoryView, saveInventoryCounts, buildCountExtras, planCountExtras, saveExtraCounts } from "../repo/inventoryRepo.js";
import { h, toast, escapeHtml, busy, openModal, closeModal, money } from "../ui.js";
import { activeRestaurant, displayName } from "../restaurants.js";
import { orderCategories, matchesDeep, normalize } from "./listKit.js";
import { assignAutoSubs, subOf } from "../autoGroups.js";
import { openCountSheet, openCountPhoto, openCountVoice } from "./countAssistModals.js";
import { AREAS, NO_AREA, FREQS, placeOf, inRouteOrder, parseQty, exceptions } from "../countRoute.js";
import { openRouteModal } from "./countRouteModal.js";
import { getSetting, setSetting } from "../repo/settingsRepo.js";

function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// הספירה נשמרת בטלפון בכל הקשה, עד "שמירת ספירה": מסך שנכבה לא מוחק אותה
const draftKey = () => `kcp_count_draft_${activeRestaurant().id}`;
const readDraft = () => { try { return JSON.parse(localStorage.getItem(draftKey())); } catch (e) { return null; } };
const writeDraft = (d) => { try { if (d) localStorage.setItem(draftKey(), JSON.stringify(d)); else localStorage.removeItem(draftKey()); } catch (e) { /* אחסון חסום */ } };
let freq = "all"; // מה מציגים: הכול / יומי / שבועי / חודשי

// בקרה לשדה כמות: − ו-+ גדולים, ו"+ חיבור" למקלדת שאין בה סימן פלוס
const stepper = (inputHtml) => `<div class="count-ctl"><button type="button" class="step-btn" data-step="-1" aria-label="הפחתה">−</button>${inputHtml}<button type="button" class="step-btn" data-step="1" aria-label="הוספה">+</button><button type="button" class="count-plus">+ חיבור</button></div><div class="count-sum muted"></div>`;

// אחרי שמירה: פערים חריגים, ומה נוסף לחומרי הגלם מדף המועבד
function showAfterSave(saved, odd, { added, missing }) {
    const num = (n) => +Number(n).toFixed(3);
    const ov = openModal(`<h2>הספירה נשמרה</h2>
        <div style="margin-bottom:8px;">מוצרים שנספרו: ${saved}</div>
        ${odd.length ? `<div class="muted" style="margin-bottom:8px;">פערים חריגים:</div>${odd.map((o) => `<div class="card-row" style="padding:5px 0;"><span>${escapeHtml(o.name)}<div class="muted">נספר ${num(o.counted)} · מוערך ${num(o.expected)} ${unitWord(o.unit_type)}</div></span><b style="color:${o.diff < 0 ? "var(--danger)" : "var(--ok)"};">${o.diff > 0 ? "+" : ""}${num(o.diff)}${Math.abs(o.value) >= 1 ? `<div class="muted">${money(Math.abs(o.value))}</div>` : ""}</b></div>`).join("")}` : ""}
        ${added.length ? `<div class="muted" style="margin-bottom:8px;">נוסף לספירה מדף המועבד:</div>${added.map((a) => `<div class="card-row" style="padding:5px 0;"><span>${escapeHtml(a.name)}</span><b>${+a.qty.toFixed(3)} ${unitWord(a.unit_type)}</b></div>`).join("")}` : ""}
        ${missing.length ? `<div class="muted" style="margin-top:8px;">לא עודכנו, כי לא נספרו בחומרי הגלם: ${escapeHtml(missing.map((m) => m.name).join(", "))}</div>` : ""}
        <div class="modal-actions"><button type="button" class="btn btn-primary" id="ad-ok">סגירה</button></div>`);
    ov.querySelector("#ad-ok").onclick = closeModal;
}

let tab = "raw"; // הלשונית המוצגת: חומרי גלם או מועבד
const CAT_ICON = { "מהים": ["🐟", "var(--accent-soft)"], "קצביה": ["🥩", "var(--danger-soft)"], "ירקניה": ["🥬", "var(--ok-soft)"], "יבשים": ["📦", "var(--warn-soft)"], "מחלבה": ["🥛", "var(--brand-soft)"], "בר": ["🍷", "var(--brand-soft)"], "ללא עלות": ["💧", "var(--accent-soft)"], "מחסן": ["🧰", "var(--surface-2)"] };
const unitWord = (u) => (u === "unit" ? "יח'" : u === "liter" ? "ל'" : 'ק"ג');
const invOpen = new Set(); // קבוצות פתוחות (נשמר בין ציורים כדי שלא ייסגר באמצע ספירה)

export async function renderInventoryPage(container) {
    const items = assignAutoSubs(await buildInventoryView());
    const extras = await buildCountExtras();
    const places = (await getSetting("count_places")) || {};
    const byRoute = (await getSetting("count_view")) === "route";

    container.innerHTML = `
        <div class="field"><label>תאריך הספירה</label><input type="date" id="count-date" value="${todayLocal()}"></div>
        <div class="field"><label>מועד הספירה</label><select id="count-when"><option value="start"${new Date().getHours() < 12 ? " selected" : ""}>בתחילת היום, לפני סחורה והכנות</option><option value="end"${new Date().getHours() < 12 ? "" : " selected"}>בסוף היום</option></select></div>
        <div class="seg" id="count-tabs" style="margin:6px 0;"><button type="button" data-tab="raw" class="${tab === "raw" ? "active" : ""}">חומרי גלם</button><button type="button" data-tab="done" class="${tab === "done" ? "active" : ""}">מועבד</button></div>
        <div class="btn-row" style="margin:4px 0 8px;">
            <button type="button" class="btn btn-secondary" id="ca-sheet" style="flex:1;">🖨️ דף ספירה</button>
            <button type="button" class="btn btn-secondary" id="ca-photo" style="flex:1;">📷 צילום דף</button>
            <button type="button" class="btn btn-secondary" id="ca-voice" style="flex:1;">🎤 הקראה</button>
        </div>
        <div id="raw-tools">
            <div class="seg" id="count-view" style="margin:6px 0;"><button type="button" data-view="cat" class="${byRoute ? "" : "active"}">לפי קטגוריה</button><button type="button" data-view="route" class="${byRoute ? "active" : ""}">לפי מסלול</button></div>
            <div class="hint">תדירות ספירה</div>
            <div class="seg" id="count-freq" style="margin:6px 0;">${[["all", "הכול"], ...FREQS].map(([v, t]) => `<button type="button" data-freq="${v}" class="${freq === v ? "active" : ""}">${t}</button>`).join("")}</div>
            <button type="button" class="btn btn-secondary btn-block" id="count-arrange" style="margin-bottom:8px;">סידור מסלול</button>
        </div>
        <div class="px-top"><input type="search" id="inv-q" placeholder="חיפוש מוצר לספירה..." autocomplete="off"></div>
        <div class="muted" id="count-progress" style="margin:2px 0 6px;"></div>
        <div id="inventory-list"></div>
        <div id="processed-list"></div>
        <div class="btn-row" style="position:sticky;bottom:60px;">
            <button class="btn btn-primary btn-block" id="btn-save">שמירת ספירה</button>
        </div>
        <div class="error-msg" id="save-error"></div>
    `;

    const list = container.querySelector("#inventory-list");
    if (items.length === 0) {
        list.innerHTML = '<div class="empty-state">אין עדיין מוצרים בחומרי הגלם - הוסף מוצרים בעמוד "חומרי גלם" תחילה.</div>';
    }
    // המבנה נבנה פעם אחת ורק מציגים/מסתירים, כדי שכמויות שכבר הוזנו לא יימחקו
    const sections = []; // { head, body, rows: [{ el, it }], cat, count }
    const countRows = []; // לדף הספירה, לצילום ולהקראה: { n, id, name, cat, unit, expected } לפי סדר המסך
    const groupOf = (it) => (byRoute ? placeOf(it, places).area : it.category);
    const groups = byRoute ? [...AREAS, NO_AREA].filter((a) => items.some((i) => groupOf(i) === a)) : orderCategories(items.map((i) => i.category));
    for (const cat of groups) {
        const inCat = items.filter((i) => groupOf(i) === cat);
        const [ic, tint] = CAT_ICON[cat] || ["📦", "var(--surface-2)"];
        const sec = h(`<div class="px-sec"><div class="px-sh"><span class="px-ic" style="background:${tint};">${ic}</span><b>${escapeHtml(cat)}</b><span class="px-cnt">${inCat.length}</span><span class="px-chev"></span></div><div class="inv-body"></div></div>`);
        const body = sec.querySelector(".inv-body");
        const rows = [];
        const subs = byRoute ? [""] : [...new Set(inCat.map((x) => subOf(x)))].sort((a, b) => a.localeCompare(b, "he"));
        for (const sub of subs) {
            if (sub) body.appendChild(h(`<div class="inv-sub">${escapeHtml(sub)}</div>`));
            for (const it of byRoute ? inRouteOrder(inCat, places) : inCat.filter((x) => subOf(x) === sub)) {
                // מוצר עם גודל אריזה (בקבוק 370 מ"ל): סופרים באריזות, והמערכת ממירה לליטר/ק"ג לבד
                const f = it.pkg_size > 0 ? it.pkg_size : 0;
                const cv = (n) => (f ? Math.round((n / f) * 100) / 100 : n);
                const uw = f ? "אריזות" : unitWord(it.unit_type);
                const pkgNote = f ? ` · אריזה = ${+Number(f).toFixed(3)} ${it.unit_type === "liter" ? "ל'" : 'ק"ג'}` : "";
                const row = h(`<div class="inv-item count-item" data-freq="${placeOf(it, places).freq}" data-name="${escapeHtml(normalize(it.name + " " + cat + " " + sub))}">
                    <div class="inv-info"><div class="px-name">${escapeHtml(it.name)}</div>
                        <div class="px-meta">קודם: ${it.last_count_date ? `${cv(it.last_counted_quantity)} (${it.last_count_date.split("-").reverse().join("/")})` : "טרם נספר"} · קניות: ${cv(it.purchased_since)}${it.sold_since || it.waste_since ? ` · נצרך: ${cv(it.sold_since + it.waste_since)}` : ""} · מוערך: <b>${cv(it.theoretical_quantity)}</b> ${uw}${pkgNote}</div>
                        <div class="muted" id="variance-${it.id}"></div></div>
                    ${stepper(`<input type="text" inputmode="decimal" class="count-input" id="count-${it.id}" data-theoretical="${cv(it.theoretical_quantity)}" data-factor="${f || 1}" placeholder="${f ? "אריזות" : "כמות"}">`)}
                </div>`);
                body.appendChild(row);
                rows.push({ el: row, it });
                countRows.push({ n: countRows.length + 1, tab: "raw", id: it.id, name: it.name, cat, unit: uw, expected: cv(it.theoretical_quantity) });
                const input = row.querySelector(`#count-${it.id}`);
                const varEl = row.querySelector(`#variance-${it.id}`);
                input.addEventListener("input", () => {
                    updateProgress();
                    const theoretical = parseFloat(input.dataset.theoretical) || 0;
                    const counted = parseQty(input.value);
                    if (counted === null || Number.isNaN(counted)) { varEl.textContent = ""; return; }
                    const diff = Math.round((counted - theoretical) * 1000) / 1000;
                    const color = diff > 0 ? "var(--ok)" : diff < 0 ? "var(--danger)" : "var(--text-2)";
                    varEl.innerHTML = `<span style="color:${color};font-weight:700;">הפרש: ${diff > 0 ? "+" : ""}${diff}</span>`;
                });
            }
        }
        list.appendChild(sec);
        sections.push({ sec, head: sec.querySelector(".px-sh"), body, rows, cat });
    }

    // דף המועבד: מה שהמנות וההכנות צריכות. שם, כמות ויחידה בלבד, וההמרה לחומרי גלם נעשית בשמירה
    const done = container.querySelector("#processed-list");
    const all = [...extras.preps, ...extras.processed];
    for (const cat of [...new Set(all.map((x) => x.sub))]) {
        const inCat = all.filter((x) => x.sub === cat);
        const sec = h(`<div class="px-sec"><div class="px-sh"><span class="px-ic" style="background:var(--surface-2);">🍲</span><b>${escapeHtml(cat)}</b><span class="px-cnt">${inCat.length}</span><span class="px-chev"></span></div><div class="inv-body"></div></div>`);
        const body = sec.querySelector(".inv-body");
        const rows = [];
        for (const it of inCat) {
            const row = h(`<div class="inv-item count-item" data-name="${escapeHtml(normalize(it.name + " " + cat))}">
                <div class="inv-info"><div class="px-name">${escapeHtml(it.name)}</div><div class="px-meta">${escapeHtml(it.unit)}${it.expected != null ? ` · מוערך: <b>${it.expected}</b>` : ""}</div></div>
                ${stepper(`<input type="text" inputmode="decimal" class="count-input" id="count-${it.id}" data-extra="1" data-name="${escapeHtml(it.name)}" data-unit="${escapeHtml(it.unit)}" data-expected="${it.expected ?? ""}" data-factor="1" placeholder="כמות">`)}
            </div>`);
            body.appendChild(row);
            rows.push({ el: row, it });
            countRows.push({ n: countRows.length + 1, tab: "done", id: it.id, name: it.name, cat, unit: it.unit, expected: it.expected ?? null });
            row.querySelector("input").addEventListener("input", () => updateProgress());
        }
        done.appendChild(sec);
        sections.push({ sec, head: sec.querySelector(".px-sh"), body, rows, cat });
    }
    if (!all.length) done.innerHTML = '<div class="empty-state">דף המועבד נבנה מהמנות ומההכנות, ועדיין אין בהן מתכונים.</div>';
    if (extras.unweighed.length) done.appendChild(h(`<div class="muted" style="margin:4px;">הכנות ללא משקל סופי אינן מופיעות: ${escapeHtml(extras.unweighed.join(", "))}</div>`));
    function showTab() {
        container.querySelector("#inventory-list").style.display = tab === "raw" ? "" : "none";
        done.style.display = tab === "done" ? "" : "none";
        container.querySelector("#raw-tools").style.display = tab === "raw" ? "" : "none";
        container.querySelectorAll("#count-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    }
    container.querySelectorAll("#count-tabs button").forEach((b) => { b.onclick = () => { tab = b.dataset.tab; showTab(); }; });
    showTab();

    // כמה מוצרים כבר נספרו (שדה לא ריק) מתוך כולם
    function updateProgress() {
        const all = container.querySelectorAll(".count-input");
        let done = 0;
        all.forEach((i) => { if (i.value !== "") done++; });
        const el = container.querySelector("#count-progress");
        if (el) el.textContent = all.length ? `נספרו ${done} מתוך ${all.length}` : "";
    }
    let q = "";
    function applyView() {
        const searching = !!normalize(q);
        for (const g of sections) {
            let any = false;
            for (const r of g.rows) {
                const hit = searching ? matchesDeep({ name: r.el.dataset.name }, q) : freq === "all" || !r.el.dataset.freq || r.el.dataset.freq === freq;
                r.el.style.display = hit ? "" : "none";
                if (hit) any = true;
            }
            g.sec.style.display = any ? "" : "none";
            const open = searching || invOpen.has(g.cat) || g.rows.some((r) => r.el.querySelector(".count-input").value !== "");
            g.body.style.display = open ? "" : "none";
            g.head.querySelector(".px-chev").textContent = open ? "▾" : "◂";
        }
    }
    for (const g of sections) g.head.onclick = () => { if (invOpen.has(g.cat)) invOpen.delete(g.cat); else invOpen.add(g.cat); applyView(); };
    container.querySelector("#inv-q").oninput = (e) => { q = e.target.value; applyView(); };
    applyView();
    updateProgress();

    container.querySelectorAll("#count-freq button").forEach((b) => {
        b.onclick = () => { freq = b.dataset.freq; container.querySelectorAll("#count-freq button").forEach((x) => x.classList.toggle("active", x === b)); applyView(); };
    });
    container.querySelectorAll("#count-view button").forEach((b) => { b.onclick = async () => { await setSetting("count_view", b.dataset.view); await renderInventoryPage(container); }; });
    container.querySelector("#count-arrange").onclick = () => openRouteModal(items, places, (p) => setSetting("count_places", p), () => renderInventoryPage(container));

    const dateEl = container.querySelector("#count-date"), whenEl = container.querySelector("#count-when");
    function keepDraft() {
        const values = {};
        container.querySelectorAll(".count-input").forEach((i) => { if (i.value !== "") values[i.id] = i.value; });
        writeDraft(Object.keys(values).length ? { date: dateEl.value, when: whenEl.value, values } : null);
    }
    const showSum = (input) => {
        const el = input.closest(".inv-item").querySelector(".count-sum");
        const n = parseQty(input.value);
        el.textContent = Number.isNaN(n) ? "לא ניתן לחשב" : n !== null && /[+*-]/.test(input.value) ? `= ${n}` : "";
    };
    container.querySelectorAll(".count-item").forEach((row) => {
        const input = row.querySelector(".count-input");
        const changed = () => input.dispatchEvent(new Event("input", { bubbles: true }));
        input.addEventListener("input", () => { showSum(input); keepDraft(); });
        row.querySelectorAll("[data-step]").forEach((b) => {
            b.onclick = () => { const n = parseQty(input.value); if (Number.isNaN(n)) return; input.value = String(Math.max(0, +((n || 0) + Number(b.dataset.step)).toFixed(3))); changed(); };
        });
        const plus = row.querySelector(".count-plus");
        plus.addEventListener("pointerdown", (e) => e.preventDefault()); // המקלדת נשארת פתוחה
        plus.onclick = () => { if (input.value && !/[+*-]$/.test(input.value)) { input.value += "+"; changed(); } input.focus(); };
    });
    dateEl.addEventListener("change", keepDraft);
    whenEl.addEventListener("change", keepDraft);

    const draft = readDraft();
    if (draft?.values) {
        dateEl.value = draft.date || dateEl.value;
        whenEl.value = draft.when || whenEl.value;
        for (const [id, value] of Object.entries(draft.values)) {
            const input = container.querySelector(`#${id}`);
            if (input) { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }
        }
        applyView();
    }

    // ממלא את שדות הספירה (לא שומר): המשתמש בודק ולוחץ "שמירת ספירה"
    const applyCounts = (map) => {
        let n = 0;
        for (const [id, qty] of map) {
            const input = container.querySelector(`#count-${id}`);
            if (!input) continue;
            input.value = String(+Number(qty).toFixed(3));
            input.dispatchEvent(new Event("input", { bubbles: true }));
            n++;
        }
        container.querySelector("#inv-q").value = ""; q = "";
        applyView();
        toast(`הועברו ${n} ספירות. יש לבדוק וללחוץ "שמירת ספירה"`);
    };
    container.querySelector("#ca-sheet").onclick = () => openCountSheet(countRows.filter((r) => r.tab === tab), container.querySelector("#count-date").value || todayLocal(), {
        title: tab === "raw" ? "דף ספירה - חומרי גלם" : "דף ספירה - מועבד",
        restaurant: displayName(activeRestaurant()),
        when: container.querySelector("#count-when").value === "start" ? "תחילת היום" : "סוף היום",
    });
    container.querySelector("#ca-photo").onclick = () => openCountPhoto(countRows, applyCounts);
    container.querySelector("#ca-voice").onclick = () => openCountVoice(countRows, applyCounts);

    container.querySelector("#btn-save").onclick = busy(async () => {
        const errEl = container.querySelector("#save-error");
        errEl.style.display = "none";
        const countDate = container.querySelector("#count-date").value;
        const counts = [], prepared = [];
        const bad = [...container.querySelectorAll(".count-input")].find((i) => Number.isNaN(parseQty(i.value)));
        if (bad) {
            errEl.textContent = `לא ניתן לחשב את הכמות של ${bad.closest(".inv-item").querySelector(".px-name").textContent}`;
            errEl.style.display = "block";
            return;
        }
        container.querySelectorAll(".count-input").forEach((input) => {
            if (parseQty(input.value) === null) return;
            const pantry_item_id = input.id.replace("count-", "");
            const n = parseQty(input.value);
            if (input.dataset.extra) { prepared.push({ id: Number(pantry_item_id), qty: n, name: input.dataset.name, unit: input.dataset.unit, ...(input.dataset.expected ? { expected: Number(input.dataset.expected) } : {}) }); return; }
            counts.push({ pantry_item_id, counted_quantity: String(Math.round(n * (parseFloat(input.dataset.factor) || 1) * 10000) / 10000) });
        });
        try {
            const plan = await planCountExtras(countDate, counts, prepared);
            // ספירה של דף המועבד בלבד תקינה גם בלי חומרי גלם
            if (counts.length || !prepared.length) await saveInventoryCounts(countDate, counts, container.querySelector("#count-when").value === "start", plan.added);
            await saveExtraCounts(countDate, prepared);
            const odd = exceptions(items, new Map(counts.map((c) => [Number(c.pantry_item_id), Number(c.counted_quantity)])));
            writeDraft(null);
            toast("הספירה נשמרה");
            await renderInventoryPage(container);
            if (odd.length || plan.added.length || plan.missing.length) showAfterSave(counts.length + prepared.length, odd, plan);
        } catch (e) {
            errEl.textContent = e.message;
            errEl.style.display = "block";
        }
    });
}
