# dsh-browser MCP

`dsh-browser-mcp` is one stdio process per IDE. It reads the existing bridge token file and POSTs to the DSH host at `/ext/mcp`. The host forwards the grouped browser tools to the connected Chrome extension.

Run the process as the same OS user as DSH. Leave the token in the `ext-bridge-token` file. Do not copy it into IDE config.

Build the command first when you want the `dsh-browser-mcp` bin:

```sh
pnpm --filter @yuxianglin/dsh-browser-mcp build
```

The snippets below run the TypeScript entry with Node's type stripper, so a build is optional for local checkouts.

## Cursor

Add this server to `mcp.json`. Replace `/ABS/dsh-browser` with the checkout path.

```json
{
  "mcpServers": {
    "dsh-browser": {
      "command": "node",
      "args": ["--experimental-strip-types", "/ABS/dsh-browser/packages/browser/mcp-browser/src/main.ts"],
      "env": { "DSH_MCP_LABEL": "cursor" }
    }
  }
}
```

## Codex

Add this block to `~/.codex/config.toml`. Replace `/ABS/dsh-browser` with the checkout path.

```toml
[mcp_servers.dsh-browser]
command = "node"
args = ["--experimental-strip-types", "/ABS/dsh-browser/packages/browser/mcp-browser/src/main.ts"]

[mcp_servers.dsh-browser.env]
DSH_MCP_LABEL = "codex"
```

## Choose a host

When two local DSH hosts are running, set `DSH_MCP_BASE_URL` to the `http` loopback origin you want. Otherwise the process probes the beacon ports and then the legacy ports, and the first host that answers wins.
