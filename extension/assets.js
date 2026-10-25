(() => {
  // 仅识别侧面板中的素材卡片，不依赖可画的混淆类名。
  const cardSelector = '[role="group"]';
  function isImageAction(label) {
    // 按动作末尾的素材类型识别，不把名称中的 frame 等词当成素材类型。
    return /^将.+(?:照片|图片)添加到画布$/.test(label) ||
      /\b(?:image|photo|graphic|illustration)\s+to\s+(?:(?:the|your)\s+)?(?:design|page|canvas)$/i.test(label);
  }
  function imageIn(card) {
    if (!card.closest('[role="tabpanel"]')) return null;
    const action = Array.from(card.querySelectorAll('[aria-label]')).find(node =>
      isImageAction((node.getAttribute('aria-label') || '').trim()));
    if (!action) return null;
    return card.querySelector('img[src]');
  }
  function assetIn(card) {
    const image = imageIn(card);
    if (!image) return null;
    const url = image.currentSrc || image.src;
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    if (parsed.protocol !== 'https:') return null;
    const match = parsed.pathname.match(/\/(M[a-zA-Z0-9_-]{10})\/(\d+)\//);
    if (!match) return null;
    const version = Number(match[2]);
    if (!Number.isSafeInteger(version) || version <= 0) return null;
    return { url, name: image.alt.trim() || '可画素材', id: match[1], version };
  }
  globalThis.CanvaAssets = { cardSelector, imageIn, assetIn };
})();
