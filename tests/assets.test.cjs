const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const scope = { URL };
vm.runInNewContext(fs.readFileSync('extension/assets.js', 'utf8'), scope);
const { assetIn } = scope.CanvaAssets;
const mediaUrl = 'https://media-public.canva.cn/Mabcdefghij/2/thumbnail.png';

function card(label, url = mediaUrl, options = {}) {
  const image = { currentSrc: options.currentSrc || '', src: url, alt: options.alt || '星星' };
  return {
    closest: () => options.outside ? null : {},
    querySelectorAll: () => [{ getAttribute: () => label }],
    querySelector: () => options.noImage ? null : image
  };
}

test('识别照片和图片操作并提取媒体 ID 与版本', () => {
  for (const label of ['将手绘涂鸦装饰插画元素-星星照片添加到画布', '将Five Pointed Star图片添加到画布',
    'Add Five Pointed Star image to design', 'Add Star photo to page']) {
    const asset = assetIn(card(label));
    assert.equal(asset.id, 'Mabcdefghij');
    assert.equal(asset.version, 2);
    assert.equal(asset.name, '星星');
  }
});

test('模板相框地址缺少媒体 ID 时不创建图片操作', () => {
  assert.equal(assetIn(card('将Square Frame图片添加到画布', 'https://template.canva.cn/EAFabc/1/preview.png')), null);
});

test('按动作类型排除特殊素材，不按图片名字误杀 Frame', () => {
  for (const label of ['将Round star frame视觉稿添加到画布', '将Square相框添加到画布',
    '将Star模板添加到画布', '将Star音频添加到画布', '将Star视频添加到画布',
    'Add Star frame to design', 'Add Star mockup to design', 'Add Star video to page',
    'Add Star audio to design', 'Add Star template to design']) {
    assert.equal(assetIn(card(label)), null, label);
  }
  assert.ok(assetIn(card('将Square Frame图片添加到画布')));
  assert.ok(assetIn(card('Add Square Frame image to design')));
});

test('必须处于侧面板且存在图片与有效 HTTPS 媒体地址', () => {
  const label = '将Star图片添加到画布';
  assert.equal(assetIn(card(label, mediaUrl, { outside: true })), null);
  assert.equal(assetIn(card(label, mediaUrl, { noImage: true })), null);
  for (const url of ['not-a-url', 'http://media-public.canva.cn/Mabcdefghij/2/x.png',
    'https://media-public.canva.cn/Mshort/1/x.png',
    'https://media-public.canva.cn/Mabcdefghij/0/x.png',
    'https://media-public.canva.cn/Mabcdefghij/9007199254740992/x.png',
    'https://media-public.canva.cn/Mabcdefghij/1.5/x.png']) {
    assert.equal(assetIn(card(label, url)), null, url);
  }
});

test('使用 currentSrc，虚拟卡片改为非媒体地址后返回空', () => {
  const label = '将Star图片添加到画布';
  assert.equal(assetIn(card(label, 'invalid', { currentSrc: mediaUrl })).url, mediaUrl);
  assert.equal(assetIn(card(label, mediaUrl, { currentSrc: 'https://template.canva.cn/EAFabc/1/x.png' })), null);
});
