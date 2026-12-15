/**
 * 悬浮 AI 检索助手：面板交互、请求 /api/ai、渲染报价卡片与指南回答。
 * 对话仅保留在当前面板会话中，关闭面板或刷新页面后清空。
 */
(() => {
  const toggle = document.getElementById("aiAssistantToggle");
  const panel = document.getElementById("aiAssistantPanel");
  const closeBtn = document.getElementById("aiAssistantClose");
  const form = document.getElementById("aiForm");
  const input = document.getElementById("aiInput");
  const messages = document.getElementById("aiMessages");
  const suggestions = document.getElementById("aiSuggestions");
  if (!toggle || !panel || !form || !input || !messages || !suggestions) return;

  const t = (zh, en) => {
    try {
      return window.PrismI18n?.isEn?.() ? en : zh;
    } catch {
      return zh;
    }
  };

  const INITIAL_SUGGESTIONS = [
    { zh: "便宜的 Claude 月付", en: "Cheap Claude monthly" },
    { zh: "ChatGPT 哪家最便宜", en: "Cheapest ChatGPT shop" },
    { zh: "对接码怎么用", en: "How to use integration codes" },
    { zh: "怎么开店", en: "How to open a store" },
    { zh: "价格是实时的吗", en: "Is pricing real-time?" },
  ];

  let lastQuestion = "";
  let busy = false;
  let panelOpener = toggle;

  // 清理早期版本可能写入的持久化记录，本版本只保留当前页面内的记录
  try {
    localStorage.removeItem("prism_ai_history_v1");
  } catch {
    // ignore
  }

  function openPanel(trigger = toggle) {
    panelOpener = trigger;
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    toggle.classList.add("is-open");
    input.focus();
    scrollToBottom();
  }

  function closePanel(restoreFocus = false) {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.classList.remove("is-open");
    if (restoreFocus && panelOpener.getClientRects().length) panelOpener.focus({ preventScroll: true });
  }

  function scrollToBottom() {
    messages.scrollTop = messages.scrollHeight;
  }

  function addBubble(role, text) {
    const bubble = document.createElement("div");
    bubble.className = `ai-bubble ai-bubble-${role}`;
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    bubble.appendChild(paragraph);
    messages.appendChild(bubble);
    scrollToBottom();
    return bubble;
  }

  function safeInternalUrl(raw) {
    return typeof raw === "string" && raw.startsWith("/") ? raw : null;
  }

  function safeExternalUrl(raw) {
    if (typeof raw !== "string" || !raw) return null;
    try {
      const url = new URL(raw, location.origin);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
    } catch {
      return null;
    }
  }

  function formatPrice(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return `¥${Number.isInteger(number) ? number : number.toFixed(2)}`;
  }

  function makeBadge(text, brand) {
    const badge = document.createElement("span");
    badge.className = brand ? "ai-badge ai-badge-brand" : "ai-badge";
    badge.textContent = text;
    if (brand) badge.insertAdjacentHTML("afterbegin", brandLogoHtml(text));
    return badge;
  }

  function buildProductCard(item) {
    const card = document.createElement("a");
    card.className = "ai-product-card";
    const href = safeExternalUrl(item.itemUrl) || safeExternalUrl(item.shopUrl);
    if (href) {
      card.href = href;
      card.target = "_blank";
      card.rel = "noopener noreferrer";
    }
    const head = document.createElement("div");
    head.className = "ai-product-head";
    const name = document.createElement("span");
    name.className = "ai-product-name";
    name.textContent = String(item.name || "");
    const price = document.createElement("strong");
    price.className = "ai-product-price";
    price.textContent = formatPrice(item.minPrice);
    head.append(name, price);

    const meta = document.createElement("div");
    meta.className = "ai-product-meta";
    if (item.group) meta.appendChild(makeBadge(String(item.group), true));
    const typeLabel = {
      ready: t("成品账号", "Account"), recharge: t("代充 / 卡密", "Top-up / Code"),
      api: t("API 中转", "API credits"), "sms-service": t("接码服务", "SMS service"),
      tutorial: t("教程", "Tutorial"),
    };
    const duration = { day: t("日付", "Daily"), week: t("周付", "Weekly"),
      month: t("月付", "Monthly"), quarter: t("季度", "Quarterly"),
      "half-year": t("半年", "Six months"), year: t("年付", "Annual") };
    if (Object.hasOwn(typeLabel, item.type)) meta.appendChild(makeBadge(typeLabel[item.type], false));
    if (item.plan && item.plan !== "all") meta.appendChild(makeBadge(String(item.plan).toUpperCase(), false));
    if (item.periodEvidence) meta.appendChild(makeBadge(t(`标题：${item.periodEvidence}`, `Listing: ${item.periodEvidence}`), false));
    else if (Object.hasOwn(duration, item.duration)) meta.appendChild(makeBadge(duration[item.duration], false));
    else if (item.type === "ready") meta.appendChild(makeBadge(t("周期未标明", "Term not stated"), false));
    const stock = {
      out: t("缺货", "Out of stock"), low: t("库存紧张", "Low stock"),
      normal: t("库存正常", "In stock"), sufficient: t("库存充足", "Well stocked"),
      unknown: t("库存未知", "Stock unknown"),
    };
    if (Object.hasOwn(stock, item.stockStatus)) meta.appendChild(makeBadge(stock[item.stockStatus], false));
    if (item.lastSyncedAt) {
      const synced = new Date(item.lastSyncedAt);
      if (Number.isFinite(synced.getTime())) {
        const date = synced.toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
        meta.appendChild(makeBadge(t(`${date} 同步`, `Synced ${date}`), false));
      }
    }
    const shopCount = Number(item.shopCount || 0);
    if (shopCount > 1) {
      const label = item.grouping && item.grouping !== "product" ? "家匹配" : "家同款";
      meta.appendChild(makeBadge(t(`${shopCount} ${label}`, `${shopCount} stores`), false));
    }
    if (item.shopName) {
      const lead = document.createElement("span");
      lead.className = "ai-product-lead";
      lead.textContent = `${t("最低", "Best")}：${item.shopName}`;
      meta.appendChild(lead);
    }
    card.append(head, meta);
    return card;
  }

  function toPageUrl(apiUrl) {
    try {
      const url = new URL(apiUrl, location.origin);
      if (url.pathname === "/api/shops") {
        url.searchParams.set("mode", "shop");
      }
      url.pathname = "/";
      url.searchParams.delete("page");
      url.searchParams.delete("pageSize");
      const query = url.searchParams.toString();
      return query ? `${url.pathname}?${query}` : url.pathname;
    } catch {
      return "/";
    }
  }

  function addActionLink(bubble, apiUrl, total) {
    const url = safeInternalUrl(apiUrl);
    if (!url) return;
    const isShopList = url.startsWith("/api/shops");
    const link = document.createElement("a");
    link.className = "ai-action";
    link.href = toPageUrl(url);
    if (isShopList) {
      link.textContent = t("查看匹配店铺 →", "View matching shops →");
    } else {
      link.textContent = total
        ? t(`查看全部 ${total} 个结果 →`, `View all ${total} results →`)
        : t("查看全部结果 →", "View all results →");
    }
    bubble.appendChild(link);
  }

  /** 在气泡内直接渲染真实报价卡片，数据来自现有 /api/products。 */
  async function renderProducts(bubble, apiUrl) {
    const wrap = document.createElement("div");
    wrap.className = "ai-products";
    const loading = document.createElement("span");
    loading.className = "ai-products-loading";
    loading.textContent = t("正在加载报价…", "Loading prices…");
    wrap.appendChild(loading);
    bubble.appendChild(wrap);
    scrollToBottom();
    try {
      const load = () => fetch(apiUrl, { headers: { Accept: "application/json" } });
      let response = await load();
      if (response.headers.get("X-Prism-Verification") === "required") {
        const { resumeProductFetch } = await import("/product-verification.mjs");
        response = await resumeProductFetch(response, load);
      }
      if (!response.ok) throw new Error("Product query unavailable");
      const data = await response.json();
      const items = Array.isArray(data?.items) ? data.items.slice(0, 4) : [];
      wrap.replaceChildren();
      if (items.length === 0) {
        const empty = document.createElement("span");
        empty.className = "ai-products-empty";
        empty.textContent = t("暂时没有匹配的报价，可以换个说法试试。", "No matching prices. Try another phrasing.");
        wrap.appendChild(empty);
        return;
      }
      items.forEach((item) => wrap.appendChild(buildProductCard(item)));
      const total = Number(data.total || 0);
      if (total > items.length) addActionLink(bubble, apiUrl, total);
      scrollToBottom();
    } catch {
      wrap.replaceChildren();
      const failed = document.createElement("span");
      failed.className = "ai-products-empty";
      failed.textContent = t("报价加载失败，请稍后再试。", "Failed to load prices.");
      wrap.appendChild(failed);
    }
  }

  function addSources(bubble, sources) {
    if (!Array.isArray(sources) || sources.length === 0) return;
    const wrap = document.createElement("div");
    wrap.className = "ai-sources";
    const label = document.createElement("span");
    label.textContent = t("参考：", "Sources: ");
    wrap.appendChild(label);
    sources.forEach((source, index) => {
      const url = safeInternalUrl(source?.url);
      if (!url) return;
      const link = document.createElement("a");
      link.href = url;
      link.textContent = String(source.title || url);
      wrap.appendChild(link);
      if (index < sources.length - 1) wrap.appendChild(document.createTextNode(" · "));
    });
    if (wrap.childElementCount > 0) bubble.appendChild(wrap);
  }

  function addRetry(bubble) {
    if (!lastQuestion) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-action ai-retry";
    button.textContent = t("重试", "Retry");
    button.addEventListener("click", () => {
      bubble.remove();
      sendQuestion(lastQuestion);
    });
    bubble.appendChild(button);
  }

  function renderSuggestions(items) {
    suggestions.replaceChildren();
    items.forEach((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ai-chip";
      const label = t(item.zh, item.en);
      button.textContent = label;
      button.addEventListener("click", () => sendQuestion(label));
      suggestions.appendChild(button);
    });
  }

  function renderItemCards(bubble, items, apiUrl, total, reviewStatus) {
    const wrap = document.createElement("div");
    wrap.className = "ai-products";
    const shown = items.slice(0, 4);
    function makeCard(item) {
      const card = buildProductCard(item);
      if (reviewStatus === "unverified") card.appendChild(makeBadge(t("未核验候选", "Unverified match"), false));
      return card;
    }
    shown.forEach((item) => wrap.appendChild(makeCard(item)));
    bubble.appendChild(wrap);
    const count = Number(total);
    if (items.length > shown.length) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "ai-action ai-retry";
      const remainder = items.slice(shown.length);
      more.textContent = t(`再显示 ${remainder.length} 条报价 →`, `Show ${remainder.length} more offers →`);
      more.addEventListener("click", () => {
        const cards = remainder.map(makeCard);
        wrap.append(...cards);
        cards.find(card => card.hasAttribute("href"))?.focus();
        more.remove();
        scrollToBottom();
      });
      bubble.appendChild(more);
    }
    if (apiUrl && (!Number.isFinite(count) || count > items.length)) {
      addActionLink(bubble, apiUrl, Number.isFinite(count) ? count : undefined);
    } else if (!apiUrl && Number.isFinite(count) && count > items.length) {
      const note = document.createElement("p");
      note.className = "ai-products-empty";
      note.textContent = t(`返回前 ${items.length} / ${count} 组；可以加上具体规格或价格范围缩小结果。`,
        `Showing the first ${items.length} of ${count} results. Add a specification or budget to narrow the search.`);
      bubble.appendChild(note);
    }
    scrollToBottom();
  }

  function renderPayload(payload) {
    const bubble = addBubble("bot", String(payload.message || ""));
    if (Array.isArray(payload.items)) {
      if (payload.items.length) renderItemCards(bubble, payload.items, payload.apiUrl, payload.total, payload.catalogReview?.status);
    } else if ((payload.type === "compare" || payload.type === "mixed") && safeInternalUrl(payload.apiUrl)) {
      void renderProducts(bubble, payload.apiUrl);
    } else if (payload.apiUrl) {
      addActionLink(bubble, payload.apiUrl);
    }
    addSources(bubble, payload.sources);
    if (Array.isArray(payload.suggestions) && payload.suggestions.length > 0) {
      renderSuggestions(payload.suggestions.map((question) => ({ zh: question, en: question })));
    }
  }

  async function sendQuestion(raw) {
    const question = String(raw || "").trim();
    if (!question || busy) return;
    lastQuestion = question;
    busy = true;
    renderSuggestions([]);
    addBubble("user", question);
    const loading = addBubble("bot", t("正在查询，可能需要十几秒…", "Searching, this may take a few seconds…"));
    loading.classList.add("ai-loading");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 65000);
    try {
      const response = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      loading.remove();
      if (!response.ok || !payload) {
        addRetry(addBubble("bot", payload?.error || t("请求失败，请稍后再试。", "Request failed. Please try again.")));
        return;
      }
      renderPayload(payload);
    } catch {
      loading.remove();
      addRetry(addBubble("bot", t("网络异常或响应超时，请稍后再试。", "Network error or timeout. Please try again.")));
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }

  toggle.addEventListener("click", () => {
    if (panel.hidden) openPanel();
    else closePanel();
  });
  closeBtn?.addEventListener("click", () => closePanel(true));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const question = input.value;
    input.value = "";
    sendQuestion(question);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      closePanel(true);
    }
  });
  document.addEventListener("click", (event) => {
    const trigger = event.target?.closest?.('.tool-item[data-action="ai"], .ph-ai[data-action="ai"]');
    if (trigger) {
      openPanel(trigger);
      return;
    }
    if (panel.hidden) return;
    // composedPath 保留事件派发时的祖先链；快捷按钮被移除后仍能判定为面板内部点击。
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    if (path.includes(panel) || path.includes(toggle)) return;
    closePanel();
  });

  renderSuggestions(INITIAL_SUGGESTIONS);
})();
