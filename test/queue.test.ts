import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/db";

// Runs against the database in DATABASE_URL (vitest.config.ts points it at TEST_DATABASE_URL). All data is wiped between tests.
const app = createApp();

async function reset() {
  await prisma.$executeRaw`TRUNCATE "Payment", "Ticket", "Counter", "Service", "Patient", "QueueSequence" CASCADE`;
}

async function setup() {
  const service = (await request(app).post("/services").send({ code: "c", name: "Consultation", priceMinor: 5000 })).body;
  const counterA = (await request(app).post("/counters").send({ name: "Room 1", serviceId: service.id })).body;
  const counterB = (await request(app).post("/counters").send({ name: "Room 2", serviceId: service.id })).body;
  return { service, counterA, counterB };
}

async function paidTicket(serviceId: string, name: string) {
  const patient = (await request(app).post("/patients").send({ name })).body;
  const ticket = (await request(app).post("/tickets").send({ patientId: patient.id, serviceId })).body;
  const res = await request(app)
    .post(`/payments/${ticket.payment.id}/confirm`)
    .send({ method: "CASH", receivedBy: "cashier-1" });
  expect(res.status).toBe(200);
  return res.body;
}

beforeEach(reset);
afterAll(async () => {
  await reset();
  await prisma.$disconnect();
});

describe("pay-first queue flow", () => {
  it("only queues a ticket once it is paid, then numbers it per service", async () => {
    const { service } = await setup();
    expect(service.code).toBe("C");

    const patient = (await request(app).post("/patients").send({ name: "Ama Mensah", phone: "0241234567" })).body;
    const created = await request(app).post("/tickets").send({ patientId: patient.id, serviceId: service.id });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe("AWAITING_PAYMENT");
    expect(created.body.code).toBeNull();
    expect(created.body.payment).toMatchObject({ status: "PENDING", amountMinor: 5000 });

    const queueBefore = (await request(app).get(`/services/${service.id}/queue`)).body;
    expect(queueBefore.waitingCount).toBe(0);

    const paid = await request(app)
      .post(`/payments/${created.body.payment.id}/confirm`)
      .send({ method: "MOBILE_MONEY", reference: "MOMO-123", receivedBy: "cashier-1" });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: "WAITING", number: 1, code: "C-001" });

    const again = await request(app)
      .post(`/payments/${created.body.payment.id}/confirm`)
      .send({ method: "CASH", receivedBy: "cashier-1" });
    expect(again.status).toBe(409);

    const second = await paidTicket(service.id, "Kofi Boateng");
    expect(second.code).toBe("C-002");

    const status = (await request(app).get(`/tickets/${second.id}`)).body;
    expect(status.position).toBe(2);
    expect(status.estimatedWaitMinutes).toBeTypeOf("number");
  });

  it("requires a reference for non-cash payments", async () => {
    const { service } = await setup();
    const patient = (await request(app).post("/patients").send({ name: "Esi" })).body;
    const ticket = (await request(app).post("/tickets").send({ patientId: patient.id, serviceId: service.id })).body;
    const res = await request(app)
      .post(`/payments/${ticket.payment.id}/confirm`)
      .send({ method: "CARD", receivedBy: "cashier-1" });
    expect(res.status).toBe(400);
  });

  it("rejects a second active ticket for the same patient and service", async () => {
    const { service } = await setup();
    const patient = (await request(app).post("/patients").send({ name: "Yaw" })).body;
    await request(app).post("/tickets").send({ patientId: patient.id, serviceId: service.id }).expect(201);
    await request(app).post("/tickets").send({ patientId: patient.id, serviceId: service.id }).expect(409);
  });

  it("calls patients in payment order, one at a time per counter", async () => {
    const { service, counterA } = await setup();
    const first = await paidTicket(service.id, "First");
    const second = await paidTicket(service.id, "Second");

    const call1 = await request(app).post(`/counters/${counterA.id}/call-next`).expect(200);
    expect(call1.body.ticket).toMatchObject({ id: first.id, status: "CALLED" });

    // Must finish the current patient before calling another
    await request(app).post(`/counters/${counterA.id}/call-next`).expect(409);

    await request(app).post(`/tickets/${first.id}/complete`).expect(200);
    await request(app).post(`/tickets/${first.id}/complete`).expect(409);

    const call2 = await request(app).post(`/counters/${counterA.id}/call-next`).expect(200);
    expect(call2.body.ticket.id).toBe(second.id);
    await request(app).post(`/tickets/${second.id}/skip`).expect(200);

    const empty = await request(app).post(`/counters/${counterA.id}/call-next`).expect(200);
    expect(empty.body.ticket).toBeNull();
  });

  it("never gives the same patient to two counters calling at once", async () => {
    const { service, counterA, counterB } = await setup();
    await paidTicket(service.id, "One");
    await paidTicket(service.id, "Two");

    const [a, b] = await Promise.all([
      request(app).post(`/counters/${counterA.id}/call-next`),
      request(app).post(`/counters/${counterB.id}/call-next`),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.ticket.id).not.toBe(b.body.ticket.id);
  });

  it("hands out unique numbers when payments are confirmed at the same moment", async () => {
    const { service } = await setup();
    const tickets = [];
    for (const name of ["A", "B", "C", "D", "E"]) {
      const patient = (await request(app).post("/patients").send({ name })).body;
      tickets.push((await request(app).post("/tickets").send({ patientId: patient.id, serviceId: service.id })).body);
    }
    const results = await Promise.all(
      tickets.map((t) =>
        request(app).post(`/payments/${t.payment.id}/confirm`).send({ method: "CASH", receivedBy: "cashier-1" }),
      ),
    );
    const numbers = results.map((r) => r.body.number).sort();
    expect(numbers).toEqual([1, 2, 3, 4, 5]);
  });

  it("cancels unpaid tickets and flags refunds for paid ones", async () => {
    const { service, counterA } = await setup();
    const patient = (await request(app).post("/patients").send({ name: "Unpaid" })).body;
    const unpaid = (await request(app).post("/tickets").send({ patientId: patient.id, serviceId: service.id })).body;
    const cancelled = await request(app).post(`/tickets/${unpaid.id}/cancel`).expect(200);
    expect(cancelled.body.refundDue).toBe(false);
    expect(cancelled.body.ticket.payment.status).toBe("CANCELLED");

    const paid = await paidTicket(service.id, "Paid");
    const refund = await request(app).post(`/tickets/${paid.id}/cancel`).expect(200);
    expect(refund.body.refundDue).toBe(true);

    // Cancelled tickets are not called
    const call = await request(app).post(`/counters/${counterA.id}/call-next`).expect(200);
    expect(call.body.ticket).toBeNull();
  });

  it("returns clear errors for bad input", async () => {
    await request(app).post("/patients").send({}).expect(400);
    await request(app).get("/tickets/not-a-uuid").expect(400);
    await request(app).get("/tickets/00000000-0000-4000-8000-000000000000").expect(404);
    await request(app).get("/nope").expect(404);
  });
});
