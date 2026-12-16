import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

function usage() {
  console.error(
    'Usage: npm run provision:user -- <username> "<Display Name>" <ROLE> [DEPARTMENT|-] [PASSWORD|-]'
  );
  console.error('Example local admin:');
  console.error(
    '  npm run provision:user -- dhaadmin "DHA Administrator" ADMIN - "ChangeThisStrongPassword!"'
  );
  console.error('Example LDAP-only account:');
  console.error(
    '  npm run provision:user -- jdoe "Jane Doe" PHARMACY_MAPPER PHARMACY -'
  );
}

const [usernameRaw, displayName, roleName, departmentRaw, passwordRaw] = process.argv.slice(2);

if (!usernameRaw || !displayName || !roleName) {
  usage();
  process.exit(1);
}

const username = usernameRaw.trim().toLowerCase();
const department = departmentRaw && departmentRaw !== '-' ? departmentRaw : null;
const password = passwordRaw && passwordRaw !== '-' ? passwordRaw : null;

if (!username) throw new Error('Username cannot be empty.');
if (password && password.length < 12) {
  throw new Error('Local password must be at least 12 characters. Prefer a longer passphrase.');
}

try {
  const role = await prisma.role.findUnique({ where: { name: roleName } });
  if (!role) throw new Error(`Unknown role ${roleName}`);

  const passwordHash = password ? await bcrypt.hash(password, 12) : undefined;

  const user = await prisma.user.upsert({
    where: { username },
    update: {
      displayName,
      roleId: role.id,
      department,
      isActive: true,
      ...(passwordHash ? { passwordHash } : {}),
    },
    create: {
      username,
      displayName,
      roleId: role.id,
      department,
      isActive: true,
      ...(passwordHash ? { passwordHash } : {}),
    },
  });

  console.log(`Provisioned ${user.username} as ${role.name}.`);
  if (passwordHash) {
    console.log('Local password set. Change/disable local authentication after LDAP is validated.');
  } else {
    console.log('No local password set. This account requires LDAP when LDAP authentication is enabled.');
  }
} finally {
  await prisma.$disconnect();
}
