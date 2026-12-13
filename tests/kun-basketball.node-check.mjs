import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ballAt, duration, jumpAt, shotDuration } from '../public/kun-basketball.mjs';

const moves = ['tempo', 'cross', 'behind', 'spin', 'shoulder', 'shot'];

test('篮球全程不穿地、不瞬移，结束时回到原来的持球位置', () => {
  for (const move of moves) {
    const length = move === 'shot' ? shotDuration : duration;
    let last = ballAt(move, 0);
    for (let ms = 1; ms <= length; ms++) {
      const ball = ballAt(move, ms);
      assert.ok(ball.y + 61 <= 820, move);
      assert.ok(Math.hypot(ball.x - last.x, ball.y - last.y) < 2, move);
      if (ball.front !== last.front) {
        assert.ok(ball.x < 110 || ball.x > 390, '球在身体外侧时才能切换前后层');
      }
      last = ball;
    }
    assert.deepEqual([last.x, last.y, Math.abs(last.angle % 360), last.front, last.squash], [160, 654, 0, false, 0]);
  }
});

test('体前和背后换手经过身体中心时，篮球的遮挡顺序应不同', () => {
  for (const [move, expected] of [['cross', [true, true]], ['behind', [false, true]]]) {
    const passes = [];
    let last = ballAt(move, 0);
    for (let ms = 16; ms <= duration; ms += 16) {
      const ball = ballAt(move, ms);
      if ((last.x < 252) !== (ball.x < 252)) passes.push(ball.front);
      last = ball;
    }
    assert.deepEqual(passes, expected);
  }
});

test('变速拍球有快慢变化，抛接球能升到眼睛上方且不遮住眼睛', () => {
  const contacts = [];
  let apex = Infinity;
  for (let ms = 0; ms <= duration; ms += 10) {
    if (ballAt('tempo', ms).y === 759) contacts.push(ms);
    const toss = ballAt('spin', ms);
    apex = Math.min(apex, toss.y);
    if (toss.y < 600) assert.ok(toss.x + 61 < 205);
  }
  const gaps = contacts.slice(1).map((ms, i) => ms - contacts[i]);
  assert.ok(contacts.length >= 4 && Math.max(...gaps) > Math.min(...gaps) * 1.5);
  assert.ok(apex < 475);
});

test('铁山靠反向蓄力后连续顶肩两次，篮球始终夹在身侧', () => {
  let drives = 0;
  let last = ballAt('shoulder', 0);
  for (let ms = 10; ms <= duration; ms += 10) {
    const ball = ballAt('shoulder', ms);
    assert.equal(ball.front, false);
    if (last.x < 198 && ball.x >= 198) drives++;
    last = ball;
  }
  assert.ok(ballAt('shoulder', 400).x < 145);
  assert.equal(drives, 2);
});

test('跳投先蹲后起，出手后球沿弧线穿过左右篮筐，落地有缓冲', () => {
  assert.ok(jumpAt(720).crouch > .9);
  assert.equal(jumpAt(720).height, 0);
  assert.ok(jumpAt(1000).height > 80);
  assert.equal(jumpAt(1480).height, 0);
  assert.ok(jumpAt(1480).crouch > 0);
  assert.equal(jumpAt(shotDuration).crouch, 0);
  for (const side of [-1, 1]) {
    const ball = ms => ballAt('shot', ms, side);
    assert.ok(ball(1320).y < ball(1000).y - 150);
    assert.ok(ball(1600).y < 440 && ball(1680).y > 440);
    assert.equal(ball(1640).x, side === 1 ? 556 : -52);
    assert.equal(ball(1640).y, 440);
    for (let ms = 1; ms <= shotDuration; ms++) {
      const { x, y } = ball(ms);
      assert.ok(Math.hypot(x - ball(ms - 1).x, y - ball(ms - 1).y) < 2);
    }
  }
});
