
import { mastra } from "./index";

async function main() {
    console.log("Starting Search Agent Debug...");

    try {
        const agent = mastra.getAgent("searchAgent");
        const query = "How do I create an order in OmniOrders?";
        console.log(`Query: "${query}"`);

        const result = await agent.generate(query);

        console.log("\n--- Agent Response ---");
        console.log(result.text);
        console.log("----------------------\n");

        console.log("Tool Calls:", JSON.stringify(result.toolResults, null, 2));

    } catch (error) {
        console.error("Agent execution failed:", error);
    }
}

main();
