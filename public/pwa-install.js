/* Install help on mobile browsers. Never asks the browser to install without a tap. */
(() => {
  const ua = navigator.userAgent || "";
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/^Mac/i.test(navigator.platform || "") && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua) || navigator.userAgentData?.platform === "Android";
  if ((!ios && !android) || typeof window.HTMLDialogElement?.prototype.showModal !== "function") return;

  const embedded = /MicroMessenger|(?:\bQQ|QQBrowserLite)\/|AlipayClient|DingTalk|Weibo|aweme|BytedanceWebview|TikTok|FBAN|FBAV|Instagram|Line\/|Snapchat|GSA\/|;\s*wv\)|Version\/4\.0.*Chrome\//i.test(ua);
  const safari = /\bSafari\//.test(ua) && /\bVersion\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|DuckDuckGo|Brave/i.test(ua);
  const browser = embedded || (ios && !safari) ? "system" : ios ? "ios" : "android";
  const displayMode = matchMedia("(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)");
  const standalone = () => displayMode.matches || navigator.standalone === true;
  const KEY = "ldxp.install-guide.v1";
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const autoDelay = 1500;
  const idleGap = 750;

  // SSR pages use lang attributes; the homepage also supports language switching.
  const t = (zh, en) => (window.PrismI18n?.isEn?.() ?? /^en\b/i.test(document.documentElement.lang)) ? en : zh;
  const paths = {
    share: "M12 16V2m-4 4 4-4 4 4M7 8H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2h-2",
    home: "M4 10l8-7 8 7v10H4zM12 10v7m-3.5-3.5h7",
    toggle: "M7 6a6 6 0 0 0 0 12h10a6 6 0 0 0 0-12H7zM19 12a2 2 0 1 0-4 0 2 2 0 0 0 4 0z",
    add: "M4 4h16v16H4zM12 8v8m-4-4h8",
    check: "m5 12 4 4L19 6",
    browser: "M14 3h7v7m0-7-9 9M9 4H4v16h16v-5",
    menu: "M12 4h.01M12 12h.01M12 20h.01",
    install: "M12 3v11m-4-4 4 4 4-4M5 16v5h14v-5",
    close: "m6 6 12 12M18 6 6 18",
  };
  const icon = (name) => '<svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg>';

  function read(value) {
    try {
      const entry = JSON.parse(value);
      if (!entry || typeof entry !== "object") return {};
      return { never: entry.never === true, installed: entry.installed === true, until: Number.isFinite(entry.until) ? entry.until : 0 };
    } catch { return {}; }
  }

  function writableStorage() {
    for (const name of ["localStorage", "sessionStorage"]) {
      try {
        const storage = window[name];
        const value = storage.getItem(KEY);
        // Check writes too; a storage that can only be read would keep showing the guide.
        storage.setItem(KEY, value ?? "{}");
        return storage;
      } catch { /* Private mode may deny access. */ }
    }
    return null;
  }

  const storage = writableStorage();
  let preference = {};
  try { preference = read(storage?.getItem(KEY)); } catch { /* memory fallback */ }
  function save(update) {
    // Merge in changes from other tabs before persisting a decision.
    try { if (storage) preference = { ...preference, ...read(storage.getItem(KEY)) }; } catch { /* memory fallback */ }
    preference = { ...preference, ...update };
    try { storage?.setItem(KEY, JSON.stringify(preference)); } catch { /* memory fallback */ }
  }

  let promptEvent;
  let dialog;
  let opener;
  let tutorial = false;
  let pending = false;
  let result = "";
  let observedInstall = standalone();
  let autoShown = false;
  let firstReady = 0;
  let lastInteraction = 0;
  let timer = 0;
  let activeLaunch = 0;

  function steps() {
    if (browser === "system") return ios ? [
      ["menu", t("打开右上角「···」菜单。", "Open the ••• menu in the app.")],
      ["browser", t("选择「在 Safari 中打开」。若没有此项，可复制页面网址到 Safari 打开。", "Choose Open in Safari. If it’s unavailable, copy the page address and open it in Safari.")],
      ["home", t("回到棱镜比价的添加教程，按 Safari 步骤操作。", "Reopen this guide in Safari and follow its steps.")],
    ] : [
      ["menu", t("打开右上角「···」菜单。", "Open the ••• menu in the app.")],
      ["browser", t("选择「在浏览器中打开」，或复制网址到 Chrome 等系统浏览器。", "Choose Open in browser, or copy the address into Chrome or your system browser.")],
      ["install", t("在系统浏览器里打开菜单，选择「安装应用」或「添加到主屏幕」。", "In that browser’s menu, choose Install app or Add to Home screen.")],
    ];
    if (browser === "ios") return [
      ["share", t("点击 Safari 的分享按钮。", "Tap Safari’s Share button.")],
      ["home", t("选择「添加到主屏幕」。", "Choose Add to Home Screen.")],
      ["toggle", t("如有「作为网页 App 打开」选项，打开它。", "If shown, turn on Open as Web App.")],
      ["add", t("点击「添加」。", "Tap Add.")],
    ];
    return [
      ["menu", t("点击浏览器右上角的菜单。", "Open the browser’s menu at the top right.")],
      ["install", t("选择「安装应用」或「添加到主屏幕」。", "Choose Install app or Add to Home screen.")],
      ["check", t("按浏览器提示确认。", "Confirm if your browser asks.")],
    ];
  }

  function draw() {
    if (!dialog) return;
    const installed = observedInstall || standalone();
    const primary = dialog.querySelector('[data-install-action="primary"]');
    const status = dialog.querySelector("#pwaInstallStatus");
    dialog.querySelector("#pwaInstallTitle").textContent = t("添加到主屏幕", "Add to Home Screen");
    dialog.querySelector("#pwaInstallTagline").textContent = t("像 App 一样快速访问，使用更方便", "Open it from your Home Screen and get to prices faster.");
    dialog.querySelector(".pwa-install-brand strong").textContent = t("棱镜比价", "PRISM Parity");
    dialog.querySelector('[data-install-action="close"]').setAttribute("aria-label", t("关闭安装指引", "Close install guide"));
    dialog.querySelector('[data-install-action="later"]').textContent = t("稍后提醒", "Remind me later");
    dialog.querySelector('[data-install-action="never"]').textContent = t("不再提醒", "Don’t remind me again");
    const native = browser === "android" && Boolean(promptEvent);
    primary.textContent = installed ? t("完成", "Done") : native ? t("立即安装", "Install now")
      : tutorial ? t("知道了", "Done") : t("查看添加教程", "View instructions");
    primary.disabled = pending;
    primary.setAttribute("aria-controls", "pwaInstallTutorial");
    primary.setAttribute("aria-expanded", String(tutorial && !installed));
    const instructionSection = dialog.querySelector("#pwaInstallTutorial");
    instructionSection.hidden = !tutorial || installed;
    dialog.querySelector("#pwaInstallTutorialTitle").textContent =
      browser === "system" ? t("请先在系统浏览器中打开", "Open in your system browser first")
        : t("添加步骤", "How to add it");
    const hint = dialog.querySelector("#pwaInstallHint");
    hint.textContent = browser === "ios"
      ? t("找不到分享按钮？它也可能在 Safari 的页面菜单中。找不到「添加到主屏幕」时，可向下滚动分享菜单。", "If you can’t see Share, open Safari’s Page Menu. You may need to scroll down to find Add to Home Screen.")
      : "";
    hint.hidden = !hint.textContent;
    const rows = steps().map(([glyph, text]) => {
      const li = document.createElement("li");
      const mark = document.createElement("span");
      mark.className = "pwa-install-step-icon";
      mark.innerHTML = icon(glyph);
      const label = document.createElement("span");
      label.textContent = text;
      li.append(mark, label);
      return li;
    });
    dialog.querySelector("#pwaInstallSteps").replaceChildren(...rows);
    status.textContent = installed ? t("已安装棱镜比价。", "PRISM Parity is installed.")
      : pending ? t("请在浏览器中确认安装。", "Confirm installation in your browser.")
      : result === "accepted" ? t("已确认安装请求，完成后请在主屏幕或应用列表中查看。", "Installation was requested. Check your Home Screen or app list once it finishes.")
      : result === "unavailable" ? t("当前无法自动安装，请使用下面的浏览器菜单步骤。", "Automatic installation isn’t available. Follow the browser menu steps below.")
      : browser === "system" && !tutorial ? t("请先在系统浏览器中打开，再添加到主屏幕。", "Open in your system browser before adding to the Home Screen.")
      : "";
    status.hidden = !status.textContent;
    dialog.querySelector(".pwa-install-reminders").hidden = installed;
  }

  function close(kind) {
    if (!dialog?.open) return;
    if (kind === "never") save({ never: true });
    else if (kind !== "done" || (!observedInstall && !standalone())) save({ until: Date.now() + WEEK });
    const restore = opener;
    opener = null;
    activeLaunch++;
    pending = false;
    dialog.close();
    if (restore?.isConnected && restore.getClientRects().length) restore.focus({ preventScroll: true });
  }

  function showTutorial() {
    tutorial = true;
    draw();
    dialog.querySelector("#pwaInstallTutorialTitle").focus({ preventScroll: true });
    dialog.querySelector("#pwaInstallTutorialTitle").scrollIntoView({ block: "nearest" });
  }

  async function primary() {
    if (pending) return;
    if (observedInstall || standalone()) return close("done");
    if (browser !== "android" || !promptEvent) {
      if (tutorial) return close("done");
      return showTutorial();
    }
    const active = promptEvent;
    const turn = ++activeLaunch;
    promptEvent = undefined;
    pending = true;
    draw();
    try {
      // Call inside the user gesture; awaiting a fetch or timer first loses activation.
      const answer = await active.prompt();
      const choice = await active.userChoice ?? answer;
      if (turn !== activeLaunch || !dialog.open || observedInstall) return;
      pending = false;
      if (choice?.outcome === "accepted") {
        result = "accepted"; // Acceptance is not confirmation of installation.
        draw();
        dialog.querySelector('[data-install-action="primary"]').focus({ preventScroll: true });
      } else close("later");
    } catch {
      if (turn !== activeLaunch || !dialog.open || observedInstall) return;
      pending = false;
      result = "unavailable";
      showTutorial();
    }
  }

  function build() {
    if (dialog) return;
    dialog = document.createElement("dialog");
    dialog.id = "pwaInstallGuide";
    dialog.className = "pwa-install";
    dialog.setAttribute("aria-labelledby", "pwaInstallTitle");
    dialog.setAttribute("aria-describedby", "pwaInstallTagline");
    dialog.innerHTML = '<article class="pwa-install-sheet"><div class="pwa-install-grip" aria-hidden="true"></div>' +
      '<button class="pwa-install-close" type="button" data-install-action="close">' + icon("close") + '</button>' +
      '<div class="pwa-install-brand"><img src="/favicon.svg" width="46" height="46" alt=""><strong></strong></div>' +
      '<h2 id="pwaInstallTitle" tabindex="-1"></h2><p id="pwaInstallTagline"></p>' +
      '<p id="pwaInstallStatus" role="status" aria-live="polite" hidden></p>' +
      '<section id="pwaInstallTutorial" hidden><h3 id="pwaInstallTutorialTitle" tabindex="-1"></h3><ol id="pwaInstallSteps"></ol><p id="pwaInstallHint" hidden></p></section>' +
      '<footer class="pwa-install-actions"><button class="pwa-install-primary" type="button" data-install-action="primary"></button>' +
      '<div class="pwa-install-reminders"><button type="button" data-install-action="later"></button>' +
      '<button type="button" data-install-action="never"></button></div></footer></article>';
    document.body.append(dialog);
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); close("close"); });
    dialog.addEventListener("click", (event) => {
      const action = event.target.closest("[data-install-action]")?.dataset.installAction;
      if (action === "primary") void primary();
      else if (action) close(action);
      else if (event.target === dialog) close("close");
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const buttons = [...dialog.querySelectorAll("button:not(:disabled)")].filter(button => button.getClientRects().length);
      const first = buttons[0], last = buttons.at(-1);
      if (!first) { event.preventDefault(); return; }
      const focused = document.activeElement;
      if ((event.shiftKey && (focused === first || !buttons.includes(focused))) ||
        (!event.shiftKey && focused === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
  }

  function open(trigger) {
    if (!document.body || dialog?.open || document.querySelector("dialog[open]")) return false;
    build();
    opener = trigger ?? document.activeElement;
    tutorial = false;
    result = "";
    pending = false;
    draw();
    dialog.showModal();
    dialog.querySelector("#pwaInstallTitle").focus({ preventScroll: true });
    autoShown = true;
    clearTimeout(timer);
    return true;
  }

  function blocked() {
    return document.visibilityState !== "visible" ||
      document.activeElement?.matches("input,textarea,select,[contenteditable]:not([contenteditable='false'])") ||
      document.querySelector("dialog[open],.modal:not([hidden]),.ai-panel:not([hidden]),.guide-floating:not([hidden])");
  }

  function queueAuto() {
    clearTimeout(timer);
    if (!firstReady || autoShown || !storage || observedInstall || standalone()) return;
    try { preference = { ...preference, ...read(storage.getItem(KEY)) }; } catch { return; }
    if (preference.never || preference.installed || preference.until > Date.now()) return;
    const wait = Math.max(firstReady + autoDelay, lastInteraction + idleGap) - Date.now();
    if (wait > 0) { timer = setTimeout(queueAuto, wait); return; }
    if (blocked()) {
      if (Date.now() - firstReady < 30000 && document.visibilityState === "visible") timer = setTimeout(queueAuto, 700);
      return;
    }
    open();
  }

  function installEvidence() {
    observedInstall = true;
    promptEvent = undefined;
    pending = false;
    save({ installed: true });
    clearTimeout(timer);
    if (dialog?.open) {
      draw();
      dialog.querySelector('[data-install-action="primary"]').focus({ preventScroll: true });
    }
  }

  if (browser === "android") window.addEventListener("beforeinstallprompt", (event) => {
    if (standalone() || observedInstall || typeof event.prompt !== "function") return;
    event.preventDefault();
    promptEvent = event;
    if (dialog?.open) draw();
  });
  window.addEventListener("appinstalled", installEvidence);
  displayMode.addEventListener?.("change", () => { if (standalone()) installEvidence(); });
  window.addEventListener("storage", (event) => { if (event.key === KEY || event.key === null) queueAuto(); });
  window.addEventListener("prism:langchange", () => { if (dialog?.open) draw(); });

  function ready() {
    firstReady = Date.now();
    const tools = document.querySelector("#toolsView");
    if (tools && !standalone()) {
      const manual = document.createElement("button");
      manual.type = "button";
      manual.className = "pwa-install-entry";
      manual.setAttribute("data-install-entry", "");
      manual.setAttribute("aria-haspopup", "dialog");
      manual.textContent = t("添加到主屏幕", "Add to Home Screen");
      tools.append(manual);
      manual.addEventListener("click", () => open(manual));
      window.addEventListener("prism:langchange", () => { manual.textContent = t("添加到主屏幕", "Add to Home Screen"); });
    }
    queueAuto();
  }

  // Capture before the AI/other dialogs handle Escape; let the whole event finish
  // before checking again, so the same Escape cannot dismiss a just-opened drawer.
  for (const event of ["pointerdown", "keydown"]) document.addEventListener(event, () => { lastInteraction = Date.now(); }, { capture: true, passive: true });
  for (const event of ["focusout", "close", "visibilitychange"]) document.addEventListener(event, () => setTimeout(queueAuto, 0), true);

  window.PrismInstallGuide = Object.freeze({ open, manualAvailable: () => !standalone() });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true });
  else if (document.readyState === "interactive") document.addEventListener("DOMContentLoaded", ready, { once: true });
  else ready();
})();
