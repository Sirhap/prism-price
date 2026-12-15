/**
 * 手机端视图。复用 app.js 的查询状态和操作，切换布局时只迁移带有事件的节点，
 * 商品和店铺卡片由各自的渲染器重建，不复制请求或本地存储。
 */
(() => {
  const paths = {
    star: "M12 3l2.8 5.8 6.4 1-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-1Z",
    ai: "M10 3Q11 11 19 12Q11 13 10 21Q9 13 2 12Q9 11 10 3ZM19 2v6m-3-3h6",
    menu: "M3 6h18M3 12h18M3 18h18",
    next: "M9 6l6 6-6 6",
    sort: "M8 5v14m-4-4 4 4 4-4M16 19V5m-4 4 4-4 4 4",
    filter: "M3 5h18l-7 8v6l-4 2v-8Z",
    home: "M3 11l9-8 9 8v9h-6v-6H9v6H3Z",
    shop: "M4 11v10h16V11M4 4h16l2 5a3.3 3.3 0 0 1-6.6 0 3.4 3.4 0 0 1-6.8 0A3.3 3.3 0 0 1 2 9ZM9 21v-6h6",
    compare: "M12 3v18M4 6h16M5 6l-4 9a5 4 0 0 0 8 0L5 6M19 6l-4 9a5 4 0 0 0 8 0L19 6M8 21h8",
    tools: "M3 4h7v7H3zM14 14h7v7h-7zM3 15h7v6H3zM17 2v8M13 6h8",
    pet: "M6 14q6-11 12 0c5 7-2 8-6 6-4 2-11 1-6-6ZM4 6a1.5 2 0 1 0 .1 0M9 2a1.5 2 0 1 0 .1 0M15 2a1.5 2 0 1 0 .1 0M20 6a1.5 2 0 1 0 .1 0",
    theme: "M20 14A9 9 0 0 1 10 4a9 9 0 1 0 10 10Z",
    language: "M2 6h12M8 3v3M5 9q2 5 7 7M12 6Q10 14 3 18M13 21l4-11 5 11M15 17h5",
    share: "M9 8H5v13h14V8h-4M12 14V2M7 7l5-5 5 5",
    add: "M14 3H4v18h16V10M13 4h8m-4-3v7M8 12h7m-7 4h5",
    promote: "M3 9h5l11-5v16L8 15H3ZM6 15l2 6h3l-2-6M22 10v4",
    external: "M6 18 18 6M7 6h11v11",
    book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
    grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    close: "M5 5l14 14M19 5 5 19",
  };
  const icon = (key, width = 20) =>
    `<svg aria-hidden="true" width="${width}" height="${width}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
  const tile = (group) => `<span class="ph-tile" data-brand="${escapeHtml(group)}" style="${getGroupBrandStyle(group)}">${getGroupIconHtml(group)}</span>`;
  const price = (value) => formatPrice(value).replace(/\.00$/, "");
  const root = document.createElement("main");
  root.className = "ph";
  root.innerHTML = `
    <header class="ph-header">
      <div class="ph-line">
        <h1><img src="/favicon.svg" alt="" width="30" height="30"><span></span></h1>
        <button class="ph-ai" data-action="ai">${icon("ai", 18)}<span></span></button>
        <button class="ph-menu" data-action="menu">${icon("menu", 23)}</button>
      </div>
      <div class="ph-search"></div>
      <div class="ph-categories"></div>
    </header>
    <div class="ph-sort"></div>
    <div class="ph-feed"></div>
    <section class="ph-tools" hidden></section>
    <nav class="ph-nav"></nav>
    <dialog class="ph-sheet" aria-labelledby="phTitle">
      <header><h2 id="phTitle"></h2><button data-action="close">${icon("close", 23)}</button></header>
      <div class="ph-body">
        <div class="ph-options">
          <label class="ph-order filter-field"><span></span><select></select></label>
        </div>
        <div class="ph-content"></div>
      </div>
      <footer><button data-action="done"></button></footer>
    </dialog>`;

  const find = (selector) => root.querySelector(selector);
  const dialog = find("dialog");
  const content = find(".ph-content");
  const controls = document.querySelector(".controls-bar");
  const strip = document.querySelector("#sponsorStrip");
  const desktop = document.querySelector("main.layout");
  const search = document.querySelector("#searchForm");
  const nav = find("nav");
  const tools = find(".ph-tools");
  let previousScroll = 0;
  const order = find(".ph-order select");
  const locations = new Map();
  let offerKey = null;

  function star(id, type, saved) {
    return `<button class="ph-star" data-fav-${type}="${escapeHtml(id)}" aria-label="${saved ? L("取消收藏", "Unsave") : L("收藏", "Save")}" aria-pressed="${saved}">${icon("star", 22)}</button>`;
  }

  function product(item) {
    const key = escapeHtml(item.id);
    const tags = [formatGroupLabel(item.group), item.warrantyText || item.category];
    if (item.offers?.[0]?.stockBand === "out") tags.unshift(L("最低价缺货", "Lowest out of stock"));
    return `<article class="ph-card" data-product-key="${key}">
      <div class="ph-info">
        ${tile(item.group)}
        <button class="ph-copy" data-toggle-key="${key}">
          <strong>${escapeHtml(item.name)}</strong>
          <small>${escapeHtml(tags.filter(Boolean).join(" · "))}</small>
        </button>
        ${star(item.id, "product", isProductFavorited(item.id))}
      </div>
      <div class="ph-line ph-bottom">
        <b class="ph-price">${price(item.minPrice)}${item.shopCount > 1 ? `<small>${L("起", "+")}</small>` : ""}</b>
        <button class="ph-add" data-compare-product="${key}" aria-pressed="${isProductCompared(item.id)}" aria-label="${L("加入或移出对比", "Toggle comparison")}">${icon("compare", 19)}</button>
        <button class="ph-quote" data-toggle-key="${key}">${item.shopCount > 1 ? L(`${item.shopCount} 家比价`, `${item.shopCount} stores`) : L("查看报价", "View offer")}${icon("next", 15)}</button>
      </div>
    </article>`;
  }

  function shop(s) {
    const id = escapeHtml(s.id);
    const categories = (s.mainCategories || []).slice(0, 3).map((c) =>
      `<span>${brandLogoHtml(c.group)}${escapeHtml(formatGroupLabel(c.group))}</span>`).join("");
    return `<article class="ph-card" data-shop-key="${id}">
      <div class="ph-info">
        <span class="ph-tile" style="background:${shopAvatarGradient(s.shopName)}">${escapeHtml(shopInitialChar(s.shopName))}</span>
        <button class="ph-copy" data-open-shop="${id}">
          <strong>${escapeHtml(s.shopName)}</strong>
          <small>${escapeHtml(formatShopSystemLabel(s.systemTypeLabel, s.systemType))} · ${escapeHtml(formatFullDateTime(s.lastSyncedAt))}</small>
        </button>
        ${star(s.id, "shop", isShopFavorited(s.id))}
      </div>
      <div class="ph-tags">${categories}${renderIntegrationCodes(s.integrationCodes)}</div>
      <div class="ph-line ph-shopfoot"><span>${L("收录商品", "Products")} <b>${Number(s.productCount || 0)}</b></span>
        ${refreshButton("shop", s.id, s.canonicalUrl || s.shopUrl)}
        <button data-open-shop="${id}">${L("查看店铺", "Store info")}${icon("next", 16)}</button>
      </div>
    </article>`;
  }

  function showSheet(kind, title) {
    dialog.dataset.kind = kind;
    find("#phTitle").textContent = title;
    find(".ph-options").hidden = kind !== "filters" && kind !== "brands";
    dialog.querySelector("footer").hidden = find(".ph-options").hidden;
    content.replaceChildren();
    if (!dialog.open) dialog.showModal();
    find(".ph-body").scrollTop = 0;
  }

  function openOffers(key) {
    offerKey = key;
    showSheet("offers", L("同款比价", "Compare offers"));
    refreshOffers(key);
  }

  function refreshButton(kind, id, shopUrl, itemUrl = "") {
    const url = safeUrl(shopUrl);
    if (!browserRefreshSupported(url)) return "";
    return `<button class="ph-refresh" data-browser-refresh="${kind}" data-shop-id="${escapeHtml(id)}"
      data-shop-url="${escapeHtml(url)}" data-item-url="${escapeHtml(safeUrl(itemUrl))}">${L("↻ 刷新参考", "↻ Refresh")}</button>`;
  }

  function offerRow(offer) {
    const link = safeUrl(offer.itemUrl) || safeUrl(offer.shopUrl);
    const label = safeUrl(offer.itemUrl) ? L("看商品", "View") : L("去店铺", "Visit");
    return `<div class="ph-offer">
      <div class="ph-copy">
        <button class="ph-copy" data-profile="${escapeHtml(offer.shopId)}">
          <strong>${escapeHtml(offer.shopName)} ${icon("next", 13)}</strong>
          <small>${escapeHtml(formatStockObservation(offer.stockBand))} · ${escapeHtml(formatFullDateTime(offer.lastSyncedAt))}</small>
          ${offer.longTermOutOfStock ? L("连续 3 天缺货", "Out for 3+ days") : ""}
        </button>
        ${refreshButton("offer", offer.shopId, offer.shopUrl, offer.itemUrl)}
      </div>
      <b>${price(offer.price)}</b>
      ${link ? `<a class="ph-quote" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${label}</a>` : ""}
    </div>`;
  }

  function refreshOffers(key) {
    if (!dialog.open || key !== offerKey) return;
    const item = state.allItems.find((entry) => entry.id === key);
    if (!item) return dialog.close();
    const cacheKey = fullOffersKey(key);
    const offers = [...(state.fullOffersCache.get(cacheKey) || item.offers || [])].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    const labels = [L("最低价", "Low"), L("中位价", "Median"), L("最高价", "High")];
    const loading = state.loadingOfferKeys.has(cacheKey);
    content.innerHTML = `
      <div class="ph-info">${tile(item.group)}<strong>${escapeHtml(item.name)}</strong></div>
      <div class="ph-summary">${[item.minPrice, item.medianPrice, item.maxPrice].map((v, i) =>
        `<div>${labels[i]}<b>${price(v)}</b></div>`).join("")}</div>
      <div class="ph-line"><h3>${L(`${item.shopCount} 家店铺报价`, `${item.shopCount} stores`)}</h3><small>${L("价格从低到高", "Lowest first")}</small></div>
      ${offers.map(offerRow).join("")}
      ${offers.length < item.offerCount ? `<button class="ph-more" data-action="more" ${loading ? "disabled" : ""}>${loading ? L("加载中…", "Loading…") : L("查看全部报价", "All offers")}</button>` : ""}
      <p class="ph-note">${L("报价仅供参考，实际价格与库存以店铺页面为准", "Verify price and availability with the store.")}</p>`;
  }

  const brands = ["ChatGPT", "Claude", "Gemini", "Codex", "all"];
  // 一次请求会多次更新加载状态。控件未变化时保留节点和键盘焦点。
  const rendered = new WeakMap();
  function updateButtons(container, markup) {
    if (rendered.get(container) === markup) return;
    container.innerHTML = markup;
    rendered.set(container, markup);
  }

  function sync() {
    const stores = state.mode === "shop";
    const busy = stores ? state.shopLoading : state.productLoading;
    find("h1 span").textContent = stores ? L("找店铺", "Stores") : L("棱镜比价", "PRISM Parity");
    find(".ph-ai span").textContent = L("AI 帮找", "Ask AI");
    find(".ph-menu").ariaLabel = L("更多操作", "More actions");
    nav.ariaLabel = L("手机主导航", "Main navigation");
    find('[data-action="close"]').ariaLabel = L("关闭", "Close");
    els.searchInput.placeholder = stores ? L("搜索店名、品牌或网址", "Search stores or URLs") : L("搜索商品、套餐或店铺", "Search products or stores");
    updateButtons(find(".ph-categories"), brands.map((g) => {
      const active = stores ? state.shopBrands.includes(g) : state.group === g && g !== "all";
      return `<button data-brand-key="${g}" aria-pressed="${active}">${tile(g)}${g === "all" ? L("全部", "All") : g}</button>`;
    }).join(""));
    find(".ph-order").hidden = stores;
    if (!stores && order.dataset.lang !== document.documentElement.lang) {
      order.dataset.lang = document.documentElement.lang;
      find(".ph-order span").textContent = L("排序方式", "Sort by");
      order.replaceChildren(...Array.from(els.sortSelect.options, option => new Option(option.text, option.value)));
    }
    order.value = state.sort;
    const stock = stores ? state.shopHasIntegrationCode : state.hideLastSyncOutOfStock;
    const labels = [L("综合", "Default"), stores ? L("有商品", "Has items") : L("价格", "Price"),
      stores ? L("有对接码", "Has code") : L("隐藏缺货", "In stock"), L("筛选", "Filters")];
    const active = [
      stores ? !state.shopOnlyInStock && !stock : state.sort === "relevance",
      stores ? state.shopOnlyInStock : state.sort === "price-asc",
      stock,
      stores ? state.shopOnlyInStock || state.shopBrands.length || state.shopSystemType !== "all"
        : state.group !== "all" || [state.type, state.plan, state.duration, state.price].some(v => v !== "all") || hasCustomPriceFilter()];
    updateButtons(find(".ph-sort"), ["default", "sort", "stock", "filters"].map((key, i) =>
      `<button data-action="${key}" aria-pressed="${!!active[i]}">${i === 3 ? icon("filter", 16) : ""}${labels[i]}${i === 1 && !stores ? icon("sort", 14) : ""}</button>`).join(""));
    const current = tools.hidden ? state.mode : "tools";
    const tabs = [
      ["product", "home", L("比价", "Prices")],
      ["shop", "shop", L("店铺", "Stores")],
      ["tools", "tools", L("工具", "Tools")],
      ["library", "star", L("收藏对比", "Saved")],
    ];
    updateButtons(nav, tabs.map(([key, glyph, label]) =>
      `<button data-action="${key}" ${current === key ? 'aria-current="page"' : ""}>${icon(glyph, 23)}${label}
        ${key === "library" && state.compareItems.length ? `<em>${state.compareItems.length}</em>` : ""}</button>`).join(""));
    if (!tools.hidden) renderTools();
    const total = stores ? state.shopTotal : state.productsData?.total;
    find('[data-action="done"]').textContent = busy ? L("查询中…", "Loading…") : L(`查看结果（${total ?? 0}）`, `Results (${total ?? 0})`);
  }

  function showResults() {
    window.scrollTo({ top: find(".ph-header").offsetHeight, behavior: "instant" });
  }

  const symbol = key => `<span class="ph-symbol ph-${key}-symbol">${icon(key, 21)}</span>`;

  function menu() {
    showSheet("menu", L("更多操作", "More actions"));
    const dark = document.documentElement.dataset.theme === "dark";
    const pet = !document.querySelector("#kunPet").hidden;
    const shortcuts = [
      ["share", "#shareFiltersBtn", L("分享筛选", "Share")],
      ["theme", "#themeToggleBtn", dark ? L("浅色模式", "Light") : L("深色模式", "Dark")],
      ["language", "#langToggleBtn", L("English", "中文")],
    ];
    const services = [
      ["add", "#submitShopBtn", L("收录店铺", "Submit store"), L("提交店铺网址，加入比价目录", "Add a store to the catalog")],
      ["promote", ".sponsor-nav", L("赞助推广", "Sponsorship"), L("申请展示或管理已有推广", "Submit or manage promotions")],
      ["shop", ".masthead-cta", L("我想开店", "Open a store"), L("注册店铺、找货源、获取对接码", "Registration and supplier guide")],
    ];
    content.innerHTML = `
      <div class="ph-shortcuts">${shortcuts.map(([glyph, selector, label]) =>
        `<button data-trigger="${selector}">${symbol(glyph)}${label}</button>`).join("")}</div>
      <button class="ph-row" data-action="pet" role="switch" aria-checked="${pet}">
        ${symbol("pet")}<strong>${L("电子宠物", "Pet")}</strong><span class="ph-switch"></span>
      </button>
      <h3>${L("商家服务", "Merchant services")}</h3>
      <div class="ph-group">${services.filter(([, selector]) => !document.querySelector(selector).hidden)
        .map(([glyph, selector, label, note]) => `<button class="ph-row" data-trigger="${selector}">
          ${symbol(glyph)}<span><strong>${label}</strong><small>${note}</small></span>${icon("next", 17)}
        </button>`).join("")}</div>`;
  }

  /** 工具入口按配置顺序展示。外站只允许 HTTPS，不转发搜索词或用户数据。 */
  function renderTools() {
    const groups = [
      [L("比价助手", "Price research"), [
        ["grid", L("品牌目录", "Brands"), L("按品牌浏览订阅与套餐", "Browse subscriptions by brand"), "/catalog/brands/"],
        ["book", L("比价指南", "Price guide"), L("了解报价、库存与筛选规则", "How prices and filters work"), "/guide/"],
      ]],
      [L("店铺与货源", "Stores and suppliers"), [
        ["shop", L("店铺目录", "Store directory"), L("浏览已收录的店铺", "Explore listed stores"), "/catalog/shops/"],
        ["tools", L("店铺对接码", "Supplier codes"), L("查找可对接的货源", "Find suppliers with integration codes"), "/catalog/integration-codes/"],
        ["add", L("联动小铺开店", "Open a store"), L("前往外部网站注册", "Register on an external site"), "/go/open-store"],
      ]],
    ];
    const sections = groups.map(([heading, items]) => {
      const links = items.map(([glyph, title, note, path]) => {
        const url = new URL(path, location.origin);
        const external = url.origin !== location.origin || path === "/go/open-store";
        if (url.origin !== location.origin && url.protocol !== "https:") return "";
        return `<a class="ph-row" href="${escapeHtml(url.href)}" ${external ? 'target="_blank" rel="noopener noreferrer"' : ""}>
          ${symbol(glyph)}<span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span>
          ${external ? `<b>${L("外站", "External")}</b>` : ""}${icon(external ? "external" : "next", 17)}
        </a>`;
      }).join("");
      return `<h3>${heading}</h3><div class="ph-group">${links}</div>`;
    }).join("");
    updateButtons(tools, `<h1>${L("工具箱", "Tools")}</h1>
      <button class="ph-feature" data-action="ai">${icon("ai", 32)}
        <span><strong>${L("AI 帮找", "Ask AI")}</strong><small>${L("说出预算和需求，查找合适的报价", "Find offers within your budget")}</small></span>
        ${icon("next", 20)}</button>${sections}`);
  }

  function toggleTools(show) {
    const currentlyOpen = !tools.hidden;
    if (show === currentlyOpen) return;
    if (show) previousScroll = window.scrollY;
    tools.hidden = !show;
    for (const node of root.querySelectorAll(".ph-header, .ph-sort, .ph-feed")) node.hidden = show;
    sync();
    window.scrollTo({ top: show ? 0 : previousScroll, behavior: "instant" });
  }

  order.addEventListener("change", () => changeSort(order.value));

  function changeSort(value) {
    els.sortSelect.value = value;
    els.sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
    if (!dialog.open) showResults();
  }

  root.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const { action, brandKey, trigger, profile } = button.dataset;
    const stores = state.mode === "shop";
    if (trigger) {
      dialog.close();
      document.querySelector(trigger).click();
    } else if (profile) {
      dialog.close();
      openShopProfile(profile);
    } else if (brandKey && brandKey !== "all") {
      if (stores) applyShopBrands(state.shopBrands.includes(brandKey) ? [] : [brandKey]);
      else selectProductGroup(state.group === brandKey ? "all" : brandKey);
    } else if (brandKey === "all" || action === "filters") {
      const categories = brandKey === "all" && !stores;
      showSheet(categories ? "brands" : "filters", categories ? L("全部品类", "Categories") : L("筛选", "Filters"));
      if (stores) setShopBrandMenuOpen(brandKey === "all");
    } else if (action === "close" || action === "done") {
      dialog.close();
      if (action === "done") showResults();
    } else if (action === "shop" || action === "product") {
      const restoring = !tools.hidden && action === state.mode;
      toggleTools(false);
      if (restoring) return;
      if (action !== state.mode) document.querySelector("#" + action + "Tab").click();
      window.scrollTo(0, 0);
    } else if (action === "tools") {
      toggleTools(true);
    } else if (action === "library") {
      openWorkbenchModal(state.compareItems.length ? "compare" : "favorites");
    } else if (action === "sort" || action === "default") {
      // 店铺接口固定按推荐排名返回，快捷操作仅改变收录商品和对接码条件。
      if (!stores) changeSort(action === "default" ? "relevance" : "price-asc");
      else if (action === "sort") els.shopOnlyInStockInput.click();
      else {
        state.shopOnlyInStock = false;
        state.shopHasIntegrationCode = false;
        syncControlsFromState();
        syncStateToUrl();
        fetchShops(false);
      }
      if (stores) showResults();
    } else if (action === "stock") {
      (stores ? els.shopHasIntegrationCodeInput : els.hideLastSyncOutOfStockInput).click();
      showResults();
    } else if (action === "ai") {
      event.stopPropagation();
      document.querySelector("#aiAssistantToggle").click();
    } else if (action === "pet") {
      dialog.close();
      document.dispatchEvent(new Event("kun-toggle"));
    } else if (action === "menu") {
      menu();
    } else if (action === "more") {
      fetchFullOffersForGroup(offerKey);
    }
  });

  // 仅标题栏响应下拉关闭，滚动长报价列表不会误关面板。
  const handle = dialog.querySelector("header");
  let dragStart;
  handle.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.target.closest("button")) return;
    handle.setPointerCapture(event.pointerId);
    dragStart = event.clientY;
  });
  handle.addEventListener("pointerup", (event) => {
    if (!handle.hasPointerCapture(event.pointerId)) return;
    if (event.clientY - dragStart >= 60) dialog.close();
  });
  handle.addEventListener("lostpointercapture", () => { dragStart = undefined; });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      const bounds = dialog.getBoundingClientRect();
      if (event.clientY < bounds.top || event.clientX < bounds.left || event.clientX > bounds.right) dialog.close();
    }
    if (event.target.closest("[data-group]")) {
      dialog.close();
      window.scrollTo(0, 0);
    }
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    offerKey = null;
    setShopBrandMenuOpen(false);
  });

  // 记录原位置以便横竖屏或窗口变化时还原桌面，保留输入值和监听器。
  function move(node, target, before = null) {
    const slot = document.createComment("desktop");
    node.before(slot);
    locations.set(node, slot);
    target.insertBefore(node, before);
  }

  function mount() {
    desktop.before(root);
    desktop.hidden = true;
    document.body.classList.add("phone");
    window.prismPhone = { product, shop, sync, openOffers, refreshOffers, showResults };
    move(strip, root, root.firstChild);
    move(search, find(".ph-search"));
    move(els.brandRail, find(".ph-options"));
    move(controls, find(".ph-options"));
    move(els.filterNoticeBar, find(".ph-feed"));
    move(els.requestMessage, find(".ph-feed"));
    move(els.resultStatus, find(".ph-feed"));
    move(els.productView, find(".ph-feed"));
    move(els.shopView, find(".ph-feed"));
    move(document.querySelector(".site-footer"), find(".ph-feed"));
    renderFilterControls();
    sync();
  }

  function unmount() {
    toggleTools(false);
    if (dialog.open) dialog.close();
    window.prismPhone = null;
    for (const [node, slot] of locations) slot.replaceWith(node);
    locations.clear();
    root.remove();
    desktop.hidden = false;
    els.moreFiltersPanel.hidden = true;
    document.body.classList.remove("phone");
    els.searchInput.placeholder = state.mode === "shop" ? L("搜索店铺、类别或网址…", "Search shops or URLs…")
      : L("搜索 ChatGPT Plus、Claude Pro、Codex、美区，或输入店铺名称…", "Search products or stores…");
  }

  function layout() {
    if (phoneLayout.matches) mount();
    else if (root.isConnected) unmount();
    else return;
    if (state.allItems.length) renderProducts();
    if (state.shopsData.length) renderShops();
    updateResultStatus();
    resize();
  }

  const viewport = window.visualViewport;
  function resize() {
    if (!root.isConnected || !viewport || viewport.scale !== 1) return;
    const dock = document.querySelector(".quick-dock");
    dock.style.setProperty("--keyboard-offset", Math.max(0, innerHeight - viewport.height - viewport.offsetTop) + "px");
    dock.style.setProperty("--visible-height", viewport.height + "px");
  }
  viewport?.addEventListener("resize", resize);
  viewport?.addEventListener("scroll", () => {
    if (!document.querySelector("#aiAssistantPanel").hidden) resize();
  });
  phoneLayout.addEventListener("change", layout);
  layout();
})();
