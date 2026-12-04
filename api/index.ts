import type { IncomingMessage, ServerResponse } from 'node:http';
import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import { createHalisiRouter, isHalisiConfigured } from '../server/halisiProxy';

dotenv.config();

const app = express();

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable('x-powered-by');

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
    res.status(403).json({ error: 'origin_not_allowed' });
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', origin ?? '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'X-Request-ID');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Le routeur HALISI gère son propre parseur JSON de 12 Mo.
app.use('/api/halisi', createHalisiRouter());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'mkulima-pay-api',
    halisiConfigured: isHalisiConfigured(),
  });
});

app.get('/api', (_req: Request, res: Response) => {
  res.json({
    service: 'mkulima-pay-api',
    status: 'running',
    health: '/api/health',
  });
});

interface AssistantRequestBody {
  language: 'fr' | 'sw';
  stepIndex: number;
  totalSteps?: number;
  questionKey: string;
  userAnswer: string;
  farmerName?: string;
  collectedContext: Record<string, string | number | undefined>;
}

app.post('/api/assistant', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({ error: 'GEMINI_API_KEY non configurée.', fallback: true });
    return;
  }

  const body = req.body as AssistantRequestBody;
  if (!body || typeof body.userAnswer !== 'string' || typeof body.stepIndex !== 'number') {
    res.status(400).json({ error: 'Requête invalide.' });
    return;
  }

  try {
    const { GoogleGenAI, ThinkingLevel } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey });
    const langLabel = body.language === 'sw' ? 'Kiswahili (RDC/Est-Afrique)' : 'Français simple et direct';
    const totalSteps = body.totalSteps ?? 17;
    const systemInstruction =
      `Tu es un conseiller agricole pratique de Mkulima Pay en République Démocratique du Congo. ` +
      `Réponds en ${langLabel}. Style : court (1 à 2 phrases max), concret et utile. ` +
      `Aucun emoji, aucune mention d'intelligence artificielle, aucun slogan marketing. ` +
      `Confirme brièvement la réponse puis introduis la prochaine étape si stepIndex < ${totalSteps - 1}, ` +
      `sinon annonce que le dossier est prêt pour l'évaluation.`;
    const prompt = [
      `Agriculteur: ${body.farmerName ?? 'Producteur'}`,
      `Étape complétée: ${body.stepIndex + 1} sur ${totalSteps} (${body.questionKey})`,
      `Réponse donnée: ${body.userAnswer}`,
      `Données déjà collectées: ${JSON.stringify(body.collectedContext)}`,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    const reply = response.text?.trim();
    if (!reply) {
      res.status(502).json({ error: 'Réponse vide du service.', fallback: true });
      return;
    }
    res.json({ reply, source: 'gemini' });
  } catch (error: unknown) {
    console.error('Assistant error:', error instanceof Error ? error.message : 'Erreur inconnue');
    res.status(500).json({ error: 'Assistant indisponible.', fallback: true });
  }
});

// Vercel transmet parfois le chemin de destination de la réécriture plutôt que
// le chemin demandé. vercel.json transporte ce dernier dans __path.
function restoreOriginalPath(req: IncomingMessage): void {
  const requestUrl = new URL(req.url ?? '/', 'http://localhost');
  const originalPath = requestUrl.searchParams.get('__path');
  if (
    originalPath &&
    (originalPath === '/api' || originalPath.startsWith('/api/')) &&
    !originalPath.startsWith('//')
  ) {
    requestUrl.searchParams.delete('__path');
    const query = requestUrl.searchParams.toString();
    req.url = `${originalPath}${query ? `?${query}` : ''}`;
  }
}

// Vercel attend un handler Node (req, res), pas un appel à app.listen().
export default function handler(req: IncomingMessage, res: ServerResponse): void {
  restoreOriginalPath(req);
  app(req, res);
}
