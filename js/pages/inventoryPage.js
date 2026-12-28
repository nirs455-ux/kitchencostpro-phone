import { buildInventoryView, saveInventoryCounts, buildCountExtras, planCountExtras, saveExtraCounts } from "../repo/inventoryRepo.js";
import { h, toast, escapeHtml, busy, openModal, closeModal } from "../ui.js";
import { activeRestaurant, displayName } from "../restaurants.js";
import { orderCategories, matchesDeep, normalize } from "./listKit.js";
import { assignAutoSubs, subOf } from "../autoGroups.js";
import { openCountSheet, openCountPhoto, openCountVoice } from "./countAssistModals.js";

function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// אחרי שמירה: כמה נוסף לכל חומר גלם מדף המועבד, ומה לא עודכן כי לא נספר על המדף
function showAdded({ added, missing }) {
    const ov = openModal(`<h2>חומרי גלם אחרי עיבוד</h2>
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

    container.innerHTML = `
        <div class="field"><label>תאריך הספירה</label><input type="date" id="count-date" value="${todayLocal()}"></div>
        <div class="field"><label>מועד הספירה</label><select id="count-when"><option value="start"${new Date().getHours() < 12 ? " selected" : ""}>בתחילת היום, לפני סחורה והכנות</option><option value="end"${new Date().getHours() < 12 ? "" : " selected"}>בסוף היום</option></select></div>
        <div class="seg" id="count-tabs" style="margin:6px 0;"><button type="button" data-tab="raw" class="${tab === "raw" ? "active" : ""}">חומרי גלם</button><button type="button" data-tab="done" class="${tab === "done" ? "active" : ""}">מועבד</button></div>
        <div class="btn-row" style="margin:4px 0 8px;">
            <button type="button" class="btn btn-secondary" id="ca-sheet" style="flex:1;">🖨️ דף ספירה</button>
            <button type="button" class="btn btn-secondary" id="ca-photo" style="flex:1;">📷 צילום דף</button>
            <button type="button" class="btn btn-secondary" id="ca-voice" style="flex:1;">🎤 הקראה</button>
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
    for (const cat of orderCategories(items.map((i) => i.category))) {
        const inCat = items.filter((i) => i.category === cat);
        const [ic, tint] = CAT_ICON[cat] || ["📦", "var(--surface-2)"];
        const sec = h(`<div class="px-sec"><div class="px-sh"><span class="px-ic" style="background:${tint};">${ic}</span><b>${escapeHtml(cat)}</b><span class="px-cnt">${inCat.length}</span><span class="px-chev"></span></div><div class="inv-body"></div></div>`);
        const body = sec.querySelector(".inv-body");
        const rows = [];
        const subs = [...new Set(inCat.map((x) => subOf(x)))].sort((a, b) => a.localeCompare(b, "he"));
        for (const sub of subs) {
            if (sub) body.appendChild(h(`<div class="inv-sub">${escapeHtml(sub)}</div>`));
            for (const it of inCat.filter((x) => subOf(x) === sub)) {
                // מוצר עם גודל אריזה (בקבוק 370 מ"ל): סופרים באריזות, והמערכת ממירה לליטר/ק"ג לבד
                const f = it.pkg_size > 0 ? it.pkg_size : 0;
                const cv = (n) => (f ? Math.round((n / f) * 100) / 100 : n);
                const uw = f ? "אריזות" : unitWord(it.unit_type);
                const pkgNote = f ? ` · אריזה = ${+Number(f).toFixed(3)} ${it.unit_type === "liter" ? "ל'" : 'ק"ג'}` : "";
                const row = h(`<div class="inv-item" data-name="${escapeHtml(normalize(it.name + " " + cat + " " + sub))}">
                    <div class="inv-info"><div class="px-name">${escapeHtml(it.name)}</div>
                        <div class="px-meta">קודם: ${it.last_count_date ? `${cv(it.last_counted_quantity)} (${it.last_count_date.split("-").reverse().join("/")})` : "טרם נספר"} · קניות: ${cv(it.purchased_since)}${it.sold_since || it.waste_since ? ` · נצרך: ${cv(it.sold_since + it.waste_since)}` : ""} · מוערך: <b>${cv(it.theoretical_quantity)}</b> ${uw}${pkgNote}</div>
                        <div class="muted" id="variance-${it.id}"></div></div>
                    <input type="text" inputmode="decimal" class="count-input" id="count-${it.id}" data-theoretical="${cv(it.theoretical_quantity)}" data-factor="${f || 1}" placeholder="${f ? "אריזות" : "כמות"}">
                </div>`);
                body.appendChild(row);
                rows.push({ el: row, it });
                countRows.push({ n: countRows.length + 1, tab: "raw", id: it.id, name: it.name, cat, unit: uw, expected: cv(it.theoretical_quantity) });
                const input = row.querySelector(`#count-${it.id}`);
                const varEl = row.querySelector(`#variance-${it.id}`);
                input.addEventListener("input", () => {
                    updateProgress();
                    const theoretical = parseFloat(input.dataset.theoretical) || 0;
                    const counted = parseFloat(String(input.value).replace(",", "."));
                    if (Number.isNaN(counted)) { varEl.textContent = ""; return; }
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
            const row = h(`<div class="inv-item" data-name="${escapeHtml(normalize(it.name + " " + cat))}">
                <div class="inv-info"><div class="px-name">${escapeHtml(it.name)}</div><div class="px-meta">${escapeHtml(it.unit)}${it.expected != null ? ` · מוערך: <b>${it.expected}</b>` : ""}</div></div>
                <input type="text" inputmode="decimal" class="count-input" id="count-${it.id}" data-extra="1" data-name="${escapeHtml(it.name)}" data-unit="${escapeHtml(it.unit)}" data-expected="${it.expected ?? ""}" data-factor="1" placeholder="כמות">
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
                const hit = !searching || matchesDeep({ name: r.el.dataset.name }, q);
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
        container.querySelectorAll(".count-input").forEach((input) => {
            if (input.value === "") return;
            const pantry_item_id = input.id.replace("count-", "");
            const n = parseFloat(String(input.value).replace(",", "."));
            if (input.dataset.extra) { prepared.push({ id: Number(pantry_item_id), qty: n, name: input.dataset.name, unit: input.dataset.unit, ...(input.dataset.expected ? { expected: Number(input.dataset.expected) } : {}) }); return; }
            counts.push({ pantry_item_id, counted_quantity: Number.isNaN(n) ? "x" : String(Math.round(n * (parseFloat(input.dataset.factor) || 1) * 10000) / 10000) });
        });
        try {
            const plan = await planCountExtras(countDate, counts, prepared);
            // ספירה של דף המועבד בלבד תקינה גם בלי חומרי גלם
            if (counts.length || !prepared.length) await saveInventoryCounts(countDate, counts, container.querySelector("#count-when").value === "start", plan.added);
            await saveExtraCounts(countDate, prepared);
            toast("נשמר");
            await renderInventoryPage(container);
            if (plan.added.length || plan.missing.length) showAdded(plan);
        } catch (e) {
            errEl.textContent = e.message;
            errEl.style.display = "block";
        }
    });
}
