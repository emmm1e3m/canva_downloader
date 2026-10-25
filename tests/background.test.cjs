const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness(options = {}) {
  let listener;
  let actionListener;
  const calls = [];
  const downloads = [];
  const tabs = [];
  const conversion = { closed: 0 };
  const bitmap = { width: options.width || 30, height: options.height || 20, close: () => { conversion.closed++; } };
  const context = {
    URL, Uint8Array, btoa, Blob,
    importScripts: script => { assert.equal(script, 'sprites.js'); },
    CanvaSprites: { render: async (image, source) => {
      conversion.spriteSource = source;
      conversion.spriteBitmap = image;
      if (options.spriteError) throw new Error('图集尺寸无效');
      return new Blob([new Uint8Array([7, 8, 9])], { type: 'image/png' });
    } },
    createImageBitmap: async blob => {
      conversion.inputMime = blob.type;
      if (options.decodeError) throw new Error('decode failed');
      return bitmap;
    },
    OffscreenCanvas: class {
      constructor(width, height) { conversion.dimensions = [width, height]; }
      getContext(type) {
        conversion.context = type;
        return { drawImage: (...args) => { conversion.draw = args; } };
      }
      async convertToBlob(config) {
        conversion.outputMime = config.type;
        if (options.convertError) throw new Error('convert failed');
        return new Blob([new Uint8Array([4, 5, 6])], { type: config.type });
      }
    },
    fetch: async (url, config) => {
      calls.push({ url, config });
      if (options.fetchError) throw new Error(options.fetchError);
      const chunks = options.chunks || [new Uint8Array([1, 2, 3])];
      let index = 0;
      return {
        ok: true, status: 200, url: options.finalUrl || url,
        headers: { get: key => key === 'content-type' ? (options.mime || 'image/png') : options.length || null },
        body: { getReader: () => ({
          read: async () => index < chunks.length ? { value: chunks[index++], done: false } : { done: true },
          cancel: async () => {}
        }) }
      };
    },
    chrome: {
      action: { onClicked: { addListener: callback => { actionListener = callback; } } },
      tabs: { create: async args => { tabs.push(args); return { id: 1 }; } },
      runtime: { id: 'extension-id', onMessage: { addListener: callback => { listener = callback; } } },
      downloads: { download: async args => { downloads.push(args); return 42; } }
    }
  };
  vm.runInNewContext(fs.readFileSync('extension/background.js', 'utf8'), context);
  const sender = { id: 'extension-id', tab: { id: 1 }, url: 'https://www.canva.cn/design/abc/edit' };
  return {
    calls, downloads, conversion, bitmap, tabs, clickAction: () => actionListener(),
    send: (message, source = sender) => new Promise(resolve => listener({
      source: { id: 'Mabcdefghij', version: 1, width: options.width || 30, height: options.height || 20,
        sourceWidth: options.width || 30, sourceHeight: options.height || 20, quality: 'ORIGINAL', variant: 'original', watermarked: false },
      ...message
    }, source, resolve))
  };
}

test('工具栏按钮打开可画官网', async () => {
  const h = harness();
  h.clickAction();
  assert.equal(h.tabs[0].url, 'https://www.canva.cn/');
});

test('获取素材并返回数据 URL，省略凭据且禁止重定向', async () => {
  const h = harness();
  const result = await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/asset.png' });
  assert.equal(result.ok, true);
  assert.equal(result.mime, 'image/png');
  assert.equal(result.dataUrl, 'data:image/png;base64,AQID');
  assert.equal(h.calls[0].config.credentials, 'omit');
  assert.equal(h.calls[0].config.redirect, 'error');
  assert.equal(h.conversion.closed, 1);
});

test('拒绝缺失或无效的原图元数据，直接 URL 无法下载', async () => {
  const valid = { id: 'Mabcdefghij', version: 1, width: 30, height: 20, sourceWidth: 30, sourceHeight: 20, quality: 'ORIGINAL', variant: 'original', watermarked: false };
  for (const source of [undefined, null, {},
    { ...valid, quality: 'THUMBNAIL' }, { ...valid, id: 'wrong' },
    { ...valid, version: 0 }, { ...valid, version: 1.5 },
    { ...valid, width: 0 }, { ...valid, height: -1 }, { ...valid, width: Infinity }]) {
    const h = harness();
    const result = await h.send({ type: 'CANVA_ASSET_DOWNLOAD', url: 'https://media-public.canva.cn/x.png', source });
    assert.equal(result.ok, false);
    assert.equal(h.calls.length, 0);
    assert.equal(h.downloads.length, 0);
  }
});

test('栅格图实际尺寸不符时拒绝操作并关闭位图', async () => {
  for (const mime of ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif']) {
    const h = harness({ mime });
    const result = await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x.png',
      source: { id: 'Mabcdefghij', version: 1, width: 600, height: 400, sourceWidth: 600, sourceHeight: 400, quality: 'ORIGINAL', variant: 'original', watermarked: false } });
    assert.equal(result.ok, false);
    assert.match(result.error, /尺寸/);
    assert.equal(h.conversion.closed, 1);
    assert.equal(h.conversion.outputMime, undefined);
  }
});

test('后端确认的 SVG 原文件无需栅格化', async () => {
  const h = harness({ mime: 'image/svg+xml' });
  const result = await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x.svg' });
  assert.equal(result.ok, true);
  assert.equal(result.mime, 'image/svg+xml');
  assert.equal(h.conversion.inputMime, undefined);
});

test('PRINT 满尺寸图可接受，缩小后的 PRINT 被拒绝', async () => {
  const source = { id: 'Mabcdefghij', version: 1, width: 30, height: 20, sourceWidth: 30, sourceHeight: 20, quality: 'PRINT', variant: 'original', watermarked: false };
  const full = harness();
  assert.equal((await full.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x.png', source })).ok, true);
  const smaller = harness();
  const result = await smaller.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x.png',
    source: { ...source, width: 15, height: 10 } });
  assert.equal(result.ok, false);
  assert.equal(smaller.calls.length, 0);
});

test('允许显式缩略图和带水印版本，但拒绝混淆版本与水印标记', async () => {
  const base = { id: 'Mabcdefghij', version: 1, width: 30, height: 20, sourceWidth: 600, sourceHeight: 400 };
  for (const variant of [
    { variant: 'thumbnail', quality: 'THUMBNAIL', watermarked: false },
    { variant: 'watermarked', quality: 'ORIGINAL', watermarked: true },
    { variant: 'watermarked', quality: 'PRINT', watermarked: true },
    { variant: 'watermarked', quality: 'SCREEN_3X', watermarked: true }
  ]) {
    const h = harness();
    assert.equal((await h.send({ type: 'CANVA_ASSET_DOWNLOAD', url: 'https://media-public.canva.cn/x.png', source: { ...base, ...variant } })).ok, true);
    assert.equal(h.downloads.length, 1);
  }
  for (const variant of [
    { variant: 'thumbnail', quality: 'PRINT', watermarked: false },
    { variant: 'thumbnail', quality: 'THUMBNAIL', watermarked: true },
    { variant: 'watermarked', quality: 'PRINT', watermarked: false },
    { variant: 'original', quality: 'ORIGINAL', watermarked: true },
    { variant: 'watermarked', quality: 'THUMBNAIL', watermarked: true },
    { variant: 'original', quality: 'PRINT' }
  ]) {
    const h = harness();
    assert.equal((await h.send({ type: 'CANVA_ASSET_DOWNLOAD', url: 'https://media-public.canva.cn/x.png', source: { ...base, ...variant } })).ok, false);
    assert.equal(h.calls.length, 0);
  }
});

test('拒绝扩展外部、非编辑器和非标签页来源', async () => {
  const h = harness();
  for (const sender of [
    { id: 'other', tab: {}, url: 'https://www.canva.cn/design/x' },
    { id: 'extension-id', tab: {}, url: 'https://www.canva.cn/templates/' },
    { id: 'extension-id', tab: {}, url: 'https://evil.canva.cn/design/x' },
    { id: 'extension-id', url: 'https://www.canva.cn/design/x' }
  ]) {
    assert.equal((await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x' }, sender)).ok, false);
  }
  assert.equal(h.calls.length, 0);
});

test('拒绝伪装域名、HTTP、凭据和自定义端口', async () => {
  const h = harness();
  for (const url of ['https://canva.cn.evil.com/a', 'http://canva.cn/a', 'https://canva.cn@evil.com/a', 'https://user@canva.cn/a', 'https://canva.cn:8443/a', 'file:///x']) {
    assert.equal((await h.send({ type: 'CANVA_ASSET_FETCH', url })).ok, false);
  }
  assert.equal(h.calls.length, 0);
});

test('拒绝不支持的内容类型、过大素材和站外最终 URL', async () => {
  for (const options of [
    { mime: 'text/html' }, { mime: 'video/mp4' }, { length: String(26 * 1024 * 1024) },
    { chunks: [new Uint8Array(26 * 1024 * 1024)] },
    { finalUrl: 'https://example.com/a.png' }, { chunks: [] }, { fetchError: 'Failed to fetch' }
  ]) {
    const h = harness(options);
    assert.equal((await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.com/a' })).ok, false);
  }
});

test('下载使用已检查的数据并清理文件名，扩展名按 MIME 确定', async () => {
  const h = harness({ mime: 'image/webp' });
  const result = await h.send({ type: 'CANVA_ASSET_DOWNLOAD', url: 'https://media-public.canva.com/a.jpg', name: '../素材:*?.jpg' });
  assert.equal(result.ok, true);
  assert.equal(result.id, 42);
  assert.equal(h.downloads[0].filename, '.._素材___.png');
  assert.equal(h.downloads[0].url, 'data:image/png;base64,BAUG');
  assert.equal(h.downloads[0].conflictAction, 'uniquify');
});

test('WebP 转为 PNG，保持画布原尺寸并释放位图', async () => {
  const h = harness({ mime: 'image/webp' });
  const result = await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x.webp' });
  assert.equal(result.mime, 'image/png');
  assert.equal(result.dataUrl, 'data:image/png;base64,BAUG');
  assert.deepEqual(h.conversion.dimensions, [30, 20]);
  assert.equal(h.conversion.inputMime, 'image/webp');
  assert.equal(h.conversion.context, '2d');
  assert.equal(h.conversion.outputMime, 'image/png');
  assert.equal(h.conversion.draw[0], h.bitmap);
  assert.deepEqual(h.conversion.draw.slice(1), [0, 0]);
  assert.equal(h.conversion.closed, 1);
});

test('WebP 转换失败和超出像素限制时关闭位图，解码失败返回错误', async () => {
  for (const options of [{ convertError: true }, { width: 10000, height: 10000 }]) {
    const h = harness({ mime: 'image/webp', ...options });
    const result = await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x.webp' });
    assert.equal(result.ok, false);
    assert.equal(h.conversion.closed, 1);
  }
  const h = harness({ mime: 'image/webp', decodeError: true });
  assert.equal((await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/x.webp' })).ok, false);
  assert.equal(h.conversion.closed, 0);
});

test('水印图集交给合成器输出 PNG，成功和失败均关闭位图', async () => {
  const source = { id: 'Mabcdefghij', version: 1, width: 10, height: 10, sourceWidth: 600, sourceHeight: 400,
    quality: 'SCREEN_3X', variant: 'watermarked', watermarked: true,
    spritesheet: { spritesWide: 3, spritesHigh: 2, layers: [{ type: 'BACKGROUND_A' }] } };
  const h = harness();
  const result = await h.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/atlas.png', source });
  assert.equal(result.ok, true);
  assert.equal(result.dataUrl, 'data:image/png;base64,BwgJ');
  assert.equal(h.conversion.spriteSource, source);
  assert.equal(h.conversion.spriteBitmap, h.bitmap);
  assert.equal(h.conversion.closed, 1);
  const failed = harness({ spriteError: true });
  assert.equal((await failed.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/atlas.png', source })).ok, false);
  assert.equal(failed.conversion.closed, 1);
  const plain = harness();
  assert.equal((await plain.send({ type: 'CANVA_ASSET_FETCH', url: 'https://media-public.canva.cn/atlas.png',
    source: { ...source, variant: 'thumbnail', quality: 'THUMBNAIL', watermarked: false } })).ok, false);
  assert.equal(plain.calls.length, 0);
});

const fontMessage = { type: 'CANVA_FONT_DOWNLOAD', url: 'https://font-public.canva.cn/YAFmnEdlx1o/0/font.ttf',
  name: '思源黑体-Regular.ttf', font: { id: 'YAFmnEdlx1o', version: 0, style: 'REGULAR' } };
function fontBytes(signature) {
  const bytes = new Uint8Array(12);
  bytes.set(Array.from(signature, char => char.charCodeAt(0)));
  return bytes;
}

test('按字体文件头识别格式，版本 0 可下载，保存原始签名地址', async () => {
  for (const [signature, extension] of [['OTTO', 'otf'], ['\u0000\u0001\u0000\u0000', 'ttf'], ['wOFF', 'woff'], ['wOF2', 'woff2'], ['ttcf', 'ttc']]) {
    const h = harness({ chunks: [fontBytes(signature)] });
    const result = await h.send(fontMessage);
    assert.equal(result.ok, true);
    assert.equal(h.downloads[0].url, fontMessage.url);
    assert.equal(h.downloads[0].filename, `思源黑体-Regular.${extension}`);
    assert.equal(h.calls[0].config.redirect, 'error');
  }
});

test('拒绝错误字体域、家族 ID、子集地址和无效版本', async () => {
  for (const message of [
    { ...fontMessage, url: 'https://media-public.canva.cn/YAFmnEdlx1o/font.otf' },
    { ...fontMessage, url: 'https://font-public.canva.cn/Yabcdefghij/font.otf' },
    { ...fontMessage, url: 'https://font-public.canva.cn/YAFmnEdlx1o/subsets/font.otf' },
    { ...fontMessage, url: 'https://font-public.canva.cn/YAFmnEdlx1o/%73ubsets/font.otf' },
    { ...fontMessage, url: 'https://user@font-public.canva.cn/YAFmnEdlx1o/font.otf' },
    { ...fontMessage, font: { ...fontMessage.font, version: -1 } }
  ]) {
    const h = harness({ chunks: [fontBytes('OTTO')] });
    assert.equal((await h.send(message)).ok, false);
    assert.equal(h.calls.length, 0);
    assert.equal(h.downloads.length, 0);
  }
});

test('字体下载拒绝假图片、过短文件和超过 50 MB 的文件', async () => {
  for (const options of [{ chunks: [fontBytes('\u0089PNG')] }, { chunks: [new Uint8Array([79, 84, 84, 79])] },
    { length: String(51 * 1024 * 1024) }, { finalUrl: 'https://evil.example/font.otf' }]) {
    const h = harness(options);
    assert.equal((await h.send(fontMessage)).ok, false);
    assert.equal(h.downloads.length, 0);
  }
});
