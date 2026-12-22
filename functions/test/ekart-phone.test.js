// EKART refuses a shipment when the alternate phone equals the delivery phone (run with `npm test`).
const test = require('node:test');
const assert = require('node:assert/strict');
const { alternatePhone } = require('../lib/ekart.js');

test('alternate phone is never the delivery phone', () => {
  // the 20 Dec failure: billing phone is the same number as the delivery phone
  assert.equal(alternatePhone('8328302078', ['+91 83283 02078', undefined, '9876543210', '9494080479']), '9876543210');
  assert.equal(alternatePhone('8328302078', ['8328302078', '', '8328302078', '9494080479']), '9494080479');
  assert.equal(alternatePhone('9000000001', ['9000000002']), '9000000002');
});

test('invalid numbers are skipped', () => {
  assert.equal(alternatePhone('9000000001', ['12345', 'abc', null, '5000000000', '7000000003']), '7000000003');
  assert.equal(alternatePhone('9000000001', []), '');
  assert.equal(alternatePhone('9494080479', ['9494080479', '9876543210', '9494080479']), '9876543210');
});
