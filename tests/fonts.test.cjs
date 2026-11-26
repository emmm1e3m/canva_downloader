const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const uuid = '6b131f51-aaec-4a4b-b332-a70467d3dbf2';
const preview = value => `https://media.canva.cn/v2/font-render/uri:ifs%3A%2F%2FF%2F${value}?size=20`;
const asset = { name: '思源黑体', previewUrl: preview(uuid) };
const file = (format = 'OTF_CFF', url = 'https://font-public.canva.cn/YAFmnEdlx1o/33/font.otf') => ({ format, url });
const family = (overrides = {}) => ({ id: 'YAFmnEdlx1o', version: 33, name: asset.name, images: [{ url: preview(uuid) }],
  fonts: [{ style: 'REGULAR', styleName: 'Regular', files: [file()] }], ...overrides });
function harness(data, options = {}) {
  const requests = [];
  let onResources;
  const context = { URL, AbortSignal, location: { origin: 'https://www.canva.cn' }, fetch: async (url, config) => {
    requests.push({ url, config });
    if (options.failFirst && requests.length === 1) throw new Error('network failure');
    const payload = typeof data === 'function' ? data(new URL(url).searchParams) : data;
    return { ok: true, text: async () => `)]}',\n${JSON.stringify(payload)}` };
  }, PerformanceObserver: class {
    constructor(callback) { onResources = entries => callback({ getEntries: () => entries }); }
    observe() {}
  } };
  vm.runInNewContext(fs.readFileSync('extension/fonts.js', 'utf8'), context);
  return { ...context.CanvaFonts, requests, onResources };
}

test('同名字体通过预览 UUID 匹配，不能匹配时拒绝猜测', () => {
  const h = harness();
  const target = family();
  const other = family({ id: 'Yabcdefghij', images: [{ url: preview('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') }] });
  assert.equal(h.selectFamily({ fontFamilies: [other, target] }, asset), target);
  assert.equal(h.selectFamily({ fontFamilies: [other] }, asset), null);
  assert.equal(h.selectFamily({ fontFamilies: [target] }, { name: asset.name, previewUrl: 'no-uuid' }), target);
  assert.equal(h.selectFamily({ fontFamilies: [target, other] }, { name: asset.name, previewUrl: 'no-uuid' }), null);
});

test('仅返回完整字体文件，排除子集、拒绝地址与非字体资源域', async () => {
  const files = [file('WOFF2', 'https://font-public.canva.cn/font.woff2'), file(),
    file('TTF', 'https://font-public.canva.com/font.ttf'),
    file('OTF', 'https://font-public.canva.cn/subsets/font.otf'),
    { ...file(), urlDenied: true }, { ...file(), scriptSubset: true },
    file('TTF', 'https://evil.example/font.ttf'), file('UNKNOWN'),
    file('OTF', 'https://font-public.canva.cn.evil.example/font.otf')];
  const h = harness({ fontFamilies: [family({ fonts: [
    { style: 'BOLD', files: [file()] },
    { style: 'REGULAR', styleName: 'Regular', files, subsettedFiles: [file('TTF', 'https://font-public.canva.cn/hidden.ttf')] }
  ] })] });
  const result = await h.resolve(asset);
  assert.equal(result.styles[0].style, 'REGULAR');
  assert.deepEqual(Array.from(result.styles[0].files, item => item.label), ['OTF', 'TTF', 'WOFF2']);
  assert.equal(result.styles[0].files[0].font.id, 'YAFmnEdlx1o');
  assert.equal(result.styles[0].files[0].font.version, 33);
  assert.equal(result.styles[0].files[0].name, '思源黑体-Regular.otf');
  const url = new URL(h.requests[0].url);
  assert.equal(url.searchParams.get('query'), asset.name);
  assert.equal(url.searchParams.get('includeHanyiFonts'), '');
  assert.equal(url.searchParams.getAll('projection').length, 4);
  assert.equal(h.requests[0].config.credentials, 'same-origin');
});

test('按 URL 后缀显示字体格式，无完整文件返回空', async () => {
  const h = harness({ fontFamilies: [family({ fonts: [{ style: 'REGULAR', files: [file('OTF', 'https://font-public.canva.cn/font.ttf')] }] })] });
  assert.equal((await h.resolve(asset)).styles[0].files[0].label, 'TTF');
  assert.equal(await harness({ fontFamilies: [family({ fonts: [{ style: 'REGULAR', files: [], subsettedFiles: [file()] }] })] }).resolve(asset), null);
});

test('同一字体并行请求和签名 URL 变化复用同一个查询结果', async () => {
  const h = harness({ fontFamilies: [family()] });
  const first = h.resolve(asset);
  const second = h.resolve({ ...asset, previewUrl: `${asset.previewUrl}&signature=changed` });
  assert.equal(first, second);
  const results = await Promise.all([first, second]);
  assert.equal(results[0], results[1]);
  assert.equal(await h.resolve(asset), results[0]);
  assert.equal(h.requests.length, 1);
});

test('明确无文件的结果也缓存，网络失败可重新查询', async () => {
  const empty = harness({ fontFamilies: [] });
  assert.equal(await empty.resolve(asset), null);
  assert.equal(await empty.resolve(asset), null);
  assert.equal(empty.requests.length, 1);
  const retry = harness({ fontFamilies: [family()] }, { failFirst: true });
  await assert.rejects(retry.resolve(asset), /network failure/);
  assert.ok(await retry.resolve(asset));
  assert.equal(retry.requests.length, 2);
});

test('接口格式异常不作为明确空结果缓存', async () => {
  const h = harness({ unexpected: true });
  await assert.rejects(h.resolve(asset), /字体加载失败/);
  await assert.rejects(h.resolve(asset), /字体加载失败/);
  assert.equal(h.requests.length, 2);
});

test('自动纳入可画原生搜索新启用的目录，忽略站外、插件自身和关闭的选项', async () => {
  const h = harness(params => ({ fontFamilies: params.has('includeNewCatalogFonts') ? [family()] : [] }));
  assert.equal(await h.resolve(asset), null);
  const resource = (origin, params) => ({ initiatorType: 'xmlhttprequest', name: `${origin}/_ajax/search/fontFamily?projection=FAMILY_METADATA&${params}` });
  h.onResources([
    resource('https://other.example', 'includeExternalFonts'),
    resource('https://www.canva.cn', 'projection=FONT_FILES&includeOwnFonts'),
    resource('https://www.canva.cn', 'query=原生搜索词&includeNewCatalogFonts&includeDisabledFonts=false')
  ]);
  assert.equal((await h.resolve(asset)).id, family().id);
  const params = new URL(h.requests[1].url).searchParams;
  assert.equal(params.get('query'), asset.name);
  for (const flag of ['includeExternalFonts', 'includeOwnFonts', 'includeDisabledFonts']) assert.equal(params.has(flag), false);
});

test('沿后端游标翻页，通过预览 UUID 匹配并在找到后停止', async () => {
  const other = family({ id: 'Yabcdefghij', images: [{ url: preview('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') }] });
  const h = harness(params => params.get('continuation') === 'page-2'
    ? { fontFamilies: [family()], continuation: 'page-3' }
    : { fontFamilies: [other], continuation: 'page-2' });
  assert.equal((await h.resolve(asset)).id, family().id);
  assert.deepEqual(h.requests.map(r => new URL(r.url).searchParams.get('continuation')), [null, 'page-2']);
  assert.equal(h.requests[0].config.signal, h.requests[1].config.signal);
  const byName = harness(params => params.has('continuation')
    ? { fontFamilies: [family()] }
    : { fontFamilies: [other], continuation: 'page-2' });
  assert.equal(await byName.resolve({ ...asset, previewUrl: 'no-uuid' }), null);
});

test('重复游标时终止查询，打开菜单可重试', async () => {
  const h = harness({ fontFamilies: [], continuation: 'repeated' });
  await assert.rejects(h.resolve(asset), /字体加载失败/);
  await assert.rejects(h.resolve(asset), /字体加载失败/);
  assert.equal(h.requests.length, 4);
});

test('字体家族版本 0 可以匹配并保留到下载信息', async () => {
  const target = family({ version: 0 });
  const h = harness({ fontFamilies: [target] });
  assert.equal(h.selectFamily({ fontFamilies: [target] }, asset), target);
  const result = await h.resolve(asset);
  assert.equal(result.version, 0);
  assert.equal(result.styles[0].files[0].font.version, 0);
});

test('识别字体列表项并要求字体预览和原生选择按钮', () => {
  const h = harness();
  const row = { querySelector: selector => selector.startsWith('img') ? { src: asset.previewUrl, alt: asset.name } : {} };
  assert.equal(h.fontIn(row).kind, 'font');
  assert.equal(h.fontIn(row).name, asset.name);
  assert.equal(h.fontIn({ querySelector: () => null }), null);
});
