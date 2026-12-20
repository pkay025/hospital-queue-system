import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { idParam, notFound, parse } from "../lib/http";
import { getQueue } from "../services/queue";

export const servicesRouter = Router();

const createService = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z]{1,3}$/, "1-3 letters, e.g. C or LAB"),
  name: z.string().trim().min(1),
  priceMinor: z.number().int().nonnegative(),
});

const updateService = createService.omit({ code: true }).partial().extend({ active: z.boolean().optional() });

servicesRouter.get("/", async (_req, res) => {
  res.json(await prisma.service.findMany({ orderBy: { name: "asc" }, include: { counters: true } }));
});

servicesRouter.post("/", async (req, res) => {
  const service = await prisma.service.create({ data: parse(createService, req.body) });
  res.status(201).json(service);
});

servicesRouter.patch("/:id", async (req, res) => {
  const { id } = parse(idParam, req.params);
  const data = parse(updateService, req.body);
  const exists = await prisma.service.findUnique({ where: { id } });
  if (!exists) throw notFound("Service");
  res.json(await prisma.service.update({ where: { id }, data }));
});

/** Live queue for one department: who is being served and who is waiting. */
servicesRouter.get("/:id/queue", async (req, res) => {
  const { id } = parse(idParam, req.params);
  res.json(await getQueue(id));
});
