import { isHoldingMf } from './resources';

export type HoldingItemHint = { asset_class?: string | null; name?: string | null; symbol?: string | null };
type Item = { id: number; name: string };

/** Default savings item for purchases/SIPs from asset class and security name. */
export function suggestHoldingItem(v: HoldingItemHint, items: Item[]): number | null {
  const find = (name: string) => items.find((i) => i.name === name)?.id ?? null;
  const label = `${v.name || ''} ${v.symbol || ''}`.toLowerCase();

  if (isHoldingMf(v.asset_class)) {
    if (/elss|tax\s*saver/i.test(label)) return find('ELSS');
    if (/nps|national pension/i.test(label)) return find('NPS');
    if (/index|nifty|sensex|nifty50|nifty 50|benchmark/i.test(label)) return find('Index fund SIP');
    return find('Mutual funds');
  }

  const ac = v.asset_class || '';
  if (ac === 'stock' || ac === 'etf') return find('Stocks');
  if (ac === 'foreign') return find('Stocks');
  if (ac === 'gold') return find('Gold');
  if (ac === 'fd') return find('Fixed deposit');
  if (ac === 'retirement') {
    if (/nps/i.test(label)) return find('NPS');
    return find('PPF');
  }
  if (ac === 'bonds' || ac === 'crypto' || ac === 'other') return find('Other');
  return find('Other');
}