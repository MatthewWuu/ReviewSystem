# NutriReview

营养师审阅 AI 生成营养报告的在线平台（NutriOrion 期刊扩展版的人工评审部分）。

- **营养师**：用邀请码自助注册、登录，只看到分配给自己的报告。左边读报告，右边填评分问卷。可以选中报告里的一段文字写评论，草稿自动保存，提交后锁定。
- **管理员**：上传报告；邀请营养师；自动或手动分配（每份报告 N 人审）；看进度；管理问卷版本；导出 CSV/JSON。
- **营养师写报告**：管理员上传病例信息并分给营养师。营养师在左边看病例，在右边按统一模板写报告（Markdown，可切换预览），草稿自动保存。提交后这份报告自动进入报告库，来源记为"营养师"，作者是本人，之后和 AI 报告一起盲审。
- **盲审**：报告来源（AI 模型或营养师作者）存在单独的表里，只有管理员能读，营养师看不到。营养师写的报告不会分给作者本人。

## 演示模式

`web/demo.html` 是不连后端的演示版，有 1 个管理员和 5 个营养师账号，点一下就能以任一身份登录。

- **病例**：真实的 NHANES 2009–2012 参与者（公开数据），配我们之前 NutriOrion 研究里给营养师标注过的报告（2025-11 那一轮），共 8 份。另有 3 个病例留给营养师写报告：Dietitian D 和 E 各一个，第三个等管理员在 Writing 页分配。
- **审阅记录**：账号和预置的审阅、评论是编的。其中 5 份报告的评论指出了报告里真实存在的问题，例如服用华法林的病人被建议多吃绿叶菜。
- **保存**：所有操作只存在当前浏览器里，页面顶部的 "Reset demo" 可以恢复初始状态。
- **用途**：适合在问卷定稿前给合作者和营养师试用。

演示数据由 `tools/nutriorion_to_reports.py` 生成，输出在 `examples/nhanes_demo/`，`web/js/demo/real_cases.js` 是它的副本。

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
| `writing_cases` | 给营养师写报告用的病例信息和报告模板 | 被分到的营养师、管理员 |
| `writing_tasks` | 一行 = 一位营养师写一个病例；草稿、状态、有效用时、生成的报告 | 本人、管理员 |
| `writing_history` | 每次提交的报告原文快照 | 管理员 |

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

7. **营养师写报告**（Admin → Writing）：
   - **上传病例**：JSON 数组或 JSON Lines，每条有 `external_id`、`title`、`case_md`，可选 `template_md`（编辑框的初始文字）、`batch` 和 `case_group`（同一病人的几天填同一个值）。可以用下面的 `tools/sampling_to_writing_cases.py`（研究抽样）或 `tools/nutriorion_to_reports.py`（旧演示病例）生成。
   - **分配**：自动分配会把每个病例分给 N 位营养师（默认 1）。同一 `case_group` 的病例分给同一个人，其余按任务最少优先。只有勾选的营养师会拿到任务：把评估人取消勾选，写报告的人和评估人就分开了。也可以手动分配单个病例。
   - **模板里的提示**：模板里 `<!-- ... -->` 之间的文字是写作提示，提交时自动删掉，营养师可以不删。
   - **提交后**：营养师提交后，报告自动出现在 Reports 页，来源是 `dietitian · 姓名`，然后在 Assignments 里照常分配审阅，作者不会审到自己的报告。报告的标题沿用病例标题（如 "Case 004"），编号来自同一套随机编号，所以从编号看不出来源。
   - **模板**：模板要和 AI 报告用同一套标题和表格，否则审阅人能从格式认出来源。`nutriorion_to_reports.py` 生成的 AI 报告和写作模板是同一套：Priorities / Recommendations（Continue、Replace、Add 三张表）/ Summary for the patient。
   - **改稿**：管理员可以"Reopen"已提交的写作任务。生成的报告会撤回，前提是还没有人开始审它；提交过的原文都留在历史里。
   - **提醒营养师**：不要在报告里署名，也不要写资质或单位。管理员在 Writing → View 里能看到原文，提交后发现署名就 Reopen 让对方删掉。

## 从 NutriOrion 结果生成报告和病例

`tools/nutriorion_to_reports.py` 把 NHANES 病历和 NutriOrion 报告转成上传文件：

- **病例信息**：人口学信息、体检和化验、用药、前一天的 24 小时膳食回顾。
- **报告**：Priorities，Continue / Replace / Add 三张表，给病人的总结。
- **病例编号**：AI 报告和写作病例一起随机编号，`external_id` 带不透明的后缀，审阅人看不出来源。

```bash
srun -p h200hour --mem=4G -c 2 -t 00:10:00 python3 tools/nutriorion_to_reports.py \
  --records ../FIM-Agent/camera_ready/data/nhanes_patient_records.json \
  --reports ../FIM-Agent/data/pdf/reports/pdf_with_results.json \
  --review-ids 54273 53775 --write-ids 62019 --batch pilot --out out/pilot
```

- **输出**：`reports.jsonl` 在 Reports 页上传；`writing_cases.jsonl` 在 Writing 页上传。
- **`--reports` 的两种输入**：可以是 2025-11 标注轮的 PDF 报告列表，也可以是一个放 `result_<SEQN>.json` 的文件夹，例如 `camera_ready/results/rebuttal/nutriorion_gpt41`。
- **收入字段**：CIKM 病历里的 `income_to_poverty_ratio` 实际上是 NHANES 的家庭年收入分档代码 INDHHIN2，取值 1–15 和 77，不是收入贫困比。脚本按收入分档显示，比如 "$20,000–24,999"。

## 研究抽样病例（RD 写报告）

`tools/sampling_to_writing_cases.py` 把 2026-12-01 的抽样病例包（`observed_case_input_v1`，NHANES 自报中风病人）转成写作病例：一个病人的每一天是一个病例（`NO-P001_d1`、`NO-P001_d2`），两天用同一个 `case_group`。

```bash
srun -p h200hour --mem=4G -c 2 -t 00:10:00 \
  /local/scratch/jwu576/conda_envs/nutrireview-pdf/bin/python tools/sampling_to_writing_cases.py \
    --packets ../FIM-Agent/docs/nutriorion_sampling_2026-12-01/supporting/case_inputs \
    --role pilot --batch pilot --out out/pilot      # 4 人 × 2 天 = 8 个病例
# 正式：--role formal --batch formal --out out/formal  → 120 人 × 2 天 = 240 个病例
```

- **病例信息**：年龄（≥80 岁是 NHANES 顶码）、性别、族裔、教育、收入贫困比；身高体重 BMI；自报诊断；身体活动；处方药（没有剂量）；当天的 24 小时膳食回顾（时间、餐次、克数），全天营养素合计和 FPED 食物组。**没有化验值**。不含 SEQN。
- **模板**：按研究计划要求的 8 项内容：膳食评估、优先问题（1–3 个）、量化目标、替换建议、推荐的一天食谱、药物–营养注意事项、缺失数据和局限、随访。每节有 `<!-- -->` 写作提示。模板格式是提议稿，计划里写的是"待定"。AI 组的报告要用同一套标题。
- **输出**：`out/<batch>/writing_cases.jsonl`，加上前两个病例的 `preview_*.md`。`out/` 不进仓库（仓库是公开的）。
- **流程**：先上传 pilot 批，分给 3 位写报告的营养师（评估的 2 位不勾选），计时试点完成后再上传 formal 批。

## PDF 报告转换

报告是 PDF 的（例如营养师手写的方案），上传前先用 `tools/pdf_to_reports.py` 转成文字。这样营养师可以选中任意一句话评论，PDF 报告和 AI 报告也用同一套样式显示，不会因为版式暴露来源。

```bash
srun -p h200hour --mem=8G -c 2 -t 00:30:00 \
  /local/scratch/jwu576/conda_envs/nutrireview-pdf/bin/python tools/pdf_to_reports.py \
    pdfs/ --manifest pdfs/manifest.csv --source-type dietitian --batch pilot \
    --merge-with ai_reports.jsonl --out out/pilot
```

- **输入**：一个放 PDF 的文件夹。可选的 `manifest.csv` 按文件名对应每份 PDF 的 `external_id`、`source_type`、`source_label`、`author_email`、`author_name`、`case_md` 或 `case_file`（病例信息）。
- **输出**：`reports.jsonl` 直接在 Admin → Reports 上传；`conversion_report.csv` 列出每份的页数、字数、表格数和警告；`preview/` 里是每份转换后的文字，用来和原 PDF 对照抽查。
- **会自动处理的**：去掉每页重复的页眉页脚和页码；有边框线的表格转成表格；按字号识别标题；还原 "ﬁ" 这类合字。
- **盲审**：标题统一编号成 "Case 001"…。用 `--merge-with` 把 AI 报告一起传进来，会把所有报告混在一起随机编号，编号不会透露来源。脚本会标出可能暴露作者的内容：签名、"Prepared by"、RD/RDN 等学位、邮箱、电话、作者姓名，以及 AI 自我指称（"generated by"、"language model" 等）。被标出的报告要手工删改后再上传。PDF 文件里的作者等元数据只存进管理员可见的 `source.meta`，营养师看不到。
- **做不到的**：扫描件（图片 PDF）没有文字层，会被跳过并提示需要 OCR；没有边框线的表格会变成普通文字行（内容不丢，只是不成表格）；双栏排版可能顺序错乱。所以每批都要对照 `preview/` 抽查几份。
- **环境**：`/local/scratch/jwu576/conda_envs/nutrireview-pdf`（Python 3.11 + PyMuPDF 1.24.10，见 `tools/requirements.txt`）。测试：`python tools/test_pdf_to_reports.py`（同样要在计算节点上跑）。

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
- 营养师在网站外写好的报告（Word / PDF）：先用 `tools/pdf_to_reports.py` 转成文字，再由管理员上传。
- 研究计划里的评估方式（一组 8 份报告：4 组 × 2 天并排看、排序），目前网站是一份一份地审。
