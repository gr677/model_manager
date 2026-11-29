/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type StickyFontFamilyId = 'handwriting' | 'sans' | 'marker' | 'serif' | 'mono';
export type StickyFontSizeId = 'sm' | 'md' | 'lg' | 'xl';

export interface StickyFontFamilyConfig {
  id: StickyFontFamilyId;
  name: string;
  shortLabel: string;
  cssFamily: string;
  description: string;
  opticalScale: number;
}

export interface StickyFontSizeConfig {
  id: StickyFontSizeId;
  label: string;
  title: string;
  baseSizePx: number;
  bodyLineHeight: string;
}

export const STICKY_FONT_FAMILIES: StickyFontFamilyConfig[] = [
  {
    id: 'handwriting',
    name: 'Handwriting',
    shortLabel: 'Hand',
    cssFamily: "'Caveat', 'Kalam', 'Patrick Hand', 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive",
    description: 'Casual handwritten post-it note script',
    opticalScale: 1.25,
  },
  {
    id: 'sans',
    name: 'Clean Sans',
    shortLabel: 'Sans',
    cssFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    description: 'Modern, crisp, and neutral',
    opticalScale: 1.0,
  },
  {
    id: 'marker',
    name: 'Marker Pen',
    shortLabel: 'Marker',
    cssFamily: "'Permanent Marker', 'Impact', 'Arial Black', 'Chalkboard SE', cursive, sans-serif",
    description: 'Bold felt-tip marker note',
    opticalScale: 1.06,
  },
  {
    id: 'serif',
    name: 'Classic Serif',
    shortLabel: 'Serif',
    cssFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
    description: 'Refined editorial and specs typography',
    opticalScale: 1.0,
  },
  {
    id: 'mono',
    name: 'Code Mono',
    shortLabel: 'Mono',
    cssFamily: 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    description: 'Technical notes and code memos',
    opticalScale: 0.96,
  },
];

export const STICKY_FONT_SIZES: StickyFontSizeConfig[] = [
  { id: 'sm', label: 'S', title: 'Small', baseSizePx: 10, bodyLineHeight: '1.35' },
  { id: 'md', label: 'M', title: 'Medium (Default)', baseSizePx: 11.5, bodyLineHeight: '1.45' },
  { id: 'lg', label: 'L', title: 'Large', baseSizePx: 14, bodyLineHeight: '1.5' },
  { id: 'xl', label: 'XL', title: 'Extra Large', baseSizePx: 16.5, bodyLineHeight: '1.55' },
];

export function getStickyFontFamily(id?: string | null): StickyFontFamilyConfig {
  if (!id) return STICKY_FONT_FAMILIES[1]; // default to sans for existing notes
  const norm = id.toLowerCase().trim();
  const direct = STICKY_FONT_FAMILIES.find(f => f.id === norm);
  if (direct) return direct;
  if (
    norm.includes('caveat') ||
    norm.includes('kalam') ||
    norm.includes('patrick') ||
    norm.includes('segoe print') ||
    norm.includes('cursive') ||
    norm.includes('handwriting') ||
    norm.includes('hand')
  ) {
    return STICKY_FONT_FAMILIES[0];
  }
  if (norm.includes('permanent marker') || norm.includes('marker')) {
    return STICKY_FONT_FAMILIES[2];
  }
  if (norm.includes('serif') || norm.includes('georgia') || norm.includes('times')) {
    return STICKY_FONT_FAMILIES[3];
  }
  if (norm.includes('mono') || norm.includes('courier') || norm.includes('consolas')) {
    return STICKY_FONT_FAMILIES[4];
  }
  return STICKY_FONT_FAMILIES[1];
}

export function getStickyFontSize(id?: string | null, numericPx?: number): StickyFontSizeConfig {
  if (id) {
    const found = STICKY_FONT_SIZES.find(s => s.id === id);
    if (found) return found;
  }
  if (numericPx) {
    if (numericPx <= 10.5) return STICKY_FONT_SIZES[0];
    if (numericPx <= 13) return STICKY_FONT_SIZES[1];
    if (numericPx <= 15.5) return STICKY_FONT_SIZES[2];
    return STICKY_FONT_SIZES[3];
  }
  return STICKY_FONT_SIZES[1]; // md
}

export interface ResolvedStickyFont {
  familyId: StickyFontFamilyId;
  fontFamilyName: string;
  cssFamily: string;
  sizeId: StickyFontSizeId;
  bodyFontSizePx: number;
  titleFontSizePx: number;
  lineHeight: string;
  isBold: boolean;
  isItalic: boolean;
}

export function resolveStickyFont(
  nodeStyle?: {
    fontFamily?: string;
    fontSize?: number;
    fontStyle?: string;
    fontWeight?: string | number;
  },
  nodeData?: {
    fontPreset?: string;
    fontSizePreset?: string;
    isBold?: boolean;
    isItalic?: boolean;
  }
): ResolvedStickyFont {
  const familyConfig = getStickyFontFamily(nodeData?.fontPreset || nodeStyle?.fontFamily);
  const sizeConfig = getStickyFontSize(nodeData?.fontSizePreset, nodeStyle?.fontSize);

  const isBold =
    nodeData?.isBold === true ||
    nodeStyle?.fontWeight === 'bold' ||
    nodeStyle?.fontWeight === 700 ||
    nodeStyle?.fontWeight === '700';

  const isItalic =
    nodeData?.isItalic === true ||
    nodeStyle?.fontStyle === 'italic';

  const scale = familyConfig.opticalScale || 1.0;
  const bodyFontSizePx = Math.round(sizeConfig.baseSizePx * scale * 10) / 10;
  const titleFontSizePx = Math.round((sizeConfig.baseSizePx + 1.5) * scale * 10) / 10;

  return {
    familyId: familyConfig.id,
    fontFamilyName: familyConfig.name,
    cssFamily: familyConfig.cssFamily,
    sizeId: sizeConfig.id,
    bodyFontSizePx,
    titleFontSizePx,
    lineHeight: sizeConfig.bodyLineHeight,
    isBold,
    isItalic,
  };
}
