# AI 助手

电脑上的 AI 助手可以一步一步带你安装开发板：用哪根线、按哪个键、屏幕上会显示什么、
出错是什么意思。它在 Maskrom Studio 里做准备，由你在 Maskrom Studio 的窗口里开始。

English: [AI assistant](../ai-assistant.md)。对话示例：[第一次更新固件](ai-dialogue.md)。

## 打开

1. 在 Maskrom Studio 里使用简单模式。打开“设置”，在“AI 助手”下打开“允许 AI 助手协助”。
2. 复制那里显示的内容，大致如下，路径以你的电脑为准：

   ```json
   {
     "mcpServers": {
       "maskrom-studio": {
         "command": "/path/to/maskrom-studio",
         "args": ["/path/to/Maskrom Studio/ai/launcher.js", "mcp"],
         "env": { "ELECTRON_RUN_AS_NODE": "1", "NODE_OPTIONS": "" }
       }
     }
   }
   ```

3. 按下面的说明填入助手，然后重启助手。
4. 对它说：“请用 Maskrom Studio 帮我安装开发板。”
5. Maskrom Studio 会询问一次是否允许这个助手。如果是你刚刚启动的，点“允许”。

使用时 Maskrom Studio 要保持运行，一次只能连接一个助手。这段内容里没有密码。

### Claude Desktop

在 Settings 的 Developer 中点 Edit Config，会打开 `claude_desktop_config.json`，把内容粘贴进去。
如果文件里已经有 `mcpServers`，只加入 `maskrom-studio` 这一部分。

### Cursor

粘贴到用户文件夹下 `.cursor` 里的 `mcp.json`。

### Visual Studio Code

在命令面板运行“MCP: Open User Configuration”，粘贴后把 `mcpServers` 改成 `servers`。

其他能启动本地 MCP 服务的助手，也使用同样的命令、参数和变量。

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
