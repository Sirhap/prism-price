(() => {
  const dialog = document.querySelector('#sponsorDialog');
  const rail = document.querySelector('.sponsor-rail');
  const entries = [...document.querySelectorAll('[data-sponsor-open]')];
  const form = document.querySelector('#sponsorForm');
  const linkInput = form.elements.linkUrl;
  const result = document.querySelector('#sponsorResult');
  const strip = document.querySelector('#sponsorStrip');
  const stripLink = document.querySelector('#sponsorStripLink');
  const stripTitle = document.querySelector('#sponsorStripTitle');
  const stripCount = document.querySelector('#sponsorStripCount');
  const stripSteps = [...document.querySelectorAll('#sponsorStrip [data-sponsor-step]')];
  const fixedLayout = document.querySelector('.sponsor-fixed-layout');
  const fixedSlots = [...document.querySelectorAll('[data-sponsor-placement]')];
  const wide = matchMedia('(min-width: 1200px)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const check = form.querySelector('[data-sponsor-check]');
  const publish = form.querySelector('[type=submit]');
  const preview = document.querySelector('#sponsorPreview');
  const previewImage = preview.querySelector('img');
  const previewMode = document.querySelector('#sponsorPreviewMode');
  const openCrop = document.querySelector('#sponsorOpenCrop');
  const restoreOriginal = document.querySelector('#sponsorRestoreOriginal');
  const placementControls = [...form.querySelectorAll('[name="placementType"]')];
  const placementFieldset = placementControls[0].closest('fieldset');
  const imageField = document.querySelector('#sponsorImageField');
  const editSubmitted = document.querySelector('#sponsorEditSubmitted');
  const cancelEdit = document.querySelector('#sponsorCancelEdit');
  const cardImages = new Map();
  const maxImageSize = 5 * 1024 * 1024;
  const visitorKey = 'prism:sponsor-visitor';
  const seenImpressions = new Set();
  const pendingEvents = [];
  let flushTimer;

  /* 曝光/点击统计：匿名访客标识只存本地，按天去重；上报失败不影响前台展示。 */
  function visitor() {
    try {
      let id = localStorage.getItem(visitorKey);
      if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
        id = crypto.randomUUID().replace(/-/g, '');
        localStorage.setItem(visitorKey, id);
      }
      return id;
    } catch {
      return crypto.randomUUID().replace(/-/g, '');
    }
  }

  function flushEvents() {
    clearTimeout(flushTimer);
    if (!pendingEvents.length) return;
    const body = JSON.stringify({ visitor: visitor(), events: pendingEvents.splice(0) });
    const beacon = typeof navigator.sendBeacon === 'function'
      ? navigator.sendBeacon('/api/sponsors/events', new Blob([body], { type: 'text/plain;charset=UTF-8' }))
      : false;
    if (!beacon) {
      fetch('/api/sponsors/events', {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body, keepalive: true,
      }).catch(() => {});
    }
  }

  function track(id, kind) {
    if (!id) return;
    if (kind === 'impression') {
      if (seenImpressions.has(id)) return;
      seenImpressions.add(id);
    }
    pendingEvents.push({ id, kind });
    if (kind === 'click') {
      flushEvents();
      return;
    }
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flushEvents, 600);
  }

  window.addEventListener('pagehide', flushEvents);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushEvents(); });

  let ads = [];
  let stripIndex = 0;
  let listFresh = false;
  const petSponsor = document.querySelector(".kun-sponsor");

  // 气泡只复用当前有效轮播，不引入额外广告请求、点击或曝光。
  function currentPetTitle() {
    const ad = carouselAds()[stripIndex];
    return listFresh && ad?.expiresAt > Date.now() ? ad.title?.trim() || "" : "";
  }

  document.addEventListener("kun-sponsor", () => {
    const title = currentPetTitle();
    if (!title || !petSponsor) return;
    petSponsor.querySelector("b").textContent = strip.querySelector(".sponsor-strip-tag").textContent;
    petSponsor.querySelector("b + span").textContent = title;
    petSponsor.hidden = false;
    // 给标题留足阅读时间，手动切换和过期清理仍立即生效。
    scheduleStripRotation();
  });
  let expiryTimer;
  let stripTimer;
  let stripHovered = false;
  let fixedOrder = [];
  let requestVersion = 0;
  let enabled = false;
  let checkedAd = null;
  let editing = false;
  let imageUrl;
  let imageReady;
  let croppedUrl;
  let croppedFile;
  let savedCrop;
  const english = () => document.documentElement.lang === 'en';
  const wording = (zh, en) => english() ? en : zh;
  const time = stamp => new Intl.DateTimeFormat(english() ? 'en-GB' : 'zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
  }).format(stamp);

  const carouselAds = () => ads.filter(ad => ad.placement === 'carousel').slice(0, 4);
  const placementLabel = placement => {
    if (placement === 'carousel') return wording('顶部轮播', 'Featured carousel');
    if (!placement) return wording('可选择轮播或固定', 'Choose carousel or fixed');
    const slot = fixedSlots.find(item => item.dataset.sponsorPlacement === placement);
    return slot?.querySelector('h3').textContent || '';
  };

  function cardInView(card) {
    const rect = card.getBoundingClientRect();
    return !document.hidden && rect.width > 0 && rect.height > 0 &&
      rect.top < innerHeight && rect.bottom > 0 && rect.left < innerWidth && rect.right > 0;
  }

  function queueCardImage(card, state) {
    if (state.queued || state.started || !cardInView(card)) return;
    state.queued = true;
    const start = () => {
      state.queued = false;
      if (cardImages.get(card) !== state || !cardInView(card)) return;
      state.started = true;
      cardObserver?.unobserve(card);
      const image = card.querySelector('img');
      const nextImage = image.cloneNode(false);
      nextImage.loading = 'eager'; // The detached image is already known to be on screen.
      nextImage.fetchPriority = 'low';
      nextImage.src = state.url;
      nextImage.decode().then(() => {
        if (cardImages.get(card) === state) image.replaceWith(nextImage);
      }).catch(() => {
        // Revoked/unavailable previews must never fall back to the larger (or now stale) original.
        if (cardImages.get(card) === state) cardImages.delete(card);
      });
    };
    if (state.preview) return start();
    // For a pre-optimization ad, do not compete with the first page load.
    const idle = () => typeof requestIdleCallback === 'function'
      ? requestIdleCallback(start, { timeout: 1200 }) : setTimeout(start, 150);
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle, { once: true });
  }

  const cardObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const state = cardImages.get(target);
      if (isIntersecting && state) queueCardImage(target, state);
    }
  }) : null;

  function checkImageVisibility() {
    for (const [card, state] of cardImages) queueCardImage(card, state);
  }

  if (!cardObserver) {
    window.addEventListener('scroll', checkImageVisibility, { passive: true });
    window.addEventListener('resize', checkImageVisibility, { passive: true });
  }

  function renderAd(card, ad) {
    card.hidden = !ad;
    const image = card.querySelector('img');
    const caption = card.querySelector('figcaption');
    let link = caption.querySelector('a');
    if (!ad) {
      cardObserver?.unobserve(card);
      cardImages.delete(card);
      image.removeAttribute('src');
      link?.removeAttribute('href');
      caption.removeAttribute('title');
      return;
    }

    if (!link) {
      link = document.createElement('a');
      link.target = '_blank';
      link.rel = 'sponsored noopener noreferrer';
      link.addEventListener('click', () => track(link.dataset.sponsorId, 'click'));
      caption.append(link);
    }
    const href = safeUrl(ad.linkUrl);
    if (href) link.href = href;
    else link.removeAttribute('href');
    link.dataset.sponsorId = href ? ad.id : '';
    link.textContent = ad.title;
    caption.title = ad.title;

    if (ad.imageVersion === null) {
      cardObserver?.unobserve(card);
      cardImages.delete(card);
      image.removeAttribute('src');
      return;
    }
    const query = new URLSearchParams();
    if (ad.hasPreview === true) query.set('size', 'preview');
    if (ad.imageVersion) query.set('v', ad.imageVersion);
    const search = query.toString();
    const url = '/api/sponsors/image/' + encodeURIComponent(ad.id) + (search ? '?' + search : '');
    if (cardImages.get(card)?.url === url) return;
    cardObserver?.unobserve(card);
    image.removeAttribute('src');
    cardImages.set(card, { url, preview: ad.hasPreview === true });
    cardObserver?.observe(card);
  }

  /** 顶部公告式轮播条：替代右侧轮播位，依次展示 placement=carousel 的广告。 */
  function renderStrip() {
    if (!strip) return;
    const slides = carouselAds();
    const ad = slides[stripIndex];
    if (petSponsor && !petSponsor.hidden && petSponsor.querySelector("b + span").textContent !== currentPetTitle()) {
      petSponsor.hidden = true;
    }
    if (!ad) {
      strip.hidden = true;
      stripTitle.textContent = '';
      stripLink.removeAttribute('href');
      return;
    }
    strip.hidden = false;
    if (!document.hidden) track(ad.id, 'impression');
    const href = safeUrl(ad.linkUrl);
    if (href) stripLink.href = href;
    else stripLink.removeAttribute('href');
    stripTitle.textContent = ad.title;
    stripTitle.title = ad.title;
    if (stripCount) stripCount.textContent = slides.length > 1 ? `${stripIndex + 1} / ${slides.length}` : '';
    for (const step of stripSteps) step.hidden = slides.length < 2;
    stripLink.classList.remove('is-in');
    if (!reducedMotion.matches) {
      void stripLink.offsetWidth;
      stripLink.classList.add('is-in');
    }
  }

  function scheduleStripRotation() {
    clearTimeout(stripTimer);
    const count = carouselAds().length;
    if (!strip || reducedMotion.matches || stripHovered || document.hidden || count < 2) return;
    stripTimer = setTimeout(() => {
      stripIndex = (stripIndex + 1) % count;
      renderStrip();
      scheduleStripRotation();
    }, 6000);
  }

  function render() {
    clearTimeout(expiryTimer);
    const now = Date.now();
    ads = ads.filter(ad => ad.expiresAt > now);
    stripIndex = Math.min(stripIndex, Math.max(0, carouselAds().length - 1));
    renderStrip();
    scheduleStripRotation();
    const fixedAds = ads.filter(ad => ad.placement !== 'carousel');
    const adsById = new Map(fixedAds.map(ad => [ad.id, ad]));
    const occupied = new Set(fixedAds.map(ad => ad.placement));
    const available = fixedSlots.filter(slot => occupied.has(slot.dataset.sponsorPlacement));
    fixedOrder = fixedOrder.filter(id => adsById.has(id));
    const queued = new Set(fixedOrder);
    const newcomers = fixedAds.filter(ad => !queued.has(ad.id)).map(ad => ad.id);
    for (let i = newcomers.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newcomers[i], newcomers[j]] = [newcomers[j], newcomers[i]];
    }
    fixedOrder.push(...newcomers);
    const shownFixed = [];
    for (const slot of fixedSlots) {
      const ad = adsById.get(fixedOrder[available.indexOf(slot)]);
      slot.hidden = !ad;
      renderAd(slot.querySelector('figure'), ad);
      if (ad) shownFixed.push(ad.id);
    }
    fixedLayout.hidden = available.length === 0;
    rail.hidden = !enabled || !wide.matches || fixedLayout.hidden;
    if (!cardObserver) checkImageVisibility();
    // 固定位仅在桌面三栏实际可见时计入曝光，避免把隐藏内容算作展示。
    if (!rail.hidden && !document.hidden) for (const id of shownFixed) track(id, 'impression');
    if (!ads.length) return;
    const nextExpiry = ads.reduce((earliest, ad) => Math.min(earliest, ad.expiresAt), Infinity);
    expiryTimer = setTimeout(render, Math.min(nextExpiry - now + 50, 2_147_483_647));
  }

  async function refresh() {
    const version = ++requestVersion;
    try {
      const response = await fetch('/api/sponsors', { cache: 'no-store' });
      if (!response.ok) throw new Error('Unable to load ads');
      const data = await response.json();
      if (version !== requestVersion) return;
      listFresh = true;
      enabled = data.enabled === true;
      for (const entry of entries) entry.hidden = !enabled;
      if (!enabled && dialog.open) dialog.close();
      const currentStrip = carouselAds()[stripIndex]?.id;
      ads = enabled ? data.ads : [];
      stripIndex = Math.max(0, carouselAds().findIndex(ad => ad.id === currentStrip));
      render();
    } catch (error) {
      if (version !== requestVersion) return;
      listFresh = false;
      console.warn('sponsor_list_unavailable', error);
      render();
    }
  }

  async function request(action, data) {
    const upload = data instanceof FormData;
    const response = await fetch('/api/sponsors/' + action, {
      method: 'POST', headers: upload ? undefined : { 'Content-Type': 'application/json' },
      body: upload ? data : JSON.stringify(data), cache: 'no-store',
    });
    if (response.status === 413) throw new Error(wording('图片过大，最大 5 MB', 'The image exceeds 5 MB'));
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || wording('请求失败', 'Request failed'));
    return payload;
  }

  function show(message, error = false) {
    result.textContent = message;
    result.dataset.error = String(error);
    result.hidden = !message;
  }

  async function run(task) {
    check.disabled = publish.disabled = true;
    show(wording('正在处理…', 'Working…'));
    try { await task(); }
    catch (error) { show(error.message, true); }
    finally { check.disabled = publish.disabled = false; }
  }

  function resetPlacement() {
    for (const radio of placementControls) radio.disabled = false;
  }

  /** 已提交的赞助可凭授权码自助修改标题、链接与图片，但不能再改投放位置。 */
  function startEdit() {
    if (!checkedAd) return;
    editing = true;
    form.elements.title.value = checkedAd.title || '';
    if (linkInput) linkInput.value = checkedAd.linkUrl || '';
    form.elements.image.value = '';
    clearPreview();
    placementFieldset.hidden = true;
    for (const radio of placementControls) radio.disabled = true;
    form.elements.image.required = false;
    imageField.hidden = checkedAd.placement === 'carousel';
    form.elements.code.readOnly = true;
    editSubmitted.hidden = true;
    cancelEdit.hidden = false;
    publish.removeAttribute('data-i18n');
    publish.textContent = wording('保存修改', 'Save changes');
    show(wording('正在修改已提交内容', 'Editing submitted content'));
  }

  function exitEdit() {
    editing = false;
    checkedAd = null;
    placementFieldset.hidden = false;
    resetPlacement();
    form.elements.code.readOnly = false;
    form.elements.title.value = '';
    if (linkInput) linkInput.value = '';
    form.elements.image.value = '';
    form.elements.image.required = false;
    clearPreview();
    cancelEdit.hidden = true;
    editSubmitted.hidden = true;
    publish.setAttribute('data-i18n', 'home.sponsorPublish');
    publish.textContent = wording('提交审批', 'Submit for review');
    updatePlacement();
    show('');
  }

  function updatePlacement() {
    const fixed = form.elements.placementType.value === 'fixed';
    imageField.hidden = !fixed;
    form.elements.image.required = fixed;
    preview.hidden = !fixed || !imageUrl;
  }

  function clearPreview() {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
    imageReady = undefined;
    preview.hidden = true;
    previewImage.removeAttribute('src');
    clearCrop();
  }

  function clearCrop() {
    if (croppedUrl) URL.revokeObjectURL(croppedUrl);
    croppedUrl = croppedFile = savedCrop = undefined;
    updatePreview();
  }

  function updatePreview() {
    const url = croppedUrl || imageUrl;
    if (url && previewImage.getAttribute('src') !== url) previewImage.src = url;
    previewMode.textContent = croppedFile
      ? savedCrop.ratio === 'card' ? wording('已裁剪 · 4:3', 'Cropped · 4:3') : wording('已裁剪 · 自由比例', 'Cropped · freeform')
      : wording('原图 · 居中铺满', 'Original · center fill');
    restoreOriginal.hidden = !croppedFile;
  }

  let cropEditor, pendingCrop;
  function openImageCrop(url) {
    if (!url || pendingCrop?.url === url) return;
    const request = { url };
    pendingCrop = request;
    void window.PrismHome.loadAsset('crop').then(() => {
      if (pendingCrop !== request || imageUrl !== url || !dialog.open || publish.disabled) return;
      cropEditor ||= window.createSponsorCropEditor({
        dialog, form,
        onApply(file, crop) {
          if (croppedUrl) URL.revokeObjectURL(croppedUrl);
          croppedUrl = URL.createObjectURL(file);
          croppedFile = file;
          savedCrop = crop;
          updatePreview();
        },
      });
      return cropEditor.open(url, savedCrop);
    }).catch(() => {
      if (imageUrl !== url || !dialog.open) return;
      show(wording('裁剪工具暂未加载，原图已保留。可再次点击裁剪。', 'The crop tool couldn’t load. Your original is still selected; tap Crop to retry.'), true);
    }).finally(() => {
      if (pendingCrop === request) pendingCrop = undefined;
    });
  }
  openCrop.addEventListener('click', () => { if (!publish.disabled) openImageCrop(imageUrl); });
  restoreOriginal.addEventListener('click', () => { if (!publish.disabled) clearCrop(); });

  for (const entry of entries) entry.addEventListener('click', () => { if (enabled) dialog.showModal(); });
  form.querySelector('[data-sponsor-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', exitEdit);
  editSubmitted.addEventListener('click', startEdit);
  cancelEdit.addEventListener('click', exitEdit);
  form.elements.code.addEventListener('input', () => {
    if (editing) exitEdit();
    checkedAd = null;
    editSubmitted.hidden = true;
    resetPlacement();
    show('');
  });
  for (const radio of placementControls) radio.addEventListener('change', updatePlacement);
  form.elements.image.addEventListener('change', () => {
    clearPreview();
    show('');
    const file = form.elements.image.files[0];
    if (!file) return;
    if (file.size > maxImageSize || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      show(wording('请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片', 'Choose a JPG, PNG or WebP image up to 5 MB'), true);
      form.elements.image.value = '';
      return;
    }
    const url = URL.createObjectURL(file);
    imageUrl = url;
    previewImage.src = url;
    imageReady = previewImage.decode().then(() => {
      if (imageUrl !== url) return false;
      if (previewImage.naturalWidth * previewImage.naturalHeight > 24_000_000) throw new Error('Image dimensions too large');
      updatePreview();
      preview.hidden = false;
      if (dialog.open && !publish.disabled) openImageCrop(url);
      return true;
    }).catch(() => {
      if (imageUrl === url) {
        clearPreview();
        form.elements.image.value = '';
        show(wording('图片无法预览或尺寸过大，请换一张（最多 2400 万像素）', 'Choose a readable image up to 24 megapixels'), true);
      }
      return false;
    });
  });
  if (strip) {
    stripLink.addEventListener('click', () => {
      const ad = carouselAds()[stripIndex];
      if (ad && stripLink.hasAttribute('href')) track(ad.id, 'click');
    });
    for (const step of stripSteps) step.addEventListener('click', () => {
      const count = carouselAds().length;
      if (count < 2) return;
      stripIndex = (stripIndex + Number(step.dataset.sponsorStep) + count) % count;
      renderStrip();
      scheduleStripRotation();
    });
    const pause = () => { stripHovered = true; scheduleStripRotation(); };
    const resume = () => { stripHovered = false; scheduleStripRotation(); };
    strip.addEventListener('mouseenter', pause);
    strip.addEventListener('mouseleave', resume);
    strip.addEventListener('focusin', pause);
    strip.addEventListener('focusout', () => setTimeout(resume, 0));
  }
  reducedMotion.addEventListener('change', () => { clearTimeout(stripTimer); renderStrip(); scheduleStripRotation(); render(); });
  window.addEventListener('prism:langchange', () => {
    render();
    updatePreview();
    if (editing) publish.textContent = wording('保存修改', 'Save changes');
  });
  check.addEventListener('click', () => {
    if (editing || !form.elements.code.reportValidity()) return;
    checkedAd = null;
    editSubmitted.hidden = true;
    run(async () => {
      const requestedCode = form.elements.code.value;
      const data = await request('check', { code: requestedCode });
      if (form.elements.code.value !== requestedCode) return;
      resetPlacement();
      const placement = placementLabel(data.placement);
      if (data.status === 'unused') {
        if (!data.placementChoice) {
          const bound = data.placement === 'carousel' ? 'carousel' : 'fixed';
          for (const radio of placementControls) {
            radio.checked = radio.value === bound;
            radio.disabled = !radio.checked;
          }
        }
        updatePlacement();
        const unit = data.unit === 'days' ? wording('天', ' days') : wording('个月', ' months');
        show(wording(`未使用 · ${placement} · 审批通过后有效 ${data.duration} ${unit}`, `Unused · ${placement} · valid for ${data.duration}${unit} after approval`));
        return;
      }
      const labels = {
        pending: wording('待审批', 'Pending review'),
        rejected: wording('已驳回', 'Rejected'),
        active: wording('已使用，投放中', 'Redeemed, active'),
        expired: wording('已到期', 'Expired'),
        revoked: wording('已作废', 'Revoked'),
      };
      checkedAd = data.status === 'pending' || data.status === 'active'
        ? { ...data, code: requestedCode.trim().toUpperCase() } : null;
      editSubmitted.hidden = !checkedAd;
      show(`${labels[data.status]} · ${placement}` + (data.expiresAt ? wording(` · 到期：${time(data.expiresAt)}（北京时间）`, ` · Expiry: ${time(data.expiresAt)} (Beijing time)`) : ''));
    });
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (publish.disabled) return;
    run(async () => {
      const file = form.elements.image.files[0];
      if (editing) {
        if (!checkedAd) return;
        const payload = new FormData();
        payload.set('code', checkedAd.code);
        payload.set('title', form.elements.title.value);
        if (linkInput) payload.set('linkUrl', linkInput.value.trim());
        if (file) {
          if (file.size > maxImageSize) throw new Error(wording('请选择不超过 5 MB 的图片', 'Choose an image up to 5 MB'));
          if (!imageReady || !await imageReady || file !== form.elements.image.files[0]) {
            throw new Error(wording('请先选择可预览的图片', 'Choose a valid image first'));
          }
          payload.set('image', croppedFile || file);
        }
        await request('update', payload);
        form.elements.image.value = '';
        clearPreview();
        show(wording('已保存修改', 'Changes saved'));
        await refresh();
        return;
      }
      const payload = new FormData();
      for (const name of ['code', 'title', 'placementType']) payload.set(name, form.elements[name].value);
      if (linkInput) payload.set('linkUrl', linkInput.value.trim());
      if (form.elements.placementType.value === 'fixed') {
        if (!file || file.size > maxImageSize) throw new Error(wording('请选择不超过 5 MB 的图片', 'Choose an image up to 5 MB'));
        if (!imageReady || !await imageReady || file !== form.elements.image.files[0]) {
          throw new Error(wording('请先选择可预览的图片', 'Choose a valid image first'));
        }
        payload.set('image', croppedFile || file);
      }
      const data = await request('redeem', payload);
      form.elements.title.value = '';
      if (linkInput) linkInput.value = '';
      form.elements.image.value = '';
      clearPreview();
      if (data.status === 'active') {
        show(wording(`已通过并上线 · ${placementLabel(data.placement)} · 到期：${time(data.expiresAt)}（北京时间）`,
          `Approved and published · ${placementLabel(data.placement)} · Expires ${time(data.expiresAt)} (Beijing time)`));
        await refresh();
        return;
      }
      show(wording(`提交成功 · ${placementLabel(data.placement)} · 待审批`,
        `Submitted · ${placementLabel(data.placement)} · Pending review`));
    });
  });
  const refreshIfVisible = () => {
    if (!document.hidden) void refresh();
    else clearTimeout(stripTimer);
  };
  wide.addEventListener('change', refreshIfVisible);
  document.addEventListener('visibilitychange', () => {
    refreshIfVisible();
    if (!document.hidden) checkImageVisibility();
  });
  setInterval(refreshIfVisible, 60_000);
  refreshIfVisible();
})();
