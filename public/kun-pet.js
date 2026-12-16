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
  let nextSponsor = performance.now() + 15000;
  let drag = null;
  let timer;
  let nextAction = 0;
  let nextAuto = 0;
  let lookTimer;
  let animation = 0;
  const rig = createBasketballRig(pet);
  const mobileBall = play.querySelector(".kun-mobile-ball");
  const mobileArt = play.querySelector(".kun-mobile-art");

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
    ["shot", "看我跳投！", "Jump shot!"],
    ["cross", "左右换手！", "Crossover!"],
    ["tempo", "快、快……慢！", "Change of pace!"],
    ["behind", "球去哪儿了？", "Behind the back!"],
    ["spin", "稳住，别掉！", "Keep it spinning!"],
    ["love", "嘿嘿，再摸摸～", "One more pat?"],
    ["dance", "这段练了两年半！", "2½ years of practice!"],
  ];

  // 首轮先展示两个招牌动作，之后穿插运球。
  const routine = ["shoulder", "shot", "cross", "behind", "shoulder", "spin", "shot", "tempo"];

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
          nextSponsor = performance.now() + 45000;
          timer = setTimeout(rest, 4000);
          return;
        }
        nextSponsor = performance.now() + 15000;
      }
      perform(routine[nextAuto++ % routine.length], "", true);
    }, delay);
  }

  function stop() {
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
    const draw = pet.dataset.renderer === "mobile" ? drawMobile : rig.draw;
    const start = performance.now();
    function tick(now) {
      const elapsed = now - start;
      if (elapsed >= length) return rest();
      draw(action, elapsed, onRight ? -1 : 1);
      animation = requestAnimationFrame(tick);
    }
    animation = requestAnimationFrame(tick);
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
    if (pet.dataset.renderer !== "desktop" || event.pointerType !== "mouse" || frame || drag || pet.hidden || pet.dataset.hoops || reducedMotion.matches) return;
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
