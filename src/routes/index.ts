import { Router } from "express";
import { prisma } from "../db";
import { countersRouter } from "./counters";
import { patientsRouter } from "./patients";
import { paymentsRouter } from "./payments";
import { servicesRouter } from "./services";
import { ticketsRouter } from "./tickets";

export const routes = Router();

routes.get("/health", async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ status: "ok" });
});

routes.use("/patients", patientsRouter);
routes.use("/services", servicesRouter);
routes.use("/counters", countersRouter);
routes.use("/tickets", ticketsRouter);
routes.use("/payments", paymentsRouter);
