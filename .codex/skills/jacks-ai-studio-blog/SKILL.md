---
name: jacks-ai-studio-blog
description: Maintain and extend the Jack's AI Studio Hexo blog. Use when editing posts, translating Chinese/English versions, adding images, changing the jas-studio theme, troubleshooting Hexo generation, or preserving this blog's professional AI/data-infrastructure positioning and bilingual language-switching behavior.
---

# Jack's AI Studio Blog

Use this skill for work in the Hexo blog repository for **Jack's AI Studio**. Treat the site as a bilingual engineering notebook focused on AI systems, data infrastructure, database systems, agent infrastructure, and systems engineering.

For detailed rules and common pitfalls, read [references/blog-rules.md](references/blog-rules.md) before substantial edits.

## Core Workflow

1. Inspect the existing post, theme, and config before editing.
2. Preserve user changes in the dirty working tree; do not revert unrelated files.
3. For content work, keep the author's technical voice: experienced engineer, research-aware, precise, and practical.
4. For theme work, preserve the lightweight bilingual model: English is default; Chinese lives under `/zh/`.
5. Validate with Hexo generation and targeted `rg` checks before reporting done.

## Bilingual Rules

Use this model unless the user explicitly asks to redesign i18n:

- English posts:
  - `category: English`
  - `lang: en`
  - filename usually ends with `-en.md` when translating an existing Chinese post
  - `translation_url` points to the Chinese article URL
- Chinese posts:
  - `category: Chinese`
  - `lang: zh-CN`
  - `translation_url` points to the English article URL
- Use the same original `date` for translations, and set `updated` to the current edit date when materially updated.
- Do not use categories as the main language UX. The theme filters lists by language and exposes a language switch.

English translations should read like natural English technical writing, not literal Chinese-to-English conversion. Preserve technical accuracy, rewrite sentence structure when needed, and avoid generic AI-sounding prose.

## Content Standards

中文以《软件学报》《计算机学报》研究论文的论证严谨性为参照，保留工程师写个人博客时的判断、疑问和幽默。英文沿用同一证据标准，按英语习惯组织段落。不要照搬期刊的摘要、关键词、章节或被动语态。

1. 先读原稿。用一句话在草稿外写下作者想弄清的问题，标出值得保留的原话、例子和有争议的判断。校订时只改影响理解或准确性的地方。若改变立场或大幅删节，交稿时说明。
2. 按论点决定取舍。只在读者无法复核推论时补必要的定义、前提、证据或反例。区别论文结果、实现行为、假设场景和作者推断。核对原始出处及适用范围，缺证据时收窄结论或明确留疑。禁止杜撰亲历、对话、实验和引文。
3. 让作者出场。写清楚作者在哪一步不同意常见解释，依据是什么，什么情形下愿意改判。保留自然的自嘲或行话，笑点删去后论证仍须成立。不要定额安排第一人称、金句或玩笑。
4. 以自然段为基本单位。同一推理中的条件、动作与后果尽量连写，话题或观察角度变了再分段。少用连续设问、对仗和反复转折。避免逐句换行、用小标题代替衔接、用加粗指挥阅读。短句可用，勿按字数机械拼接。
5. 默认用朴素文本。比较多项同维数据才考虑表格，有顺序的操作可用列表。图应说明文字难交代的关系。代码保留可核查的实现细节，LaTeX 留给需要精确定义或推导的式子。概念并列、因果关系和普通数量直接写进句子。

交稿前依据 [复读与校验](references/blog-rules.md#editorial-review) 检查正文。以上是编辑判断，不要把检查项排成文章提纲。

## Image Rules

The repo uses Hexo `post_asset_folder: true`.

- For an original post, store images in `source/_posts/<post-slug>/`.
- In the same post, prefer:
  ```md
  {% asset_img image-name.png "Alt text" %}
  ```
- For an English translation with a different slug that reuses the Chinese article's image, prefer an absolute site path:
  ```md
  ![Alt text](/YYYY/MM/DD/original-post-slug/image-name.png)
  ```
- Avoid ad hoc shared image folders such as `source/_posts/images/` unless the site is intentionally redesigned for shared assets.
- Always verify generated HTML references the expected image path.

## Theme and Routing Rules

Current bilingual behavior depends on these files:

- `_config.yml`: English default; home/archive pagination disabled to avoid mixed-language pagination artifacts.
- `scripts/language-pages.js`: generates `/zh/`, `/zh/archives/`, `/zh/tags/`, and Chinese tag archives.
- `themes/jas-studio/layout/base.pug`: language switch and localized nav paths.
- `themes/jas-studio/layout/index.pug`, `archive.pug`, `tagcloud.pug`: language-filtered listing pages.
- `themes/jas-studio/layout/_widget/recent_posts.pug`, `_widget/tag.pug`: language-filtered sidebar widgets.
- `themes/jas-studio/layout/post.pug`: article-level translation link.
- `themes/jas-studio/layout/_partial/tag.pug`: language-aware article tag links.

When editing Pug templates:

- In templates that `extends base`, put executable JavaScript inside named blocks, not at the top level.
- Partial templates do not automatically inherit mixins; include helpers explicitly or render simple fields directly.
- Disable partial caching for language-sensitive widgets.
- Handle both Hexo Query objects and plain arrays (`toArray()` may or may not exist).

## Validation

Use the bundled Node runtime if the shell cannot find `node` or `npx`:

```powershell
C:\Users\Loaner\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe node_modules\hexo\bin\hexo clean
C:\Users\Loaner\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe node_modules\hexo\bin\hexo generate
```

For Chinese file reads in PowerShell, use UTF-8 explicitly:

```powershell
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Get-Content path\to\file.md -Raw -Encoding UTF8
```

After bilingual or image changes, check:

- English home/archive/topic pages do not show Chinese titles.
- `/zh/`, `/zh/archives/`, and `/zh/tags/` show Chinese content.
- Article language links point to the counterpart version.
- Reused images render from the intended generated path.
