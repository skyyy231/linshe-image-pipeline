import { chatSync } from '../llm/llm-client.js';

const QUALITY_TOKENS = new Set([
  'masterpiece', 'best quality', 'high quality', 'score_9', 'score_8', 'score_7',
  'highres', 'absurdres', 'year 2025', 'very aesthetic', 'newest',
]);
const PERSON_ATTRIBUTE_TAGS = new Set([
  'girl', 'boy', 'woman', 'man', 'female', 'male', 'femboy', 'tomboy', 'otoko no ko', 'otokonoko',
  'trap', 'futanari', 'loli', 'shota', 'mature female', 'mature male', 'male focus', 'female focus',
  'androgynous', 'slender', 'slim', 'petite', 'tall', 'short', 'muscular', 'muscular male', 'muscular female',
  'toned', 'abs', 'curvy', 'chubby', 'plump', 'pale',
  'narrow waist', 'wide hips', 'flat chest', 'small breasts', 'medium breasts', 'large breasts', 'huge breasts',
  'thick thighs',
]);
const GENDER_COUNT_RE = /^(\d+)\s*(girl|boy)s?$/i;
const MULTI_GENDER_COUNT_RE = /^multiple\s+(girls|boys)$/i;
const PEOPLE_COUNT_RE = /^(\d+)\s*(?:person|people)s?$/i;
const MULTI_PEOPLE_RE = /^multiple\s+people$/i;
const NEUTRAL_COUNT_RE = /^(?:\d+\s*others?|solo|multiple\s+others|no humans)$/i;

const TAGIFY_SYSTEM_FLAT = `你是生图提示词转换器（扁平标签模式，用于 ComfyUI / 不支持分角色 prompt 的接口）。把给定的英文画面描述转成一份 Danbooru 风格的英文标签序列，用逗号分隔，不要保留自然语言句子。
- 保留原描述的全部信息：角色名/触发词、人数、外貌（发色瞳色体型）、服装与精确穿着状态、姿势、动作、表情、身体状态、镜头与构图、环境、光线、氛围；不得删减、弱化、省略成人或性内容；不得新增原文没有的内容。
- **人物属性必须单独成 tag，不能只揉进外貌、服装或动作描述里**：人物属性标签例如 girl、woman、man、boy、femboy、tomboy、otoko no ko、futanari、slender、petite、tall、muscular、curvy、chubby、narrow waist、wide hips、flat chest、small breasts、large breasts、pale 等；按原文实际性别、体型、角色类型选用，不要用代词代替标签。男性穿裙/女性化装扮等原文体现出的类型也要写出来（如 femboy）。
- **人数标签必须性别中性**：单人写 \`1other\`，多人按数量写 \`2others\`、\`3others\` 或 \`multiple others\`；禁止输出 \`1girl\`、\`1boy\`、\`2girls\`、\`2boys\`、\`multiple girls\`、\`multiple boys\`、\`1person\`、\`2people\` 这类性别限定或旧式人数词。性别/年龄/人物类型单独写成 girl / woman / man / boy / femboy / tomboy / otoko no ko 等 tag。
- 使用标准 Danbooru tag 写法：小写英文、下划线连接；角色 IP 标签保留 \\(系列\\) 的反斜杠；不要写句子、解释、markdown、编号或引号。
- 不要写入画质词（masterpiece、best quality、score_9、score_8、highres、absurdres、year 2025 等）和画师名（@ebora 等）；这些由系统另外添加。
- 输出顺序：人数/主体标签 → 人物属性标签（girl/man/femboy/...）→ 角色名/IP/触发词 → 外貌 → 服装与穿着状态 → 姿势/动作/身体 → 表情 → 镜头构图 → 环境 → 光线/氛围。
- 多人场景先输出全局标签（人数、场景、镜头、光线），再按角色逐个输出完整标签簇（角色1的全部标签，再角色2的全部标签）；每个角色的动作、位置、服装独立，不要交叉混写。
- 多人场景必须明确总人数（1other、2others、3others、multiple others 等），每个角色都要有完整描述。
- 只输出标签串，不要任何额外文字。`;

function normalizePartKey(part) {
  return String(part || '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function neutralizeCounts(parts) {
  const attributes = [];
  const body = [];
  const seenAttributes = new Set();
  const attrKeys = new Set();
  const genderCounts = new Set();
  let totalCount = 0;
  let multiple = false;
  let solo = false;
  let noHumans = false;

  for (const part of parts) {
    const key = normalizePartKey(part);
    if (!key) continue;
    let match = part.match(GENDER_COUNT_RE);
    if (match) {
      totalCount += Number(match[1]);
      genderCounts.add(match[2].toLowerCase());
      continue;
    }
    if (MULTI_GENDER_COUNT_RE.test(part)) {
      multiple = true;
      genderCounts.add((part.match(/girls|boys/i)?.[0] || '').toLowerCase().replace(/s$/, ''));
      continue;
    }
    if ((match = part.match(PEOPLE_COUNT_RE))) {
      totalCount += Number(match[1]);
      continue;
    }
    if (MULTI_PEOPLE_RE.test(part)) {
      multiple = true;
      continue;
    }
    if (NEUTRAL_COUNT_RE.test(part)) {
      if (/^solo$/i.test(part)) solo = true;
      else if (/^no humans$/i.test(part)) noHumans = true;
      else if (/multiple\s+others/i.test(part)) multiple = true;
      else if ((match = part.match(/^(\d+)\s*others?$/i))) totalCount += Number(match[1]);
      continue;
    }
    if (PERSON_ATTRIBUTE_TAGS.has(key)) {
      attrKeys.add(key);
      if (!seenAttributes.has(key)) {
        seenAttributes.add(key);
        attributes.push(part);
      }
      continue;
    }
    body.push(part);
  }

  // 性别人数标签被去掉后，把性别/人物类型作为独立 tag 留下；已有 femboy/tomboy 等
  // 类型词时不额外补 boy，避免把女性化/中性角色重新推回男性化。
  if (genderCounts.has('girl')) {
    if (!['girl', 'woman', 'female', 'tomboy', 'femboy'].some(key => attrKeys.has(key))) {
      attributes.push('girl');
      attrKeys.add('girl');
    }
  }
  if (genderCounts.has('boy')) {
    if (!['boy', 'man', 'male', 'femboy', 'tomboy', 'otoko no ko', 'otokonoko', 'trap'].some(key => attrKeys.has(key))) {
      attributes.push('boy');
      attrKeys.add('boy');
    }
  }

  const counts = [];
  if (noHumans) counts.push('no humans');
  else if (multiple) counts.push('multiple others');
  else if (totalCount > 0) counts.push(totalCount === 1 ? '1other' : `${totalCount}others`);
  if (solo) counts.push('solo');
  return { counts, attributes, body };
}

function pruneFemboyConflicts(attributes) {
  const keys = new Set(attributes.map(normalizePartKey));
  if (![...keys].some(key => ['femboy', 'otoko no ko', 'otokonoko', 'trap'].includes(key))) return attributes;
  return attributes.filter(part => !['man', 'boy', 'male', 'woman', 'girl', 'female'].includes(normalizePartKey(part)));
}

/**
 * 规整一次标签转换结果：去 markdown/引号、去画质/画师词、人数标签强制中性化
 * （1other / 2others / multiple others），人物属性前置，按逗号截断。
 */
export function normalizeTagPrompt(text, { maxChars = 1200, pruneFemboy = false } = {}) {
  let s = String(text || '')
    .replace(/```[\s\S]*?```/g, match => match.replace(/```[a-z]*\n?|```/gi, ''))
    .replace(/^\s*(?:tags?|prompt|输出)\s*[:：]\s*/i, '')
    .replace(/，/g, ',')
    .replace(/[\r\n]+/g, ',')
    .replace(/[“”"]/g, '')
    .trim();
  if (!s) return '';
  const parts = s.split(',').map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const cleaned = parts.filter(part => {
    const key = normalizePartKey(part);
    return key && !QUALITY_TOKENS.has(key) && !key.startsWith('@') && !/^[\u3400-\u9fff]+$/.test(part);
  });
  const { counts, attributes: rawAttributes, body } = neutralizeCounts(cleaned);
  const attributes = pruneFemboy ? pruneFemboyConflicts(rawAttributes) : rawAttributes;
  const seen = new Set();
  const ordered = [];
  for (const part of [...counts, ...attributes, ...body]) {
    const key = normalizePartKey(part);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    ordered.push(part);
  }
  let out = ordered.join(', ');
  if (out.length > maxChars) {
    let cut = out.slice(0, maxChars);
    const comma = cut.lastIndexOf(',');
    if (comma > 0) cut = cut.slice(0, comma);
    out = cut.trim();
  }
  return out;
}

function hintLine(characterHints) {
  if (!Array.isArray(characterHints) || characterHints.length === 0) return '';
  const items = characterHints
    .map(item => {
      if (typeof item === 'string') return item;
      const display = String(item?.displayName || item?.display_name || '').trim();
      const raw = String(item?.name || '').trim();
      const name = display && raw && display !== raw ? `${display}/${raw}` : (display || raw);
      const attributes = Array.isArray(item?.attributes) ? item.attributes.filter(Boolean) : [];
      return name ? `${name}${attributes.length ? `（固定属性：${attributes.join('、')}）` : ''}` : '';
    })
    .filter(Boolean);
  if (!items.length) return '';
  return `\n- 已知角色及固定人物属性（来自人设，必须沿用，不得改写或猜测相反属性）：${items.join('、')}。`;
}

function requiredAttributes(characterHints) {
  if (!Array.isArray(characterHints)) return [];
  return [...new Set(characterHints.flatMap(item => Array.isArray(item?.attributes) ? item.attributes : []).filter(Boolean))];
}

/**
 * 内置扁平标签转换（ComfyUI / relay / 默认回退）。
 * NAI 分角色方案由 `local.nai-prompt` MOD 通过 `image.promptPlan` 提供。
 */
export async function tagifyImagePrompt(prompt, {
  featureId = 'private.image',
  label = '生图提示词转标签',
  signal,
  timeout = 30000,
  characterHints = [],
} = {}) {
  const text = String(prompt || '').trim();
  if (!text) return '';
  const raw = await chatSync(
    [
      { role: 'system', content: TAGIFY_SYSTEM_FLAT + hintLine(characterHints) },
      { role: 'user', content: text },
    ],
    {
      featureId,
      label,
      temperature: 0.2,
      maxTokens: 700,
      timeout,
      thinkingEffort: 'low',
      ...(signal ? { signal } : {}),
    },
  );
  let out = normalizeTagPrompt(raw);
  if (!out || !/[a-z]{2,}/i.test(out)) return '';
  const required = requiredAttributes(characterHints);
  if (required.length) {
    const keys = required.map(normalizePartKey);
    const femboyOnly = keys.some(key => ['femboy', 'otoko no ko', 'otokonoko', 'trap'].includes(key))
      && !keys.some(key => ['man', 'boy', 'woman', 'girl', 'male', 'female'].includes(key));
    out = normalizeTagPrompt([out, ...required].join(', '), { pruneFemboy: femboyOnly });
  }
  return out;
}
