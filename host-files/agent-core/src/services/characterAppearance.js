import { getDb } from '../db/index.js';
import { chatSync } from '../llm/llm-client.js';
import { normalizeTagPrompt } from './imagePromptTagifier.js';
import { characterBodyTags, characterPersonTag } from './characterPersonTags.js';

const APPEARANCE_TEXT_SYSTEM = `你是角色固定形象参考撰写器。根据给出的角色卡，写一段简体中文自然文本，作为这个角色以后生图的固定人物形象参考。
必须覆盖：人物类型/性别（girl/woman/man/boy/femboy/tomboy 等，必须遵循角色卡）、体型与身材、脸型五官、发型发色、瞳色、肤色、气质、惯常穿着风格。
规则：
- 优先使用角色卡明确写出的信息；缺失的细节按人设气质做克制补充，但不得改变或矛盾于已写明的性别/男娘/体型/年龄/身份。
- 不要写当前场景、姿势、镜头、表情、性行为、道具、画质词、画师名。
- 服装只写惯常风格与偏好，并说明具体服装随场景变化，不要把某一套衣服写成永久固定。
- 缺失的发型/发色/瞳色等细节要按人设气质选定一个固定版本，直接写确定值；不要写“或 / 可能 / X或Y”这类不确定表达。
- 输出一段连续自然文本，200-350 字；不要标题、列表、markdown、解释。`;

const APPEARANCE_TAG_SYSTEM = `你是人物固定外貌标签提取器。把给定的角色形象自然文本转成 Danbooru 风格英文标签，只提取稳定的人物外观属性，供每次生图固定使用。
必须包含：人物类型/性别（girl/woman/man/boy/femboy/tomboy 等，按文本，不得猜）、体型（slender/petite/tall/muscular/curvy/chubby/narrow waist/wide hips/flat chest/small breasts/large breasts 等）、脸型、发型、发色、瞳色、肤色、稳定特征（如 pale, short hair, brown eyes）。
不要包含：具体服装（dress, skirt, shirt, stockings, panties 等）、场景、姿势、动作、表情、道具、镜头、光线、人数标签（1other/1girl/1boy/2others 等）、画质词、画师名。服装风格不固定，留给场景提示词。
同一个属性只保留一个最贴切的词，不要同时输出两个候选；只使用常见 Danbooru 英文 tag，不要生造生僻组合；逗号分隔；不要解释；只输出标签串。`;

const COUNT_TAG_RE = /^(?:\d+\s*(?:girl|boy|other)s?|solo|multiple\s+(?:girls|boys|others)|no humans)$/i;
const CLOTHING_TOKEN_RE = /\b(?:dress|skirt|shirt|blouse|sweater|cardigan|jacket|coat|hoodie|pants|trousers|shorts|jeans|stockings|pantyhose|thighhighs|socks|shoes|boots|heels|sandals|slippers|lingerie|bra|panties|underwear|bikini|swimsuit|uniform|apron|pajamas|robe|kimono|yukata|scarf|gloves|hat|cap|necktie|tie|belt|maid|sailor|suit)\b/i;
const FIXED_PERSON_TAGS = new Set([
  'girl', 'boy', 'woman', 'man', 'female', 'male', 'femboy', 'tomboy', 'otoko no ko', 'otokonoko',
  'trap', 'futanari', 'loli', 'shota', 'androgynous',
]);
const FIXED_BODY_TAGS = new Set([
  'slender', 'slim', 'petite', 'tall', 'short', 'muscular', 'muscular male', 'muscular female', 'toned', 'abs',
  'curvy', 'chubby', 'plump', 'narrow waist', 'wide hips', 'flat chest', 'small breasts', 'medium breasts',
  'large breasts', 'huge breasts', 'thick thighs', 'round hips', 'narrow shoulders', 'broad shoulders', 'soft body',
]);

function parseTags(raw) {
  try {
    const value = JSON.parse(raw || '[]');
    return Array.isArray(value) ? value.map(item => String(item || '').trim()).filter(Boolean) : [];
  } catch { return []; }
}

export function normalizeAppearanceTags(raw) {
  const normalized = normalizeTagPrompt(String(raw || ''), { maxChars: 1000, pruneFemboy: true });
  if (!normalized) return [];
  const seen = new Set();
  const tags = [];
  for (const item of normalized.split(',')) {
    const tag = item.replace(/\s+/g, ' ').trim();
    const key = tag.toLowerCase().replace(/_/g, ' ');
    if (!key || COUNT_TAG_RE.test(key) || CLOTHING_TOKEN_RE.test(key) || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 40) break;
  }
  return tags;
}

/**
 * 固定人物属性/体型以已缓存的权威值为准；从自然文本抽出的标签不覆盖它们，
 * 避免 LLM 在文本里补充的 petite/tall 等词把固定体型带偏。
 */
export function mergeFixedAppearanceTags(character, tags = []) {
  const fixedPerson = characterPersonTag(character);
  const fixedBody = characterBodyTags(character);
  const blocked = new Set();
  if (fixedPerson) for (const key of FIXED_PERSON_TAGS) blocked.add(key);
  if (fixedBody.length) for (const key of FIXED_BODY_TAGS) blocked.add(key);
  const seen = new Set();
  const out = [];
  const add = (tag) => {
    const key = String(tag || '').toLowerCase().replace(/_/g, ' ').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(String(tag).trim());
  };
  if (fixedPerson) add(fixedPerson);
  for (const tag of fixedBody) add(tag);
  for (const tag of (Array.isArray(tags) ? tags : [])) {
    const key = String(tag || '').toLowerCase().replace(/_/g, ' ').trim();
    if (!key || blocked.has(key)) continue;
    add(tag);
  }
  return out;
}

export function readCharacterAppearance(target) {
  const id = Number(typeof target === 'object' ? target?.id : target);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const row = getDb().prepare('SELECT appearance_text, appearance_tags FROM character_appearance WHERE character_id=?').get(id);
    if (!row) return null;
    return { text: String(row.appearance_text || '').trim(), tags: parseTags(row.appearance_tags) };
  } catch { return null; }
}

/** 已缓存的固定人物/体型/外貌标签合集；生图和立绘都用这一份，不重新提取。 */
export function characterFixedTags(character) {
  if (!character) return [];
  const tags = new Set();
  const add = (tag) => {
    const value = String(tag || '').trim();
    if (value) tags.add(value);
  };
  add(characterPersonTag(character));
  for (const tag of characterBodyTags(character)) add(tag);
  for (const tag of (readCharacterAppearance(character)?.tags || [])) add(tag);
  return [...tags];
}

/** 把缓存里缺失的固定标签补到一段已有自然语言 prompt 末尾（立绘/直出路径不走 tagify 时用）。 */
export function appendMissingFixedTags(prompt, character) {
  const text = String(prompt || '').trim();
  const tags = characterFixedTags(character);
  if (!text || !tags.length) return text;
  const lower = text.toLowerCase();
  const missing = tags.filter(tag => !lower.includes(tag.toLowerCase()));
  return missing.length ? `${text}, ${missing.join(', ')}` : text;
}

export function writeCharacterAppearance(target, { text = '', tags = [] } = {}) {
  const id = Number(typeof target === 'object' ? target?.id : target);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const cleanText = String(text || '').trim().slice(0, 2000);
  const cleanTags = [...new Set((Array.isArray(tags) ? tags : String(tags || '').split(/[,，\n]+/))
    .map(item => String(item || '').trim()).filter(Boolean))].slice(0, 40);
  try {
    getDb().prepare(`
      INSERT INTO character_appearance (character_id, appearance_text, appearance_tags, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(character_id) DO UPDATE SET
        appearance_text = excluded.appearance_text,
        appearance_tags = excluded.appearance_tags,
        updated_at = CURRENT_TIMESTAMP
    `).run(id, cleanText, JSON.stringify(cleanTags));
    return { text: cleanText, tags: cleanTags };
  } catch { return null; }
}

export async function generateAppearanceText(character) {
  const base = String(character?.base_prompt || character?.basePrompt || '').trim();
  if (!base) return '';
  const person = characterPersonTag(character);
  const body = characterBodyTags(character);
  const content = [
    `角色名：${character.display_name || character.displayName || character.name || '角色'}`,
    person ? `已确定的人物属性（必须保留，不得改写）：${person}` : '',
    body.length ? `已确定的体型属性（必须保留，不得改写）：${body.join('、')}` : '',
    '【角色卡】',
    base.slice(0, 6000),
    character?.short_prompt || character?.shortPrompt
      ? `【简短人设】${String(character.short_prompt || character.shortPrompt).slice(0, 1600)}`
      : '',
  ].filter(Boolean).join('\n');
  const text = await chatSync(
    [
      { role: 'system', content: APPEARANCE_TEXT_SYSTEM },
      { role: 'user', content },
    ],
    {
      featureId: 'private.image',
      label: '人物形象参考',
      temperature: 0.35,
      maxTokens: 800,
      timeout: 30000,
      thinkingEffort: 'low',
    },
  );
  return String(text || '').trim();
}

export async function extractAppearanceTagsFromText(text) {
  const source = String(text || '').trim();
  if (!source) return [];
  const raw = await chatSync(
    [
      { role: 'system', content: APPEARANCE_TAG_SYSTEM },
      { role: 'user', content: source },
    ],
    {
      featureId: 'private.image',
      label: '人物外貌标签',
      temperature: 0.2,
      maxTokens: 500,
      timeout: 20000,
      thinkingEffort: 'low',
    },
  );
  return normalizeAppearanceTags(raw);
}

const appearancePending = new Map();
const appearanceVersions = new Map();
function bumpAppearanceVersion(id) {
  const version = (appearanceVersions.get(id) || 0) + 1;
  appearanceVersions.set(id, version);
  return version;
}

function loadCharacterRow(target) {
  const id = Number(typeof target === 'object' ? target?.id : target);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try { return getDb().prepare('SELECT * FROM characters WHERE id=?').get(id); }
  catch { return null; }
}

/**
 * 取固定形象参考。没有缓存时生成一次（文本 → 标签）并落库；
 * 人设改动后调用 force=true 覆盖缓存。并发调用共用同一个 Promise。
 */
export async function ensureCharacterAppearance(target, { force = false } = {}) {
  const character = loadCharacterRow(target) || (typeof target === 'object' ? target : null);
  if (!character) return null;
  const id = Number(character.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (!force) {
    const cached = readCharacterAppearance(id);
    if (cached?.text) return cached;
    const pending = appearancePending.get(id);
    if (pending) return pending;
  } else {
    try { getDb().prepare('DELETE FROM character_appearance WHERE character_id=?').run(id); } catch { /* ignore */ }
  }
  const version = force ? bumpAppearanceVersion(id) : (appearanceVersions.get(id) || bumpAppearanceVersion(id));
  const task = (async () => {
    try {
      const text = await generateAppearanceText(character);
      if (!text) return null;
      const tags = mergeFixedAppearanceTags(character, await extractAppearanceTagsFromText(text));
      if (appearanceVersions.get(id) !== version) return null;
      return writeCharacterAppearance(id, { text, tags }) || { text, tags };
    } catch (error) {
      console.warn(`[characterAppearance] 角色 ${id} 形象参考生成失败: ${error?.message || error}`);
      return null;
    }
  })();
  appearancePending.set(id, task);
  try { return await task; }
  finally { if (appearancePending.get(id) === task) appearancePending.delete(id); }
}

export async function refreshCharacterAppearance(target) {
  return ensureCharacterAppearance(target, { force: true });
}
