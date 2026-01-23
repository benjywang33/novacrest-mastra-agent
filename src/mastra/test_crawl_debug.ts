
import { crawlWorkflow } from "./workflows/crawl_workflow";

async function main() {
    const url = "https://example.com";
    console.log(`\n--- Testing crawl workflow with ${url} ---`);

    try {
        // Trying direct input first as per some Mastra patterns, 
        // if this fails we might need { triggerData: ... }
        // based on the createWorkflow definition
        const run = await crawlWorkflow.createRun();
        const result = await run.start({
            inputData: {
                url,
                onlyMainContent: true
            }
        });
        console.log("Workflow Result:", JSON.stringify(result, null, 2));
    } catch (error) {
        console.error("Workflow Execution Failed:", error);
    }
}

main();
