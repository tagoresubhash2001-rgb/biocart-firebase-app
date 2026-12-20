// Owner rules of 20 Dec 2026: seller signup, stock flags, checkout money, review reasons (run with `npm test`).
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateOnboarding, cleanIndianPhone } = require('../lib/vendorOnboarding.js');
const { stockFlags, LOW_STOCK_AT } = require('../lib/policyAdmin.js');
const { DEFAULT_POLICY, COD_FLOOR_PAISE } = require('../lib/core.js');
const { shippingFor } = require('../lib/pricing.js');
const { STAR_MEANING, STAR_REASONS } = require('../lib/reviews.js');

const good = {
  firmName: 'Green Roots Farms', ownerName: 'Test Owner', phone: '+91 98765 43210',
  addressLine1: '12 Farm Road, Kompally', city: 'Hyderabad', state: 'Telangana', pinCode: '500014',
  gstin: '', udyam: 'udyam-ts-02-0012345',
  bank: { beneficiaryName: 'Green Roots Farms', bankName: 'Test Bank', accountNumber: '123456789012', ifscCode: 'sbin0001234' },
};
const err = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };

test('a complete form passes, Udyam is accepted without GSTIN, values are cleaned', () => {
  const f = validateOnboarding(good);
  assert.equal(f.phone, '9876543210');
  assert.equal(f.udyam, 'UDYAM-TS-02-0012345');
  assert.equal(f.bank.ifscCode, 'SBIN0001234');
  assert.equal(f.bank.accountType, 'current');
  assert.equal(f.address.pinCode, '500014');
});

test('GSTIN is optional, but then Udyam is required; a wrong GSTIN is refused', () => {
  assert.match(err(() => validateOnboarding({ ...good, udyam: '' })), /Udyam/);
  assert.equal(err(() => validateOnboarding({ ...good, udyam: '', gstin: '36ABCDE1234F1Z5' })), '');
  assert.match(err(() => validateOnboarding({ ...good, gstin: '36ABCDE1234' })), /GSTIN/);
});

test('phone, PIN and bank details are checked', () => {
  assert.equal(cleanIndianPhone('09876543210'), '9876543210');
  assert.equal(cleanIndianPhone('5876543210'), '');
  assert.match(err(() => validateOnboarding({ ...good, phone: '12345' })), /mobile/);
  assert.match(err(() => validateOnboarding({ ...good, pinCode: '050001' })), /PIN/);
  assert.match(err(() => validateOnboarding({ ...good, bank: { ...good.bank, accountNumber: '12' } })), /9 to 18/);
  assert.match(err(() => validateOnboarding({ ...good, bank: { ...good.bank, ifscCode: 'SBIN1234' } })), /IFSC/);
  assert.match(err(() => validateOnboarding({ ...good, bank: { ...good.bank, bankName: '' } })), /Bank name/);
});

test('stock: sold out hides the product whatever the count; low stock is 10 or fewer', () => {
  assert.equal(LOW_STOCK_AT, 10);
  assert.deepEqual(stockFlags(50, true), { inStock: false, stockStatus: 'Out of Stock' });
  assert.deepEqual(stockFlags(0, false), { inStock: false, stockStatus: 'Out of Stock' });
  assert.deepEqual(stockFlags(10, false), { inStock: true, stockStatus: 'Low Stock' });
  assert.deepEqual(stockFlags(11, false), { inStock: true, stockStatus: 'In Stock' });
});

test('checkout: ₹99 shipping below ₹1,499, free from ₹1,499; COD floor ₹999', () => {
  assert.equal(shippingFor(149800, DEFAULT_POLICY), 9900);
  assert.equal(shippingFor(149900, DEFAULT_POLICY), 0);
  assert.equal(DEFAULT_POLICY.codMinOrderPaise, 99900);
  assert.equal(COD_FLOOR_PAISE, 99900);
});

test('reviews: every star has a meaning and two reasons', () => {
  for (const s of [1, 2, 3, 4, 5]) {
    assert.ok(STAR_MEANING[s]);
    assert.equal(STAR_REASONS[s].length, 2);
  }
});
