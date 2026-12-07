/**
 * Who walks to the checkout. Not a sales figure: the share only decides which shoppers walk to a checkout counter
 * before they leave, so the simulation can show how the counter's position changes the zones on the way.
 *
 * Built-in shares per kind of store, from published retail conversion ranges (purchases ÷ people who walked in). The
 * figures come from people-counting and retail-analytics vendors, not peer-reviewed studies, and vary by source:
 *  - grocery and convenience: about 40–75% (one source 20–40%; convenience up to 95%) → errand 60%
 *  - fashion and apparel: about 15–35% → leisure 25%
 *  - electronics and furniture: about 8–20% → mixed 15%
 * A custom store type uses the AI's estimate from the store description (Design), when there is one.
 *
 * Each shopper has the same chance, whatever their reason for coming. In a group each person has that chance and the
 * whole group walks to the counter if anyone in it buys: P(group goes) = 1 − (1 − rate)^size.
 */
import { storeKindOf, type StoreKind } from './parties';
import type { StoreContext } from './types';

export const CHECKOUT_RATE: Record<StoreKind, number> = { errand: 0.6, mixed: 0.15, leisure: 0.25 };

/** Where the built-in shares come from (shown beside the share). */
export const CHECKOUT_SOURCES = [
  { label: 'Shopify Singapore: retail conversion rate', url: 'https://www.shopify.com/sg/retail/retail-conversion-rate' },
  { label: 'Sensormatic: APAC consumer sentiment survey 2022', url: 'https://www.sensormatic.com/en_uk/Resources/pr/2022/APAC-Consumer-Sentiment-Survey' },
  { label: 'Shopify: retail conversion rate', url: 'https://www.shopify.com/retail/retail-conversion-rate' },
  { label: 'TruRating: what is retail conversion rate', url: 'https://trurating.com/blog/what-is-retail-conversion-rate/' },
  { label: 'T-ROC: retail conversion rate', url: 'https://trocglobal.com/resources/definitions/what-is-retail-conversion-rate/' },
  { label: 'Bumbee Labs: retail conversion benchmarks', url: 'https://bumbeelabs.com/retail-conversion-benchmarks/' },
];

export const CHECKOUT_RANGE: Record<StoreKind, string> = {
  errand: 'grocery and convenience stores: about 40–75%',
  mixed: 'electronics and furniture stores: about 8–20%',
  leisure: 'fashion and apparel stores: about 15–35%',
};

export interface CheckoutShare {
  /** Chance that one shopper buys and walks to a checkout (0–1). */
  rate: number;
  source: 'built-in' | 'ai-suggested';
  /** One line on where the number comes from. */
  why: string;
}

/** The checkout share a store uses: the AI's estimate for a custom store type (if made), else the built-in one. */
export function checkoutShare(ctx: Pick<StoreContext, 'retailType' | 'storeKind' | 'categoryEstimate'>): CheckoutShare {
  const ai = ctx.retailType === 'custom' ? ctx.categoryEstimate?.checkoutPct : null;
  if (typeof ai === 'number' && Number.isFinite(ai) && ai > 0) {
    return { rate: Math.min(0.95, Math.max(0.02, ai / 100)), source: 'ai-suggested', why: ctx.categoryEstimate?.checkoutRationale || 'Estimated by the AI from your store type.' };
  }
  const kind = storeKindOf(ctx);
  const own = storeKindOf({ retailType: ctx.retailType });
  const why = kind !== own
    ? `This store is set as ${KIND_WORD[kind]} store (under “Who they come with”), so it uses that share. Published range for ${CHECKOUT_RANGE[kind]}.`
    : TYPE_WHY[ctx.retailType];
  return { rate: CHECKOUT_RATE[kind], source: 'built-in', why: `${why} ${SINGAPORE_NOTE}` };
}

/** Why the shares are not Singapore figures, and why they still fit Singapore (shown with every built-in share). */
export const SINGAPORE_NOTE =
  'No in-store conversion figure is published for Singapore; Singapore retail guides use the same general 20–40% for physical stores, and surveys find many Singaporeans browse stores for enjoyment (about 3 in 4 like walking through them), which fits a modest share for leisure stores.';

const KIND_WORD: Record<StoreKind, string> = { errand: 'an errand', mixed: 'a mixed', leisure: 'a leisure' };

/** Why each store type gets its share, in plain words (only grocery, fashion and electronics have published figures). */
const TYPE_WHY: Record<StoreContext['retailType'], string> = {
  grocery: 'Grocery stores: published in-store conversion is about 40–75%, as most people come in to buy. We use the middle, 60%.',
  fashion: 'Fashion stores: published in-store conversion is about 15–35%. We use the middle, 25%.',
  beauty: 'There is no published figure for beauty stores alone. Beauty is browsed and tried like fashion, often without buying, so it uses the fashion range (about 15–35%) and its middle, 25%.',
  lifestyle: 'There is no published figure for lifestyle stores alone. Gift and lifestyle shopping is browsed like fashion, so it uses the fashion range (about 15–35%) and its middle, 25%.',
  electronics: 'Electronics stores: published in-store conversion is about 8–20%, low because people compare and often buy later. We use 15%.',
  custom: 'No AI estimate for your store type yet, so the mixed-store share (15%) is used until the Design estimate runs again.',
};

/** Chance that a party of `size` goes to the counter: it goes if anyone in it buys. */
export const partyCheckoutChance = (rate: number, size: number) => 1 - (1 - Math.min(1, Math.max(0, rate))) ** Math.max(1, size);
