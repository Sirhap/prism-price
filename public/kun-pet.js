import { ballAt, createBasketballRig, duration, jumpAt, shotDuration } from "./kun-basketball.mjs?v=3";

/** 首页电子宠物。仅在本机记住收起偏好，彩蛋和拖动不发请求。 */
(() => {
  const pet = document.querySelector("#kunPet");
  const play = pet.querySelector(".kun-play");
  const hide = pet.querySelector(".kun-hide");
  const speech = pet.querySelector(".kun-speech");
  const gaze = pet.querySelector(".kun-gaze");
  const pupils = pet.querySelector(".kun-pupils");
  const footer = document.querySelector("#kunEggBtn");
  const dock = document.querySelector("#compareBar");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const sponsor = pet.querySelector(".kun-sponsor");
  const mobile = matchMedia("(max-width: 760px), (pointer: coarse) and (max-width: 1024px) and (max-height: 540px)");
  const sponsorFirstDelay = 7500;
  const sponsorCooldown = 22500;
  const sponsorNoAdRetry = 15000;
  const sponsorDisplayTime = 4000;
  let nextSponsor = performance.now() + sponsorFirstDelay;
  let drag = null;
  let timer;
  let nextAction = 0;
  let nextAuto = 0;
  let lookTimer;
  let animation = 0;
  const rig = createBasketballRig(pet);
  const mobileBall = play.querySelector(".kun-mobile-ball");
  const mobileArt = play.querySelector(".kun-mobile-art");
  const rearArt = play.querySelector(".kun-rear-art");
  let rearLoading, rearAttempts = 0, rearGeneration = 0;

  function loadRearArt() {
    if (rearLoading) return rearLoading;
    const url = new URL(rearArt.dataset.src, location.origin);
    if (rearAttempts) url.searchParams.set("retry", String(rearAttempts));
    rearAttempts += 1;
    rearLoading = new Promise(resolve => {
      rearArt.onload = () => resolve(true);
      rearArt.onerror = () => resolve(false);
      rearArt.src = url.href;
    }).then(ready => {
      rearArt.onload = rearArt.onerror = null;
      if (!ready) {
        rearArt.removeAttribute("src");
        rearLoading = undefined;
      }
      return ready;
    });
    return rearLoading;
  }

  const easeTurn = t => {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  };
  const dip = (t, start, peak, end) =>
    easeTurn((t - start) / (peak - start)) * easeTurn((end - t) / (end - peak));

  function drawRear(elapsed, direction) {
    const back = elapsed >= 280 && elapsed < 2100;
    pet.toggleAttribute("data-rear-view", back);
    if (back) {
      const width = .14 + .86 * easeTurn(Math.min((elapsed - 280) / 260, (2100 - elapsed) / 220));
      const first = dip(elapsed, 560, 780, 1080);
      const second = dip(elapsed, 1120, 1430, 1820);
      const lean = direction * (first - second * .84);
      const down = 3.7 * (first + second);
      rearArt.style.transform = `translate(${lean * 3.1}%, ${down}%) rotate(${lean * 11}deg) scaleX(${width})`;
      mobileBall.style.top = `${64.4 + down * .45}%`;
    } else {
      const width = .14 + .86 * easeTurn(elapsed < 280 ? 1 - elapsed / 280 : (elapsed - 2100) / 300);
      pet.style.setProperty("--kun-turn", String(width));
    }
  }

  function canPlayRear() {
    return !document.hidden && !reducedMotion.matches && !pet.hidden && pet.getClientRects().length &&
      !document.querySelector("dialog[open], .modal:not([hidden]), .ai-panel:not([hidden])");
  }

  function drawMobile(move, elapsed, direction) {
    const { x, y, front, angle, squash } = ballAt(move, elapsed, direction);
    const ballX = direction < 0 && move !== "shot" ? 504 - x : x;
    mobileBall.style.left = (ballX - 80) / 320 * 100 + "%";
    mobileBall.style.top = (y - 332) / 500 * 100 + "%";
    mobileBall.style.zIndex = front ? "2" : "0";
    mobileBall.style.transform = `translate(-50%, -50%) rotate(${angle}deg) scale(${1 + squash}, ${1 - squash})`;
    const hop = move === "shot" ? jumpAt(elapsed).height : 0;
    const sway = move === "shoulder" ? (x - 160) / 13 : (ballX - 252) / 62;
    mobileArt.style.transform = `translate(${sway}%, ${-hop / 5}%) rotate(${sway * 1.25}deg)`;
  }

  function resetMobile() {
    mobileBall.removeAttribute("style");
    mobileArt.removeAttribute("style");
  }
  const actions = [
    ["shoulder", "铁山靠！", "Shoulder pop!"],
    ["rear-shoulder", "背影铁山靠！", "Back-view shoulder pop!"],
    ["shot", "看我跳投！", "Jump shot!"],
    ["cross", "左右换手！", "Crossover!"],
    ["tempo", "快、快……慢！", "Change of pace!"],
    ["behind", "球去哪儿了？", "Behind the back!"],
    ["spin", "稳住，别掉！", "Keep it spinning!"],
    ["love", "嘿嘿，再摸摸～", "One more pat?"],
    ["dance", "这段练了两年半！", "2½ years of practice!"],
  ];

  // 首轮先展示两个招牌动作，之后穿插运球。
  const routine = ["shoulder", "shot", "cross", "behind", "shoulder", "spin", "shot", "tempo", "rear-shoulder"];

  function localize() {
    play.ariaLabel = L("和鸡哥玩篮球，可拖动换位置", "Play with Kun. Drag to move.");
    hide.title = hide.ariaLabel = L("收起鸡哥，可从页脚唤回", "Hide Kun. Bring him back from the footer.");
    footer.title = footer.ariaLabel = L("召唤鸡哥，输入 IKUN 试试", "Call Kun or type IKUN to see a trick");
  }
  localize();
  window.addEventListener("prism:langchange", localize);

  function schedule(delay = 4000 + Math.random() * 2500) {
    clearTimeout(timer);
    if (document.hidden || reducedMotion.matches || pet.hidden || drag) return;
    timer = setTimeout(() => {
      if (document.hidden || reducedMotion.matches || pet.hidden || drag) return;
      if (!pet.getClientRects().length || document.querySelector("dialog[open], .modal:not([hidden])")) {
        schedule();
        return;
      }
      if (pet.classList.contains("is-scrolling")) return schedule();
      if (performance.now() >= nextSponsor) {
        positionSpeech();
        document.dispatchEvent(new Event("kun-sponsor"));
        if (!sponsor.hidden) {
          nextSponsor = performance.now() + sponsorCooldown;
          timer = setTimeout(rest, sponsorDisplayTime);
          return;
        }
        nextSponsor = performance.now() + sponsorNoAdRetry;
      }
      perform(routine[nextAuto++ % routine.length], "", true);
    }, delay);
  }

  function stop() {
    rearGeneration += 1;
    if (pet.dataset.action === "rear-shoulder") {
      pet.removeAttribute("data-rear-view");
      pet.style.removeProperty("--kun-turn");
      rearArt.removeAttribute("style");
    }
    clearTimeout(timer);
    clearTimeout(lookTimer);
    cancelAnimationFrame(animation);
    rig.reset();
    resetMobile();
    delete pet.dataset.action;
    delete pet.dataset.auto;
    speech.textContent = "";
    sponsor.hidden = true;
  }

  function rest() {
    stop();
    schedule();
  }

  function positionSpeech() {
    const rect = pet.getBoundingClientRect();
    const onRight = rect.left + rect.width / 2 > innerWidth / 2;
    pet.classList.toggle("is-right", onRight);
    pet.classList.toggle("is-high", rect.top < 96);
    return onRight;
  }

  function perform(action, message = "", automatic = false) {
    stop();
    if (automatic) pet.dataset.auto = "";
    const length = action === "shot" ? shotDuration : duration;
    const onRight = positionSpeech();
    pet.dataset.action = action;
    speech.textContent = message;
    if (action === "love" || action === "dance" || reducedMotion.matches) {
      timer = setTimeout(rest, 2500);
      return;
    }
    const rear = action === "rear-shoulder";
    const draw = pet.dataset.renderer === "mobile" ? drawMobile : rig.draw;
    const begin = () => {
      const start = performance.now();
      function tick(now) {
        const elapsed = now - start;
        if (elapsed >= length || (rear && !canPlayRear())) return rest();
        if (rear) drawRear(elapsed, onRight ? -1 : 1);
        else draw(action, elapsed, onRight ? -1 : 1);
        animation = requestAnimationFrame(tick);
      }
      animation = requestAnimationFrame(tick);
    };
    if (!rear) return begin();
    if (!canPlayRear()) return rest();
    const current = rearGeneration;
    // Keep the front visible until the back view has arrived. A new action,
    // a hidden pet or a layout change invalidates delayed asset callbacks.
    timer = setTimeout(rest, 1500);
    void loadRearArt().then(ready => {
      if (current !== rearGeneration) return;
      if (!ready || !canPlayRear()) return rest();
      clearTimeout(timer);
      begin();
    });
  }

  let visibilityRequest = 0;
  async function restoreVisibility(action) {
    const request = ++visibilityRequest;
    if (!window.PrismHome.petWanted()) {
      pet.hidden = true;
      stop();
      return;
    }
    const compact = mobile.matches;
    const renderer = compact ? "mobile" : "desktop";
    if (pet.hidden || pet.dataset.renderer !== renderer) {
      pet.hidden = true;
      const ready = await window.PrismHome.installPetArt(compact);
      // Closing or rotating during a slow download supersedes this update.
      if (!ready || request !== visibilityRequest || !window.PrismHome.petWanted()) return;
      pet.dataset.renderer = renderer;
      pet.hidden = false;
    }
    if (action) perform(action);
    else schedule(1200);
  }

  function setWanted(wanted, action) {
    window.PrismHome.setPetWanted(wanted);
    void restoreVisibility(action);
  }

  document.addEventListener("kun-toggle", () => {
    const wanted = !window.PrismHome.petWanted();
    setWanted(wanted, wanted ? "cross" : undefined);
  });
  document.addEventListener("kun-favorite", () => {
    if (mobile.matches && !pet.hidden && !drag) perform("love", L("收藏好啦！", "Saved!"));
  });

  let scrollTimer;
  window.addEventListener("scroll", () => {
    if (!mobile.matches || drag || pet.hidden) return;
    pet.classList.add("is-scrolling");
    sponsor.hidden = true;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => pet.classList.remove("is-scrolling"), 450);
  }, { passive: true });

  mobile.addEventListener("change", () => {
    stop();
    pet.classList.remove("is-scrolling");
    void restoreVisibility();
  });
  window.addEventListener("online", () => { if (pet.hidden) void restoreVisibility(); });
  void restoreVisibility();

  document.addEventListener("visibilitychange", rest);
  reducedMotion.addEventListener("change", rest);
  hide.addEventListener("click", () => {
    setWanted(false);
    showToast(L("鸡哥休息啦，点页脚「练习时长两年半」可以唤回。", "Kun is resting. Tap “2.5 Years Training” in the footer to bring him back."));
  });
  document.addEventListener("kun-play", (event) => {
    setWanted(true, event.detail?.secret ? "dance" : "cross");
  });

  // 比价栏会随语言、商品数量和窗口宽度换行，按实际占用高度让位。
  new ResizeObserver(() => {
    const floor = dock.hidden ? 0 : innerHeight - dock.getBoundingClientRect().top + 8;
    pet.style.setProperty("--dock", floor + "px");
  }).observe(dock);

  let moved = false;
  play.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    stop();
    moved = false;
    const rect = pet.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, bottom: innerHeight - rect.bottom };
    play.setPointerCapture(event.pointerId);
  });

  play.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    if (mobile.matches) {
      pet.classList.add("is-dragging");
      pet.style.setProperty("--drag-x", drag.left + dx + "px");
      return;
    }
    pet.style.setProperty("--x", drag.left + dx + "px");
    pet.style.setProperty("--y", drag.bottom - dy + "px");
  });
  play.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId !== drag?.id) return;
    if (pet.classList.contains("is-dragging")) {
      pet.classList.toggle("is-docked-right", pet.getBoundingClientRect().left + pet.offsetWidth / 2 > innerWidth / 2);
      pet.classList.remove("is-dragging");
    }
    drag = null;
    if (!pet.dataset.action) schedule();
  });

  let lastTap = 0;
  play.addEventListener("click", (event) => {
    if (moved && event.detail) return;
    if (mobile.matches && lastTap && performance.now() - lastTap < 350) {
      lastTap = 0;
      return perform("dance", L("一起跳！", "Dance!"));
    }
    lastTap = performance.now();
    const [move, zh, en] = actions[nextAction++ % actions.length];
    perform(move, L(zh, en));
  });

  // 仅在鼠标移动时更新视线，限制瞳孔位移，避免穿出眼眶。
  let frame = 0;
  function resetGaze() {
    gaze.setAttribute("visibility", "hidden");
  }
  window.addEventListener("pointermove", (event) => {
    if (pet.dataset.action === "rear-shoulder" || pet.dataset.renderer !== "desktop" || event.pointerType !== "mouse" || frame || drag || pet.hidden || pet.dataset.hoops || reducedMotion.matches) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (drag || pet.hidden || pet.dataset.hoops || reducedMotion.matches) return;
      const rect = play.getBoundingClientRect();
      if (!rect.width) return;
      const dx = event.clientX - rect.left - rect.width * .63;
      const dy = event.clientY - rect.top - rect.height * .4;
      const scale = 13 / Math.max(100, Math.hypot(dx, dy));
      clearTimeout(lookTimer);
      lookTimer = setTimeout(resetGaze, 1100);
      gaze.setAttribute("visibility", "visible");
      pupils.setAttribute("transform", `translate(${dx * scale} ${dy * scale})`);
    });
  });
  window.prismPetLoaded = true;
})();
