(() => {
  function selectSources(data, asset) {
    if (data.id !== asset.id || data.bundle?.version !== asset.version) throw new Error('素材版本已更新，请刷新页面后重试');
    const bundle = data.bundle;
    if (bundle.photoholder || bundle.textholder) throw new Error('暂不支持此素材');
    const sourceWidth = bundle.dimensions?.A;
    const sourceHeight = bundle.dimensions?.B;
    if (!(sourceWidth > 0 && sourceHeight > 0)) throw new Error('暂时无法读取图片');
    const sprite = bundle.spritesheetMetadata;
    const usableSprite = file => !file.spritesheet || (file.watermarked && sprite?.layers?.length && sprite.spritesWide > 0 && sprite.spritesHigh > 0 && file.width * file.height * sprite.spritesWide * sprite.spritesHigh <= 64000000);
    const files = (bundle.files || []).filter(file => file.url && !file.urlDenied && usableSprite(file) && file.width > 0 && file.height > 0 && (file.page == null || file.page === 0));
    const fullSize = file => file.width === sourceWidth && file.height === sourceHeight;
    const original = files.find(file => file.quality === 'ORIGINAL' && !file.watermarked && !file.spritesheet && fullSize(file)) || files.find(file => file.quality === 'PRINT' && !file.watermarked && !file.spritesheet && fullSize(file));
    const thumbnail = files.find(file => file.quality === 'THUMBNAIL' && !file.watermarked);
    const watermarked = files.filter(file => file.watermarked && ['ORIGINAL', 'PRINT', 'SCREEN', 'SCREEN_2X', 'SCREEN_3X'].includes(file.quality)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const variants = original ? [[original, 'original', '原图']] : [
      [thumbnail, 'thumbnail', '缩略图'],
      [watermarked, 'watermarked', '水印图']
    ];
    return variants.filter(([file]) => file).map(([file, variant, label]) => {
      const url = new URL(file.url);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !/(^|\.)canva\.(cn|com)$/.test(url.hostname)) throw new Error('后端返回了不支持的素材地址');
      return { label, url: url.href, name: asset.name + (variant === 'original' ? '' : `（${label}）`), source: { id: asset.id, version: asset.version, width: file.width, height: file.height, sourceWidth, sourceHeight, quality: file.quality, variant, watermarked: !!file.watermarked, ...(file.spritesheet ? { spritesheet: sprite } : {}) } };
    });
  }
  async function resolve(asset) {
    if (!asset || !/^M[a-zA-Z0-9_-]{10}$/.test(asset.id || '') || !Number.isInteger(asset.version) || asset.version < 1) throw new Error('暂不支持此素材');
    const endpoint = new URL(`/_ajax/media/${asset.id}`, location.origin);
    for (const quality of ['ORIGINAL', 'PRINT', 'SCREEN_3X', 'SCREEN_2X', 'SCREEN', 'THUMBNAIL']) endpoint.searchParams.append('qualities', quality);
    endpoint.searchParams.set('mintDownloadUrls', 'true');
    // 由同源内容脚本使用当前会话查询元数据，签名地址原样交给后台。
    const response = await fetch(endpoint.href, { credentials: 'same-origin', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(response.status === 403 ? '暂时无法获取此素材' : '图片加载失败，请重试');
    const text = await response.text();
    // 可画 JSON 响应带有防 XSSI 前缀。
    const start = text.indexOf('{');
    let data;
    try { data = JSON.parse(text.slice(start)); } catch { throw new Error('图片加载失败，请重试'); }
    const sources = selectSources(data, asset);
    if (!sources.length) throw new Error('暂无可用图片');
    return sources;
  }
  globalThis.CanvaOriginal = { resolve, selectSources };
})();
