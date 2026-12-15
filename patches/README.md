# Dependency patches

`@deepseek-ai__dsh-upstream-skills@0.3.0-rc.1.patch` adapts the published archive reader and its TypeScript source to `tar@8.0.2`. The matching override is required because tar 7 is affected by archive parsing, symlink containment, and resource exhaustion advisories.

The reader supplies the download stream through `input`, awaits each `onEntry` callback and `entry.bytes()`, and destroys the input on completion or failure. It preserves the upstream selection, path, file type, duplicate, size, license, and digest checks. `pnpm test:security` exercises the published service with real HTTP downloads and archives on the CI platforms.

Remove this patch and its scoped override when the upstream package adopts a patched tar release and its new API.
