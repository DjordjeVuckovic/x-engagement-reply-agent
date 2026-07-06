// @chatot/shared — pure schema, type, and contract definitions shared across
// the domain core, the Lambda handler, and the web dashboard. This package must
// stay free of Node-only or AWS/MCP runtime dependencies so the browser bundle
// can import contracts without dragging in server code.
export * from "./schemas/index.js";
