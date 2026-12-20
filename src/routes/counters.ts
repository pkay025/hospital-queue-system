import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { idParam, notFound, parse } from "../lib/http";
import { callNext } from "../services/queue";

export const countersRouter = Router();

const createCounter = z.object({
  name: z.string().trim().min(1),
  serviceId: z.string().uuid(),
});

countersRouter.get("/", async (req, res) => {
  const { serviceId } = parse(z.object({ serviceId: z.string().uuid().optional() }), req.query);
  res.json(await prisma.counter.findMany({ where: { serviceId }, orderBy: { name: "asc" } }));
});

countersRouter.post("/", async (req, res) => {
  const data = parse(createCounter, req.body);
  const service = await prisma.service.findUnique({ where: { id: data.serviceId } });
  if (!service) throw notFound("Service");
  res.status(201).json(await prisma.counter.create({ data }));
});

countersRouter.patch("/:id", async (req, res) => {
  const { id } = parse(idParam, req.params);
  const data = parse(z.object({ name: z.string().trim().min(1).optional(), active: z.boolean().optional() }), req.body);
  const exists = await prisma.counter.findUnique({ where: { id } });
  if (!exists) throw notFound("Counter");
  res.json(await prisma.counter.update({ where: { id }, data }));
});

/** Call the next waiting patient to this counter. 200 with the ticket, or 200 with null if nobody is waiting. */
countersRouter.post("/:id/call-next", async (req, res) => {
  const { id } = parse(idParam, req.params);
  res.json({ ticket: await callNext(id) });
});
