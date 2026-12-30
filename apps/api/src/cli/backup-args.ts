import { existsSync } from 'node:fs';

/**
 * Options shared by the backup commands run on your own machine:
 *   --env-file <file>   the backups bucket's settings (BACKUP_DRIVER=s3, BACKUP_S3_*), loaded
 *                       before anything else, so the R2 token never goes in apps/api/.env
 *   --identity <file>   the age private key (needed outside development)
 *   --name <backup>     a backup other than the newest
 */
export function backupArgs(argv = process.argv.slice(2)) {
  const get = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const envFile = get('--env-file');
  if (envFile) {
    if (!existsSync(envFile)) throw new Error(`No such file: ${envFile}`);
    process.loadEnvFile(envFile);
  }
  return {
    identityFile: get('--identity'),
    name: get('--name'),
    out: get('--out'),
    compare: argv.includes('--compare-live'),
  };
}
