import { createHash } from 'node:crypto';
import { chatSync } from '../llm/llm-client.js';

const NSFW_SYSTEM = `你是聊天配图的 NSFW 内容判定器。只根据给定的最近对话，判断这一轮配图是否需要成人/性化内容的正向全局提示词（NSFW）。
判「是」：对话正在明确进行性行为、性描写、性暗示或性挑逗、情趣/暴露穿着、裸体、性化身体展示，且这轮配图明显是成人向。
判「否」：日常聊天、情绪、工作、问候、非性冒险、单纯亲密/拥抱/亲吻但不性化、讨论规则或测试内容等。
只输出「是」或「否」，不要解释。`;

// 只在模型判定失败时兜底；正常判定交给上下文模型。
const NSFW_FALLBACK_RE = /(?:做爱|性交|口交|肛交|插入|抽插|射精|内射|高潮|自慰|阴茎|肉棒|鸡巴|阴道|阴蒂|乳头|下体|后庭|精液|体液|发情|母狗|淫|骚|色情|情趣|裸体|全裸|脱光|一丝不挂|操我|舔|骑乘|\bnsfw\b|\bsex\b|\bnude\b|\bnaked\b|\bpussy\b|\bcock\b|\bdick\b|\bcum\b|\borgasm\b|\bfuck\w*\b|\bblowjob\b|\bahegao\b|\blingerie\b|\berotic\b|\blewd\b|\bexplicit\b)/i;

const resultCache = new Map();
const MAX_CACHE = 200;

function cleanHistoryContent(content) {
  let text = String(content || '');
  const marker = text.lastIndexOf('</dynamic_context>');
  if (marker >= 0) text = text.slice(marker + '</dynamic_context>'.length);
  text = text.replace(/\s*\{["'“”「」]?prompt["'“”「」]?\s*:\s*"[^]*?"\s*\}/g, '');
  return text.replace(/\s+/g, ' ').trim().slice(0, 800);
}

/** 只取最近对话（用户/角色消息），不取角色卡/人格/世界书。 */
export function buildNsfwContext(history = []) {
  if (!Array.isArray(history)) return '';
  const lines = history
    .filter(item => item && ['user', 'assistant'].includes(item.role))
    .slice(-8)
    .map(item => `${item.role === 'user' ? '用户' : '角色'}：${cleanHistoryContent(item.content)}`)
    .filter(line => line.length > 3);
  return lines.join('\n').slice(0, 5000);
}

export function buildNsfwContextFromMessages(messages = []) {
  return buildNsfwContext(messages);
}

function cacheGet(key) {
  if (!resultCache.has(key)) return undefined;
  const value = resultCache.get(key);
  resultCache.delete(key);
  resultCache.set(key, value);
  return value;
}

function cacheSet(key, value) {
  if (resultCache.size >= MAX_CACHE) {
    const oldest = resultCache.keys().next().value;
    if (oldest !== undefined) resultCache.delete(oldest);
  }
  resultCache.set(key, value);
}

/**
 * 判断当前对话是否应加 NSFW 正向全局提示词。
 * 模型不可用/超时时用关键词兜底；空闲上下文不缓存失败。
 */
export async function shouldUseNsfwPrompt(contextText, { signal } = {}) {
  const context = String(contextText || '').trim();
  if (!context) return false;
  const key = createHash('sha1').update(context).digest('hex');
  const cached = cacheGet(key);
  if (cached !== undefined) return cached;

  let result = false;
  try {
    const raw = await chatSync(
      [
        { role: 'system', content: NSFW_SYSTEM },
        { role: 'user', content: `最近对话：\n${context}\n\n这一轮配图是否需要 NSFW 正向提示词？只回答「是」或「否」。` },
      ],
      {
        featureId: 'private.image',
        label: 'NSFW上下文判定',
        temperature: 0,
        maxTokens: 16,
        timeout: 8000,
        thinkingEffort: 'low',
        ...(signal ? { signal } : {}),
      },
    );
    const answer = String(raw || '').trim();
    result = /^[「“"'【]?\s*是/.test(answer);
    console.log(`[nsfwPrompt] 上下文判定：${result ? '需要 NSFW' : '正常'}`);
  } catch (error) {
    result = NSFW_FALLBACK_RE.test(context);
    console.warn(`[nsfwPrompt] 判定失败，使用关键词兜底：${result ? '需要 NSFW' : '正常'} (${error?.message || error})`);
  }
  cacheSet(key, result);
  return result;
}
