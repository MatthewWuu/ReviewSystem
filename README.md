# NutriReview

营养师审阅 AI 生成营养报告的在线平台（NutriOrion 期刊扩展版的人工评审部分）。

- **营养师**：用邀请码自助注册、登录，只看到分配给自己的报告。左边读报告，右边填评分问卷。可以选中报告里的一段文字写评论，草稿自动保存，提交后锁定。
- **管理员**：上传报告；邀请营养师；自动或手动分配（每份报告 N 人审）；看进度；管理问卷版本；导出 CSV/JSON。
- **盲审**：报告来源（AI 模型或营养师作者）存在单独的表里，只有管理员能读，营养师看不到。营养师写的报告不会分给作者本人。

## 演示模式

`web/demo.html` 是不连后端的演示版：内置 8 份虚构病例（其中 3 份 AI 报告故意留了错误，2 份标为营养师撰写）、1 个管理员和 5 个营养师账号，点一下就能以任一身份登录。所有操作只保存在当前浏览器里，页面顶部的 "Reset demo" 可以恢复初始状态。适合在问卷定稿前给合作者和营养师试用。

## 架构

```
web/        静态网页（纯 HTML + ES modules，无需构建），部署到 GitHub Pages；demo.html 为演示版，js/demo/ 为演示数据
supabase/   schema.sql：表、行级权限（RLS）、注册校验、分配和提交函数
examples/   占位问卷 rubric_draft.json、合成示例报告 reports_sample.jsonl
dev/        本地测试：Postgres 上的权限测试、jsdom 上的页面测试
```

后端用 [Supabase](https://supabase.com) 托管，提供 Postgres、登录和自动生成的数据 API。权限全部由数据库里的行级权限（RLS）把关。网页用的 anon key 本来就设计成公开的，它只能做 RLS 允许的事。

### 数据表

| 表 | 内容 | 谁能读 |
|---|---|---|
| `allowed_users` | 受邀邮箱、角色、邀请码 | 管理员 |
| `profiles` | 已注册账号 | 本人、管理员 |
| `rubrics` | 问卷定义（JSON，带版本号） | 所有登录用户 |
| `reports` | 报告正文、病例信息、批次 | 被分配到的营养师、管理员 |
| `report_sources` | 报告来源（ai / dietitian）、模型名、作者邮箱 | 仅管理员 |
| `assignments` | 一行 = 一位营养师审一份报告；答案、状态、有效用时 | 本人、管理员 |
| `comments` | 针对某段文字的评论（含被引用原文） | 本人、管理员 |
| `review_history` | 每次提交的快照（重新打开后也保留旧版本） | 管理员 |

几个保护规则：
- 已经有人作答的问卷不能修改，要改就另存一个新版本；还没开始的分配可以一键切换到新版本。
- 已经有人作答的报告不能改正文。
- 已提交的审阅营养师自己不能再改，需要管理员"重新打开"。

## 一次性部署（约 20 分钟）

1. **建 Supabase 项目**：在 supabase.com 注册并新建一个项目（免费档即可），区域选 US East。
2. **建表**：打开项目的 SQL Editor，粘贴 `supabase/schema.sql` 的全部内容并运行。这个脚本可以重复运行。
3. **登录设置**（Authentication → Sign In / Providers → Email）：
   - 关掉 **Confirm email**。账号由邀请码把关，不需要邮件确认，这样不配邮件服务也能用。
   - 可选：在 Authentication → Emails → SMTP 里配置自己的发信服务（例如 Resend 免费档），这样"忘记密码"才能给营养师发邮件。Supabase 自带的发信只能发给项目成员，而且每小时限几封。
   - Authentication → URL Configuration：Site URL 填网站地址（第 5 步得到），供重置密码的链接跳回。
4. **填配置**：在 Project Settings → API Keys 里找到 Project URL 和 publishable key（旧版叫 `anon` `public` key），填进 `web/config.js`。**不要**把 secret / `service_role` key 或数据库密码放进网页或仓库。
5. **发布网页**：把仓库推到 GitHub，在 Settings → Pages 里选 GitHub Actions。仓库里的 `.github/workflows/pages.yml` 会把 `web/` 发布出去，地址是 `https://<用户名或组织>.github.io/<仓库名>/`。注意：私有仓库开 GitHub Pages 需要 GitHub Pro 或 Team（学生可通过 GitHub Education 免费拿到 Pro）。仓库里只有代码和本来就公开的 anon key，没有任何数据，所以公开仓库也可以。无论仓库公开与否，Pages 网站本身任何人都能打开，但不登录什么数据都看不到。
6. **第一个管理员**：在 SQL Editor 运行
   ```sql
   insert into allowed_users (email, role, display_name)
   values ('you@emory.edu', 'admin', 'Your Name')
   returning invite_code;
   ```
   打开网站，点 "First time? Create your account"，填这个邮箱、邀请码和新密码。之后其他管理员和营养师都可以在网页的 Admin → People 里邀请。

## 日常使用

1. **邀请营养师**：Admin → People → Invite，再点 "Copy invitation"，把复制的说明文字（含网址、邮箱、邀请码）发给对方。
2. **上传报告**：Admin → Reports，上传 JSON 数组或 JSON Lines 文件，格式见页面上的 "File format" 或 `examples/reports_sample.jsonl`。要点：
   - `external_id` 唯一且稳定。重复上传时已存在的 id 会被跳过，所以不会意外改动正在审的报告。
   - `title` 会给营养师看到，用中性的编号（如 "Case 017"），不要带模型名或作者。
   - `source.type` 填 `ai` 或 `dietitian`。营养师写的报告填 `author_email`，系统就不会把它分给作者本人。
   - 为了盲审，AI 报告和营养师报告最好用同一套 Markdown 模板，避免营养师从格式上认出来源。
3. **建问卷**：Admin → Rubrics，粘贴 JSON → "Check and preview" → "Save rubric" → "Make default"。格式见 `examples/rubric_draft.json`（**只是测试用的占位问卷**）和 `web/js/rubric.js` 顶部的注释。题型：
   - `scale`：整数量表，可设 `min_label` / `max_label`，`allow_na` 加 N/A 选项
   - `single`：单选
   - `multi`：多选
   - `text`：文本；`"multiline": false` 为单行
   - 任何题都可以加 `required`；加 `show_if` 表示只有前面某题选了特定选项时才出现
4. **分配**：Admin → Assignments → Automatic assignment，选问卷、每份几人（默认 2）、批次，点 Assign。规则依次是：总工作量最少 → 与这份报告已有评审者共同审过的最少（让 10 对评审组合均匀，方便算一致性）→ AI / 营养师报告比例均衡 → 随机。可以重复运行，只补不足的部分。也可以手动分配单份。
5. **看进度**：Admin → Progress，显示每人的未开始、进行中、已提交数量，以及中位有效用时。有效用时只算页面在前台且最近 2 分钟内有操作的时间。
6. **导出**：Admin → Export。
   - 宽表 CSV：一行一份审阅，一列一题，含报告来源
   - 长表 CSV：一行一个答案，方便 R / pandas
   - 评论 CSV
   - 完整 JSON：含问卷定义和每次提交的历史快照，用于归档

## 本地测试

不需要 Supabase 账号。要在计算节点上跑：h200 登录节点有 2 GB 内存上限，不在上面跑 Node 或 Postgres。测试环境 `/local/scratch/jwu576/conda_envs/nutrireview-dev` 里装有 postgresql 16 和 nodejs 20。

```bash
# 数据库：注册校验、权限、审阅流程、自动分配均衡（150 份 × 2 人的规模）
srun -p h200hour --mem=4G -c 2 -t 00:15:00 bash dev/run_sql_tests.sh
# 页面逻辑和页面渲染（jsdom + 模拟的 Supabase 客户端）
srun -p h200hour --mem=4G -c 2 -t 00:15:00 bash dev/run_js_tests.sh
```

本地预览网页：`cd web && python3 -m http.server 8000`（在自己电脑上），需要先填好 `config.js`。

## 还没做的

- 正式问卷：等定稿后在 Admin → Rubrics 里新建版本即可，不用改代码。
- 一致性统计（Krippendorff's α 等）：导出后在分析脚本里算。
- 营养师自己写报告的上传入口：目前由管理员统一上传。
