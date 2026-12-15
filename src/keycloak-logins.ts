import type { AapDemoStatus } from './status-parser';
import type { CommandExecutor } from './aap-demo-service';
import { resolvePythonAddonStateDirectory } from './aap-demo-state';
import { readHostFile } from './host-file';
import * as path from 'node:path';

const KEYCLOAK_LOGINS = [
  { username: 'admin', file: 'admin-password' },
  { username: 'aap-oidc-admin', file: 'aap-oidc-admin-password' },
  { username: 'aap-oidc-operator', file: 'aap-oidc-operator-password' },
  { username: 'aap-oidc-auditor', file: 'aap-oidc-auditor-password' },
  { username: 'aap-oidc-developer', file: 'aap-oidc-developer-password' },
] as const;

/** Read saved Keycloak login passwords without exposing client secrets. */
export async function readKeycloakLogins(
  executor: CommandExecutor,
  pathValue: string | undefined,
  environment: NodeJS.ProcessEnv,
): Promise<AapDemoStatus['credentials']> {
  const addonDir = await resolvePythonAddonStateDirectory(executor, pathValue, environment, 'keycloak');
  if (!addonDir) return [];
  const paths = environment.FLATPAK_ID ? path.posix : path;
  const logins: AapDemoStatus['credentials'] = [];
  for (const login of KEYCLOAK_LOGINS) {
    const password = (await readHostFile(
      executor,
      paths.join(addonDir, login.file),
      pathValue,
      environment,
    ))?.trim();
    if (!password) continue;
    logins.push({ namespace: 'Keycloak (aap-lab)', username: login.username, password });
  }
  return logins;
}
