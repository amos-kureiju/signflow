import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const demoPasswordHash = await bcrypt.hash('DemoSignFlow123!', 12);

  const user = await prisma.user.upsert({
    where: { email: 'admin@signflow.local' },
    update: {},
    create: {
      email: 'admin@signflow.local',
      name: 'Admin SignFlow',
      password_hash: demoPasswordHash,
    },
  });

  const defaultFolders = ['Kontrak & Legal', 'SDM & Personalia', 'Keuangan'];
  for (const folderName of defaultFolders) {
    await prisma.folder.upsert({
      where: {
        owner_id_name: {
          owner_id: user.id,
          name: folderName,
        },
      },
      update: {},
      create: {
        owner_id: user.id,
        name: folderName,
      },
    });
  }

  console.log(`[seed] Ready user: ${user.email} (id=${user.id})`);
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
