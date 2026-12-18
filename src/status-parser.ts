const ANSI_ESCAPE = /\u001B\[[0-?]*[ -/]*[@-~]/g;

export type ClusterState = 'running' | 'stopped' | 'not-running' | 'unknown';
export type IngressCaTrustState = 'trusted' | 'not-trusted' | 'unknown';

export interface AapDemoStatus {
  toolVersion?: string;
  built?: string;
  infra?: string;
  microshiftVersion?: string;
  aapVersion?: string;
  aapOperatorVersion?: string;
  cluster: {
    state: ClusterState;
    name?: string;
  };
  kubeconfig?: string;
  ingressCaFile?: string;
  ingressCaTrust?: IngressCaTrustState;
  subscription?: {
    licensed: boolean;
    name?: string;
  };
  routes: string[];
  /** true/false from the "AAP Deployments" section; undefined when it cannot be determined. */
  aapDeployed?: boolean;
  credentials: Array<{
    namespace: string;
    username: string;
    password: string;
  }>;
  addons: Array<{
    name: string;
    state: 'enabled' | 'disabled' | 'unknown';
    url?: string;
  }>;
}

export function parseAddonNamesOutput(output: string): string[] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value)) return undefined;

  const names = value.filter((name): name is string => (
    typeof name === 'string' && /^[a-z0-9][a-z0-9-]*$/i.test(name)
  ));
  return [...new Set(names)];
}

export function parseAvailableAddonsOutput(output: string): string[] {
  return parseAddonNamesOutput(output) ?? [];
}

export function mergeAvailableAddons(
  availableNames: string[],
  reportedAddons: AapDemoStatus['addons'],
): AapDemoStatus['addons'] {
  const reportedByName = new Map(reportedAddons.map(addon => [addon.name, addon]));
  const seen = new Set<string>();
  return availableNames.flatMap(name => {
    if (seen.has(name)) return [];
    seen.add(name);
    const reported = reportedByName.get(name);
    return [{
      name,
      state: reported?.state ?? 'disabled',
      ...(reported?.url ? { url: reported.url } : {}),
    }];
  });
}

function parseCluster(value: string): AapDemoStatus['cluster'] {
  const name = value.match(/\(([^)]+)\)\s*$/)?.[1];
  const normalized = value.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
  let state: ClusterState = 'unknown';
  if (normalized === 'running') state = 'running';
  if (normalized === 'stopped') state = 'stopped';
  if (normalized === 'not running') state = 'not-running';
  return name ? { state, name } : { state };
}

function isMcpRoute(url: string): boolean {
  return /(?:^|[./-])mcp(?:[./-]|$)/i.test(url);
}

function combineTrustStates(states: Array<IngressCaTrustState | undefined>): IngressCaTrustState | undefined {
  if (states.includes('not-trusted')) return 'not-trusted';
  if (states.includes('unknown')) return 'unknown';
  return states.find(Boolean);
}

export function parseStatusOutput(output: string): AapDemoStatus {
  const status: AapDemoStatus = {
    cluster: { state: 'unknown' },
    routes: [],
    credentials: [],
    addons: [],
  };
  let section: 'routes' | 'credentials' | 'addons' | 'tls' | undefined;
  let sawDeployments = false;
  let sawDeploymentUrl = false;
  let systemTrust: IngressCaTrustState | undefined;
  let browserTrust: IngressCaTrustState | undefined;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.replace(ANSI_ESCAPE, '');
    const trimmed = line.trim();
    if (!trimmed || /^[-=]+$/.test(trimmed)) continue;

    if (trimmed === 'AAP Deployments:') {
      section = 'routes';
      sawDeployments = true;
      continue;
    }
    if (trimmed === 'Credentials:') {
      section = 'credentials';
      continue;
    }
    if (trimmed === 'Addons:') {
      section = 'addons';
      continue;
    }
    if (trimmed === 'TLS:') {
      section = 'tls';
      continue;
    }
    if (/^[A-Za-z][A-Za-z0-9 -]*:$/.test(trimmed)) {
      section = undefined;
    }

    if (section === 'tls') {
      const ingressCaFile = trimmed.match(/^Ingress CA file:\s*(.+)$/i);
      if (ingressCaFile) {
        const value = ingressCaFile[1].trim();
        if (!/^(?:not (?:configured|available|found|saved)|none|n\/a)$/i.test(value)) {
          status.ingressCaFile = value;
        }
        continue;
      }
      const trust = trimmed.match(/^(System|Browser) trust:\s*(.+)$/i);
      if (trust) {
        const value = trust[2].trim().toLowerCase();
        const state: IngressCaTrustState = value.startsWith('not trusted')
          ? 'not-trusted'
          : value.startsWith('trusted')
            ? 'trusted'
            : 'unknown';
        if (trust[1].toLowerCase() === 'browser') browserTrust = state;
        else systemTrust = state;
        continue;
      }
    }

    const tool = trimmed.match(/^Tool:\s*(.+)$/);
    if (tool) status.toolVersion = tool[1];
    const built = trimmed.match(/^Built:\s*(.+)$/);
    if (built) status.built = built[1];
    const infra = trimmed.match(/^Infra:\s*(.+)$/);
    if (infra) status.infra = infra[1];
    const microshift = trimmed.match(/^MicroShift:\s*(.+)$/);
    if (microshift) status.microshiftVersion = microshift[1];
    const aap = trimmed.match(/^AAP:\s*(.+)$/);
    if (aap) status.aapVersion = aap[1];
    const csv = trimmed.match(/^CSV:\s*(.+)$/);
    if (csv) status.aapOperatorVersion = csv[1];
    const cluster = trimmed.match(/^Cluster:\s*(.+)$/);
    if (cluster) status.cluster = parseCluster(cluster[1]);
    const kubeconfig = trimmed.match(/^Kubeconfig:\s*(.+)$/);
    if (kubeconfig) status.kubeconfig = kubeconfig[1];

    if (section === 'routes' && /^https?:\/\//.test(trimmed)) sawDeploymentUrl = true;
    if (section === 'routes' && /^https?:\/\//.test(trimmed) && !isMcpRoute(trimmed)) {
      status.routes.push(trimmed);
      continue;
    }

    if (section === 'credentials') {
      const credential = trimmed.match(/^([^:]+):\s+([^/]+?)\s+\/\s*(.*)$/);
      if (credential) {
        status.credentials.push({
          namespace: credential[1].trim(),
          username: credential[2].trim(),
          password: credential[3].trim() === '(hidden; set AAP_MONITORING_SHOW_PASSWORD=1 to show)'
            ? ''
            : credential[3].trim(),
        });
      }
      continue;
    }

    if (section === 'addons') {
      const addon = trimmed.match(/^(\S+)\s+(.+)$/);
      if (!addon) continue;
      const [name, label] = addon.slice(1);
      const url = label.match(/https?:\/\/\S+/)?.[0];
      const state = label.startsWith('enabled') || url
        ? 'enabled'
        : label.startsWith('disabled')
          ? 'disabled'
          : 'unknown';
      status.addons.push({ name, state, ...(url ? { url } : {}) });
    }
  }

  if (sawDeployments) status.aapDeployed = sawDeploymentUrl;
  const ingressCaTrust = combineTrustStates([systemTrust, browserTrust]);
  if (ingressCaTrust) status.ingressCaTrust = ingressCaTrust;
  return status;
}
