/**
 * Types the stdio process shares with the host gate.
 * Import the bridge source export. Do not add a package export for this file.
 *
 * @module
 */

export type {
  ClientId,
  LeaseId,
  LeaseView,
  StatusView,
  PublicHolder,
  GateFailure,
  McpFailure,
  Phase1ToolName,
  ParsedMcpOp,
  McpSuccess,
} from '@yuxianglin/dsh-bridge-browser/src/mcp-protocol.ts'

export {
  MCP_PATH,
  MCP_LEASE_TTL_MS,
  MCP_LEASE_RENEW_MS,
  PHASE1_TOOL_NAMES,
  parseMcpRequest,
  parseMcpResponse,
  brandClientId,
  brandLeaseId,
  isPhase1ToolName,
} from '@yuxianglin/dsh-bridge-browser/src/mcp-protocol.ts'
