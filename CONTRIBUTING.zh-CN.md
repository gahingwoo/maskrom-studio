# 参与进来

[English](CONTRIBUTING.md) | 简体中文

改对一句话和加一个新功能一样欢迎。发现哪一页写错了或没说清楚，直接点 GitHub 上的铅笔图标改就行。改代码一个晚上就够，大部分改动不需要板子。

## 下载并运行

需要 git 和 Node.js 22，Linux、Windows、macOS 都可以，磁盘约 1 GB。

```sh
git clone https://github.com/gahingwoo/maskrom-studio
cd maskrom-studio
npm ci          # 3 分钟
npm start       # 编译并打开应用
```

想用自己编译的版本写板子，还需要编译成 WebAssembly 的 rkdeveloptool。从我们的 CI 下载（用已登录的 [GitHub CLI](https://cli.github.com)）：

```sh
gh run download -R gahingwoo/maskrom-studio -n rkdeveloptool-wasm -D vendor/rkdeveloptool-wasm
```

要写 SD 卡和硬盘：先运行一次 `npm run writer`（macOS 需要 Xcode 命令行工具）。其他内容，包括 Windows 的 USB 辅助程序，见[编译](docs/dev/building.md)（英文）。

## 测试

```sh
npm run check   # 类型检查和单元测试，2 分钟；PR 跑的就是它
npm test        # 全部单元测试，需要上面的 WebAssembly 文件
```

只跑一个：`npx vitest run test/stage-layout.test.ts`。用模拟的板子跑整个应用：`npm run build && node scripts/run-e2e.mjs woa`（`--list` 列出全部；没有屏幕的机器在前面加 `xvfb-run -a`）。

## 在板子上试

写入会清掉应用在确认前列出的内容，先备份自己的文件。MaskROM 在芯片里，这里的任何操作都改不了它：出了问题，让板子重新进入 MaskROM，用[正式版](https://github.com/gahingwoo/maskrom-studio/releases/latest)再写一次就好。

## 提交 PR

Fork，建分支，`git commit -s`，推送，然后向 gahingwoo/maskrom-studio 的 `main` 开 PR。一个 PR 只做一件事；带着问题的草稿也可以。改了界面请附截图。说明有没有在板子上试过，“没有”也完全可以。

要通过的检查是 `contributor / check`，本身约 5 分钟，GitHub 繁忙时要多等一会儿。变红了，看那次运行的 summary，上面写着怎么办。第一次提 PR 还要等维护者点一下才开始检查。Windows 和 macOS 上的长测试由我们来启动。

`-s` 会加一行 Signed-off-by，意思是代码是你写的，或者你有权提交（[DCO](https://developercertificate.org/)）。忘了加？`git rebase --signoff origin/main`。提交的作者始终是你。

## 代码在哪里

| 想改什么 | 看哪里 |
| --- | --- |
| 中英文文字 | `src/renderer/messages.ts` |
| 页面或按钮 | `src/renderer/steps/` |
| 任务需要什么、清除什么、怎么说明 | `src/job/`（[说明](docs/dev/one-core.md)） |
| 某块板子支持什么 | `src/woa/boards.ts`、`src/maskrom/boards.ts` |
| 怎样通过 USB 写板子 | `src/maskrom/sequence.ts`、`src/woa/maskrom-regions.ts` |
| 板子上的 Windows 安装 | `src/woa/stage-layout.ts`、`src/woa/stage-scripts.ts` |
| 列出哪些磁盘 | `src/shared/targets.ts` |

各部分怎样配合：[overview](docs/dev/overview.md)（英文）。
