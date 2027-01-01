import { GoogleGenAI } from '@google/genai';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface IdentifiedCardPayload {
  player: string;
  team: string;
  sport: string;
  league: string;
  year: number | null;
  manufacturer: string;
  setName: string;
  cardNumber: string;
  parallel: string;
  refractor: boolean;
  insertCard: boolean;
  rookie: boolean;
  autograph: boolean;
  patch: boolean;
  memorabilia: boolean;
  serialNumber: string;
  condition: string;
  gradingCompany: string;
  grade: string;
  cornerNotes: string;
  edgeNotes: string;
  surfaceNotes: string;
  centeringNotes: string;
  damageNotes: string;
  overallConfidence: number;
  fieldConfidence: Record<string, number>;
  uncertainFields: string[];
  evidenceNotes: string;
  verificationStatus: 'high_confidence' | 'needs_review' | 'low_confidence';
}

const IDENTIFICATION_SCHEMA = {
  type: 'object',
  properties: {
    player: { type: 'string', description: 'Full player name visible on card, or Unknown Player if unreadable.' },
    team: { type: 'string', description: 'Team name visible on card, or empty string if absent.' },
    sport: {
      type: 'string',
      enum: ['Basketball', 'Baseball', 'Football', 'Hockey', 'Soccer', 'Other'],
      description: 'Primary sport depicted on the card.',
    },
    league: { type: 'string', description: 'League name if visible (e.g. NBA, MLB, NFL, NHL, MLS, Premier League).' },
    year: { type: ['integer', 'null'], description: 'Release or copyright year printed on card, or null if not visible.' },
    manufacturer: { type: 'string', description: 'Card manufacturer (e.g. Panini, Topps, Bowman, Upper Deck, Fleer) if visible.' },
    setName: { type: 'string', description: 'Set or product line (e.g. Prizm, Chrome, Optic, Select, Series 1) if visible.' },
    cardNumber: { type: 'string', description: 'Exact card number printed on card (usually on back), or empty string if not visible.' },
    parallel: { type: 'string', description: 'Explicit parallel name ONLY if supported by printed text, foil stamp, or unmistakable pattern — NEVER guess solely from color.' },
    refractor: { type: 'boolean', description: 'True only if refractor/prizm text is printed or unmistakably visible.' },
    insertCard: { type: 'boolean', description: 'True if this is clearly an insert subset rather than the base set.' },
    rookie: { type: 'boolean', description: 'True only if an RC/Rookie shield or rookie designation is visibly printed on the card.' },
    autograph: { type: 'boolean', description: 'True ONLY if a visible signature AND autograph guarantee/evidence is present.' },
    patch: { type: 'boolean', description: 'True only if a physical jersey patch window is visibly embedded.' },
    memorabilia: { type: 'boolean', description: 'True only if a physical memorabilia swatch is visibly embedded.' },
    serialNumber: { type: 'string', description: 'Stamped serial number (e.g. 07/25, 199/299) ONLY if clearly legible; otherwise empty string.' },
    condition: { type: 'string', enum: ['Raw', 'Graded'] },
    gradingCompany: { type: 'string', description: 'Grading slab company (PSA, BGS, SGC, CGC, CSG) if encased in a slab, otherwise Raw.' },
    grade: { type: 'string', description: 'Printed slab grade (e.g. 10, 9.5, 9) if graded, otherwise empty string.' },
    cornerNotes: { type: 'string', description: 'Brief visual observation of corners.' },
    edgeNotes: { type: 'string', description: 'Brief visual observation of edges.' },
    surfaceNotes: { type: 'string', description: 'Brief visual observation of surface.' },
    centeringNotes: { type: 'string', description: 'Brief visual observation of centering.' },
    damageNotes: { type: 'string', description: 'Any visible creases, whitening, scratches, stains, or slab cracks; empty if none observed.' },
    overallConfidence: { type: 'number', description: 'Confidence score from 0 to 1.' },
    fieldConfidence: {
      type: 'object',
      properties: {
        player: { type: 'number' },
        team: { type: 'number' },
        year: { type: 'number' },
        manufacturer: { type: 'number' },
        setName: { type: 'number' },
        cardNumber: { type: 'number' },
        parallel: { type: 'number' },
        condition: { type: 'number' },
      },
      required: ['player', 'team', 'year', 'manufacturer', 'setName', 'cardNumber', 'parallel', 'condition'],
    },
    uncertainFields: {
      type: 'array',
      items: { type: 'string' },
      description: 'List of field names that could not be verified with high confidence.',
    },
    evidenceNotes: { type: 'string', description: 'Exact printed text, logos, copyright lines, or slab details observed on front and back.' },
    verificationStatus: {
      type: 'string',
      enum: ['high_confidence', 'needs_review', 'low_confidence'],
    },
  },
  required: [
    'player',
    'team',
    'sport',
    'league',
    'year',
    'manufacturer',
    'setName',
    'cardNumber',
    'parallel',
    'refractor',
    'insertCard',
    'rookie',
    'autograph',
    'patch',
    'memorabilia',
    'serialNumber',
    'condition',
    'gradingCompany',
    'grade',
    'cornerNotes',
    'edgeNotes',
    'surfaceNotes',
    'centeringNotes',
    'damageNotes',
    'overallConfidence',
    'fieldConfidence',
    'uncertainFields',
    'evidenceNotes',
    'verificationStatus',
  ],
};

export async function identifySportsCardWithGemini(images: Array<{
  label: 'front' | 'back';
  base64: string;
  mimeType: string;
}>): Promise<IdentifiedCardPayload> {
  const ai = getClient();

  const contentBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [];

  for (const img of images) {
    contentBlocks.push({
      type: 'text',
      text: `Image (${img.label.toUpperCase()} of trading card):`,
    });
    contentBlocks.push({
      type: 'image',
      mime_type: img.mimeType,
      data: img.base64,
    });
  }

  contentBlocks.push({
    type: 'text',
    text:
      'Carefully inspect the sports trading card image(s) above with special focus on: ' +
      '(1) exact parallel/refractor name, foil texture, border color, or patterned finish, ' +
      '(2) insert or subset logo/title (do NOT call an insert "Base"), and ' +
      '(3) stamped serial numbers (e.g. 07/25, 199/299) anywhere on borders, corners, or back. ' +
      'Return strictly validated JSON matching the schema and cite exact visible text/features in evidenceNotes.',
  });

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are a master sports trading card grader, parallel specialist, and authenticator. ' +
      'Strict accuracy rules: ' +
      '1) NEVER fabricate missing information; leave unreadable fields empty or null and list them in uncertainFields. ' +
      '2) PARALLELS: Actively inspect border finish, foil texture, holo/prism pattern, starburst/wave/mojo/cracked-ice/shimmer effects, and printed keywords ("PRIZM", "REFRACTOR", "CHROME", "OPTIC", "HOLO", "XFRACTOR", "HYPER", "VELOCITY", "MOSAIC"). Distinguish true parallels from plain white camera glare or lighting reflections. When a parallel is clearly supported by pattern, foil, border, or text, name it accurately; when plain unpatterned glossy/paper stock, leave parallel empty (Base). ' +
      '3) INSERTS: Carefully check for subset titles/logos (e.g., Downtown, Kaboom, Stained Glass, Rated Rookie, All-Stars, Color Blast, Sunday, Franchise) and set insertCard=true with the exact subset name in setName or parallel notes. ' +
      '4) SERIAL NUMBERS: Scan all four corners, edges, bottom foil strip, and card back closely for foil-stamped numbering like "XX/YY" or "1 of 1". Populate serialNumber ONLY if clearly legible; otherwise leave empty. ' +
      '5) NEVER claim autograph=true without a visible signature AND guarantee text/sticker evidence. ' +
      '6) Always distinguish raw cards from graded slabs (PSA, BGS, SGC, CGC, CSG). ' +
      '7) Note cardNumber, year, parallel, or serialNumber in uncertainFields when cropped, glare-obscured, or only the front is provided.',
    input: contentBlocks,
    generation_config: { thinking_level: 'high' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: IDENTIFICATION_SCHEMA,
    },
    store: false,
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Gemini Vision returned an empty identification response.');
  }

  const parsed = JSON.parse(rawText) as IdentifiedCardPayload;
  return parsed;
}

export interface GroundedValuationResult {
  available: boolean;
  summary: string;
  conservativeEstimate: number | null;
  typicalEstimate: number | null;
  citations: Array<{ title: string; url: string }>;
  comps: Array<{
    source: string;
    recordType: 'sold' | 'asking';
    salePrice: number;
    condition: string;
    grade: string;
    saleDate: string;
    matchConfidence: 'exact' | 'high' | 'moderate' | 'low';
    sourceUrl: string;
    notes: string;
  }>;
}

export async function researchCardValuationWithGemini(card: {
  player: string;
  year: number | null;
  manufacturer: string;
  setName: string;
  cardNumber: string;
  parallel: string;
  serialNumber: string;
  gradingCompany: string;
  grade: string;
  condition: string;
}): Promise<GroundedValuationResult> {
  const ai = getClient();

  const descParts = [
    card.year ? String(card.year) : '',
    card.manufacturer,
    card.setName,
    card.parallel,
    card.player,
    card.cardNumber ? `#${card.cardNumber}` : '',
    card.serialNumber ? `/${card.serialNumber.replace(/.*\//, '')}` : '',
    card.condition === 'Graded' && card.gradingCompany !== 'Raw'
      ? `${card.gradingCompany} ${card.grade}`.trim()
      : 'Raw ungraded',
  ].filter(Boolean);

  const queryDesc = descParts.join(' ');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are a factual sports card market research assistant. Search the web for verifiable recent sales or market price guide values for the exact card requested. ' +
      'STRICT RULES: ' +
      '1) NEVER invent, fabricate, or estimate fake sold listings or prices. ' +
      '2) Clearly distinguish COMPLETED SOLD prices from ACTIVE ASKING prices. ' +
      '3) Keep raw and graded cards strictly separate. ' +
      '4) If no verifiable pricing data is found for this exact card, set available=false, leave comps empty, and explain why honestly.',
    input: `Find verifiable recent sold prices or price guide data for this sports trading card: ${queryDesc}. Provide conservative and typical market values ONLY if grounded in actual search results, otherwise indicate unavailable.`,
    tools: [{ type: 'google_search' }],
    store: false,
  });

  const text = interaction.output_text?.trim() || '';
  const citations: Array<{ title: string; url: string }> = [];

  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      const contentArr = Array.isArray((step as { content?: unknown[] }).content)
        ? ((step as { content: Array<Record<string, unknown>> }).content)
        : [];
      for (const block of contentArr) {
        if (Array.isArray(block.annotations)) {
          for (const ann of block.annotations as Array<Record<string, unknown>>) {
            if (ann.type === 'url_citation' && typeof ann.url === 'string') {
              const url = ann.url;
              if (!citations.some((c) => c.url === url)) {
                citations.push({
                  title: typeof ann.title === 'string' && ann.title ? ann.title : url,
                  url,
                });
              }
            }
          }
        }
      }
    }
  }

  return {
    available: citations.length > 0 && text.length > 0,
    summary:
      text ||
      'No verified comparable sold data could be retrieved for this card. You can record verified sales manually below.',
    conservativeEstimate: null,
    typicalEstimate: null,
    citations,
    comps: [],
  };
}
