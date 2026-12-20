import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { idParam, notFound, parse } from "../lib/http";
import { confirmPayment } from "../services/queue";

export const paymentsRouter = Router();

/** Cashier view: GET /payments?status=PENDING */
paymentsRouter.get("/", async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(["PENDING", "PAID", "CANCELLED"]).optional() }), req.query);
  const payments = await prisma.payment.findMany({
    where: { status },
    orderBy: { createdAt: "asc" },
    take: 100,
    include: { ticket: { include: { patient: true, service: true } } },
  });
  res.json(payments);
});

paymentsRouter.get("/:id", async (req, res) => {
  const { id } = parse(idParam, req.params);
  const payment = await prisma.payment.findUnique({
    where: { id },
    include: { ticket: { include: { patient: true, service: true } } },
  });
  if (!payment) throw notFound("Payment");
  res.json(payment);
});

const confirmBody = z.object({
  method: z.enum(["CASH", "CARD", "MOBILE_MONEY", "INSURANCE"]),
  reference: z.string().trim().min(1).optional(),
  receivedBy: z.string().trim().min(1),
});

/** Cashier records a manual payment; the ticket gets its number and joins the queue. */
paymentsRouter.post("/:id/confirm", async (req, res) => {
  const { id } = parse(idParam, req.params);
  const body = parse(confirmBody, req.body);
  if (body.method !== "CASH" && !body.reference) {
    // Card slips, MoMo transaction IDs and insurance claims should be traceable.
    return void res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: `A reference is required for ${body.method} payments` },
    });
  }
  res.json(await confirmPayment(id, body));
});
