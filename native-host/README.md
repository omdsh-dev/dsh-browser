# Native service controls

The Windows PowerShell installer registers the native messaging host for Chrome,
Edge, Chromium and Firefox. It records the exact Node executable and DSH home
used during installation. Run the installer again after moving Node or the checkout.

The extension toolbar's **Start dsh service** command starts the installed DSH
runtime, waits for its bridge to become ready, and selects that address in the
extension settings. Opening the panel does not start a service.

**Stop dsh service** operates on the selected local connection. The service must
have been started by this native host, and its process ID, start time and bridge
address must match the recorded instance. Manually started services remain under
their terminal or application's control. A failed stop leaves the extension's
connection intact. A successful stop pauses automatic connections until the user
starts or explicitly reconnects a service.

Concurrent launch requests are serialized by `proper-lockfile`. A live process
whose identity cannot be verified produces an error. Diagnostics are stored in
`host-launch.log`. No model request or API key is required to start the web host.

The uninstaller removes registry entries only when they still point to this
installation's manifest. It preserves registrations belonging to another install.
macOS and Linux do not install native messaging registrations; start DSH with the
normal CLI on those platforms.
