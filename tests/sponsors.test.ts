/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from 'cloudflare:test';
import { beforeAll, expect, it } from 'vitest';
import { handleSponsorPublic, sponsorExpiry } from '../src/routes/sponsors';
import { isSponsorPreview } from '../src/routes/sponsorImagePreview';

const origin = 'http://localhost';
const admin = '/api/control/sponsors';
// 这两个生命周期场景串行执行数十次真实 Worker + D1 请求，不用体感运行时间代替业务断言。
const sponsorLifecycleTimeout = 15_000;
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHkcAAAAASUVORK5CYII=';
let cookie: string;

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const token = 's'.repeat(43);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  await env.DB.prepare('INSERT INTO admin_sessions(token_hash,expires_at) VALUES (?,?)')
    .bind(btoa(String.fromCharCode(...new Uint8Array(hash))), Date.now() + 300_000).run();
  cookie = 'admin_session=' + token;
});

function post(path: string, data: unknown, session = '', source = origin) {
  const upload = data instanceof FormData;
  return SELF.fetch(origin + path, {
    method: 'POST', headers: { ...(!upload && { 'Content-Type': 'application/json' }), origin: source, cookie: session },
    body: upload ? data : JSON.stringify(data),
  });
}

const pngBytes = () => Uint8Array.from(atob(image), char => char.charCodeAt(0));
function publish(code: string, title: string, bytes = pngBytes(), placementType?: string, linkUrl?: string) {
  const form = new FormData();
  form.set('code', code);
  form.set('title', title);
  form.set('image', new File([bytes], 'banner.png', { type: 'image/png' }));
  if (placementType) form.set('placementType', placementType);
  if (linkUrl !== undefined) form.set('linkUrl', linkUrl);
  return post('/api/sponsors/redeem', form);
}

async function list(status = 'all') {
  const response = await SELF.fetch(origin + admin + '?status=' + status, { headers: { cookie } });
  expect(response.status).toBe(200);
  return (await response.json<{ codes: Array<{ id: string; codeHint: string; status: string; expiresAt: number | null;
    reviewedAt: number | null; placement: string; linkUrl: string | null; hasImage: boolean }> }>()).codes;
}

async function approveCode(code: string) {
  const record = (await list('pending')).find(item => item.codeHint === code.slice(-8));
  expect(record).toBeDefined();
  const response = await post(admin, { action: 'approve', id: record!.id }, cookie);
  expect(response.status).toBe(200);
  return record!;
}

it('顶部轮播只收标题和链接：无需图片、传图被忽略，历史图片不再提供', async () => {
  const generated = await post(admin, { action: 'create', quantity: 2, duration: 1, unit: 'days', placement: 'choose' }, cookie);
  const { codes } = await generated.json<{ codes: string[] }>();
  const erase = async () => {
    for (const code of codes) {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
      const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
      await env.DB.prepare('DELETE FROM sponsor_ads WHERE code_hash = ?').bind(hex).run();
    }
  };
  try {
    const submitWithoutImage = (code: string, placementType: string) => {
      const form = new FormData();
      form.set('code', code);
      form.set('title', '文字推广');
      form.set('placementType', placementType);
      return post('/api/sponsors/redeem', form);
    };
    expect((await submitWithoutImage(codes[0], 'fixed')).status).toBe(400);
    const result = await submitWithoutImage(codes[0], 'carousel');
    expect(result.status).toBe(201);
    expect(await result.json()).toMatchObject({ placement: 'carousel', status: 'pending' });
    const record = await approveCode(codes[0]);
    expect((await SELF.fetch(origin + '/api/sponsors/image/' + record.id)).status).toBe(404);

    // 轮播投稿即使附带图片也不保存、不对外提供。
    expect((await publish(codes[1], '带图轮播', pngBytes(), 'carousel')).status).toBe(201);
    const withImage = await approveCode(codes[1]);
    const imageColumns = () => env.DB.prepare('SELECT image_type, image_key, image FROM sponsor_ads WHERE id = ?')
      .bind(withImage.id).first<{ image_type: string | null; image_key: string | null; image: ArrayBuffer | null }>();
    const active = async () => (await list('active')).find(item => item.id === withImage.id)!;
    expect(await imageColumns()).toEqual({ image_type: null, image_key: null, image: null });
    expect((await active()).hasImage).toBeFalsy();
    expect((await SELF.fetch(origin + '/api/sponsors/image/' + withImage.id)).status).toBe(404);
    expect((await SELF.fetch(origin + admin + '/image/' + withImage.id, { headers: { cookie } })).status).toBe(404);

    // 历史数据里残留的轮播图片不再提供，管理员编辑后一并清除。
    await env.DB.batch([
      env.DB.prepare('UPDATE sponsor_ads SET image_type = ?, image_key = ?, image = ? WHERE id = ?')
        .bind('image/png', crypto.randomUUID(), pngBytes().buffer, withImage.id),
      env.DB.prepare('INSERT INTO sponsor_image_parts(sponsor_id, part, content) VALUES (?, 0, ?)').bind(withImage.id, pngBytes().buffer),
    ]);
    expect((await active()).hasImage).toBeFalsy();
    expect((await SELF.fetch(origin + '/api/sponsors/image/' + withImage.id)).status).toBe(404);
    expect((await SELF.fetch(origin + admin + '/image/' + withImage.id, { headers: { cookie } })).status).toBe(404);
    const edit = new FormData();
    edit.set('title', '轮播新标题');
    edit.set('linkUrl', '');
    edit.set('image', new File([pngBytes()], 'legacy.png', { type: 'image/png' }));
    expect((await post(admin + '/content/' + withImage.id, edit, cookie)).status).toBe(200);
    expect(await imageColumns()).toEqual({ image_type: null, image_key: null, image: null });
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM sponsor_image_parts WHERE sponsor_id = ?').bind(withImage.id).first('count')).toBe(0);
    expect(await active()).toMatchObject({ title: '轮播新标题' });
    expect((await active()).hasImage).toBeFalsy();
  } finally {
    await erase();
  }
});

it('生成与管理仅限已登录管理员，拒绝越界数量及跨站提交', async () => {
  const batch = { action: 'create', quantity: 2, duration: 1, unit: 'months' };
  expect((await post(admin, batch)).status).toBe(401);
  expect((await post(admin, batch, cookie, 'https://elsewhere.test')).status).toBe(403);
  expect((await post(admin, { ...batch, quantity: 51 }, cookie)).status).toBe(400);
  expect((await post(admin, { ...batch, duration: 13 }, cookie)).status).toBe(400);
  expect((await post('/api/sponsors/check', {}, '', 'https://elsewhere.test')).status).toBe(403);
});

it('授权码仅可投稿一次，审批前不公开，审批通过后才开始有效期', async () => {
  const generated = await post(admin, { action: 'create', quantity: 4, duration: 2, unit: 'days', placement: 'fixed-1' }, cookie);
  expect(generated.status).toBe(201);
  const { codes } = await generated.json<{ codes: string[] }>();
  expect(new Set(codes).size).toBe(4);
  expect(codes.every(code => /^PRISM-[0-9A-F]{32}$/.test(code))).toBe(true);
  expect(await list('unused')).toHaveLength(4);
  expect(JSON.stringify(await list())).not.toContain(codes[0]);

  const check = async (code: string) => (await post('/api/sponsors/check', { code })).json();
  expect(await check(codes[0])).toMatchObject({ status: 'unused', expiresAt: null, duration: 2 });
  expect((await publish(codes[0], 'Bad', Uint8Array.from(new TextEncoder().encode('<svg>invalid raster image</svg>')))).status).toBe(400);
  for (const invalid of ['javascript:alert(1)', 'data:text/html,bad', '//example.test', 'https://[', 'https://user:pass@example.test',
    'https://example.test/' + 'a'.repeat(2048)]) {
    expect((await publish(codes[0], '链接无效', pngBytes(), undefined, invalid)).status).toBe(400);
  }
  expect(await check(codes[0])).toMatchObject({ status: 'unused' });

  const title = '赞助样例';
  const linkUrl = 'https://example.test/promo?source=prism&campaign=featured#details';
  const attempts = await Promise.all([codes[0].toLowerCase(), codes[0]]
    .map(code => publish(code, title, pngBytes(), undefined, ' ' + linkUrl + ' ')));
  expect(attempts.map(response => response.status).sort()).toEqual([201, 409]);
  expect(await attempts.find(response => response.status === 201)!.json()).toMatchObject({ status: 'pending', expiresAt: null });
  expect(await check(codes[0])).toMatchObject({ status: 'pending', expiresAt: null });
  const publicList = async () => {
    const response = await SELF.fetch(origin + '/api/sponsors');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    return response.json<{ ads: Array<{ id: string; title: string; linkUrl: string | null }> }>();
  };
  expect(await publicList()).toEqual({ enabled: true, ads: [] });
  const [first] = await list('pending');
  expect(first).toMatchObject({ linkUrl, reviewedAt: null, expiresAt: null });
  const getImage = (id: string) => SELF.fetch(origin + '/api/sponsors/image/' + id);
  expect((await getImage(first.id)).status).toBe(404);
  expect((await SELF.fetch(origin + '/api/sponsors/image/' + first.id, { method: 'HEAD' })).status).toBe(404);
  const preview = origin + admin + '/image/' + first.id;
  expect((await SELF.fetch(preview)).status).toBe(401);
  const previewResponse = await SELF.fetch(preview, { headers: { cookie } });
  expect(previewResponse.headers.get('Content-Type')).toBe('image/png');
  expect(new Uint8Array(await previewResponse.arrayBuffer())).toEqual(pngBytes());
  const approve = { action: 'approve', id: first.id };
  expect((await post(admin, approve)).status).toBe(401);
  expect((await post(admin, approve, cookie, 'https://elsewhere.test')).status).toBe(403);
  await env.DB.prepare('UPDATE sponsor_ads SET redeemed_at = ? WHERE id = ?').bind(Date.now() - 86400_000, first.id).run();
  const decisions = await Promise.all([post(admin, approve, cookie), post(admin, approve, cookie)]);
  expect(decisions.map(response => response.status).sort()).toEqual([200, 409]);
  const [{ expiresAt, reviewedAt }] = await list('active');
  expect(reviewedAt).not.toBeNull();
  expect(expiresAt).toBe(reviewedAt! + 2 * 86_400_000);
  expect(await check(codes[0])).toMatchObject({ status: 'active', expiresAt });
  expect(await publicList()).toMatchObject({ enabled: true, ads: [{
    id: first.id, title, expiresAt, placement: 'fixed-1', linkUrl, imageVersion: expect.any(String), hasPreview: false,
  }] });
  const publicImage = await getImage(first.id);
  expect(publicImage.headers.get('Content-Type')).toBe('image/png');
  expect(new Uint8Array(await publicImage.arrayBuffer())).toEqual(Uint8Array.from(atob(image), char => char.charCodeAt(0)));
  await env.DB.prepare('UPDATE sponsor_ads SET expires_at = ? WHERE id = ?').bind(Date.now() - 1, first.id).run();
  expect(await check(codes[0])).toMatchObject({ status: 'expired' });
  expect((await getImage(first.id)).status).toBe(404);
  expect(await list('expired')).toHaveLength(1);

  expect((await publish(codes[1], title)).status).toBe(201);
  const second = await approveCode(codes[1]);
  expect((await publicList()).ads).toMatchObject([{ id: second.id, linkUrl: null }]);
  expect((await post(admin, { action: 'revoke', id: second.id }, cookie)).status).toBe(200);
  expect((await getImage(second.id)).status).toBe(404);
  expect(await check(codes[1])).toMatchObject({ status: 'revoked' });
  expect((await publish(codes[2], title, pngBytes(), 'fixed')).status).toBe(201);
  const third = await approveCode(codes[2]);
  expect((await post(admin, { action: 'delete', id: third.id }, cookie)).status).toBe(200);
  expect((await post('/api/sponsors/check', { code: codes[2] })).status).toBe(404);
  expect((await getImage(third.id)).status).toBe(404);
  expect((await publish(codes[3], title, pngBytes(), 'fixed')).status).toBe(201);
  const [rejected] = await list('pending');
  expect(await (await post(admin, { action: 'reject', id: rejected.id }, cookie)).json()).toEqual({ status: 'rejected', expiresAt: null });
  expect(await check(codes[3])).toMatchObject({ status: 'rejected', expiresAt: null });
  expect((await publish(codes[3], title)).status).toBe(409);
  expect((await post(admin, { action: 'approve', id: rejected.id }, cookie)).status).toBe(409);
  expect((await getImage(rejected.id)).status).toBe(404);
  expect(await publicList()).toEqual({ enabled: true, ads: [] });
}, sponsorLifecycleTimeout);

it('自然月按北京时间月末截断，天数按完整 24 小时计', () => {
  const start = Date.parse('2027-01-31T01:25:00+08:00');
  expect(sponsorExpiry(start, 1, 'months')).toBe(Date.parse('2027-02-28T01:25:00+08:00'));
  expect(sponsorExpiry(start, 2, 'days')).toBe(Date.parse('2027-02-02T01:25:00+08:00'));
});

it('轮播满位时可投稿，审批最多通过四张，固定位可同时接受多条投放', async () => {
  async function generate(placement: string, quantity: number) {
    const response = await post(admin, { action: 'create', placement, quantity, duration: 1, unit: 'days' }, cookie);
    expect(response.status).toBe(201);
    return (await response.json<{ codes: string[] }>()).codes;
  }
  const slides = await generate('carousel', 5);
  for (const code of slides.slice(0, 3)) {
    expect((await publish(code, '轮播推广')).status).toBe(201);
    await approveCode(code);
  }
  const finalists = await Promise.all(slides.slice(3).map(code => publish(code, '轮播推广')));
  expect(finalists.map(response => response.status)).toEqual([201, 201]);
  const pending = await list('pending');
  const decisions = await Promise.all(pending.map(item => post(admin, { action: 'approve', id: item.id }, cookie)));
  expect(decisions.map(response => response.status).sort()).toEqual([200, 409]);
  const [blocked] = await list('pending');
  expect(blocked).toMatchObject({ status: 'pending', expiresAt: null, placement: 'carousel' });
  const redeem = async (code: string) => {
    expect((await publish(code, '位置验证')).status).toBe(201);
    await approveCode(code);
  };
  const [first, extra] = await generate('fixed-1', 2);
  await Promise.all([first, extra].map(redeem));
  for (const slot of ['fixed-2', 'fixed-3']) {
    const [code] = await generate(slot, 1);
    await redeem(code);
  }
  const [fourth, fourthExtra] = await generate('fixed-4', 2);
  await redeem(fourth);
  await redeem(fourthExtra);
  expect(await (await post('/api/sponsors/check', { code: fourthExtra })).json()).toMatchObject({ status: 'active', placement: 'fixed-4' });
  const { ads } = await (await SELF.fetch(origin + '/api/sponsors')).json<{ ads: Array<{ id: string; placement: string }> }>();
  expect(ads.map(ad => ad.placement)).toEqual([
    'carousel', 'carousel', 'carousel', 'carousel', 'fixed-1', 'fixed-2', 'fixed-3', 'fixed-4', 'fixed-1', 'fixed-4',
  ]);
  const removed = ads.at(-1)!;
  await env.DB.prepare('UPDATE sponsor_ads SET expires_at = ? WHERE id = ?').bind(Date.now() - 1, removed.id).run();
  const remaining = await (await SELF.fetch(origin + '/api/sponsors')).json<{ ads: Array<{ id: string }> }>();
  expect(remaining.ads.some(ad => ad.id === removed.id)).toBe(false);
  expect((await post(admin, { action: 'revoke', id: ads[0].id }, cookie)).status).toBe(200);
  expect((await post(admin, { action: 'approve', id: blocked.id }, cookie)).status).toBe(200);
  const dashboard = await (await SELF.fetch(origin + admin, { headers: { cookie } })).json();
  expect(dashboard).toMatchObject({ placements: [
    { placement: 'carousel', occupied: 4, capacity: 4 }, { placement: 'fixed-1', occupied: 2, capacity: null },
    { placement: 'fixed-2', occupied: 1, capacity: null }, { placement: 'fixed-3', occupied: 1, capacity: null },
    { placement: 'fixed-4', occupied: 1, capacity: null },
  ] });
}, sponsorLifecycleTimeout);

it('可原样上传及读取 5 MB 图片，超限不消耗授权码，删除会级联移除分片', async () => {
  for (const entry of (await list('active')).filter(record => record.placement === 'fixed-4')) {
    expect((await post(admin, { action: 'revoke', id: entry.id }, cookie)).status).toBe(200);
  }
  const response = await post(admin, { action: 'create', placement: 'fixed-4', quantity: 1, duration: 1, unit: 'days' }, cookie);
  const { codes: [code] } = await response.json<{ codes: string[] }>();
  const limit = 5 * 1024 * 1024;
  const tooLarge = new Uint8Array(limit + 1);
  tooLarge.set(pngBytes());
  expect((await publish(code, '超限', tooLarge)).status).toBe(400);
  const allowed = tooLarge.subarray(0, limit);
  for (let offset = 1024 * 1024 - 1; offset < limit; offset += 1024 * 1024) allowed[offset] = 207;
  expect((await publish(code, '上限', allowed)).status).toBe(201);
  const entry = await approveCode(code);
  const imageResponse = await SELF.fetch(origin + '/api/sponsors/image/' + entry.id);
  expect(imageResponse.status).toBe(200);
  const reconstructed = await imageResponse.arrayBuffer();
  const fingerprint = async (data: ArrayBuffer | Uint8Array<ArrayBuffer>) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
  expect(await fingerprint(reconstructed)).toEqual(await fingerprint(allowed));
  expect((await post(admin, { action: 'delete', id: entry.id }, cookie)).status).toBe(200);
  expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM sponsor_image_parts WHERE sponsor_id = ?').bind(entry.id).first('count')).toBe(0);
}, 60_000);

it('管理员可编辑已投稿内容，替换图片分片并保留原审批和投放期限', async () => {
  const generated = await post(admin, { action: 'create', placement: 'fixed-4', quantity: 2, duration: 7, unit: 'days' }, cookie);
  const { codes: [code, unusedCode] } = await generated.json<{ codes: string[] }>();
  const unused = (await list('unused')).find(item => item.codeHint === unusedCode.slice(-8))!;
  const content = (title: string, linkUrl: string, bytes?: Uint8Array<ArrayBuffer>) => {
    const form = new FormData();
    form.set('title', title);
    form.set('linkUrl', linkUrl);
    if (bytes) form.set('image', new File([bytes], 'replacement.png', { type: 'image/png' }));
    return form;
  };
  const path = (id: string) => admin + '/content/' + id;
  const original = new Uint8Array(1024 * 1024 + 1);
  original.set(pngBytes());
  expect((await publish(code, '原始标题', original, undefined, 'https://example.test/original')).status).toBe(201);
  const { id } = (await list('pending')).find(item => item.codeHint === code.slice(-8))!;
  const imagePath = '/api/sponsors/image/' + id;
  const readImage = async (url = imagePath) => {
    const response = await SELF.fetch(origin + url, { headers: { cookie } });
    expect(response.status).toBe(200);
    return new Uint8Array(await response.arrayBuffer());
  };
  const edit = (form: FormData) => post(path(id), form, cookie);
  const small = pngBytes();
  expect((await post(path(id), content('无权限', ''))).status).toBe(401);
  expect((await post(path(id), content('跨站请求', ''), cookie, 'https://elsewhere.test')).status).toBe(403);
  expect((await post(path(unused.id), content('未投稿', '', small), cookie)).status).toBe(409);
  expect((await edit(content('修改标题', 'javascript:alert(1)', small))).status).toBe(400);
  expect((await edit(content('修改标题', '', new Uint8Array(24)))).status).toBe(400);
  expect((await list('pending')).find(item => item.id === id))
    .toMatchObject({ title: '原始标题', linkUrl: 'https://example.test/original' });
  expect((await edit(content('新标题', ''))).status).toBe(200);
  expect(await readImage(admin + '/image/' + id)).toEqual(original);
  expect((await SELF.fetch(origin + imagePath)).status).toBe(404);
  await approveCode(code);
  const approval = (await list('active')).find(item => item.id === id)!;

  const linkUrl = 'https://example.test/updated';
  expect((await edit(content('新图片', linkUrl, small))).status).toBe(200);
  expect(await readImage()).toEqual(small);
  expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM sponsor_image_parts WHERE sponsor_id = ?').bind(id).first('count')).toBe(1);
  expect((await list('active')).find(item => item.id === id))
    .toMatchObject({ ...approval, title: '新图片', linkUrl });
  const listing = await (await SELF.fetch(origin + '/api/sponsors')).json<{ ads: Array<{ id: string }> }>();
  expect(listing.ads.find(ad => ad.id === id)).toMatchObject({ title: '新图片', linkUrl, expiresAt: approval.expiresAt });

  await env.DB.batch([
    env.DB.prepare('UPDATE sponsor_ads SET image = ?, image_key = NULL WHERE id = ?').bind(small.buffer, id),
    env.DB.prepare('DELETE FROM sponsor_image_parts WHERE sponsor_id = ?').bind(id),
  ]);
  expect(await readImage()).toEqual(small);
  expect((await edit(content('替换旧版图片', linkUrl, small))).status).toBe(200);
  expect(await env.DB.prepare('SELECT image FROM sponsor_ads WHERE id = ?').bind(id).first('image')).toBeNull();
  expect(await readImage()).toEqual(small);
  expect((await post(admin, { action: 'delete', id }, cookie)).status).toBe(200);
  expect((await edit(content('记录已删除', ''))).status).toBe(404);
  expect((await post(admin, { action: 'delete', id: unused.id }, cookie)).status).toBe(200);
}, 60_000);

it('通用码可选择轮播或固定，固定并发投稿均衡分配，旧码不能改投', async () => {
  for (const entry of await list('active')) await post(admin, { action: 'revoke', id: entry.id }, cookie);
  const generate = async (placement: string, quantity: number) => {
    const response = await post(admin, { action: 'create', placement, quantity, duration: 1, unit: 'days' }, cookie);
    expect(response.status).toBe(201);
    return (await response.json<{ codes: string[] }>()).codes;
  };
  const [carousel, first, ...otherFixed] = await generate('choose', 7);
  expect(await (await post('/api/sponsors/check', { code: first })).json())
    .toMatchObject({ placement: null, placementChoice: true });
  expect((await publish(first, '未选择')).status).toBe(400);
  const fixed = await Promise.all([first, ...otherFixed].map(code => publish(code, '固定赞助', pngBytes(), 'fixed')));
  expect(fixed.map(response => response.status)).toEqual([201, 201, 201, 201, 201, 201]);
  const placements = await Promise.all(fixed.map(async response => (await response.json<{ placement: string }>()).placement));
  expect(placements.sort()).toEqual(['fixed-1', 'fixed-1', 'fixed-2', 'fixed-2', 'fixed-3', 'fixed-4']);
  expect(await (await publish(carousel, '轮播赞助', pngBytes(), 'carousel')).json()).toMatchObject({ placement: 'carousel' });
  expect(await (await post('/api/sponsors/check', { code: carousel })).json()).toMatchObject({ placement: 'carousel', placementChoice: false });
  const [bound] = await generate('fixed-4', 1);
  expect((await publish(bound, '不匹配', pngBytes(), 'carousel')).status).toBe(409);
  expect(await (await publish(bound, '指定位置', pngBytes(), 'fixed')).json()).toMatchObject({ placement: 'fixed-4' });
});

it('总开关仅管理员可改，关闭时停止公开展示和核销，重新开启保留原到期时间', async () => {
  const toggle = (enabled: boolean, session = cookie) => post(admin, { action: 'set-enabled', enabled }, session);
  expect((await toggle(false, '')).status).toBe(401);
  expect((await post(admin, { action: 'set-enabled', enabled: 'false' }, cookie)).status).toBe(400);
  const generated = await post(admin, { action: 'create', placement: 'fixed-3', quantity: 2, duration: 2, unit: 'days' }, cookie);
  const { codes: [activeCode, unusedCode] } = await generated.json<{ codes: string[] }>();
  expect((await publish(activeCode, '开关验证')).status).toBe(201);
  await approveCode(activeCode);
  const active = (await list('active')).find(record => record.codeHint === activeCode.slice(-8))!;
  const imageUrl = origin + '/api/sponsors/image/' + active.id;
  expect((await SELF.fetch(imageUrl)).status).toBe(200);
  try {
    expect(await (await toggle(false)).json()).toEqual({ enabled: false });
    const disabled = await SELF.fetch(origin + '/api/sponsors');
    expect(disabled.headers.get('Cache-Control')).toBe('no-store');
    expect(await disabled.json()).toEqual({ enabled: false, ads: [] });
    expect((await SELF.fetch(imageUrl)).status).toBe(404);
    expect((await SELF.fetch(imageUrl, { method: 'HEAD' })).status).toBe(404);
    expect((await post('/api/sponsors/check', { code: unusedCode })).status).toBe(403);
    expect((await publish(unusedCode, '不应核销')).status).toBe(403);
    expect((await list('unused')).some(record => record.codeHint === unusedCode.slice(-8))).toBe(true);
    expect((await list('active')).find(record => record.id === active.id)?.expiresAt).toBe(active.expiresAt);
  } finally {
    expect((await toggle(true)).status).toBe(200);
  }
  expect((await SELF.fetch(imageUrl)).status).toBe(200);
  expect(await (await post('/api/sponsors/check', { code: activeCode })).json()).toMatchObject({ status: 'active', expiresAt: active.expiresAt });
});

it('曝光与点击按访客按天去重上报，管理员可看到单条与汇总统计', async () => {
  const generated = await post(admin, { action: 'create', placement: 'fixed-2', quantity: 1, duration: 1, unit: 'days' }, cookie);
  const { codes: [code] } = await generated.json<{ codes: string[] }>();
  expect((await publish(code, '统计验证')).status).toBe(201);
  const record = await approveCode(code);
  const beacon = (body: unknown, source = origin) => SELF.fetch(origin + '/api/sponsors/events', {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8', origin: source }, body: JSON.stringify(body),
  });
  const events = [{ id: record.id, kind: 'impression' }, { id: record.id, kind: 'click' }];
  expect((await beacon({ visitor: 'visitor-alpha', events })).status).toBe(204);
  expect((await beacon({ visitor: 'visitor-alpha', events })).status).toBe(204);
  expect((await beacon({ visitor: 'visitor-beta', events: [events[0]] })).status).toBe(204);
  expect((await beacon({ visitor: 'visitor-alpha', events }, 'https://elsewhere.test')).status).toBe(403);
  expect((await beacon({ visitor: 'visitor-alpha', events: [{ id: record.id, kind: 'other' }] })).status).toBe(400);
  expect((await beacon({ visitor: 'short', events })).status).toBe(400);
  const stats = (await (await SELF.fetch(origin + admin + '?status=active', { headers: { cookie } })).json<{
    codes: Array<{ id: string; impressions: number; clicks: number }>; stats: { impressions: number; clicks: number };
  }>());
  expect(stats.codes.find(item => item.id === record.id)).toMatchObject({ impressions: 2, clicks: 1 });
  expect(stats.stats.impressions).toBeGreaterThanOrEqual(2);
  expect(stats.stats.clicks).toBeGreaterThanOrEqual(1);
  expect((await post(admin, { action: 'delete', id: record.id }, cookie)).status).toBe(200);
  expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM sponsor_events WHERE sponsor_id = ?').bind(record.id).first('count')).toBe(0);
});

it('已提交赞助可凭授权码自助修改标题、链接与图片，且不能改投放位置', async () => {
  const generated = await post(admin, { action: 'create', placement: 'fixed-1', quantity: 1, duration: 2, unit: 'days' }, cookie);
  const { codes: [code] } = await generated.json<{ codes: string[] }>();
  expect((await publish(code, '原始标题', pngBytes(), undefined, 'https://example.test/a')).status).toBe(201);
  const record = await approveCode(code);
  const update = (title: string, linkUrl = '', bytes?: Uint8Array<ArrayBuffer>, source = origin) => {
    const form = new FormData();
    form.set('code', code);
    form.set('title', title);
    form.set('linkUrl', linkUrl);
    if (bytes) form.set('image', new File([bytes], 'edit.png', { type: 'image/png' }));
    return post('/api/sponsors/update', form, '', source);
  };
  const publicImage = async () =>
    new Uint8Array(await (await SELF.fetch(origin + '/api/sponsors/image/' + record.id)).arrayBuffer());

  expect((await update('跨站', '', undefined, 'https://elsewhere.test')).status).toBe(403);
  expect((await update('新标题', 'https://example.test/b')).status).toBe(200);
  expect(await (await post('/api/sponsors/check', { code })).json())
    .toMatchObject({ title: '新标题', linkUrl: 'https://example.test/b', placement: 'fixed-1' });
  expect(await publicImage()).toEqual(pngBytes());

  const replacement = new Uint8Array([...pngBytes(), 1]);
  expect((await update('换图标题', 'https://example.test/c', replacement)).status).toBe(200);
  expect(await publicImage()).toEqual(replacement);

  const [unusedCode] = (await (await post(admin, { action: 'create', placement: 'fixed-2', quantity: 1, duration: 1, unit: 'days' }, cookie))
    .json<{ codes: string[] }>()).codes;
  const unused = new FormData();
  unused.set('code', unusedCode);
  unused.set('title', '未提交');
  expect((await post('/api/sponsors/update', unused)).status).toBe(409);
  expect((await post(admin, { action: 'revoke', id: record.id }, cookie)).status).toBe(200);
  expect((await update('已作废')).status).toBe(409);
  expect((await post(admin, { action: 'delete', id: record.id }, cookie)).status).toBe(200);
});

it('自动审批默认关闭，可独立启用，轮播满位时并发投稿不会超限', async () => {
  const toggle = (autoApprove: unknown, session = cookie) => post(admin, { action: 'set-auto-approve', autoApprove }, session);
  const settings = async () => (await SELF.fetch(origin + admin, { headers: { cookie } })).json();
  const check = async (code: string) => (await post('/api/sponsors/check', { code })).json();
  const generate = async (placement: string, quantity: number) => {
    const result = await post(admin, { action: 'create', placement, quantity, duration: 2, unit: 'days' }, cookie);
    expect(result.status).toBe(201);
    return (await result.json<{ codes: string[] }>()).codes;
  };
  expect(await settings()).toMatchObject({ enabled: true, autoApprove: false });
  expect((await toggle(true, '')).status).toBe(401);
  expect((await toggle('true')).status).toBe(400);
  const [pendingBefore, automatic, pendingAfter] = await generate('fixed-1', 3);
  expect(await (await publish(pendingBefore, '开启前的投稿')).json()).toMatchObject({ status: 'pending', expiresAt: null });
  try {
    expect(await (await toggle(true)).json()).toEqual({ autoApprove: true });
    expect(await settings()).toMatchObject({ enabled: true, autoApprove: true });
    expect(await check(pendingBefore)).toMatchObject({ status: 'pending', expiresAt: null });
    const activated = await (await publish(automatic, '自动通过')).json();
    expect(activated).toMatchObject({ status: 'active', placement: 'fixed-1' });
    const record = (await list('active')).find(item => item.codeHint === automatic.slice(-8))!;
    expect(record.expiresAt).toBe(record.reviewedAt! + 2 * 86_400_000);
    expect((await SELF.fetch(origin + '/api/sponsors/image/' + record.id)).status).toBe(200);

    for (const item of (await list('active')).filter(entry => entry.placement === 'carousel')) {
      expect((await post(admin, { action: 'revoke', id: item.id }, cookie)).status).toBe(200);
    }
    const carousel = await generate('carousel', 5);
    const responses = await Promise.all(carousel.map(code => publish(code, '自动轮播')));
    expect(responses.map(response => response.status)).toEqual([201, 201, 201, 201, 201]);
    const decisions = await Promise.all(responses.map(response => response.json<{ status: string; expiresAt: number | null }>()));
    expect(decisions.filter(item => item.status === 'active')).toHaveLength(4);
    expect(decisions.filter(item => item.status === 'pending')).toEqual([{ status: 'pending', expiresAt: null, placement: 'carousel' }]);
    const ads = await (await SELF.fetch(origin + '/api/sponsors')).json<{ ads: Array<{ placement: string }> }>();
    expect(ads.ads.filter(item => item.placement === 'carousel')).toHaveLength(4);
  } finally {
    expect(await (await toggle(false)).json()).toEqual({ autoApprove: false });
  }
  expect(await (await publish(pendingAfter, '关闭后的投稿')).json()).toMatchObject({ status: 'pending', expiresAt: null });
  expect(await settings()).toMatchObject({ enabled: true, autoApprove: false });
});

// An actual encoder-produced 480×360 static WebP, independently decoded with libwebp.
const previewBytes = () => Uint8Array.from(atob('UklGRoQBAABXRUJQVlA4IHgBAACQKACdASrgAWgBPmEwlkikIyIhIAgAgAwJaW7hd2Ee3AAAFBjpyHvtk5D32ych77cy/T2ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ycKAA/v9y5///wQW1Hph0of/8OVPp24wElQsAAAAAAAAAAAAAAAAAAAAAAAAA'), char => char.charCodeAt(0));
const largeOriginal = () => {
  const bytes = new Uint8Array(1_393_382);
  bytes.set(pngBytes());
  return bytes;
};

it('validates display codec, RIFF size, image dimensions and metadata-free chunks', () => {
  expect(isSponsorPreview(previewBytes())).toBe(true);
  expect(isSponsorPreview(pngBytes())).toBe(false);
  const badDimensions = previewBytes();
  badDimensions[26]--;
  expect(isSponsorPreview(badDimensions)).toBe(false);
  const malformedRiff = previewBytes();
  malformedRiff[4]++;
  expect(isSponsorPreview(malformedRiff)).toBe(false);
  const animated = previewBytes();
  animated.set([65, 78, 73, 77], 12);
  expect(isSponsorPreview(animated)).toBe(false);
  expect(isSponsorPreview(new Uint8Array(96 * 1024 + 1))).toBe(false);
});

it('stores bounded previews without replacing originals; checks authorship, status and original version every time', async () => {
  const generated = await post(admin, { action: 'create', quantity: 1, duration: 1, unit: 'days', placement: 'fixed-1' }, cookie);
  const code = (await generated.json<{ codes: string[] }>()).codes[0];
  expect((await publish(code, '展示缩略图测试', largeOriginal())).status).toBe(201);
  const pending = (await list('pending')).find(item => item.codeHint === code.slice(-8))!;
  const id = pending.id;
  const originalPath = '/api/sponsors/image/' + id;
  const adminImage = () => SELF.fetch(origin + admin + '/image/' + id, { headers: { cookie } });
  const imageVersion = (await adminImage()).headers.get('x-sponsor-image-version');
  expect(imageVersion).toMatch(/^[a-f0-9-]{36}$/);
  const variant = (rev = imageVersion || '', method = 'GET') =>
    SELF.fetch(origin + originalPath + '?size=preview&v=' + encodeURIComponent(rev), { method });
  const save = (bytes = previewBytes(), session = cookie, referrer = origin, rev = imageVersion || '') =>
    SELF.fetch(origin + admin + '/preview/' + id, {
      method: 'POST', headers: { origin: referrer, cookie: session, 'Content-Type': 'image/webp', 'X-Sponsor-Image-Version': rev },
      body: bytes,
    });
  const metadata = async () => {
    const { ads } = await (await SELF.fetch(origin + '/api/sponsors')).json<{ ads: Array<{
      id: string; hasPreview: boolean; imageVersion: string | null;
    }> }>();
    return ads.find(ad => ad.id === id);
  };

  try {
    expect((await save(previewBytes(), '')).status).toBe(401);
    expect((await save(previewBytes(), cookie, 'https://external.invalid')).status).toBe(403);
    expect((await save(pngBytes())).status).toBe(400);
    expect((await save(new Uint8Array(96 * 1024 + 1))).status).toBe(400);
    expect((await save(previewBytes(), cookie, origin, 'legacy')).status).toBe(409);
    expect((await save()).status).toBe(200);
    expect(await metadata()).toBeUndefined();
    expect((await variant()).status).toBe(404);

    await approveCode(code);
    expect(await metadata()).toMatchObject({ hasPreview: true, imageVersion });
    const live = await variant();
    expect(live.status).toBe(200);
    expect(live.headers.get('content-type')).toBe('image/webp');
    expect(live.headers.get('cache-control')).toBe('no-store');
    expect(live.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await live.arrayBuffer())).toEqual(previewBytes());
    const head = await variant(imageVersion || '', 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe(String(previewBytes().length));
    expect((await head.arrayBuffer()).byteLength).toBe(0);
    expect((await variant('legacy')).status).toBe(404);
    const publicOriginal = await SELF.fetch(origin + originalPath);
    expect(publicOriginal.headers.get('x-sponsor-image-version')).toBeNull();
    expect((await publicOriginal.arrayBuffer()).byteLength).toBe(largeOriginal().byteLength);

    expect((await post(admin, { action: 'set-enabled', enabled: false }, cookie)).status).toBe(200);
    expect((await variant()).status).toBe(404);
    expect(await metadata()).toBeUndefined();
    expect((await post(admin, { action: 'set-enabled', enabled: true }, cookie)).status).toBe(200);
    expect((await variant()).status).toBe(200);

    const fields = new FormData();
    fields.set('title', '新版本');
    fields.set('image', new File([largeOriginal()], 'replacement.png', { type: 'image/png' }));
    expect((await post(admin + '/content/' + id, fields, cookie)).status).toBe(200);
    const replacementVersion = (await adminImage()).headers.get('x-sponsor-image-version')!;
    expect(replacementVersion).not.toBe(imageVersion);
    expect(await metadata()).toMatchObject({ hasPreview: false, imageVersion: replacementVersion });
    expect((await variant()).status).toBe(404);
    expect((await SELF.fetch(origin + originalPath + '?v=' + imageVersion)).status).toBe(404);
    expect((await save()).status).toBe(409);
    expect((await save(previewBytes(), cookie, origin, replacementVersion)).status).toBe(200);
    expect((await variant(replacementVersion)).status).toBe(200);

    expect((await post(admin, { action: 'revoke', id }, cookie)).status).toBe(200);
    expect((await variant(replacementVersion)).status).toBe(404);
    expect((await save(previewBytes(), cookie, origin, replacementVersion)).status).toBe(409);
    expect(await metadata()).toBeUndefined();
    expect(await env.DB.prepare('SELECT 1 FROM sponsor_image_previews WHERE sponsor_id = ?').bind(id).first()).toBeNull();
    expect((await adminImage()).status).toBe(200);
  } finally {
    await post(admin, { action: 'set-enabled', enabled: true }, cookie);
    await post(admin, { action: 'delete', id }, cookie);
  }
}, 60_000);

it('an installation without the optional preview migration continues to list and serve originals', async () => {
  const neverReadPreview = new Proxy(env.DB, {
    get(target, key, receiver) {
      if (key !== 'prepare') return Reflect.get(target, key, receiver);
      return (sql: string) => {
        if (sql.includes('sponsor_image_previews')) {
          throw new Error('D1_ERROR: no such table: sponsor_image_previews: SQLITE_ERROR');
        }
        return target.prepare(sql);
      };
    },
  });
  const publicList = await handleSponsorPublic(new Request(origin + '/api/sponsors'), neverReadPreview);
  expect(publicList?.status).toBe(200);
  expect(await publicList?.json()).toMatchObject({ enabled: true });
  const unavailable = await handleSponsorPublic(new Request(origin +
    '/api/sponsors/image/71799580-260b-43f7-8dfa-816e4992dab5?size=preview'), neverReadPreview);
  expect(unavailable?.status).toBe(404);
  expect(unavailable?.headers.get('cache-control')).toBe('no-store');
});
