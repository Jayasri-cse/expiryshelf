// Pure business logic. No database here, so it can be unit tested on its own.
const DAY = 86400000;

const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

// Days from today until the expiry date (negative = already expired)
const daysLeft = (expiry) => Math.round((new Date(expiry) - today()) / DAY);

// expired | within30 | within90 | ok
const status = (expiry) => {
  const d = daysLeft(expiry);
  return d < 0 ? "expired" : d <= 30 ? "within30" : d <= 90 ? "within90" : "ok";
};

// FEFO = First Expiry, First Out.
// Takes `need` units from the batch that expires first, then the next one.
// Expired batches are never used. If stock is not enough, nothing is changed.
function fefo(batches, need) {
  const usable = batches
    .filter((b) => b.quantity > 0 && status(b.expiryDate) !== "expired")
    .sort((a, b) => a.expiryDate - b.expiryDate);

  const have = usable.reduce((sum, b) => sum + b.quantity, 0);
  if (need > have) return { ok: false, have };

  let left = need;
  const taken = [];
  for (const b of usable) {
    if (left <= 0) break;
    const qty = Math.min(b.quantity, left);
    b.quantity -= qty;
    left -= qty;
    taken.push({ batchNo: b.batchNo, qty, expiryDate: b.expiryDate });
  }
  return { ok: true, taken };
}

module.exports = { daysLeft, status, fefo };
