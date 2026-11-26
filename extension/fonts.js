(() => {
  const formats = { OTF: 'otf', OTF_CFF: 'otf', TTF: 'ttf', WOFF: 'woff', WOFF2: 'woff2' };
  const searchPath = '/_ajax/search/fontFamily';
  const cache = new Map();
  // 可画面板在首次搜索前可能还没有发请求，先用已验证的面板范围。
  const catalogFlags = new Set(['includeHanyiFonts', 'includeHiddenFonts', 'includeNonLegacyFonts',
    'includeFreeFonts', 'includePaidFonts', 'includePremiumFonts']);
  let locale = globalThis.document?.documentElement.lang || 'zh-CN';

  if (typeof PerformanceObserver !== 'undefined') {
    // 只读取本站原生字体搜索启用的目录，不读取请求内容或重放原有搜索词。
    const observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.initiatorType !== 'xmlhttprequest' && entry.initiatorType !== 'fetch') continue;
        const url = new URL(entry.name);
        if (url.origin !== location.origin || url.pathname !== searchPath) continue;
        const projections = url.searchParams.getAll('projection');
        if (!projections.includes('FAMILY_METADATA') || projections.includes('FONT_FILES')) continue;
        locale = url.searchParams.get('locale') || locale;
        for (const [key, value] of url.searchParams) {
          if (/^include[A-Z][A-Za-z]*Fonts$/.test(key) && (value === '' || value === 'true')) catalogFlags.add(key);
        }
      }
    });
    observer.observe({ type: 'resource', buffered: true });
  }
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

  async function findFamily(endpoint, asset) {
    const signal = AbortSignal.timeout(20000);
    const seen = new Set();
    const names = new Map();
    const hasPreview = Boolean(previewId(asset.previewUrl));
    do {
      const response = await fetch(endpoint.href, { credentials: 'same-origin', signal });
      if (!response.ok) throw new Error('字体加载失败，请重试');
      const text = await response.text();
      let data;
      try { data = JSON.parse(text.slice(text.indexOf('{'))); } catch { throw new Error('字体加载失败，请重试'); }
      if (!Array.isArray(data.fontFamilies)) throw new Error('字体加载失败，请重试');
      if (hasPreview) {
        const match = selectFamily(data, asset);
        if (match) return match;
      } else {
        // 缺少 UUID 时需确认整次搜索只有一个同名字体家族。
        for (const family of data.fontFamilies) {
          if (family.name === asset.name) names.set(`${family.id}:${family.version}`, family);
        }
      }
      const next = data.continuation;
      if (!next) break;
      if (typeof next !== 'string' || seen.has(next)) throw new Error('字体加载失败，请重试');
      seen.add(next);
      endpoint.searchParams.set('continuation', next);
    } while (true);
    return selectFamily({ fontFamilies: [...names.values()] }, asset);
  }

  async function query(endpoint, asset) {
    const family = await findFamily(endpoint, asset);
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
    const endpoint = new URL(searchPath, location.origin);
    endpoint.searchParams.set('query', asset.name);
    endpoint.searchParams.set('locale', locale);
    endpoint.searchParams.set('limit', '70');
    for (const flag of [...catalogFlags].sort()) endpoint.searchParams.set(flag, '');
    for (const projection of ['FAMILY_METADATA', 'FONTS', 'FONT_FILES', 'IMAGES']) endpoint.searchParams.append('projection', projection);
    const key = JSON.stringify([fontKey(asset), endpoint.search]);
    // 同一字体复用查询及明确的空结果；临时失败允许下次打开菜单时重试。
    if (!cache.has(key)) cache.set(key, query(endpoint, asset).catch(error => {
      cache.delete(key);
      throw error;
    }));
    return cache.get(key);
  }
  globalThis.CanvaFonts = { fontIn, resolve, selectFamily };
})();
