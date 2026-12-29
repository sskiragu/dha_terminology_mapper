import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const permissions = [
  ['mapping.view', 'View mappings'],
  ['mapping.create', 'Create mappings'],
  ['mapping.submit', 'Submit mappings'],
  ['mapping.review', 'Approve/return mappings'],
  ['mapping.apply', 'Apply approved mappings to Care2000 master data'],
  ['mapping.reset', 'Restore previously applied Care2000 TERM_ID values using recorded snapshots'],
  ['mapping.export', 'Export approved mappings'],
  ['terminology.search', 'Search terminology'],
  ['terminology.import', 'Import terminology packages'],
  ['source.read', 'Read Care2000 source'],
  ['admin.manage', 'Administration'],
];

for (const [key, description] of permissions) {
  await prisma.permission.upsert({
    where: { key },
    update: { description },
    create: { key, description },
  });
}

const all = await prisma.permission.findMany();
const byKey = Object.fromEntries(all.map(p => [p.key, p]));

async function upsertRole(name, keys, description) {
  return prisma.role.upsert({
    where: { name },
    update: {
      description,
      permissions: { set: keys.map(k => ({ id: byKey[k].id })) },
    },
    create: {
      name,
      description,
      permissions: { connect: keys.map(k => ({ id: byKey[k].id })) },
    },
  });
}

const mapperKeys = [
  'mapping.view',
  'mapping.create',
  'mapping.submit',
  'mapping.export',
  'terminology.search',
  'source.read',
];
const headKeys = [...mapperKeys, 'mapping.review'];

await upsertRole('ADMIN', permissions.map(p => p[0]), 'DHA terminology application administrator');
await upsertRole('PHARMACY_MAPPER', mapperKeys, 'Pharmacy terminology mapper');
await upsertRole('PHARMACY_HEAD', headKeys, 'Pharmacy mapping reviewer');
await upsertRole('LAB_MAPPER', mapperKeys, 'Laboratory terminology mapper');
await upsertRole('LAB_HEAD', headKeys, 'Laboratory mapping reviewer');
await upsertRole('RADIOLOGY_MAPPER', mapperKeys, 'Radiology terminology mapper');
await upsertRole('RADIOLOGY_HEAD', headKeys, 'Radiology mapping reviewer');
await upsertRole(
  'INTEGRATION_APPLIER',
  ['mapping.view', 'mapping.apply', 'mapping.export', 'terminology.search', 'source.read'],
  'Authorized ICT/integration operator who applies approved TERM_ID mappings to Care2000'
);

if (process.env.SENNIGHT_API_KEY) {
  const { createHash } = await import('node:crypto');
  const keyHash = createHash('sha256').update(process.env.SENNIGHT_API_KEY).digest('hex');
  await prisma.apiClient.upsert({
    where: { name: 'Sennight' },
    update: { keyHash, isActive: true },
    create: { name: 'Sennight', keyHash },
  });
}

console.log('Seed complete. No fixed-password demo users are created.');
await prisma.$disconnect();
