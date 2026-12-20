import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { idParam, notFound, parse } from "../lib/http";

export const patientsRouter = Router();

const createPatient = z.object({
  name: z.string().trim().min(1),
  phone: z.string().trim().min(7).max(20).optional(),
  hospitalNumber: z.string().trim().min(1).optional(),
});

patientsRouter.post("/", async (req, res) => {
  const data = parse(createPatient, req.body);
  const patient = await prisma.patient.create({ data });
  res.status(201).json(patient);
});

// Reception lookup: GET /patients?hospitalNumber=... or ?phone=...
const searchPatients = z.object({
  hospitalNumber: z.string().optional(),
  phone: z.string().optional(),
});

patientsRouter.get("/", async (req, res) => {
  const { hospitalNumber, phone } = parse(searchPatients, req.query);
  const patients = await prisma.patient.findMany({
    where: { hospitalNumber, phone },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  res.json(patients);
});

patientsRouter.get("/:id", async (req, res) => {
  const { id } = parse(idParam, req.params);
  const patient = await prisma.patient.findUnique({
    where: { id },
    include: { tickets: { orderBy: { createdAt: "desc" }, take: 20, include: { service: true } } },
  });
  if (!patient) throw notFound("Patient");
  res.json(patient);
});
