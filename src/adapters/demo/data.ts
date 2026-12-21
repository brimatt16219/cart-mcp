import type { Product } from '../../domain/catalog.ts';
import type { DiscountRule } from '../../domain/pricing.ts';

/**
 * A small made-up outdoor shop, priced in USD minor units. It exists so the
 * server runs with no setup; replace the catalog adapter for anything real.
 */
export const DEMO_PRODUCTS: readonly Product[] = [
  {
    id: 'prod_trail-mug',
    title: 'Trail Mug',
    description: 'Double-walled enamel steel mug, 350 ml. Keeps coffee hot through a cold morning.',
    category: 'Camp kitchen',
    currency: 'USD',
    variants: [
      {
        id: 'var_trail-mug-slate',
        productId: 'prod_trail-mug',
        title: 'Slate',
        price: 1800,
        available: 40,
      },
      {
        id: 'var_trail-mug-ember',
        productId: 'prod_trail-mug',
        title: 'Ember',
        price: 1800,
        available: 12,
      },
      {
        id: 'var_trail-mug-moss',
        productId: 'prod_trail-mug',
        title: 'Moss',
        price: 1800,
        available: 0,
      },
    ],
  },
  {
    id: 'prod_ridge-tent',
    title: 'Ridge Tent',
    description: 'Three-season freestanding tent with a full rain fly and two vestibules.',
    category: 'Shelter',
    currency: 'USD',
    variants: [
      {
        id: 'var_ridge-tent-2p',
        productId: 'prod_ridge-tent',
        title: '2 person',
        price: 24900,
        available: 6,
      },
      {
        id: 'var_ridge-tent-3p',
        productId: 'prod_ridge-tent',
        title: '3 person',
        price: 31900,
        available: 3,
      },
    ],
  },
  {
    id: 'prod_summit-bag',
    title: 'Summit Sleeping Bag',
    description:
      'Synthetic-fill mummy bag rated to -5 °C, with a draft collar and a compression sack.',
    category: 'Sleep',
    currency: 'USD',
    variants: [
      {
        id: 'var_summit-bag-regular',
        productId: 'prod_summit-bag',
        title: 'Regular',
        price: 15900,
        available: 9,
      },
      {
        id: 'var_summit-bag-long',
        productId: 'prod_summit-bag',
        title: 'Long',
        price: 16900,
        available: 4,
      },
    ],
  },
  {
    id: 'prod_cloud-pad',
    title: 'Cloud Sleeping Pad',
    description: 'Inflatable insulated pad, 7 cm thick, packs to the size of a water bottle.',
    category: 'Sleep',
    currency: 'USD',
    variants: [
      {
        id: 'var_cloud-pad',
        productId: 'prod_cloud-pad',
        title: 'One size',
        price: 8900,
        available: 15,
      },
    ],
  },
  {
    id: 'prod_pocket-stove',
    title: 'Pocket Stove',
    description:
      'Folding canister stove that boils a litre in under four minutes. Fuel not included.',
    category: 'Camp kitchen',
    currency: 'USD',
    variants: [
      {
        id: 'var_pocket-stove',
        productId: 'prod_pocket-stove',
        title: 'One size',
        price: 4500,
        available: 22,
      },
    ],
  },
  {
    id: 'prod_cook-set',
    title: 'Nesting Cook Set',
    description: 'Two anodised aluminium pots, a frying pan and a pot gripper that nest together.',
    category: 'Camp kitchen',
    currency: 'USD',
    variants: [
      {
        id: 'var_cook-set-solo',
        productId: 'prod_cook-set',
        title: 'Solo',
        price: 3900,
        available: 18,
      },
      {
        id: 'var_cook-set-group',
        productId: 'prod_cook-set',
        title: 'Group',
        price: 6900,
        available: 7,
      },
    ],
  },
  {
    id: 'prod_beam-headlamp',
    title: 'Beam Headlamp',
    description: 'Rechargeable 400-lumen headlamp with a red night mode and a tilting head.',
    category: 'Lighting',
    currency: 'USD',
    variants: [
      {
        id: 'var_beam-headlamp',
        productId: 'prod_beam-headlamp',
        title: 'One size',
        price: 3200,
        available: 30,
      },
    ],
  },
  {
    id: 'prod_glow-lantern',
    title: 'Glow Lantern',
    description: 'Collapsible camp lantern with warm and cool settings. Doubles as a power bank.',
    category: 'Lighting',
    currency: 'USD',
    variants: [
      {
        id: 'var_glow-lantern',
        productId: 'prod_glow-lantern',
        title: 'One size',
        price: 2900,
        available: 0,
      },
    ],
  },
  {
    id: 'prod_ridgeline-pack',
    title: 'Ridgeline Backpack',
    description:
      'Framed trekking pack with an adjustable torso, hip-belt pockets and a rain cover.',
    category: 'Packs',
    currency: 'USD',
    variants: [
      {
        id: 'var_ridgeline-pack-45',
        productId: 'prod_ridgeline-pack',
        title: '45 L',
        price: 17900,
        available: 5,
      },
      {
        id: 'var_ridgeline-pack-65',
        productId: 'prod_ridgeline-pack',
        title: '65 L',
        price: 21900,
        available: 2,
      },
    ],
  },
  {
    id: 'prod_day-pack',
    title: 'Day Pack',
    description: 'Lightweight 20-litre pack with a hydration sleeve and a padded laptop pocket.',
    category: 'Packs',
    currency: 'USD',
    variants: [
      {
        id: 'var_day-pack-graphite',
        productId: 'prod_day-pack',
        title: 'Graphite',
        price: 6500,
        available: 14,
      },
      {
        id: 'var_day-pack-rust',
        productId: 'prod_day-pack',
        title: 'Rust',
        price: 6500,
        available: 8,
      },
    ],
  },
  {
    id: 'prod_merino-socks',
    title: 'Merino Hiking Socks',
    description: 'Cushioned merino-blend crew socks. Sold as a pair.',
    category: 'Clothing',
    currency: 'USD',
    variants: [
      {
        id: 'var_merino-socks-m',
        productId: 'prod_merino-socks',
        title: 'Medium',
        price: 1600,
        available: 60,
      },
      {
        id: 'var_merino-socks-l',
        productId: 'prod_merino-socks',
        title: 'Large',
        price: 1600,
        available: 45,
      },
    ],
  },
  {
    id: 'prod_water-filter',
    title: 'Stream Water Filter',
    description: 'Squeeze filter that removes bacteria and protozoa. Good for 1,500 litres.',
    category: 'Camp kitchen',
    currency: 'USD',
    variants: [
      {
        id: 'var_water-filter',
        productId: 'prod_water-filter',
        title: 'One size',
        price: 3800,
        available: 25,
      },
    ],
  },
];

/** Demo discount codes. EXPIRED20 exists to show what an expired code looks like. */
export const DEMO_DISCOUNTS: readonly DiscountRule[] = [
  { code: 'WELCOME10', kind: 'percent', value: 1000 },
  { code: 'SAVE5', kind: 'fixed', value: 500, minSubtotal: 2500 },
  { code: 'FREESHIP', kind: 'free_shipping', value: 0, minSubtotal: 5000 },
  { code: 'EXPIRED20', kind: 'percent', value: 2000, expiresAt: '2026-01-01T00:00:00Z' },
];
