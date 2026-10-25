/* global chrome */
'use strict';
importScripts('sprites.js');

chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: 'https://www.canva.cn/' });
});

const MAX_ASSET_BYTES = 25 * 1024 * 1024;
const MIME_EXTENSIONS = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif'
};

function assetUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/(^|\.)canva\.(cn|com)$/.test(url.hostname)) {
    throw new Error('仅支持可画 HTTPS 素材地址');
  }
  return url;
}

function trustedSender(sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || !sender.url) return false;
  try {
    const url = new URL(sender.url);
    return url.protocol === 'https:' && !url.port &&
      /^(www\.)?canva\.(cn|com)$/.test(url.hostname) && url.pathname.startsWith('/design/');
  } catch { return false; }
}

function safeFilename(name, extension) {
  let base = String(name || '可画素材').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  base = base.replace(/[. ]+$/g, '').replace(/\.[a-z0-9]{1,8}$/i, '').slice(0, 110) || '可画素材';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = `_${base}`;
  return `${base}.${extension}`;
}

function validateSource(source) {
  if (!source || !/^M[a-zA-Z0-9_-]{10}$/.test(source.id) ||
      !Number.isInteger(source.version) || source.version <= 0 ||
      !['width', 'height', 'sourceWidth', 'sourceHeight'].every(key => Number.isFinite(source[key]) && source[key] > 0)) {
    throw new Error('缺少有效的素材信息，请重新打开素材菜单');
  }
  const original = source.variant === 'original' && ['ORIGINAL', 'PRINT'].includes(source.quality) &&
    source.watermarked === false && source.width === source.sourceWidth && source.height === source.sourceHeight;
  const thumbnail = source.variant === 'thumbnail' && source.quality === 'THUMBNAIL' && source.watermarked === false;
  const watermarked = source.variant === 'watermarked' &&
    ['ORIGINAL', 'PRINT', 'SCREEN', 'SCREEN_2X', 'SCREEN_3X'].includes(source.quality) && source.watermarked === true;
  if (!original && !thumbnail && !watermarked) throw new Error('素材版本信息无效，请重新打开素材菜单');
  if (source.spritesheet && !watermarked) throw new Error('该素材版本不支持图集');
}

async function fetchBytes(value, limit, validateUrl, validateMime = () => true) {
  const url = validateUrl(value);
  // 禁止自动重定向，避免借助受信任地址读取其他来源。
  const response = await fetch(url.href, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`素材请求失败（${response.status}）`);
  if (response.url) validateUrl(response.url);
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!validateMime(mime)) throw new Error('该素材格式暂不支持');
  if (Number(response.headers.get('content-length')) > limit) throw new Error(`文件超过 ${limit / 1024 / 1024} MB`);
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { value: chunk, done } = await reader.read();
      if (done) break;
      size += chunk.byteLength;
      if (size > limit) throw new Error(`文件超过 ${limit / 1024 / 1024} MB`);
      chunks.push(chunk);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  if (!size) throw new Error('素材内容为空');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, mime };
}

async function fetchAsset(value, source) {
  validateSource(source);
  let { bytes, mime } = await fetchBytes(value, MAX_ASSET_BYTES, assetUrl, type => !!MIME_EXTENSIONS[type]);
  if (source.spritesheet && mime === 'image/svg+xml') throw new Error('图集文件格式无效');
  if (mime !== 'image/svg+xml') {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
    try {
      let png;
      if (source.spritesheet) {
        png = await CanvaSprites.render(bitmap, source);
      } else if (bitmap.width !== source.width || bitmap.height !== source.height) {
        throw new Error('素材尺寸与版本信息不一致，已停止操作');
      }
      if (!source.spritesheet && mime === 'image/webp') {
        if (bitmap.width * bitmap.height > 32_000_000) throw new Error('图片超过 3200 万像素，无法转换');
        // 默认透明画布保留素材的透明区域。
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        png = await canvas.convertToBlob({ type: 'image/png' });
      }
      if (png) {
        if (png.size > MAX_ASSET_BYTES) throw new Error('转换后的 PNG 超过 25 MB');
        bytes = new Uint8Array(await png.arrayBuffer());
        mime = 'image/png';
      }
    } finally {
      bitmap.close();
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { dataUrl: `data:${mime};base64,${btoa(binary)}`, mime };
}

async function downloadFont(message) {
  const font = message.font;
  if (!font || !/^Y[a-zA-Z0-9_-]{10}$/.test(font.id) || !Number.isInteger(font.version) || font.version < 0 ||
      typeof font.style !== 'string' || !font.style.trim()) throw new Error('字体信息无效');
  const fontUrl = value => {
    const url = assetUrl(value);
    const path = decodeURIComponent(url.pathname);
    if (!/^font-public\.canva\.(cn|com)$/.test(url.hostname) || path.split('/')[1] !== font.id ||
        /\/(?:subsets?|script[-_]?subsets?)\//i.test(path)) throw new Error('字体文件地址无效');
    return url;
  };
  const { bytes } = await fetchBytes(message.url, 50 * 1024 * 1024, fontUrl);
  const signature = String.fromCharCode(...bytes.subarray(0, 4));
  const extension = ({ OTTO: 'otf', '\u0000\u0001\u0000\u0000': 'ttf', wOFF: 'woff', wOF2: 'woff2', ttcf: 'ttc' })[signature];
  if (bytes.length < 12 || !extension) throw new Error('该文件不是有效的字体文件');
  // 字体可超过消息数据容量，由下载 API 使用已验证的签名地址保存。
  const id = await chrome.downloads.download({ url: fontUrl(message.url).href,
    filename: safeFilename(message.name, extension), conflictAction: 'uniquify', saveAs: false });
  return { ok: true, id };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!['CANVA_ASSET_FETCH', 'CANVA_ASSET_DOWNLOAD', 'CANVA_FONT_DOWNLOAD'].includes(message?.type)) return false;
  if (!trustedSender(sender)) { sendResponse({ ok: false, error: '请求来源无效' }); return false; }
  (async () => {
    if (message.type === 'CANVA_FONT_DOWNLOAD') return downloadFont(message);
    const asset = await fetchAsset(message.url, message.source);
    if (message.type === 'CANVA_ASSET_FETCH') return { ok: true, ...asset };
    const id = await chrome.downloads.download({
      url: asset.dataUrl,
      filename: safeFilename(message.name, MIME_EXTENSIONS[asset.mime]),
      conflictAction: 'uniquify', saveAs: false
    });
    return { ok: true, id };
  })().then(sendResponse, error => sendResponse({ ok: false, error: error.message || '素材操作失败' }));
  return true;
});
