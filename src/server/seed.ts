import { Db } from './db';

type Seed = [string, string, [string, 'M' | 'N' | 'S' | 'I', boolean?, string?][]];
const SEED: Seed[] = [
  ['Travel', '🚕', [['Auto', 'M', true], ['Metro', 'M', true], ['Cab', 'N'], ['Bus', 'M'], ['Fuel', 'M'], ['Flights & trains', 'N']]],
  ['Food', '🍛', [['Groceries', 'M', true], ['Dining out', 'N', true], ['Food delivery', 'N', true], ['Coffee & snacks', 'N', true]]],
  ['Home', '🏠', [['Rent', 'M'], ['Electricity', 'M'], ['Water & gas', 'M'], ['Maintenance', 'M'], ['Household help', 'M'], ['Furniture & appliances', 'N']]],
  ['Bills', '📱', [['Mobile', 'M'], ['Internet', 'M'], ['Streaming', 'N'], ['Software', 'N']]],
  ['Health', '💊', [['Doctor', 'M'], ['Medicines', 'M'], ['Health insurance', 'M'], ['Fitness', 'N']]],
  ['Shopping', '🛍️', [['Clothes', 'N'], ['Electronics', 'N'], ['Personal care', 'N'], ['Gifts', 'N']]],
  ['Fun', '🎬', [['Movies & events', 'N'], ['Holidays', 'N'], ['Hobbies', 'N']]],
  ['Family & learning', '📚', [['Tuition fees', 'M'], ['Courses & books', 'N'], ['Family support', 'M'], ['Donations', 'N']]],
  ['Loans', '🏦', [['EMI', 'M', true, '🏦'], ['Loan interest', 'M'], ['Home loan interest', 'M'], ['Education loan interest', 'M'], ['Bank & card fees', 'M']]],
  ['Insurance', '🛡️', [['Life insurance', 'M'], ['Vehicle insurance', 'M']]],
  ['Investments', '📈', [['Index fund SIP', 'S'], ['Mutual funds', 'S'], ['Stocks', 'S'], ['ELSS', 'S'], ['PPF', 'S'], ['NPS', 'S'], ['Fixed deposit', 'S'], ['Gold', 'S'], ['Other', 'S']]],
  ['Savings', '🎯', [['Goal savings', 'S']]],
  ['Other', '📦', [['Miscellaneous', 'N'], ['Government levies', 'M']]],
  ['Earnings', '💼', [['Salary', 'I'], ['Bonus', 'I'], ['Freelance', 'I'], ['Interest', 'I'], ['Dividends', 'I'], ['Rent received', 'I'], ['Cashback & rewards', 'I'], ['Other income', 'I']]],
];

export async function seedUser(db: Db) {
  const cats: Record<string, number> = {
    M: (await db.insert('categories', { name: 'Mandatory', kind: 'spend', essential: true, sort: 1 })).id,
    N: (await db.insert('categories', { name: 'Non-mandatory', kind: 'spend', essential: false, sort: 2 })).id,
    S: (await db.insert('categories', { name: 'Savings', kind: 'save', sort: 3 })).id,
    I: (await db.insert('categories', { name: 'Income', kind: 'income', sort: 4 })).id,
  };
  for (const [g, icon, items] of SEED) {
    const grp = await db.insert('groups', { name: g, icon });
    for (const [name, c, fav, itemIcon] of items) await db.insert('items', { name, icon: itemIcon || grp.icon, group_id: grp.id, category_id: cats[c], favorite: !!fav });
  }
  await db.insert('accounts', { name: 'Bank account', type: 'bank', sort: 0 });
  await db.insert('accounts', { name: 'Cash', type: 'cash', sort: 1 });
}

/** Savings item for bonds, crypto, and misc holdings (existing users created before this item was seeded). */
export async function ensureOtherInvestmentItem(db: Db) {
  if (await db.one(`select 1 from items i join categories c on c.id=i.category_id where i.name=$1 and c.kind='save' limit 1`, ['Other'])) return;
  const grp = await db.one('select id, icon from groups where name=$1 limit 1', ['Investments']);
  const cat = await db.one(`select id from categories where kind='save' limit 1`);
  if (!grp || !cat) return;
  await db.insert('items', { name: 'Other', icon: grp.icon, group_id: grp.id, category_id: cat.id });
}