# HarmonyOS Sans SC（鸿蒙黑体）

界面全局字体，2026-09-30 替换原来打包的苹方（PingFang SC）。选型过程见
`specs/002-inventory/prototypes/font-compare.html`。

| 项 | 内容 |
|---|---|
| 字体 | HarmonyOS Sans SC（简体中文） |
| 版本 | 2.400（字体元数据 `Version 2.400`） |
| 版权 | Copyright 2021-2025 Huawei Device Co., Ltd. All Rights Reserved.（字体元数据） |
| 下载来源 | 华为开发者官方包：<https://developer.huawei.com/images/download/next/HarmonyOS-Sans.zip>（2026-09-30 下载） |
| 嵌入许可位 | OS/2 `fsType = 8`（允许嵌入） |
| 打包的字重 | Regular 400 / Medium 500 / Semibold 600 / Bold 700 |
| 处理 | 从官方 TTF 原样转成 woff2（fontTools），**未裁剪字库**，字形与度量不改 |

## 授权

官方压缩包里**没有附带许可协议文件**。HarmonyOS Sans 的《字体软件许可协议》发布在华为开发者网站的设计资源页面，
随软件分发前应以官网协议原文为准确认使用范围，并按协议要求附上许可声明。

## 更新字体时

1. 从上面的官方地址下载新版压缩包；
2. 取 `HarmonyOS Sans/HarmonyOS_SansSC/` 下的 Regular / Medium / Semibold / Bold 四个 TTF；
3. 用 fontTools 转成 woff2（`TTFont(path); font.flavor = 'woff2'; font.save(...)`），文件名保持
   `HarmonyOSSansSC-<字重>.woff2`，`src/styles/app-typography.css` 的 `@font-face` 就不用改；
4. 更新本文件里的版本号与下载日期。
