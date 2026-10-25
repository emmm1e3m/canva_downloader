const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const scope = { URL };
vm.runInNewContext(fs.readFileSync('extension/original.js', 'utf8'), scope);
const asset = { id: 'MAET60OYts0', version: 1, name: '星星' };
const file = (quality, width, height, extra = {}) => ({ quality, width, height, url: `https://media.canva.cn/${quality}.png`, ...extra });
const data = files => ({ id: asset.id, bundle: { version: 1, dimensions: { A: 3094, B: 3055 }, files } });
const select = files => scope.CanvaOriginal.selectSources(data(files), asset);

test('免费素材选原尺寸 PRINT，不将较小 SCREEN 当原图', () => {
  const result = select([file('SCREEN_3X', 2400, 2370), file('PRINT', 3094, 3055)]);
  assert.equal(result.length, 1);
  assert.equal(result[0].source.variant, 'original');
  assert.equal(result[0].source.quality, 'PRINT');
  assert.equal(result[0].source.sourceWidth, 3094);
});

test('会员素材提供明确的缩略图和带水印原尺寸选项，过滤被拒绝的无水印文件', () => {
  const result = select([
    file('THUMBNAIL', 200, 197), file('PRINT', 3094, 3055, { urlDenied: true }),
    file('SCREEN', 800, 790, { watermarked: true }), file('SCREEN_3X', 3094, 3055, { watermarked: true })
  ]);
  assert.deepEqual(Array.from(result, item => item.source.variant), ['thumbnail', 'watermarked']);
  assert.equal(result[1].source.watermarked, true);
  assert.equal(result[1].source.width, 3094);
  assert.equal(result[1].source.height, 3055);
});

test('水印文件尺寸不足时保留实际尺寸，缩水 PRINT 不作为原图', () => {
  const result = select([file('PRINT', 2000, 1975), file('SCREEN_3X', 2400, 2370, { watermarked: true })]);
  assert.equal(result.length, 1);
  assert.equal(result[0].source.variant, 'watermarked');
  assert.equal(result[0].source.width, 2400);
  assert.equal(result[0].source.height, 2370);
});

test('矢量素材的水印图集保留合成元数据，缺少元数据时不可选择', () => {
  const metadata = { spritesWide: 8, spritesHigh: 1, layers: [
    { type: 'BACKGROUND_A' }, { type: 'RECOLORABLE', color: 'rgb(0, 0, 0)' }
  ] };
  const payload = data([file('SCREEN_3X', 2400, 2400, { spritesheet: true, watermarked: true })]);
  payload.bundle.type = 'VECTOR';
  payload.bundle.spritesheetMetadata = metadata;
  const result = scope.CanvaOriginal.selectSources(payload, asset);
  assert.equal(result.length, 1);
  assert.equal(result[0].source.variant, 'watermarked');
  assert.equal(result[0].source.width, 2400);
  assert.equal(result[0].source.height, 2400);
  assert.equal(result[0].source.spritesheet, metadata);
  delete payload.bundle.spritesheetMetadata;
  assert.equal(scope.CanvaOriginal.selectSources(payload, asset).length, 0);
});

test('相框和文字占位符不作为独立图片导出', () => {
  for (const kind of ['photoholder', 'textholder']) {
    const payload = data([file('PRINT', 3094, 3055)]);
    payload.bundle[kind] = true;
    assert.throws(() => scope.CanvaOriginal.selectSources(payload, asset), /不支持/);
  }
});

test('免费原图优先完整文件，不选择图集', () => {
  const payload = data([
    file('ORIGINAL', 3094, 3055, { spritesheet: true }),
    file('PRINT', 3094, 3055),
    file('SCREEN', 800, 790, { spritesheet: true, watermarked: true })
  ]);
  payload.bundle.spritesheetMetadata = { spritesWide: 2, spritesHigh: 1, layers: [{ type: 'BACKGROUND_A' }] };
  const result = scope.CanvaOriginal.selectSources(payload, asset);
  assert.equal(result.length, 1);
  assert.equal(result[0].source.variant, 'original');
  assert.equal(result[0].source.quality, 'PRINT');
  assert.equal(result[0].source.spritesheet, undefined);
});

test('素材 ID 或版本不符时停止', () => {
  assert.throws(() => scope.CanvaOriginal.selectSources({ ...data([]), id: 'MAEvTjVCWWQ' }, asset), /版本/);
  assert.throws(() => scope.CanvaOriginal.selectSources(data([]), { ...asset, version: 2 }), /版本/);
});

test('后端缺少可用链接时不退回 DOM 缩略图，拒绝站外链接', () => {
  assert.equal(select([file('ORIGINAL', 3094, 3055, { urlDenied: true })]).length, 0);
  assert.throws(() => select([file('PRINT', 3094, 3055, { url: 'https://example.com/x.png' })]), /不支持/);
});
