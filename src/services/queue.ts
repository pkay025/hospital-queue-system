import { prisma } from "../db";
import { config } from "../config";
import { conflict, HttpError, notFound } from "../lib/http";
import type { PaymentMethod } from "../generated/prisma/client";

const ACTIVE_STATUSES = ["AWAITING_PAYMENT", "WAITING", "CALLED"] as const;

const ticketInclude = {
  patient: true,
  service: true,
  counter: true,
  payment: true,
} as const;

/** Today's queue day as YYYY-MM-DD (UTC; Ghana is UTC+0). */
export function queueDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function formatTicketCode(serviceCode: string, number: number): string {
  return `${serviceCode}-${String(number).padStart(3, "0")}`;
}

/** Step 1 (reception): create a ticket and its pending payment. It joins the queue once paid. */
export async function createTicket(patientId: string, serviceId: string) {
  const [patient, service] = await Promise.all([
    prisma.patient.findUnique({ where: { id: patientId } }),
    prisma.service.findUnique({ where: { id: serviceId } }),
  ]);
  if (!patient) throw notFound("Patient");
  if (!service) throw notFound("Service");
  if (!service.active) throw conflict(`${service.name} is not accepting patients`);

  const existing = await prisma.ticket.findFirst({
    where: { patientId, serviceId, status: { in: [...ACTIVE_STATUSES] } },
  });
  if (existing) {
    throw conflict(`Patient already has an active ${service.name} ticket (${existing.id})`);
  }

  return prisma.ticket.create({
    data: {
      patientId,
      serviceId,
      payment: { create: { amountMinor: service.priceMinor } },
    },
    include: ticketInclude,
  });
}

/** Step 2 (cashier): record a manual payment. This gives the ticket its number and puts it in the queue. */
export async function confirmPayment(
  paymentId: string,
  input: { method: PaymentMethod; reference?: string; receivedBy: string },
) {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const updated = await tx.payment.updateMany({
      where: { id: paymentId, status: "PENDING" },
      data: { status: "PAID", method: input.method, reference: input.reference, receivedBy: input.receivedBy, paidAt: now },
    });
    if (updated.count === 0) {
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw notFound("Payment");
      throw conflict(`Payment is already ${payment.status}`);
    }

    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { ticket: { include: { service: true } } },
    });
    const { ticket } = payment;
    const day = queueDay(now);

    // Atomic per-service, per-day counter: safe when two cashiers confirm at the same moment.
    const [{ lastNumber }] = await tx.$queryRaw<{ lastNumber: number }[]>`
      INSERT INTO "QueueSequence" ("serviceId", "queueDate", "lastNumber")
      VALUES (${ticket.serviceId}, ${day}::date, 1)
      ON CONFLICT ("serviceId", "queueDate")
      DO UPDATE SET "lastNumber" = "QueueSequence"."lastNumber" + 1
      RETURNING "lastNumber"`;

    return tx.ticket.update({
      where: { id: ticket.id },
      data: {
        status: "WAITING",
        queueDate: new Date(`${day}T00:00:00Z`),
        number: lastNumber,
        code: formatTicketCode(ticket.service.code, lastNumber),
        queuedAt: now,
      },
      include: ticketInclude,
    });
  });
}

/** Cancel a ticket that has not been called yet. Refunds for paid tickets are handled manually. */
export async function cancelTicket(ticketId: string) {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.ticket.updateMany({
      where: { id: ticketId, status: { in: ["AWAITING_PAYMENT", "WAITING"] } },
      data: { status: "CANCELLED", completedAt: new Date() },
    });
    if (updated.count === 0) {
      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) throw notFound("Ticket");
      throw conflict(`Cannot cancel a ticket that is ${ticket.status}`);
    }
    await tx.payment.updateMany({
      where: { ticketId, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    const ticket = await tx.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: ticketInclude });
    return { ticket, refundDue: ticket.payment?.status === "PAID" };
  });
}

/**
 * Step 3 (counter): call the longest-waiting paid ticket in this counter's service.
 * Returns null when the queue is empty.
 */
export async function callNext(counterId: string) {
  return prisma.$transaction(async (tx) => {
    // Lock the counter so a double-click can't call two patients to one desk.
    const counters = await tx.$queryRaw<{ id: string; serviceId: string; active: boolean }[]>`
      SELECT "id", "serviceId", "active" FROM "Counter" WHERE "id" = ${counterId} FOR UPDATE`;
    const counter = counters[0];
    if (!counter) throw notFound("Counter");
    if (!counter.active) throw conflict("Counter is closed");

    const current = await tx.ticket.findFirst({ where: { counterId, status: "CALLED" } });
    if (current) {
      throw conflict(`Counter is still serving ${current.code}; complete or skip it first`);
    }

    // SKIP LOCKED lets several counters for the same service call at once without taking the same patient.
    const next = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Ticket"
      WHERE "serviceId" = ${counter.serviceId} AND "status" = 'WAITING'::"TicketStatus"
      ORDER BY "queuedAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED`;
    if (next.length === 0) return null;

    return tx.ticket.update({
      where: { id: next[0].id },
      data: { status: "CALLED", counterId, calledAt: new Date() },
      include: ticketInclude,
    });
  });
}

/** Step 4 (counter): finish with the called patient, either served (DONE) or not present (SKIPPED). */
export async function finishTicket(ticketId: string, outcome: "DONE" | "SKIPPED") {
  const updated = await prisma.ticket.updateMany({
    where: { id: ticketId, status: "CALLED" },
    data: { status: outcome, completedAt: new Date() },
  });
  if (updated.count === 0) {
    const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw notFound("Ticket");
    throw conflict(`Only a CALLED ticket can be marked ${outcome}; this one is ${ticket.status}`);
  }
  return prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: ticketInclude });
}

/** Average minutes per patient over the service's last 20 served tickets, or the configured default. */
async function averageServiceMinutes(serviceId: string): Promise<number> {
  const recent = await prisma.ticket.findMany({
    where: { serviceId, status: "DONE", calledAt: { not: null }, completedAt: { not: null } },
    orderBy: { completedAt: "desc" },
    take: 20,
    select: { calledAt: true, completedAt: true },
  });
  if (recent.length === 0) return config.defaultServiceMinutes;
  const totalMs = recent.reduce((sum, t) => sum + (t.completedAt!.getTime() - t.calledAt!.getTime()), 0);
  return totalMs / recent.length / 60_000;
}

/** A ticket plus, while waiting, its place in line and an estimated wait. */
export async function getTicketStatus(ticketId: string) {
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId }, include: ticketInclude });
  if (!ticket) throw notFound("Ticket");
  if (ticket.status !== "WAITING" || !ticket.queuedAt) {
    return { ticket, position: null, estimatedWaitMinutes: null };
  }

  const [ahead, openCounters, avgMinutes] = await Promise.all([
    prisma.ticket.count({
      where: { serviceId: ticket.serviceId, status: "WAITING", queuedAt: { lt: ticket.queuedAt } },
    }),
    prisma.counter.count({ where: { serviceId: ticket.serviceId, active: true } }),
    averageServiceMinutes(ticket.serviceId),
  ]);

  return {
    ticket,
    position: ahead + 1,
    estimatedWaitMinutes: Math.round((ahead * avgMinutes) / Math.max(openCounters, 1)),
  };
}

/** Snapshot of one department's queue, e.g. for a waiting-room display. */
export async function getQueue(serviceId: string) {
  const service = await prisma.service.findUnique({ where: { id: serviceId } });
  if (!service) throw new HttpError(404, "Service not found", "NOT_FOUND");

  const [nowServing, waiting] = await Promise.all([
    prisma.ticket.findMany({
      where: { serviceId, status: "CALLED" },
      orderBy: { calledAt: "desc" },
      select: { id: true, code: true, calledAt: true, counter: { select: { id: true, name: true } } },
    }),
    prisma.ticket.findMany({
      where: { serviceId, status: "WAITING" },
      orderBy: { queuedAt: "asc" },
      select: { id: true, code: true, queuedAt: true },
    }),
  ]);

  return {
    service,
    nowServing,
    waiting: waiting.map((t, i) => ({ ...t, position: i + 1 })),
    waitingCount: waiting.length,
  };
}
