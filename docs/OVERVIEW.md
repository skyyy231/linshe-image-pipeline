# 功能与机制总览

## 1. 数据流

```text
角色卡 base_prompt / short_prompt
  ├─ 人物属性/体型规则 → character_image_attrs
  └─ LLM 写自然文本 → LLM 抽标签 → character_appearance
        ↓
人物固定数据（人物属性 + 体型 + 固定外貌标签 + 自然文本）
        ↓
配图 / 场景立绘 / 表情立绘 / 服装生成
```

固定数据只在以下时机生成：

- 第一次使用
- 人设 `base_prompt` 真正变化
- 界面手动保存/重新生成

生图时不重新扫描人物卡；每次只读缓存。

## 2. 配图标签链路

1. 角色固定数据注入画面描述与标签 hints
2. A：知识库注入（标签拆分、compact 匹配、严格去重）
3. B：标签转换
   - 宿主扁平：`tagifyImagePrompt()`
   - NAI 分角色：`local.nai-prompt` 的 `image.promptPlan`
4. C：最终提示词组装
   - NAI 顺序：质量 → 画师 → 主体标签
   - NAI 分角色：`characterPrompts` + `v4_prompt.caption.char_captions`
   - 单人图走扁平；多人图才发 `char_captions`
5. 出图前可选：NSFW 上下文检测
   - 只在需要时向正向全局加 `nsfw`
   - 不改负向提示词

## 3. 人数/性别规则

- 扁平标签：人数使用 `1other` / `2others` / `multiple others`
- 不再使用 `1girl` / `1boy` / `2girls` / `2boys` 这类性别限定人数标签
- 性别/类型单独写：`girl` / `boy` / `woman` / `man` / `femboy` / `tomboy` 等
- 分角色模式：不写任何人数标签，人数由 `characters` 数组表达
- 固定 `femboy` 时清理 `man` / `boy` / `male` / `woman` / `girl` / `female` 等冲突属性

## 4. 立绘

### 场景立绘

- 默认/私服/居家/睡衣四套场景
- 生成提示词注入固定属性和自然文本；出图前补固定外貌标签
- 提示词可查看/编辑/保存；支持按编辑后的提示词重绘
- `pending_confirm` 任务有专门的对比入口，不再锁死提示词和重绘入口

### 表情立绘

- `normal` + `emoji:*`
- 使用固定人物属性、体型、形象参考
- 选中的场景（默认/私服/居家/睡衣）会从对应场景立绘的当前提示词复制服装/发型/发色/瞳色/体型/饰品
- 只允许改变表情、姿势、手部动作
- 槽位有「重写提示词」「重新生成」「微调提示词」

## 5. 外观服装

- 服装提示词要求：本次生成参数，不落库
- 查看提示词：只构建完整模型输入，不调用模型
- 固定人物属性/形象参考会注入默认外观基准
- 服装描述作为参考，不把某一套具体服装强行写进固定外貌标签

## 6. NSFW 上下文检测

- 判定输入：最近用户/角色聊天，不包含角色卡/世界书/固定形象
- 需要时：向正向全局加 `nsfw`（分角色模式只加到全局 base）
- 不需要时：不加
- 负向提示词始终不添加 `nsfw`
- 模型失败：关键词兜底
- 结果缓存：按上下文哈希，最多 200 条

## 7. 主要接口

```text
GET/PUT/DELETE /api/characters/:id/image-prompt-attrs
POST           /api/characters/:id/image-prompt-attrs/regenerate-appearance
POST           /api/characters/:id/image-prompt-attrs/extract-appearance

PUT            /api/characters/:id/standings/:scene/prompt
POST           /api/characters/:id/standings/generate
POST           /api/characters/:id/generate-standing

POST           /api/characters/:id/outfits/generate
POST           /api/characters/:id/outfits/prompt-preview
```

## 8. 数据库新增

```text
character_image_attrs  (character_id, person_tag, body_tags, updated_at)
character_appearance   (character_id, appearance_text, appearance_tags, updated_at)
```

旧库首次启动会通过宿主建表语句自动创建；不修改已有角色数据。
