(() => {
  if (globalThis.__canvaAssetMenu) return;
  globalThis.__canvaAssetMenu = true;
  const { cardSelector, assetIn } = CanvaAssets;
  let active;
  let toastTimer;
  const fontRows = new WeakMap();
  const menu = document.createElement('div');
  menu.className = 'cad-menu';
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', '素材操作');
  menu.hidden = true;
  const toast = document.createElement('div');
  toast.className = 'cad-toast';
  toast.setAttribute('role', 'status');
  toast.hidden = true;
  document.body.append(menu, toast);

  function icon(kind) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', kind === 'copy' ? 'M9 8h10v12H9z M15 8V4H5v12h4' : 'M12 3v12 m-5-5 5 5 5-5 M5 17v4h14v-4');
    svg.append(path);
    return svg;
  }
  function actionButton(text, kind, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cad-action';
    button.append(icon(kind), document.createTextNode(text));
    button.addEventListener('click', event => { event.stopPropagation(); void handler(); });
    return button;
  }
  function notify(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3000);
  }
  function close(restoreFocus = false) {
    const previous = active;
    active?.button.setAttribute('aria-expanded', 'false');
    active = undefined;
    menu.hidden = true;
    if (restoreFocus && previous?.button.isConnected) previous.button.focus();
  }
  function currentAsset(selection) {
    return selection.kind === 'font' ? CanvaFonts.fontIn(selection.card) : assetIn(selection.card);
  }
  function assetKey(asset) {
    return asset?.kind === 'font' ? asset.key : asset && `${asset.id}:${asset.version}`;
  }
  async function request(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || '请刷新页面后重试');
    return result;
  }
  async function pngBlob(source) {
    const result = await request({ type: 'CANVA_ASSET_FETCH', ...source });
    const blob = await (await fetch(result.dataUrl)).blob();
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob);
    try {
      if (bitmap.width * bitmap.height > 32000000) throw new Error('图片过大，请使用下载');
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      return await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('复制失败，请重试')), 'image/png'));
    } finally { bitmap.close(); }
  }
  async function run(selection, kind, source) {
    if (active !== selection || selection.busy) return;
    // 可画会复用列表节点，执行前再次核对当前条目。
    if (assetKey(currentAsset(selection)) !== assetKey(selection.asset)) { close(); notify('内容已更新，请重新选择'); return; }
    selection.busy = true;
    menu.setAttribute('aria-busy', 'true');
    for (const item of menu.querySelectorAll('button, select')) item.disabled = true;
    try {
      if (kind === 'copy') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob(source) })]);
        notify('已复制');
      } else {
        await request({ type: selection.kind === 'font' ? 'CANVA_FONT_DOWNLOAD' : 'CANVA_ASSET_DOWNLOAD', ...source });
        notify('已开始下载');
      }
      if (active === selection) close(true);
    } catch (error) { notify(error.message || '操作失败，请重试'); }
    finally {
      selection.busy = false;
      if (active === selection) {
        menu.removeAttribute('aria-busy');
        for (const item of menu.querySelectorAll('button, select')) item.disabled = false;
      }
    }
  }
  function imageControls(selection, sources) {
    let selected = sources[0];
    const size = document.createElement('div');
    size.className = 'cad-size';
    const updateSize = () => { size.textContent = `${selected.source.width} × ${selected.source.height}`; };
    if (sources.length > 1) {
      const choices = document.createElement('div');
      choices.className = 'cad-variants';
      choices.setAttribute('role', 'radiogroup');
      choices.setAttribute('aria-label', '图片版本');
      for (const source of sources) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', String(source === selected));
        button.textContent = source.source.variant === 'thumbnail' ? '缩略图' : '水印图';
        button.addEventListener('click', () => {
          selected = source;
          for (const option of choices.children) option.setAttribute('aria-checked', String(option === button));
          updateSize();
        });
        choices.append(button);
      }
      menu.append(choices);
    }
    const actions = document.createElement('div');
    actions.className = 'cad-actions';
    actions.append(actionButton('复制', 'copy', () => run(selection, 'copy', selected)), actionButton('下载', 'download', () => run(selection, 'download', selected)));
    updateSize();
    menu.append(actions, size);
  }
  function fontControls(selection, family) {
    const styles = document.createElement('select');
    styles.setAttribute('aria-label', '字体款式');
    const formats = document.createElement('select');
    formats.setAttribute('aria-label', '字体格式');
    for (const [index, style] of family.styles.entries()) styles.add(new Option(style.label, String(index)));
    function updateFormats() {
      formats.replaceChildren();
      for (const [index, file] of family.styles[Number(styles.value)].files.entries()) formats.add(new Option(file.label, String(index)));
    }
    updateFormats();
    styles.addEventListener('change', updateFormats);
    for (const [text, select] of [['款式', styles], ['格式', formats]]) {
      const label = document.createElement('label');
      label.className = 'cad-field';
      label.append(document.createTextNode(text), select);
      menu.append(label);
    }
    const actions = document.createElement('div');
    actions.className = 'cad-actions';
    actions.append(actionButton('下载字体', 'download', () => run(selection, 'download', family.styles[Number(styles.value)].files[Number(formats.value)])));
    menu.append(actions);
  }
  async function loadMenu(selection) {
    menu.replaceChildren();
    menu.removeAttribute('aria-busy');
    const status = document.createElement('div');
    status.className = 'cad-status';
    status.setAttribute('role', 'status');
    status.textContent = '加载中…';
    menu.append(status);
    position();
    try {
      const result = selection.kind === 'font' ? selection.family : await CanvaOriginal.resolve(selection.asset);
      if (active !== selection) return;
      menu.replaceChildren();
      if (selection.kind === 'font') fontControls(selection, result);
      else imageControls(selection, result);
      position();
      if (document.activeElement === selection.button) menu.querySelector('button, select')?.focus();
    } catch (error) {
      if (active !== selection) return;
      status.textContent = error.message || '加载失败，请重试';
      menu.replaceChildren(status);
      position();
    }
  }
  function position() {
    if (!active) return;
    const rect = active.button.getBoundingClientRect();
    if (!active.button.isConnected || rect.width === 0) { close(); return; }
    const anchorLeft = active.kind === 'font' ? rect.right - menu.offsetWidth : rect.left;
    const left = Math.max(8, Math.min(anchorLeft, innerWidth - menu.offsetWidth - 8));
    const top = rect.bottom + menu.offsetHeight + 6 > innerHeight ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(8, top)}px`;
  }
  function positionFontButton(card, button) {
    const more = card.querySelector('button[aria-haspopup="menu"]');
    if (!more) return;
    const bounds = card.getBoundingClientRect();
    const target = more.getBoundingClientRect();
    if (!target.width) return;
    button.style.left = `${target.left - bounds.left - 30}px`;
    button.style.top = `${target.top - bounds.top}px`;
    button.style.right = 'auto';
  }
  function add(card, kind, family) {
    const asset = kind === 'font' ? CanvaFonts.fontIn(card) : assetIn(card);
    const existing = card.querySelector(':scope > .cad-trigger');
    if (!asset) {
      existing?.remove();
      card.classList.remove('cad-card', 'cad-font-card');
      if (active?.card === card) close();
      return;
    }
    if (existing) {
      if (kind === 'font') positionFontButton(card, existing);
      return;
    }
    card.classList.add('cad-card');
    if (kind === 'font') card.classList.add('cad-font-card');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cad-trigger';
    button.append(icon('download'));
    button.title = kind === 'font' ? '下载字体' : '复制或下载';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    for (const name of ['pointerdown', 'mousedown', 'dragstart']) button.addEventListener(name, event => event.stopPropagation());
    button.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      if (active?.button === button) { close(true); return; }
      close();
      active = { card, button, kind, family, asset: kind === 'font' ? CanvaFonts.fontIn(card) : assetIn(card) };
      if (!active.asset) { close(); return; }
      button.setAttribute('aria-expanded', 'true');
      menu.hidden = false;
      void loadMenu(active);
    });
    card.append(button);
    if (kind === 'font') positionFontButton(card, button);
  }
  async function prepareFont(row) {
    const asset = CanvaFonts.fontIn(row);
    const state = fontRows.get(row);
    if (!asset || !state) return;
    const key = assetKey(asset);
    if (state.key === key && (state.loading || state.family !== undefined)) return;
    state.key = key;
    state.loading = true;
    try {
      const family = await CanvaFonts.resolve(asset);
      if (state.key !== key || !row.isConnected || assetKey(CanvaFonts.fontIn(row)) !== key) return;
      state.family = family;
      if (family) add(row, 'font', family);
    } catch {
      // 网络失败不记为空字体；下次悬停时仍可重试。
    } finally { if (state.key === key) state.loading = false; }
  }
  function scanFont(row) {
    const asset = CanvaFonts.fontIn(row);
    let state = fontRows.get(row);
    if (!state) {
      if (!asset) return;
      state = {};
      fontRows.set(row, state);
      row.addEventListener('pointerenter', () => { void prepareFont(row); });
      row.addEventListener('focusin', () => { void prepareFont(row); });
    }
    const key = assetKey(asset);
    if (state.key !== key) {
      state.key = key;
      state.family = undefined;
      state.loading = false;
      row.querySelector(':scope > .cad-trigger')?.remove();
      row.classList.remove('cad-card', 'cad-font-card');
      if (active?.card === row) close();
    }
    if (state.family) add(row, 'font', state.family);
    else if (asset && (row.matches(':hover') || row.contains(document.activeElement))) void prepareFont(row);
  }
  let pending = false;
  function scan() {
    pending = false;
    document.querySelectorAll(cardSelector).forEach(card => add(card, 'image'));
    document.querySelectorAll('li').forEach(scanFont);
    if (active && (!active.card.isConnected || assetKey(currentAsset(active)) !== assetKey(active.asset))) close();
  }
  new MutationObserver(records => {
    if (pending || !records.some(record => !record.target.closest?.('.cad-menu, .cad-toast, .cad-trigger') &&
      (record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 && !node.classList?.contains('cad-trigger'))))) return;
    pending = true;
    requestAnimationFrame(scan);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'aria-label'] });
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target) && !active?.button.contains(event.target)) close(); }, true);
  document.addEventListener('keydown', event => {
    if (!active) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    if (menu.contains(event.target) && event.target.getAttribute('role') === 'radio' && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      const options = [...menu.querySelectorAll('[role="radio"]')];
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      const next = options[(options.indexOf(event.target) + offset + options.length) % options.length];
      next.click(); next.focus();
    }
  }, true);
  document.addEventListener('focusin', event => { if (active && !menu.contains(event.target) && event.target !== active.button) close(); });
  document.addEventListener('scroll', event => { if (!menu.contains(event.target)) close(); }, true);
  window.addEventListener('resize', () => close());
  scan();
})();
