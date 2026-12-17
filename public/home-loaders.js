/* Critical-path adapters only. Optional UI code is loaded after intent. */
(() => {
  const assets = document.currentScript.dataset;
  const pendingScripts = new Map();
  const attempts = new Map();

  function loadAsset(name) {
    if (pendingScripts.has(name)) return pendingScripts.get(name);
    const source = assets[name];
    if (!source) return Promise.reject(new Error("Unknown home asset"));
    const url = new URL(source, location.origin);
    if (url.origin !== location.origin) return Promise.reject(new Error("Home asset must be same-origin"));
    const attempt = attempts.get(name) || 0;
    attempts.set(name, attempt + 1);
    // Use the stable URL on success, but don't keep a failed module in the
    // browser's module map or the loader's promise map.
    if (attempt) url.searchParams.set("retry", String(attempt));
    const script = document.createElement("script");
    const request = new Promise((resolve, reject) => {
      if (name === "pet") script.type = "module";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Could not load " + name));
      script.src = url.href;
      document.head.append(script);
    }).catch(error => {
      pendingScripts.delete(name);
      script.remove();
      throw error;
    });
    pendingScripts.set(name, request);
    return request;
  }

  /* The editor and assistant share the script cache, not any user data. */
  const t = (zh, en) => window.PrismI18n?.isEn?.() ? en : zh;
  const layout = matchMedia("(max-width: 760px), (pointer: coarse) and (max-width: 1024px) and (max-height: 540px)");
  function loadPhone() {
    if (!layout.matches || window.prismPhone) return;
    void loadAsset("phone").catch(() => {
      // Keep the ordinary responsive layout usable. A later rotation or a
      // return to this document may retry; don't loop against a failing link.
    });
  }
  layout.addEventListener("change", loadPhone);
  window.addEventListener("online", loadPhone);
  loadPhone();

  /* Preserve user activation on Safari by focusing before scripts arrive. */
  const toggle = document.querySelector("#aiAssistantToggle");
  const panel = document.querySelector("#aiAssistantPanel");
  const input = document.querySelector("#aiInput");
  const form = document.querySelector("#aiForm");
  const log = document.querySelector("#aiMessages");
  const status = document.querySelector("#aiBootStatus");
  let opener = toggle;
  let ai, boot, queued;
  let lastAiError = false;
  function aiStatus(kind = "") {
    lastAiError = kind === "error";
    status.textContent = kind === "error" ? t("助手未能加载，点击发送或重新打开即可重试。", "The assistant couldn’t load. Send again or reopen it to retry.")
      : kind === "loading" ? t("正在加载助手…", "Loading the assistant…") : "";
    status.hidden = !status.textContent;
  }
  function ensureAi() {
    if (ai || boot) return;
    aiStatus("loading");
    boot = Promise.all([loadAsset("markdown"), loadAsset("stream"), loadAsset("assistant")]).then(() => {
      ai = window.createPrismPublicAi();
      if (!ai) throw new Error("Assistant initialization failed");
      aiStatus();
      const entry = queued;
      queued = undefined;
      if (!entry || panel.hidden) return;
      if (input.value === entry) input.value = "";
      ai.sendQuestion(entry);
    }).catch(() => {
      // The user's unsent input stays in the field; no automatic submission
      // or network retry has occurred.
      queued = undefined;
      aiStatus("error");
    }).finally(() => { boot = undefined; });
  }
  function openAi(trigger) {
    opener = trigger;
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    toggle.classList.add("is-open");
    input.focus();
    log.scrollTop = log.scrollHeight;
    ensureAi();
  }
  function closeAi(restoreFocus) {
    panel.hidden = true;
    queued = undefined;
    toggle.setAttribute("aria-expanded", "false");
    toggle.classList.remove("is-open");
    if (restoreFocus && opener?.getClientRects().length) opener.focus({ preventScroll:true });
  }
  toggle.addEventListener("click", () => panel.hidden ? openAi(toggle) : closeAi(false));
  document.querySelector("#aiAssistantClose").addEventListener("click", () => closeAi(true));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!input.value.trim() || ai?.busy() || queued !== undefined) return;
    const question = input.value;
    input.focus({ preventScroll: true });
    if (ai) {
      input.value = "";
      ai.sendQuestion(question);
    } else {
      queued = question;
      ensureAi();
    }
  });
  document.addEventListener("click", (event) => {
    const button = event.target?.closest?.('#toolsView [data-action="ai"], .ph-ai[data-action="ai"]');
    if (button) return openAi(button);
    if (!panel.hidden && !event.composedPath().includes(panel) && !event.composedPath().includes(toggle)) closeAi(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) closeAi(true);
  });
  window.addEventListener("prism:langchange", () => {
    if (boot) aiStatus("loading");
    else if (lastAiError) aiStatus("error");
  });

  /* A hidden pet needs neither its code nor its large picture on startup. */
  const pet = document.querySelector("#kunPet");
  const petImage = document.querySelector("#kun-art");
  const petMobileImage = document.querySelector("#kun-mobile-art");
  const overrides = new Map();
  const petKey = () => layout.matches ? "ldxp_kun_phone_hidden" : "ldxp_kun_hidden";
  function petWanted() {
    const key = petKey();
    if (overrides.has(key)) return overrides.get(key);
    try { return localStorage.getItem(key) !== "1"; } catch { return true; }
  }
  function setPetWanted(wanted) {
    const key = petKey();
    overrides.set(key, wanted);
    try {
      if (wanted) localStorage.removeItem(key);
      else localStorage.setItem(key, "1");
    } catch { /* Keep the in-page preference. */ }
  }
  let petBoot, petAction, petArt, petMobileArt;
  let petArtAttempts = 0, petMobileAttempts = 0;
  function loadPet() {
    if (!petWanted() || petBoot || window.prismPetLoaded) return;
    petBoot = loadAsset("pet").then(() => {
      if (!window.prismPetLoaded || !petWanted()) return;
      const action = petAction;
      petAction = undefined;
      if (action) document.dispatchEvent(new CustomEvent("kun-play", { detail:action }));
    }).catch(() => {
      // A later explicit footer or menu action can retry; don't show a
      // broken image or loop while an offline page is idle.
      pet.hidden = true;
    }).finally(() => { petBoot = undefined; });
  }
  function applyPetArt(source) {
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      petImage.addEventListener("load", () => {
        controller.abort();
        resolve(true);
      }, { signal: controller.signal });
      petImage.addEventListener("error", () => {
        controller.abort();
        petImage.removeAttribute("href");
        reject(new Error("Could not decode the pet art"));
      }, { signal: controller.signal });
      petImage.setAttribute("href", source);
    });
  }
  // 动作图层是可选的。全部就绪后才裁切待机图，任一层出错都保留完整人物。
  function loadMobileLayers(source) {
    const layers = pet.querySelectorAll(".kun-mobile-layer");
    let pending = layers.length;
    pet.removeAttribute("data-mobile-layers");
    for (const layer of layers) {
      layer.onload = () => {
        layer.onload = null;
        pending -= 1;
        if (!pending && petMobileImage.src === source) pet.setAttribute("data-mobile-layers", "");
      };
      layer.setAttribute("href", source);
    }
  }
  function loadMobileArt() {
    if (petMobileArt) return petMobileArt;
    const url = new URL(assets.petMobileImage, location.origin);
    if (petMobileAttempts) url.searchParams.set("retry", String(petMobileAttempts));
    petMobileAttempts += 1;
    // 同一轮设置地址，让完整图和动作分层共用一次 PNG 下载。
    petMobileArt = new Promise((resolve, reject) => {
      petMobileImage.onload = () => resolve(true);
      petMobileImage.onerror = reject;
      petMobileImage.src = url.href;
      loadMobileLayers(url.href);
    }).catch(() => {
      petMobileImage.removeAttribute("src");
      petMobileArt = undefined;
      return false;
    }).finally(() => {
      petMobileImage.onload = null;
      petMobileImage.onerror = null;
    });
    return petMobileArt;
  }
  function installPetArt(compact) {
    if (compact) return loadMobileArt();
    if (petArt) return petArt;
    const url = new URL(assets.petImage, location.origin);
    if (petArtAttempts) url.searchParams.set("retry", String(petArtAttempts));
    petArtAttempts += 1;
    // All SVG layers read the same in-memory image. Switching from a
    // hidden figure to animated <use> layers must not download it again.
    petArt = fetch(url, { mode: "same-origin" }).then(response => {
      if (!response.ok) throw new Error("Could not load the pet art");
      return response.blob();
    }).then(blob => {
      const art = URL.createObjectURL(blob);
      return applyPetArt(art).catch(() => {
        URL.revokeObjectURL(art);
        // A stricter img-src may accept this same-origin image but not blob:.
        return applyPetArt(url.href);
      });
    }).catch(() => {
      petArt = undefined;
      return false;
    });
    return petArt;
  }
  document.addEventListener("kun-toggle", () => {
    if (window.prismPetLoaded) return;
    const wanted = !petWanted();
    setPetWanted(wanted);
    petAction = wanted ? { secret:false } : undefined;
    if (wanted) loadPet();
  });
  document.addEventListener("kun-play", (event) => {
    if (window.prismPetLoaded) return;
    setPetWanted(true);
    petAction = { secret:Boolean(event.detail?.secret) };
    loadPet();
  });

  let idleQueued = false;
  let essentialsReady = false;
  function queuePet() {
    if (!essentialsReady || idleQueued || document.hidden || !petWanted() || petBoot || window.prismPetLoaded) return;
    idleQueued = true;
    const run = () => {
      idleQueued = false;
      if (!document.hidden) loadPet();
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout:1600 });
    else setTimeout(run, 240);
  }
  layout.addEventListener("change", queuePet);
  document.addEventListener("visibilitychange", queuePet);
  window.PrismHome = Object.freeze({ loadAsset, petWanted, setPetWanted, installPetArt });
  // A slow first query mustn't starve a normally visible pet indefinitely.
  let readyTimer;
  Promise.race([
    window.prismInitialViewReady || Promise.resolve(),
    new Promise(resolve => { readyTimer = setTimeout(resolve, 2800); }),
  ]).catch(() => {}).finally(() => {
    clearTimeout(readyTimer);
    essentialsReady = true;
    requestAnimationFrame(queuePet);
  });
})();
