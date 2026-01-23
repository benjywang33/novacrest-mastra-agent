
import { searchDocumentation } from "./agents/search_agent";

async function main() {
    console.log("Starting Search Tool Direct Debug...");

    try {
        const query = "How do I create an order in OmniOrders?";
        console.log(`Executing tool with query: "${query}"`);

        const result = await searchDocumentation.execute({ query });

        console.log("\n--- Tool Result ---");
        console.log(JSON.stringify(result, null, 2));
        console.log("-------------------\n");

    } catch (error) {
        console.error("Tool execution failed:", error);
    }
}

main();
