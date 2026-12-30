import { config } from '../config.js';

function normalizeFormat(value) {
  return ['official', 'native', 'relay'].includes(value) ? value : 'relay';
}

/**
 * 先判断当前生图模型/接口，再决定提示词格式。
 * - NovelAI V4/V5 native/official：base + character captions（多角色）
 * - NovelAI V3 / relay / ComfyUI(Anima)：扁平 tag 串
 */
export function resolveImagePromptProfile(opts = {}) {
  const provider = String(opts.provider || opts.imageProvider || config.comfyui.imageProvider || 'comfyui').toLowerCase();
  if (provider === 'novelai') {
    const model = String(opts.novelaiModel || opts.model || config.comfyui.novelaiModel || '').trim();
    const apiFormat = normalizeFormat(opts.novelaiApiFormat || opts.apiFormat || config.comfyui.novelaiApiFormat);
    const modern = /^nai-diffusion-(4|5)-/i.test(model);
    const supportsCharacterPlan = modern && apiFormat !== 'relay';
    const family = model.startsWith('nai-diffusion-5-') ? 'nai-v5' : modern ? 'nai-v4' : 'nai-v3';
    return {
      provider: 'novelai',
      model,
      apiFormat,
      family,
      promptFormat: supportsCharacterPlan ? 'base+character-tags' : 'flat-tags',
      supportsCharacterPlan,
    };
  }
  return {
    provider: 'comfyui',
    model: String(opts.workflowMode || opts.comfyuiModel || '').trim() || 'anima',
    apiFormat: 'native',
    family: 'comfyui',
    promptFormat: 'flat-tags',
    supportsCharacterPlan: false,
  };
}
