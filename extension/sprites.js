(() => {
  async function render(bitmap, source) {
    const { width, height, spritesheet } = source;
    const { spritesWide, spritesHigh, layers } = spritesheet || {};
    if (!Number.isInteger(spritesWide) || !Number.isInteger(spritesHigh) || spritesWide < 1 || spritesHigh < 1 ||
        !Array.isArray(layers) || !layers.length || layers.length > spritesWide * spritesHigh ||
        bitmap.width !== width * spritesWide || bitmap.height !== height * spritesHigh) throw new Error('图片数据不完整');
    if (width * height > 32000000 || bitmap.width * bitmap.height > 64000000) throw new Error('图片过大，暂时无法处理');
    const output = new OffscreenCanvas(width, height);
    const tile = new OffscreenCanvas(width, height);
    const context = output.getContext('2d');
    const paint = tile.getContext('2d', { willReadFrequently: true });
    const colors = { BACKGROUND_R: '#ff0000', BACKGROUND_G: '#00ff00', BACKGROUND_B: '#0000ff' };
    const drawTile = index => {
      paint.globalCompositeOperation = 'copy';
      paint.drawImage(bitmap, (index % spritesWide) * width, Math.floor(index / spritesWide) * height, width, height, 0, 0, width, height);
    };
    try {
      // 与可画的精灵图渲染一致：颜色遮罩相加，最后应用原始透明通道。
      // 水印已包含在后端遮罩中，合成时一并保留。
      context.globalCompositeOperation = 'lighter';
      for (const [index, layer] of layers.entries()) {
        if (layer.type === 'BACKGROUND_A') continue;
        const color = layer.type === 'RECOLORABLE' ? layer.color : colors[layer.type];
        if (!color) throw new Error('暂不支持此插画');
        drawTile(index);
        paint.globalCompositeOperation = 'multiply';
        paint.fillStyle = color;
        paint.fillRect(0, 0, width, height);
        context.drawImage(tile, 0, 0);
      }
      const alphaIndex = layers.findIndex(layer => layer.type === 'BACKGROUND_A');
      if (alphaIndex >= 0) {
        drawTile(alphaIndex);
        const alpha = paint.getImageData(0, 0, width, height);
        for (let i = 0; i < alpha.data.length; i += 4) alpha.data[i + 3] = alpha.data[i];
        paint.putImageData(alpha, 0, 0);
        context.globalCompositeOperation = 'destination-in';
        context.drawImage(tile, 0, 0);
      }
      return await output.convertToBlob({ type: 'image/png' });
    } finally { output.width = output.height = tile.width = tile.height = 0; }
  }
  globalThis.CanvaSprites = { render };
})();
