export type WeightUnit = 'kg' | 'lb';

const KG_TO_LB = 2.20462;
const UNIT_KEY = 'gymlog_weight_unit_v1';
const THEME_KEY = 'gymlog_theme_v1';

export function readStoredWeightUnit(): WeightUnit {
  try {
    if (typeof localStorage === 'undefined') return 'kg';
    return localStorage.getItem(UNIT_KEY) === 'lb' ? 'lb' : 'kg';
  } catch {
    return 'kg';
  }
}

export function writeStoredWeightUnit(unit: WeightUnit): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(UNIT_KEY, unit);
    }
  } catch {
    // Ignore
  }
}

export function readStoredTheme(): 'light' | 'dark' {
  try {
    if (typeof localStorage === 'undefined') return 'light';
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function writeStoredTheme(theme: 'light' | 'dark'): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_KEY, theme);
    }
  } catch {
    // Ignore
  }
}

export function kgToDisplay(kg: number, unit: WeightUnit): number {
  const val = unit === 'kg' ? kg : kg * KG_TO_LB;
  return Math.round(val * 10) / 10;
}

export function displayToKg(val: number, unit: WeightUnit): number {
  const kg = unit === 'kg' ? val : val / KG_TO_LB;
  return Math.round(kg * 100) / 100;
}

export function formatWeight(kg: number, unit: WeightUnit, suffix = ''): string {
  const num = kgToDisplay(kg, unit);
  const clean = Number.isInteger(num) ? String(num) : String(parseFloat(num.toFixed(1)));
  return `${clean} ${unit}${suffix}`;
}

export function formatVolume(kg: number, unit: WeightUnit): string {
  const val = unit === 'kg' ? Math.round(kg) : Math.round(kg * KG_TO_LB);
  return `${val.toLocaleString()} ${unit}`;
}

export function formatCompactVolume(kg: number, unit: WeightUnit): string {
  const val = unit === 'kg' ? kg : kg * KG_TO_LB;
  if (val >= 1000) {
    return `${(val / 1000).toFixed(1)}k ${unit}`;
  }
  return `${Math.round(val)} ${unit}`;
}
