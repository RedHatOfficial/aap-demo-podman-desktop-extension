import { describe, expect, it } from 'vitest';
import {
  mergeAvailableAddons,
  parseAddonNamesOutput,
  parseAvailableAddonsOutput,
  parseStatusOutput,
} from '../src/status-parser';

describe('parseStatusOutput', () => {
  it('reads Python CLI status fields following the TLS section', () => {
    const status = parseStatusOutput([
      'Tool:        2.0.0rc4 (unknown)',
      'Cluster:     running (crc-microshift)',
      'TLS:',
      '----',
      '  Ingress CA file: C:\\Users\\example\\.aap-demo\\certs\\crc-ingress-ca.crt',
      '  System trust:      trusted',
      '  Browser trust:     not trusted',
      '',
      'Kubeconfig:  ~/.local/state/aap-demo/kubeconfig.microshift',
      'AAP Deployments:',
      '  https://aap.apps.example.test',
      'Credentials:',
      '  aap-operator:        admin / example',
      'Addons:',
      '  mcp-server       enabled (detected)',
      '  ao               disabled',
    ].join('\n'));
    expect(status).toEqual({
      toolVersion: '2.0.0rc4 (unknown)',
      cluster: { state: 'running', name: 'crc-microshift' },
      ingressCaFile: 'C:\\Users\\example\\.aap-demo\\certs\\crc-ingress-ca.crt',
      ingressCaTrust: 'not-trusted',
      kubeconfig: '~/.local/state/aap-demo/kubeconfig.microshift',
      routes: ['https://aap.apps.example.test'],
      aapDeployed: true,
      credentials: [{ namespace: 'aap-operator', username: 'admin', password: 'example' }],
      addons: [{ name: 'mcp-server', state: 'enabled' }, { name: 'ao', state: 'disabled' }],
    });
  });

  it('extracts cluster details, routes, credentials, and add-ons', () => {
    const output = `
\x1b[1mAAP Demo Status\x1b[0m
===============
Tool:        0.4.0
Built:       2026-10-02T12:00:00Z

Infra:       OpenShift Local (CRC)
MicroShift:  4.22.0
AAP:         2.7.20261207
CSV:         aap-operator.v2.7.0-0.1796272882
Cluster:     \x1b[1;32mrunning\x1b[0m (crc-microshift)

Kubeconfig:  /Users/example/.aap-demo/kubeconfig.microshift

AAP Deployments:
----------------
  https://aap-aap-operator.apps.127.0.0.1.nip.io

Credentials:
------------
  aap-operator:       admin / sample-value

Addons:
-------
  mcp-server      enabled
  portal          https://portal.apps.example.test
  ao              disabled
`;

    expect(parseStatusOutput(output)).toEqual({
      toolVersion: '0.4.0',
      built: '2026-10-02T12:00:00Z',
      infra: 'OpenShift Local (CRC)',
      microshiftVersion: '4.22.0',
      aapVersion: '2.7.20261207',
      aapOperatorVersion: 'aap-operator.v2.7.0-0.1796272882',
      cluster: { state: 'running', name: 'crc-microshift' },
      kubeconfig: '/Users/example/.aap-demo/kubeconfig.microshift',
      routes: ['https://aap-aap-operator.apps.127.0.0.1.nip.io'],
      aapDeployed: true,
      credentials: [{ namespace: 'aap-operator', username: 'admin', password: 'sample-value' }], // pragma: allowlist secret
      addons: [
        { name: 'mcp-server', state: 'enabled' },
        { name: 'portal', state: 'enabled', url: 'https://portal.apps.example.test' },
        { name: 'ao', state: 'disabled' },
      ],
    });
  });

  it('represents a stopped cluster without requiring deployment sections', () => {
    expect(
      parseStatusOutput('Infra: OpenShift Local (CRC)\nCluster: stopped\nStart with: crc start'),
    ).toMatchObject({
      infra: 'OpenShift Local (CRC)',
      cluster: { state: 'stopped' },
      routes: [],
      credentials: [],
      addons: [],
    });
  });

  it('omits the MCP endpoint from AAP access links', () => {
    const status = parseStatusOutput(`AAP Deployments:
      https://aap.apps.example.test
      https://mcp-server.apps.example.test/mcp`);

    expect(status.routes).toEqual(['https://aap.apps.example.test']);
  });

  it('detects an ingress certificate trust problem from the TLS status section', () => {
    const status = parseStatusOutput([
      'Cluster: running',
      'TLS:',
      '----',
      'System trust: not trusted',
      'Browser trust: not trusted (macOS keychain)',
    ].join('\n'));

    expect(status.ingressCaTrust).toBe('not-trusted');
  });

  it('keeps trust unresolved when either system or browser trust is unresolved', () => {
    const status = parseStatusOutput([
      'Cluster: running',
      'TLS:',
      'System trust: not trusted',
      'Browser trust: trusted (Chrome/Firefox NSS)',
    ].join('\n'));

    expect(status.ingressCaTrust).toBe('not-trusted');
  });
  it('stops parsing add-ons when a later status section begins', () => {
    const status = parseStatusOutput(`Addons:
-------
  portal enabled

Fleet:
------
  node-1 running`);

    expect(status.addons).toEqual([{ name: 'portal', state: 'enabled' }]);
  });
});

describe('available add-on output', () => {
  it('distinguishes a valid empty add-on list from malformed output', () => {
    expect(parseAddonNamesOutput('[]')).toEqual([]);
    expect(parseAddonNamesOutput('not json')).toBeUndefined();
    expect(parseAddonNamesOutput('{}')).toBeUndefined();
  });

  it('parses the JSON list produced by aap-demo enable without an add-on name', () => {
    expect(parseAvailableAddonsOutput('["ao","keycloak","monitoring"]')).toEqual([
      'ao', 'keycloak', 'monitoring',
    ]);
  });

  it('merges available add-ons with reported states and defaults unreported choices to disabled', () => {
    expect(mergeAvailableAddons(
      ['ao', 'keycloak', 'monitoring'],
      [
        { name: 'ao', state: 'enabled' },
        { name: 'monitoring', state: 'disabled' },
        { name: 'removed-addon', state: 'enabled' },
      ],
    )).toEqual([
      { name: 'ao', state: 'enabled' },
      { name: 'keycloak', state: 'disabled' },
      { name: 'monitoring', state: 'disabled' },
    ]);
  });

  describe('aapDeployed', () => {
    const notDeployed = `Infra:       OpenShift Local (CRC)
Cluster:     running (crc-microshift)
MicroShift:  4.22.13
TLS:
---
  Ingress CA file: /tmp/ca.crt
  System trust:      trusted
  Browser trust:     trusted (macOS keychain)
Kubeconfig:  ~/.aap-demo/kubeconfig.microshift

Namespaces:
-----------
  nfs-storage                    2/2 pods

AAP Deployments:
----------------
  (no routes found)

Addons:
-------
  monitoring      disabled
  ao              disabled
`;

    it('is false when the cluster runs but no AAP routes exist', () => {
      const status = parseStatusOutput(notDeployed);
      expect(status.cluster.state).toBe('running');
      expect(status.aapDeployed).toBe(false);
      expect(status.routes).toEqual([]);
    });

    it('is true when AAP routes are listed', () => {
      const status = parseStatusOutput(notDeployed.replace(
        '(no routes found)',
        'https://aap-aap-operator.apps.127.0.0.1.nip.io',
      ));
      expect(status.aapDeployed).toBe(true);
    });

    it('is true when only an MCP route is listed', () => {
      const status = parseStatusOutput('AAP Deployments:\n  https://mcp-server.apps.example.test/mcp');
      expect(status.aapDeployed).toBe(true);
    });

    it('is undefined for a stopped cluster or output without the section', () => {
      expect(parseStatusOutput('Cluster: stopped\nStart with: crc start').aapDeployed).toBeUndefined();
      expect(parseStatusOutput('Cluster: running (x)').aapDeployed).toBeUndefined();
    });
  });
});

it('keeps hidden Grafana logins without treating the CLI hint as a password', () => {
  const status = parseStatusOutput([
    'Credentials:',
    '------------',
    '  aap-monitoring: admin / (hidden; set AAP_MONITORING_SHOW_PASSWORD=1 to show)',
    '                  https://grafana.example.test',
    '  aap-operator: admin / ordinary',
  ].join('\n'));
  expect(status.credentials).toEqual([
    { namespace: 'aap-monitoring', username: 'admin', password: '' },
    { namespace: 'aap-operator', username: 'admin', password: 'ordinary' },
  ]);
  const shown = parseStatusOutput('Credentials:\naap-monitoring: admin / opted-in');
  expect(shown.credentials[0].password).toBe('opted-in');
});
