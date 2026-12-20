import { connect } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { socketPath } from "./paths.js";
import { tools } from "./agent.js";
function request(name: string, args: unknown) {
  return new Promise<{ image?: string }>((resolve, reject) => {
    const s = connect(socketPath, () =>
      s.write(JSON.stringify({ name, args }) + "\n"),
    );
    s.setTimeout(30000, () => s.destroy(Error("App timeout")));
    let result = "";
    s.setEncoding("utf8");
    s.on("data", (b) => (result += b));
    s.on("error", () =>
      reject(Error("Open Register and enable the local agent in Library.")),
    );
    s.on("end", () => {
      try {
        const r = JSON.parse(result);
        if (r.error) reject(Error(r.error));
        else resolve(r.data);
      } catch (e) {
        reject(e);
      }
    });
  });
}
const server = new McpServer({ name: "register", version: "0.1.0" });
for (const [name, { description, schema }] of Object.entries(tools)) {
  server.registerTool(
    name,
    { description, inputSchema: schema },
    async (
      args: unknown,
    ): Promise<import("@modelcontextprotocol/sdk/types.js").CallToolResult> => {
      try {
        const result = await request(name, args);
        if (name === "get_region" && result.image)
          return {
            content: [
              { type: "image", mimeType: "image/jpeg", data: result.image },
            ],
          };
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: String(e) }] };
      }
    },
  );
}
server.connect(new StdioServerTransport()).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
