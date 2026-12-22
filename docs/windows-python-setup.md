# Windows Python setup for AAP Demo

The AAP Demo extension installs the pure-Python `aap-demo` CLI with pipx. In
Podman Desktop, choose **Install aap-demo** in the dashboard's **Status** box.
The extension opens one visible PowerShell session to install Python 3.13,
pipx, and `aap-demo` as needed. Leave the window open while setup runs. The
dashboard refreshes automatically when it finishes.

You can also prepare the same tools manually with the steps below.

## Check Windows and CRC requirements

OpenShift Local (CRC) currently requires a fully updated Windows 11 edition
other than Home. CRC must be installed on a local `C:` drive, not a network
drive. Python and pipx can still be installed on Windows Home, but CRC and this
local cluster setup will not run there. See the
[CRC requirements](https://crc.dev/docs/installing/).

## Install Python 3.13

Install the Python 3.13 runtime directly from WinGet:

```powershell
winget install --id Python.Python.3.13 --exact --source winget --interactive
```

Check that Python 3.13 is available:

```powershell
py -3.13 --version
```

Python 3.13 satisfies the `aap-demo` project's Python 3.9+ requirement and
pipx's current Python 3.11+ requirement.

## Install pipx and aap-demo

Bootstrap pipx with Python 3.13 and add its application directory to PATH:

```powershell
py -3.13 -m pip install --user --index-url https://pypi.org/simple --only-binary=:all: pipx==1.21.3
py -3.13 -m pipx ensurepath
```

Close PowerShell and open a fresh session so it picks up the PATH change. Then
install and check the CLI:

```powershell
py -3.13 -m pipx install --index-url https://pypi.org/simple --pip-args=--only-binary=:all: aap-demo==2.0.0rc5
aap-demo version
```

## Install OpenShift Local and kubectl

Download [OpenShift Local](https://console.redhat.com/openshift/create/local),
extract the archive, and run its Windows installer. Select the **MicroShift**
preset and install CRC on your local `C:` drive. Podman Desktop users can also
install the **OpenShift Local** extension and use its dashboard's **Install**
flow to install the CRC binaries; see the
[Podman Desktop OpenShift Local guide](https://podman-desktop.io/docs/openshift/openshift-local).

Check that CRC is available, then install kubectl:

```powershell
crc version
winget install -e --id Kubernetes.kubectl
kubectl version --client
```

## Save your Red Hat pull secret

Download a pull secret from the
[Red Hat console](https://console.redhat.com/openshift/install/pull-secret).
Save it at the extension's default location:

```powershell
New-Item -ItemType Directory -Force "$HOME\.config\aap-demo" | Out-Null
Copy-Item "$HOME\Downloads\pull-secret.txt" "$HOME\.config\aap-demo\pull-secret.txt"
```

If your download has a different name or location, adjust the source path in
`Copy-Item`. AAP Demo checks `$HOME/.config/aap-demo/pull-secret.txt` first,
then continues to recognize its existing `$HOME/.aap-demo/pull-secret.txt`,
`pull-secret.json`, and `pull-secret` paths. Set `aap-demo.pullSecretPath` in
Podman Desktop settings to use a different file.

## Create and deploy the cluster

The project recommends about **8 processors and 24 GB of memory available**.
AAP Demo defaults to 8 CPUs, 24 GiB of memory, and a 120 GB cluster disk.
Configure `aap-demo.cpus` and `aap-demo.memory` if you need different CPU or
memory allocations.

Run the cluster setup from PowerShell:

```powershell
aap-demo create
aap-demo deploy
aap-demo status
```

The `status` output includes the address and administrator password to use in
your browser. For the full deployment flow, see the upstream
[first deploy guide](https://github.com/RedHatOfficial/aap-demo/blob/main/docs/guides/first-deploy.md).

## Troubleshooting Smart App Control

On Windows, pipx creates an `aap-demo.exe` console launcher. Smart App Control
may block that generated unsigned launcher. The extension invokes the package
through the Python interpreter in pipx's environment instead. For a manual
PowerShell command, use:

```powershell
$pipxVenvs = py -3.13 -m pipx environment --value PIPX_LOCAL_VENVS
$aapDemoPython = Join-Path $pipxVenvs 'aap-demo\Scripts\python.exe'
& $aapDemoPython -m aap_demo status
```

## Troubleshooting SSL trust

The extension shows **Fix SSL** only when the configured `aap-demo` executable
advertises the `trust-ca` recovery command. The currently published Python
package does not advertise that command; upstream tracks package support in
[aap-demo issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476).
The `trust.install_ca` setting controls certificate trust installation during
deployment; it is not itself a standalone repair command. On an existing
cluster, this setting alone does not repair trust. Use the CLI's `trust-ca`
recovery command only when the installed release advertises it; the extension
shows **Fix SSL** based on that capability.
