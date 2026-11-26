# canva_downloader

在 Canva 可画侧栏复制、下载图片和可用完整字体文件的非官方 Chrome 扩展。当前版本 **1.1**。

## 功能

- **图片与插画**：复制或下载可用原图；受限素材可切换缩略图、水印图。
- **字体**：在字体的三个点菜单中选择「下载字体」，支持选择款式及 OTF、TTF、WOFF、WOFF2 格式。没有完整文件时不显示入口。
- **自动处理**：WebP 转 PNG，保留透明背景；支持矢量插画水印图合成。相框等特殊素材隐藏入口。
- **官网入口**：点击浏览器工具栏的可画图标，打开 [Canva 可画](https://www.canva.cn/)。

## 功能截图

| 普通免费素材 | 会员素材 | 字体下载 |
| --- | --- | --- |
| ![普通免费素材直接复制或下载原图](docs/screenshots/free-image.png) | ![切换缩略图、水印图并复制或下载](docs/screenshots/images.png) | ![字体的三个点菜单中显示下载字体](docs/screenshots/fonts-menu.jpg) |

## 安装

1. 下载 [最新源码](https://github.com/emmm1e3m/canva_downloader/archive/refs/heads/main.zip) 并解压。
2. 打开 `chrome://extensions`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择 `extension` 目录，刷新可画。

更新后，在扩展页点击重新加载，再刷新可画。[历史发布包](https://github.com/emmm1e3m/canva_downloader/releases)

## 使用说明

图片菜单显示当前导出尺寸；字体只提供完整文件，不把网页字体子集当完整字体。能否获取文件取决于当前账号及可画返回的可用版本，不移除水印。文件保存位置遵循 Chrome 下载设置。

扩展只在可画编辑器运行，不收集数据、不使用第三方服务器。图片最大 25 MB，字体最大 50 MB。中国站已现场验证，国际站尚未现场验证。

## 下一步方向

- 适配 Canva 国际版。
- 开发可安装到 Photoshop（PS）和 Illustrator（AI）的插件。

## 开发

无需安装依赖，使用 Node.js 执行测试：

```sh
node --test tests/*.test.cjs
```

源码位于 `extension/`。字体和素材接口为可画网页接口，页面变更时可能需要同步更新。
