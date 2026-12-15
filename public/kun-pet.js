import { createBasketballRig, duration, shotDuration } from "./kun-basketball.mjs?v=3";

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
  const storageKey = "ldxp_kun_hidden";
  let drag = null;
  let timer;
  let nextAction = 0;
  let nextAuto = 0;
  let lookTimer;
  let animation = 0;
  const rig = createBasketballRig(pet);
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

  // 自动表演不弹气泡。首轮先展示两个招牌动作，之后穿插运球。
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
      perform(routine[nextAuto++ % routine.length], "", true);
    }, delay);
  }

  function stop() {
    clearTimeout(timer);
    clearTimeout(lookTimer);
    cancelAnimationFrame(animation);
    rig.reset();
    delete pet.dataset.action;
    delete pet.dataset.auto;
    speech.textContent = "";
  }

  function rest() {
    stop();
    schedule();
  }

  function perform(action, message = "", automatic = false) {
    stop();
    if (automatic) pet.dataset.auto = "";
    const length = action === "shot" ? shotDuration : duration;
    const rect = pet.getBoundingClientRect();
    const onRight = rect.left + rect.width / 2 > innerWidth / 2;
    pet.classList.toggle("is-right", onRight);
    pet.classList.toggle("is-high", rect.top < 96);
    pet.dataset.action = action;
    speech.textContent = message;
    if (action === "love" || action === "dance" || reducedMotion.matches) {
      timer = setTimeout(rest, 2500);
      return;
    }
    const start = performance.now();
    function tick(now) {
      const elapsed = now - start;
      if (elapsed >= length) return rest();
      rig.draw(action, elapsed, onRight ? -1 : 1);
      animation = requestAnimationFrame(tick);
    }
    animation = requestAnimationFrame(tick);
  }

  function setHidden(hidden) {
    pet.hidden = hidden;
    try {
      if (hidden) localStorage.setItem(storageKey, "1");
      else localStorage.removeItem(storageKey);
    } catch {
      // 隐私模式下仍允许本页收起和唤回。
    }
  }

  // 小屏默认收起，页脚仍可主动唤回，且不改写桌面偏好。
  const mobile = matchMedia("(max-width: 760px), (pointer: coarse) and (max-width: 1024px) and (max-height: 540px)");
  function restoreVisibility() {
    pet.hidden = mobile.matches;
    if (!mobile.matches) {
      try {
        pet.hidden = localStorage.getItem(storageKey) === "1";
      } catch {
        // 隐私模式下使用默认状态。
      }
    }
  }
  mobile.addEventListener("change", () => {
    restoreVisibility();
    rest();
  });
  restoreVisibility();

  document.addEventListener("visibilitychange", rest);
  reducedMotion.addEventListener("change", rest);
  schedule(1200);
  hide.addEventListener("click", () => {
    stop();
    setHidden(true);
    showToast(L("鸡哥休息啦，点页脚「练习时长两年半」可以唤回。", "Kun is resting. Tap “2.5 Years Training” in the footer to bring him back."));
  });
  document.addEventListener("kun-play", (event) => {
    if (pet.hidden) setHidden(false);
    perform(event.detail.secret ? "dance" : "cross");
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
    pet.style.setProperty("--x", drag.left + dx + "px");
    pet.style.setProperty("--y", drag.bottom - dy + "px");
  });
  play.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId !== drag?.id) return;
    drag = null;
    if (!pet.dataset.action) schedule();
  });

  play.addEventListener("click", (event) => {
    if (moved && event.detail) return;
    const [move, zh, en] = actions[nextAction++ % actions.length];
    perform(move, L(zh, en));
  });

  // 仅在鼠标移动时更新视线，限制瞳孔位移，避免穿出眼眶。
  let frame = 0;
  function resetGaze() {
    gaze.setAttribute("visibility", "hidden");
  }
  window.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || frame || drag || pet.hidden || pet.dataset.hoops || reducedMotion.matches) return;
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
})();
