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

const SYSTEM = `你是生图提示词转换器（NovelAI V4/V5 分角色模式）。把给定的英文画面描述转成 JSON，不要输出 JSON 以外的文字。
JSON 结构：
{
  "base": "总人数/主体标签 + 场景、镜头、构图、光线、氛围、全局动作/道具",
  "characters": [
    {"name": "角色名或身份", "prompt": "该角色的完整标签串"}
  ]
}
规则：
- 保留原描述的全部信息：角色名/触发词、人数、外貌（发色瞳色体型）、服装与精确穿着状态、姿势、动作、表情、身体状态、镜头与构图、环境、光线、氛围；不得删减、弱化、省略成人或性内容；不得新增原文没有的内容。
- **人物属性必须单独成 tag，不能只揉进外貌、服装或动作描述里**：例如 girl、woman、man、boy、femboy、tomboy、otoko no ko、futanari、slender、petite、tall、muscular、curvy、chubby、narrow waist、wide hips、flat chest、small breasts、large breasts、pale 等；按原文实际性别、体型、角色类型选用，不要用代词代替标签。男性穿裙/女性化装扮等原文体现出的类型也要写出来（如 femboy）。
- 如果某个角色在下面的已知角色中带有「固定属性」，该角色的 prompt 必须原样使用这个属性，不得改写、猜测成其他性别/类型；其他外貌/服装/动作仍按原文保留。固定属性是 femboy 时，不要同时写 man、boy、male、woman、girl、female 等冲突性别词。
- **分角色模式下不要写任何人数/数量标签**：不要写 1other、2others、multiple others、1girl、1boy、2girls、2boys、multiple girls、multiple boys、solo 或其他人数词。每个 characters 条目默认就是一个人，画面人数由 characters 数组本身表达；gender/年龄/人物类型必须另外写成 girl / woman / man / boy / femboy / tomboy / otoko no ko 等独立 tag。
- 使用标准 Danbooru tag 写法：小写英文、下划线连接；角色 IP 标签保留 \\(系列\\) 的反斜杠；不要写句子、解释、markdown、编号或引号。
- 不要写入画质词（masterpiece、best quality、score_9、score_8、highres、absurdres、year 2025 等）和画师名（@ebora 等）；这些由系统另外添加。
- base 只写全局内容：场景、镜头、构图、光线、氛围、公共动作/道具；不要写人数标签，也不要把某个角色专属的外貌、服装、动作写进 base。
- characters 按画面中人物出现顺序，每人恰好一项，不得漏人、合并或虚构人物；每项 prompt 直接以人物属性或角色名/触发词开头，再写外貌、服装与精确状态、姿势、动作、表情、位置；不要写 1other/1girl/1boy 等任何人数标签。
- 不同角色的服装、动作、位置必须各自独立；一个角色的服装/动作绝不能写进另一个角色的 prompt。
- 每个角色 prompt 与 base 都使用 Danbooru 风格英文标签，逗号分隔；人物属性必须单独列出；保留原文所有成人/性内容，不得删减弱化。
- 只输出合法 JSON。`;

function normalizePartKey(part) {
  return String(part || '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function neutralizeCounts(parts, { omitCounts = false } = {}) {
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
  if (!omitCounts) {
    if (noHumans) counts.push('no humans');
    else if (multiple) counts.push('multiple others');
    else if (totalCount > 0) counts.push(totalCount === 1 ? '1other' : `${totalCount}others`);
    if (solo) counts.push('solo');
  }
  return { counts, attributes, body };
}

export function pruneFemboyConflicts(attributes) {
  const keys = new Set(attributes.map(normalizePartKey));
  if (![...keys].some(key => ['femboy', 'otoko no ko', 'otokonoko', 'trap'].includes(key))) return attributes;
  return attributes.filter(part => !['man', 'boy', 'male', 'woman', 'girl', 'female'].includes(normalizePartKey(part)));
}

export function normalizeTagPrompt(text, { maxChars = 1200, omitCounts = false, pruneFemboy = false } = {}) {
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
  const { counts, attributes: rawAttributes, body } = neutralizeCounts(cleaned, { omitCounts });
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

function parseJsonObject(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return null; }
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
  return `\n- 画面中可能出现的已知角色及固定人物属性（来自人设，必须沿用，不得改写或猜测）：${[...new Set(items)].join('、')}。出现的每个人都必须单独一项，名字/身份优先用已知角色的名字/触发词；不要漏人，也不要凭空加入未出现的人。`;
}

function isNovelaiCharacterMode(ctx) {
  if (ctx?.provider !== 'novelai') return false;
  const format = String(ctx.apiFormat || '').toLowerCase();
  if (format !== 'official' && format !== 'native') return false;
  return /^nai-diffusion-(4|5)-/.test(String(ctx.model || ''));
}

async function buildPlan(api, ctx) {
  if (api.signal?.aborted || !isNovelaiCharacterMode(ctx)) return;
  if (!api.llm || typeof api.llm.generate !== 'function') return;
  const quota = api.llm.quota?.();
  if (!quota || !(quota.dailyLimit > 0)) {
    console.log('[nai-prompt] 未在 Mod 设置中开启模型额度，回退扁平标签。');
    return;
  }
  const text = String(ctx?.rawPrompt || '').trim();
  if (!text) return;
  const system = SYSTEM + hintLine(ctx.imageCharacters);
  const res = await api.llm.generate({
    featureId: 'nai-prompt-plan',
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text },
    ],
    temperature: 0.2,
    maxTokens: 1000,
    timeout: 12000,
    signal: api.signal,
  });
  const parsed = parseJsonObject(res?.content);
  if (!parsed) return;
  const base = normalizeTagPrompt(parsed.base || parsed.base_caption || parsed.baseCaption || '', { omitCounts: true });
  const rawChars = Array.isArray(parsed.characters) ? parsed.characters : Array.isArray(parsed.chars) ? parsed.chars : [];
  const characters = rawChars
    .map((item, index) => ({
      name: String(item?.name || item?.displayName || `character_${index + 1}`).trim(),
      prompt: normalizeTagPrompt(item?.prompt || item?.caption || item?.char_caption || '', { omitCounts: true, pruneFemboy: true }),
    }))
    .filter(item => item.prompt);
  if (!base && !characters.length) return;
  // 单人图走普通扁平标签即可；char_captions 只在多人时发送，避免单人图也走分角色管线增加等待。
  if (characters.length <= 1) {
    const required = [...new Set((ctx.imageCharacters || [])
      .flatMap(item => Array.isArray(item?.attributes) ? item.attributes : [])
      .filter(Boolean))];
    const keys = required.map(normalizePartKey);
    const femboyOnly = keys.some(key => ['femboy', 'otoko no ko', 'otokonoko', 'trap'].includes(key))
      && !keys.some(key => ['man', 'boy', 'woman', 'girl', 'male', 'female'].includes(key));
    const flat = [base, ...characters.map(item => item.prompt), ...required].filter(Boolean).join(', ');
    return {
      base: normalizeTagPrompt(flat, { omitCounts: true, pruneFemboy: femboyOnly }),
      characters: [],
    };
  }
  return { base, characters };
}

export function activate(api) {
  let chain = Promise.resolve();
  api.provide('image.promptPlan', (ctx) => {
    const task = chain.then(() => buildPlan(api, ctx), () => buildPlan(api, ctx));
    chain = task.catch(() => {});
    return task;
  });
}
