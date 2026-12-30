# 邻舍生图逻辑补丁 / Linshe Image Pipeline Patch

> **重要：这不是普通 MOD，会修改邻舍宿主源码。**
> 本仓库包含宿主补丁 + 依赖宿主补丁的 `local.nai-prompt` MOD。
> 不支持直接丢进 Mod 工坊即插即用；安装前请先备份宿主和数据库。

适用基线：**邻舍 v5.1.0（commit `240b891`）**。
适配说明：补丁基于该基线生成；如果你的宿主已经改过这些文件，`git apply --check` 可能失败，需要手工合并或对比 `host-files/`。

## 仓库里有什么

```text
host-patch/
  linshe-image-pipeline-v5.1.0.patch   宿主源码补丁（git apply 可直接用）
host-files/                            完整改动文件（不想用 patch 时可逐个覆盖）
mods/local/local.nai-prompt/           配套 NAI 分角色提示词 MOD
docs/
  OVERVIEW.md                          功能总览与机制
  INSTALL.md                           安装、备份、回退、验证
```

**不包含**：数据库、API Key、聊天记录、图片、个人角色资料、日志、运行配置。

## 这一套改了什么

### 人物固定数据（不再每次猜）

- 人物属性：从人设/用户设置判定 `femboy` / `woman` / `man` / `girl` / `boy` 等
- 体型：`slender` / `petite` / `tall` / `muscular` / `curvy` / `chubby` / `narrow waist` / `wide hips` 等
- 新增缓存表：
  - `character_image_attrs`：人物属性 + 体型
  - `character_appearance`：人物形象自然文本 + 固定外貌标签
- 只有第一次或人设 `base_prompt` 改变时才重新生成；之后生图/立绘/服装直接读缓存
- 角色详情新增：「查看/修改生图属性」，可查看/修改自然文本、固定属性、固定标签、人物/体型
- 固定 `femboy` 时会清理冲突性别词；固定外貌标签不包含具体服装

### 提示词链路

- 按当前模型/协议选格式：NAI V4/V5 native/official 用 `base + character captions`；NAI V3 / relay / ComfyUI(Anima) 用扁平 tag
- 知识库注入修复：标签拆分匹配、compact 匹配、严格去重
- 标签转换：宿主扁平 / `local.nai-prompt` NAI 分角色
- 人数标签中性化：`1girl/1boy` → `1other`；`2girls/2boys` → `2others`
- 分角色模式不写人数标签，人数由 `characters` 数组表达
- NAI `char_captions` / `characterPrompts`；单人图走扁平减少等待；多人图才发 `char_captions`
- 标签顺序：画质 → 画师 → 人数 → 人物属性/体型/外貌 → 剩余场景标签
- 单人角色/场景 tagify 超时 12s；NAI 请求超时 90s；日志 `[imageSkill] NovelAI generation ...ms`

### 立绘

- 默认/场景立绘注入固定人物属性和固定形象参考；出图前补固定外貌标签
- 立绘生成器仍写自然语言描述，出图前统一转成 tag；NAI V4/V5 native/official 走 NAI 分角色规划，V3/relay/ComfyUI 走扁平 tag
- 场景立绘提示词：查看/编辑/保存/按此提示词重绘
- 待确认立绘任务不再把提示词和重绘按钮锁死；支持「查看待确认立绘」并自动弹对比
- 表情立绘管理（normal / emoji:*）：
  - 套用固定人物属性、体型、固定形象参考
  - 新增「重写提示词」
  - 以当前选中的场景立绘（默认/私服/居家/睡衣）的当前提示词为服装基准，照搬服装/发型/发色/瞳色/体型/饰品，只改表情和姿势
- 同步立绘展示窗口左上角新增「修改立绘/提示词」，自动打开当前槽位提示词

### 外观服装

- 角色详情 → 外观服装新增「服装提示词要求」
- 「查看提示词」查看完整发送给模型的提示词（不调用模型、不出图）
- 服装生成提示词注入固定人物属性和固定形象参考，并标注“外貌/体型固定，服装按本次场景设计”

### NSFW 上下文检测

- 每次私聊/群聊/主动/梦境配图前，用一个小模型调用判断最近对话是否需要成人向
- 需要：只在**正向全局提示词**最前面加 `nsfw`；NAI 分角色模式只加全局 `base`，不加单角色 caption
- 不需要：不加 `nsfw`
- **负向提示词始终不加 `nsfw`，也不改负向提示词**
- 判定只看最近用户/角色聊天，不把角色卡、人格、固定形象参考、世界书当判定材料
- 分类器 8s 超时，按上下文哈希缓存 200 条；失败才用关键词兜底

### 配套但独立的 MOD

以下两个是纯 MOD，不在本仓库重复打包，可单独安装：

- 回复后配图判定：https://github.com/skyyy231/linshe-image-judge
- 群聊共享与角色传话：https://github.com/skyyy231/linshe-chat-share

## 快速安装

> 先看 [docs/INSTALL.md](docs/INSTALL.md)。不要跳过备份。

1. 关闭邻舍服务，备份宿主目录和数据库。
2. 宿主版本应为 v5.1.0（`240b891`）。
3. 二选一：
   - `git apply --check host-patch/linshe-image-pipeline-v5.1.0.patch`
   - `git apply host-patch/linshe-image-pipeline-v5.1.0.patch`
   - 或把 `host-files/` 下文件按同样相对路径覆盖到宿主。
4. 把 `mods/local/local.nai-prompt/` 复制到邻舍的 `mods/local/`。
5. 启动服务，在 Mod 设置里启用 `local.nai-prompt` 并设置每日模型额度。
6. 刷新页面检查新入口。

**不要**把本仓库作为普通 Mod 包导入；它不是 `extension.json` 形式的独立扩展。

## 旧数据注意

- 新增表会在启动后自动创建，已有角色第一次使用时会生成固定人物缓存。
- 旧的角色场景立绘、表情立绘、服装描述不会自动改写：
  - 场景立绘：点「查看/编辑提示词」或「重新生成提示词」后重新保存/出图
  - 表情立绘：点「重写提示词」或「重新生成立绘」
  - 服装：点「重新生成」/「按默认生成其余三套」才使用新提示词
- 表情立绘会读取对应场景立绘当前的提示词；改完场景立绘后要重新重写表情立绘才会同步。
- 人物属性/体型是关键词判定 + 手动覆盖；关键词没覆盖到的冷门写法，用界面手动改。

## 风险与边界

- 修改宿主源码会影响原有行为；不同版本或已经有其他改动的宿主请先比对。
- 本仓库不包含任何账号、API Key、个人角色资料或数据库内容。
- 出图、标签转换、NSFW 判定、自然文本生成都要消耗你自己的 LLM / NovelAI 额度。
- NSFW 检测是“上下文判断 + 小模型”，不是内容安全审核；不要把结果当合规保证。
- 因版本差异/合并冲突造成的损失由使用者自行承担；请保留可回退备份。
