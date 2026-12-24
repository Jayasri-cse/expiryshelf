# ExpiryShelf – Medicine Expiry Tracker
Live Demo: https://expiryshelf.onrender.com/

Full-stack inventory app for small pharmacies. It tracks medicine batches, warns about expiry, and sells stock using **FEFO** (First Expiry, First Out).

## Features
- JWT login with two roles: owner and staff (the first account becomes the owner)
- Medicines with multiple batches, each with its own expiry date
- Dashboard: expired, within 30 days, within 90 days, low stock, money stuck in expired stock
- FEFO selling: the earliest-expiring batch is used first, expired batches are skipped, negative stock is rejected
- Loss report and "write off expired" (owner only)
- CSV import and staff management (owner only)
- Daily 8 AM expiry check (node-cron) and an activity log
- Unit tests for the FEFO and expiry logic (`npm test`)

## Tech
Node.js, Express, MongoDB (Mongoose), JWT, bcrypt, node-cron, vanilla JS frontend served by the same server.

## Run locally
```
npm install
npm test
```
Create a `.env` file:
```
MONGODB_URI=your_mongodb_connection_string
JWT_SECRET=any_long_random_text
```
Then `npm start` and open http://localhost:3000

## Deploy (free tiers)
1. **MongoDB Atlas**: create a free cluster, add a database user, under Network Access allow `0.0.0.0/0`, copy the connection string.
2. **GitHub**: push these files. Keep `logic.js`, `server.js`, `test.js`, `package.json`, `README.md` in the root and `index.html` inside the `public` folder.
3. **Render**: New → Web Service → pick the repo.
   - Build command: `npm install`
   - Start command: `npm start`
   - Environment variables: `MONGODB_URI` and `JWT_SECRET`
4. Open the Render URL, create the owner account, add medicines.

The free Render plan sleeps when idle, so the first load can take about a minute.

## How FEFO works (`logic.js`)
1. Keep only batches with stock that are not expired.
2. Sort them by expiry date, earliest first.
3. If total usable stock is less than the request, reject and change nothing.
4. Otherwise take from the first batch, then the next, until the request is filled.

## Possible improvements
Rate limiting, email or WhatsApp alerts from the cron job, barcode scanning, PDF reports.
