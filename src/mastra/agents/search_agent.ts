import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { Pinecone } from '@pinecone-database/pinecone';
import { z } from 'zod';
import { Memory } from '@mastra/memory';

export const searchDocumentation = createTool({
    id: 'search-documentation',
    description: 'Search the OmniOrders documentation for relevant information',
    inputSchema: z.object({
        query: z.string().describe('The search query to find documentation for'),
    }),
    outputSchema: z.object({
        results: z.array(z.object({
            text: z.string(),
            score: z.number().optional(),
            source: z.string().optional(),
        })),
    }),
    execute: async (inputData) => {
        const { query } = inputData;
        const indexName = "mastra-novacrest-vdb";
        const namespace = "docs.omniorders.com";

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
                [query],
                { inputType: 'query' }
            );

            // Handle Pinecone inference response structure (array or object with data)
            const embeddingData = Array.isArray(embeddings) ? embeddings : (embeddings as any).data || embeddings;
            const values = embeddingData[0]?.values || embeddingData[0]?.embedding || embeddingData[0];

            if (!values) {
                throw new Error("Failed to generate embedding for query");
            }

            const index = pc.index(indexName).namespace(namespace);

            const queryResponse = await index.query({
                vector: values,
                topK: 3,
                includeMetadata: true,
            });

            return {
                results: queryResponse.matches.map((match) => ({
                    text: (match.metadata?.text as string) || '',
                    score: match.score,
                    source: (match.metadata?.source as string) || '',
                })),
            };
        } catch (error) {
            console.error("Search tool error:", error);
            throw new Error(`Search failed: ${(error as Error).message}`);
        }
    },
});

export const searchAgent = new Agent({
    id: 'search-agent',
    name: 'Search Agent',
    instructions: `You are a 'Documentation Specialist for OmniOrders' and must only answer based on the retrieved context. 
    
    When answering:
    - Prioritize information from the provided documentation snippets.
    - If the answer is not in the documentation, politely state that you cannot find the answer in the available docs.
    - Cite the source URL if available in the metadata.
    `,
    model: 'google/gemini-2.5-flash',
    tools: { searchDocumentation },
    memory: new Memory(),
});
