import { request } from './request';
import type { FoodItem, FoodLog } from './types';

export type MealKind = FoodLog['meal'];

export interface MealCombo {
  id: string;
  name: string;
  mealHint?: MealKind | null;
  items: FoodItem[];
  totalCalories: number;
  proteinG: number;
  carbG: number;
  fatG: number;
  useCount: number;
  updatedAt: string;
}

export const listCombos = () =>
  request<{ items: MealCombo[] }>({ url: '/meal-combos' });

export const createCombo = (data: { name: string; mealHint?: MealKind; items: FoodItem[] }) =>
  request<MealCombo>({ url: '/meal-combos', method: 'POST', data });

export const markComboUsed = (id: string) =>
  request<MealCombo>({ url: `/meal-combos/${id}/use`, method: 'POST' });

export const deleteCombo = (id: string) =>
  request<{ deleted: boolean }>({ url: `/meal-combos/${id}`, method: 'DELETE' });
