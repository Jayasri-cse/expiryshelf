require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cron = require("node-cron");
const path = require("path");
const { parse } = require("csv-parse/sync");
const { daysLeft, status, fefo } = require("./logic");

const app = express();
app.use(express.json({ limit: "2mb" }));
const SECRET = process.env.JWT_SECRET || "change-this-secret";

/* ---------- Models ---------- */
const User = mongoose.model("User", new mongoose.Schema({
  name: String,
  email: { type: String, unique: true, lowercase: true },
  password: String,
  role: { type: String, enum: ["owner", "staff"], default: "staff" },
}));

const batchSchema = new mongoose.Schema({
  batchNo: String,
  quantity: { type: Number, min: 0 },
  expiryDate: Date,
  purchasePrice: { type: Number, default: 0 },
});

const Medicine = mongoose.model("Medicine", new mongoose.Schema({
  name: { type: String, required: true },
  mrp: { type: Number, default: 0 },
  reorderLevel: { type: Number, default: 10 },
  batches: [batchSchema],
}, { timestamps: true }));

const Log = mongoose.model("Log", new mongoose.Schema({
  medicine: String, type: String, quantity: Number, detail: String, user: String,
}, { timestamps: true }));

/* ---------- Helpers ---------- */
const sign = (u) => jwt.sign({ id: u._id, name: u.name, role: u.role }, SECRET, { expiresIn: "7d" });
const publicUser = (u) => ({ id: u._id, name: u.name, email: u.email, role: u.role });
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Wrap async handlers so errors become clean JSON responses
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => res.status(400).json({ message: e.message }));

// Auth middleware. auth() = any logged-in user, auth(["owner"]) = owner only
const auth = (roles) => (req, res, next) => {
  try {
    req.user = jwt.verify((req.headers.authorization || "").replace("Bearer ", ""), SECRET);
  } catch {
    return res.status(401).json({ message: "Please log in again" });
  }
  if (roles && !roles.includes(req.user.role)) return res.status(403).json({ message: "Only the owner can do this" });
  next();
};

const cleanBatch = (b) => {
  if (!b || !b.batchNo || !(+b.quantity > 0) || isNaN(new Date(b.expiryDate))) {
    throw new Error("Batch number, quantity above 0 and a valid expiry date are required");
  }
  return { batchNo: String(b.batchNo).trim(), quantity: +b.quantity, expiryDate: new Date(b.expiryDate), purchasePrice: +b.purchasePrice || 0 };
};

const view = (m) => ({
  id: m._id, name: m.name, mrp: m.mrp, reorderLevel: m.reorderLevel,
  total: m.batches.reduce((s, b) => s + b.quantity, 0),
  batches: m.batches.slice().sort((a, b) => a.expiryDate - b.expiryDate).map((b) => ({
    batchNo: b.batchNo, quantity: b.quantity, purchasePrice: b.purchasePrice,
    expiryDate: b.expiryDate.toISOString().slice(0, 10),
    status: status(b.expiryDate), daysLeft: daysLeft(b.expiryDate),
  })),
});

/* ---------- Auth ---------- */
app.get("/api/auth/status", wrap(async (req, res) => res.json({ hasOwner: (await User.countDocuments()) > 0 })));

// Only works once: the first account becomes the owner
app.post("/api/auth/register", wrap(async (req, res) => {
  if (await User.countDocuments()) return res.status(403).json({ message: "An owner already exists. Log in and add staff from the Admin tab." });
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 6) throw new Error("Name, email and a password of 6+ characters are required");
  const u = await User.create({ name, email, password: await bcrypt.hash(password, 10), role: "owner" });
  res.json({ token: sign(u), user: publicUser(u) });
}));

app.post("/api/auth/login", wrap(async (req, res) => {
  const u = await User.findOne({ email: String(req.body.email || "").toLowerCase() });
  if (!u || !(await bcrypt.compare(req.body.password || "", u.password))) return res.status(401).json({ message: "Wrong email or password" });
  res.json({ token: sign(u), user: publicUser(u) });
}));

app.get("/api/users", auth(["owner"]), wrap(async (req, res) => res.json((await User.find()).map(publicUser))));

app.post("/api/users", auth(["owner"]), wrap(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 6) throw new Error("Name, email and a password of 6+ characters are required");
  if (await User.findOne({ email: email.toLowerCase() })) throw new Error("That email is already used");
  const u = await User.create({ name, email, password: await bcrypt.hash(password, 10), role: "staff" });
  res.json({ user: publicUser(u), message: `Staff account created for ${u.name}` });
}));

/* ---------- Medicines & batches ---------- */
app.get("/api/medicines", auth(), wrap(async (req, res) => {
  const q = req.query.search ? { name: new RegExp(escRe(req.query.search), "i") } : {};
  res.json((await Medicine.find(q).sort("name")).map(view));
}));

app.post("/api/medicines", auth(), wrap(async (req, res) => {
  const { name, mrp, reorderLevel, batch } = req.body;
  if (!name || !name.trim()) throw new Error("Medicine name is required");
  const m = await Medicine.create({ name: name.trim(), mrp: +mrp || 0, reorderLevel: +reorderLevel || 10, batches: [cleanBatch(batch)] });
  await Log.create({ medicine: m.name, type: "stock_in", quantity: m.batches[0].quantity, detail: `Batch ${m.batches[0].batchNo}`, user: req.user.name });
  res.json(view(m));
}));

app.post("/api/medicines/:id/batches", auth(), wrap(async (req, res) => {
  const m = await Medicine.findById(req.params.id);
  if (!m) throw new Error("Medicine not found");
  const b = cleanBatch(req.body);
  m.batches.push(b);
  await m.save();
  await Log.create({ medicine: m.name, type: "stock_in", quantity: b.quantity, detail: `Batch ${b.batchNo}`, user: req.user.name });
  res.json(view(m));
}));

app.delete("/api/medicines/:id", auth(["owner"]), wrap(async (req, res) => {
  await Medicine.findByIdAndDelete(req.params.id);
  res.json({ message: "Medicine deleted" });
}));

/* ---------- Stock out (FEFO) ---------- */
app.post("/api/stock/out", auth(), wrap(async (req, res) => {
  const { medicineId, quantity, type } = req.body;
  const need = +quantity;
  if (!(need > 0) || !["sale", "dispose"].includes(type)) throw new Error("Enter a quantity above 0 and a valid action");
  const m = await Medicine.findById(medicineId);
  if (!m) throw new Error("Medicine not found");

  const r = fefo(m.batches, need);
  if (!r.ok) return res.status(409).json({ message: `Only ${r.have} usable units of ${m.name} are available. Expired batches are skipped.` });

  m.batches = m.batches.filter((b) => b.quantity > 0);
  await m.save();
  const detail = r.taken.map((t) => `${t.qty} from batch ${t.batchNo}`).join(", ");
  await Log.create({ medicine: m.name, type, quantity: need, detail, user: req.user.name });
  res.json({ taken: r.taken, message: `${type === "sale" ? "Sold" : "Disposed"} ${need} × ${m.name}. Taken: ${detail}.` });
}));

/* ---------- Dashboard, logs, reports ---------- */
app.get("/api/dashboard", auth(), wrap(async (req, res) => {
  const meds = await Medicine.find();
  const counts = { expired: 0, within30: 0, within90: 0, ok: 0 };
  const units = { ...counts };
  const urgent = [];
  let loss = 0, low = 0;
  for (const m of meds) {
    let usable = 0;
    for (const b of m.batches) {
      const s = status(b.expiryDate);
      counts[s]++; units[s] += b.quantity;
      if (s === "expired") loss += b.quantity * b.purchasePrice; else usable += b.quantity;
      if (s === "expired" || s === "within30") urgent.push({ medicine: m.name, batchNo: b.batchNo, quantity: b.quantity, status: s, daysLeft: daysLeft(b.expiryDate), expiry: b.expiryDate });
    }
    if (usable <= m.reorderLevel) low++;
  }
  urgent.sort((a, b) => a.expiry - b.expiry);
  res.json({ counts, units, low, loss, urgent });
}));

app.get("/api/logs", auth(), wrap(async (req, res) => res.json(await Log.find().sort("-createdAt").limit(15))));

const expiredItems = async () => {
  const items = [];
  for (const m of await Medicine.find()) for (const b of m.batches) {
    if (status(b.expiryDate) === "expired") items.push({ medicine: m.name, batchNo: b.batchNo, quantity: b.quantity, cost: b.purchasePrice, loss: b.quantity * b.purchasePrice });
  }
  return items;
};

app.get("/api/reports/loss", auth(["owner"]), wrap(async (req, res) => {
  const items = await expiredItems();
  res.json({ items, total: items.reduce((s, i) => s + i.loss, 0) });
}));

app.post("/api/reports/writeoff", auth(["owner"]), wrap(async (req, res) => {
  let n = 0;
  for (const m of await Medicine.find()) {
    const keep = m.batches.filter((b) => status(b.expiryDate) !== "expired");
    const removed = m.batches.length - keep.length;
    if (removed) {
      m.batches = keep; await m.save(); n += removed;
      await Log.create({ medicine: m.name, type: "expired_writeoff", quantity: removed, detail: `${removed} expired batch(es)`, user: req.user.name });
    }
  }
  res.json({ message: `Wrote off ${n} expired batches` });
}));

/* ---------- CSV import (owner) ---------- */
// Columns: name,mrp,reorderLevel,batchNo,quantity,expiryDate,purchasePrice
app.post("/api/import", auth(["owner"]), wrap(async (req, res) => {
  const rows = parse(req.body.csv || "", { columns: (h) => h.map((x) => x.trim()), skip_empty_lines: true, trim: true });
  let imported = 0;
  const errors = [];
  for (const [i, r] of rows.entries()) {
    try {
      if (!r.name) throw new Error("name is missing");
      const batch = cleanBatch(r);
      let m = await Medicine.findOne({ name: new RegExp("^" + escRe(r.name) + "$", "i") });
      if (!m) m = new Medicine({ name: r.name, mrp: +r.mrp || 0, reorderLevel: +r.reorderLevel || 10, batches: [] });
      m.batches.push(batch);
      await m.save();
      imported++;
    } catch (e) { errors.push(`Row ${i + 2}: ${e.message}`); }
  }
  res.json({ imported, errors, message: `Imported ${imported} of ${rows.length} rows` });
}));

/* ---------- Daily expiry check (8 AM) ---------- */
// Right now it logs a summary. Email or WhatsApp sending can be plugged in here.
cron.schedule("0 8 * * *", async () => {
  const soon = [];
  for (const m of await Medicine.find()) for (const b of m.batches) {
    if (status(b.expiryDate) === "within30") soon.push(`${m.name} (${b.batchNo}) in ${daysLeft(b.expiryDate)} days`);
  }
  console.log(`[expiry check] ${soon.length} batches expire within 30 days`, soon);
});

/* ---------- Frontend + start ---------- */
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
mongoose.connect(process.env.MONGODB_URI)
  .then(() => app.listen(PORT, () => console.log(`ExpiryShelf running on port ${PORT}`)))
  .catch((e) => { console.error("MongoDB connection failed:", e.message); process.exit(1); });
