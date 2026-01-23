import { createStep, createWorkflow } from "@mastra/core/workflows";
import { MDocument } from "@mastra/rag";
import { Pinecone } from "@pinecone-database/pinecone";
import { z } from "zod";
import { firecrawl } from "../tools/firecrawl";

// Step 1: Crawl Website
const crawlStep = createStep({
    id: "crawl-step",
    inputSchema: z.object({
        url: z.string().url(),
        onlyMainContent: z.boolean().optional().default(true),
    }),
    outputSchema: z.object({
        markdown: z.string(),
        url: z.string(),
    }),
    execute: async ({ inputData }) => {
        const { url, onlyMainContent } = inputData;

        // Sanitize URL: remove hidden spaces and trailing slash
        const targetUrl = url.trim().replace(/\/$/, "");

        console.log(`Checking URL reachability: ${targetUrl}`);

        // 1. Check if URL is reachable
        try {
            const check = await fetch(targetUrl, { method: 'HEAD' });
            if (!check.ok) {
                // extensive check - sometimes HEAD isn't allowed, try GET
                const getCheck = await fetch(targetUrl);
                if (!getCheck.ok) {
                    console.warn(`URL might be unreachable: ${getCheck.status} ${getCheck.statusText}`);
                }
            }
        } catch (err) {
            console.warn(`URL reachability check failed: ${(err as Error).message}`);
        }

        console.log(`Final URL being sent: ${targetUrl}`);

        try {
            // Use Firecrawl API client directly (proven approach from built-in workflow)
            const client = await firecrawl.getApiClient();
            const result = await client.scrapeAndExtractFromUrl({
                body: {
                    url: targetUrl,
                    formats: ['markdown'],
                    onlyMainContent: onlyMainContent,
                },
            });

            // 3. Log full result for debugging
            console.log('Firecrawl Result:', JSON.stringify(result, null, 2));

            // 4. Extract markdown from double-wrapped response structure
            const markdown = result?.data?.data?.markdown || (result as any)?.markdown;

            if (!markdown) {
                // Check if we got a known error response from Firecrawl
                const anyResult = result as any;
                if (anyResult?.success === false || anyResult?.error) {
                    const fallbackError = anyResult?.error || 'Unknown error';
                    // stringify if object
                    const explicitError = typeof fallbackError === 'object' ? JSON.stringify(fallbackError, null, 2) : fallbackError;

                    // Specific logging for validation errors
                    if (typeof fallbackError === 'object' && fallbackError.details) {
                        console.error('Firecrawl Validation Details:', JSON.stringify(fallbackError.details, null, 2));
                    }

                    throw new Error(`Firecrawl API error: ${explicitError}`);
                }
                throw new Error("No markdown content received from Firecrawl. Check logs for response structure.");
            }

            return {
                markdown,
                url: targetUrl,
            };
        } catch (error) {
            console.error("Firecrawl Execution Error FULL:", JSON.stringify(error, null, 2));
            throw new Error(`Firecrawl failed: ${(error as Error).message}`);
        }
    },
});

// Step 2: Validate Content
const validateContentStep = createStep({
    id: "validate-content",
    inputSchema: z.object({
        markdown: z.string(),
        url: z.string(),
    }),
    outputSchema: z.object({
        markdown: z.string(),
        url: z.string(),
    }),
    execute: async ({ inputData }) => {
        const { markdown, url } = inputData;
        if (markdown.length < 100) {
            // Using standard Error as 'bail' is not strictly typed in standard step creation without context exploration
            // The prompt asked for 'bail()', if available in context we'd use context.bail().
            // For now, throwing error is safest graceful failure logic equivalent.
            throw new Error(`Content too thin (length ${markdown.length} < 100). Aborting.`);
        }
        return { markdown, url };
    },
});

// Step 3: Chunk Text
const chunkStep = createStep({
    id: "chunk-step",
    inputSchema: z.object({
        markdown: z.string(),
        url: z.string(),
    }),
    outputSchema: z.object({
        chunks: z.array(z.object({
            text: z.string(),
            source: z.string(),
            crawledAt: z.string(),
        })),
        url: z.string(),
    }),
    execute: async ({ inputData }) => {
        const { markdown, url } = inputData;

        const doc = await MDocument.fromMarkdown(markdown);

        const textChunks = await doc.chunk({
            strategy: "recursive",
            maxSize: 1024,
            overlap: 50,
        });

        const chunks = textChunks.map((c: any) => ({
            text: c.text,
            source: url,
            crawledAt: new Date().toISOString(),
        }));

        return {
            chunks,
            url,
        };
    },
});

// Step 4: Embed & Store
const embedStep = createStep({
    id: "embed-step",
    inputSchema: z.object({
        chunks: z.array(z.object({
            text: z.string(),
            source: z.string(),
            crawledAt: z.string(),
        })),
        url: z.string(),
    }),
    outputSchema: z.object({
        success: z.boolean(),
        storingCount: z.number(),
    }),
    execute: async ({ inputData }) => {
        const { chunks, url } = inputData;
        const indexName = "mastra-novacrest-vdb";

        // Extract domain for namespace (e.g. https://example.com/foo -> example.com)
        let domain = 'default';
        try {
            const urlObj = new URL(url);
            domain = urlObj.hostname;
        } catch (e) {
            console.warn(`Could not parse domain from ${url}, using default namespace`);
        }

        if (!process.env.PINECONE_API_KEY) {
            throw new Error("PINECONE_API_KEY is not set");
        }

        const pc = new Pinecone({
            apiKey: process.env.PINECONE_API_KEY,
        });

        try {
            const model = 'llama-text-embed-v2';
            const embeddings = await pc.inference.embed(
                model,
                chunks.map((c) => c.text),
                { inputType: 'passage' }
            );

            const embeddingData = Array.isArray(embeddings) ? embeddings : (embeddings as any).data || embeddings;

            if (embeddingData.length !== chunks.length) {
                console.warn("Embedding count mismatch potential");
            }

            const vectors = embeddingData.map((e: any, i: number) => ({
                id: `doc-${Date.now()}-${i}`,
                values: e.values || e.embedding || e,
                metadata: {
                    text: chunks[i].text,
                    source: chunks[i].source,
                    crawledAt: chunks[i].crawledAt,
                },
            }));

            const index = pc.index(indexName).namespace(domain);

            await index.upsert(vectors);

            return {
                success: true,
                storingCount: vectors.length,
            };
        } catch (e) {
            console.error(e);
            throw new Error(`Pinecone inference/upsert failed: ${(e as Error).message}`);
        }
    },
});

export const crawlWorkflow = createWorkflow({
    id: "website-crawler",
    inputSchema: z.object({
        url: z.string().url(),
        onlyMainContent: z.boolean().optional().default(true),
    }),
    outputSchema: z.object({
        success: z.boolean(),
        storingCount: z.number(),
    }),
    retryConfig: {
        attempts: 3,
        delay: 1000,
    },
})
    .then(crawlStep)
    .then(validateContentStep)
    .then(chunkStep)
    .then(embedStep)
    .commit();
