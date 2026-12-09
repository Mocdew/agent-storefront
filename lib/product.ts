import { slugify } from "./text";

// The product's name, kept in one place because it is a working title: change
// it here when the final name is picked. The MCP endpoint reports it to AI
// assistants as the server's display name.
export const PRODUCT_NAME = "Agent Storefront";

/** The MCP server's machine name, derived from the display name ("agent-storefront"). */
export const MCP_SERVER_NAME = slugify(PRODUCT_NAME);

/** Bump when the MCP tools change in a way clients might notice. */
export const MCP_SERVER_VERSION = "0.2.0";
