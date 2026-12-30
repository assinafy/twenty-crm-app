// Fails when a file git would commit (tracked, or untracked and not ignored) contains an email address outside the
// reserved example domains.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const BINARY_EXTENSIONS = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|zip|tgz)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ALLOWED_DOMAIN = /(^|\.)(invalid|example|test|localhost)$|^example\.(com|org|net)$/i;

const listFiles = () =>
  execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    // A tracked file deleted in the working tree is still listed.
    .filter((file) => file && existsSync(join(ROOT, file)));

const findings = listFiles()
  .filter((file) => !BINARY_EXTENSIONS.test(file) && file !== 'yarn.lock')
  .flatMap((file) =>
    [...readFileSync(join(ROOT, file), 'utf8').matchAll(EMAIL)]
      .filter(([address]) => !ALLOWED_DOMAIN.test(address.split('@')[1] ?? ''))
      .map(([address]) => `${file}: ${address}`),
  );

if (findings.length > 0) {
  console.error(`Real email addresses found (use @example.invalid instead):\n${findings.join('\n')}`);
  process.exit(1);
}

process.stdout.write('No real email addresses found.\n');
