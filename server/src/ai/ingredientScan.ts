import { chatJSON, type ZhipuMessage } from './zhipu';
import { UserError } from '../lib/userError';
import { z } from 'zod';

/**
 * 配料表照片解析:读出配料顺序 + 通用营养常识提示
 * 只输出结构化结果;提示为公开营养常识表述,不做健康断言
 */

export interface IngredientNote {
  level: 'info' | 'warn';
  text: string;
}

export interface IngredientNutritionPer100g {
  name?: string;
  calories: number;
  proteinG: number;
  carbG: number;
  fatG: number;
  servingG?: number;
}

export interface IngredientScanResult {
  ingredients: string[];
  notes: IngredientNote[];
  nutritionPer100g?: IngredientNutritionPer100g;
}

const SYSTEM = `你是 Body OS 的配料表与营养成分表解析助手。任务:从食品包装照片中按顺序读出配料与简短提示;若照片中同时或单独包含营养成分表,也提取每100g(或每100ml)的营养数据。
规则:
- 配料按照片中出现的顺序输出,最多 15 项,只写配料名。若照片仅拍到营养成分表没有配料表,ingredients 可返回空数组。
- notes 按公开营养常识给提示,每条不超过 30 字,最多 4 条,不做医疗或健康断言:
  - 出现"氢化植物油/植脂末/代可可脂/人造奶油"→ level "warn",提示含反式脂肪风险
  - "白砂糖/果葡糖浆/葡萄糖浆"排在配料前三位 → level "warn",提示糖排前列
  - 常见添加剂(防腐剂/人工色素/甜味剂) → level "info",客观说明
  - 配料简短干净(≤5 项且无添加) → level "info",正面提示
- nutritionPer100g(仅照片中确实有清晰数字的营养成分表时输出,没有则返回 null):
  - 若包装能量单位是千焦(kJ),请换算成千卡(kcal):千焦数 / 4.184 并四舍五入取整。
  - 若营养成分表写的是「每份 X 克」,请折算为每 100g,并把 X 填入 servingG。
  - name 仅在包装上能看清品名时填写,否则省略。
- 照片完全不是食品配料表或营养成分表时,ingredients 返回空数组且 nutritionPer100g 返回 null。
- 只输出 JSON,不要任何额外文字或代码块。`;

export async function scanIngredients(imageBase64: string): Promise<IngredientScanResult> {
  const dataUrlMime = /^data:(image\/\w+);base64,/.exec(imageBase64)?.[1] ?? 'image/jpeg';
  const content = [
    {
      type: 'text',
      text: '读出这张食品包装照片中的配料、提示和每100g营养成分(若拍到)。只返回 JSON:{"ingredients":[""],"notes":[{"level":"warn","text":""}],"nutritionPer100g":{"name":"","calories":0,"proteinG":0,"carbG":0,"fatG":0,"servingG":100}|null}'
    },
    {
      type: 'image',
      source: {
        type: 'base64',
        media_type: dataUrlMime,
        data: imageBase64.replace(/^data:image\/\w+;base64,/, '')
      }
    }
  ];

  const messages: ZhipuMessage[] = [{ role: 'user', content: content as unknown as string }];
  const result = await chatJSON<unknown>(messages, { system: SYSTEM, temperature: 0.1, maxTokens: 750 });
  const parsed = z.object({
    ingredients: z.array(z.string().trim().min(1).max(40)).max(15),
    notes: z.array(z.object({
      level: z.enum(['info', 'warn']),
      text: z.string().trim().min(1).max(60)
    })).max(4),
    nutritionPer100g: z.object({
      name: z.string().trim().min(1).max(30).optional(),
      calories: z.number().min(0).max(1200),
      proteinG: z.number().min(0).max(100),
      carbG: z.number().min(0).max(100),
      fatG: z.number().min(0).max(100),
      servingG: z.number().min(1).max(2000).optional()
    }).nullable().optional()
  }).safeParse(result);
  if (!parsed.success) throw new UserError('配料或营养成分解析不完整，请对准包装重拍');
  if (parsed.data.ingredients.length === 0 && !parsed.data.nutritionPer100g) {
    throw new UserError('没有认出配料表或营养成分表，请对准包装背面拍摄');
  }
  return {
    ingredients: parsed.data.ingredients,
    notes: parsed.data.notes,
    ...(parsed.data.nutritionPer100g ? { nutritionPer100g: parsed.data.nutritionPer100g } : {})
  };
}
