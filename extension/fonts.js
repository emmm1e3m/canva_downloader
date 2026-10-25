(() => {
  const formats = { OTF: 'otf', OTF_CFF: 'otf', TTF: 'ttf', WOFF: 'woff', WOFF2: 'woff2' };
  const cache = new Map();
  function fontIn(row) {
    const image = row.querySelector('img[src*="/font-render/"]');
    if (!image || !row.querySelector('button[aria-pressed]')) return null;
    const name = image.alt.trim();
    if (!name) return null;
    const previewUrl = image.currentSrc || image.src;
    return { kind: 'font', name, previewUrl, key: fontKey({ name, previewUrl }) };
  }

  function previewId(value) {
    try {
      const decoded = decodeURIComponent(value);
      return decoded.match(/ifs:\/\/(?:F\/|\/)([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})(?:[/?&#]|$)/i)?.[1]?.toLowerCase();
    } catch { return undefined; }
  }

  function selectFamily(data, asset) {
    const families = (data.fontFamilies || []).filter(family => /^Y[a-zA-Z0-9_-]{10}$/.test(family.id || '') &&
      Number.isInteger(family.version) && family.version >= 0);
    const id = previewId(asset.previewUrl);
    if (id) {
      // 同名字体可能属于不同版本的字体家族，以预览中的字体文件标识匹配。
      const matches = families.filter(family => (family.images || []).some(image => previewId(image.url) === id));
      if (matches.length === 1) return matches[0];
    } else {
      const matches = families.filter(family => family.name === asset.name);
      if (matches.length === 1) return matches[0];
    }
    return null;
  }

  function fullFile(file) {
    if (!formats[file.format] || !file.url || file.urlDenied || file.subsetted || file.scriptSubset || file.scriptsubset) return null;
    let url;
    let path;
    try { url = new URL(file.url); path = decodeURIComponent(url.pathname); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/^font-public\.canva\.(cn|com)$/.test(url.hostname) || /\/(?:subsets?|script[-_]?subsets?)\//i.test(path)) return null;
    const suffix = url.pathname.match(/\.(otf|ttf|woff2?)$/i)?.[1]?.toLowerCase() || formats[file.format];
    return { format: file.format, label: suffix.toUpperCase(), url: url.href, suffix };
  }

  async function query(asset) {
    const endpoint = new URL('/_ajax/search/fontFamily', location.origin);
    for (const [key, value] of Object.entries({ query: asset.name, locale: 'zh-CN', limit: '20',
      includeNonLegacyFonts: 'true', includeFreeFonts: 'true', includePaidFonts: 'true', includePremiumFonts: 'true' })) endpoint.searchParams.set(key, value);
    for (const projection of ['FAMILY_METADATA', 'FONTS', 'FONT_FILES', 'IMAGES']) endpoint.searchParams.append('projection', projection);
    const response = await fetch(endpoint.href, { credentials: 'same-origin', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('字体加载失败，请重试');
    const text = await response.text();
    let data;
    try { data = JSON.parse(text.slice(text.indexOf('{'))); } catch { throw new Error('字体加载失败，请重试'); }
    if (!Array.isArray(data.fontFamilies)) throw new Error('字体加载失败，请重试');
    const family = selectFamily(data, asset);
    if (!family) return null;
    const styles = (family.fonts || []).map(font => {
      let label = font.styleName || font.style;
      if (/ITALIC/.test(font.style) && !/italic|斜体/i.test(label)) label += ' 斜体';
      // 只读取完整字体文件列表，不读取 subsettedFiles 等网页字体子集。
      const files = (font.files || []).map(fullFile).filter(Boolean).map(file => ({
        format: file.format, label: file.label, url: file.url,
        name: `${family.name}-${label}.${file.suffix}`,
        font: { id: family.id, version: family.version, style: font.style }
      })).sort((a, b) => Number(!['OTF', 'TTF'].includes(a.label)) - Number(!['OTF', 'TTF'].includes(b.label)));
      return { style: font.style, label, files };
    }).filter(style => style.style && style.files.length).sort((a, b) =>
      Number(!['REGULAR', 'NORMAL'].includes(a.style)) - Number(!['REGULAR', 'NORMAL'].includes(b.style)));
    if (!styles.length) return null;
    return { name: family.name, id: family.id, version: family.version, styles };
  }
  function fontKey(asset) {
    return JSON.stringify([asset.name, previewId(asset.previewUrl) || asset.previewUrl]);
  }
  function resolve(asset) {
    const key = fontKey(asset);
    // 同一字体复用查询及明确的空结果；临时失败移出缓存，允许再次悬停重试。
    if (!cache.has(key)) cache.set(key, query(asset).catch(error => {
      cache.delete(key);
      throw error;
    }));
    return cache.get(key);
  }
  globalThis.CanvaFonts = { fontIn, resolve, selectFamily };
})();
