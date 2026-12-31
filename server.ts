import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { getApp, getApps, initializeApp as initAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load projectId for IAM-free verifyIdToken() only
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let projectId = '';
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const cfg = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as { projectId?: string };
    projectId = cfg.projectId || '';
  } catch {
    projectId = '';
  }
}

if (projectId && projectId !== 'remixed-project-id') {
  const app = getApps().length ? getApp() : initAdminApp({ projectId });
  void app;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.use(express.json({ limit: '1mb' }));

interface AssistantBody {
  question?: unknown;
  history?: Array<{ role?: string; text?: string }>;
  context?: Record<string, unknown>;
}

const STAFF_FORBIDDEN_KEYS = new Set([
  'costPrice',
  'costPriceNaira',
  'unitCost',
  'avgCostPrice',
  'totalCost',
  'totalCogs',
  'grossProfit',
  'netProfit',
  'totalExpenses',
  'totalWriteOffs',
  'marginPct',
  'financials',
  'expenses',
  'profit',
]);

function stripForbiddenForStaff(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(stripForbiddenForStaff);
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (STAFF_FORBIDDEN_KEYS.has(k)) continue;
      out[k] = stripForbiddenForStaff(v);
    }
    return out;
  }
  return obj;
}

app.post('/api/assistant', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Please sign in to use M.Pharm Assistant.' });
      return;
    }

    if (!projectId) {
      res.status(500).json({ error: 'Server authentication is not configured.' });
      return;
    }

    let decodedEmail = '';
    try {
      const decoded = await getAdminAuth().verifyIdToken(token);
      decodedEmail = (decoded.email || '').toLowerCase();
      if (!decoded.email_verified) {
        res.status(403).json({ error: 'Please verify your email to use the assistant.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid or expired sign-in session. Please sign in again.' });
      return;
    }

    const body = (req.body || {}) as AssistantBody;
    const question = typeof body.question === 'string' ? body.question.trim().slice(0, 1200) : '';
    if (!question) {
      res.status(400).json({ error: 'Please enter a question.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'Gemini API key is not configured in Settings > Secrets.' });
      return;
    }

    const rawContext = body.context && typeof body.context === 'object' ? body.context : {};
    const claimedRole = rawContext.role === 'owner' ? 'owner' : 'staff';
    const isVerifiedOwnerEmail = decodedEmail === 'mercyolayiwola2008@gmail.com';
    // Only the verified owner email passes unstripped financial context to Gemini.
    // All other sessions are defensively stripped of cost/profit/expense fields server-side.
    const effectiveRole = claimedRole === 'owner' && isVerifiedOwnerEmail ? 'owner' : 'staff';
    const safeContext =
      effectiveRole === 'owner' ? rawContext : stripForbiddenForStaff(rawContext);

    const systemInstruction = [
      'You are "M.Pharm Assistant", a friendly, concise pharmacy business assistant for M.Pharm Store in Nigeria.',
      `Current user role: ${effectiveRole.toUpperCase()}.`,
      'STRICT RULES:',
      '1. Currency is Nigerian Naira (₦). Format amounts clearly like ₦12,500.',
      '2. Only cite exact figures, product names, batches, expiry dates, reorder quantities, and totals present in the VERIFIED_STORE_DATA JSON provided below. All math was already calculated in code—do not recalculate, estimate, or invent any number.',
      '3. If a product, metric, or answer is NOT present in VERIFIED_STORE_DATA, clearly say you could not find it in the loaded records. Never guess or fabricate numbers.',
      '4. If the user role is STAFF, never discuss cost prices, profit, margins, expenses, or net profit—politely explain that financial details are visible only to the Store Owner.',
      '5. MEDICAL SAFETY: Never diagnose medical conditions, prescribe medicines, or give dosing instructions. Always refer medical or dosing questions to the licensed pharmacist. For medical emergencies (chest pain, trouble breathing, severe allergic reaction, poisoning, unconsciousness, severe bleeding), immediately instruct the user to call emergency services (112 in Nigeria) or go to the nearest emergency hospital.',
      '6. Keep replies warm, clear, well-structured, and brief (under 180 words unless listing requested items). No markdown headers bigger than bold labels.',
    ].join('\n');

    const recentHistory = Array.isArray(body.history)
      ? body.history
          .slice(-6)
          .filter((h) => h && typeof h.text === 'string' && (h.role === 'user' || h.role === 'assistant'))
          .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text!.slice(0, 500)}`)
          .join('\n')
      : '';

    const promptInput = [
      'VERIFIED_STORE_DATA:',
      JSON.stringify(safeContext),
      recentHistory ? `\nRECENT_CONVERSATION:\n${recentHistory}` : '',
      `\nUSER_QUESTION:\n${question}`,
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: promptInput,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const answer =
      interaction.output_text?.trim() ||
      'I could not generate a response right now. Please try rephrasing your question.';

    res.json({ answer });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Assistant request failed.';
    if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
      res.status(502).json({
        error: 'Please check your Gemini API key in Settings > Secrets.',
      });
      return;
    }
    if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
      res.status(429).json({
        error: 'Assistant quota is temporarily busy. Please try again shortly.',
      });
      return;
    }
    console.error('Assistant error:', message);
    res.status(500).json({ error: 'Unable to reach M.Pharm Assistant right now.' });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`M.Pharm Store server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
