// מסכי הענן: זרימת חיבור (כולל שאלה מה לעשות אם כבר יש גיבוי), כרטיס הגדרות, וטקסטים משותפים.
import { openModal, closeModal, toast, escapeHtml } from "../ui.js";
import { connectCloud, disconnectCloud, restoreFromCloud, runBackup, syncFromCloud, localHasData, getCloudStatus, saveNow, setCloudMode, isCloudAvailable, getClientId, setClientId, isCloudOrganized } from "./cloudGlue.js";

export const fmtWhen = (iso) => {
    if (!iso) return "עדיין לא";
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function ask({ title, text, buttons }) {
    return new Promise((resolve) => {
        const ov = openModal(`<h2>${title}</h2><p>${text}</p>
            <div class="btn-row" style="flex-direction:column;">${buttons.map((b, i) => `<button type="button" class="btn ${b.cls || "btn-secondary"}" data-i="${i}">${b.label}</button>`).join("")}</div>`);
        ov.querySelectorAll("[data-i]").forEach((el) => { el.onclick = () => { closeModal(); resolve(buttons[Number(el.dataset.i)].value); }; });
    });
}

// מתחבר לחשבון ומטפל במצבים: אין גיבוי / יש גיבוי וטלפון ריק / יש גיבוי וגם נתונים בטלפון.
// מחזיר "connected" | "restored" | "cancelled". לא זורק על ביטול של המשתמש.
export async function runConnectFlow() {
    let info;
    try { info = await connectCloud(); } catch (e) { toast(e.message || "ההתחברות נכשלה"); return "cancelled"; }
    const hasLocal = await localHasData();
    if (!info.exists) {
        try { await runBackup({ interactive: true, force: true }); toast("מחובר. הגיבוי הראשון נשמר בדרייב ✓"); } catch (e) { toast("מחובר, אבל הגיבוי נכשל: " + e.message); }
        return "connected";
    }
    if (!hasLocal) {
        const go = await ask({ title: "נמצא גיבוי בענן", text: `יש בדרייב גיבוי מתאריך ${fmtWhen(info.modifiedTime)}. לשחזר אותו לטלפון הזה?`, buttons: [{ label: "שחזר מהענן", cls: "btn-primary", value: "restore" }, { label: "לא עכשיו", value: "skip" }] });
        if (go === "restore") { try { await restoreFromCloud(); toast("הנתונים שוחזרו מהענן ✓"); return "restored"; } catch (e) { toast("השחזור נכשל: " + e.message); } }
        return "connected";
    }
    const choice = await ask({
        title: "יש כבר גיבוי בענן",
        text: `בדרייב יש גיבוי מתאריך ${fmtWhen(info.modifiedTime)}, ובטלפון הזה יש נתונים אחרים. <b>לא ניתן לשמור את שניהם</b>, צריך לבחור:`,
        buttons: [
            { label: "שחזר מהענן, הנתונים בטלפון יוחלפו", cls: "btn-primary", value: "restore" },
            { label: "החלף את הענן בנתוני הטלפון", cls: "btn-danger", value: "overwrite" },
            { label: "ביטול, לא להתחבר עכשיו", value: "cancel" },
        ],
    });
    if (choice === "restore") { try { await restoreFromCloud(); toast("הנתונים שוחזרו מהענן ✓"); return "restored"; } catch (e) { toast("השחזור נכשל: " + e.message); return "cancelled"; } }
    if (choice === "overwrite") { try { await runBackup({ interactive: true, force: true }); toast("הענן עודכן מנתוני הטלפון ✓"); return "connected"; } catch (e) { toast("הגיבוי נכשל: " + e.message); return "cancelled"; } }
    await disconnectCloud();
    return "cancelled";
}

// טיפול בהתנגשות (בענן קיימת גרסה ממכשיר אחר) או בהרשאה שפגה, מתוך לחיצה של המשתמש
export async function resolveCloudIssue() {
    const st = getCloudStatus();
    if (st.state === "conflict") {
        const c = await ask({
            title: "הענן השתנה ממכשיר אחר",
            text: "מישהו, או מכשיר אחר שלך, שמר גיבוי חדש יותר בדרייב. לא ניתן לשמור את שניהם.",
            buttons: [{ label: "שחזר מהענן, נתוני הטלפון יוחלפו", cls: "btn-primary", value: "restore" }, { label: "החלף את הענן בנתוני הטלפון", cls: "btn-danger", value: "overwrite" }, { label: "אחר כך", value: "later" }],
        });
        if (c === "restore") { try { await restoreFromCloud(); toast("שוחזר מהענן ✓"); } catch (e) { toast("השחזור נכשל: " + e.message); } }
        else if (c === "overwrite") { try { await runBackup({ interactive: true, force: true }); toast("הענן עודכן ✓"); } catch (e) { toast(e.message); } }
    } else {
        if (st.mode === "manual") { try { await saveNow(); toast("הגיבוי נשמר ✓"); } catch (e) { toast(e.message); } return; }
        const p = await syncFromCloud({ interactive: true }); // קודם מורידים אם מכשיר אחר שמר, ורק אז מגבים
        if (p.pulled) { location.reload(); return; }
        if (p.conflict) return resolveCloudIssue();
        if (p.needsAuth) { toast("ההתחברות לא הושלמה"); return; }
        try { const r = await runBackup({ interactive: true }); toast(r && r.needsAuth ? "ההתחברות לא הושלמה" : "הגיבוי נשמר ✓"); } catch (e) { toast(e.message); }
    }
}

const STATE_TEXT = {
    idle: "מחובר ✓", backing: "מגבה...", conflict: "⚠ בענן קיימת גרסה ממכשיר אחר", "needs-auth": "⚠ נדרש אישור מחדש כדי לגבות", error: "⚠ הגיבוי נכשל",
};

// כרטיס הגדרות. container = אלמנט שבו מציירים. onChange נקרא אחרי שינוי מצב
export async function renderCloudCard(container, onChange = () => {}) {
    const available = await isCloudAvailable();
    const st = getCloudStatus();
    if (!available) {
        container.innerHTML = `<div class="card-title">☁️ גיבוי בענן, Google Drive</div>
            <div class="hint">עדיין לא הוגדר מזהה לקוח של Google, ולכן לא ניתן להתחבר. זה נעשה פעם אחת על ידי מי שמפעיל את האפליקציה.</div>
            <div class="field" style="margin-top:8px;"><label>מזהה לקוח, Client ID</label><input type="text" id="cc-id" dir="ltr" placeholder="xxxx.apps.googleusercontent.com" value="${escapeHtml(await getClientId())}"></div>
            <button class="btn btn-secondary btn-small" id="cc-save-id">שמירה</button>`;
        container.querySelector("#cc-save-id").onclick = async () => { await setClientId(container.querySelector("#cc-id").value); toast("נשמר"); renderCloudCard(container, onChange); };
        return;
    }
    if (!st.enabled) {
        container.innerHTML = `<div class="card-title">☁️ גיבוי בענן, Google Drive</div>
            <div class="hint">שומר את הנתונים והתמונות בתיקייה KitchenCostPro בדרייב שלך. האפליקציה רואה רק קבצים שהיא יצרה.</div>
            <button class="btn btn-primary btn-block" id="cc-connect" style="margin-top:8px;">התחבר עם Google</button>`;
        container.querySelector("#cc-connect").onclick = async () => { await runConnectFlow(); renderCloudCard(container, onChange); onChange(); };
        return;
    }
    const organized = await isCloudOrganized();
    container.innerHTML = `<div class="card-title">☁️ גיבוי בענן, Google Drive</div>
        <div class="card-row"><span>${STATE_TEXT[st.state] || "מחובר ✓"}</span><span class="muted">גיבוי אחרון: ${fmtWhen(st.lastBackup)}</span></div>
        <div class="seg" id="cc-mode" style="margin-top:8px;">${[["auto", "אוטומטי"], ["manual", "ידני"]].map(([v, t]) => `<button type="button" data-mode="${v}" class="${st.mode === v ? "active" : ""}">${t}</button>`).join("")}</div>
        <div class="hint" style="margin-top:6px;">${st.mode === "auto" ? "הנתונים נשמרים ומתעדכנים לבד" : "שמירה ושחזור רק בלחיצה"}</div>
        <div class="btn-row" style="margin-top:8px;flex-wrap:wrap;">
            ${st.mode === "manual" ? '<button class="btn btn-primary btn-small" id="cc-now">שמירת גיבוי</button>' : ""}
            ${st.mode === "auto" && (st.state === "conflict" || st.state === "needs-auth" || st.state === "error") ? '<button class="btn btn-primary btn-small" id="cc-fix">אישור וגיבוי</button>' : ""}
            <button class="btn btn-secondary btn-small" id="cc-restore">שחזור נתונים</button>
            ${organized ? "" : '<button class="btn btn-secondary btn-small" id="cc-organize">סדר קבצים בדרייב</button>'}
            <button class="btn btn-secondary btn-small" id="cc-off">התנתק</button>
        </div>
        ${organized ? '<div class="hint" style="margin-top:6px;">הקבצים בדרייב מסודרים: מתכונים לפי קטגוריה, וחשבוניות לפי ספק וחודש.</div>' : ""}`;
    const re = () => { renderCloudCard(container, onChange); onChange(); };
    container.querySelectorAll("#cc-mode [data-mode]").forEach((x) => { x.onclick = async () => { await setCloudMode(x.dataset.mode); re(); }; });
    const now = container.querySelector("#cc-now");
    if (now) now.onclick = async () => { try { const r = await saveNow(); toast(r && r.needsAuth ? "ההתחברות לא הושלמה" : "הגיבוי נשמר ✓"); } catch (e) { toast(e.message); } re(); };
    const org = container.querySelector("#cc-organize");
    if (org) org.onclick = async () => {
        const go = await ask({ title: "סידור הקבצים בדרייב", text: "מתכונים יועברו לתיקיות לפי קטגוריה, וחשבוניות לתיקיות לפי ספק וחודש, עם שמות קריאים. הקבצים רק מועברים ומשנים שם. שום קובץ לא נמחק ולא מועלה מחדש, ולפני כן נשמר עותק של הנתונים.", buttons: [{ label: "סדר", cls: "btn-primary", value: "yes" }, { label: "ביטול", value: "no" }] });
        if (go !== "yes") return;
        try { const r = await runBackup({ interactive: true, organize: true }); toast(r && r.conflict ? "בענן קיימת גרסה ממכשיר אחר, אין שינוי" : `הקבצים סודרו ✓, ${(r && r.movedFiles) || 0} הועברו`); } catch (e) { toast(e.message); }
        re();
    };
    const fix = container.querySelector("#cc-fix");
    if (fix) fix.onclick = async () => { await resolveCloudIssue(); re(); };
    container.querySelector("#cc-restore").onclick = async () => {
        const go = await ask({ title: "שחזור נתונים", text: "הנתונים בטלפון יוחלפו בגיבוי שבדרייב. להמשיך?", buttons: [{ label: "שחזור", cls: "btn-danger", value: "yes" }, { label: "ביטול", value: "no" }] });
        if (go === "yes") { try { await restoreFromCloud(); toast("שוחזר ✓"); } catch (e) { toast("השחזור נכשל: " + e.message); } }
        re();
    };
    container.querySelector("#cc-off").onclick = async () => { await disconnectCloud(); toast("הגיבוי בענן כבוי. הקבצים בדרייב נשארים."); re(); };
}
