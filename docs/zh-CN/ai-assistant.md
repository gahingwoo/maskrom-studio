# AI 助手

电脑上的 AI 助手可以一步一步带你安装开发板：用哪根线、按哪个键、屏幕上会显示什么、
出错是什么意思。它在 Maskrom Studio 里做准备，由你在 Maskrom Studio 的窗口里开始。

English: [AI assistant](../ai-assistant.md)。

## 打开

1. 在 Maskrom Studio 里使用简单模式。打开“设置”，在“AI 助手”下打开“允许 AI 助手协助”。
2. 点你的助手对应的按钮（Claude Desktop、ChatGPT、Cursor），然后完全退出那个程序再重新打开。
   Claude Code 和 Visual Studio Code：复制那里显示的命令，在终端里运行。
3. 对它说：“请用 Maskrom Studio 帮我安装开发板。”
4. Maskrom Studio 会询问一次是否允许这个助手。如果是你刚刚启动的，点“允许”。

使用时 Maskrom Studio 要保持运行，一次只能连接一个助手。

ChatGPT 指桌面版，以及共用同一份设置的 Codex。请使用在这台电脑上运行的对话。浏览器里的
ChatGPT 无法添加：它只能连接互联网上的服务，而 Maskrom Studio 不对网络开放。

添加时只改动那个程序设置里的 `maskrom-studio` 条目，并在旁边保留一份副本。其他能启动本地
MCP 服务的助手，使用“其他助手”下面的内容，其中没有密码。

## 你会看到什么

- 助手连接期间，窗口顶部有一条提示：它自称的名字、“它做了什么”和“停止助手”。
- 写入之前有一个窗口：开发板、存储和容量、会被清除的内容。看清楚后勾选方框，再点“开始”或“不开始”。
- 进度和平时一样。关闭助手后，正在进行的写入会继续，只有你能停止。

## 请注意

- 不管聊天里怎么说，以这个窗口为准。
- 连接开发板时，不要让助手控制屏幕或鼠标，否则它可以替你点击。
- 文件由你在 Maskrom Studio 里选择。助手只得到文件名，看不到你的文件夹。
- 助手读到的内容会发给提供助手的公司：开发板、版本、文件和硬盘的名称、日志。
  应用能识别的用户名、文件夹和序列号会先去掉。

## 命令行

“设置”里显示了一个小程序的路径，功能相同：

```
maskrom-studio status
maskrom-studio plan tspi3m upgrade
maskrom-studio request tspi3m upgrade
```

回答是 JSON。`request` 会等你在应用里点击。
