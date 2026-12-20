# Jack Studio 0.2.0

Obsidian 桌面插件，支持普通 Markdown、现有 Hexo 文章和独立 Vault 草稿。

## 从 0.1.0 升级

在第三方插件中停用 Jack Studio，将压缩包内 jack-studio 下的 main.js、manifest.json、styles.css 覆盖到原插件目录。保留 data.json 和原有密钥，重新启用。打开设置检查版本，点击「测试连接」可发一条不含文章的模型测试请求，按服务商规则计费。

## 直接打开已有文章

在博客仓库 Vault 中打开 `source/_posts/weft-whitepaper.zh.md`，或以 source 为 Vault 打开 `_posts/weft-whitepaper.zh.md`。点击底部 Jack Studio、标题栏笔图标或右键菜单。也能按 Ctrl+P 搜索 Jack Studio。普通 Markdown 无需 YAML 就可以审稿、修订和翻译。普通笔记的图片由 Obsidian 处理，预览和 PR 仅对博客稿件开放。英文译稿写入旁边的 <原文件名>-en.md。已存在的普通英文笔记不会被覆盖。

现有文章模式沿用文件名、发布日期和原始 YAML。翻译保留中文原文，构建时在临时工作树中补齐配对链接。已有译文不会自动跟随中文更新，提交前请核对清单中的中英文稿。仅支持默认日期永久链接和常规英文文件名的构建，允许文件名中含点。粘贴本地图片会写入同名资源目录并插入 Hexo asset_img 标签，Obsidian 可能显示标签文本，图片效果以 Hexo 预览为准。已有文章的预览和 PR 需配置当前文章所属的仓库根目录。文章修改会写入本地文件，构建时单独创建工作树，不要重复提交。

备份和草稿都是明文。请确保 .obsidian/ 和 40-Writing/ 被 Git 忽略，尤其在仓库本身作为 Vault 时。若 Vault 根为 source，建议改用仓库根目录或独立 Vault，避免 Hexo 发布 source 下的私人内容。检查历史已跟踪文件，忽略规则不能撤销已提交内容。

## 安装

1. 使用 Obsidian 桌面版 1.11.4 或更高版本。在一个测试 Vault 的 `.obsidian/plugins/` 下解压，确认文件是 `jack-studio/main.js`、`jack-studio/manifest.json` 和 `jack-studio/styles.css`，不要重复嵌套目录。自定义配置目录时替换 `.obsidian`。
2. 重启 Obsidian，在设置的第三方插件中启用 Jack Studio。粘贴和备份可离线使用。若还有其他自动处理剪贴板图片的插件，先暂停它们做首次测试。
3. 要预览，在 Vault 外准备博客仓库。已有本地 `source` 分支的仓库可直接使用。在仓库根目录用 Node.js 22 和 npm 安装依赖。首次克隆可执行

```sh
git clone --branch source https://github.com/wotchin/wotchin.github.io.git
cd wotchin.github.io
npm ci
```

4. 在插件设置中填写上述仓库的绝对路径。若 Obsidian 找不到命令，Windows 用 `where.exe node`、`where.exe git`、`where.exe gh` 查找可执行文件，macOS 用 `command -v node` 等。把完整路径填进对应设置，不加引号。仅提交 PR 需要 GitHub CLI，并需配置 Git 作者、推送权限和 `gh auth login`。仅使用可信仓库，构建会执行其脚本。
5. 如需 AI，填兼容 Chat Completions 的完整地址和模型 ID。默认地址为 `https://api.openai.com/v1/chat/completions`。输入服务提供方的 API Key，点击保存密钥。每个地址单独存储，插件的普通设置不保存 Key。不要把密钥放在 URL 里。也可填 `http://127.0.0.1:1234/v1/chat/completions` 等本机兼容地址。服务需支持非流式返回且正常结束时提供 `finish_reason=stop`。外部服务可能计费。

## 独立 Vault 中第一次试写

从左侧笔图标或命令面板运行“新建中文文章”，填中文标题和 `kv-cache-demo` 等短名。用小写英文、数字和单个连字符分词，末尾保留 `-en` 给译文。生成的日期按站点纽约时区计算，可在定稿时调整。

- 在 `40-Writing/Drafts/kv-cache-demo/article.md` 粘贴一张截图。确认 `assets/` 下出现带短名、时间戳和随机后缀的文件，编辑器中出现标准 Markdown 引用。把默认的“图片”改成有意义的说明。只接管受管稿件中的 PNG、JPEG、WebP、GIF 文件粘贴，网页图片 URL、拖拽和普通笔记继续由 Obsidian 处理。
- 点击文档标题栏的笔图标或从右键菜单进入 Jack Studio。也可在命令面板搜索。审稿先返回意见，点“根据意见生成修订稿”才会再请求一次。校对、优化和翻译直接给出候选稿。模型只收到当前标题与正文，含代码、注释和链接，根据意见修订时还会发回意见。不会主动联网查论文，重要结论需自行复核。
- 对照窗口左侧原稿、右侧候选稿。红绿标记按整行是否出现计算，移动和重复段落可能不标色。关闭即可放弃。应用前先把将被覆盖的原文写入 `40-Writing/Backups/<slug>/`，读回验证后才允许写入。新建译文不覆盖任何文件。当前稿件修改使用一次编辑事务，可以尝试 Ctrl/Cmd+Z。跨会话用“查看备份与恢复”，恢复前也保存快照。备份为本地明文，受 Vault 的同步策略影响，请定期自行清理。
- 从中文稿翻译，译文放在同目录 `article-en.md`。两篇使用同一份 `assets/`。修改中文后，旧译文会阻止发布，请关闭英文稿标签页再重新翻译并对照。译文引用顺序、路径或数量改变会被拒绝。翻译覆盖旧英文稿之前会备份。首次试用可先只预览中文。
- “Hexo 预览”从本地 `source` 的已提交版本创建临时工作树，导入当前稿和对应译文，生成 HTML，校验图片和双语链接。浏览器打开本机预览地址，点击语言切换看英文图。修改后重新运行预览即可。预览期间本机进程可访问构建出来的站点，运行“关闭本机预览”或卸载插件会关闭服务并尝试清理临时文件。异常退出可能遗留系统临时目录。
- “创建 GitHub PR”会确认要公开的文件，拉取远端 `source` 重新构建，在 `writing/...` 分支推送并向 `source` 创建 PR。只支持仓库 `wotchin/wotchin.github.io` 的标准 HTTPS 或 SSH origin。推送即公开，合并后才触发站点部署。请先核对实际稿件、链接、图片与 EXIF。若推送成功但 gh 失败，请按提示用已有分支手动开 PR。不会自动合并。

## 独立草稿导出规则

只支持 `![说明](assets/name.png)` 形式的本地图片。文件名支持英文、数字、点、横线和下划线。不要在稿件中使用私有双链、注释、HTML 图片、引用式图片或 Hexo 模板。代码示例尽量用独立围栏。插件不是完整 Markdown 解析器，复杂嵌套、跨行内联代码或特殊转义需手动核对。正文中的普通链接不会自动转换，发布前改成公开 URL。

只导出正文、标题、日期、语言、标签、可选 description 和 short_title 及实际引用的图片。自动设置分类、更新日期、译文链接和数学开关。中文图片使用 Hexo asset_img，英文指向同一中文永久路径。未引用的文件、笔记、私有属性、备份和配置目录不进入提交。每次交付使用独立工作树，避免切换当前分支。不要把 Vault 本身放入公开仓库。

## 验证

仓库根目录安装依赖后运行 `node --test tools/jack-studio/test.cjs`。测试使用模拟编辑器及模型响应，真实 Git 工作树、Hexo 构建和回环 HTTP 读取，不推送。可用环境变量 `JACK_TEST_REPO` 指定另一份已安装依赖且有本地 source 分支的仓库。
