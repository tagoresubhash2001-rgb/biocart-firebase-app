// Net quantity + automatic SEO text (run with `npm test`; uses the compiled code in lib/).
const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../lib/productText.js');
const { cleanSettlementInput } = require('../lib/index.js');

test('units are normalised to g, kg, ml, L, pcs, pack', () => {
  assert.equal(t.normalizeUnit('Gms'), 'g');
  assert.equal(t.normalizeUnit('KG'), 'kg');
  assert.equal(t.normalizeUnit('litre'), 'L');
  assert.equal(t.normalizeUnit('ML'), 'ml');
  assert.equal(t.normalizeUnit('pieces'), 'pcs');
  assert.equal(t.normalizeUnit('packet'), 'pack');
  assert.equal(t.normalizeUnit('cups'), '');
  assert.equal(t.normalizeUnit(''), '');
});

test('quantity label and grams', () => {
  assert.equal(t.formatQuantity(500, 'g'), '500 g');
  assert.equal(t.formatQuantity('1.5', 'litre'), '1.5 L');
  assert.equal(t.formatQuantity(0, 'g'), '');
  assert.equal(t.formatQuantity(5, 'cups'), '');
  assert.equal(t.quantityToGrams(2, 'kg'), 2000);
  assert.equal(t.quantityToGrams(250, 'ml'), 250);
  assert.equal(t.quantityToGrams(1, 'L'), 1000);
  assert.equal(t.quantityToGrams(12, 'pcs'), undefined);
});

test('SEO title fits 60 characters and carries name, size and brand', () => {
  const title = t.buildSeoTitle({ name: 'Organic Vermicompost', category: 'Organic Fertilizers', quantityLabel: '5 kg' });
  assert.equal(title, 'Organic Vermicompost – 5 kg | Organic Fertilizers | BioCart');
  assert.ok(title.length <= 60);
  const long = t.buildSeoTitle({ name: 'BioCart FSC Ash-Wood Professional Hand Tools Set With Leather Pouch And Extras', category: 'Garden Tools', quantityLabel: '1 pack' });
  assert.ok(long.length <= 60, long);
  assert.ok(long.endsWith('| BioCart'));
  // size is not repeated when the name already has it
  assert.ok(!t.buildSeoTitle({ name: 'Coco Peat 5 kg', quantityLabel: '5 kg' }).includes('– 5 kg'));
});

test('SEO description fits 158 characters, uses the product facts and makes no claims', () => {
  const d = t.buildSeoDescription({ name: 'Neem Oil Spray', category: 'Pest Control', quantityLabel: '250 ml', description: 'Cold-pressed neem oil for leaves. Shake well.' });
  assert.ok(d.length <= 158, d);
  assert.ok(d.startsWith('Buy Neem Oil Spray (250 ml) online at BioCart – Pest Control.'));
  assert.ok(d.includes('Cold-pressed neem oil for leaves.'));
  assert.ok(!/certified|guarantee|\bcures?\b|100%/i.test(d));
  const noDesc = t.buildSeoDescription({ name: 'Jute Grow Bag', category: 'Planters' });
  assert.ok(noDesc.length > 40 && noDesc.length <= 158);
});

test('default description uses only the entered facts', () => {
  assert.equal(
    t.buildDefaultDescription({ name: 'Bone Meal', category: 'Organic Fertilizers', quantityLabel: '1 kg', vendorName: 'Green Farm' }),
    'Bone Meal, 1 kg pack. Category: Organic Fertilizers. Sold by Green Farm on BioCart.'
  );
});

test('bank details: blanks are kept, bad account number / IFSC refused', () => {
  assert.deepEqual(cleanSettlementInput({ accountNumber: '', ifscCode: '', bankName: ' SBI ' }), { bankName: 'SBI' });
  assert.deepEqual(cleanSettlementInput({ accountNumber: '1234 5678 9012', ifscCode: 'sbin0001234' }), { accountNumber: '123456789012', ifscCode: 'SBIN0001234' });
  assert.throws(() => cleanSettlementInput({ accountNumber: '12ab' }), /9 to 18 digits/);
  assert.throws(() => cleanSettlementInput({ ifscCode: 'SBIN123' }), /IFSC/);
  assert.deepEqual(cleanSettlementInput({ accountType: 'Savings', cycle: 'daily' }), { accountType: 'savings' });
});
