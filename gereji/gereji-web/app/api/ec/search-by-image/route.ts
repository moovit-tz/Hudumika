import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { generateText } from "ai"
import { anthropic } from "@ai-sdk/anthropic"

const PART_CATEGORIES = [
  "Engine Parts", "Brakes & Clutch", "Suspension & Steering", "Filters",
  "Electrical & Lighting", "Cooling System", "Transmission", "Exhaust System",
  "Body Parts", "Tyres & Wheels", "Lubricants & Chemicals", "Belts & Hoses",
  "Bearings & Seals", "Accessories & Tools",
]

export async function POST(req: Request) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const form = await req.formData()
    const file = form.get("image") as File | null
    if (!file) return NextResponse.json({ error: "No image provided" }, { status: 400 })

    const bytes = await file.arrayBuffer()
    const buf   = Buffer.from(bytes)

    const { text } = await generateText({
      model: anthropic("claude-haiku-4-5-20251001"),
      messages: [{
        role: "user",
        content: [
          {
            type: "image",
            image: buf,
          },
          {
            type: "text",
            text: `You are an expert automotive parts identifier.

Analyze this image and identify the car part shown.

Return a JSON object with exactly these fields:
{
  "partName": "exact common name of the part (e.g. Oil Filter, Brake Pad, Alternator)",
  "category": "one of: ${PART_CATEGORIES.join(", ")}",
  "brands": ["brand names visible or likely (e.g. Denso, Bosch, Brembo)"],
  "searchTerms": ["2-4 keyword variants to search by"],
  "compatibleMakes": ["car makes this part is commonly used in"],
  "condition": "New or Used or Unknown",
  "confidence": "high or medium or low",
  "notes": "any important identifiers like part numbers visible, colors, size markings"
}

Return ONLY valid JSON. No explanation, no markdown, no code block.`,
          },
        ],
      }],
    })

    // Strip markdown code fences if Claude wraps in them
    const cleaned = text.trim().replace(/^```json?\s*/i, "").replace(/\s*```$/i, "")
    const data = JSON.parse(cleaned)

    return NextResponse.json({
      partName:       data.partName       ?? "Auto Part",
      category:       data.category       ?? "",
      brands:         Array.isArray(data.brands) ? data.brands : [],
      searchTerms:    Array.isArray(data.searchTerms) ? data.searchTerms : [],
      compatibleMakes: Array.isArray(data.compatibleMakes) ? data.compatibleMakes : [],
      condition:      data.condition      ?? "Unknown",
      confidence:     data.confidence     ?? "medium",
      notes:          data.notes          ?? "",
    })
  } catch (err) {
    console.error("search-by-image:", err)
    return NextResponse.json({ error: "Failed to analyse image" }, { status: 500 })
  }
}
