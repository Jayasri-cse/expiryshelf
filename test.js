const assert = require("assert");
const { fefo, status } = require("./logic");

const d = (n) => { const x = new Date(); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + n); return x; };

// 1. FEFO takes the earliest-expiring batch first, then spills to the next
let batches = [
  { batchNo: "AM12", quantity: 60, expiryDate: d(300) },
  { batchNo: "AM07", quantity: 25, expiryDate: d(18) },
];
let r = fefo(batches, 30);
assert.ok(r.ok);
assert.deepStrictEqual(r.taken.map((t) => [t.batchNo, t.qty]), [["AM07", 25], ["AM12", 5]]);
assert.strictEqual(batches.find((b) => b.batchNo === "AM12").quantity, 55);

// 2. Expired batches are skipped
batches = [
  { batchNo: "PC21", quantity: 40, expiryDate: d(-12) },
  { batchNo: "PC34", quantity: 120, expiryDate: d(210) },
];
r = fefo(batches, 10);
assert.deepStrictEqual(r.taken.map((t) => t.batchNo), ["PC34"]);
assert.strictEqual(batches[0].quantity, 40);

// 3. Not enough usable stock: rejected and nothing is deducted
batches = [{ batchNo: "CS03", quantity: 6, expiryDate: d(25) }];
r = fefo(batches, 50);
assert.strictEqual(r.ok, false);
assert.strictEqual(r.have, 6);
assert.strictEqual(batches[0].quantity, 6);

// 4. Status boundaries
assert.strictEqual(status(d(-1)), "expired");
assert.strictEqual(status(d(0)), "within30");
assert.strictEqual(status(d(30)), "within30");
assert.strictEqual(status(d(31)), "within90");
assert.strictEqual(status(d(90)), "within90");
assert.strictEqual(status(d(91)), "ok");

console.log("All tests passed");
