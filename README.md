# Hospital Queue & Payment System

A Node.js + Express + Prisma (PostgreSQL) API that reduces hospital queues: patients pay first, then wait in a separate queue for each department.

## How it works

1. **Reception** registers the patient and issues a ticket for a department (`POST /tickets`). The ticket starts as `AWAITING_PAYMENT` with a pending payment for the service fee.
2. **Cashier** records the manual payment (`POST /payments/:id/confirm`). The ticket gets its number, e.g. `C-014`, and joins the department's queue (`WAITING`).
3. **Counter** calls the next patient (`POST /counters/:id/call-next`) → `CALLED`.
4. **Counter** finishes: `POST /tickets/:id/complete` → `DONE`, or `/skip` if the patient isn't there → `SKIPPED`.

Patients can check their position and estimated wait with `GET /tickets/:id`.

## Setup

Requires Node.js 20+ and PostgreSQL.

```bash
npm install
cp .env.example .env            # then set your Postgres password
npx prisma migrate dev          # creates the tables and the Prisma client
npx prisma db seed              # sample departments and counters
npm run dev                     # http://localhost:3000
```

Create the test database (e.g. `hospital_queue_test`), then run `npx prisma migrate deploy` against it once, and run `npm test`.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | API and database check |
| POST | `/patients` | Register `{ name, phone?, hospitalNumber? }` |
| GET | `/patients?hospitalNumber=&phone=` | Look up patients |
| GET | `/patients/:id` | Patient with recent tickets |
| GET / POST | `/services` | List / create departments `{ code, name, priceMinor }` |
| PATCH | `/services/:id` | Change name, price or `active` |
| GET | `/services/:id/queue` | Now serving + waiting list (for displays) |
| GET / POST | `/counters` | List (`?serviceId=`) / create `{ name, serviceId }` |
| PATCH | `/counters/:id` | Rename or open/close (`active`) |
| POST | `/counters/:id/call-next` | Call the longest-waiting paid patient |
| POST | `/tickets` | Issue a ticket `{ patientId, serviceId }` |
| GET | `/tickets/:id` | Status, position, estimated wait |
| POST | `/tickets/:id/cancel` | Cancel before being called (`refundDue` shows if a refund is owed) |
| POST | `/tickets/:id/complete` | Mark the called patient as served |
| POST | `/tickets/:id/skip` | Mark the called patient as absent |
| GET | `/payments?status=PENDING` | Cashier's list of payments to collect |
| GET | `/payments/:id` | One payment |
| POST | `/payments/:id/confirm` | Record payment `{ method, reference?, receivedBy }` (reference required unless `CASH`) |

Amounts are in pesewas (`5000` = GH₵50.00). Queue days use UTC, which is Ghana's local time.

## Scripts

- `npm run dev`: run with auto-reload
- `npm run build` / `npm start`: compile to `dist/` and run
- `npm test`: integration tests (need `TEST_DATABASE_URL`)
- `npm run typecheck`

## Not yet built

- Staff login and roles. **Every endpoint is currently open**, so don't expose it beyond a trusted network until auth is added.
- Live updates (Server-Sent Events) for waiting-room screens
- Online or mobile-money payment integration
