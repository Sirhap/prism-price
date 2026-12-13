// 以原画的坐标为准，脚底在 y=820，球的半径为 59，外描边约 2。
const FLOOR = 759;
export const duration = 2400;
const start = [0, 160, 654];
const release = [240, 97, FLOOR];
const catchBall = [2160, 97, FLOOR];
const end = [duration, 160, 654];

// [毫秒, 球心 x, 球心 y]。落地点两侧分别计算加速度，换手时水平速度连续。
const tracks = {
  tempo: [
    start, release, [520, 108, 656], [800, 102, FLOOR], [960, 124, 706],
    [1120, 115, FLOOR], [1280, 98, 701], [1440, 110, FLOOR], [1600, 122, 704],
    [1760, 106, FLOOR], [1960, 100, 661], catchBall, end,
  ],
  cross: [
    start, release, [480, 104, 667], [800, 252, FLOOR], [1120, 400, 660],
    [1320, 412, FLOOR], [1520, 395, 689], [1720, 250, FLOOR],
    [1920, 105, 673], catchBall, end,
  ],
  behind: [
    start, release, [440, 111, 686], [640, 101, FLOOR], [840, 105, 660],
    [1080, 249, FLOOR], [1320, 393, 670], [1520, 404, FLOOR],
    [1680, 398, 675], [1840, 252, FLOOR], [2000, 110, 687], catchBall, end,
  ],
  spin: [
    start, release, [560, 115, 601], [720, 110, 578], [1040, 93, 441],
    [1360, 105, 599], [1480, 110, 613], [1680, 110, 584],
    [1920, 110, 600], catchBall, end,
  ],
};
const clamp = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => clamp(v) ** 2 * (3 - 2 * clamp(v));
const mix = (a, b, t) => a + (b - a) * t;

export const shotDuration = 3200;

// 出手与进筐之间走一条连续抛物线。接回球后与原先运球共用收势。
const shot = [
  start, release, [480, 252, 672], [720, 273, 709], [1000, 370, 493],
  [1640, 556, 440], [1880, 564, FLOOR], [2160, 399, 667], [2440, 252, FLOOR],
  [2680, 105, 671], [2960, 97, FLOOR], [shotDuration, 160, 654],
];

function pulse(time, from, peak, to) {
  return ease((time - from) / (peak - from)) * ease((to - time) / (to - peak));
}

/** 铁山靠的两次重拍间隔不同。先反向蓄力，抬肩后快速回弹。 */
function shoulderAt(time) {
  const wind = pulse(time, 0, 400, 600) + pulse(time, 840, 1240, 1440);
  const drive = pulse(time, 400, 600, 1020) + pulse(time, 1240, 1440, 1900);
  const recoil = pulse(time, 600, 780, 1160) + pulse(time, 1440, 1660, 2240);
  const turn = drive - .65 * wind - .32 * recoil;
  const impact = pulse(time, 520, 600, 800) + pulse(time, 1360, 1440, 1640);
  return {
    drive, turn, impact, dx: 42 * turn, dy: 24 * wind - 9 * drive + 14 * recoil,
    tilt: 17 * turn - 11 * drive + 8 * recoil, roll: -17 * turn,
    bounce: 37 * recoil + 9 * wind,
  };
}

/** 起跳前下蹲，腾空时重心匀加速下落，着地后由膝盖缓冲。 */
export function jumpAt(time) {
  const phase = clamp((time - 800) / 560);
  const height = 4 * 102 * phase * (1 - phase);
  const crouch = pulse(time, 440, 720, 800) + .8 * pulse(time, 1360, 1480, 1800);
  const lift = ease((time - 720) / 280) * ease((1650 - time) / 420);
  return { height, crouch, lift };
}

/** 根据绝对时间取样，低帧率时不会累积位移或漏掉换手。 */
export function ballAt(move, time, direction = 1) {
  const isShot = move === "shot";
  const length = isShot ? shotDuration : duration;
  time = Math.max(0, Math.min(length, time));
  if (move === "shoulder") {
    const { dx, dy, turn } = shoulderAt(time);
    return { x: 160 + dx, y: 654 + dy + 20 * turn, angle: -38 * turn, front: false, squash: 0 };
  }
  const track = isShot ? shot : tracks[move];
  const i = Math.max(1, track.findIndex(([ms]) => time <= ms));
  const [t0, x0, y0] = track[i - 1];
  const [t1, x1, y1] = track[i];
  const phase = (time - t0) / (t1 - t0);
  let fall = ease(phase);
  if (y1 === FLOOR) fall = phase ** 2;
  if (y0 === FLOOR) fall = 1 - (1 - phase) ** 2;
  const toss = move === "spin";
  if (toss && t1 === 1040) fall = 1 - (1 - phase) ** 2;
  if (toss && t0 === 1040) fall = phase ** 2;
  const flying = isShot && t0 === 1000;
  if (flying) fall = phase;
  // 入网时仍带着下落速度，穿过篮网后继续加速。
  if (isShot && t0 === 1640) fall = phase * (.72 + .28 * phase);
  const horizontal = flying || Math.abs(x1 - x0) > 100 ? phase : ease(phase);
  const center = mix(x0, x1, horizontal);
  const x = isShot && time >= 480 && time <= 2440 ? 252 + direction * (center - 252) : center;
  const y = mix(y0, y1, fall) - (flying ? 4 * 168 * phase * (1 - phase) : 0);
  const front = time >= 240 && time < length - 240 &&
    !(move === "behind" && time >= 640 && time < 1520);
  // 球触地的短暂压缩以底部为锚，接回时让球缝回到原朝向。
  const squash = .09 * ease((y - FLOOR + 22) / 22);
  const angle = isShot ? -direction * 1080 * ease((time - 800) / 1800) : toss ? 1440 * ease((time - 300) / 1850)
    : 720 * time / duration + (x - 160) * .72;
  return { x, y, front, squash, angle };
}

/** 绑定原图各层，按经过时间绘制动作。direction 为 -1 时只改变投篮方向，保留原画朝向。 */
export function createBasketballRig(pet) {
  const part = (name) => pet.querySelector(".kun-" + name);
  const body = part("body");
  const head = part("head");
  const baby = part("baby");
  const shirt = part("shirt");
  const pants = part("pants");
  const ball = part("ball");
  const spin = part("spin");
  const shade = part("ball-shadow");
  const wings = part("arms").querySelectorAll("path");
  const gaze = part("gaze");
  const pupils = part("pupils");
  const transform = (node, value) => node.setAttribute("transform", value);

  const shoes = part("shoes");
  const shadow = part("shadow");
  const hoop = part("hoop");
  const rim = part("rim");
  const net = part("net");
  const accent = part("accent");

  // 篮板和篮圈前缘各占一层，让篮球从中间穿过。
  function drawHoop(time, direction) {
    const appear = ease((time - 100) / 300) * ease((2220 - time) / 320);
    const swish = pulse(time, 1640, 1750, 1940);
    const position = `translate(${252 + direction * 304} 440) scale(${direction} 1)`;
    for (const layer of [hoop, rim]) {
      transform(layer, position);
      layer.setAttribute("opacity", appear);
    }
    transform(net, `scale(1 ${1 + .48 * swish})`);
  }

  function reset() {
    pet.removeAttribute("data-hoops");
    for (const layer of [head, baby, pupils, shadow, shoes]) layer.removeAttribute("transform");
    gaze.setAttribute("visibility", "hidden");
  }

  function draw(move, time, direction = 1) {
    const isShot = move === "shot";
    const length = isShot ? shotDuration : duration;
    if (time <= 0 || time >= length) return reset();
    if (pet.dataset.hoops !== move) pet.dataset.hoops = move;
    const { x, y, front, squash, angle } = ballAt(move, time, direction);
    const weight = ease(time / 240) * ease((length - time) / 240);
    const ahead = ballAt(move, time + 88, direction);
    const previous = ballAt(move, time - 75, direction);
    const dip = clamp((y - 642) / 117);
    const lift = clamp((610 - y) / 160);
    const shoulder = move === "shoulder" ? shoulderAt(time) : null;
    const jump = isShot ? jumpAt(time) : null;
    // 屈膝吸收球反弹的突变，肩膀先向接球侧移动，头顶小鸡稍后跟上。
    const lean = ((ahead.x + x) / 2 - 250) / 150 * weight;
    const bend = clamp(((ahead.y + 2 * y + previous.y) / 4 - 630) / 102);
    const flight = jump?.height ?? 0;
    const knees = jump ? jump.crouch : shoulder ? shoulder.dy / 24 : bend;
    const dx = shoulder?.dx ?? (jump ? 13 * direction * jump.lift : lean * 22);
    const dy = shoulder?.dy ?? (jump ? 31 * knees : weight * (3 + 26 * bend - 10 * lift));
    const tilt = shoulder?.tilt ?? (jump ? -direction * (jump.lift * 7 - knees * 5) : lean * (3 + 5 * bend));
    const roll = shoulder?.roll ?? tilt * .4;
    const bounce = shoulder?.bounce ?? (jump ? 20 * pulse(time, 1220, 1470, 1740) : weight * (8 * dip + 18 * lift));

    const waist = 727 + dy;
    const seam = 76 * Math.sin(roll * Math.PI / 180);
    const hip = dx - 38 * Math.sin(roll * Math.PI / 180);
    pants.setAttribute("d", `M${179 + hip} ${waist - 22 - seam} Q${175 + dx - 10 * knees} 765 196 790
      L244 793 L${252 + dx * .26} ${765 + dy * .38} l13 -1 L270 793 L314 792
      Q${334 + dx + 10 * knees} 757 ${330 + hip} ${waist - 23 + seam}Z`);
    transform(pants, `translate(0 ${-flight})`);
    transform(shoes, `translate(0 ${-flight})`);
    transform(shadow, `translate(255 815) scale(${1 - flight / 320} ${1 - flight / 210}) translate(-255 -815)`);
    transform(shirt, `translate(${dx} ${dy - flight}) rotate(${roll} 254 675)`);
    transform(head, `translate(${dx + tilt * .7} ${dy - flight}) rotate(${tilt} 252 639)`);
    transform(baby, `translate(0 ${-bounce}) rotate(${-tilt * .75} 245 425)`);
    gaze.setAttribute("visibility", "visible");
    const lookX = shoulder ? 15 * shoulder.turn : Math.max(-14, Math.min(15, (x - 269) * .09));
    const lookY = shoulder ? -5 * shoulder.drive : Math.min(14, (y + flight - 530) * .08);
    transform(pupils, `translate(${mix(16, lookX, weight)} ${mix(-4, lookY, weight)})`);

    if (isShot) drawHoop(time, direction);
    if (shoulder) {
      accent.setAttribute("opacity", shoulder.impact);
      transform(accent, `translate(${389 + 26 * shoulder.drive} 651) scale(${.5 + .5 * shoulder.impact})`);
    }
    const next = front ? rim : pants;
    if (ball.nextElementSibling !== next) body.insertBefore(ball, next);
    transform(ball, `translate(${x} ${y + squash * 59}) scale(${1 + squash} ${1 - squash})`);
    transform(spin, `rotate(${angle})`);
    transform(shade, `translate(${x} 816) scale(${.46 + dip * .55} 1)`);
    shade.setAttribute("opacity", weight * (.05 + dip * .22));

    for (const [index, side] of [-1, 1].entries()) {
      const shoulderX = 254 + side * 83 + dx;
      const shoulderY = 680 + dy - flight + side * roll * 1.45;
      const distance = side * (x - 252);
      const reach = weight * ease((distance - 30) / 100) * (1 - ease((distance - 155) / 56));
      const balance = weight * (1 - reach);
      const toss = move === "spin";
      const palm = toss ? Math.min(732, Math.max(578, y) + 70)
        : Math.min(677, y - 68 + (previous.y - y) * .15);
      const grip = toss ? 5 : 25 * ease((distance - 82) / 55);
      let handX = mix(shoulderX + side * (6 + balance * 35), x - side * grip, reach);
      let handY = mix(shoulderY + 37 - balance * 18, palm, reach);
      let elbow = side * (9 - reach * (toss ? 6 : 43));
      if (shoulder) {
        // 顶肩侧屈肘横收，另一侧护球。
        const tuck = side > 0 ? shoulder.drive : Math.max(0, -shoulder.turn);
        handX = shoulderX + side * (6 - 98 * tuck);
        handY = shoulderY + 37 + 10 * tuck;
        elbow = side * (9 + 86 * tuck);
      } else if (jump) {
        // 扶球手先松开，投篮手在离手后压腕，两臂都不追着飞离的球伸长。
        const guide = side !== direction;
        const hold = ease((time - 240) / 240) * ease((1750 - time) / 400);
        const follow = guide ? ease((time - 780) / 165) : ease((time - 980) / 120);
        const wrist = ease((time - 1090) / 320);
        const releaseX = shoulderX + direction * (guide ? 19 - 38 * wrist : 52);
        const releaseY = shoulderY - (guide ? 45 - 68 * wrist : 114 - 40 * wrist);
        const gripX = x + side * (guide ? 58 : 53 - 52 * jump.lift);
        handX = mix(handX, mix(gripX, releaseX, follow), hold);
        handY = mix(handY, mix(y + (guide ? 18 : 43 + 22 * jump.lift), releaseY, follow), hold);
        elbow = mix(elbow, side * (23 + follow * 12), hold);
      }
      wings[index].setAttribute("d", `M${shoulderX} ${shoulderY}
        Q${(shoulderX + handX) / 2 + elbow} ${(shoulderY + handY) / 2 + 12} ${handX} ${handY}`);
    }
  }
  return { draw, reset };
}
