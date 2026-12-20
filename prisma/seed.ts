import { prisma } from "../src/db";

// Starter departments and counters. Prices are in pesewas (5000 = GH₵50.00); adjust to your hospital's fees.
const services = [
  { code: "C", name: "Consultation", priceMinor: 5000, counters: ["Room 1", "Room 2"] },
  { code: "L", name: "Laboratory", priceMinor: 8000, counters: ["Lab Desk"] },
  { code: "P", name: "Pharmacy", priceMinor: 2000, counters: ["Window 1", "Window 2"] },
];

async function main() {
  for (const { counters, ...data } of services) {
    const service = await prisma.service.upsert({
      where: { code: data.code },
      update: {},
      create: data,
    });
    for (const name of counters) {
      await prisma.counter.upsert({
        where: { serviceId_name: { serviceId: service.id, name } },
        update: {},
        create: { name, serviceId: service.id },
      });
    }
  }
  console.log(`Seeded ${services.length} services`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
