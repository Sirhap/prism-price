import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const runtime = readFileSync(new URL("../public/kun-pet.js", import.meta.url), "utf8").replace(/^import [^\n]+\n/, "");

function simulate({ hasSponsor = true, reducedMotion = false, modal = false } = {}) {
  let now = 0, nextId = 0;
  const jobs = new Map(), attempts = [], draws = [];
  const add = (fn, delay) => jobs.set(++nextId, { time: now + delay, fn }) && nextId;
  function until(end) {
    while (true) {
      const next = [...jobs].sort((a, b) => a[1].time - b[1].time)[0];
      if (!next || next[1].time > end) break;
      jobs.delete(next[0]);
      now = next[1].time;
      next[1].fn();
    }
    now = end;
  }
  const el = () => Object.assign(new EventTarget(), {
    hidden: false, style: {}, removeAttribute() {}, querySelector: () => el(),
  });
  const bubble = el();
  bubble.hidden = true;
  const pet = Object.assign(el(), {
    dataset: { renderer: "mobile" }, getClientRects: () => [true],
    classList: { contains: () => false, toggle() {} },
    getBoundingClientRect: () => ({ left: 0, top: 330, width: 44 }),
    querySelector: query => query === ".kun-sponsor" ? bubble : el(),
  });
  const document = Object.assign(new EventTarget(), {
    hidden: false, querySelector: query => {
      if (query === "#kunPet") return pet;
      return query.startsWith("dialog") ? (modal ? {} : null) : el();
    },
  });
  const window = Object.assign(new EventTarget(), { PrismHome: { petWanted: () => true } });
  document.addEventListener("kun-sponsor", () => { attempts.push(now); bubble.hidden = !hasSponsor; });
  const math = Object.create(Math);
  math.random = () => 0;
  runInNewContext(runtime, {
    window, document, Event, Math: math, innerWidth: 390, innerHeight: 844,
    performance: { now: () => now },
    setTimeout: add, clearTimeout: id => jobs.delete(id),
    requestAnimationFrame: fn => add(() => fn(now), 100), cancelAnimationFrame: id => jobs.delete(id),
    matchMedia: query => Object.assign(new EventTarget(), { matches: query.startsWith("(prefers") ? reducedMotion : true }),
    L: zh => zh, duration: 2400, shotDuration: 3200, ResizeObserver: class { observe() {} },
    createBasketballRig: () => ({ reset() {} }),
    ballAt: move => { draws.push(move); return { x: 160, y: 654 }; },
    jumpAt: () => ({ height: 0 }),
  });
  return { attempts, draws, bubble, until };
}

test("首次广告更早、成功后冷却减半，仍等普通动作结束，气泡持续四秒", () => {
  const pet = simulate();
  pet.until(7499);
  assert.equal(pet.attempts.length, 0);
  pet.until(7600);
  assert.deepEqual(pet.attempts, [7600]);
  assert.equal(pet.bubble.hidden, false);
  pet.until(11599);
  assert.equal(pet.bubble.hidden, false);
  pet.until(11600);
  assert.equal(pet.bubble.hidden, true);
  pet.until(30099);
  assert.equal(pet.attempts.length, 1);
  pet.until(36000);
  assert.equal(pet.attempts.length, 2);
  assert(pet.draws.includes("shoulder") && pet.draws.includes("shot"), "原来的普通动作仍正常");
});

test("没有素材时仍按原周期复查；弹窗和减少动态模式不展示广告", () => {
  const empty = simulate({ hasSponsor: false });
  empty.until(22599);
  assert.deepEqual(empty.attempts, [7600]);
  assert.equal(empty.bubble.hidden, true);
  empty.until(32000);
  assert(empty.attempts[1] >= 22600 && empty.attempts[1] < 32000);
  for (const blocked of [{ modal: true }, { reducedMotion: true }]) {
    const pet = simulate(blocked);
    pet.until(60000);
    assert.equal(pet.attempts.length, 0);
    assert.equal(pet.bubble.hidden, true);
  }
});
