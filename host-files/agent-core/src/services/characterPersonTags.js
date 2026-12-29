import { config } from '../config.js';
import { getDb } from '../db/index.js';

const FEMBOY_RE = /男娘|伪娘|femboy|otoko[\s_-]*no[\s_-]*ko|otokonoko|\btrap\b|雌堕|女装少年|女装男子|女装子|tsっ子/i;
const FEMALE_RE = /女性|女人|女孩|少女|女生|妻子|老婆|母亲|妈妈|姐姐|妹妹|女儿|女主|姑娘|太太|女仆|女店员|女主人公/;
const MALE_RE = /男性|男人|男孩|少年|男生|丈夫|老公|父亲|爸爸|哥哥|弟弟|儿子|男主|男店员|男仆|男主人公/;
const YOUNG_FEMALE_RE = /女孩|少女|女生|姑娘/;
const YOUNG_MALE_RE = /男孩|少年|男生/;
const EXPLICIT_GENDER_RE = /性别\s*[：:]\s*(男|女|伪娘|男娘|其他|未知)/;

function firstMatchIndex(text, regex) {
  const match = regex.exec(text);
  return match ? match.index : -1;
}

/**
 * 从角色卡文字里判定固定的人物属性 tag。
 * 只读人设，不改写角色卡；用于生图时把性别/男娘属性提前钉死，不让生图模型自行猜。
 */
export function detectPersonTagFromText(input) {
  const text = String(input || '').trim();
  if (!text) return '';
  const head = text.split(/\n##|\r?\n##/)[0] || text;
  const early = text.slice(0, 700);

  if (FEMBOY_RE.test(head) || FEMBOY_RE.test(early)) return 'femboy';

  const explicit = early.match(EXPLICIT_GENDER_RE) || text.match(EXPLICIT_GENDER_RE);
  if (explicit) {
    if (explicit[1] === '女') return 'woman';
    if (explicit[1] === '男') return 'man';
    if (explicit[1] === '伪娘' || explicit[1] === '男娘') return 'femboy';
  }

  const femaleAt = firstMatchIndex(head, FEMALE_RE);
  const maleAt = firstMatchIndex(head, MALE_RE);
  if (femaleAt >= 0 && (maleAt < 0 || femaleAt < maleAt)) {
    return YOUNG_FEMALE_RE.test(head) && !/妻子|女人|女性|母亲|妈妈|姐姐|太太|女仆/.test(head) ? 'girl' : 'woman';
  }
  if (maleAt >= 0) {
    return YOUNG_MALE_RE.test(head) && !/丈夫|男人|男性|父亲|爸爸|哥哥|弟弟|男仆/.test(head) ? 'boy' : 'man';
  }
  return '';
}

function characterText(character) {
  return [
    character?.base_prompt,
    character?.short_prompt,
    character?.basePrompt,
    character?.shortPrompt,
    character?.display_name,
    character?.displayName,
    character?.name,
  ].filter(Boolean).join('\n');
}

function parseBodyTags(raw) {
  try {
    const value = JSON.parse(raw || '[]');
    return Array.isArray(value) ? value.map(item => String(item || '').trim()).filter(Boolean) : [];
  } catch { return []; }
}

// 固定属性缓存（含按钮保存的手动修改）。没有缓存时才从人设提取一次并写入。
function readOverride(character) {
  const id = Number(character?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const row = getDb().prepare('SELECT person_tag, body_tags FROM character_image_attrs WHERE character_id=?').get(id);
    if (!row) return null;
    return { person: String(row.person_tag || '').trim(), body: parseBodyTags(row.body_tags) };
  } catch { return null; }
}

function hasPersonaText(character) {
  return Boolean([
    character?.base_prompt,
    character?.short_prompt,
    character?.basePrompt,
    character?.shortPrompt,
  ].some(value => String(value || '').trim()));
}

function writeCachedAttrs(character, attrs) {
  const id = Number(character?.id);
  if (!Number.isSafeInteger(id) || id <= 0 || !hasPersonaText(character)) return attrs;
  try {
    getDb().prepare(`
      INSERT INTO character_image_attrs (character_id, person_tag, body_tags, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(character_id) DO UPDATE SET
        person_tag = excluded.person_tag,
        body_tags = excluded.body_tags,
        updated_at = CURRENT_TIMESTAMP
    `).run(id, attrs.person || '', JSON.stringify(attrs.body || []));
  } catch { /* 旧库未迁移/不能写时仍返回提取结果 */ }
  return attrs;
}

/** 纯自动提取结果；不读缓存表。 */
export function deriveCharacterAttrs(character) {
  const text = characterText(character);
  return {
    person: detectPersonTagFromText(text),
    body: detectBodyTagsFromText([
      character?.base_prompt,
      character?.short_prompt,
      character?.basePrompt,
      character?.shortPrompt,
    ].filter(Boolean).join('\n')),
  };
}

/** 人设改动时调用：重新提取并覆盖固定属性缓存。 */
export function refreshCharacterAttrsCache(character) {
  return writeCachedAttrs(character, deriveCharacterAttrs(character));
}

export function characterPersonTag(character) {
  const cached = readOverride(character);
  if (cached) return cached.person;
  if (!character) return '';
  const derived = deriveCharacterAttrs(character);
  writeCachedAttrs(character, derived);
  return derived.person;
}

const BODY_RULES = [
  [/纤细|纤瘦|单薄|偏瘦|瘦削|消瘦|苗条|骨感|身材瘦/i, 'slender'],
  [/娇小|个子小|矮小|身材矮|个子矮/i, 'petite'],
  [/高挑|高个子|身材高/i, 'tall'],
  [/健壮|肌肉发达|肌肉|结实|健硕|壮实/i, 'muscular'],
  [/微胖|肉感|圆润|肥胖|偏胖|胖乎乎/i, 'chubby'],
  [/丰满|丰腴|曲线|凹凸有致|火辣/i, 'curvy'],
  [/腰细|细腰|小蛮腰/i, 'narrow waist'],
  [/臀圆|宽臀|翘臀|臀大|臀部丰满/i, 'wide hips'],
  [/平胸|胸平/i, 'flat chest'],
  [/胸小|小胸|贫乳/i, 'small breasts'],
  [/巨乳|大胸|胸大|爆乳/i, 'large breasts'],
  [/大腿.*(?:丰满|粗|肉)|肉腿|粗腿/i, 'thick thighs'],
];

/**
 * 从人设文字里提取体型 tag。只认明确写出来的词，不按身高数字或性格猜。
 */
export function detectBodyTagsFromText(input) {
  const text = String(input || '');
  if (!text) return [];
  const tags = [];
  for (const [rule, tag] of BODY_RULES) {
    if (rule.test(text) && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

export function characterBodyTags(character) {
  const cached = readOverride(character);
  if (cached) return cached.body;
  if (!character) return [];
  const derived = deriveCharacterAttrs(character);
  writeCachedAttrs(character, derived);
  return derived.body;
}

/**
 * 用户属性由设置里的性别决定；不靠图片模型猜。
 * 设置里填“伪娘/男娘/femboy”等也按 femboy 处理。
 */
export function userPersonTag() {
  const gender = String(config.user?.gender || '').trim();
  const persona = String(config.user?.persona || '').trim();
  if (FEMBOY_RE.test(gender) || FEMBOY_RE.test(persona.slice(0, 300))) return 'femboy';
  if (/^女/.test(gender) || /女性/.test(gender)) return 'woman';
  if (/^男/.test(gender) || /男性/.test(gender)) return 'man';
  return '';
}

export function userBodyTags() {
  return detectBodyTagsFromText([config.user?.appearance, config.user?.persona].filter(Boolean).join('\n'));
}
