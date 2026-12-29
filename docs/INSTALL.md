# 安装、备份与回退

## 0. 先确认

- 目标宿主版本：**邻舍 v5.1.0，commit `240b891`**
- 这是**宿主源码补丁**，不是普通 MOD
- 安装前关闭邻舍服务
- 安装前备份宿主目录和数据库；不要只复制运行中的 SQLite 单文件
- 本仓库不含 API Key、数据库、日志、图片

## 1. 备份

至少保留：

```text
完整宿主目录（含 agent-core / web-ui / mods）
agent-core/data 下数据库与向量数据
你自己的配置/API Key 设置
```

建议先备份到一个独立目录，确认可以回退后再继续。

## 2. 应用宿主补丁

在宿主根目录执行：

```powershell
git apply --check host-patch\linshe-image-pipeline-v5.1.0.patch
git apply host-patch\linshe-image-pipeline-v5.1.0.patch
```

如果 `--check` 失败：

1. 不要再强行覆盖；
2. 对照 `host-files/` 与你的宿主同名文件手工合并；
3. 注意 `agent-core/src/services/groupChatEngine.js`、`imageSkill.js`、`routes/characters.js` 等共享文件可能包含其他本地改动。

**不用 patch 的替代方式**：把 `host-files/` 下所有文件按相同相对路径复制到宿主，覆盖同名文件。覆盖前确认你接受该文件被替换。

需要覆盖/新增的宿主文件见仓库 `host-files/`；新增服务文件包括：

```text
agent-core/src/services/characterPersonTags.js
agent-core/src/services/characterAppearance.js
agent-core/src/services/imagePromptTagifier.js
agent-core/src/services/nsfwPromptContext.js
```

## 3. 安装 NAI 分角色 MOD

把：

```text
mods/local/local.nai-prompt/
```

复制到宿主的：

```text
<宿主根目录>/mods/local/local.nai-prompt/
```

启动后：

1. 打开 Mod 管理；
2. 启用 `local.nai-prompt`；
3. 设置每日模型额度（建议 500，实际按自己的费用承受）；
4. 确认 errors=0、provides 包含 `image.promptPlan`。

`local.nai-prompt` 依赖本仓库宿主补丁；单独安装到未打补丁的宿主不会生效。

## 4. 可选 MOD

这两个是独立 MOD，不在本仓库内：

- `local.image-judge`：https://github.com/skyyy231/linshe-image-judge
- `local.chat-share`：https://github.com/skyyy231/linshe-chat-share

说明：`local.chat-share` 的让角色 A 发图走的是私聊配图队列；`local.image-judge` 也走同一宿主配图入口，所以本仓库的固定人物数据和 NSFW 判定会自动覆盖。

## 5. 启动与验证

1. 启动邻舍（主控 3099 / 网页 5173 / 向量 8765）。
2. 刷新网页。
3. 打开角色详情 → 人设下方应出现「查看/修改生图属性」。
4. 生成一次角色属性缓存；之后重新生成一张配图，查看日志 `[imageSkill] NovelAI generation ...ms`。
5. 打开角色形象，确认「查看/编辑提示词」可用。
6. 打开外观服装，确认「服装提示词要求」和「查看提示词」可用。
7. 私聊/群聊配图前看日志 `[nsfwPrompt] 上下文判定：需要 NSFW / 正常`。
8. 如果使用 NAI 分角色，确认 Mod 日志里出现 `image.promptPlan` 相关调用，而不是每次 fallback。

## 6. 旧数据迁移

不会自动改写：

- 旧的场景立绘提示词
- 旧的表情立绘提示词
- 旧的服装描述

处理方式：

- 场景立绘：角色详情 → 角色形象 → 查看/编辑提示词，或用「重新生成提示词」后重出
- 表情立绘：立绘管理 → 槽位详情 →「重写提示词」；全部重做则「重新生成立绘」
- 服装：外观服装 →「重新生成」或「按默认生成其余三套」

新增表首次使用会自动建立。固定属性缓存需要首次生成一次。

## 7. 回退

1. 停服务；
2. 用备份恢复宿主目录和数据库；
3. 如果只删除了 MOD，宿主补丁仍在的话不要单独当作完整回退；
4. 恢复后启动服务，确认端口和页面。

## 8. 常见问题

### `git apply --check` 失败

宿主版本不同或已有其他改动。先用 `host-files/` 与当前文件做差异，逐文件合并；不要直接覆盖导致别人的改动丢失。

### 固定属性不对

人设关键词没覆盖到，或角色卡写法特殊。用「查看/修改生图属性」手动保存；之后人设改动会重新生成覆盖。

### 表情立绘还是旧衣服

点槽位「重写提示词」或「重新生成立绘」。它会读取对应场景立绘的当前提示词；如果场景立绘本身还没改，先改场景立绘。

### 配图还是太正经 / 太涩

- 先看 `[nsfwPrompt]` 日志是否判定正确；
- NSFW 只在判定为需要时加正向 `nsfw`，不会往负向加；
- 确认 `private.image` 模型路由和额度可用；
- 如果判定模型不可用，会退回关键词匹配。
