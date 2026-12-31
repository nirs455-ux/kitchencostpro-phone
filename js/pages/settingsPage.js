import { getShortcuts, saveShortcuts, bindShortcutChips } from "../shortcuts.js";
import { getSetting, setSetting } from "../repo/settingsRepo.js";
import { whatsappUrl } from "../shareText.js";
import { downloadExport, downloadSafetyCopy, inspectBackup, importAndReplace } from "../export.js";
import { toast, confirmDialog, info, openModal, closeModal } from "../ui.js";
import { APP_VERSION, THEMES } from "../constants.js";
import { chooseTheme } from "../theme.js";
import { hasPin, openSetPinDialog, enterStaffMode, removePin } from "../staff.js";
import { buildReport, clearErrorLog } from "../errorLog.js";
import { openTrashModal } from "./trashModal.js";
import { listInvoicesWithItems } from "../repo/suppliersRepo.js";
import { openSetupWizard } from "./setupWizard.js";
import { saveQtyMode } from "../locale.js";
import { getQtyMode } from "../qty.js";
import { openTour } from "./tour.js";
import { t, LANGS, getLang } from "../i18n.js";
import { DISH_STYLES } from "./dishCard.js";
import { renderCloudCard } from "../cloud/cloudUi.js";
import { getUsdaKey, setUsdaKey } from "../repo/nutritionRepo.js";
import { loadDemoData } from "../demoData.js";
import { dbClearWorkData } from "../db.js";
import { ADDONS, addonOn, setAddon } from "../addons.js";

const setOpen = new Set(["addons"]); // אזורים פתוחים (כברירת מחדל הכול סגור, חוץ מהתוספות)

export async function renderSettingsPage(container) {
    const usdaKey = await getUsdaKey();
    const producerOn = !!((await getSetting("producer_mode")) || (await getSetting("role")) === "producer");
    const lastExport = await getSetting("last_export");
    const currentTheme = (await getSetting("theme")) || "";
    const cardStyle = (await getSetting("dish_card_style")) === "color" ? "color" : "bar";
    const pinSet = await hasPin();
    const trashCount = (await listInvoicesWithItems({ trashed: true })).length;
    const autoSave = !!(await getSetting("scan_autosave"));
    let persisted = null;
    try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (e) { /* לא נתמך */ }

    container.innerHTML = `
        <div class="px-sec set-sec" data-sec="home">
            <div class="px-sh"><span class="px-ic" style="background:var(--brand-soft);">🏠</span><b>קיצורי דרך במסך הבית</b><span class="px-chev">${setOpen.has("home") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("home") ? "" : "hidden"}><div class="card" id="set-short"></div></div>
        </div>
        <div class="px-sec set-sec" data-sec="addons">
            <div class="px-sh"><span class="px-ic" style="background:var(--brand-soft);">🧩</span><b>תוספות</b><span class="px-chev">${setOpen.has("addons") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("addons") ? "" : "hidden"}>
                <div class="hint" style="margin-bottom:6px;">תוספת כבויה נעלמת מהמסכים, והנתונים נשמרים.</div>
                ${ADDONS.map((a) => `<div class="card"><div class="checkbox-field"><input type="checkbox" id="ad-${a.key}" data-addon="${a.key}" ${addonOn(a.key) ? "checked" : ""}><label for="ad-${a.key}"><b>${a.icon} ${a.label}</b><br><span class="muted">${a.desc}</span></label></div></div>`).join("")}
            </div>
        </div>
        <div class="px-sec set-sec" data-sec="backup">
            <div class="px-sh"><span class="px-ic" style="background:var(--accent-soft);">☁</span><b>גיבוי וענן</b><span class="px-chev">${setOpen.has("backup") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("backup") ? "" : "hidden"}>
                ${addonOn("cloud") ? '<div class="card" id="cloud-card"></div>' : ""}
                <div class="card">
            <div class="card-title">גיבוי ושחזור ${info("גיבוי לקובץ. ללא חיבור לדרייב, זה הגיבוי היחיד לנתונים שבטלפון. הגיבוי כולל את כל הנתונים ואת תמונות החשבוניות והקבלות. מומלץ לגבות אחרי כל עדכון משמעותי.")}</div>
            <div class="hint" style="margin-bottom:6px;"><b>גיבוי אחרון:</b> ${lastExport ? new Date(lastExport).toLocaleString("he-IL") : "עדיין לא יוצא"}
                <br><b>אחסון קבוע:</b> ${persisted === true ? "פעיל - הדפדפן לא ימחק נתונים אוטומטית" : persisted === false ? "לא אושר ע\"י הדפדפן - מומלץ לגבות לעיתים קרובות" : "לא נתמך בדפדפן הזה"}</div>
            <div class="btn-row">
                <button class="btn btn-primary btn-small" id="btn-export">📤 גיבוי</button>
                <button class="btn btn-secondary btn-small" id="btn-import">📥 שחזור מקובץ</button>
            </div>
            <input type="file" id="import-file" accept=".json" style="display:none;">
            <div class="error-msg" id="import-error"></div>
        </div>
            </div>
        </div>
        <div class="px-sec set-sec" data-sec="scan">
            <div class="px-sh"><span class="px-ic" style="background:var(--brand-soft);">🤖</span><b>סריקה ובינה מלאכותית</b><span class="px-chev">${setOpen.has("scan") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("scan") ? "" : "hidden"}>
        <div class="card">
            <div class="card-title">מפתח USDA לערכים תזונתיים ${info("לחיפוש ערכים תזונתיים של חומרי גלם במאגר USDA. המפתח חינמי: נרשמים בכתובת fdc.nal.usda.gov/api-key-signup.html והוא מגיע במייל. בלי מפתח החיפוש עובד אבל מוגבל מאוד. נשמר רק בתוך הטלפון הזה.")}</div>
            <div class="field" style="margin-top:8px;"><input type="text" id="f-usdakey" value="${usdaKey}" placeholder="יש להדביק כאן את המפתח"></div>
            <button class="btn btn-primary btn-small" id="btn-save-usda">שמירה</button>
        </div>
                <div class="card">
            <div class="card-title">סריקה מהירה ${info("כשכל השורות מזוהות, אין שינוי מחיר חריג, יש ספק והסכום תואם לקבלה - החשבונית נשמרת לבד אחרי 5 שניות, אפשר לעצור. אחרת תראה רק את מה שדורש בדיקה.")}</div>
            <div class="checkbox-field"><input type="checkbox" id="f-autosave" ${autoSave ? "checked" : ""}>
                <label for="f-autosave">שמירה אוטומטית אחרי סריקה כשהכול תקין</label></div>
        </div>
            </div>
        </div>
        <div class="px-sec set-sec" data-sec="look">
            <div class="px-sh"><span class="px-ic" style="background:var(--warn-soft);">🎨</span><b>מראה</b><span class="px-chev">${setOpen.has("look") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("look") ? "" : "hidden"}>
                <div class="card">
            <div class="card-title">שפה / Language</div>
            <div class="chips" id="lang-chips" style="margin-bottom:14px;">${LANGS.map((l) => `<button type="button" class="chip ${l.key === getLang() ? "active" : ""}" data-lang-key="${l.key}">${l.name}</button>`).join("")}</div>
            <div class="card-title">עיצוב כרטיסי המנות</div>
            <div class="chips" id="cards-chips" style="margin-bottom:14px;">${DISH_STYLES.map(([k, label]) => `<button type="button" class="chip ${k === cardStyle ? "active" : ""}" data-cards-key="${k}">${label}</button>`).join("")}</div>
            <div class="card-title">מראה האפליקציה ${info("יש לבחור ערכת עיצוב. השינוי מיידי, ואפשר להחליף בכל רגע.")}</div>
            <div class="chips" id="theme-chips">${THEMES.map((t) => `<button type="button" class="chip ${t.key === currentTheme ? "active" : ""}" data-theme-key="${t.key}"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${t.color};margin-left:6px;"></span>${t.label}</button>`).join("")}</div>
        </div>
            </div>
        </div>
        <div class="px-sec set-sec" data-sec="staff">
            <div class="px-sh"><span class="px-ic" style="background:var(--danger-soft);">🔒</span><b>הרשאות ומצב עובד</b><span class="px-chev">${setOpen.has("staff") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("staff") ? "" : "hidden"}>
                <div class="card"><div class="checkbox-field"><input type="checkbox" id="f-producer-mode" ${producerOn ? "checked" : ""}><label for="f-producer-mode"><b>מודול יצרן</b> מוצרים עם אריזה, מדבקות, אלרגנים וערכים תזונתיים ${info("מוסיף את כפתור יצרן בתפריט. מתאים למי שמוכר מוצרים באריזה. אפשר להפעיל וליצור בכל זמן, והנתונים נשמרים.")}</label></div></div>
                <div class="card">
            <div class="card-title">מצב עובד ${info("נעילה בקוד: העובד רואה רק צילום קבלות, נשלחות לבדיקה שלך, וספירת מלאי, בלי מחירים ורווחים. זו נעילה נוחה למניעת בלבול, לא הגנת אבטחה מלאה.")}</div>
            ${pinSet ? `<div class="btn-row"><button class="btn btn-primary btn-small" id="btn-staff-on">🔒 נעל למצב עובד עכשיו</button>
                <button class="btn btn-secondary btn-small" id="btn-staff-pin">שנה קוד</button>
                <button class="btn btn-danger btn-small" id="btn-staff-off">בטל נעילה</button></div>`
              : `<button class="btn btn-secondary btn-small" id="btn-staff-pin">הגדר קוד</button>`}
        </div>
            </div>
        </div>
        <div class="px-sec set-sec" data-sec="tools">
            <div class="px-sh"><span class="px-ic" style="background:var(--surface-2);">🧰</span><b>כלים</b><span class="px-chev">${setOpen.has("tools") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("tools") ? "" : "hidden"}>
                <div class="card"><button class="btn btn-secondary btn-block" id="btn-producer">🏭 יצרן: מוצרים ומדבקות</button></div>
                <div class="card"><button class="btn btn-secondary btn-block" id="btn-demo">🧪 טען נתוני דוגמה</button></div>
                <div class="card"><button class="btn btn-danger btn-block" id="btn-reset">🗑 איפוס מערכת</button></div>
                <div class="card"><button class="btn btn-secondary btn-block" id="btn-files">📁 קבצים</button></div>
                <div class="card">
            <div class="card-title">ארכיון מחוקים</div>
            <button class="btn btn-secondary btn-small" id="btn-trash-open">🗑 פתח ארכיון ${trashCount}</button>
        </div>
                <div class="card">
            <div class="card-title">דיווח על תקלה ${info("אם משהו לא עובד: יש ללחוץ, לכתוב כמה מילים על מה קרה, ושתף את הדוח, וואטסאפ, מייל ועוד, או העתק אותו. הדוח לא נשלח אוטומטית לשום מקום ולא כולל חשבוניות או מחירים: רק גרסה, סוג מכשיר, כמה נתונים יש, והתקלות האחרונות.")}</div>
            <div class="btn-row"><button class="btn btn-secondary btn-small" id="btn-report-open">📝 דווח על תקלה</button></div>
        </div>
            </div>
        </div>
        <div class="px-sec set-sec" data-sec="help">
            <div class="px-sh"><span class="px-ic" style="background:var(--ok-soft);">🧭</span><b>עזרה ועל האפליקציה</b><span class="px-chev">${setOpen.has("help") ? "▾" : "◂"}</span></div>
            <div class="set-body" ${setOpen.has("help") ? "" : "hidden"}>
                <div class="card"><button class="btn btn-secondary btn-block" id="btn-tour">${t("settings.tour")}</button></div>
                <div class="card"><div class="card-title">הקלדת כמויות ${info("בגרמים מקלידים מספר שלם: 100, 1500. בקילוגרמים מקלידים עם נקודה: 0.100, 1.5. הנתונים נשמרים בגרמים בכל מקרה, ולכן אפשר להחליף בכל רגע.")}</div>
                    <select id="set-qty"><option value="g" ${getQtyMode() === "g" ? "selected" : ""}>גרמים, 100</option><option value="kg" ${getQtyMode() === "kg" ? "selected" : ""}>ק"ג עם נקודה, 0.100</option></select></div>
                <div class="card"><button class="btn btn-secondary btn-block" id="btn-wizard">🧭 שפה ומטבע</button></div>
                <div class="card">
            <div class="card-title">על האפליקציה ${info("גרסת טלפון עצמאית של KitchenCostPro - כל הנתונים נשמרים רק במכשיר הזה, בלי שרת. היא לא מסונכרנת עם הגרסה שבמחשב. יש להשתמש בייצוא וייבוא כדי להעביר נתונים בין השתיים.")}</div>
            <div class="hint"><b>גרסה:</b> ${APP_VERSION}</div>
        </div>
            </div>
        </div>
    `;
    container.querySelectorAll(".set-sec > .px-sh").forEach((hd) => {
        hd.onclick = () => {
            const sec = hd.parentElement, k = sec.dataset.sec, body = sec.querySelector(".set-body");
            if (setOpen.has(k)) setOpen.delete(k); else setOpen.add(k);
            body.hidden = !setOpen.has(k);
            hd.querySelector(".px-chev").textContent = setOpen.has(k) ? "▾" : "◂";
        };
    });
    container.querySelector("#f-producer-mode").onchange = async (e) => {
        await setSetting("producer_mode", e.target.checked);
        if (!e.target.checked && (await getSetting("role")) === "producer") await setSetting("role", "manager");
        toast(e.target.checked ? "מודול יצרן הופעל" : "מודול יצרן כובה");
        location.reload();
    };
    container.querySelector("#btn-demo").onclick = async () => {
        if (!(await confirmDialog("להוסיף נתוני דוגמה, חומרי גלם, מתכונים, מנות, חשבונית ומוצר יצרן?<br><br>הנתונים הקיימים שלך לא יימחקו, רק יתווספו פריטים חדשים."))) return;
        try { await loadDemoData(); toast("נתוני הדוגמה נטענו"); location.hash = "home"; } catch (e) { toast("הטעינה נכשלה: " + e.message); }
    };
    container.querySelector("#btn-reset").onclick = () => {
        const overlay = openModal(`
            <h2>איפוס מערכת</h2>
            <p>זה מוחק את כל הנתונים של המסעדה הזו: חומרי גלם, מתכונים, מנות, ספקים, חשבוניות וספירות. ההגדרות והתוספות נשארות. לא ניתן לשחזר. אם הגיבוי בענן פועל, הוא יתעדכן במצב הריק.</p>
            <div class="field"><label>כדי לאשר כתוב: מחק</label><input type="text" id="reset-word" autocomplete="off"></div>
            <div class="modal-actions"><button type="button" class="btn btn-secondary" id="reset-no">ביטול</button><button type="button" class="btn btn-danger" id="reset-yes" disabled>מחק הכול</button></div>`);
        const word = overlay.querySelector("#reset-word"), yes = overlay.querySelector("#reset-yes");
        word.oninput = () => { yes.disabled = !["מחק", "delete"].includes(word.value.trim().toLowerCase()); };
        overlay.querySelector("#reset-no").onclick = closeModal;
        yes.onclick = async () => {
            try { await dbClearWorkData(); closeModal(); toast("המערכת אופסה"); location.hash = "home"; location.reload(); } catch (e) { toast("האיפוס נכשל: " + e.message); }
        };
    };
    container.querySelector("#btn-producer").onclick = () => { location.hash = "producer"; };
    container.querySelector("#btn-files").onclick = () => { location.hash = "files"; };
    const cloudCard = container.querySelector("#cloud-card");
    if (cloudCard) renderCloudCard(cloudCard);
    // תוספות: מתג לכל יכולת. הפעלה/כיבוי מעדכנים את התפריט והמסכים
    container.querySelectorAll("input[data-addon]").forEach((c) => {
        c.onchange = async () => { await setAddon(c.dataset.addon, c.checked); toast(c.checked ? "Add-on הופעל" : "Add-on כובה"); renderSettingsPage(container); };
    });
    // המתג הישן של מודול יצרן וכפתור הקיצור: נשארים רק כשהתוספת פעילה (המתג עצמו עבר לתוספות)
    container.querySelector("#f-producer-mode").closest(".card").hidden = true;
    if (!addonOn("producer")) container.querySelector("#btn-producer").closest(".card").hidden = true;
    if (!addonOn("producer")) container.querySelector("#f-usdakey").closest(".card").hidden = true;
    container.querySelector("#btn-tour").onclick = async () => openTour({ role: (await getSetting("role")) || "manager" });
    container.querySelector("#set-qty").onchange = async (e) => { await saveQtyMode(e.target.value); toast("נשמר"); };
    container.querySelector("#btn-wizard").onclick = () => openSetupWizard({ onDone: () => location.reload() });


    container.querySelector("#btn-save-usda").onclick = async () => { await setUsdaKey(container.querySelector("#f-usdakey").value); toast("נשמר"); };
    container.querySelectorAll("[data-lang-key]").forEach((b) => {
        b.onclick = async () => { await setSetting("language", b.dataset.langKey); location.reload(); };
    });
    container.querySelectorAll("[data-cards-key]").forEach((b) => {
        b.onclick = async () => {
            await setSetting("dish_card_style", b.dataset.cardsKey);
            container.querySelectorAll("[data-cards-key]").forEach((x) => x.classList.toggle("active", x === b));
        };
    });
    container.querySelectorAll("[data-theme-key]").forEach((b) => {
        b.onclick = async () => {
            await chooseTheme(b.dataset.themeKey);
            container.querySelectorAll("[data-theme-key]").forEach((x) => x.classList.toggle("active", x === b));
        };
    });

    const pinBtn = container.querySelector("#btn-staff-pin");
    if (pinBtn) pinBtn.onclick = () => openSetPinDialog(() => { toast("הקוד נשמר"); renderSettingsPage(container); });
    const onBtn = container.querySelector("#btn-staff-on");
    if (onBtn) onBtn.onclick = async () => { if (await confirmDialog("לנעול למצב עובד? כדי לפתוח תצטרך את הקוד.")) enterStaffMode(); };
    const offBtn = container.querySelector("#btn-staff-off");
    if (offBtn) offBtn.onclick = async () => { if (await confirmDialog("לבטל את הנעילה והקוד?")) { await removePin(); toast("הנעילה בוטלה"); renderSettingsPage(container); } };
    container.querySelector("#btn-trash-open").onclick = () => openTrashModal(() => renderSettingsPage(container));
    container.querySelector("#btn-report-open").onclick = async () => {
        const ov = openModal(`
            <h2>דיווח על תקלה</h2>
            <div class="hint" style="margin-bottom:6px;">הדוח לא נשלח אוטומטית. כאן אתה רואה בדיוק מה בו, כותב כמה מילים, מזין לאן לשלוח, פעם אחת, והיעד נשמר, ולוחץ שלח. הוא לא כולל חשבוניות או מחירים.</div>
            <div class="field"><label>מה קרה? לא חובה, אבל עוזר מאוד</label><textarea id="rp-note" rows="3" style="width:100%;" placeholder="באיזה מסך היית, מה לחצת, ומה ציפית שיקרה"></textarea></div>
            <div class="field"><label>לאן לשלוח</label><input type="text" id="rp-to" inputmode="email" placeholder="מספר טלפון או כתובת מייל" style="width:100%;"></div>
            <div class="card-title" style="margin:8px 0 4px;">הדוח</div>
            <pre id="rp-text" class="card" style="white-space:pre-wrap;font-size:12px;max-height:200px;overflow:auto;direction:ltr;text-align:left;margin:0 0 8px;"></pre>
            <div class="modal-actions" style="flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary" id="rp-clear">נקה יומן</button>
                <button type="button" class="btn btn-secondary" id="rp-copy">📋 העתק</button>
                <button type="button" class="btn btn-primary" id="rp-share">📤 שתף</button>
            </div>
            <button type="button" class="btn btn-secondary btn-block" id="rp-close" style="margin-top:8px;">סגור</button>`);
        const noteEl = ov.querySelector("#rp-note"), box = ov.querySelector("#rp-text");
        const refresh = async () => { box.textContent = await buildReport(noteEl.value); };
        noteEl.addEventListener("input", refresh);
        await refresh();
        const copy = async () => {
            const text = await buildReport(noteEl.value);
            try { await navigator.clipboard.writeText(text); toast("הדוח הועתק - הדבק אותו בהודעה"); }
            catch (e) {
                const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
                try { document.execCommand("copy"); toast("הדוח הועתק"); } catch (e2) { toast("ההעתקה נכשלה"); }
                ta.remove();
            }
        };
        ov.querySelector("#rp-copy").onclick = copy;
        // יעד הדוחות נשמר: מייל פותח הודעת מייל מוכנה, מספר טלפון פותח וואטסאפ מוכן, ובלי יעד נפתח תפריט השיתוף
        const toEl = ov.querySelector("#rp-to");
        try { toEl.value = (await getSetting("report_to")) || ""; } catch (e) { /* לא קריטי */ }
        ov.querySelector("#rp-share").onclick = async () => {
            const text = await buildReport(noteEl.value);
            const to = toEl.value.trim();
            try { await setSetting("report_to", to); } catch (e) { /* לא קריטי */ }
            if (to.includes("@")) { window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent("דוח תקלה - KitchenCostPro")}&body=${encodeURIComponent(text.slice(0, 1800))}`; return; }
            if (/\d{7,}/.test(to)) { window.open(whatsappUrl(text, to), "_blank"); return; }
            if (navigator.share) { try { await navigator.share({ title: "דוח תקלה - KitchenCostPro", text }); } catch (e) { /* בוטל */ } }
            else await copy();
        };
        ov.querySelector("#rp-clear").onclick = async () => { clearErrorLog(); toast("היומן נוקה"); await refresh(); };
        ov.querySelector("#rp-close").onclick = closeModal;
    };

    container.querySelector("#f-autosave").onchange = async (e) => { await setSetting("scan_autosave", e.target.checked); toast("נשמר"); };

    bindShortcutChips(container.querySelector("#set-short"), [...(await getShortcuts())], saveShortcuts);
    container.querySelector("#btn-export").onclick = async () => {
        await downloadExport({ images: true });
        toast("גיבוי נשמר");
    };

    const fileInput = container.querySelector("#import-file");
    container.querySelector("#btn-import").onclick = () => fileInput.click();
    fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        if (!file) return;
        const el = container.querySelector("#import-error");
        el.style.display = "none";
        try {
            const text = await file.text();
            const s = inspectBackup(text); // בודק שהקובץ תקין לפני שנוגעים בנתונים
            const when = s.exportedAt ? new Date(s.exportedAt).toLocaleString("he-IL") : "לא ידוע";
            const ok = await confirmDialog(`הקובץ מכיל ${s.pantry} מוצרים, ${s.recipes} מתכונים, ${s.dishes} מנות. נוצר: ${when}.<br><br>השחזור יחליף את <b>כל</b> הנתונים של המסעדה הזו.${s.noImages ? "<br>זה גיבוי בלי תמונות, ולכן תמונות חשבוניות שקיימות היום יימחקו." : ""}${s.unknownStores.length ? "<br>הגיבוי מכיל נתונים שהגרסה הזו לא מכירה, הם לא ייכנסו. ייתכן שנוצר בגרסה חדשה יותר." : ""}<br><br>לפני כן יורד אוטומטית עותק של המצב הנוכחי, לשמירה למקרה שתתחרט. להמשיך?`);
            if (!ok) { fileInput.value = ""; return; }
            await downloadSafetyCopy();
            await importAndReplace(text);
            toast("הנתונים יובאו בהצלחה");
            location.hash = "pantry";
            location.reload();
        } catch (e) {
            el.textContent = e.message;
            el.style.display = "block";
        }
        fileInput.value = "";
    });
}
