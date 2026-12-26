import { scanInvoiceImage, applyScannedInvoice, rejectMatch } from "../repo/scanRepo.js";
import { supNorm } from "../scanMatch.js";
import { getSetting, setSetting } from "../repo/settingsRepo.js";
import { getAgentKey } from "../agent.js";
import { listSuppliers, addSupplier } from "../repo/suppliersRepo.js";
import { CATEGORY_GROUPS, UNIT_TYPES, UNIT_TYPE_LABELS } from "../constants.js";
import { h, openModal, closeModal, toast, escapeHtml, info, busy, attemptClose, cur } from "../ui.js";
import { compressImage } from "../imageUtil.js";
import { rotateImage } from "../imageRotate.js";
import { openBoxesTrial } from "./invoiceBoxesModal.js";
import { addToQueue } from "../repo/scanQueue.js";
import { FILE_ACCEPT, DOC_ACCEPT } from "../filePrep.js";
import { driveButtonHtml, pickFromDrive, warmDrivePicker, ONEDRIVE_LOGO } from "../cloud/drivePicker.js";
import { logError } from "../errorLog.js";
import { priceChanges, findDuplicateInvoice } from "../repo/suppliersRepo.js";
import { linkAfterInvoice } from "./autoLinkModal.js";
import { duplicateHtml } from "./duplicateWarn.js";
import { depositTotal } from "../deposits.js";
import { totalsReference, vatLines, reconcileGap, depositFromKind } from "../invoiceParse.js";
import { showPriceChangesDialog } from "./priceAlerts.js";
import { linkPromos } from "../deals.js";
import { promoBadge, promoDetails, bindPromoBadges } from "./promoBadge.js";

// שורה שנראית כמו מבצע/הנחה: שם עם "מבצע"/"הנחה"/"3 ב-50", או כמות/מחיר שליליים. רק לשורות כאלה מוצג כפתור "זו שורת מבצע".
const promoLike = (it) => /מבצע|הנחה|\d\s*ב[-־\s]*\d/.test(String(it.name || "")) || parseFloat(it.unit_price) < 0 || parseFloat(it.quantity) < 0;

// שם ספק להשוואה: בלי "בע"מ", סימנים ורווחים

// סוג שורה לפי הדגלים: product / deposit_returnable / deposit_nonreturnable / fee / promo
const kindOf = (it) => (it.promo ? "promo" : it.fee ? "fee" : it.deposit === "bottle" ? "deposit_nonreturnable" : it.deposit ? "deposit_returnable" : "product");
const KIND_OPTIONS = [["product", "מוצר"], ["deposit_returnable", "פיקדון שחוזר לספק"], ["deposit_nonreturnable", "פיקדון שלא חוזר"], ["fee", "חיוב נלווה, אגרה, משלוח"], ["promo", "מבצע או הנחה"]];

// שורה ריקה של פיקדון/חיוב (מחיוב שנמצא בטקסט החשבונית ולא בשורות)
const unplacedToItem = (u) => ({ name: u.text, orig_name: u.text, quantity: u.quantity, unit_price: u.unit_price, promo: false, fee: u.line_kind === "fee", qty_fixed: false, deposit: depositFromKind(u.line_kind, u.text), guess_category: null, guess_unit: null, default_factor: null, discount_applied: 0, list_unit_price: null, matched_pantry_item_id: null, auto_matched: null, matched_category: null, matched_price: null, matched_unit_type: null, known_suppliers: [], suggestions: [] });

function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export async function openScanModal({ supplierAware, onDone, initialFile = null }) {
    const apiKey = await getAgentKey();
    const autoSaveEnabled = !!(await getSetting("scan_autosave"));
    const suppliers = supplierAware ? await listSuppliers() : [];

    const overlay = openModal(`
        <h2>סריקת חשבונית ${info(`יש לצלם או להעלות תמונה של חשבונית - יזוהו ממנה ${supplierAware ? "ספק, תאריך ו" : ""}מוצרים אוטומטית.`)}</h2>
        <div id="scan-upload-area">
            <div class="btn-row">
                <button type="button" class="btn btn-accent" id="btn-pick-camera">צלם</button>
                <button type="button" class="btn btn-secondary" id="btn-pick-gallery">🖼️ גלריה</button>
            </div>
            <button type="button" class="btn btn-secondary btn-block" id="btn-pick-any" style="margin-top:8px;">${ONEDRIVE_LOGO}📁 קבצים, PDF, Word, Excel, OneDrive</button>
            ${driveButtonHtml("btn-pick-drive")}
            <input type="file" id="scan-file-camera" accept="image/*" capture="environment" style="display:none">
            <input type="file" id="scan-file-gallery" accept="image/*" style="display:none">
            <input type="file" id="scan-file-any" accept="${DOC_ACCEPT}" style="display:none">
            <button type="button" class="btn btn-secondary btn-small" id="btn-boxes" style="margin-top:8px;">🧪 עריכת חשבונית</button>
            <input type="file" id="scan-file-boxes" accept="image/*" style="display:none">
            <div class="error-msg"></div>
        </div>
        <div id="scan-loading" style="display:none;text-align:center;padding:24px;color:#666;">קורא את החשבונית...</div>
        <div id="scan-results" style="display:none;">
            <div id="scan-rotate" style="display:none;gap:8px;align-items:center;margin-bottom:8px;">
                <img id="scan-thumb" alt="תמונת החשבונית" style="max-width:96px;max-height:72px;border:1px solid #ddd;border-radius:6px;">
                <button type="button" class="btn btn-secondary btn-small" id="btn-rotate">🔄 סיבוב התמונה וקריאה מחדש</button>
            </div>
            <div class="hint-warn" id="scan-skipped" style="display:none;"></div>
            <div class="hint-warn" id="scan-returns" style="display:none;"></div>
            <div class="hint-warn" id="scan-pages" style="display:none;"></div>
            ${supplierAware ? `
            <div class="field">
                <label>ספק ${info("בחירת ספק תשמור זאת גם כחשבונית בדף הספקים, ותעדכן את הקניות בדף המלאי. בלי בחירה - רק המחיר בחומרי הגלם יתעדכן.")}</label>
                <div class="hint-warn" id="scan-sup-unknown" style="display:none;">לא זוהה ספק. יש לבחור או להוסיף ידנית.</div>
                <select id="scan-supplier">
                    <option value="">ללא שיוך לחשבונית, רק עדכון חומרי גלם</option>
                    ${suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("")}
                    <option value="__manual__">➕ ספק חדש</option>
                </select>
                <input type="text" id="scan-new-supplier" maxlength="60" placeholder="שם הספק" aria-label="שם הספק" style="display:none;margin-top:6px;">
                <div class="hint" id="scan-sup-detected" style="display:none;">השם נקרא מהחשבונית. אפשר לתקן אותו.</div>
                <div class="hint-warn" id="scan-no-supplier" style="display:none;">לא נבחר ספק - החשבונית לא תישמר בדף הספקים, רק חומרי הגלם יתעדכן.</div>
            </div>
            <div class="field"><label>תאריך</label><input type="date" id="scan-date" value="${todayLocal()}"></div>
            <div class="checkbox-field" id="scan-petty-wrap" style="display:none;"><input type="checkbox" id="scan-petty"><label for="scan-petty">קופה קטנה</label></div>
            <div class="field" id="scan-purchaser-wrap" style="display:none;"><input type="text" id="scan-purchaser" placeholder="מי רכש"></div>
            ` : ""}
            <div id="scan-summary" style="margin-bottom:8px;"></div>
            <div id="scan-autosave" class="hint-warn" style="display:none;"></div>
            <div id="scan-items-box"></div>
            <div class="card-row" style="font-weight:700;margin:8px 0 2px;"><span>סה"כ השורות</span><span id="scan-sum">${cur()}0.00</span></div>
            <div id="scan-vat"></div>
            <div class="hint-warn" id="scan-total-warn" style="display:none;"></div>
            <div class="card-row" style="font-weight:700;margin:8px 0;"><span>סה"כ החשבונית, לפי השורות שמעל</span><span id="scan-total">${cur()}0.00</span></div>
            <div class="error-msg" id="scan-apply-error"></div>
            <div class="modal-actions">
                <button class="btn btn-secondary" id="btn-cancel">ביטול</button>
                <button class="btn btn-primary" id="btn-apply">אישור ושמירה</button>
            </div>
        </div>
        <div class="modal-actions" id="scan-cancel-only">
            <button class="btn btn-secondary" id="btn-cancel2">ביטול</button>
        </div>
    `);

    let autoTimer = null;
    const stopAuto = () => { if (autoTimer) { clearInterval(autoTimer); autoTimer = null; } const b = overlay.querySelector("#scan-autosave"); if (b) b.style.display = "none"; };
    overlay.querySelector("#btn-cancel2").onclick = () => { stopAuto(); attemptClose(overlay); };
    // כל עריכה/לחיצה במסך הבדיקה עוצרת את השמירה האוטומטית
    overlay.querySelector("#scan-results").addEventListener("input", stopAuto);
    overlay.querySelector("#scan-items-box").addEventListener("pointerdown", stopAuto);

    let scannedItems = [];
    let scannedSkipped = 0; // שורות שלא נקראו במלואן
    let scannedReturns = []; // החזרות/זיכויים: מוצגים ונספרים בסכום, לא משנים מחיר
    let scannedFile = null;
    let scannedAttachment = null; // הקובץ שיישמר עם החשבונית (תמונה מכווצת / PDF / המסמך המקורי)
    let printedTotal = null;
    let printedSupplier = ""; // שם הספק כפי שנקרא מהחשבונית (לזכירת כתיב אחר של אותו ספק)
    let scannedNumber = null;
    let dupShown = ""; // אזהרת כפילות שכבר הוצגה: לחיצה שנייה שומרת
    let scannedVat = null; // סיכומי המע"מ כפי שמודפסים בחשבונית
    let scannedUnplaced = []; // חיובים שנמצאו בטקסט החשבונית ולא כשורה: מוצעים להוספה כשיש פער בסכום
    let scannedPageInfo = null;
    const pettyShow = overlay.querySelector("#scan-petty-show");
    if (pettyShow) pettyShow.onclick = () => { pettyShow.style.display = "none"; overlay.querySelector("#scan-petty-wrap").style.display = "flex"; overlay.querySelector("#scan-petty").checked = true; overlay.querySelector("#scan-purchaser-wrap").style.display = "block"; };
    const pettyBox = overlay.querySelector("#scan-petty");
    if (pettyBox) pettyBox.addEventListener("change", () => { overlay.querySelector("#scan-purchaser-wrap").style.display = pettyBox.checked ? "block" : "none"; });
    if (supplierAware) {
        const supSel = overlay.querySelector("#scan-supplier");
        const warn = overlay.querySelector("#scan-no-supplier");
        const newName = overlay.querySelector("#scan-new-supplier");
        const syncWarn = () => {
            warn.style.display = supSel.value ? "none" : "block";
            newName.style.display = supSel.value === "__manual__" ? "block" : "none";
            if (supSel.value) overlay.querySelector("#scan-sup-unknown").style.display = "none";
            if (supSel.value !== "__manual__") overlay.querySelector("#scan-sup-detected").style.display = "none";
        };
        supSel.addEventListener("change", () => { if (supSel.value === "__manual__") setTimeout(() => newName.focus(), 0); });
        supSel.addEventListener("change", syncWarn);
        supSel.addEventListener("change", () => { if (scannedItems.length) { captureInputs(); renderResults(); } }); // שאלת "ספק נוסף" תלויה בספק שנבחר
        overlay.__syncSupplierWarn = syncWarn;
        syncWarn();
    }

    overlay.querySelector("#btn-pick-camera").onclick = () => openInAppCamera();
    overlay.querySelector("#btn-pick-gallery").onclick = () => overlay.querySelector("#scan-file-gallery").click();
    const boxesInput = overlay.querySelector("#scan-file-boxes");
    overlay.querySelector("#btn-boxes").onclick = () => boxesInput.click();
    boxesInput.addEventListener("change", (e) => { e.stopPropagation(); if (boxesInput.files[0]) openBoxesTrial(boxesInput.files[0]); });
    overlay.querySelector("#btn-pick-any").onclick = () => overlay.querySelector("#scan-file-any").click();

    // מצלמה בתוך האפליקציה (מבקשת הרשאה בעצמה). אם היא לא זמינה/נדחתה - חוזרים לשיטת הקלט הרגילה.
    async function openInAppCamera() {
        const fallback = () => overlay.querySelector("#scan-file-camera").click();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fallback();
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        } catch (e) {
            return fallback();
        }
        const cam = document.createElement("div");
        cam.style.cssText = "position:fixed;inset:0;z-index:100;background:#000;display:flex;flex-direction:column;";
        cam.innerHTML = `
            <video autoplay playsinline muted style="flex:1;min-height:0;width:100%;object-fit:contain;"></video>
            <div style="display:flex;gap:10px;padding:14px;background:#111;">
                <button type="button" class="btn btn-secondary" style="flex:1;" id="cam-cancel">ביטול</button>
                <button type="button" class="btn btn-primary" style="flex:2;" id="cam-shoot">📸 צלם</button>
            </div>`;
        document.body.appendChild(cam);
        const video = cam.querySelector("video");
        video.srcObject = stream;
        const stop = () => { stream.getTracks().forEach((t) => t.stop()); cam.remove(); };
        cam.querySelector("#cam-cancel").onclick = stop;
        cam.querySelector("#cam-shoot").onclick = () => {
            if (!video.videoWidth) return;
            const canvas = document.createElement("canvas");
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            canvas.getContext("2d").drawImage(video, 0, 0);
            canvas.toBlob((blob) => {
                stop();
                if (blob) processFile(new File([blob], "invoice.jpg", { type: "image/jpeg" }));
            }, "image/jpeg", 0.92);
        };
    }

    const onFileChosen = (e) => processFile(e.target.files[0]);

    const isImage = (f) => !!f && String(f.type || "").startsWith("image/");
    let thumbUrl = null;
    const showThumb = () => {
        const bar = overlay.querySelector("#scan-rotate");
        if (thumbUrl) URL.revokeObjectURL(thumbUrl);
        thumbUrl = isImage(scannedAttachment) ? URL.createObjectURL(scannedAttachment) : null;
        bar.style.display = thumbUrl ? "flex" : "none";
        if (thumbUrl) overlay.querySelector("#scan-thumb").src = thumbUrl;
    };
    // סיבוב ידני: 90 מעלות בכל לחיצה, ואז קריאה מחדש בלי בדיקת כיוון אוטומטית
    const rotateAndRead = async (source) => {
        const turned = await rotateImage(source, 90);
        turned.keepRotation = true;
        processFile(turned);
    };
    overlay.querySelector("#btn-rotate").onclick = () => rotateAndRead(scannedAttachment);

    const processFile = async (file) => {
        if (!file) return;
        scannedFile = file;
        scannedAttachment = null;
        overlay.querySelector("#btn-scan-anyway")?.remove();
        overlay.querySelector("#scan-results").style.display = "none";
        overlay.querySelector("#scan-upload-area").style.display = "none";
        overlay.querySelector("#scan-loading").style.display = "block";
        overlay.querySelector("#scan-cancel-only").style.display = "none";
        try {
            const loading = overlay.querySelector("#scan-loading");
            loading.textContent = "קורא את החשבונית...";
            const data = await scanInvoiceImage(apiKey, file, (n, total) => {
                loading.textContent = `השרת עמוס, מנסה שוב, ${n}/${total}...`;
            });
            scannedItems = data.items || [];
            if (!scannedItems.length) throw new Error(data.skipped_lines ? "לא נקראו שורות תקינות מהחשבונית. יש לנסות לצלם שוב, ישר, באור טוב, כל העמוד בתמונה, או להוסיף ידנית." : "לא זוהו מוצרים בחשבונית. יש לנסות לצלם שוב, ישר, באור טוב, או להוסיף ידנית.");
            scannedSkipped = data.skipped_lines || 0;
            scannedUnplaced = data.unplaced || [];
            scannedPageInfo = data.page_info || null;
            scannedReturns = data.returns || [];
            // מוצר חדש: קטגוריה ויחידה מוצעות אוטומטית (אפשר לשנות)
            for (const it of scannedItems) {
                if (!it.matched_pantry_item_id) {
                    if (it.guess_category && !it._cat) { it._cat = it.guess_category; it._catGuessed = true; }
                    if (it.guess_unit && !it._unit) it._unit = it.guess_unit;
                }
            }
            let detectedNew = false;
            printedTotal = data.invoice_total;
            scannedVat = data.vat || null;
            scannedNumber = data.invoice_number || null;
            scannedAttachment = data.attachment || null;
            showThumb();
            if (data.partial) toast("הקובץ ישן - הקריאה עשויה להיות חלקית, יש לבדוק את השורות");
            if (supplierAware) {
                if (data.invoice_date) overlay.querySelector("#scan-date").value = data.invoice_date;
                if (data.supplier_name) {
                    const sel = overlay.querySelector("#scan-supplier");
                    const want = supNorm(data.supplier_name);
                    const real = [...sel.options].filter((o) => o.value && o.value !== "__manual__" && o.value !== "__new__");
                    printedSupplier = data.supplier_name;
                    const aliasMap = (await getSetting("supplier_aliases", {})) || {};
                    const hit = real.find((o) => o.textContent.trim() === data.supplier_name.trim())
                        || real.find((o) => String(aliasMap[want]) === o.value)
                        || (data.supplier_match && real.find((o) => o.textContent.trim() === String(data.supplier_match).trim()))
                        || real.find((o) => supNorm(o.textContent) === want)
                        || real.find((o) => { const n = supNorm(o.textContent); return n.length >= 4 && want.length >= 4 && (n.includes(want) || want.includes(n)); });
                    if (hit) sel.value = hit.value;
                    else {
                        // ספק שזוהה בחשבונית ועדיין לא קיים: השם נכנס לשדה שם ספק חדש, וניתן לעריכה תמיד
                        sel.value = "__manual__";
                        overlay.querySelector("#scan-new-supplier").value = data.supplier_name.trim();
                        detectedNew = true;
                    }
                }
            }
            if (overlay.__syncSupplierWarn) overlay.__syncSupplierWarn();
            if (detectedNew) overlay.querySelector("#scan-sup-detected").style.display = "block";
            if (supplierAware) overlay.querySelector("#scan-sup-unknown").style.display = overlay.querySelector("#scan-supplier").value ? "none" : "block";
            // חיוב שנמצא בטקסט החשבונית והפער בסכום שווה לו בדיוק: מתווסף לבד, בלי אישור (רק בקריאה הראשונה, לא תוך כדי עריכה)
            {
                const sum0 = scannedItems.reduce((n, si) => n + (si.promo || si.deposit_return ? -1 : 1) * (parseFloat(si.quantity) || 0) * (parseFloat(si.unit_price) || 0), scannedReturns.reduce((n, r) => n + (Number(r.amount) || 0), 0));
                const rec0 = reconcileGap(sum0, totalsReference(scannedVat, printedTotal), scannedUnplaced);
                if (rec0 && rec0.status === "missing" && rec0.match) {
                    for (const u of rec0.match) { u._added = true; u._auto = true; scannedItems.push(unplacedToItem(u)); }
                    toast("נוספה לבד שורה שחסרה בחשבונית");
                }
            }
            renderResults();
        } catch (err) {
            logError("scan", err);
            overlay.querySelector("#scan-loading").style.display = "none";
            overlay.querySelector("#scan-upload-area").style.display = "block";
            overlay.querySelector("#scan-cancel-only").style.display = "flex";
            const el = overlay.querySelector("#scan-upload-area .error-msg");
            el.textContent = err.message;
            el.style.display = "block";
            // התמונה כבר נבחרה - מאפשרים ניסיון חוזר בלחיצה אחת, בלי לצלם מחדש
            if (err.queueable && !overlay.querySelector("#btn-scan-queue")) {
                const qb = h(`<button type="button" class="btn btn-secondary btn-block" id="btn-scan-queue" style="margin-top:8px;">⏳ שמירה לעיבוד מאוחר</button>`);
                el.after(qb);
                qb.onclick = async () => {
                    await addToQueue(await compressImage(scannedFile));
                    closeModal();
                    toast("התמונה נשמרה בתור - תופיע במסך הבית כשתרצה לעבד");
                    if (onDone) onDone();
                };
            }
            if (err.notInvoice) {
                overlay.querySelector("#btn-scan-retry")?.remove();
                const ab = h(`<button type="button" class="btn btn-secondary btn-block" id="btn-scan-anyway" style="margin-top:8px;">זו חשבונית, להמשיך</button>`);
                el.after(ab);
                ab.onclick = () => { ab.remove(); scannedFile.forceInvoice = true; processFile(scannedFile); };
            } else if (!overlay.querySelector("#btn-scan-retry")) {
                const rb = h(`<button type="button" class="btn btn-primary btn-block" id="btn-scan-retry" style="margin-top:8px;">🔄 ניסיון חוזר עם אותה תמונה</button>`);
                el.after(rb);
                rb.onclick = () => { rb.remove(); processFile(scannedFile); };
            }
            // תמונה שלא נקראה: אפשר לסובב ביד ולנסות שוב
            if (isImage(scannedFile) && !overlay.querySelector("#btn-scan-turn")) {
                const tb = h(`<button type="button" class="btn btn-secondary btn-block" id="btn-scan-turn" style="margin-top:8px;">🔄 סיבוב התמונה וקריאה מחדש</button>`);
                el.after(tb);
                tb.onclick = () => { tb.remove(); overlay.querySelector("#btn-scan-retry")?.remove(); rotateAndRead(scannedFile); };
            }
        }
    };
    overlay.querySelector("#scan-file-camera").addEventListener("change", onFileChosen);
    overlay.querySelector("#scan-file-gallery").addEventListener("change", onFileChosen);
    overlay.querySelector("#scan-file-any").addEventListener("change", onFileChosen);
    const driveBtn = overlay.querySelector("#btn-pick-drive");
    if (driveBtn) {
        warmDrivePicker();
        driveBtn.onclick = async () => {
            const errEl = overlay.querySelector("#scan-upload-area .error-msg");
            try {
                driveBtn.disabled = true;
                const file = await pickFromDrive();
                driveBtn.disabled = false;
                if (file) processFile(file);
            } catch (e) { driveBtn.disabled = false; if (errEl) { errEl.textContent = e.message; errEl.style.display = "block"; } }
        };
    }

    // שומר את מה שהוקלד בשדות לפני ציור מחדש (כדי שלחיצה על "כן/לא" לא תמחק עריכות)
    function captureInputs() {
        scannedItems.forEach((it, idx) => {
            const g = (id) => overlay.querySelector(`#${id}-${idx}`);
            if (!g("scan-name")) return;
            it.name = g("scan-name").value;
            it.quantity = g("scan-qty").value;
            it.unit_price = g("scan-price").value;
            it._case = g("scan-case").value;
            if (g("scan-pack")) { it._pack = g("scan-pack").value; it._packUnit = g("scan-pack-unit").value; }
            it._frozen = g("scan-frozen").checked;
            if (g("scan-cat") && !g("scan-cat").disabled) it._cat = g("scan-cat").value;
            if (g("scan-unit")) it._unit = g("scan-unit").value;
            if (g("scan-unit-amount")) it._unitAmount = g("scan-unit-amount").value;
        });
    }

    // החלפת סוג שורה ידנית: מוצר / פיקדון / חיוב נלווה / מבצע. שורה שאינה מוצר לא מחוברת לחומרי הגלם
    const applyKind = (it, k) => {
        it.promo = k === "promo";
        it.fee = k === "fee";
        it.deposit = k === "deposit_returnable" ? depositFromKind("deposit_returnable", it.name) : k === "deposit_nonreturnable" ? "bottle" : null;
        if (k !== "product") Object.assign(it, { matched_pantry_item_id: null, matched_category: null, matched_price: null, matched_unit_type: null, auto_matched: null, _manual: null, known_suppliers: [], suggestions: [] });
    };

    // סוג היחידה האפקטיבי של השורה (מוצר קיים - לפי חומרי הגלם; חדש - לפי הבחירה)
    const rowUnit = (it) => (it.matched_pantry_item_id ? it.matched_unit_type : it._unit || "weight");

    // שאלת "ספק נוסף": מוצר מותאם שכבר ידוע לו ספק אחר, והחשבונית מספק שנבחר ושונה מהם
    const supplierName = (id) => { if (id === "__manual__") return overlay.querySelector("#scan-new-supplier").value.trim() || "ספק חדש"; const o = [...overlay.querySelectorAll("#scan-supplier option")].find((x) => x.value === String(id)); return o ? o.textContent.replace(/^➕ צור ספק חדש:\s{0,3}/, "").trim() : "ספק קודם"; };
    const askSupplier = (it) => {
        if (!supplierAware || !it.matched_pantry_item_id || !(it.known_suppliers && it.known_suppliers.length)) return null;
        const sel = overlay.querySelector("#scan-supplier").value;
        if (!sel || it.known_suppliers.includes(Number(sel))) return null;
        return { current: sel };
    };

    function renderResults() {
        overlay.querySelector("#scan-loading").style.display = "none";
        overlay.querySelector("#scan-results").style.display = "block";
        overlay.__dirty = true; // יש תוצאות סריקה שטרם נשמרו
        { const sk = overlay.querySelector("#scan-skipped"); if (sk) { sk.style.display = scannedSkipped ? "block" : "none"; sk.textContent = scannedSkipped ? `${scannedSkipped} שורות בחשבונית לא נקראו במלואן, חסרה כמות או מחיר, ולכן לא מופיעות. יש לבדוק מול החשבונית ולהוסיף ידנית אם צריך.` : ""; } }
        {
            const rt = overlay.querySelector("#scan-returns");
            rt.style.display = scannedReturns.length ? "block" : "none";
            rt.innerHTML = scannedReturns.length ? `החזרות / זיכויים, לא משנים מחיר, נספרים בסכום:<br>${scannedReturns.map((r) => `${escapeHtml(r.name)}: ${cur()}${Number(r.amount).toFixed(2)}`).join("<br>")}` : "";
        }
        { const pg = overlay.querySelector("#scan-pages"); if (pg) { pg.style.display = scannedPageInfo ? "block" : "none"; pg.textContent = scannedPageInfo ? `נראה שזה עמוד ${scannedPageInfo.page} מתוך ${scannedPageInfo.pages}. ייתכן שחסרות שורות או סכומים.` : ""; } }
        const returnsSum = scannedReturns.reduce((n, r) => n + (Number(r.amount) || 0), 0);
        const box = overlay.querySelector("#scan-items-box");
        box.innerHTML = "";

        if (scannedItems.length === 0) {
            box.innerHTML = '<div class="muted">לא זוהו מוצרים בתמונה.</div>';
            overlay.querySelector("#scan-total").textContent = `${cur()}0.00`;
            return;
        }

        // סיכומי המע"מ כמו בחשבונית (רק מה שנקרא ממנה)
        overlay.querySelector("#scan-vat").innerHTML = vatLines(scannedVat).map(([label, v]) => `<div class="card-row"><span>${escapeHtml(label)}</span><span>${cur()}${Number(v).toFixed(2)}</span></div>`).join("") + (depositTotal(scannedItems) ? `<div class="card-row"><span>מזה פיקדון, חלק מעלות הקנייה</span><span>${cur()}${depositTotal(scannedItems).toFixed(2)}</span></div>` : "");

        const updateTotal = () => {
            let t = returnsSum;
            const warn = overlay.querySelector("#scan-total-warn");
            scannedItems.forEach((si, i) => {
                const q = parseFloat(overlay.querySelector(`#scan-qty-${i}`)?.value) || 0;
                const pr = parseFloat(overlay.querySelector(`#scan-price-${i}`)?.value) || 0;
                t += (si.promo || si.deposit_return ? -1 : 1) * q * pr;
            });
            overlay.querySelector("#scan-total").textContent = `${cur()}${t.toFixed(2)}`;
            overlay.querySelector("#scan-sum").textContent = `${cur()}${t.toFixed(2)}`;
            // סכום השורות הוא לפני מע"מ, ולכן משווים אותו ל"סה"כ ללא מע"מ" ולא לסכום הסופי
            const cmp = totalsReference(scannedVat, printedTotal);
            const rec = reconcileGap(t, cmp, scannedUnplaced.filter((u) => !u._added));
            if (rec && rec.status !== "ok") {
                const money = (v) => `${cur()}${Number(v).toFixed(2)}`;
                if (rec.match) {
                    // הפער שווה בדיוק לחיוב שנמצא בטקסט החשבונית: מציעים להוסיף אותו כשורה
                    warn.innerHTML = `חסרים ${money(rec.gap)} בשורות. בחשבונית נמצא: ${rec.match.map((u) => `${escapeHtml(u.text)} (${money(u.amount)})`).join(", ")}. <button type="button" class="btn btn-secondary btn-small" id="btn-add-unplaced">הוספה כשורה</button>`;
                    warn.querySelector("#btn-add-unplaced").onclick = () => {
                        captureInputs();
                        for (const u of rec.match) { u._added = true; scannedItems.push(unplacedToItem(u)); }
                        renderResults();
                    };
                } else {
                    warn.textContent = `לתשומת לב: ${rec.label} בחשבונית ${money(rec.ref)} שונה מסה"כ השורות, הפרש ${money(Math.abs(rec.gap))}. יש לבדוק שורות חסרות, כמויות ומבצעים.`;
                }
                warn.style.display = "block";
            } else {
                warn.style.display = "none";
            }
        };
        box.oninput = updateTotal;

        // שיוך שורות מבצע למוצר שמעליהן, לפי מה שמוקלד כרגע
        const links = linkPromos(scannedItems.map((si) => ({ name: si.name, quantity: si.quantity, unitPrice: si.unit_price, promo: !!si.promo, deposit: si.deposit || si.fee })));
        let attentionCount = 0, okCount = 0;
        // כשסכום השורות מתאים לסה"כ המודפס, הכמויות מאומתות ואין מה להזהיר על כמות גדולה
        const reconciled = (() => {
            const sum = scannedItems.reduce((n, si) => n + (si.promo || si.deposit_return ? -1 : 1) * (parseFloat(si.quantity) || 0) * (parseFloat(si.unit_price) || 0), returnsSum);
            const rec = reconcileGap(sum, totalsReference(scannedVat, printedTotal));
            return !!rec && rec.status === "ok";
        })();
        scannedItems.forEach((it, idx) => {
            const unitPriceNum = parseFloat(it.unit_price) || 0;
            const defFactor = it.default_factor > 0 && !it._pack && !it._case ? it.default_factor : 1;
            const cmpPrice = unitPriceNum / defFactor; // מחיר ליחידת חומרי גלם
            const relChange = it.matched_pantry_item_id && it.matched_price > 0 && unitPriceNum > 0 ? Math.abs(cmpPrice - it.matched_price) / it.matched_price : 0;
            const priceChanged = it.matched_pantry_item_id && it.matched_price != null && relChange >= 0.01;
            const ut = rowUnit(it);
            const packUnits = ut === "liter" ? [["l", "ליטר"], ["ml", 'מ"ל']] : [["kg", 'ק"ג'], ["g", "גרם"]];
            const nameEmpty = !String(it.name || "").trim();
            const noPrice = it.unit_price === null || it.unit_price === undefined || String(it.unit_price).trim() === "";
            // חריגות שכדאי לבדוק (המחיר בחומרי הגלם הוא ליחידת חומרי גלם, לכן לא משווים כשיש גודל אריזה/ארגז)
            const flags = [];
            if (it.matched_pantry_item_id && it.matched_price > 0 && unitPriceNum > 0 && !it._pack && !it._case) {
                const dev = ((cmpPrice - it.matched_price) / it.matched_price) * 100;
                if (Math.abs(dev) >= 40) flags.push(`המחיר שונה ב-${Math.round(dev)}% מהמחיר בחומרי הגלם - ודא שזו לא טעות בקריאה או באריזה`);
            }
            const qn = parseFloat(it.quantity);
            if (!(qn > 0)) flags.push("כמות חריגה - ודא שהמספר נקרא נכון");
            else if (!reconciled && it.max_qty > 0 && qn > 3 * it.max_qty) flags.push("כמות גדולה בהרבה מהקניות הקודמות - ודא שהמספר נקרא נכון");
            const nameKey = String(it.name || "").trim().toLowerCase();
            if (nameKey && scannedItems.filter((x) => String(x.name || "").trim().toLowerCase() === nameKey).length > 1) {
                flags.push("השם מופיע יותר מפעם אחת בקבלה - ייתכן שצריך לאחד שורות");
            }
            // שורה "תקינה" = מוכרת בחומרי הגלם, בלי חריגות ובלי שינוי מחיר מעל 5% - מוסתרת, ורק מה שדורש תשומת לב מוצג
            const needsAttention = (!!it.ask || !it.matched_pantry_item_id && !it.deposit && !it.promo && !it.fee) || nameEmpty || noPrice || it.qty_fixed || it.line_mismatch || flags.length > 0 || relChange >= 0.05;
            const promo = links.get(idx);
            // שורה עם מבצע מוצגת תמיד, כדי שהתג ייראה
            const special = !!(it.deposit || it.fee); // פיקדון וחיוב נלווה תמיד מוצגים, כדי שאפשר לראות ולשנות את הסוג
            if (needsAttention) attentionCount++; else if (!promo && !special) okCount++;
            const row = h(`
                <div class="item-row-inputs" data-ok="${needsAttention || promo || special ? 0 : 1}" style="${needsAttention || promo || special ? "" : "display:none;"}${priceChanged ? "border-color:var(--danger);background:var(--danger-soft);" : ""}">
                    <div class="top-line">
                        <span><strong>שורה ${idx + 1}</strong>${promo ? ` ${promoBadge()}` : ""}</span>
                        <div class="btn-row">
                            <button type="button" class="btn btn-secondary btn-small" data-remove="${idx}">✕ הסר שורה</button>
                        </div>
                    </div>
                    ${promo ? promoDetails(promo) : ""}
                    ${it.discount_applied ? `<div class="hint">כולל מבצע: הנחה ${cur()}${it.discount_applied.toFixed(2)} שולבה במחיר, מחיר מחירון ${cur()}${Number(it.list_unit_price).toFixed(2)} ליחידה</div>` : ""}
                    ${flags.map((f) => `<div class="hint-warn">⚠ ${escapeHtml(f)}</div>`).join("")}
                    ${nameEmpty ? '<div class="hint-warn">חסר שם מוצר - יש להזין שם, או ללחוץ "הסר שורה" אם זו לא שורת מוצר, למשל מבצע.</div>' : ""}
                    ${it.qty_fixed ? '<div class="hint-warn">הכמות תוקנה לפי סכום השורה. יש לבדוק מול החשבונית.</div>' : ""}
                    ${it.line_mismatch ? '<div class="hint-warn">הכמות, המחיר והסכום בשורה לא מתאימים. יש לבדוק מול החשבונית.</div>' : ""}
                    ${noPrice ? '<div class="hint-warn">אין מחיר בחשבונית. השורה תישמר ללא מחיר, ואפשר להשלים אותו אחר כך.</div>' : ""}
                    ${it.translated_from ? `<div class="hint">בחשבונית: ${escapeHtml(it.translated_from)}</div>` : ""}
                    <div class="field"><label>שם מוצר</label><input type="text" id="scan-name-${idx}" value="${escapeHtml(it.name)}"></div>
                    <div class="field"><label>סוג שורה</label><select id="scan-kind-${idx}">${KIND_OPTIONS.map(([v, l]) => `<option value="${v}" ${kindOf(it) === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
                    ${it.auto_matched ? `<div class="hint">זוהה כ-"${escapeHtml(it.auto_matched)}" שבחומרי הגלם <button type="button" class="btn btn-secondary btn-small" data-unlink="${idx}">זה מוצר חדש</button></div>` : ""}
                    ${it.ask && !it.matched_pantry_item_id && !it.deposit && !it.promo && !it.fee ? `<div class="hint">זה אותו מוצר כמו <b>${escapeHtml(it.ask.name)}</b>?</div><div class="btn-row" style="margin:4px 0;"><button type="button" class="btn btn-primary btn-small" data-ask="${idx}:yes">כן</button><button type="button" class="btn btn-secondary btn-small" data-ask="${idx}:no">לא</button></div>` : ""}
                    ${askSupplier(it) ? `<div class="hint-warn">${it.known_suppliers.map((id) => escapeHtml(supplierName(id))).join(", ")} כבר מספק את המוצר הזה. זה ספק נוסף למוצר?</div>
                        <div class="btn-row" style="margin:4px 0;"><button type="button" class="btn ${it._sup === "add" ? "btn-primary" : "btn-secondary"} btn-small" data-sup="${idx}:add">כן, ספק נוסף</button><button type="button" class="btn ${it._sup === "add" ? "btn-secondary" : "btn-primary"} btn-small" data-sup="${idx}:replace">לא, במקום</button></div>
                        ${it._sup === "add" ? `<div class="hint">מחיר חדש לפריט: ממוצע של ${cur()}${Number(it.matched_price || 0).toFixed(2)} ${escapeHtml(supplierName(it.known_suppliers[0]))} ו-${cur()}${cmpPrice.toFixed(2)} ${escapeHtml(supplierName(askSupplier(it).current))} = ${cur()}${((Number(it.matched_price || 0) + cmpPrice) / 2).toFixed(2)}</div>` : ""}` : ""}
                    ${it._manual ? `<div class="hint">חובר ל-"${escapeHtml(it._manual)}" לפי בחירתך. השם יישמר לפעם הבאה. <button type="button" class="btn btn-secondary btn-small" data-unlink="${idx}">זה מוצר חדש</button></div>` : ""}
                    ${it.deposit_return ? '<div class="hint">החזרת פיקדון: הסכום יורד מהחשבונית, והכמות יורדת מהיתרה אצל הספק</div>' : it.promo ? '<div class="hint">מבצע / הנחה</div>' : it.fee ? '<div class="hint">חיוב נלווה: נשמר בחשבונית בלבד, לא בחומרי הגלם</div>' : it.deposit === "crate" ? '<div class="hint">פיקדון על אריזה שחוזרת לספק</div>' : it.deposit === "keg" ? '<div class="hint">פיקדון חבית</div>' : it.deposit === "bottle" ? '<div class="hint">פיקדון בקבוקים</div>' : ""}
                    ${!it.ask && !it.matched_pantry_item_id && !it.deposit && !it.promo && !it.fee && it.suggestions && it.suggestions.length ? `<div class="hint">אולי זה אחד מחומרי הגלם האלה? לחיצה מחברת אליו:</div><div class="pk-chips" style="flex-wrap:wrap;">${it.suggestions.map((s, k) => `<button type="button" class="chip" data-sug="${idx}:${k}">${escapeHtml(s.name)}${s.unpriced ? ", ללא מחיר" : ` (${cur()}${Number(s.price).toFixed(2)})`}</button>`).join("")}</div>` : ""}
                    <div class="field"><label id="scan-qty-label-${idx}">כמות</label><input type="number" step="any" id="scan-qty-${idx}" value="${it.quantity}"></div>
                    <div class="field">
                        <label><span id="scan-price-label-${idx}">${it.promo ? "סכום ההנחה" : "מחיר ליחידה"}</span>${priceChanged ? "<span> - שונה מהמחיר הקיים!</span>" : ""}</label>
                        <input type="number" step="any" id="scan-price-${idx}" value="${it.unit_price ?? ""}" style="${priceChanged ? "border-color:var(--danger);color:var(--danger);font-weight:700;" : ""}">
                        ${priceChanged ? `<div class="hint" style="color:var(--danger);">מחיר קודם: ${cur()}${it.matched_price.toFixed(2)} → מחיר חדש: ${cur()}${cmpPrice.toFixed(2)}${defFactor !== 1 ? ", לפי האריזה מהקנייה הקודמת" : ""}</div>` : ""}
                    </div>
                    <div style="${it.deposit || it.promo || it.fee ? "display:none;" : ""}">
                    <div class="field">
                        <label>קטגוריה${it.matched_pantry_item_id ? "" : it._catGuessed && it._cat === it.guess_category ? ", הוצעה אוטומטית, לבדיקה" : ", חובה למוצר חדש"}</label>
                        <select id="scan-cat-${idx}" ${it.matched_pantry_item_id ? "disabled" : ""}>
                            ${it.matched_pantry_item_id ? `<option>${escapeHtml(it.matched_category)}</option>` :
                              '<option value="">בחר קטגוריה...</option>' + Object.keys(CATEGORY_GROUPS).map((c) => `<option value="${c}" ${it._cat === c ? "selected" : ""}>${c}</option>`).join("")}
                        </select>
                    </div>
                    ${it.matched_pantry_item_id ? "" : `
                    <div class="form-row">
                        <div class="field">
                            <label>יחידת מידה</label>
                            <select id="scan-unit-${idx}">
                                ${UNIT_TYPES.map((u) => `<option value="${u}" ${(it._unit || "weight") === u ? "selected" : ""}>${UNIT_TYPE_LABELS[u]}</option>`).join("")}
                            </select>
                        </div>
                        <div class="field" id="scan-unit-amount-wrap-${idx}" style="display:none;">
                            <label>משקל/נפח ליחידה, גרם/מ"ל</label>
                            <input type="number" step="any" id="scan-unit-amount-${idx}" value="${it._unitAmount ?? ""}">
                        </div>
                    </div>`}
                    ${ut === "weight" || ut === "liter" ? `
                    <div class="form-row">
                        <div class="field"><label>${ut === "liter" ? "נפח האריזה" : "משקל האריזה"}</label>
                            <input type="number" step="any" id="scan-pack-${idx}" placeholder="${ut === "liter" ? "לדוגמה: 370" : "לדוגמה: 180"}" value="${it._pack ?? ""}"></div>
                        <div class="field"><label>יחידה</label>
                            <select id="scan-pack-unit-${idx}">${packUnits.map(([v, l]) => `<option value="${v}" ${(it._packUnit || packUnits[0][0]) === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
                    </div>` : ""}
                    <div class="field"><label>יחידות בארגז</label><input type="number" step="any" id="scan-case-${idx}" placeholder="לדוגמה: 8" value="${it._case ?? ""}"></div>
                    <span class="hint" id="scan-pantry-price-${idx}"></span>
                    <div class="hint-warn" id="scan-pack-warn-${idx}" style="display:none;"></div>
                    <div class="checkbox-field" style="margin-top:6px;">
                        <input type="checkbox" id="scan-frozen-${idx}" ${it._frozen ? "checked" : ""}>
                        <label for="scan-frozen-${idx}">❄ מוצר קפוא</label>
                    </div>
                    </div>
                </div>
            `);
            box.appendChild(row);
            bindPromoBadges(row);

            const updatePreview = () => {
                const price = parseFloat(row.querySelector(`#scan-price-${idx}`).value) || 0;
                const perCase = parseFloat(row.querySelector(`#scan-case-${idx}`).value) || 1;
                const packEl = row.querySelector(`#scan-pack-${idx}`);
                const pack = packEl ? parseFloat(packEl.value) || 0 : 0;
                let packBase = 1;
                if (pack > 0) {
                    const pu = row.querySelector(`#scan-pack-unit-${idx}`).value;
                    packBase = pack * (pu === "g" || pu === "ml" ? 0.001 : 1);
                }
                const factor = perCase * packBase;
                // כיתובי הכמות והמחיר לפי מה שהשורה סופרת: קילו / ליטר / יחידה / אריזה / ארגז
                if (!it.promo && !it.deposit && !it.fee) {
                    const inCase = perCase > 0 && perCase !== 1;
                    const inPack = pack > 0 || (defFactor !== 1 && !inCase);
                    const [q, p] = inCase ? ["כמות בארגזים", "מחיר לארגז"] : inPack ? ["כמות באריזות", "מחיר לאריזה"]
                        : ut === "weight" ? ["כמות בקילו", "מחיר לקילו"] : ut === "liter" ? ["כמות בליטר", "מחיר לליטר"] : ["כמות ביחידות", "מחיר ליחידה"];
                    row.querySelector(`#scan-qty-label-${idx}`).textContent = q;
                    row.querySelector(`#scan-price-label-${idx}`).textContent = p;
                }
                const warn = row.querySelector(`#scan-pack-warn-${idx}`);
                const tooBig = packBase > 100 && (ut === "weight" || ut === "liter");
                warn.style.display = tooBig ? "" : "none";
                warn.textContent = !tooBig ? "" : ut === "liter" ? 'גודל האריזה נראה גדול מדי. יש לבדוק אם היחידה צריכה להיות מ"ל.' : "גודל האריזה נראה גדול מדי. יש לבדוק אם היחידה צריכה להיות גרם.";
                const el = row.querySelector(`#scan-pantry-price-${idx}`);
                const label = ut === "liter" ? "ליטר" : ut === "weight" ? 'ק"ג' : "יחידה";
                el.textContent = factor !== 1 && price > 0 ? `מחיר שיישמר בחומרי הגלם: ${cur()}${(price / factor).toFixed(2)} ל${label}` : "";
            };
            row.querySelector(`#scan-price-${idx}`).addEventListener("input", updatePreview);
            row.querySelector(`#scan-case-${idx}`).addEventListener("input", updatePreview);
            if (row.querySelector(`#scan-pack-${idx}`)) {
                row.querySelector(`#scan-pack-${idx}`).addEventListener("input", updatePreview);
                row.querySelector(`#scan-pack-unit-${idx}`).addEventListener("change", updatePreview);
            }
            row.querySelector(`#scan-kind-${idx}`).onchange = (e) => { captureInputs(); applyKind(it, e.target.value); renderResults(); };
            row.querySelectorAll("[data-sup]").forEach((b) => { b.onclick = () => { captureInputs(); const [i, mode] = b.dataset.sup.split(":"); scannedItems[Number(i)]._sup = mode; renderResults(); }; });
            row.querySelectorAll("[data-sug]").forEach((b) => { b.onclick = () => {
                captureInputs();
                const [i, k] = b.dataset.sug.split(":").map(Number);
                const s = scannedItems[i].suggestions[k];
                Object.assign(scannedItems[i], { matched_pantry_item_id: s.id, matched_category: s.category, matched_price: s.price, matched_unit_type: s.unit_type, auto_matched: null, _manual: s.name });
                renderResults();
            }; });
            row.querySelectorAll("[data-ask]").forEach((b) => { b.onclick = () => {
                captureInputs();
                const s = it.ask;
                if (b.dataset.ask.endsWith(":yes")) Object.assign(it, { matched_pantry_item_id: s.id, matched_category: s.category, matched_price: s.price, matched_unit_type: s.unit_type, auto_matched: null, _manual: s.name });
                else { it.suggestions = (it.suggestions || []).filter((x) => x.id !== s.id); rejectMatch(it.orig_name || it.name, s.id).catch(() => {}); }
                it.ask = null;
                renderResults();
            }; });
            const unlinkBtn = row.querySelector("[data-unlink]");
            if (unlinkBtn) unlinkBtn.onclick = () => {
                captureInputs();
                if (it.matched_pantry_item_id) rejectMatch(it.orig_name || it.name, it.matched_pantry_item_id).catch(() => {});
                Object.assign(it, { matched_pantry_item_id: null, matched_category: null, matched_price: null, matched_unit_type: null, auto_matched: null, _manual: null });
                renderResults();
            };
            const promoBtn = row.querySelector("[data-promo]");
            if (promoBtn) promoBtn.onclick = () => {
                captureInputs();
                const prev = scannedItems[idx - 1];
                const cur = it;
                const qty = parseFloat(prev.quantity) || 0;
                const list = prev.list_unit_price ?? parseFloat(prev.unit_price) ?? 0;
                if (!(qty > 0)) { toast("לא ניתן לחשב מבצע - הכמות במוצר שמעל לא תקינה"); return; }
                let discount = Math.abs((parseFloat(cur.quantity) || 0) * (parseFloat(cur.unit_price) || 0));
                // מבצע חבילה כמו "3 ב-50": המחיר המודפס הוא מחיר החבילה, ההנחה = מחיר מחירון פחות מחיר החבילה
                const m = String(cur.name || "").match(/(\d+(?:\.\d+)?)\s*ב[-־\s]*(\d+(?:\.\d+)?)/);
                if (m) {
                    const bundleDiscount = qty * list - parseFloat(m[2]);
                    if (bundleDiscount > 0) discount = bundleDiscount;
                }
                prev.list_unit_price = list;
                prev.discount_applied = Math.round(((prev.discount_applied || 0) + discount) * 100) / 100;
                prev.unit_price = String(Math.round((Math.max(qty * list - prev.discount_applied, 0) / qty) * 10000) / 10000);
                scannedItems.splice(idx, 1);
                renderResults();
            };
            row.querySelector("[data-remove]").onclick = () => {
                captureInputs();
                const looksPromo = idx > 0 && /מבצע|הנחה|\d\s*ב[-־\s]*\d/.test(String(it.name || ""));
                scannedItems.splice(idx, 1);
                renderResults();
                if (looksPromo) toast('הסרת שורה שנראית כמו מבצע - ההנחה לא נחשבה. להפחתה מהמוצר השתמש ב"זו שורת מבצע"');
            };
            updatePreview();

            const unitSel = row.querySelector(`#scan-unit-${idx}`);
            if (unitSel) {
                const wrap = row.querySelector(`#scan-unit-amount-wrap-${idx}`);
                const syncUnit = () => { wrap.style.display = unitSel.value === "unit" ? "block" : "none"; };
                unitSel.addEventListener("change", () => { captureInputs(); renderResults(); });
                syncUnit();
            }
        });
        updateTotal();

        // כותרת סיכום: כמה שורות תקינות (מוסתרות) וכמה דורשות תשומת לב
        const sum = overlay.querySelector("#scan-summary");
        sum.innerHTML = `${okCount ? `<div class="card-row"><span>✓ ${okCount} שורות זוהו ותקינות</span><button type="button" class="btn btn-secondary btn-small" id="btn-show-ok">הצג</button></div>` : ""}
            ${attentionCount ? `<div class="hint-warn">⚠ ${attentionCount} שורות דורשות תשומת לב, מוצגות למטה</div>` : '<div class="hint" style="color:#2e7d32;font-weight:700;">✓ הכול זוהה - אפשר לאשר ולשמור</div>'}`;
        const showOk = sum.querySelector("#btn-show-ok");
        if (showOk) showOk.onclick = () => {
            const hidden = box.querySelectorAll('[data-ok="1"]');
            const nowShown = hidden[0] && hidden[0].style.display !== "none";
            hidden.forEach((r) => { r.style.display = nowShown ? "none" : ""; });
            showOk.textContent = nowShown ? "הצג" : "הסתר";
        };
        maybeAutoSave(attentionCount);
    }

    // שמירה אוטומטית (אם הופעלה בהגדרות): רק כשהכול תקין, יש ספק, והסכום מתאים לקבלה. 5 שניות לעצור.
    function maybeAutoSave(attentionCount) {
        stopAuto();
        if (!autoSaveEnabled || !supplierAware || attentionCount > 0 || scannedItems.length === 0) return;
        const supplier = overlay.querySelector("#scan-supplier").value;
        const warnShown = overlay.querySelector("#scan-total-warn").style.display !== "none";
        if (!supplier || warnShown || !overlay.querySelector("#scan-date").value) return;
        let left = 5;
        const banner = overlay.querySelector("#scan-autosave");
        const paint = () => { banner.innerHTML = `שמירה אוטומטית בעוד ${left} שניות <button type="button" class="btn btn-secondary btn-small" id="btn-auto-stop">עצור</button>`; banner.querySelector("#btn-auto-stop").onclick = stopAuto; };
        banner.style.display = "block";
        paint();
        autoTimer = setInterval(() => {
            left -= 1;
            if (left <= 0) { stopAuto(); overlay.querySelector("#btn-apply").click(); } else paint();
        }, 1000);
    }

    overlay.querySelector("#btn-cancel").onclick = () => { stopAuto(); attemptClose(overlay); };
    overlay.querySelector("#btn-apply").onclick = busy(async () => {
        stopAuto();
        const items = scannedItems.map((it, idx) => ({
            name: overlay.querySelector(`#scan-name-${idx}`).value,
            orig_name: it.orig_name || "",
            translated_from: it.translated_from || null, // השם כפי שהודפס: נשמר בחשבונית
            default_factor: it.default_factor || null,
            quantity: overlay.querySelector(`#scan-qty-${idx}`).value,
            unit_price: overlay.querySelector(`#scan-price-${idx}`).value,
            units_per_case: overlay.querySelector(`#scan-case-${idx}`).value,
            package_size: overlay.querySelector(`#scan-pack-${idx}`)?.value || "",
            package_unit: overlay.querySelector(`#scan-pack-unit-${idx}`)?.value || null,
            category: it.matched_pantry_item_id ? it.matched_category : overlay.querySelector(`#scan-cat-${idx}`).value,
            is_frozen: overlay.querySelector(`#scan-frozen-${idx}`).checked,
            pantry_item_id: it.matched_pantry_item_id,
            printed_total: it.printed_total ?? null,
            deposit: it.deposit === "keg" || it.deposit === "bottle" || it.deposit === "crate" ? it.deposit : null,
            fee: !!it.fee,
            deposit_return: !!it.deposit_return,
            promo: !!it.promo,
            supplier_mode: askSupplier(it) && it._sup === "add" ? "add" : null,
            known_suppliers: it.known_suppliers || [],
            unit_type: it.matched_pantry_item_id ? undefined : overlay.querySelector(`#scan-unit-${idx}`).value,
            unit_amount: it.matched_pantry_item_id ? undefined : overlay.querySelector(`#scan-unit-amount-${idx}`).value,
        }));
        let supplierId = supplierAware ? overlay.querySelector("#scan-supplier").value || null : null;
        const invoiceDate = supplierAware ? overlay.querySelector("#scan-date").value : null;
        try {
            if (supplierAware && supplierId && invoiceDate) {
                const sum = items.reduce((n, it) => n + (it.promo || it.deposit_return ? -1 : 1) * (parseFloat(it.quantity) || 0) * (parseFloat(it.unit_price) || 0), 0);
                const dup = await findDuplicateInvoice({ supplierId, date: invoiceDate, total: sum, number: scannedNumber });
                if (dup && dupShown !== `${dup.id}|${invoiceDate}`) {
                    dupShown = `${dup.id}|${invoiceDate}`;
                    const el = overlay.querySelector("#scan-apply-error");
                    el.innerHTML = duplicateHtml(dup);
                    el.style.display = "block";
                    el.scrollIntoView({ block: "center" });
                    return;
                }
            }
            if (supplierId === "__new__" || supplierId === "__manual__") {
                const name = supplierId === "__manual__" ? overlay.querySelector("#scan-new-supplier").value.trim() : overlay.querySelector("#scan-supplier").selectedOptions[0].textContent.replace(/^➕ צור ספק חדש:\s*/, "");
                if (!name) throw new Error("יש להקליד שם ספק");
                const existing = (await listSuppliers()).find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
                supplierId = existing ? existing.id : await addSupplier(name);
            }
            // כתיב אחר של אותו ספק: זוכרים אותו, והסריקה הבאה תזהה את הספק לבד
            if (supplierAware && supplierId && printedSupplier) {
                const optText = overlay.querySelector("#scan-supplier").selectedOptions[0]?.textContent || overlay.querySelector("#scan-new-supplier")?.value || "";
                if (supNorm(printedSupplier) && supNorm(printedSupplier) !== supNorm(optText)) {
                    const al = (await getSetting("supplier_aliases", {})) || {};
                    al[supNorm(printedSupplier)] = String(supplierId);
                    await setSetting("supplier_aliases", al);
                }
            }
            const image = supplierId && (scannedAttachment || scannedFile) ? (scannedAttachment || (await compressImage(scannedFile))) : undefined;
            const pettyCash = supplierAware && overlay.querySelector("#scan-petty").checked;
            const purchaser = supplierAware ? overlay.querySelector("#scan-purchaser").value : "";
            const result = await applyScannedInvoice({ items, supplierId, invoiceDate, image, pettyCash, purchaser, vat: scannedVat, invoiceNumber: scannedNumber });
            closeModal();
            const kept = result.kept_price || [];
            const keptNote = kept.length ? ` · חשבונית ישנה - יש חשבונית חדשה יותר, המחיר הנוכחי נשאר עבור: ${kept.join(", ")}` : "";
            toast((supplierId ? "נשמר גם כחשבונית בדף הספקים" : "נשמר בחומרי הגלם בלבד, לא נבחר ספק") + keptNote);
            if (onDone) onDone();
            if (result.invoice_id) {
                const changes = await priceChanges({ thresholdPct: 10, invoiceId: result.invoice_id });
                if (changes.length) await showPriceChangesDialog(changes);
            }
            linkAfterInvoice(result.pantry_item_ids).catch(() => {}); // עזר בלבד
        } catch (e) {
            const el = overlay.querySelector("#scan-apply-error");
            el.textContent = e.message;
            el.style.display = "block";
        }
    });

    if (initialFile) processFile(initialFile);
}
