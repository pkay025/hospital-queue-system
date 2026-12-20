import { Router } from "express";
import { z } from "zod";
import { idParam, parse } from "../lib/http";
import { cancelTicket, createTicket, finishTicket, getTicketStatus } from "../services/queue";

export const ticketsRouter = Router();

const createTicketBody = z.object({
  patientId: z.string().uuid(),
  serviceId: z.string().uuid(),
});

/** Reception: issue a ticket. It has a pending payment and joins the queue once the cashier confirms it. */
ticketsRouter.post("/", async (req, res) => {
  const { patientId, serviceId } = parse(createTicketBody, req.body);
  res.status(201).json(await createTicket(patientId, serviceId));
});

/** Ticket status, with position and estimated wait while in the queue. */
ticketsRouter.get("/:id", async (req, res) => {
  const { id } = parse(idParam, req.params);
  res.json(await getTicketStatus(id));
});

ticketsRouter.post("/:id/cancel", async (req, res) => {
  const { id } = parse(idParam, req.params);
  res.json(await cancelTicket(id));
});

ticketsRouter.post("/:id/complete", async (req, res) => {
  const { id } = parse(idParam, req.params);
  res.json(await finishTicket(id, "DONE"));
});

ticketsRouter.post("/:id/skip", async (req, res) => {
  const { id } = parse(idParam, req.params);
  res.json(await finishTicket(id, "SKIPPED"));
});
