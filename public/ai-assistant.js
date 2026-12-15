/**
 * 悬浮 AI 检索助手：面板交互、请求 /api/ai、渲染报价卡片与指南回答。
 * 对话仅保留在当前页面内存中。关闭面板不清空，开始新对话或刷新页面才重置。
 */
(() => {
  const toggle = document.getElementById("aiAssistantToggle");
  const panel = document.getElementById("aiAssistantPanel");
  const closeBtn = document.getElementById("aiAssistantClose");
  const form = document.getElementById("aiForm");
  const input = document.getElementById("aiInput");
  const messages = document.getElementById("aiMessages");
  const suggestions = document.getElementById("aiSuggestions");
  const newChat = document.getElementById("aiNewChat");
  const send = document.getElementById("aiSend");
  const greeting = messages?.firstElementChild;
  if (!toggle || !panel || !form || !input || !messages || !suggestions || !newChat || !send || !greeting) return;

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

  const MAX_HISTORY = 16;
  const MAX_CONTEXT = 2048;
  const HISTORY_LIMIT = 200;
  const history = [];
  let context;
  let inFlight = null;
  let transcriptController = new AbortController();
  let retryButton = null;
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

  function atBottom() {
    return messages.scrollHeight - messages.clientHeight - messages.scrollTop < 36;
  }

  function drawAnswer(answer, text) {
    if (window.PrismMarkdown) window.PrismMarkdown.render(answer, text);
    else answer.textContent = text;
  }

  function addBubble(role, text, allowMarkdown = false) {
    const followLatest = role === "user" || atBottom();
    const bubble = document.createElement("div");
    bubble.className = `ai-bubble ai-bubble-${role}`;
    const answer = document.createElement(allowMarkdown ? "div" : "p");
    const speaker = document.createElement("span");
    speaker.className = "sr-only";
    speaker.textContent = role === "user" ? t("你：", "You: ") : t("助手：", "Assistant: ");
    bubble.append(speaker, answer);
    if (allowMarkdown) {
      answer.className = "ai-answer";
      if (text) drawAnswer(answer, text);
    } else answer.textContent = text;
    messages.appendChild(bubble);
    if (followLatest) scrollToBottom();
    return bubble;
  }

  function safeInternalUrl(raw) {
    if (typeof raw !== "string" || !/^\/(?!\/)/.test(raw) || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return null;
    try {
      const url = new URL(raw, location.origin);
      if (url.origin !== location.origin || url.pathname.startsWith("//")) return null;
      return url.pathname + url.search + url.hash;
    } catch {
      return null;
    }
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
  async function renderProducts(bubble, apiUrl, signal) {
    const wrap = document.createElement("div");
    wrap.className = "ai-products";
    const loading = document.createElement("span");
    loading.className = "ai-products-loading";
    loading.textContent = t("正在加载报价…", "Loading prices…");
    wrap.appendChild(loading);
    const followLatest = atBottom();
    bubble.appendChild(wrap);
    if (followLatest) scrollToBottom();
    try {
      const load = () => fetch(apiUrl, { headers: { Accept: "application/json" }, signal });
      let response = await load();
      if (response.headers.get("X-Prism-Verification") === "required") {
        const { resumeProductFetch } = await import("/product-verification.mjs");
        response = await resumeProductFetch(response, load, signal);
      }
      if (!response.ok) throw new Error("Product query unavailable");
      const data = await response.json();
      if (signal.aborted) return;
      const followLatest = atBottom();
      const items = Array.isArray(data?.items) ? data.items.slice(0, 4) : [];
      wrap.replaceChildren();
      if (items.length === 0) {
        const empty = document.createElement("span");
        empty.className = "ai-products-empty";
        empty.textContent = t("暂时没有匹配的报价，可以换个说法试试。", "No matching prices. Try another phrasing.");
        wrap.appendChild(empty);
        if (followLatest) scrollToBottom();
        return;
      }
      items.forEach((item) => wrap.appendChild(buildProductCard(item)));
      const total = Number(data.total || 0);
      if (total > items.length) addActionLink(bubble, apiUrl, total);
      if (followLatest) scrollToBottom();
    } catch {
      if (signal.aborted) return;
      const followLatest = atBottom();
      wrap.replaceChildren();
      const failed = document.createElement("span");
      failed.className = "ai-products-empty";
      failed.textContent = t("报价加载失败，请稍后再试。", "Failed to load prices.");
      wrap.appendChild(failed);
      if (followLatest) scrollToBottom();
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

  function addRetry(bubble, question) {
    const followLatest = atBottom();
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-action ai-retry";
    button.textContent = t("重试", "Retry");
    button.addEventListener("click", () => {
      if (inFlight || retryButton !== button) return;
      bubble.remove();
      sendQuestion(question, true);
      input.focus({ preventScroll: true });
    });
    bubble.appendChild(button);
    retryButton = button;
    if (followLatest) scrollToBottom();
  }

  function renderSuggestions(items) {
    suggestions.replaceChildren();
    items.forEach((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ai-chip";
      const label = t(item.zh, item.en);
      button.textContent = label;
      button.addEventListener("click", () => {
        if (inFlight) return;
        sendQuestion(label);
        input.focus({ preventScroll: true });
      });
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
  }

  function renderPayload(payload, bubble) {
    const followLatest = atBottom();
    const answer = bubble.querySelector(".ai-answer");
    answer.inert = false;
    drawAnswer(answer, payload.message);
    const apiUrl = safeInternalUrl(payload.apiUrl);
    if (Array.isArray(payload.items)) {
      if (payload.items.length) renderItemCards(bubble, payload.items, apiUrl, payload.total, payload.catalogReview?.status);
    } else if ((payload.type === "compare" || payload.type === "mixed") && apiUrl) {
      void renderProducts(bubble, apiUrl, transcriptController.signal);
    } else if (apiUrl) {
      addActionLink(bubble, apiUrl);
    }
    addSources(bubble, payload.sources);
    if (Array.isArray(payload.suggestions) && payload.suggestions.length > 0) {
      renderSuggestions(payload.suggestions.map((question) => ({ zh: question, en: question })));
    }
    if (followLatest) scrollToBottom();
  }

  function resetConversation() {
    const pending = inFlight;
    inFlight = null;
    pending?.abort();
    transcriptController.abort();
    transcriptController = new AbortController();
    history.length = 0;
    context = undefined;
    retryButton = null;
    messages.replaceChildren(greeting);
    messages.scrollTop = 0;
    input.value = "";
    send.disabled = false;
    newChat.disabled = true;
    renderSuggestions(INITIAL_SUGGESTIONS);
    input.focus({ preventScroll: true });
  }

  async function sendQuestion(raw, retry = false) {
    const question = String(raw || "").trim().slice(0, HISTORY_LIMIT);
    if (!question || inFlight) return;
    retryButton?.remove();
    retryButton = null;
    const request = new AbortController();
    inFlight = request;
    send.disabled = true;
    newChat.disabled = false;
    renderSuggestions([]);
    if (!retry) addBubble("user", question);
    const bubble = addBubble("bot", "", true);
    const answer = bubble.querySelector(".ai-answer");
    answer.inert = true;
    const status = document.createElement("p");
    status.className = "ai-loading";
    status.setAttribute("role", "status");
    status.textContent = t("等待响应…", "Waiting for a response…");
    bubble.append(status);
    scrollToBottom();

    const transport = window.PrismAiStream;
    const current = () => inFlight === request;
    const draft = transport?.createDraft((text) => {
      if (!current()) return;
      const followLatest = atBottom();
      status.remove();
      drawAnswer(answer, text);
      if (followLatest) scrollToBottom();
    });
    const notePhase = (phase) => {
      if (!current()) return;
      const followLatest = atBottom();
      if (!status.isConnected) bubble.append(status);
      status.textContent = {
        catalog: t("正在查找收录报价…", "Checking indexed prices…"),
        model: t("正在生成回复…", "Preparing a reply…"),
        verify: t("正在核对结果…", "Verifying results…"),
      }[phase];
      if (followLatest) scrollToBottom();
    };
    const fail = (message) => {
      if (!current()) return;
      status.remove();
      const partial = draft?.hasText();
      if (partial) draft.flush();
      answer.inert = false;
      const error = document.createElement("p");
      error.className = "ai-stream-notice";
      error.textContent = partial
        ? t("回复中断，以上内容未完成。", "The reply was interrupted and is incomplete.")
        : message;
      bubble.append(error);
      addRetry(bubble, question);
    };
    const timer = setTimeout(() => request.abort(), 65000);
    try {
      const response = await fetch("/api/ai", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(transport ? { Accept: "text/event-stream, application/json" } : {}),
        },
        body: JSON.stringify({ question, ...(history.length ? { history } : {}), ...(context ? { context } : {}) }),
        cache: "no-store",
        signal: request.signal,
      });
      const payload = transport
        ? await transport.readResponse(response, {
            signal: request.signal,
            onPhase: notePhase,
            onDelta: text => { if (current()) draft.append(text); },
          })
        : await response.json().catch(() => null);
      // 不允许旧请求把内容重新写到已经清空的记录或下一轮对话。
      if (!current()) return;
      if (!response.ok || typeof payload?.message !== "string") {
        fail(payload?.error || t("请求失败，请稍后再试。", "Request failed. Please try again."));
        return;
      }
      status.remove();
      draft?.cancel();
      if (Object.hasOwn(payload, "context") && payload.context === null) {
        context = undefined;
        history.length = 0;
      } else {
        history.push(question);
        if (history.length > MAX_HISTORY) history.shift();
        if (typeof payload.context === "string" && payload.context.length <= MAX_CONTEXT) context = payload.context;
      }
      renderPayload(payload, bubble);
    } catch (error) {
      fail(error?.publicMessage || t("网络异常或响应超时，请稍后再试。", "Network error or timeout. Please try again."));
    } finally {
      clearTimeout(timer);
      draft?.cancel();
      if (current()) {
        inFlight = null;
        send.disabled = false;
      }
    }
  }

  newChat.addEventListener("click", resetConversation);
  toggle.addEventListener("click", () => {
    if (panel.hidden) openPanel();
    else closePanel();
  });
  closeBtn?.addEventListener("click", () => closePanel(true));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (inFlight || !input.value.trim()) return;
    const question = input.value;
    input.value = "";
    sendQuestion(question);
    input.focus({ preventScroll: true });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      closePanel(true);
    }
  });
  document.addEventListener("click", (event) => {
    const trigger = event.target?.closest?.('#toolsView [data-action="ai"], .ph-ai[data-action="ai"]');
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
