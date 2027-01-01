const CACHE_NAME = "kcp-v283";
const NET_TIMEOUT_MS = 4000;
const ASSETS = [
    "./",
    "./index.html",
    "./manifest.json",
    "./css/style.css",
    "./js/app.js",
    "./js/ui.js",
    "./js/db.js",
    "./js/constants.js",
    "./js/formulas.js",
    "./js/fuzzyMatch.js",
    "./js/filters.js",
    "./js/recipeParse.js",
    "./js/invoiceParse.js",
    "./js/dishPricing.js",
    "./js/dishInfo.js",
    "./js/scanMatch.js", "./js/matchDict.js",
    "./js/prepPlan.js",
    "./js/unitKbDry.js",
    "./js/unitKbOther.js",
    "./js/yieldKb.js",
    "./js/freeItems.js",
    "./js/unitChoice.js",
    "./js/pantryDuplicates.js",
    "./js/repo/pantryMerge.js",
    "./js/eventDoc.js",
    "./js/addons.js",
    "./js/prepChecklist.js",
    "./js/picker.js",
    "./js/bulkSelect.js",
    "./js/imageUtil.js",
    "./js/theme.js",
    "./js/pages/priceAlerts.js",
    "./js/pages/trashModal.js",
    "./js/pages/homePage.js",
    "./js/pages/filesPage.js",
    "./js/pages/producerPage.js",
    "./js/repo/producerRepo.js",
    "./js/producerLabel.js",
    "./js/producerCost.js",
    "./js/repo/gemini.js",
    "./js/repo/recalc.js",
    "./js/agent.js",
    "./js/nutrition.js",
    "./js/demoData.js",
    "./js/repo/nutritionRepo.js",
    "./js/pages/nutritionModal.js",
    "./js/i18nCore.js",
    "./js/domTranslate.js",
    "./js/i18n/ui-en.js",
    "./js/i18n/ui-de.js",
    "./js/pages/ingredientPicker.js",
    "./js/pages/listKit.js",
    "./js/pages/wastePage.js",
    "./js/repo/wasteRepo.js",
    "./js/waste.js",
    "./js/pages/setupWizard.js",
    "./js/locale.js",
    "./js/repo/scanQueue.js",
    "./js/share.js",
    "./js/shareText.js",
    "./js/recipeImage.js",
    "./js/linkIngredients.js",
    "./js/deposits.js",
    "./js/supplierPrices.js", "./js/pages/duplicateWarn.js", "./js/prepList.js", "./js/misePrep.js", "./js/prepAutoLink.js", "./js/containers.js", "./js/pages/vesselPick.js", "./js/splitParts.js", "./js/pages/splitModal.js", "./js/shortcuts.js", "./js/prepStock.js", "./js/miseStock.js", "./js/repo/miseRepo.js", "./js/pages/misePage.js", "./js/pages/dishCard.js", "./js/pages/groupPicker.js", "./js/repo/prepListRepo.js", "./js/pages/prepListPage.js",
    "./js/repo/supplierMerge.js",
    "./js/repo/cleanup.js",
    "./js/pages/cleanupModal.js",
    "./js/nameTranslate.js",
    "./js/repo/nameTranslateRepo.js",
    "./js/pages/depositsPage.js",
    "./js/repo/linkRepo.js",
    "./js/pages/linkModal.js",
    "./js/pages/autoLinkModal.js",
    "./js/priceChart.js",
    "./js/labelParse.js",
    "./js/pages/priceHistoryModal.js",
    "./js/pages/labelModal.js",
    "./js/pages/orderModal.js",
    "./js/repo/ordersRepo.js",
    "./js/orderReminders.js",
    "./js/countAssist.js",
    "./js/countExtras.js",
    "./js/stockReport.js",
    "./js/pages/stockReportPage.js",
    "./js/deviceSettings.js",
    "./js/dates.js",
    "./js/pages/countAssistModals.js",
    "./js/labelImage.js",
    "./js/pages/stickerModal.js",
    "./js/docxText.js",
    "./js/allergens.js",
    "./js/allergenKb.js",
    "./js/allergenResolve.js",
    "./js/repo/labelNamesRepo.js",
    "./js/repo/packagingRepo.js",
    "./js/bakers.js",
    "./js/eggs.js",
    "./js/qty.js",
    "./js/autoGroups.js",
    "./js/statusIcons.js",
    "./js/i18n.js",
    "./js/i18n/he.js",
    "./js/i18n/en.js",
    "./js/i18n/de.js",
    "./js/pages/tour.js",
    "./js/cloud/config.js",
    "./js/cloud/pack.js",
    "./js/cloud/driveApi.js",
    "./js/cloud/cloudCore.js",
    "./js/cloud/cloudGlue.js",
    "./js/cloud/drivePicker.js",
    "./js/cloud/cloudUi.js",
    "./js/generator.js",
    "./js/recipeLabel.js",
    "./js/fileText.js",
    "./js/filePrep.js",
    "./js/staff.js",
    "./js/errorLog.js",
    "./js/imagePicker.js",
    "./js/export.js",
    "./js/repo/pantryRepo.js",
    "./js/repo/recipeCategories.js",
    "./js/repo/recipesRepo.js",
    "./js/repo/subRecipes.js",
    "./js/repo/salesRepo.js",
    "./js/guessCategory.js",
    "./js/nameMatch.js",
    "./js/produceKb.js",
    "./js/zip.js",
    "./js/receiptGroups.js",
    "./js/ciqual.js",
    "./data/ciqual.json",
    "./js/salesCalc.js",
    "./js/pages/salesPage.js",
    "./js/pages/prepPage.js",
    "./js/serviceCalc.js",
    "./js/serviceDoc.js",
    "./js/serviceCharts.js",
    "./js/serviceCompare.js",
    "./js/forecast.js",
    "./js/forecastData.js",
    "./js/serviceEvents.js",
    "./js/upcomingOrder.js",
    "./js/pages/upcomingOrderPage.js",
    "./js/pages/invoiceBoxesModal.js",
    "./js/invoiceBoxes.js",
    "./js/imageOrient.js",
    "./js/imageRotate.js",
    "./js/shareLang.js",
    "./js/pages/labelNamesModal.js",
    "./js/restaurants.js",
    "./js/unsavedRecipe.js",
    "./js/restaurantDb.js",
    "./js/pages/restaurantPicker.js",
    "./js/repo/serviceRepo.js",
    "./js/pages/forecastPage.js",
    "./js/servicePdf.js",
    "./js/menuDeviation.js",
    "./js/thaw.js",
    "./js/thawPdf.js",
    "./js/repo/thawRepo.js",
    "./js/repo/lineYieldMigration.js",
    "./js/repo/lineYieldMemory.js", "./js/deals.js", "./js/pages/promoBadge.js",
    "./js/repo/pantryCategories.js",
    "./js/pages/pantryCategoriesModal.js",
    "./js/recipesBatch.js",
    "./js/pages/recipesBatchPage.js",
    "./js/pages/thawPage.js",
    "./js/repo/dishesRepo.js",
    "./js/repo/suppliersRepo.js",
    "./js/repo/inventoryRepo.js",
    "./js/repo/settingsRepo.js",
    "./js/repo/prepPlansRepo.js",
    "./js/repo/scanRepo.js",
    "./js/repo/translateRepo.js",
    "./js/pages/pantryPage.js",
    "./js/pages/processingPage.js",
    "./js/pages/recipesPage.js",
    "./js/pages/dishesPage.js",
    "./js/pages/suppliersPage.js",
    "./js/pages/inventoryPage.js",
    "./js/pages/countRouteModal.js",
    "./js/countRoute.js",
    "./js/pages/settingsPage.js",
    "./js/pages/scanModal.js",
    "./icons/icon-192.png",
    "./icons/icon-512.png",
    "./icons/icon-maskable-512.png",
    "./icons/icon-180.png",
];

self.addEventListener("install", (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== "kcp-share").map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// "שתף לאפליקציה": קבלת תמונה מאפליקציה אחרת (וואטסאפ, גלריה) - שומרים אותה זמנית ופותחים את האפליקציה לסריקה
self.addEventListener("fetch", (event) => {
    const reqUrl = new URL(event.request.url);
    if (event.request.method === "POST" && reqUrl.pathname.endsWith("/share-target")) {
        event.respondWith((async () => {
            try {
                const form = await event.request.formData();
                const file = form.get("image");
                if (file && file.size) {
                    const cache = await caches.open("kcp-share");
                    await cache.put("shared-image", new Response(file, { headers: { "Content-Type": file.type || "image/jpeg" } }));
                }
            } catch (e) { /* ממשיכים לפתוח את האפליקציה גם אם נכשל */ }
            return Response.redirect(new URL("./index.html#share", self.registration.scope).href, 303);
        })());
        return;
    }
    if (event.request.method !== "GET") return;
    const url = new URL(event.request.url);
    // בקשות ל-Gemini API תמיד ישירות לרשת - לא לשמור במטמון תוצאות סריקה
    // ובקשות ל-Google (Drive, התחברות) תמיד ישירות לרשת
    if (/(^|\.)(googleapis|google|gstatic)\.com$/.test(url.hostname)) return;

    // קודם רשת (כדי שעדכונים יגיעו מיד), ואם אין אינטרנט - מהמטמון
    // רשת איטית/חצי-מתה (מטבח, מחסן): אחרי NET_TIMEOUT_MS מגישים מהמטמון, והרשת ממשיכה לעדכן אותו ברקע
    const net = fetch(event.request, { cache: "no-cache" }).then((response) => {
        if (response.ok && url.origin === location.origin) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
    });
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("net-timeout")), NET_TIMEOUT_MS); });
    event.respondWith(
        Promise.race([net, timeout]).finally(() => clearTimeout(timer)).catch(async (e) => {
            const cached = await caches.match(event.request);
            if (cached) { net.catch(() => {}); return cached; }
            return e && e.message === "net-timeout" ? net : undefined; // אין במטמון: ממשיכים לחכות לרשת (כמו קודם)
        })
    );
});
