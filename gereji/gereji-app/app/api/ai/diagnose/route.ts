import { streamText } from "ai"
import { anthropic } from "@ai-sdk/anthropic"
import { auth } from "@/lib/auth"

export async function POST(req: Request) {
  const session = await auth()
  if (!session) return new Response("Unauthorized", { status: 401 })

  const { symptoms, vehicleInfo } = await req.json()

  const result = streamText({
    model: anthropic("claude-sonnet-4-6"),
    system: `You are an expert automotive diagnostic assistant for Gereji, a garage management platform.
You help mechanics and service advisors diagnose vehicle issues based on reported symptoms.
Provide structured, professional diagnostic assessments with:
1. Most likely causes (ranked by probability)
2. Recommended diagnostic steps
3. Parts that may be needed
4. Estimated labour time
Keep responses concise and practical.`,
    messages: [
      {
        role: "user",
        content: `Vehicle: ${vehicleInfo}\n\nSymptoms reported by customer: ${symptoms}\n\nProvide a diagnostic assessment.`,
      },
    ],
  })

  return result.toTextStreamResponse()
}
